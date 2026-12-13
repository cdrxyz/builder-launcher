package xyz.cdr.builderlauncher.ai

import org.junit.Assert.assertEquals
import org.junit.Test

class HermesModelsTest {
    @Test
    fun parsesAndFormatsProviderPrefixedSelection() {
        val parsed = HermesModels.parseSelection("@anthropic:claude-sonnet-4-5")
        assertEquals("claude-sonnet-4-5", parsed.model)
        assertEquals("anthropic", parsed.providerId)
        assertEquals("@anthropic:claude-sonnet-4-5", parsed.raw)

        assertEquals("@openai:gpt-4.1", HermesModels.formatValue("gpt-4.1", "openai"))
        assertEquals("", HermesModels.formatValue("default", "openai"))
    }

    @Test
    fun parsesWebUiDirectAndOpenAiCatalogFormats() {
        val webui = HermesModels.parseCatalog(
            """
            {
              "default_model": "claude-sonnet-4-5",
              "active_provider": "anthropic",
              "groups": [
                {
                  "provider_id": "anthropic",
                  "name": "Anthropic",
                  "models": [{"id": "claude-sonnet-4-5", "name": "Claude Sonnet 4.5", "provider_id": "anthropic"}],
                  "extra_models": [{"id": "claude-opus-4", "label": "Claude Opus 4", "provider_id": "anthropic"}]
                },
                {
                  "provider_id": "openai",
                  "name": "OpenAI",
                  "models": [{"id": "gpt-4.1", "name": "GPT-4.1", "provider_id": "openai"}]
                }
              ]
            }
            """.trimIndent(),
        )
        assertEquals(2, webui.groups.size)
        assertEquals(3, webui.totalModels)
        assertEquals("Claude Sonnet 4.5 (Anthropic)", HermesModels.displayLabel("@anthropic:claude-sonnet-4-5", webui))
        assertEquals("default (claude-sonnet-4-5)", HermesModels.displayLabel("", webui))

        val filtered = HermesModels.filterGroups(webui.groups, "anthropic opus")
        assertEquals(1, filtered.size)
        assertEquals("claude-opus-4", filtered.first().models.single().bareId)

        val direct = HermesModels.parseCatalog(
            """
            {
              "providers": [
                {"slug": "nous", "name": "Nous Portal", "authenticated": true, "models": ["hermes-4-70b", "hermes-4-405b"], "unavailable_models": ["hermes-4-405b"]},
                {"slug": "hidden", "name": "Hidden", "authenticated": false, "models": ["secret"]}
              ]
            }
            """.trimIndent(),
        )
        assertEquals(1, direct.groups.size)
        assertEquals("hermes-4-70b", direct.groups.single().models.single().bareId)

        val openai = HermesModels.parseCatalog(
            """{"data":[{"id":"anthropic/claude-sonnet-4","owned_by":"system"},{"id":"openai/gpt-4o","owned_by":"openai"}]}""",
        )
        assertEquals(2, openai.groups.size)
    }

    @Test
    fun newSessionAndStartBodiesIncludeModelProvider() {
        assertEquals(
            """{"model":"claude-sonnet-4-5","model_provider":"anthropic"}""",
            HermesWebUi.newSessionBody("@anthropic:claude-sonnet-4-5"),
        )
        assertEquals(
            """{"session_id":"s1","message":"hi","model":"claude-sonnet-4-5","model_provider":"anthropic","explicit_model_pick":true}""",
            HermesWebUi.startBody("s1", "hi", "@anthropic:claude-sonnet-4-5"),
        )
        assertEquals(
            """{"session_id":"s1","choice":"once","approval_id":"apr-1"}""",
            HermesWebUi.approvalBody("s1", "once", "apr-1"),
        )
        assertEquals(
            """{"session_id":"s1","response":"Yes","clarify_id":"clr-1"}""",
            HermesWebUi.clarifyBody("s1", "Yes", "clr-1"),
        )
    }
}
