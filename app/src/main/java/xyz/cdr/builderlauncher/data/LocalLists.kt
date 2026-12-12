package xyz.cdr.builderlauncher.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.Executors

@Serializable
data class TaskList(
    val id: String,
    val name: String,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = createdAt,
    val order: Long = 0,
    val orderedAt: Long = 0,
)

@Serializable
data class LocalItem(
    val id: String,
    val kind: String,
    val text: String,
    val createdAt: Long = System.currentTimeMillis(),
    val completedAt: Long? = null,
    val updatedAt: Long = 0,
    /** Manual rank. 0 means unset, so display uses createdAt. Higher is closer to the top. */
    val order: Long = 0,
    /** When order was last set by a drag or arrow. 0 means never manually placed. */
    val orderedAt: Long = 0,
    /** Empty string means the default Priorities list (for todos). */
    val listId: String = "",
) {
    val done: Boolean get() = completedAt != null
    val editedAt: Long get() = if (updatedAt > 0L) updatedAt else createdAt
}

class LocalLists internal constructor(
    private val file: File,
    private val deletedFile: File = File(file.parentFile ?: file, "deleted-ids.json"),
    private val taskListsFile: File = File(file.parentFile ?: file, "task-lists.json"),
    private val deletedTaskListsFile: File = File(file.parentFile ?: file, "deleted-task-list-ids.json"),
) {
    constructor(context: Context) : this(File(context.filesDir, "lists.json"))

    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val writer = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lists-store").apply { isDaemon = true }
    }
    private val _deleted = MutableStateFlow(loadStringList(deletedFile))
    val deletedIds: StateFlow<List<String>> = _deleted.asStateFlow()
    private val _deletedTaskLists = MutableStateFlow(loadStringList(deletedTaskListsFile))
    val deletedTaskListIds: StateFlow<List<String>> = _deletedTaskLists.asStateFlow()
    private val _taskLists = MutableStateFlow(loadTaskLists())
    val taskLists: StateFlow<List<TaskList>> = _taskLists.asStateFlow()
    private val _items = MutableStateFlow(load())
    val items: StateFlow<List<LocalItem>> = _items.asStateFlow()

    fun add(kind: String, text: String, listId: String = ""): String {
        val id = AtomicFileWrite.newId()
        val next = listOf(
            LocalItem(
                id = id,
                kind = kind,
                text = text,
                listId = if (kind.equals("todo", ignoreCase = true)) listId else "",
            ),
        ) + _items.value
        persist(next)
        return id
    }

    fun addItem(item: LocalItem) {
        val cleanedDeleted = _deleted.value.filterNot { it == item.id }
        if (cleanedDeleted.size != _deleted.value.size) persistDeleted(cleanedDeleted)
        persist(listOf(item) + _items.value.filterNot { it.id == item.id })
    }

    fun remove(id: String) {
        val deleted = (_deleted.value + id).distinct()
        persistDeleted(deleted)
        persist(_items.value.filterNot { it.id == id })
    }

    fun update(id: String, text: String, now: Long = System.currentTimeMillis()) {
        persist(
            _items.value.map { item ->
                if (item.id != id) item else item.copy(text = text, updatedAt = now)
            },
        )
    }

    fun moveOpen(from: Int, to: Int, listId: String? = null) {
        persist(HomeTodos.moveOpen(_items.value, from, to, listId = listId))
    }

    fun moveToList(id: String, targetListId: String, now: Long = System.currentTimeMillis()) {
        persist(HomeTodos.moveToList(_items.value, id, targetListId, now))
    }

    fun addTaskList(name: String, now: Long = System.currentTimeMillis()): String {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return ""
        val id = AtomicFileWrite.newId()
        val next = _taskLists.value + TaskList(
            id = id,
            name = trimmed,
            createdAt = now,
            updatedAt = now,
        )
        persistTaskLists(next)
        return id
    }

    fun renameTaskList(id: String, name: String, now: Long = System.currentTimeMillis()) {
        val trimmed = name.trim()
        if (id.isBlank() || trimmed.isEmpty()) return
        persistTaskLists(
            _taskLists.value.map { list ->
                if (list.id != id) list else list.copy(name = trimmed, updatedAt = now)
            },
        )
    }

    fun removeTaskList(id: String) {
        if (id.isBlank()) return
        val nextDeletedLists = (_deletedTaskLists.value + id).distinct()
        persistDeletedTaskLists(nextDeletedLists)
        persistTaskLists(_taskLists.value.filterNot { it.id == id })
        val removedItemIds = _items.value
            .filter { it.kind.equals("todo", ignoreCase = true) && it.listId == id }
            .map { it.id }
        if (removedItemIds.isNotEmpty()) {
            persistDeleted((_deleted.value + removedItemIds).distinct())
            persist(_items.value.filterNot { it.id in removedItemIds.toSet() })
        }
    }

    fun upsertTaskList(list: TaskList) {
        val exists = _taskLists.value.any { it.id == list.id }
        val next = if (exists) {
            _taskLists.value.map { if (it.id == list.id) list else it }
        } else {
            _taskLists.value + list
        }
        persistTaskLists(next)
    }

    fun mergeListItems(listId: String, incomingItems: List<LocalItem>, incomingDeletedIds: List<String>) {
        if (listId.isBlank()) return
        val drop = incomingDeletedIds.toSet()
        val others = _items.value.filterNot { it.kind.equals("todo", ignoreCase = true) && it.listId == listId }
        val normalized = incomingItems
            .filterNot { it.id in drop }
            .map { it.copy(kind = "todo", listId = listId) }
        persist(normalized + others)
    }

    fun upsertNote(note: LocalItem) {
        val normalized = note.copy(kind = "note", listId = "")
        val exists = _items.value.any { it.id == normalized.id }
        val next = if (exists) {
            _items.value.map { if (it.id == normalized.id) normalized else it }
        } else {
            listOf(normalized) + _items.value
        }
        persist(next)
    }

    fun toggleComplete(id: String, now: Long = System.currentTimeMillis()) {
        // A toggle is an edit: bump updatedAt so sync last-write-wins (BackupMerge.stamp)
        // still sees the change when completedAt is cleared back to null.
        persist(
            _items.value.map { item ->
                if (item.id != id) item
                else if (item.completedAt != null) item.copy(completedAt = null, updatedAt = now)
                else item.copy(completedAt = now, updatedAt = now)
            },
        )
    }

    fun replaceAll(
        next: List<LocalItem>,
        deleted: List<String>,
        nextLists: List<TaskList> = _taskLists.value,
        deletedLists: List<String> = _deletedTaskLists.value,
    ) {
        val drop = deleted.distinct()
        val dropLists = deletedLists.distinct()
        val dropListSet = dropLists.toSet()
        persistDeleted(drop)
        persistDeletedTaskLists(dropLists)
        persistTaskLists(nextLists.filterNot { it.id in dropListSet })
        persist(
            next.filterNot { item ->
                item.id in drop.toSet() ||
                    (item.kind.equals("todo", ignoreCase = true) && item.listId.isNotEmpty() && item.listId in dropListSet)
            },
        )
    }

    private fun persist(next: List<LocalItem>) {
        _items.value = next
        val task = {
            runCatching { AtomicFileWrite.writeText(file, json.encodeToString(next)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }

    private fun persistDeleted(next: List<String>) {
        _deleted.value = next
        val task = {
            runCatching { AtomicFileWrite.writeText(deletedFile, json.encodeToString(next)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }

    private fun persistTaskLists(next: List<TaskList>) {
        _taskLists.value = next
        val task = {
            runCatching { AtomicFileWrite.writeText(taskListsFile, json.encodeToString(next)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }

    private fun persistDeletedTaskLists(next: List<String>) {
        _deletedTaskLists.value = next
        val task = {
            runCatching { AtomicFileWrite.writeText(deletedTaskListsFile, json.encodeToString(next)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }

    private fun loadStringList(target: File): List<String> {
        if (!target.exists()) return emptyList()
        return runCatching {
            json.decodeFromString<List<String>>(target.readText())
        }.getOrDefault(emptyList())
    }

    private fun loadTaskLists(): List<TaskList> {
        if (!taskListsFile.exists()) return emptyList()
        val raw = runCatching {
            json.decodeFromString<List<TaskList>>(taskListsFile.readText())
        }.getOrDefault(emptyList())
        val drop = _deletedTaskLists.value.toSet()
        return raw.filterNot { it.id in drop }
    }

    private fun load(): List<LocalItem> {
        if (!file.exists()) return emptyList()
        val raw = runCatching {
            json.decodeFromString<List<LocalItem>>(file.readText())
        }.getOrDefault(emptyList())
        val migrated = HomeTodos.migrateOpenOrder(raw)
        val drop = _deleted.value.toSet()
        val dropLists = _deletedTaskLists.value.toSet()
        val next = migrated.filterNot { item ->
            item.id in drop ||
                (item.kind.equals("todo", ignoreCase = true) && item.listId.isNotEmpty() && item.listId in dropLists)
        }
        if (next != raw) {
            runCatching { AtomicFileWrite.writeText(file, json.encodeToString(next)) }
        }
        return next
    }
}
