package xyz.cdr.builderlauncher.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.apps.AppList
import xyz.cdr.builderlauncher.apps.InstalledApps
import xyz.cdr.builderlauncher.apps.LaunchableApp
import xyz.cdr.builderlauncher.backup.PendingInvite
import xyz.cdr.builderlauncher.backup.SharedMember
import xyz.cdr.builderlauncher.backup.SharedResource
import xyz.cdr.builderlauncher.commands.AppPickQuery
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.ListReorder
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.LocalLists
import xyz.cdr.builderlauncher.data.Notes
import xyz.cdr.builderlauncher.data.TaskList
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.Paper

internal data class TaskListTab(
    val id: String,
    val name: String,
    val isOwner: Boolean,
    val shared: Boolean,
    val ownerEmail: String = "",
    val members: List<SharedMember> = emptyList(),
)

internal class TodoCompleteAnimator(
    private val scope: CoroutineScope,
    private val lists: LocalLists,
) {
    val pendingComplete = mutableStateMapOf<String, Int>()
    val leavingComplete = mutableStateMapOf<String, Boolean>()
    val enteringComplete = mutableStateMapOf<String, Boolean>()
    private val completeJobs = mutableMapOf<String, Job>()

    private fun cancel(id: String) {
        completeJobs.remove(id)?.cancel()
        pendingComplete.remove(id)
        leavingComplete.remove(id)
        enteringComplete.remove(id)
    }

    private fun begin(id: String, index: Int) {
        pendingComplete[id] = index
        leavingComplete.remove(id)
        enteringComplete.remove(id)
        completeJobs.remove(id)?.cancel()
        completeJobs[id] = scope.launch {
            delay(HomeTodos.COMPLETE_HOLD_MS)
            leavingComplete[id] = true
            delay(HomeTodos.COMPLETE_FADE_MS)
            pendingComplete.remove(id)
            leavingComplete.remove(id)
            enteringComplete[id] = true
            delay(HomeTodos.COMPLETE_FADE_MS)
            enteringComplete.remove(id)
            completeJobs.remove(id)
        }
    }

    fun toggle(
        local: List<LocalItem>,
        id: String,
        listId: String? = null,
        onCommitToggle: ((String) -> Unit)? = null,
    ) {
        val wasDone = local.firstOrNull { it.id == id }?.done == true
        val commit = onCommitToggle ?: { lists.toggleComplete(it) }
        if (!wasDone) {
            val todos = HomeTodos.of(local, listId)
            val shown = HomeTodos.displayOpen(HomeTodos.open(todos), HomeTodos.completed(todos), pendingComplete)
            val index = shown.indexOfFirst { it.id == id }.coerceAtLeast(0)
            commit(id)
            begin(id, index)
        } else {
            commit(id)
            cancel(id)
        }
    }
}

@Composable
private fun PendingInvitesBlock(
    invites: List<PendingInvite>,
    kindLabel: String,
    onAccept: (PendingInvite) -> Unit,
    onDecline: (PendingInvite) -> Unit,
) {
    if (invites.isEmpty()) return
    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("pending invites", color = Accent, style = MaterialTheme.typography.labelSmall)
        invites.forEach { invite ->
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(invite.title.ifBlank { "Shared $kindLabel" }, color = Paper)
                    Text(
                        "${invite.ownerEmail} invited you",
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                Text(
                    "accept",
                    color = Accent,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .clickable { onAccept(invite) }
                        .padding(vertical = 6.dp, horizontal = 4.dp),
                )
                Text(
                    "decline",
                    color = Dim,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .clickable { onDecline(invite) }
                        .padding(vertical = 6.dp, horizontal = 4.dp),
                )
            }
        }
        HorizontalDivider(color = Line)
    }
}

