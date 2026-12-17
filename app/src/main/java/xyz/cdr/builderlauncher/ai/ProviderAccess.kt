package xyz.cdr.builderlauncher.ai

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.ai.oauth.CredentialResolver
import xyz.cdr.builderlauncher.ai.oauth.OAuthService
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.data.SettingsRepository
import xyz.cdr.builderlauncher.net.HttpClients

sealed class AccessCheck {
    data object Testing : AccessCheck()
    data class Done(val ok: Boolean, val line: String) : AccessCheck()
}

data class Probe(val ok: Boolean, val detail: String)

object AccessReport {
    private val json = Json { ignoreUnknownKeys = true }

    fun fromModels(code: Int, body: String, wanted: String): Probe {
        if (code == 403) return Probe(false, "Access failed: forbidden.")
        if (AiTools.isAuthError(code, body)) return Probe(false, "Access failed: unauthorized. Check the API key.")
        if (code !in 200..299) {
            val reason = AiTools.shortReason(body)
            val detail = if (reason != "request failed") "Access failed: LLM error $code: $reason" else "Access failed: LLM error $code."
            return Probe(false, detail)
        }
        val ids = modelIds(body)
        val model = wanted.trim()
        val line = when {
            model.isNotEmpty() && ids.any { it.equals(model, ignoreCase = true) } ->
                "Access good — $model"
            model.isNotEmpty() && ids.isNotEmpty() ->
                "Access good — ${ids.size} models ($model not listed)"
            ids.isNotEmpty() -> "Access good — ${ids.first()}"
            else -> "Access good."
        }
        return Probe(true, line)
    }

    fun fromWebUi(code: Int): Probe {
        if (code in 200..299) return Probe(true, "Web UI reachable.")
        if (code == 401 || code == 403) return Probe(false, "Web UI needs a password in settings.")
        if (code <= 0) return Probe(false, "Web UI failed: could not reach the host.")
        return Probe(false, "Web UI failed: HTTP $code.")
    }

    fun combine(api: Probe?, web: Probe?): AccessCheck.Done {
        val parts = listOfNotNull(api?.detail, web?.detail)
        if (parts.isEmpty()) return AccessCheck.Done(false, "Set a base URL in settings.")
        val ok = (api?.ok ?: true) && (web?.ok ?: true)
        return AccessCheck.Done(ok, parts.joinToString(". "))
    }

    fun either(api: Probe?, web: Probe?): AccessCheck.Done {
        val parts = listOfNotNull(api?.detail, web?.detail)
        if (parts.isEmpty()) return AccessCheck.Done(false, "Set a Web UI URL in settings.")
        val ok = api?.ok == true || web?.ok == true
        return AccessCheck.Done(ok, parts.joinToString(". "))
    }

    fun modelIds(raw: String): List<String> {
        return runCatching {
            val root = json.parseToJsonElement(raw).jsonObject
            root["data"]?.jsonArray.orEmpty().mapNotNull { el ->
                el.jsonObject["id"]?.jsonPrimitive?.content
            }
        }.getOrDefault(emptyList())
    }
}

