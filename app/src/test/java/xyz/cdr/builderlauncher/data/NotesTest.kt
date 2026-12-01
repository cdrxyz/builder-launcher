package xyz.cdr.builderlauncher.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class NotesTest {
    private fun note(
        text: String,
        id: String = text,
        createdAt: Long = 0,
        updatedAt: Long = 0,
        order: Long = 0,
    ) = LocalItem(id = id, kind = "note", text = text, createdAt = createdAt, updatedAt = updatedAt, order = order)

    @Test
    fun sortedByDateEditedNewestFirst() {
        val items = listOf(
            note("old", id = "1", createdAt = 10),
            LocalItem("t", "todo", "ignore", createdAt = 99),
            note("mid", id = "2", createdAt = 20, updatedAt = 40),
            note("new", id = "3", createdAt = 5, updatedAt = 80),
        )
        assertEquals(listOf("new", "mid", "old"), Notes.of(items).map { it.text })
    }

    @Test
    fun placedNoteRanksByOrderThenANewerNoteStaysFirst() {
        val items = listOf(
            note("older", id = "1", createdAt = 5000, updatedAt = 7000, order = 7998),
            note("newer", id = "2", createdAt = 6000, updatedAt = 6000, order = 7999),
            note("fresh", id = "3", createdAt = 9000),
            LocalItem("t", "todo", "ignore", createdAt = 99999, order = 1),
        )
        assertEquals(7998L, Notes.rank(items[0]))
        assertEquals(7999L, Notes.rank(items[1]))
        assertEquals(9000L, Notes.rank(items[2]))
        assertEquals(listOf("fresh", "newer", "older"), Notes.of(items).map { it.text })
    }

    @Test
    fun titleIsFirstNonBlankLineWithoutHeadingMarks() {
        assertEquals("Ship notes", Notes.title("# Ship notes\n\nbody"))
        assertEquals("Ship notes", Notes.title("Ship notes\nmore"))
        assertEquals("untitled", Notes.title("  \n\n"))
    }

    @Test
    fun queryMatchesNotesPrefixesOnly() {
        assertTrue(Notes.matchesQuery("n"))
        assertTrue(Notes.matchesQuery("note"))
        assertTrue(Notes.matchesQuery("notes"))
        assertTrue(Notes.matchesQuery("NOTES"))
        assertFalse(Notes.matchesQuery(""))
        assertFalse(Notes.matchesQuery("hub"))
        assertFalse(Notes.matchesQuery("notesapp"))
    }

    @Test
    fun draftStripsNotePrefix() {
        assertEquals("ship it", Notes.draftFromInput("+ship it"))
        assertEquals("ship it", Notes.draftFromInput("+ ship it"))
        assertEquals("", Notes.draftFromInput("+"))
        assertEquals("", Notes.draftFromInput("+ "))
    }

    @Test
    fun expandAddsH1OnFirstLine() {
        assertEquals("# ", Notes.headingDraft(""))
        assertEquals("# ship it", Notes.headingDraft("ship it"))
        assertEquals("# ship it\n\nbody", Notes.headingDraft("ship it\n\nbody"))
        assertEquals("# Title", Notes.headingDraft("# Title"))
        assertEquals("## already", Notes.headingDraft("## already"))
    }

    @Test
    fun leavingEditorStoresTheSameDraftAsBack() {
        val draft = "  # ship it\n\nbody  "
        val saved = Notes.leave(id = null, draft = draft)
        assertEquals("# ship it\n\nbody", saved?.text)
        assertNull(saved?.id)
        assertEquals(saved, Notes.leave(id = "n1", draft = draft)?.copy(id = null))
        assertEquals("n1", Notes.leave(id = "n1", draft = draft)?.id)
    }

    @Test
    fun blankEditorIsNotStoredOnLeave() {
        assertNull(Notes.leave(id = null, draft = "  \n"))
        assertNull(Notes.leave(id = "n1", draft = ""))
    }

    @Test
    fun editedLabelIsDayMonthTime() {
        assertEquals(
            "7 Sep 15:42",
            Notes.editedLabel(1_788_795_720_000L, Locale.US, java.util.TimeZone.getTimeZone("UTC")),
        )
    }
}