@Composable
private fun SharingSettingsSection(
    kindLabel: String,
    signedIn: Boolean,
    isOwner: Boolean,
    ownerEmail: String,
    members: List<SharedMember>,
    status: String,
    busy: Boolean,
    onInviteEmail: (String) -> Unit,
    onRevokeEmail: (String) -> Unit,
    onLeave: () -> Unit,
) {
    var emailInput by remember { mutableStateOf("") }

    Spacer(Modifier.height(16.dp))
    Text("sharing", color = Dim, style = MaterialTheme.typography.labelSmall)
    Spacer(Modifier.height(8.dp))

    if (!signedIn) {
        Text(
            "Sign in to share this $kindLabel by email.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        return
    }

    if (!isOwner) {
        Text(
            if (ownerEmail.isNotBlank()) "Shared by $ownerEmail. You can edit." else "Shared $kindLabel. You can edit.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        if (members.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            members.forEach { member ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(member.email, color = Paper, style = MaterialTheme.typography.bodyMedium)
                    Text(member.status, color = Dim, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        Text(
            if (busy) "leaving…" else "leave $kindLabel",
            color = Accent,
            style = MaterialTheme.typography.bodyLarge,
            modifier = Modifier
                .clickable(enabled = !busy) { onLeave() }
                .padding(vertical = 6.dp),
        )
        if (status.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Text(status, color = Dim, style = MaterialTheme.typography.bodyMedium)
        }
        return
    }

    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        BasicTextField(
            value = emailInput,
            onValueChange = { emailInput = it },
            singleLine = true,
            cursorBrush = SolidColor(Accent),
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = Paper),
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.Email,
                imeAction = ImeAction.Send,
            ),
            decorationBox = { inner ->
                Column(Modifier.fillMaxWidth()) {
                    if (emailInput.isEmpty()) {
                        Text("collaborator@email.com", color = Dim, style = MaterialTheme.typography.bodyLarge)
                    } else {
                        inner()
                    }
                    Spacer(Modifier.height(4.dp))
                    HorizontalDivider(color = Line)
                }
            },
            modifier = Modifier.weight(1f),
        )
        val trimmed = emailInput.trim()
        Text(
            if (busy) "sending…" else "invite",
            color = if (trimmed.isNotEmpty() && !busy) Accent else Dim,
            style = MaterialTheme.typography.bodyLarge,
            modifier = Modifier
                .clickable(enabled = trimmed.isNotEmpty() && !busy) {
                    onInviteEmail(trimmed)
                    emailInput = ""
                }
                .padding(vertical = 6.dp),
        )
    }

    if (status.isNotBlank()) {
        Spacer(Modifier.height(8.dp))
        Text(status, color = Dim, style = MaterialTheme.typography.bodyMedium)
    }

    Spacer(Modifier.height(12.dp))
    if (members.isEmpty()) {
        Text(
            "Not shared yet. Invited users must accept before they can view or edit.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
    } else {
        members.forEach { member ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(member.email, color = Paper, style = MaterialTheme.typography.bodyMedium)
                    Text(member.status, color = Dim, style = MaterialTheme.typography.labelSmall)
                }
                Text(
                    "remove",
                    color = Dim,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .clickable(enabled = !busy) { onRevokeEmail(member.email) }
                        .padding(vertical = 4.dp),
                )
            }
        }
    }
}