class ProviderAccess(
    private val settings: SettingsRepository,
    private val oauth: OAuthService,
    private val http: OkHttpClient = HttpClients.derived(
        connectSec = 8,
        readSec = 15,
        cookieJar = MemoryCookieJar(),
    ),
) {
    suspend fun check(snapshot: BuilderSettings = settings.settings.value): AccessCheck.Done =
        withContext(Dispatchers.IO) {
            val platform = AiPlatforms.of(snapshot.provider)
            if (snapshot.provider == LlmProvider.HERMES) {
                val webUi = HermesUrls.webUi(snapshot)
                if (webUi.isBlank()) {
                    return@withContext AccessCheck.Done(false, missingCreds(snapshot.provider))
                }
                val web = probeWebUi(webUi, snapshot.apiKey)
                val apiBase = HermesUrls.apiBase(snapshot)
                val api = if (apiBase.isNotBlank() && apiBase != webUi) {
                    probeApi(snapshot, platform, apiBase)
                } else {
                    null
                }
                return@withContext AccessReport.either(api, web)
            }
            val apiBase = settings.effectiveBaseUrl(snapshot)
            if (apiBase.isBlank()) {
                return@withContext AccessCheck.Done(false, missingCreds(snapshot.provider))
            }
            AccessReport.combine(probeApi(snapshot, platform, apiBase), null)
        }

    private fun probeApi(snapshot: BuilderSettings, platform: AiPlatform, base: String): Probe {
        if (!EndpointPolicy.allowed(base)) {
            return Probe(false, "HTTP is only allowed to private LAN hosts. Use HTTPS otherwise.")
        }
        if (!CredentialResolver.readyForAsk(snapshot) && !platform.keyOptional) {
            return Probe(false, missingCreds(snapshot.provider))
        }
        val bearer = runCatching { oauth.bearer(snapshot.provider) }.getOrNull()
            ?: CredentialResolver.bearer(snapshot)
        if (!platform.keyOptional && bearer.isNullOrBlank()) {
            return Probe(false, missingCreds(snapshot.provider))
        }
        val latest = settings.viewAs(snapshot.provider)
        val oauthLive = CredentialResolver.tokens(latest)
            ?.valid(System.currentTimeMillis()) == true &&
            !bearer.isNullOrBlank() &&
            bearer == latest.oauthAccess
        val fallbackApiKey = latest.apiKey.trim().ifBlank { null }
        val url = modelsUrl(platform, base)
        var activeBearer = bearer
        var activeOauth = oauthLive
        val tried = mutableSetOf<String>()
        var attempts = 0
        while (attempts < 3) {
            val reqBuilder = Request.Builder().url(url).get()
            if (!activeBearer.isNullOrBlank()) {
                if (platform.chatKind == ChatKind.ANTHROPIC_MESSAGES) {
                    if (activeOauth) {
                        reqBuilder.header("Authorization", "Bearer $activeBearer")
                        reqBuilder.header("anthropic-beta", "oauth-2024-10-22")
                    } else {
                        reqBuilder.header("x-api-key", activeBearer)
                    }
                    reqBuilder.header("anthropic-version", "2023-06-01")
                } else {
                    reqBuilder.header("Authorization", "Bearer $activeBearer")
                }
            }
            platform.extraHeaders.forEach { (k, v) -> reqBuilder.header(k, v) }
            val result = try {
                http.newCall(reqBuilder.build()).execute().use { resp ->
                    resp.code to resp.body?.string().orEmpty()
                }
            } catch (_: Throwable) {
                return Probe(false, "Could not reach the model.")
            }
            val (code, body) = result
            if (activeOauth && attempts < 2 && AiTools.isAuthError(code, body)) {
                activeBearer?.trim()?.takeIf { it.isNotEmpty() }?.let { tried += it }
                val refreshed = oauth.forceRefresh(snapshot.provider)
                    ?.trim()
                    ?.takeIf { it.isNotEmpty() && it !in tried }
                if (refreshed != null) {
                    activeBearer = refreshed
                    activeOauth = true
                    attempts += 1
                    continue
                }
                oauth.invalidateAccessToken(snapshot.provider)
                val key = fallbackApiKey?.takeIf { it !in tried }
                if (key != null) {
                    activeBearer = key
                    activeOauth = false
                    attempts += 1
                    continue
                }
            }
            return AccessReport.fromModels(code, body, settings.effectiveModel(snapshot))
        }
        return Probe(false, "Could not reach the model.")
    }

    private fun probeWebUi(base: String, password: String): Probe {
        if (!EndpointPolicy.allowed(base)) {
            return Probe(false, "Web UI blocked: HTTP is only allowed to private LAN hosts.")
        }
        return HermesWebUi.probe(http, base, password)
    }

    private fun modelsUrl(platform: AiPlatform, base: String): String {
        return when (platform.chatKind) {
            ChatKind.OPENAI_CHAT -> "${AiPlatforms.chatRoot(base)}/models"
            ChatKind.ANTHROPIC_MESSAGES -> {
                val root = base.trimEnd('/')
                if (root.endsWith("/v1")) "$root/models" else "$root/v1/models"
            }
        }
    }

    private fun missingCreds(provider: LlmProvider): String {
        val platform = AiPlatforms.of(provider)
        return when {
            provider == LlmProvider.HERMES -> "Set a Web UI URL in settings."
            platform.needsBaseUrl && platform.keyOptional -> "Set a base URL in settings."
            platform.needsBaseUrl -> "Set a base URL and API key in settings."
            else -> "Sign in or paste an API key in settings."
        }
    }
}
