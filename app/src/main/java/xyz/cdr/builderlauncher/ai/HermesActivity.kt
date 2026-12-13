package xyz.cdr.builderlauncher.ai

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject

enum class HermesActivityKind {
    TOOL,
    REASONING,
    INTERIM,
    APPROVAL,
    CLARIFY,
}

data class HermesActivityItem(
    val kind: HermesActivityKind,
    val id: String = "",
    val title: String = "",
    val summary: String = "",
    val detail: String = "",
    val durationSec: Double? = null,
    val running: Boolean = false,
    val isError: Boolean = false,
)

data class HermesPendingApproval(
    val sessionId: String,
    val approvalId: String,
    val command: String,
    val description: String,
    val patternKeys: List<String> = emptyList(),
)

data class HermesPendingClarify(
    val sessionId: String,
    val clarifyId: String,
    val question: String,
    val choices: List<String> = emptyList(),
)

data class HermesActivityState(
    val sessionId: String = "",
    val items: List<HermesActivityItem> = emptyList(),
    val pendingApproval: HermesPendingApproval? = null,
    val pendingClarify: HermesPendingClarify? = null,
) {
    val hasVisibleContent: Boolean
        get() = items.isNotEmpty() || pendingApproval != null || pendingClarify != null
}

sealed interface HermesStreamEvent {
    data class Token(val text: String) : HermesStreamEvent
    data class ToolStart(val id: String, val name: String, val summary: String) : HermesStreamEvent
    data class ToolComplete(
        val id: String,
        val name: String,
        val summary: String,
        val preview: String,
        val durationSec: Double?,
        val isError: Boolean,
    ) : HermesStreamEvent
    data class Reasoning(val text: String) : HermesStreamEvent
    data class Interim(val text: String) : HermesStreamEvent
    data class ApprovalUpdate(val pending: HermesPendingApproval?) : HermesStreamEvent
    data class ClarifyUpdate(val pending: HermesPendingClarify?) : HermesStreamEvent
    data class Error(val message: String) : HermesStreamEvent
    data object Ignore : HermesStreamEvent
}

object HermesActivityParser {
    private val json = Json { ignoreUnknownKeys = true }
    private val argPriority = listOf(
        "command", "cmd", "path", "file_path", "file",
        "query", "q", "url", "pattern", "prompt", "message", "text", "title", "name",
    )

    fun parseEvent(event: String, data: String, sessionId: String = ""): HermesStreamEvent {
        val type = event.trim().lowercase()
        val obj = runCatching { json.parseToJsonElement(data.trim()).jsonObject }.getOrNull()
        return when (type) {
            "token", "message" -> {
                val text = obj?.rawStr("text").orEmpty()
                if (text.isNotEmpty()) HermesStreamEvent.Token(text) else HermesStreamEvent.Ignore
            }
            "reasoning" -> {
                val text = obj?.rawStr("text").orEmpty()
                if (text.isNotEmpty()) HermesStreamEvent.Reasoning(text) else HermesStreamEvent.Ignore
            }
            "interim_assistant" -> {
                val text = obj?.rawStr("text").orEmpty()
                if (text.isNotEmpty()) HermesStreamEvent.Interim(text) else HermesStreamEvent.Ignore
            }
            "tool" -> {
                if (obj == null) return HermesStreamEvent.Ignore
                HermesStreamEvent.ToolStart(
                    id = toolId(obj),
                    name = obj.str("name") ?: "tool",
                    summary = summarizeArgs(obj["args"] as? JsonObject),
                )
            }
            "tool_complete" -> {
                if (obj == null) return HermesStreamEvent.Ignore
                HermesStreamEvent.ToolComplete(
                    id = toolId(obj),
                    name = obj.str("name") ?: "tool",
                    summary = summarizeArgs(obj["args"] as? JsonObject),
                    preview = obj.str("preview").orEmpty().take(300),
                    durationSec = obj.dbl("duration"),
                    isError = obj.bool("is_error") == true,
                )
            }
            "approval" -> HermesStreamEvent.ApprovalUpdate(parseApproval(obj, sessionId))
            "clarify" -> HermesStreamEvent.ClarifyUpdate(parseClarify(obj, sessionId))
            "initial" -> {
                if (obj != null && (obj.containsKey("question") || obj.containsKey("clarify_id") ||
                        (obj["pending"] as? JsonObject)?.let { it.containsKey("question") || it.containsKey("clarify_id") } == true)
                ) {
                    HermesStreamEvent.ClarifyUpdate(parseClarify(obj, sessionId))
                } else {
                    HermesStreamEvent.ApprovalUpdate(parseApproval(obj, sessionId))
                }
            }
            "error", "apperror" -> {
                val msg = obj?.str("error") ?: obj?.str("message") ?: data.trim().ifBlank { "Web UI stream error." }
                HermesStreamEvent.Error(msg)
            }
            else -> HermesStreamEvent.Ignore
        }
    }