@Composable
internal fun ColumnScope.TaskListSettingsScreen(
    tab: TaskListTab,
    signedIn: Boolean,
    shareStatus: String,
    shareBusy: Boolean,
    onBack: () -> Unit,
    onRename: (String, String) -> Unit,
    onDelete: (String) -> Unit,
    onInvite: (String, String) -> Unit,
    onRevoke: (String, String) -> Unit,
    onLeave: (String) -> Unit,
) {
    var nameDraft by remember(tab.id, tab.name) { mutableStateOf(tab.name) }
    ScreenHeader(
        title = "list settings",
        leading = { ScreenBack(HomeTodos.BACK, onBack = onBack) },
    )
    Spacer(Modifier.height(12.dp))
    Column(
        Modifier
            .weight(1f)
            .verticalScroll(rememberScrollState()),
    ) {
        Text("name", color = Dim, style = MaterialTheme.typography.labelSmall)
        Spacer(Modifier.height(6.dp))
        if (tab.isOwner) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                BasicTextField(
                    value = nameDraft,
                    onValueChange = { nameDraft = it },
                    singleLine = true,
                    cursorBrush = SolidColor(Accent),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = Paper),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    decorationBox = { inner ->
                        Column(Modifier.fillMaxWidth()) {
                            inner()
                            Spacer(Modifier.height(4.dp))
                            HorizontalDivider(color = Line)
                        }
                    },
                    modifier = Modifier.weight(1f),
                )
                val trimmed = nameDraft.trim()
                Text(
                    "save",
                    color = if (trimmed.isNotEmpty() && trimmed != tab.name) Accent else Dim,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier
                        .clickable(enabled = trimmed.isNotEmpty()) { onRename(tab.id, trimmed) }
                        .padding(vertical = 6.dp),
                )
            }
        } else {
            Text(tab.name, color = Paper, style = MaterialTheme.typography.bodyLarge)
        }

        SharingSettingsSection(
            kindLabel = "list",
            signedIn = signedIn,
            isOwner = tab.isOwner,
            ownerEmail = tab.ownerEmail,
            members = tab.members,
            status = shareStatus,
            busy = shareBusy,
            onInviteEmail = { onInvite(tab.id, it) },
            onRevokeEmail = { onRevoke(tab.id, it) },
            onLeave = { onLeave(tab.id) },
        )

        if (tab.isOwner) {
            Spacer(Modifier.height(24.dp))
            Text(
                "delete list",
                color = Dim,
                style = MaterialTheme.typography.bodyLarge,
                modifier = Modifier
                    .clickable { onDelete(tab.id) }
                    .padding(vertical = 6.dp),
            )
        }
    }
}

