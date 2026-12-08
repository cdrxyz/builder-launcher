package xyz.cdr.builderlauncher.ai.oauth

import org.junit.Assert.assertEquals
import org.junit.Test
import xyz.cdr.builderlauncher.ai.OAuthSpec

class PkcePasteFlowTest {
    @Test
    fun completeSendsDecodedPastedState() {
        val spec = OAuthSpec.PkcePaste(
            clientId = "client-1",
            authorizeUrl = "https://auth.example.com/authorize",
            tokenUrl = "https://auth.example.com/token",
            redirectUri = "https://auth.example.com/callback",
            scope = "read",
            allowedHosts = setOf("auth.example.com"),
        )
        val rawState = "state+with/chars=1"
        val encodedState = "state%2Bwith%2Fchars%3D1"
        val session = PkceSession(
            verifier = "verifier-123",
            state = rawState,
            authorizeUrl = "https://auth.example.com/authorize?state=$encodedState",
        )
        var sentFields: Map<String, String> = emptyMap()
        val poster = FormPoster { _, fields, _ ->
            sentFields = fields
            FormResponse(200, """{"access_token":"tok-1","refresh_token":"ref-1","expires_in":3600}""")
        }
        val tokens = PkcePasteFlow.complete(
            poster = poster,
            spec = spec,
            session = session,
            pasted = "https://auth.example.com/callback?code=abc%2B123&state=$encodedState",
            nowMs = 1_000L,
        )
        assertEquals("tok-1", tokens.accessToken)
        assertEquals("abc+123", sentFields["code"])
        assertEquals(rawState, sentFields["state"])
    }
}
