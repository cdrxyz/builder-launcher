package xyz.cdr.builderlauncher.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class HabitStoreDirtyWriteTest {
    @Test
    fun toggleOnlyWritesMarksFile() {
        val dir = File.createTempFile("habit-store-dirty", "").also { it.delete(); it.mkdirs() }
        try {
            val habitsFile = File(dir, "habits.json")
            val marksFile = File(dir, "habit-marks.json")
            val deletedFile = File(dir, "deleted-habit-ids.json")
            val store = HabitStore(habitsFile, marksFile, deletedFile)

            val added = store.add(HabitDraft("Stretch", HabitKind.DAILY, times = listOf(8 * 60)), now = 1_000L)
            assertTrue(habitsFile.exists())
            assertFalse(marksFile.exists())
            assertFalse(deletedFile.exists())

            val habitsBefore = habitsFile.readText()
            habitsFile.setLastModified(1_000L)
            val stampBefore = habitsFile.lastModified()

            store.toggle(added.id, slotAt = 2_000L, now = 3_000L)
            assertTrue(marksFile.exists())
            assertFalse(deletedFile.exists())
            assertEquals(stampBefore, habitsFile.lastModified())
            assertEquals(habitsBefore, habitsFile.readText())
            assertTrue(Habits.done(store.state.value.marks, added.id, 2_000L))
        } finally {
            dir.deleteRecursively()
        }
    }
}