    fun parsePendingApprovalJson(raw: String, sessionId: String): HermesPendingApproval? {
        val obj = runCatching { json.parseToJsonElement(raw.trim()).jsonObject }.getOrNull() ?: return null
        return parseApproval(obj, sessionId)
    }

    fun parsePendingClarifyJson(raw: String, sessionId: String): HermesPendingClarify? {
        val obj = runCatching { json.parseToJsonElement(raw.trim()).jsonObject }.getOrNull() ?: return null
        return parseClarify(obj, sessionId)
    }

    fun reduce(state: HermesActivityState, event: HermesStreamEvent): HermesActivityState {
        return when (event) {
            is HermesStreamEvent.ToolStart -> state.copy(
                items = state.items + HermesActivityItem(
                    kind = HermesActivityKind.TOOL,
                    id = event.id,
                    title = event.name,
                    summary = event.summary,
                    running = true,
                ),
            )
            is HermesStreamEvent.ToolComplete -> {
                val list = state.items.toMutableList()
                val idx = list.indexOfLast { item ->
                    item.kind == HermesActivityKind.TOOL && item.running && (
                        (event.id.isNotEmpty() && item.id == event.id) ||
                            (event.id.isEmpty() && item.title == event.name)
                        )
                }
                val completed = HermesActivityItem(
                    kind = HermesActivityKind.TOOL,
                    id = event.id,
                    title = event.name,
                    summary = event.summary.ifBlank { if (idx >= 0) list[idx].summary else "" },
                    detail = event.preview,
                    durationSec = event.durationSec,
                    running = false,
                    isError = event.isError,
                )
                if (idx >= 0) list[idx] = completed else list.add(completed)
                state.copy(items = list)
            }
            is HermesStreamEvent.Reasoning -> {
                val list = state.items.toMutableList()
                val last = list.lastOrNull()
                if (last != null && last.kind == HermesActivityKind.REASONING) {
                    list[list.lastIndex] = last.copy(detail = last.detail + event.text)
                } else {
                    list.add(HermesActivityItem(kind = HermesActivityKind.REASONING, title = "reasoning", detail = event.text))
                }
                state.copy(items = list)
            }
            is HermesStreamEvent.Interim -> state.copy(
                items = state.items + HermesActivityItem(
                    kind = HermesActivityKind.INTERIM,
                    title = "note",
                    detail = event.text,
                ),
            )
            is HermesStreamEvent.ApprovalUpdate -> state.copy(pendingApproval = event.pending)
            is HermesStreamEvent.ClarifyUpdate -> state.copy(pendingClarify = event.pending)
            else -> state
        }
    }

    fun summaryLabel(items: List<HermesActivityItem>): String {
        val tools = items.count { it.kind == HermesActivityKind.TOOL }
        val approvals = items.count { it.kind == HermesActivityKind.APPROVAL }
        val clarifies = items.count { it.kind == HermesActivityKind.CLARIFY }
        val parts = buildList {
            if (tools > 0) add("$tools ${if (tools == 1) "tool" else "tools"}")
            if (approvals > 0) add("$approvals ${if (approvals == 1) "approval" else "approvals"}")
            if (clarifies > 0) add("$clarifies ${if (clarifies == 1) "reply" else "replies"}")
        }
        return when {
            parts.isNotEmpty() -> parts.joinToString(" · ")
            items.any { it.kind == HermesActivityKind.REASONING } -> "reasoning"
            items.any { it.kind == HermesActivityKind.INTERIM } -> "notes"
            else -> "activity"
        }
    }

