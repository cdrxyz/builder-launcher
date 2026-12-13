package xyz.cdr.builderlauncher.ai

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.URLEncoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import xyz.cdr.builderlauncher.data.ChatMessage

class MemoryCookieJar : CookieJar {
    private val lock = Any()
    private val cookies = mutableListOf<Cookie>()

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        synchronized(lock) {
            this.cookies.removeAll { existing ->
                cookies.any { it.name == existing.name && it.domain == existing.domain }
            }
            this.cookies.addAll(cookies)
        }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> = synchronized(lock) {
        cookies.filter { it.matches(url) }
    }
}

object HermesWebUi {
    private val json = Json { ignoreUnknownKeys = true }
    private val JSON = "application/json; charset=utf-8".toMediaType()

    fun prompt(turns: List<ChatMessage>): String {
        val rows = turns.filter { it.content.isNotBlank() && !it.isNotice }
        if (rows.isEmpty()) return ""
        if (rows.size == 1) return rows.first().content
        return rows.joinToString("\n\n") { row ->
            val who = if (row.fromUser) "User" else "Assistant"
            "$who: ${row.content}"
        }
    }

    fun sessionId(raw: String): String? = firstString(raw, "session_id")

    fun streamId(raw: String): String? = firstString(raw, "stream_id")

    fun passwordRequired(raw: String): Boolean =
        booleanField(raw, "password_required") == true

    fun authenticated(raw: String): Boolean = booleanField(raw, "authenticated") == true

    fun alreadyAuthenticated(code: Int, body: String): Boolean =
        code in 200..299 && authenticated(body)

    fun needsLogin(code: Int, body: String): Boolean {
        if (alreadyAuthenticated(code, body)) return false
        if (code == 401 || code == 403) return true
        return passwordRequired(body)
    }

    fun authFailed(text: String): Boolean {
        val t = text.trim()
        return t.startsWith("LLM error 401") ||
            t.startsWith("LLM error 403") ||
            t.startsWith("Web UI password was rejected") ||
            t.startsWith("Web UI needs a password")
    }

    fun loginBody(password: String): String = """{"password":${esc(password)}}"""

    fun startBody(sessionId: String, message: String): String =
        startBody(sessionId, message, "")

    fun startBody(sessionId: String, message: String, model: String): String {
        val selected = HermesModels.parseSelection(model)
        if (selected.model.isEmpty()) {
            return """{"session_id":${esc(sessionId)},"message":${esc(message)}}"""
        }
        val providerPart = if (selected.providerId.isNotEmpty()) {
            ""","model_provider":${esc(selected.providerId)}"""
        } else {
            ""
        }
        return """{"session_id":${esc(sessionId)},"message":${esc(message)},"model":${esc(selected.model)}$providerPart,"explicit_model_pick":true}"""
    }

    fun newSessionBody(model: String): String {
        val selected = HermesModels.parseSelection(model)
        if (selected.model.isEmpty()) return "{}"
        val providerPart = if (selected.providerId.isNotEmpty()) {
            ""","model_provider":${esc(selected.providerId)}"""
        } else {
            ""
        }
        return """{"model":${esc(selected.model)}$providerPart}"""
    }

    fun approvalBody(sessionId: String, choice: String, approvalId: String = ""): String {
        val idPart = if (approvalId.isNotBlank()) ""","approval_id":${esc(approvalId.trim())}""" else ""
        return """{"session_id":${esc(sessionId)},"choice":${esc(choice)}$idPart}"""
    }

    fun clarifyBody(sessionId: String, response: String, clarifyId: String = ""): String {
        val idPart = if (clarifyId.isNotBlank()) ""","clarify_id":${esc(clarifyId.trim())}""" else ""
        return """{"session_id":${esc(sessionId)},"response":${esc(response)}$idPart}"""
    }

    fun fetchModels(
        http: OkHttpClient,
        webBase: String,
        apiBase: String,
        password: String,
    ): HermesModelCatalog? {
        val webRoot = webBase.trim().trimEnd('/')
        if (webRoot.isNotEmpty() && EndpointPolicy.allowed(webRoot)) {
            if (authenticate(http, webRoot, password) == null) {
                val res = get(http, "$webRoot/api/models", password)
                if (res != null && res.code in 200..299) {
                    val catalog = HermesModels.parseCatalog(res.body)
                    if (catalog.groups.isNotEmpty()) return catalog
                }
                val provRes = get(http, "$webRoot/api/providers", password)
                if (provRes != null && provRes.code in 200..299) {
                    val catalog = HermesModels.parseCatalog(provRes.body)
                    if (catalog.groups.isNotEmpty()) return catalog
                }
            }
        }
        val apiRoot = apiBase.trim().trimEnd('/')
        if (apiRoot.isNotEmpty() && EndpointPolicy.allowed(apiRoot)) {
            val chatRoot = AiPlatforms.chatRoot(apiRoot)
            val res = get(http, "$chatRoot/models", password)
            if (res != null && res.code in 200..299) {
                val catalog = HermesModels.parseCatalog(res.body)
                if (catalog.groups.isNotEmpty()) return catalog
            }
        }
        return null
    }

