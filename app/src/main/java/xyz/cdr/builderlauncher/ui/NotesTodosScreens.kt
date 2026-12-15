package xyz.cdr.builderlauncher.ui

import android.view.KeyEvent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.apps.AppList
import xyz.cdr.builderlauncher.apps.InstalledApps
import xyz.cdr.builderlauncher.apps.LaunchableApp
import xyz.cdr.builderlauncher.commands.AppPickQuery
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.ListReorder
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.LocalLists
import xyz.cdr.builderlauncher.data.Notes
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Paper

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

    fun toggle(local: List<LocalItem>, id: String) {
        val wasDone = local.firstOrNull { it.id == id }?.done == true
        if (!wasDone) {
            val todos = HomeTodos.of(local)
            val shown = HomeTodos.displayOpen(HomeTodos.open(todos), HomeTodos.completed(todos), pendingComplete)
            val index = shown.indexOfFirst { it.id == id }.coerceAtLeast(0)
            lists.toggleComplete(id)
            begin(id, index)
        } else {
            lists.toggleComplete(id)
            cancel(id)
        }
    }
}

@Composable
internal fun ColumnScope.TodosPageScreen(
    local: List<LocalItem>,
    lists: LocalLists,
    pendingComplete: Map<String, Int>,
    leavingComplete: Map<String, Boolean>,
    enteringComplete: Map<String, Boolean>,
    editingTodoId: String?,
    prompt: Char,
    input: String,
    hardware: Boolean,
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
    val todos = HomeTodos.of(local)
    val openTodos = HomeTodos.displayOpen(
        HomeTodos.open(todos),
        HomeTodos.completed(todos),
        pendingComplete,
    )
    val doneTodos = HomeTodos.displayCompleted(HomeTodos.completed(todos), pendingComplete.keys)
    ScreenHeader(
        title = HomeTodos.TITLE,
        leading = {
            ScreenBack(HomeTodos.BACK, onBack = onBack)
        },
        trailing = {
            CopyIcon(
                Modifier
                    .clickable { onCopyTodos(HomeTodos.shareMarkdown(todos)) }
                    .padding(vertical = 6.dp),
            )
        },
    )
    Spacer(Modifier.height(8.dp))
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
        itemsIndexed(openTodos, key = { _, it -> "t" + it.id }) { index, item ->
            val lifting = dragFrom == index
            val stepPx = (rowHeight + gap).takeIf { it > 1f } ?: 0f
            val shift = when {
                lifting -> dragY
                dragFrom != null && dragTo != null && stepPx > 0f ->
                    ListReorder.neighborOffset(index, dragFrom!!, dragTo!!, stepPx)
                else -> 0f
            }
            TodoLine(
                item,
                onToggle = { onToggleTodo(item.id) },
                onDelete = { lists.remove(item.id) }.takeIf { HomeTodos.showDelete(item.done) && item.id !in pendingComplete },
                onEdit = { onEditTodo(item) }.takeIf { HomeTodos.showEdit(item.done) },
                showCheck = true,
                leaving = item.id in leavingComplete,
                modifier = Modifier
                    .zIndex(if (lifting) 1f else 0f)
                    .graphicsLayer { translationY = shift }
                    .onSizeChanged { rowHeight = it.height.toFloat() },
                textModifier = Modifier.pointerInput(item.id) {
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
                                if (mapped != null) lists.moveOpen(mapped.first, mapped.second)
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
            TodoLine(
                item,
                onToggle = { onToggleTodo(item.id) },
                onDelete = { lists.remove(item.id) }.takeIf { HomeTodos.showDelete(item.done) },
                onEdit = { onEditTodo(item) }.takeIf { HomeTodos.showEdit(item.done) },
                showCheck = true,
                entering = item.id in enteringComplete,
            )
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
    onBack: () -> Unit,
    onOpenNote: (LocalItem) -> Unit,
    onDeleteNote: (String) -> Unit,
) {
    val notes = Notes.of(local)
    ScreenHeader(
        title = Notes.COMMAND,
        leading = {
            ScreenBack(Notes.BACK, onBack = onBack)
        },
    )
    Spacer(Modifier.height(8.dp))
    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (notes.isEmpty()) {
            item {
                Text("Type + to write a note.", color = Dim)
            }
        }
        items(notes, key = { it.id }) { item ->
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
                    Text(
                        Notes.editedLabel(item.editedAt),
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                DeleteIcon(
                    Modifier
                        .clickable { onDeleteNote(item.id) }
                        .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                )
            }
        }
    }
}

@Composable
internal fun ColumnScope.NoteEditorScreen(
    noteDraft: String,
    hardware: Boolean = false,
    onDraftChange: (String) -> Unit,
    onSaveAndClose: () -> Unit,
    onCopy: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(hardware) {
        focus.requestFocus()
        if (hardware) keyboard?.hide() else keyboard?.show()
    }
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
        CopyIcon(
            Modifier
                .clickable(onClick = onCopy)
                .padding(vertical = 6.dp),
        )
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
            .focusRequester(focus)
            .onPreviewKeyEvent { event ->
                if (event.nativeKeyEvent.action != KeyEvent.ACTION_DOWN) return@onPreviewKeyEvent false
                val native = event.nativeKeyEvent
                if (native.repeatCount > 0) return@onPreviewKeyEvent false
                when {
                    native.keyCode == KeyEvent.KEYCODE_ESCAPE -> {
                        onSaveAndClose()
                        true
                    }
                    native.isCtrlPressed && native.keyCode == KeyEvent.KEYCODE_S -> {
                        onSaveAndClose()
                        true
                    }
                    else -> false
                }
            },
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
                        packageName = app.packageName,
                        bitmap = apps.iconBitmap(app),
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
