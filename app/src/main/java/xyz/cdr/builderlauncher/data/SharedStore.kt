package xyz.cdr.builderlauncher.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import xyz.cdr.builderlauncher.backup.AccountClient
import xyz.cdr.builderlauncher.backup.BackupMerge
import xyz.cdr.builderlauncher.backup.PendingInvite
import xyz.cdr.builderlauncher.backup.SharedDocument
import xyz.cdr.builderlauncher.backup.SharedResource
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

@Serializable
data class SharesSnapshot(
    val invites: List<PendingInvite> = emptyList(),
    val resources: List<SharedResource> = emptyList(),
)

class SharedStore internal constructor(
    private val file: File,
) {
    constructor(context: Context) : this(File(context.filesDir, "shares.json"))

    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true; encodeDefaults = true }
    private val writer = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "shares-store").apply { isDaemon = true }
    }
    private val _state = MutableStateFlow(load())
    val state: StateFlow<SharesSnapshot> = _state.asStateFlow()

    private val dirtyIds: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val pendingListDeletes = ConcurrentHashMap<String, MutableSet<String>>()

    fun resource(id: String): SharedResource? = _state.value.resources.firstOrNull { it.id == id }

    fun isOwnedShared(id: String): Boolean = id.isNotBlank() && resource(id)?.isOwner == true

    fun isCollaboratorList(id: String): Boolean {
        if (id.isBlank()) return false
        val res = resource(id) ?: return false
        return res.kind == "list" && !res.isOwner
    }

    fun isCollaboratorNote(id: String): Boolean {
        if (id.isBlank()) return false
        val res = resource(id) ?: return false
        return res.kind == "note" && !res.isOwner
    }

    fun collaboratorLists(): List<SharedResource> =
        _state.value.resources.filter { it.kind == "list" && !it.isOwner }

    fun collaboratorNotes(): List<LocalItem> =
        _state.value.resources
            .filter { it.kind == "note" && !it.isOwner && it.document?.note != null }
            .map { res -> res.document!!.note!!.copy(id = res.id, kind = "note", listId = "") }

    fun markDirty(resourceId: String) {
        if (resourceId.isNotBlank()) dirtyIds.add(resourceId)
    }

    fun recordOwnedListDelete(listId: String, itemId: String) {
        if (listId.isBlank() || itemId.isBlank()) return
        pendingListDeletes.computeIfAbsent(listId) { ConcurrentHashMap.newKeySet() }.add(itemId)
        dirtyIds.add(listId)
    }

    fun upsertResource(resource: SharedResource) {
        val current = _state.value
        val next = listOf(resource) + current.resources.filterNot { it.id == resource.id }
        persist(current.copy(resources = next))
    }

    fun removeResource(resourceId: String) {
        dirtyIds.remove(resourceId)
        pendingListDeletes.remove(resourceId)
        val current = _state.value
        persist(current.copy(resources = current.resources.filterNot { it.id == resourceId }))
    }

    fun removeInvite(shareId: String) {
        val current = _state.value
        persist(current.copy(invites = current.invites.filterNot { it.shareId == shareId }))
    }

    fun clear() {
        dirtyIds.clear()
        pendingListDeletes.clear()
        persist(SharesSnapshot())
    }

    // Collaborator local mutations (persisted offline & queued for PUT /api/shares/:id)

    fun addCollaboratorTask(listId: String, text: String, now: Long = System.currentTimeMillis()): String {
        val res = resource(listId) ?: return ""
        val doc = res.document ?: SharedDocument(list = TaskList(id = listId, name = res.title))
        val id = AtomicFileWrite.newId()
        val item = LocalItem(id = id, kind = "todo", text = text, createdAt = now, updatedAt = now, listId = listId)
        upsertResource(res.copy(document = doc.copy(items = listOf(item) + doc.items)))
        markDirty(listId)
        return id
    }

    fun addCollaboratorTaskItem(listId: String, item: LocalItem) {
        val res = resource(listId) ?: return
        val doc = res.document ?: SharedDocument(list = TaskList(id = listId, name = res.title))
        val normalized = item.copy(kind = "todo", listId = listId)
        upsertResource(res.copy(document = doc.copy(items = listOf(normalized) + doc.items.filterNot { it.id == normalized.id })))
        markDirty(listId)
    }

    fun toggleCollaboratorTask(listId: String, itemId: String, now: Long = System.currentTimeMillis()) {
        val res = resource(listId) ?: return
        val doc = res.document ?: return
        val nextItems = doc.items.map { item ->
            if (item.id != itemId) item
            else if (item.completedAt != null) item.copy(completedAt = null, updatedAt = now)
            else item.copy(completedAt = now, updatedAt = now)
        }
        upsertResource(res.copy(document = doc.copy(items = nextItems)))
        markDirty(listId)
    }

    fun updateCollaboratorTask(listId: String, itemId: String, text: String, now: Long = System.currentTimeMillis()) {
        val res = resource(listId) ?: return
        val doc = res.document ?: return
        val nextItems = doc.items.map { item ->
            if (item.id != itemId) item else item.copy(text = text, updatedAt = now)
        }
        upsertResource(res.copy(document = doc.copy(items = nextItems)))
        markDirty(listId)
    }

    fun moveCollaboratorOpen(listId: String, from: Int, to: Int, now: Long = System.currentTimeMillis()) {
        val res = resource(listId) ?: return
        val doc = res.document ?: return
        val moved = HomeTodos.moveOpen(doc.items, from, to, now = now)
        upsertResource(res.copy(document = doc.copy(items = moved)))
        markDirty(listId)
    }

    fun removeCollaboratorTask(listId: String, itemId: String) {
        val res = resource(listId) ?: return
        val doc = res.document ?: return
        val nextDeleted = (doc.deletedIds + itemId).distinct()
        val nextItems = doc.items.filterNot { it.id == itemId }
        upsertResource(res.copy(document = doc.copy(items = nextItems, deletedIds = nextDeleted)))
        markDirty(listId)
    }

    fun updateCollaboratorNote(noteId: String, text: String, now: Long = System.currentTimeMillis()) {
        val res = resource(noteId) ?: return
        val existing = res.document?.note ?: LocalItem(id = noteId, kind = "note", text = text, createdAt = now)
        val updated = existing.copy(id = noteId, kind = "note", text = text, updatedAt = now, listId = "")
        upsertResource(res.copy(title = Notes.title(text), document = SharedDocument(note = updated)))
        markDirty(noteId)
    }

    fun buildOwnedDocument(kind: String, resourceId: String, lists: LocalLists): SharedDocument? {
        return when (kind) {
            "list" -> {
                val list = lists.taskLists.value.firstOrNull { it.id == resourceId } ?: return null
                val items = lists.items.value
                    .filter { it.kind.equals("todo", ignoreCase = true) && it.listId == resourceId }
                val deleted = pendingListDeletes[resourceId]?.toList().orEmpty()
                SharedDocument(list = list, items = items, deletedIds = deleted)
            }
            "note" -> {
                val note = lists.items.value.firstOrNull { it.kind.equals("note", ignoreCase = true) && it.id == resourceId }
                    ?: return null
                SharedDocument(note = note)
            }
            else -> null
        }
    }

    fun flushDirty(account: AccountClient, withToken: ((String) -> SharedResource) -> SharedResource, lists: LocalLists) {
        val ids = dirtyIds.toList()
        for (id in ids) {
            val res = resource(id)
            if (res == null) {
                dirtyIds.remove(id)
                continue
            }
            val doc = if (res.isOwner) buildOwnedDocument(res.kind, id, lists) else res.document
            if (doc == null) {
                dirtyIds.remove(id)
                continue
            }
            runCatching {
                val updated = withToken { token -> account.putSharedResource(token, id, doc) }
                dirtyIds.remove(id)
                pendingListDeletes.remove(id)
                upsertResource(updated)
                if (updated.isOwner) mergeOwnedIntoLocal(listOf(updated), lists)
            }
        }
    }

    fun sync(
        account: AccountClient,
        withToken: ((String) -> Any) -> Any,
        lists: LocalLists,
    ) {
        @Suppress("UNCHECKED_CAST")
        flushDirty(account, { block -> withToken { token -> block(token) } as SharedResource }, lists)
        val resp = withToken { token -> account.getShares(token) } as xyz.cdr.builderlauncher.backup.SharesResponse
        persist(SharesSnapshot(invites = resp.invites, resources = resp.resources))
        mergeOwnedIntoLocal(resp.resources, lists)
    }

    fun mergeOwnedIntoLocal(resources: List<SharedResource>, lists: LocalLists) {
        val deletedLists = lists.deletedTaskListIds.value.toSet()
        val deletedItems = lists.deletedIds.value.toSet()
        for (res in resources) {
            if (!res.isOwner) continue
            val doc = res.document ?: continue
            if (res.kind == "list" && res.id !in deletedLists) {
                val remoteList = doc.list?.copy(id = res.id)
                if (remoteList != null) {
                    val localList = lists.taskLists.value.firstOrNull { it.id == res.id }
                    val mergedList = if (localList != null) {
                        BackupMerge.mergeTaskLists(listOf(localList), listOf(remoteList)).first()
                    } else {
                        remoteList
                    }
                    lists.upsertTaskList(mergedList)
                }
                val localItems = lists.items.value.filter { it.kind.equals("todo", ignoreCase = true) && it.listId == res.id }
                val remoteItems = doc.items.map { it.copy(kind = "todo", listId = res.id) }
                val mergedDoc = BackupMerge.merge(
                    xyz.cdr.builderlauncher.backup.BackupDocument(exportedAt = 0L, items = localItems),
                    xyz.cdr.builderlauncher.backup.BackupDocument(exportedAt = 0L, items = remoteItems, deletedIds = doc.deletedIds),
                )
                lists.mergeListItems(res.id, mergedDoc.items, doc.deletedIds)
            } else if (res.kind == "note" && res.id !in deletedItems) {
                val remoteNote = doc.note?.copy(id = res.id, kind = "note", listId = "") ?: continue
                val localNote = lists.items.value.firstOrNull { it.id == res.id }
                val mergedNote = if (localNote != null) {
                    BackupMerge.merge(
                        xyz.cdr.builderlauncher.backup.BackupDocument(exportedAt = 0L, items = listOf(localNote)),
                        xyz.cdr.builderlauncher.backup.BackupDocument(exportedAt = 0L, items = listOf(remoteNote)),
                    ).items.firstOrNull() ?: remoteNote
                } else {
                    remoteNote
                }
                lists.upsertNote(mergedNote)
            }
        }
    }

    private fun persist(next: SharesSnapshot) {
        _state.value = next
        val task = {
            runCatching { AtomicFileWrite.writeText(file, json.encodeToString(next)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }

    private fun load(): SharesSnapshot {
        if (!file.exists()) return SharesSnapshot()
        return runCatching {
            json.decodeFromString<SharesSnapshot>(file.readText())
        }.getOrDefault(SharesSnapshot())
    }
}
