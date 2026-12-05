package xyz.cdr.builderlauncher.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.ai.oauth.OAuthTokens

class ProviderAccountsTest {
    @Test
    fun rememberKeepsEachProviderWhenSwitching() {
        val hermes = BuilderSettings(
            provider = LlmProvider.HERMES,
            hermesBaseUrl = "http://192.168.1.10:8642",
            hermesOpenInHermex = true,
            hermesWebUrl = "http://192.168.1.10:9119",
        )
        val grok = hermes.copy(
            provider = LlmProvider.XAI,
            apiKey = "sk-x",
            oauthAccess = "tok",
            oauthRefresh = "ref",
            oauthExpiresAtEpochMs = 9,
            oauthAccount = "you",
        )
        val stored = ProviderAccounts.remember(
            ProviderAccounts.remember(emptyMap(), hermes),
            grok,
        )
        val back = ProviderAccounts.view(stored, grok, LlmProvider.HERMES)
        assertEquals(LlmProvider.HERMES, back.provider)
        assertEquals("http://192.168.1.10:8642", back.hermesBaseUrl)
        assertTrue(back.hermesOpenInHermex)
        assertEquals("http://192.168.1.10:9119", back.hermesWebUrl)
        val xai = ProviderAccounts.view(stored, back, LlmProvider.XAI)
        assertEquals("sk-x", xai.apiKey)
        assertEquals("tok", xai.oauthAccess)
        assertEquals("you", xai.oauthAccount)
    }

    @Test
    fun connectedListsHermesAndSignedInCloud() {
        val current = BuilderSettings(provider = LlmProvider.HERMES, hermesBaseUrl = "http://10.0.0.2:8642")
        val accounts = mapOf(
            LlmProvider.XAI.name to ProviderAccount(apiKey = "sk-x"),
            LlmProvider.OPENAI.name to ProviderAccount(),
        )
        val connected = ProviderAccounts.connected(accounts, current, nowMs = 0L)
        assertEquals(listOf(LlmProvider.HERMES, LlmProvider.XAI), connected)
        assertTrue(LlmProvider.OPENAI !in connected)
    }

    @Test
    fun saveOAuthTargetsSpecifiedProviderWithoutCorruptingActiveProvider() {
        val hermes = BuilderSettings(
            provider = LlmProvider.HERMES,
            hermesBaseUrl = "http://192.168.1.10:8642",
            apiKey = "hermes-secret",
        )
        val initialAccounts = mapOf(
            LlmProvider.OPENAI.name to ProviderAccount(
                apiKey = "sk-old",
                oauthAccess = "expired",
                oauthRefresh = "keep-refresh",
                oauthAccount = "alice@example.com",
                model = "gpt-4o",
            ),
        )
        val refreshed = OAuthTokens(
            accessToken = "fresh-access",
            refreshToken = "",
            expiresAtEpochMs = 999_999L,
            account = "",
        )
        val (nextAccounts, nextCurrent) = ProviderAccounts.saveOAuth(
            accounts = initialAccounts,
            current = hermes,
            provider = LlmProvider.OPENAI,
            tokens = refreshed,
        )
        assertEquals(hermes, nextCurrent)
        assertEquals("", nextCurrent.oauthAccess)
        val openai = ProviderAccounts.view(nextAccounts, nextCurrent, LlmProvider.OPENAI)
        assertEquals("fresh-access", openai.oauthAccess)
        assertEquals("keep-refresh", openai.oauthRefresh)
        assertEquals("alice@example.com", openai.oauthAccount)
        assertEquals(999_999L, openai.oauthExpiresAtEpochMs)
        assertEquals("sk-old", openai.apiKey)
        assertEquals("gpt-4o", openai.model)

        val activeOpenAi = ProviderAccounts.view(nextAccounts, nextCurrent, LlmProvider.OPENAI)
        val (_, updatedActive) = ProviderAccounts.saveOAuth(
            accounts = nextAccounts,
            current = activeOpenAi,
            provider = LlmProvider.OPENAI,
            tokens = OAuthTokens("newer-access", "newer-refresh", 1_500_000L, "bob@example.com"),
        )
        assertEquals("newer-access", updatedActive.oauthAccess)
        assertEquals("newer-refresh", updatedActive.oauthRefresh)
        assertEquals("bob@example.com", updatedActive.oauthAccount)
    }
}
