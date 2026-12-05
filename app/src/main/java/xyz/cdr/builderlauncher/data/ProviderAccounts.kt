package xyz.cdr.builderlauncher.data

import kotlinx.serialization.Serializable
import xyz.cdr.builderlauncher.ai.AiPlatforms
import xyz.cdr.builderlauncher.ai.oauth.CredentialResolver
import xyz.cdr.builderlauncher.ai.oauth.OAuthTokens

@Serializable
data class ProviderAccount(
    val apiKey: String = "",
    val oauthAccess: String = "",
    val oauthRefresh: String = "",
    val oauthExpiresAtEpochMs: Long = 0L,
    val oauthAccount: String = "",
    val model: String = "",
    val baseUrl: String = "",
    val openInHermex: Boolean = false,
    val webUrl: String = "",
) {
    fun apply(base: BuilderSettings, provider: LlmProvider): BuilderSettings = base.copy(
        provider = provider,
        apiKey = apiKey,
        oauthAccess = oauthAccess,
        oauthRefresh = oauthRefresh,
        oauthExpiresAtEpochMs = oauthExpiresAtEpochMs,
        oauthAccount = oauthAccount,
        model = model,
        hermesBaseUrl = baseUrl,
        hermesOpenInHermex = if (provider == LlmProvider.HERMES) openInHermex else base.hermesOpenInHermex,
        hermesWebUrl = webUrl,
    )

    companion object {
        fun of(settings: BuilderSettings) = ProviderAccount(
            apiKey = settings.apiKey,
            oauthAccess = settings.oauthAccess,
            oauthRefresh = settings.oauthRefresh,
            oauthExpiresAtEpochMs = settings.oauthExpiresAtEpochMs,
            oauthAccount = settings.oauthAccount,
            model = settings.model,
            baseUrl = settings.hermesBaseUrl,
            openInHermex = settings.hermesOpenInHermex,
            webUrl = settings.hermesWebUrl,
        )
    }
}

object ProviderAccounts {
    fun remember(
        accounts: Map<String, ProviderAccount>,
        settings: BuilderSettings,
    ): Map<String, ProviderAccount> = accounts + (settings.provider.name to ProviderAccount.of(settings))

    fun saveOAuth(
        accounts: Map<String, ProviderAccount>,
        current: BuilderSettings,
        provider: LlmProvider,
        tokens: OAuthTokens,
    ): Pair<Map<String, ProviderAccount>, BuilderSettings> {
        if (current.provider == provider) {
            val nextSettings = current.copy(
                oauthAccess = tokens.accessToken,
                oauthRefresh = tokens.refreshToken.ifBlank { current.oauthRefresh },
                oauthExpiresAtEpochMs = tokens.expiresAtEpochMs,
                oauthAccount = tokens.account.ifBlank { current.oauthAccount },
            )
            return remember(accounts, nextSettings) to nextSettings
        }
        val existing = accounts[provider.name] ?: ProviderAccount()
        val updated = existing.copy(
            oauthAccess = tokens.accessToken,
            oauthRefresh = tokens.refreshToken.ifBlank { existing.oauthRefresh },
            oauthExpiresAtEpochMs = tokens.expiresAtEpochMs,
            oauthAccount = tokens.account.ifBlank { existing.oauthAccount },
        )
        val nextAccounts = remember(accounts, current) + (provider.name to updated)
        return nextAccounts to current
    }

    fun view(
        accounts: Map<String, ProviderAccount>,
        current: BuilderSettings,
        provider: LlmProvider,
    ): BuilderSettings {
        if (current.provider == provider) return current
        val stored = accounts[provider.name]
        return if (stored != null) {
            stored.apply(current, provider)
        } else {
            current.copy(provider = provider).clearedOAuth().copy(
                apiKey = "",
                model = "",
                hermesBaseUrl = AiPlatforms.of(provider).defaultLocalBase.orEmpty(),
            )
        }
    }

    fun connected(
        accounts: Map<String, ProviderAccount>,
        current: BuilderSettings,
        nowMs: Long = System.currentTimeMillis(),
    ): List<LlmProvider> {
        return LlmProvider.entries.filter { provider ->
            if (AiPlatforms.of(provider).needsBaseUrl &&
                provider != current.provider &&
                accounts[provider.name] == null
            ) {
                return@filter false
            }
            CredentialResolver.readyForAsk(view(accounts, current, provider), nowMs)
        }
    }
}