    fun respondApproval(
        http: OkHttpClient,
        base: String,
        password: String,
        sessionId: String,
        choice: String,
        approvalId: String = "",
    ): Boolean {
        val root = base.trim().trimEnd('/')
        if (root.isEmpty() || !EndpointPolicy.allowed(root)) return false
        if (authenticate(http, root, password) != null) return false
        val res = post(http, "$root/api/approval/respond", approvalBody(sessionId, choice, approvalId), password)
        return res != null && res.code in 200..299
    }

    fun respondClarify(
        http: OkHttpClient,
        base: String,
        password: String,
        sessionId: String,
        response: String,
        clarifyId: String = "",
    ): Boolean {
        val root = base.trim().trimEnd('/')
        if (root.isEmpty() || !EndpointPolicy.allowed(root)) return false
        if (authenticate(http, root, password) != null) return false
        val res = post(http, "$root/api/clarify/respond", clarifyBody(sessionId, response, clarifyId), password)
        return res != null && res.code in 200..299
    }

    suspend fun ask(
        http: OkHttpClient,
        base: String,
        password: String,
        model: String,
        turns: List<ChatMessage>,
        onDelta: ((String) -> Unit)?,
        onActivity: ((HermesActivityState) -> Unit)? = null,
    ): String {
        val root = base.trim().trimEnd('/')
        val message = prompt(turns)
        if (message.isBlank()) return "Ask a question."
        val authed = authenticate(http, root, password)
        if (authed != null) return authed
        val sessionRaw = post(http, "$root/api/session/new", newSessionBody(model), password)
            ?: return "Could not reach the Web UI."
        if (sessionRaw.code !in 200..299) {
            return llmError(sessionRaw.code, sessionRaw.body)
        }
        val sessionId = sessionId(sessionRaw.body) ?: return "Web UI did not return a session."
        val activityLock = Any()
        var activityState = HermesActivityState(sessionId = sessionId)
        suspend fun emitActivity(next: HermesActivityState) {
            if (onActivity != null) {
                withContext(Dispatchers.Main.immediate) { onActivity(next) }
            }
        }
        emitActivity(activityState)

        val startRaw = post(http, "$root/api/chat/start", startBody(sessionId, message, model), password)
            ?: return "Could not reach the Web UI."
        if (startRaw.code !in 200..299) {
            return llmError(startRaw.code, startRaw.body)
        }
        val streamId = streamId(startRaw.body) ?: return "Web UI did not return a stream."
        val req = request("$root/api/chat/stream?stream_id=${URLEncoder.encode(streamId, "UTF-8")}", password)
            .header("Accept", "text/event-stream")
            .get()
            .build()
        return coroutineScope {
            val pollJob = if (onActivity != null) {
                launch(Dispatchers.IO) {
                    val encSession = URLEncoder.encode(sessionId, "UTF-8")
                    while (isActive) {
                        delay(1500)
                        val appRes = get(http, "$root/api/approval/pending?session_id=$encSession", password)
                        val clrRes = get(http, "$root/api/clarify/pending?session_id=$encSession", password)
                        val nextApproval = if (appRes != null && appRes.code in 200..299) {
                            HermesActivityParser.parsePendingApprovalJson(appRes.body, sessionId)
                        } else {
                            null
                        }
                        val nextClarify = if (clrRes != null && clrRes.code in 200..299) {
                            HermesActivityParser.parsePendingClarifyJson(clrRes.body, sessionId)
                        } else {
                            null
                        }
                        var changed: HermesActivityState? = null
                        synchronized(activityLock) {
                            var updated = activityState
                            if (appRes != null && appRes.code in 200..299 && updated.pendingApproval != nextApproval) {
                                updated = updated.copy(pendingApproval = nextApproval)
                            }
                            if (clrRes != null && clrRes.code in 200..299 && updated.pendingClarify != nextClarify) {
                                updated = updated.copy(pendingClarify = nextClarify)
                            }
                            if (updated != activityState) {
                                activityState = updated
                                changed = updated
                            }
                        }
                        changed?.let { emitActivity(it) }
                    }
                }
            } else {
                null
            }
            try {
                http.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        return@use llmError(resp.code, resp.body?.string().orEmpty())
                    }
                    readStream(
                        resp = resp,
                        sessionId = sessionId,
                        onDelta = onDelta,
                        onEvent = { ev ->
                            val updated = synchronized(activityLock) {
                                val next = HermesActivityParser.reduce(activityState, ev)
                                if (next != activityState) {
                                    activityState = next
                                    next
                                } else {
                                    null
                                }
                            }
                            updated?.let { emitActivity(it) }
                        },
                    )
                }
            } catch (_: Throwable) {
                "Could not reach the Web UI."
            } finally {
                pollJob?.cancel()
            }
        }
    }

    fun probe(http: OkHttpClient, base: String, password: String): Probe {
        val root = base.trim().trimEnd('/')
        val status = get(http, "$root/api/auth/status", password)
            ?: get(http, "$root/health", password)
            ?: return Probe(false, "Web UI failed: could not reach the host.")
        if (status.code <= 0) return Probe(false, "Web UI failed: could not reach the host.")
        if (status.code !in 200..299 && status.code != 401 && status.code != 403) {
            return Probe(false, "Web UI failed: HTTP ${status.code}.")
        }
        if (alreadyAuthenticated(status.code, status.body) || !needsLogin(status.code, status.body)) {
            return Probe(true, "Web UI reachable.")
        }
        if (password.isBlank()) {
            return Probe(false, "Web UI needs a password in settings.")
        }
        val login = post(http, "$root/api/auth/login", loginBody(password), password)
            ?: return Probe(false, "Web UI failed: could not reach the host.")
        if (login.code == 401 || login.code == 403) {
            return Probe(false, "Web UI password was rejected.")
        }
        if (login.code !in 200..299) {
            return Probe(false, "Web UI failed: HTTP ${login.code}.")
        }
        return Probe(true, "Web UI signed in.")
    }

    private suspend fun readStream(
        resp: Response,
        sessionId: String,
        onDelta: ((String) -> Unit)?,
        onEvent: (suspend (HermesStreamEvent) -> Unit)? = null,
    ): String {
        val body = resp.body ?: return "Empty reply from the model."
        val source = body.source()
        val acc = StringBuilder()
        val frame = StringBuilder()
        var error: String? = null
        suspend fun consume() {
            val raw = frame.toString()
            frame.clear()
            if (raw.isBlank()) return
            val event = ChatStream.sseEvent(raw)
            val data = ChatStream.sseData(raw)
            when (val parsed = HermesActivityParser.parseEvent(event, data, sessionId)) {
                is HermesStreamEvent.Token -> {
                    acc.append(parsed.text)
                    if (onDelta != null) {
                        withContext(Dispatchers.Main.immediate) { onDelta(acc.toString()) }
                    }
                }
                is HermesStreamEvent.Error -> error = parsed.message
                HermesStreamEvent.Ignore -> Unit
                else -> onEvent?.invoke(parsed)
            }
        }
        while (!source.exhausted()) {
            val line = source.readUtf8Line() ?: break
            if (line.isEmpty()) consume() else frame.append(line).append('\n')
        }
        if (frame.isNotEmpty()) consume()
        error?.let { return it }
        return acc.toString().ifBlank { "Empty reply from the model." }
    }

    private fun authenticate(http: OkHttpClient, root: String, password: String): String? {
        val status = get(http, "$root/api/auth/status", password)
        if (status == null) return "Could not reach the Web UI."
        if (alreadyAuthenticated(status.code, status.body)) return null
        if (!needsLogin(status.code, status.body)) return null
        if (password.isBlank()) return "Web UI needs a password in settings."
        val login = post(http, "$root/api/auth/login", loginBody(password), password)
            ?: return "Could not reach the Web UI."
        if (login.code == 401 || login.code == 403) return "Web UI password was rejected."
        if (login.code !in 200..299) return llmError(login.code, login.body)
        return null
    }

    private data class HttpText(val code: Int, val body: String)

    private fun request(url: String, password: String): Request.Builder {
        val builder = Request.Builder().url(url)
        if (password.isNotBlank()) {
            builder.header("Authorization", "Bearer $password")
        }
        return builder
    }

    private fun get(http: OkHttpClient, url: String, password: String = ""): HttpText? = try {
        http.newCall(request(url, password).get().build()).execute().use {
            HttpText(it.code, it.body?.string().orEmpty())
        }
    } catch (_: Throwable) {
        null
    }

    private fun post(http: OkHttpClient, url: String, body: String, password: String = ""): HttpText? = try {
        http.newCall(
            request(url, password)
                .post(body.toRequestBody(JSON))
                .header("Content-Type", "application/json")
                .build(),
        ).execute().use {
            HttpText(it.code, it.body?.string().orEmpty())
        }
    } catch (_: Throwable) {
        null
    }

    private fun firstString(raw: String, key: String): String? {
        val obj = obj(raw) ?: return null
        obj[key]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }?.let { return it }
        return runCatching {
            obj["session"]?.jsonObject?.get(key)?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    private fun booleanField(raw: String, key: String): Boolean? {
        val obj = obj(raw) ?: return null
        val prim = obj[key]?.jsonPrimitive ?: return null
        return prim.booleanOrNull ?: (prim.content == "true")
    }

    private fun obj(raw: String): JsonObject? =
        runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()

    private fun llmError(code: Int, raw: String): String = "LLM error $code: ${AiTools.shortReason(raw)}"

    private fun esc(value: String): String = buildString {
        append('"')
        value.forEach { ch ->
            when (ch) {
                '\\' -> append("\\\\")
                '"' -> append("\\\"")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                '\t' -> append("\\t")
                else -> append(ch)
            }
        }
        append('"')
    }
}