    fun formatDuration(seconds: Double?): String {
        if (seconds == null || seconds.isNaN() || seconds < 0) return ""
        return if (seconds < 10.0) String.format(java.util.Locale.US, "%.1fs", seconds) else "${seconds.toInt()}s"
    }

    private fun parseApproval(obj: JsonObject?, sessionId: String): HermesPendingApproval? {
        if (obj == null) return null
        val candidate = (obj["pending"] as? JsonObject)
            ?: if (!obj.containsKey("pending") && (obj.containsKey("approval_id") || obj.containsKey("command") || obj.containsKey("description"))) obj else null
            ?: return null
        val approvalId = candidate.str("approval_id") ?: candidate.str("approvalId") ?: candidate.str("id") ?: ""
        val command = candidate.str("command").orEmpty()
        val description = candidate.str("description").orEmpty()
        val keys = ((candidate["pattern_keys"] as? JsonArray) ?: (candidate["patternKeys"] as? JsonArray))
            ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { s -> s.isNotEmpty() } }
            ?: listOfNotNull(candidate.str("pattern_key") ?: candidate.str("patternKey"))
        if (approvalId.isEmpty() && command.isEmpty() && description.isEmpty() && keys.isEmpty()) return null
        return HermesPendingApproval(
            sessionId = candidate.str("session_id") ?: sessionId,
            approvalId = approvalId,
            command = command,
            description = description,
            patternKeys = keys,
        )
    }

    private fun parseClarify(obj: JsonObject?, sessionId: String): HermesPendingClarify? {
        if (obj == null) return null
        val candidate = (obj["pending"] as? JsonObject)
            ?: if (!obj.containsKey("pending") && (obj.containsKey("clarify_id") || obj.containsKey("question") || obj.containsKey("choices_offered"))) obj else null
            ?: return null
        val clarifyId = candidate.str("clarify_id") ?: candidate.str("clarifyId") ?: candidate.str("id") ?: ""
        val question = candidate.str("question").orEmpty()
        val rawChoices = (candidate["choices_offered"] as? JsonArray)
            ?: (candidate["choicesOffered"] as? JsonArray)
            ?: (candidate["choices"] as? JsonArray)
        val choices = rawChoices
            ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { s -> s.isNotEmpty() } }
            .orEmpty()
        if (clarifyId.isEmpty() && question.isEmpty() && choices.isEmpty()) return null
        return HermesPendingClarify(
            sessionId = candidate.str("session_id") ?: sessionId,
            clarifyId = clarifyId,
            question = question.ifBlank { "Hermes needs more information before continuing." },
            choices = choices,
        )
    }

    private fun toolId(obj: JsonObject): String =
        obj.str("tid") ?: obj.str("tool_call_id") ?: obj.str("tool_use_id") ?: obj.str("call_id") ?: obj.str("id") ?: ""

    private fun summarizeArgs(args: JsonObject?): String {
        if (args == null) return ""
        for (key in argPriority) {
            val v = args.str(key)
            if (!v.isNullOrBlank()) return v.replace(Regex("\\s+"), " ").take(120)
        }
        for (value in args.values) {
            val v = (value as? JsonPrimitive)?.contentOrNull?.trim()
            if (!v.isNullOrBlank()) return v.replace(Regex("\\s+"), " ").take(120)
        }
        return ""
    }

    private fun JsonObject.rawStr(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }

    private fun JsonObject.str(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }

    private fun JsonObject.dbl(key: String): Double? {
        val prim = this[key] as? JsonPrimitive ?: return null
        return prim.doubleOrNull ?: prim.contentOrNull?.toDoubleOrNull()
    }

    private fun JsonObject.bool(key: String): Boolean? {
        val prim = this[key] as? JsonPrimitive ?: return null
        prim.booleanOrNull?.let { return it }
        return when (prim.contentOrNull?.trim()?.lowercase()) {
            "true", "1", "yes" -> true
            "false", "0", "no" -> false
            else -> null
        }
    }
}
