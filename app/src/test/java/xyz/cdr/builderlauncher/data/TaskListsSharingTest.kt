package xyz.cdr.builderlauncher.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.backup.BackupDocument
import xyz.cdr.builderlauncher.backup.BackupMerge
import xyz.cdr.builderlauncher.backup.SharedDocument
import xyz.cdr.builderlauncher.backup.SharedMember
import xyz.cdr.builderlauncher.backup.SharedResource
import java.nio.file.Files

class TaskListsSharingTest {
    @Test
    fun prioritiesIsolatesFromCustomListsAndMoveToListUpdatesCleanly() {
        val dir = Files.createTempDirectory("lists-test").toFile()
        val store = LocalLists(dir.resolve("lists.json"))
        val p1 = store.add("todo", "Ship release")
        val listId = store.addTaskList("Groceries", now = 100L)
        val g1 = store.add("todo", "Milk", listId = listId)

        val priorities = HomeTodos.ofPriorities(store.items.value)
        assertEquals(listOf(p1), priorities.map { it.id })
        assertEquals(listOf(g1), HomeTodos.of(store.items.value, listId).map { it.id })

        store.moveToList(p1, listId, now = 500L)
        assertTrue(HomeTodos.ofPriorities(store.items.value).isEmpty())
        val moved = HomeTodos.of(store.items.value, listId).first { it.id == p1 }
        assertEquals(listId, moved.listId)
        assertEquals(0L, moved.order)
        assertEquals(500L, moved.updatedAt)

        store.renameTaskList(listId, "Weekly Groceries", now = 600L)
        assertEquals("Weekly Groceries", store.taskLists.value.first().name)

        store.removeTaskList(listId)
        assertTrue(store.taskLists.value.isEmpty())
        assertTrue(listId in store.deletedTaskListIds.value)
        assertTrue(store.items.value.isEmpty())
    }

    @Test
    fun backupMergeMergesTaskListsAndDropsDeletedListTasks() {
        val a = BackupDocument(
            exportedAt = 200L,
            items = listOf(
                LocalItem(id = "p1", kind = "todo", text = "Home task", createdAt = 10L),
                LocalItem(id = "c1", kind = "todo", text = "Keep", listId = "l1", createdAt = 20L),
            ),
            taskLists = listOf(
                TaskList(id = "l1", name = "Work", createdAt = 10L, updatedAt = 50L),
                TaskList(id = "l2", name = "Old", createdAt = 15L, updatedAt = 15L),
            ),
            deletedTaskListIds = listOf("l2"),
        )
        val b = BackupDocument(
            exportedAt = 180L,
            items = listOf(
                LocalItem(id = "c2", kind = "todo", text = "Orphan", listId = "l2", createdAt = 25L),
            ),
            taskLists = listOf(
                TaskList(id = "l1", name = "Work & Ops", createdAt = 10L, updatedAt = 90L),
                TaskList(id = "l2", name = "Old", createdAt = 15L, updatedAt = 25L),
            ),
        )
        val merged = BackupMerge.merge(a, b)
        assertEquals(listOf("l1"), merged.taskLists.map { it.id })
        assertEquals("Work & Ops", merged.taskLists.first().name)
        assertEquals(setOf("p1", "c1"), merged.items.map { it.id }.toSet())
    }

    @Test
    fun sharedStoreMergesOwnedCollaboratorEditsIntoLocalLists() {
        val dir = Files.createTempDirectory("shares-test").toFile()
        val lists = LocalLists(dir.resolve("lists.json"))
        val shared = SharedStore(dir.resolve("shares.json"))

        val now = System.currentTimeMillis()
        val listId = lists.addTaskList("Groceries", now = now)
        val t1 = lists.add("todo", "Milk", listId = listId)
        val n1 = lists.add("note", "# Plan\nDraft")

        val remoteList = SharedResource(
            id = listId,
            kind = "list",
            title = "Groceries",
            ownerEmail = "alice@example.com",
            isOwner = true,
            members = listOf(SharedMember(email = "bob@example.com", status = "accepted")),
            document = SharedDocument(
                list = TaskList(id = listId, name = "Groceries", createdAt = now, updatedAt = now),
                items = listOf(
                    LocalItem(id = t1, kind = "todo", text = "Milk", listId = listId, createdAt = now, completedAt = now + 80L, updatedAt = now + 80L),
                    LocalItem(id = "t2", kind = "todo", text = "Eggs", listId = listId, createdAt = now + 90L, updatedAt = now + 90L),
                ),
            ),
        )
        val remoteNote = SharedResource(
            id = n1,
            kind = "note",
            title = "Plan",
            ownerEmail = "alice@example.com",
            isOwner = true,
            members = listOf(SharedMember(email = "bob@example.com", status = "accepted")),
            document = SharedDocument(
                note = LocalItem(id = n1, kind = "note", text = "# Plan\nUpdated by Bob", createdAt = now, updatedAt = now + 120L),
            ),
        )

        shared.mergeOwnedIntoLocal(listOf(remoteList, remoteNote), lists)
        assertTrue(lists.items.value.first { it.id == t1 }.done)
        assertEquals("Eggs", lists.items.value.first { it.id == "t2" }.text)
        assertEquals("# Plan\nUpdated by Bob", lists.items.value.first { it.id == n1 }.text)
        assertFalse(shared.isCollaboratorList(listId))
    }
}
