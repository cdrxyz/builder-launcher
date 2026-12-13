package xyz.cdr.builderlauncher.ai

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

data class HermesModelSelection(
    val model: String,
    val providerId: String,
    val raw: String,
)

data class HermesModelOption(
    val id: String,
    val bareId: String,
    val name: String,
    val providerId: String,
    val providerName: String,
    val value: String,
)

data class HermesModelGroup(
    val providerId: String,
    val name: String,
    val models: List<HermesModelOption>,
)

data class HermesModelCatalog(
    val defaultModel: String = "",
    val activeProvider: String = "",
    val groups: List<HermesModelGroup> = emptyList(),
) {
    val totalModels: Int get() = groups.sumOf { it.models.size }
}

object HermesModels {
    private val json = Json { ignoreUnknownKeys = true }

    private val knownProviders = mapOf(
        "openai" to "OpenAI",
        "anthropic" to "Anthropic",
        "xai" to "xAI",
        "google" to "Google",
        "gemini" to "Google Gemini",
        "openrouter" to "OpenRouter",
        "deepseek" to "DeepSeek",
        "groq" to "Groq",
        "mistral" to "Mistral",
        "nous" to "Nous Portal",
        "ollama" to "Ollama",
        "lmstudio" to "LM Studio",
        "together" to "Together",
        "fireworks" to "Fireworks",
        "perplexity" to "Perplexity",
        "cohere" to "Cohere",
        "bedrock" to "AWS Bedrock",
        "azure" to "Azure OpenAI",
        "vertex" to "Google Vertex",
        "github" to "GitHub Models",
        "huggingface" to "Hugging Face",
        "cerebras" to "Cerebras",
    )

    fun parseSelection(raw: String?): HermesModelSelection {
        val trimmed = raw.orEmpty().trim()
        if (trimmed.isEmpty() || trimmed.equals("default", ignoreCase = true)) {
            return HermesModelSelection("", "", "")
        }
        if (trimmed.startsWith("@")) {
            val sep = trimmed.indexOf(':')
            if (sep > 1 && sep < trimmed.length - 1) {
                val prov = trimmed.substring(1, sep).trim()
                val model = trimmed.substring(sep + 1).trim()
                if (prov.isNotEmpty() && model.isNotEmpty()) {
                    return HermesModelSelection(model, prov, "@$prov:$model")
                }
            }
        }
        return HermesModelSelection(trimmed, "", trimmed)
    }

    fun formatValue(modelId: String, providerId: String = ""): String {
        val parsed = parseSelection(modelId)
        if (parsed.model.isEmpty()) return ""
        val prov = providerId.trim().ifEmpty { parsed.providerId }
        return if (prov.isNotEmpty()) "@$prov:${parsed.model}" else parsed.model
    }

    fun displayLabel(rawValue: String?, catalog: HermesModelCatalog? = null): String {
        val parsed = parseSelection(rawValue)
        if (parsed.model.isEmpty()) {
            val def = parseSelection(catalog?.defaultModel)
            return if (def.model.isNotEmpty()) "default (${def.model})" else "default (server default)"
        }
        catalog?.groups.orEmpty().forEach { group ->
            group.models.forEach { item ->
                val sameValue = item.value == parsed.raw || item.id == parsed.raw
                val sameBare = item.bareId == parsed.model && (
                    parsed.providerId.isEmpty() ||
                        item.providerId == parsed.providerId ||
                        group.providerId == parsed.providerId
                    )
                if (sameValue || sameBare) {
                    val prov = item.providerName.ifBlank { group.name.ifBlank { parsed.providerId } }
                    return if (prov.isNotBlank()) "${item.name} ($prov)" else item.name
                }
            }
        }
        return if (parsed.providerId.isNotEmpty()) "${parsed.model} (${parsed.providerId})" else parsed.model
    }

