package xyz.cdr.builderlauncher.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HermesActivityTest {
    @Test
    fun reducesToolStartCompleteReasoningApprovalAndClarify() {
        var state = HermesActivityState(sessionId = "sess-1")

        val reasoning = HermesActivityParser.parseEvent("reasoning", """{"text":"Inspecting repo"}""", "sess-1")
        state = HermesActivityParser.reduce(state, reasoning)
        val reasoning2 = HermesActivityParser.parseEvent("reasoning", """{"text":" files"}""", "sess-1")
        state = HermesActivityParser.reduce(state, reasoning2)
        assertEquals(1, state.items.size)
        assertEquals("Inspecting repo files", state.items.first().detail)

        val toolStart = HermesActivityParser.parseEvent(
            "tool",
            """{"tid":"t1","name":"terminal","args":{"command":"git status"}}""",
            "sess-1",
        )
        state = HermesActivityParser.reduce(state, toolStart)
        assertEquals(2, state.items.size)
        assertTrue(state.items.last().running)
        assertEquals("git status", state.items.last().summary)

        val approval = HermesActivityParser.parseEvent(
            "approval",
            """{"pending":{"approval_id":"apr-1","command":"rm -rf build","description":"Clean build dir"},"pending_count":1}""",
            "sess-1",
        )
        state = HermesActivityParser.reduce(state, approval)
        assertNotNull(state.pendingApproval)
        assertEquals("apr-1", state.pendingApproval?.approvalId)
        assertEquals("rm -rf build", state.pendingApproval?.command)

        val toolDone = HermesActivityParser.parseEvent(
            "tool_complete",
            """{"tid":"t1","name":"terminal","duration":0.42,"preview":"nothing to commit","is_error":false}""",
            "sess-1",
        )
        state = HermesActivityParser.reduce(state, toolDone)
        assertEquals(2, state.items.size)
        assertFalse(state.items.last().running)
        assertEquals("nothing to commit", state.items.last().detail)
        assertEquals("0.4s", HermesActivityParser.formatDuration(state.items.last().durationSec))

        val clearedApproval = HermesActivityParser.parseEvent("approval", """{"pending":null,"pending_count":0}""", "sess-1")
        state = HermesActivityParser.reduce(state, clearedApproval)
        assertNull(state.pendingApproval)

        val clarify = HermesActivityParser.parseEvent(
            "clarify",
            """{"pending":{"clarify_id":"c1","question":"Run full suite?","choices_offered":["Yes","No"]}}""",
            "sess-1",
        )
        state = HermesActivityParser.reduce(state, clarify)
        assertEquals("Run full suite?", state.pendingClarify?.question)
        assertEquals(listOf("Yes", "No"), state.pendingClarify?.choices)

        assertEquals("1 tool", HermesActivityParser.summaryLabel(state.items))
    }
}