@Composable
internal fun ColumnScope.NoteSettingsScreen(
    note: LocalItem,
    shareMeta: SharedResource?,
    signedIn: Boolean,
    shareStatus: String,
    shareBusy: Boolean,
    onBack: () -> Unit,
    onInvite: (String, String) -> Unit,
    onRevoke: (String, String) -> Unit,
    onLeave: (String) -> Unit,
    onDelete: (String) -> Unit,
) {
    val isOwner = shareMeta?.isOwner != false
    ScreenHeader(
        title = "note settings",
        leading = { ScreenBack(Notes.BACK, onBack = onBack) },
    )
    Spacer(Modifier.height(12.dp))
    Column(
        Modifier
            .weight(1f)
            .verticalScroll(rememberScrollState()),
    ) {
        Text(Notes.title(note.text), color = Paper, style = MaterialTheme.typography.bodyLarge)

        SharingSettingsSection(
            kindLabel = "note",
            signedIn = signedIn,
            isOwner = isOwner,
            ownerEmail = shareMeta?.ownerEmail.orEmpty(),
            members = shareMeta?.members.orEmpty(),
            status = shareStatus,
            busy = shareBusy,
            onInviteEmail = { onInvite(note.id, it) },
            onRevokeEmail = { onRevoke(note.id, it) },
            onLeave = { onLeave(note.id) },
        )

        if (isOwner) {
            Spacer(Modifier.height(24.dp))
            Text(
                "delete note",
                color = Dim,
                style = MaterialTheme.typography.bodyLarge,
                modifier = Modifier
                    .clickable { onDelete(note.id) }
                    .padding(vertical = 6.dp),
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ColumnScope.TodosPageScreen(
    local: List<LocalItem>,
    lists: LocalLists,
    taskLists: List<TaskList> = emptyList(),
    sharedLists: List<SharedResource> = emptyList(),
    ownedShareMetaById: Map<String, SharedResource> = emptyMap(),
    invites: List<PendingInvite> = emptyList(),
    activeListId: String = HomeTodos.PRIORITIES_LIST_ID,
    signedIn: Boolean = false,
    shareStatus: String = "",
    shareBusy: Boolean = false,
    pendingComplete: Map<String, Int>,
    leavingComplete: Map<String, Boolean>,
    enteringComplete: Map<String, Boolean>,
    editingTodoId: String?,
    initialMovingTodoId: String? = null,
    prompt: Char,
    input: String,
    hardware: Boolean,
    onSelectList: (String) -> Unit = {},
    onCreateList: (String) -> Unit = {},
    onRenameList: (String, String) -> Unit = { _, _ -> },
    onDeleteList: (String) -> Unit = {},
    onInviteList: (String, String) -> Unit = { _, _ -> },
    onRevokeList: (String, String) -> Unit = { _, _ -> },
    onLeaveList: (String) -> Unit = {},
    onAcceptInvite: (PendingInvite) -> Unit = {},
    onDeclineInvite: (PendingInvite) -> Unit = {},
    onMoveTodoToList: (String, String) -> Unit = { _, _ -> },
    onMoveOpen: (Int, Int) -> Unit = { from, to -> lists.moveOpen(from, to) },
    onDeleteTodo: (String) -> Unit = { lists.remove(it) },
    onBack: () -> Unit,
    onCopyTodos: (String) -> Unit,
    onToggleTodo: (String) -> Unit,
    onEditTodo: (LocalItem) -> Unit,
    onValue: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (SlashCommand) -> Unit,
    onHub: () -> Unit,
) {
    var listSettingsId by remember { mutableStateOf<String?>(null) }
    var creatingList by remember { mutableStateOf(false) }
    var newListName by remember { mutableStateOf("") }
    var movingTodoId by remember { mutableStateOf(initialMovingTodoId) }

    val personalTabs = HomeTodos.orderedLists(taskLists).map { list ->
        val meta = ownedShareMetaById[list.id]
        TaskListTab(
            id = list.id,
            name = list.name,
            isOwner = true,
            shared = (meta?.members?.isNotEmpty() == true),
            ownerEmail = meta?.ownerEmail.orEmpty(),
            members = meta?.members.orEmpty(),
        )
    }
    val personalIds = personalTabs.map { it.id }.toSet()
    val collaboratorTabs = sharedLists
        .filter { !it.isOwner && it.id !in personalIds }
        .map { res ->
            TaskListTab(
                id = res.id,
                name = res.document?.list?.name?.ifBlank { res.title } ?: res.title.ifBlank { "Shared list" },
                isOwner = false,
                shared = true,
                ownerEmail = res.ownerEmail,
                members = res.members,
            )
        }
    val allTabs = listOf(
        TaskListTab(id = HomeTodos.PRIORITIES_LIST_ID, name = HomeTodos.PRIORITIES_NAME, isOwner = true, shared = false),
    ) + personalTabs + collaboratorTabs

    val settingsTab = listSettingsId?.let { id -> allTabs.firstOrNull { it.id == id && it.id.isNotBlank() } }
    if (settingsTab != null) {
        TaskListSettingsScreen(
            tab = settingsTab,
            signedIn = signedIn,
            shareStatus = shareStatus,
            shareBusy = shareBusy,
            onBack = { listSettingsId = null },
            onRename = onRenameList,
            onDelete = { id ->
                listSettingsId = null
                onDeleteList(id)
            },
            onInvite = onInviteList,
            onRevoke = onRevokeList,
            onLeave = { id ->
                listSettingsId = null
                onLeaveList(id)
            },
        )
        return
    }

    val activeTab = allTabs.firstOrNull { it.id == activeListId } ?: allTabs.first()
    val activeShared = sharedLists.firstOrNull { it.id == activeTab.id && !it.isOwner }
    val todos = if (activeShared != null) {
        HomeTodos.of(activeShared.document?.items.orEmpty())
    } else {
        HomeTodos.of(local, activeTab.id)
    }
    val openTodos = HomeTodos.displayOpen(
        HomeTodos.open(todos),
        HomeTodos.completed(todos),
        pendingComplete,
    )
    val doneTodos = HomeTodos.displayCompleted(HomeTodos.completed(todos), pendingComplete.keys)
    val canMoveLists = allTabs.size > 1

    ScreenHeader(
        title = HomeTodos.TITLE,
        leading = {
            ScreenBack(HomeTodos.BACK, onBack = onBack)
        },
        trailing = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (activeTab.id.isNotBlank()) {
                    Text(
                        "settings",
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .clickable { listSettingsId = activeTab.id }
                            .padding(vertical = 6.dp),
                    )
                }
                CopyIcon(
                    Modifier
                        .clickable { onCopyTodos(HomeTodos.shareMarkdown(todos)) }
                        .padding(vertical = 6.dp),
                )
            }
        },
    )
    Spacer(Modifier.height(6.dp))

    PendingInvitesBlock(
        invites = invites,
        kindLabel = "list",
        onAccept = onAcceptInvite,
        onDecline = onDeclineInvite,
    )

    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        allTabs.forEach { tab ->
            val selected = tab.id == activeTab.id
            val label = if (tab.shared) "${tab.name} · shared" else tab.name
            Text(
                label,
                color = if (selected) Accent else Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier
                    .clickable {
                        movingTodoId = null
                        onSelectList(tab.id)
                    }
                    .padding(vertical = 4.dp),
            )
        }
        Text(
            "+ list",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier
                .clickable { creatingList = !creatingList }
                .padding(vertical = 4.dp),
        )
    }

    if (creatingList) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            BasicTextField(
                value = newListName,
                onValueChange = { newListName = it },
                singleLine = true,
                cursorBrush = SolidColor(Accent),
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = Paper),
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.Sentences,
                    imeAction = ImeAction.Done,
                ),
                decorationBox = { inner ->
                    Column(Modifier.fillMaxWidth()) {
                        if (newListName.isEmpty()) {
                            Text("New list name", color = Dim, style = MaterialTheme.typography.bodyLarge)
                        } else {
                            inner()
                        }
                        Spacer(Modifier.height(4.dp))
                        HorizontalDivider(color = Line)
                    }
                },
                modifier = Modifier.weight(1f),
            )
            val trimmed = newListName.trim()
            Text(
                "add",
                color = if (trimmed.isNotEmpty()) Accent else Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier
                    .clickable(enabled = trimmed.isNotEmpty()) {
                        onCreateList(trimmed)
                        newListName = ""
                        creatingList = false
                    }
                    .padding(vertical = 4.dp),
            )
            Text(
                "cancel",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier
                    .clickable {
                        newListName = ""
                        creatingList = false
                    }
                    .padding(vertical = 4.dp),
            )
        }
    }

    if (activeTab.id.isNotBlank() && !activeTab.isOwner) {
        Text(
            "Shared by ${activeTab.ownerEmail}",
            color = Dim,
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.padding(bottom = 4.dp),
        )
    }

    Spacer(Modifier.height(4.dp))
    var dragFrom by remember { mutableStateOf<Int?>(null) }
    var dragTo by remember { mutableStateOf<Int?>(null) }
    var dragY by remember { mutableFloatStateOf(0f) }
    var rowHeight by remember { mutableFloatStateOf(0f) }
    val gap = with(LocalDensity.current) { 6.dp.toPx() }
    val liveOpen = rememberUpdatedState(openTodos)
    LazyColumn(
        modifier = Modifier.weight(1f),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        userScrollEnabled = dragFrom == null,
    ) {
        if (openTodos.isEmpty() && doneTodos.isEmpty()) {
            item {
                Text(
                    if (activeTab.id.isBlank()) "No tasks yet. Type -item below." else "No tasks in ${activeTab.name} yet.",
                    color = Dim,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
        itemsIndexed(openTodos, key = { _, it -> "t" + it.id }) { index, item ->
            val lifting = dragFrom == index
            val stepPx = (rowHeight + gap).takeIf { it > 1f } ?: 0f
            val shift = when {
                lifting -> dragY
                dragFrom != null && dragTo != null && stepPx > 0f ->
                    ListReorder.neighborOffset(index, dragFrom!!, dragTo!!, stepPx)
                else -> 0f
            }
            Column(
                modifier = Modifier
                    .zIndex(if (lifting) 1f else 0f)
                    .graphicsLayer { translationY = shift }
                    .onSizeChanged { rowHeight = it.height.toFloat() },
            ) {
                TodoLine(
                    item,
                    onToggle = { onToggleTodo(item.id) },
                    onDelete = { onDeleteTodo(item.id) }.takeIf { HomeTodos.showDelete(item.done) && item.id !in pendingComplete },
                    onEdit = { onEditTodo(item) }.takeIf { HomeTodos.showEdit(item.done) },
                    onMoveList = {
                        movingTodoId = if (movingTodoId == item.id) null else item.id
                    }.takeIf { canMoveLists && !item.done && item.id !in pendingComplete },
                    showCheck = true,
                    leaving = item.id in leavingComplete,
                    textModifier = Modifier.pointerInput(item.id, activeTab.id) {
                        detectTapOrLongDrag(
                            onTap = { onEditTodo(item) },
                            onDragStart = {
                                if (item.done || item.id in pendingComplete) return@detectTapOrLongDrag
                                val i = ListReorder.liveIndex(liveOpen.value) { it.id == item.id }
                                if (i < 0) return@detectTapOrLongDrag
                                dragFrom = i
                                dragTo = i
                                dragY = 0f
                            },
                            onDrag = { amount ->
                                if (dragFrom == null) return@detectTapOrLongDrag
                                dragY += amount
                                val from = ListReorder.liveIndex(liveOpen.value) { it.id == item.id }
                                if (from < 0) return@detectTapOrLongDrag
                                dragFrom = from
                                val step = (rowHeight + gap).takeIf { it > 1f }
                                    ?: return@detectTapOrLongDrag
                                dragTo = ListReorder.targetIndex(from, dragY, step, liveOpen.value.lastIndex)
                            },
                            onDragEnd = {
                                val active = dragFrom != null
                                val from = ListReorder.liveIndex(liveOpen.value) { it.id == item.id }
                                val to = dragTo?.coerceIn(0, liveOpen.value.lastIndex.coerceAtLeast(0))
                                dragFrom = null
                                dragTo = null
                                dragY = 0f
                                if (active && from >= 0 && to != null) {
                                    val mapped = HomeTodos.mapDisplayMoveToOpen(
                                        displayed = liveOpen.value,
                                        from = from,
                                        to = to,
                                        pendingIds = pendingComplete.keys,
                                    )
                                    if (mapped != null) onMoveOpen(mapped.first, mapped.second)
                                }
                            },
                            onDragCancel = {
                                dragFrom = null
                                dragTo = null
                                dragY = 0f
                            },
                        )
                    },
                )
                if (movingTodoId == item.id && canMoveLists) {
                    FlowRow(
                        Modifier
                            .fillMaxWidth()
                            .padding(start = 30.dp, top = 2.dp, bottom = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text("move to:", color = Dim, style = MaterialTheme.typography.labelSmall)
                        allTabs.filter { it.id != activeTab.id }.forEach { dest ->
                            Text(
                                dest.name,
                                color = Accent,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.clickable {
                                    movingTodoId = null
                                    onMoveTodoToList(item.id, dest.id)
                                },
                            )
                        }
                        Text(
                            "cancel",
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable { movingTodoId = null },
                        )
                    }
                }
            }
        }
        if (doneTodos.isNotEmpty()) {
            item {
                Text(
                    "done",
                    color = Dim,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier.padding(top = 8.dp, bottom = 2.dp),
                )
            }
        }
        items(doneTodos, key = { "d" + it.id }) { item ->
            Column {
                TodoLine(
                    item,
                    onToggle = { onToggleTodo(item.id) },
                    onDelete = { onDeleteTodo(item.id) }.takeIf { HomeTodos.showDelete(item.done) },
                    onEdit = { onEditTodo(item) }.takeIf { HomeTodos.showEdit(item.done) },
                    onMoveList = {
                        movingTodoId = if (movingTodoId == item.id) null else item.id
                    }.takeIf { canMoveLists },
                    showCheck = true,
                    entering = item.id in enteringComplete,
                )
                if (movingTodoId == item.id && canMoveLists) {
                    FlowRow(
                        Modifier
                            .fillMaxWidth()
                            .padding(start = 30.dp, top = 2.dp, bottom = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text("move to:", color = Dim, style = MaterialTheme.typography.labelSmall)
                        allTabs.filter { it.id != activeTab.id }.forEach { dest ->
                            Text(
                                dest.name,
                                color = Accent,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.clickable {
                                    movingTodoId = null
                                    onMoveTodoToList(item.id, dest.id)
                                },
                            )
                        }
                        Text(
                            "cancel",
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable { movingTodoId = null },
                        )
                    }
                }
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    CommandBar(
        prompt = prompt,
        value = input,
        hardware = hardware,
        onValue = onValue,
        onPick = onPick,
        onClearMode = onClearMode,
        onSubmit = onSubmit,
        onSlash = onSlash,
        onHub = onHub,
        showSubmit = editingTodoId != null,
    )
}

@Composable
internal fun ColumnScope.NotesListScreen(
    local: List<LocalItem>,
    sharedNotes: List<LocalItem> = emptyList(),
    shareMetaById: Map<String, SharedResource> = emptyMap(),
    invites: List<PendingInvite> = emptyList(),
    initialSettingsNoteId: String? = null,
    signedIn: Boolean = false,
    shareStatus: String = "",
    shareBusy: Boolean = false,
    onClearInitialSettings: () -> Unit = {},
    onInviteNote: (String, String) -> Unit = { _, _ -> },
    onRevokeNote: (String, String) -> Unit = { _, _ -> },
    onLeaveNote: (String) -> Unit = {},
    onAcceptInvite: (PendingInvite) -> Unit = {},
    onDeclineInvite: (PendingInvite) -> Unit = {},
    onBack: () -> Unit,
    onOpenNote: (LocalItem) -> Unit,
    onDeleteNote: (String) -> Unit,
) {
    var settingsNoteId by remember(initialSettingsNoteId) { mutableStateOf(initialSettingsNoteId) }
    val personalNotes = Notes.of(local)
    val personalIds = personalNotes.map { it.id }.toSet()
    val notes = (personalNotes + sharedNotes.filterNot { it.id in personalIds })
        .sortedByDescending { Notes.rank(it) }

    val settingsNote = settingsNoteId?.let { id -> notes.firstOrNull { it.id == id } }
    if (settingsNote != null) {
        NoteSettingsScreen(
            note = settingsNote,
            shareMeta = shareMetaById[settingsNote.id],
            signedIn = signedIn,
            shareStatus = shareStatus,
            shareBusy = shareBusy,
            onBack = {
                settingsNoteId = null
                onClearInitialSettings()
            },
            onInvite = onInviteNote,
            onRevoke = onRevokeNote,
            onLeave = { id ->
                settingsNoteId = null
                onClearInitialSettings()
                onLeaveNote(id)
            },
            onDelete = { id ->
                settingsNoteId = null
                onClearInitialSettings()
                onDeleteNote(id)
            },
        )
        return
    }

    ScreenHeader(
        title = Notes.COMMAND,
        leading = {
            ScreenBack(Notes.BACK, onBack = onBack)
        },
    )
    Spacer(Modifier.height(8.dp))
    PendingInvitesBlock(
        invites = invites,
        kindLabel = "note",
        onAccept = onAcceptInvite,
        onDecline = onDeclineInvite,
    )
    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (notes.isEmpty()) {
            item {
                Text("Type + to write a note.", color = Dim)
            }
        }
        items(notes, key = { it.id }) { item ->
            val meta = shareMetaById[item.id]
            val isOwner = meta?.isOwner != false
            val shareSub = when {
                !isOwner -> "shared by ${meta?.ownerEmail.orEmpty()}"
                meta != null && meta.members.isNotEmpty() -> "shared (${meta.members.size})"
                else -> ""
            }
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(
                    Modifier
                        .weight(1f)
                        .clickable { onOpenNote(item) }
                        .padding(vertical = 6.dp),
                ) {
                    Text(Notes.title(item.text), color = Paper)
                    val subtitle = buildList {
                        add(Notes.editedLabel(item.editedAt))
                        if (shareSub.isNotEmpty()) add(shareSub)
                    }.joinToString(" · ")
                    Text(
                        subtitle,
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                Text(
                    "share",
                    color = Dim,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier
                        .semantics { contentDescription = "note settings" }
                        .clickable { settingsNoteId = item.id }
                        .padding(start = 10.dp, top = 6.dp, bottom = 6.dp),
                )
                if (isOwner) {
                    DeleteIcon(
                        Modifier
                            .clickable { onDeleteNote(item.id) }
                            .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                    )
                }
            }
        }
    }
}

@Composable
internal fun ColumnScope.NoteEditorScreen(
    noteDraft: String,
    onDraftChange: (String) -> Unit,
    onSaveAndClose: () -> Unit,
    onCopy: () -> Unit,
    onOpenSettings: (() -> Unit)? = null,
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            Notes.BACK,
            color = Accent,
            modifier = Modifier
                .clickable(onClick = onSaveAndClose)
                .padding(vertical = 6.dp),
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (onOpenSettings != null) {
                Text(
                    "share",
                    color = Accent,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .clickable(onClick = onOpenSettings)
                        .padding(vertical = 6.dp),
                )
            }
            CopyIcon(
                Modifier
                    .clickable(onClick = onCopy)
                    .padding(vertical = 6.dp),
            )
        }
    }
    Spacer(Modifier.height(8.dp))
    val noteAccent = Accent
    val notePaper = Paper
    BasicTextField(
        value = noteDraft,
        onValueChange = onDraftChange,
        visualTransformation = remember(noteAccent, notePaper) {
            MarkdownVisualTransformation(noteAccent, notePaper)
        },
        cursorBrush = SolidColor(Accent),
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = Paper),
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Sentences,
            autoCorrectEnabled = true,
            imeAction = ImeAction.Default,
        ),
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .focusRequester(focus),
    )
}

@Composable
internal fun ColumnScope.AppsListScreen(
    apps: InstalledApps,
    appsEpoch: Int,
    prompt: Char,
    input: String,
    hardware: Boolean,
    onBack: () -> Unit,
    onLaunch: (LaunchableApp) -> Unit,
    onValue: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (SlashCommand) -> Unit,
    onHub: () -> Unit,
) {
    val listed = remember(input, appsEpoch) {
        val q = AppPickQuery.parse(input).query
        if (q.isBlank()) apps.all() else apps.search(q)
    }
    ScreenHeader(
        title = AppList.COMMAND,
        leading = {
            ScreenBack(AppList.BACK, onBack = onBack)
        },
    )
    Spacer(Modifier.height(8.dp))
    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (listed.isEmpty()) {
            item {
                Text("No apps match.", color = Dim)
            }
        }
        items(listed, key = { it.packageName + it.activityName }) { app ->
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    Modifier
                        .weight(1f)
                        .clickable { onLaunch(app) },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AppIcon(
                        drawable = apps.icon(app),
                        modifier = Modifier
                            .padding(end = 12.dp)
                            .size(28.dp),
                    )
                    Text(
                        app.label,
                        color = Paper,
                        modifier = Modifier
                            .weight(1f)
                            .padding(vertical = 8.dp),
                    )
                }
                InfoIcon(
                    Modifier
                        .semantics { contentDescription = "app settings" }
                        .clickable { apps.openInfo(app) }
                        .padding(start = 8.dp, top = 6.dp, bottom = 6.dp),
                )
                DeleteIcon(
                    Modifier
                        .semantics { contentDescription = "delete app" }
                        .clickable { apps.uninstall(app) }
                        .padding(start = 8.dp, top = 6.dp, bottom = 6.dp),
                )
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    CommandBar(
        prompt = prompt,
        value = input,
        hardware = hardware,
        onValue = onValue,
        onPick = onPick,
        onClearMode = onClearMode,
        onSubmit = onSubmit,
        onSlash = onSlash,
        onHub = onHub,
    )
}