    fun parseCatalog(raw: String): HermesModelCatalog {
        val root = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
            ?: return HermesModelCatalog()
        val defaultModel = root.str("default_model")
            ?: root.str("defaultModel")
            ?: root.str("model")
            ?: ""
        val activeProvider = root.str("active_provider")
            ?: root.str("activeProvider")
            ?: root.str("provider")
            ?: ""
        val groups = mutableListOf<HermesModelGroup>()

        fun addGroup(providerId: String, name: String, elements: List<JsonElement>, unavailable: Set<String> = emptySet()) {
            val pId = providerId.trim()
            val pName = name.trim().ifEmpty { if (pId.isNotEmpty()) titleCaseProvider(pId) else "Models" }
            val seen = linkedSetOf<String>()
            val items = mutableListOf<HermesModelOption>()
            elements.forEach { el ->
                val opt = normalizeOption(el, pId, pName) ?: return@forEach
                if (opt.id in unavailable || opt.bareId in unavailable) return@forEach
                val key = "${opt.providerId}:${opt.bareId}"
                if (seen.add(key)) items.add(opt)
            }
            if (items.isNotEmpty()) {
                groups.add(HermesModelGroup(providerId = pId, name = pName, models = items))
            }
        }

        val rawGroups = root["groups"] as? JsonArray
        val rawProviders = root["providers"] as? JsonArray
        when {
            !rawGroups.isNullOrEmpty() -> {
                rawGroups.forEach { el ->
                    val g = el as? JsonObject ?: return@forEach
                    val pId = g.str("provider_id") ?: g.str("providerId") ?: g.str("slug") ?: g.str("id") ?: ""
                    val name = g.str("name") ?: g.str("display_name") ?: g.str("label") ?: titleCaseProvider(pId)
                    val combined = buildList {
                        (g["models"] as? JsonArray)?.let { addAll(it) }
                        (g["extra_models"] as? JsonArray)?.let { addAll(it) }
                        (g["extraModels"] as? JsonArray)?.let { addAll(it) }
                    }
                    val blocked = g.stringSet("unavailable_models")
                    addGroup(pId, name, combined, blocked)
                }
            }
            !rawProviders.isNullOrEmpty() -> {
                rawProviders.forEach { el ->
                    val p = el as? JsonObject ?: return@forEach
                    if (p.bool("authenticated") == false || p.bool("has_key") == false) return@forEach
                    val pId = p.str("slug") ?: p.str("id") ?: p.str("provider_id") ?: ""
                    val name = p.str("display_name") ?: p.str("name") ?: p.str("label") ?: titleCaseProvider(pId)
                    val models = (p["models"] as? JsonArray)?.toList().orEmpty()
                    val blocked = p.stringSet("unavailable_models")
                    addGroup(pId, name, models, blocked)
                }
            }
            else -> {
                val flat = (root["data"] as? JsonArray) ?: (root["models"] as? JsonArray)
                val buckets = linkedMapOf<String, Pair<String, MutableList<JsonElement>>>()
                flat?.forEach { el ->
                    val rawId = when (el) {
                        is JsonPrimitive -> el.contentOrNull.orEmpty()
                        is JsonObject -> el.str("id") ?: el.str("model") ?: ""
                        else -> ""
                    }
                    val parsed = parseSelection(rawId)
                    if (parsed.model.isEmpty()) return@forEach
                    var pId = when (el) {
                        is JsonObject -> el.str("provider_id") ?: el.str("providerId") ?: el.str("owned_by") ?: parsed.providerId
                        else -> parsed.providerId
                    }
                    if ((pId.isBlank() || pId == "system" || pId == "organization-owner") && '/' in parsed.model) {
                        pId = parsed.model.substringBefore('/').trim()
                    }
                    val key = pId.lowercase().ifBlank { "models" }
                    val bucket = buckets.getOrPut(key) { pId to mutableListOf() }
                    bucket.second.add(el)
                }
                buckets.values.forEach { (pId, items) ->
                    addGroup(pId, if (pId.isNotBlank()) titleCaseProvider(pId) else "Models", items)
                }
            }
        }
        return HermesModelCatalog(defaultModel = defaultModel, activeProvider = activeProvider, groups = groups)
    }

    fun filterGroups(groups: List<HermesModelGroup>, query: String): List<HermesModelGroup> {
        val tokens = query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return groups
        return groups.mapNotNull { group ->
            val groupText = "${group.name} ${group.providerId}".lowercase()
            val matched = group.models.filter { item ->
                val hay = "$groupText ${item.name} ${item.bareId} ${item.id}".lowercase()
                tokens.all { tok -> hay.contains(tok) }
            }
            if (matched.isEmpty()) null else group.copy(models = matched)
        }
    }

    private fun normalizeOption(el: JsonElement, providerId: String, providerName: String): HermesModelOption? {
        return when (el) {
            is JsonPrimitive -> {
                val raw = el.contentOrNull?.trim().orEmpty()
                val parsed = parseSelection(raw)
                if (parsed.model.isEmpty()) return null
                val pId = providerId.ifBlank { parsed.providerId }
                val pName = providerName.ifBlank { if (pId.isNotBlank()) titleCaseProvider(pId) else "Models" }
                HermesModelOption(
                    id = raw,
                    bareId = parsed.model,
                    name = parsed.model,
                    providerId = pId,
                    providerName = pName,
                    value = formatValue(parsed.model, pId),
                )
            }
            is JsonObject -> {
                val raw = el.str("id") ?: el.str("model") ?: return null
                val parsed = parseSelection(raw)
                if (parsed.model.isEmpty()) return null
                val pId = (el.str("provider_id") ?: el.str("providerId") ?: providerId.ifBlank { parsed.providerId }).trim()
                val pName = (el.str("provider_name") ?: el.str("providerName") ?: providerName)
                    .trim()
                    .ifEmpty { if (pId.isNotEmpty()) titleCaseProvider(pId) else "Models" }
                val name = (el.str("name") ?: el.str("label") ?: parsed.model).trim().ifEmpty { parsed.model }
                HermesModelOption(
                    id = raw,
                    bareId = parsed.model,
                    name = name,
                    providerId = pId,
                    providerName = pName,
                    value = formatValue(parsed.model, pId),
                )
            }
            else -> null
        }
    }

    private fun titleCaseProvider(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return "Models"
        knownProviders[trimmed.lowercase()]?.let { return it }
        return trimmed.split(Regex("[-_\\s]+"))
            .filter { it.isNotEmpty() }
            .joinToString(" ") { part ->
                part.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() }
            }
    }

    private fun JsonObject.str(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }

    private fun JsonObject.bool(key: String): Boolean? =
        (this[key] as? JsonPrimitive)?.booleanOrNull

    private fun JsonObject.stringSet(key: String): Set<String> =
        (this[key] as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { s -> s.isNotEmpty() } }
            ?.toSet()
            .orEmpty()
}
