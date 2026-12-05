package xyz.cdr.builderlauncher.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class LocalListsTest {
    private fun store(): Pair<File, LocalLists> {
        val dir = createTempDirectory("lists").toFile()
        val file = File(dir, "lists.json")
        return file to LocalLists(file)
    }

    @Test
    fun removeRecordsATombstoneThatSurvivesRelaunch() {
        val (file, first) = store()
        val gone = LocalItem(id = "n-gone", kind = "note", text = "gone")
        val keep = LocalItem(id = "t-keep", kind = "todo", text = "keep")
        first.replaceAll(listOf(gone, keep), deleted = emptyList())
        first.remove(gone.id)
        val again = LocalLists(file)
        assertEquals(listOf("keep"), again.items.value.map { it.text })
        assertTrue(again.deletedIds.value.contains(gone.id))
        assertFalse(again.items.value.any { it.id == gone.id })
    }

    @Test
    fun tombstoneHidesACopyLeftInTheFile() {
        val (file, first) = store()
        val gone = LocalItem(id = "n-gone", kind = "note", text = "gone")
        first.replaceAll(listOf(gone), deleted = emptyList())
        val before = file.readText()
        first.remove(gone.id)
        file.writeText(before)
        val again = LocalLists(file)
        assertFalse(again.items.value.any { it.id == gone.id })
        assertTrue(again.deletedIds.value.contains(gone.id))
    }

    @Test
    fun replaceAllKeepsADeletedNoteDeleted() {
        val (file, first) = store()
        val gone = LocalItem(id = "n-gone", kind = "note", text = "gone")
        val keep = LocalItem(id = "n-keep", kind = "note", text = "keep")
        first.replaceAll(listOf(gone, keep), deleted = listOf(gone.id))
        val again = LocalLists(file)
        assertEquals(listOf(keep.id), again.items.value.map { it.id })
        assertTrue(again.deletedIds.value.contains(gone.id))
    }

    @Test
    fun toggleCompleteStampsUpdatedAtBothWaysSoSyncSeesAReopen() {
        val (file, lists) = store()
        val task = LocalItem(id = "t1", kind = "todo", text = "buy screws", createdAt = 100)
        lists.replaceAll(listOf(task), deleted = emptyList())

        lists.toggleComplete(task.id, now = 2_000)
        assertEquals(listOf(2_000L), lists.items.value.map { it.completedAt })
        assertEquals(listOf(2_000L), lists.items.value.map { it.updatedAt })

        // Reopening clears completedAt but must raise updatedAt above the
        // completion stamp, or BackupMerge.stamp keeps the done copy newer
        // and sync resurrects the checkmark forever.
        lists.toggleComplete(task.id, now = 3_000)
        val reopened = lists.items.value.single()
        assertNull(reopened.completedAt)
        assertEquals(3_000L, reopened.updatedAt)
        assertEquals(3_000L, LocalLists(file).items.value.single().updatedAt)
    }

    @Test
    fun memoryPrefsPersistsBooleansAndOtherPrimitives() {
        val prefs = MemoryPrefs()
        assertFalse(prefs.getBoolean("flag", false))
        assertTrue(prefs.getBoolean("flag", true))
        prefs.edit()
            .putBoolean("flag", true)
            .putString("name", "builder")
            .putInt("count", 42)
            .putLong("stamp", 99L)
            .putFloat("ratio", 1.5f)
            .putStringSet("tags", mutableSetOf("a", "b"))
            .apply()
        assertTrue(prefs.getBoolean("flag", false))
        assertEquals("builder", prefs.getString("name", ""))
        assertEquals(42, prefs.getInt("count", 0))
        assertEquals(99L, prefs.getLong("stamp", 0L))
        assertEquals(1.5f, prefs.getFloat("ratio", 0f), 0.0001f)
        assertEquals(setOf("a", "b"), prefs.getStringSet("tags", null))

        prefs.edit().putBoolean("flag", false).apply()
        assertFalse(prefs.getBoolean("flag", true))
        prefs.edit().clear().apply()
        assertFalse(prefs.contains("flag"))
        assertFalse(prefs.contains("name"))
    }

    @Test
    fun atomicFileWriteReplacesContentWithoutLeavingTempFiles() {
        val dir = createTempDirectory("atomic-write").toFile()
        val file = File(dir, "state.json")
        AtomicFileWrite.writeText(file, """{"v":1}""")
        assertEquals("""{"v":1}""", file.readText())
        AtomicFileWrite.writeText(file, """{"v":2}""")
        assertEquals("""{"v":2}""", file.readText())
        val leftoverTmp = dir.listFiles().orEmpty().filter { it.name.endsWith(".tmp") }
        assertTrue(leftoverTmp.isEmpty())
    }

    @Test
    fun rapidAdditionsNeverCollideOnId() {
        val (file, lists) = store()
        val ids = (1..25).map { lists.add("todo", "item-$it") }
        assertEquals(25, ids.distinct().size)
        assertEquals(25, LocalLists(file).items.value.size)
    }
}
