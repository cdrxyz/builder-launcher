package xyz.cdr.builderlauncher.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.data.BuilderSettings

class ProviderHandoffTest {
    @Test
    fun promptPrefersDraftOverLastQuestion() {
        assertEquals("new draft", ProviderHandoff.prompt("? new draft", "old question"))
        assertEquals("new draft", ProviderHandoff.prompt("new draft", "old question"))
        assertEquals("old question", ProviderHandoff.prompt("?", "old question"))
        assertEquals("old question", ProviderHandoff.prompt("  ", " old question "))
        assertEquals("", ProviderHandoff.prompt("?", null))
    }

    @Test
    fun labelsMatchTheConsumerApps() {
        assertEquals("Grok", ProviderHandoff.label(LlmProvider.XAI))
        assertEquals("ChatGPT", ProviderHandoff.label(LlmProvider.OPENAI))
        assertEquals("Claude", ProviderHandoff.label(LlmProvider.ANTHROPIC))
        assertEquals("Hermes", ProviderHandoff.label(LlmProvider.HERMES))
        assertEquals("Nous Portal", ProviderHandoff.label(LlmProvider.NOUS))
        assertEquals("https://portal.nousresearch.com/", ProviderHandoff.webUrl(LlmProvider.NOUS, "hello", null))
        assertEquals("open Grok", ProviderHandoff.contentDescription(LlmProvider.XAI))
    }

    @Test
    fun grokUrlPrefillsQ() {
        assertEquals(
            "https://grok.com/?q=compare%20kotlin%20and%20rust",
            ProviderHandoff.webUrl(LlmProvider.XAI, "compare kotlin and rust", null),
        )
        assertEquals("ai.x.grok", ProviderHandoff.appPackage(LlmProvider.XAI))
    }

    @Test
    fun chatgptAndClaudePrefillNewChats() {
        assertEquals(
            "https://chatgpt.com/?q=hello",
            ProviderHandoff.webUrl(LlmProvider.OPENAI, "hello", null),
        )
        assertEquals(
            "https://claude.ai/new?q=hello",
            ProviderHandoff.webUrl(LlmProvider.ANTHROPIC, "hello", null),
        )
        assertEquals("com.openai.chatgpt", ProviderHandoff.appPackage(LlmProvider.OPENAI))
        assertEquals("com.anthropic.claude", ProviderHandoff.appPackage(LlmProvider.ANTHROPIC))
    }

    @Test
    fun emptyPromptOpensTheAppWithoutQuery() {
        assertEquals("https://grok.com/", ProviderHandoff.webUrl(LlmProvider.XAI, "", null))
    }

    @Test
    fun hermesOpensWebUiAndPrefillsPromptQuery() {
        val settings = BuilderSettings(
            provider = LlmProvider.HERMES,
            hermesBaseUrl = "http://192.168.1.10:8642",
            hermesWebUrl = "http://192.168.1.10:9119",
        )
        assertEquals(
            "http://192.168.1.10:9119/?q=compare%20kotlin%20and%20rust",
            ProviderHandoff.webUrl(settings, "compare kotlin and rust"),
        )
        assertEquals(
            "http://192.168.1.10:9119/?q=secret",
            ProviderHandoff.webUrl(
                LlmProvider.HERMES,
                "secret",
                HermesUrls.webUi(settings),
            ),
        )
        assertNull(ProviderHandoff.appPackage(LlmProvider.HERMES))
    }

    @Test
    fun hermesEmptyPromptAndExistingQueryParamsWorkCleanly() {
        assertEquals(
            "http://192.168.1.10:9119/",
            ProviderHandoff.webUrl(LlmProvider.HERMES, "", "http://192.168.1.10:9119"),
        )
        assertEquals(
            "http://192.168.1.10:9119/",
            ProviderHandoff.webUrl(LlmProvider.HERMES, "   ", "http://192.168.1.10:9119/"),
        )
        assertEquals(
            "http://192.168.1.10:9119/?session=abc&q=hello%20world",
            ProviderHandoff.webUrl(LlmProvider.HERMES, "hello world", "http://192.168.1.10:9119/?session=abc"),
        )
        assertEquals(
            "http://192.168.1.10:9119/?session=abc",
            ProviderHandoff.webUrl(LlmProvider.HERMES, "", "http://192.168.1.10:9119/?session=abc"),
        )
        assertNull(ProviderHandoff.webUrl(LlmProvider.HERMES, "secret", "  "))
    }

    @Test
    fun hermesDerivesWebUiFromApiPortAndKeepsHermexOption() {
        val apiOnly = BuilderSettings(
            provider = LlmProvider.HERMES,
            hermesBaseUrl = "http://192.168.1.10:8642",
        )
        assertEquals(
            "http://192.168.1.10:9119/?q=ping",
            ProviderHandoff.webUrl(apiOnly, "ping"),
        )
        assertNull(ProviderHandoff.appPackage(LlmProvider.HERMES))
        assertNull(ProviderHandoff.appPackage(LlmProvider.HERMES, openHermex = false))
        assertEquals(ProviderHandoff.HERMEX_PACKAGE, ProviderHandoff.appPackage(LlmProvider.HERMES, openHermex = true))
        assertEquals(
            listOf("com.uzairansar.hermex", "com.hermex.android"),
            ProviderHandoff.HERMEX_PACKAGES,
        )
        assertEquals(
            listOf("hermes-agent://new-chat", "hermex://new-chat"),
            ProviderHandoff.HERMEX_DEEP_LINKS,
        )
    }

    @Test
    fun longPromptsAreCappedForTheQueryString() {
        val long = "a".repeat(5000)
        val url = ProviderHandoff.webUrl(LlmProvider.XAI, long, null)!!
        val q = url.substringAfter("q=")
        assertEquals(4000, q.length)
        assertTrue(q.all { it == 'a' })
    }
}
