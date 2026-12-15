@file:OptIn(
    androidx.compose.foundation.ExperimentalFoundationApi::class,
    androidx.compose.foundation.layout.ExperimentalLayoutApi::class,
)

package xyz.cdr.builderlauncher.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.view.KeyEvent
import android.widget.Toast
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.ai.AiFallback
import xyz.cdr.builderlauncher.ai.HermesActivityItem
import xyz.cdr.builderlauncher.ai.HermesActivityKind
import xyz.cdr.builderlauncher.ai.HermesActivityParser
import xyz.cdr.builderlauncher.ai.HermesActivityState
import xyz.cdr.builderlauncher.ai.HermesUrls
import xyz.cdr.builderlauncher.ai.LlmClient
import xyz.cdr.builderlauncher.ai.ProviderHandoff
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.ChatMessage
import xyz.cdr.builderlauncher.data.ChatStore
import xyz.cdr.builderlauncher.data.ChatThread
import xyz.cdr.builderlauncher.data.Chats
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Paper

internal fun launchChatAsk(
    scope: CoroutineScope,
    chats: ChatStore,
    llm: LlmClient,
    threadId: String,
    messages: List<ChatMessage>,
    token: Int,
    currentToken: () -> Int,
    onDelta: (String) -> Unit,
    onSearch: (List<String>) -> Unit,
    onHermesActivity: (HermesActivityState) -> Unit = {},
    onAssistantAdded: (Long) -> Unit = {},
    onDone: () -> Unit,
): Job = scope.launch {
    try {
        val reply = llm.ask(
            messages,
            onDelta = { streamed ->
                if (currentToken() == token) onDelta(streamed)
            },
            onSearch = { lines ->
                if (currentToken() == token) onSearch(lines)
            },
            onHermesActivity = { activity ->
                if (currentToken() == token) onHermesActivity(activity)
            },
        )
        if (currentToken() == token && chats.get(threadId) != null) {
            reply.notice?.let { notice ->
                chats.addMessage(threadId, ChatMessage(role = "notice", content = notice))
            }
            val assistantMsg = ChatMessage(
                role = "assistant",
                content = reply.text.ifBlank { "Empty reply from the model." },
            )
            chats.addMessage(threadId, assistantMsg)
            onAssistantAdded(assistantMsg.createdAt)
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        if (currentToken() == token && chats.get(threadId) != null) {
            chats.addMessage(
                threadId,
                ChatMessage(role = "assistant", content = "Could not reach the model."),
            )
        }
    } finally {
        if (currentToken() == token) {
            onDone()
        }
    }
}

internal fun handoffPromptToProvider(
    ctx: Context,
    settings: BuilderSettings,
    chatId: String?,
    chatThreads: List<ChatThread>,
    input: String,
) {
    val lastUser = chatId
        ?.let { id -> chatThreads.find { it.id == id } }
        ?.messages
        ?.lastOrNull { it.fromUser }
        ?.content
    val text = ProviderHandoff.prompt(input, lastUser)
    if (text.isNotBlank()) {
        ctx.getSystemService(ClipboardManager::class.java)
            ?.setPrimaryClip(ClipData.newPlainText("prompt", text))
    }
    val openBase = if (settings.provider == LlmProvider.HERMES) {
        HermesUrls.webUi(settings).ifBlank { null }
    } else {
        settings.hermesBaseUrl
    }
    val opened = ProviderHandoff.open(
        ctx,
        settings.provider,
        text,
        openBase,
        openHermex = settings.provider == LlmProvider.HERMES && settings.hermesOpenInHermex,
    )
    if (!opened) {
        val name = ProviderHandoff.label(settings.provider)
        Toast.makeText(
            ctx,
            if (text.isNotBlank()) "Copied — could not open $name" else "Could not open $name",
            Toast.LENGTH_SHORT,
        ).show()
    }
}

@Composable
internal fun ColumnScope.ChatPageScreen(
    provider: LlmProvider,
    chatId: String?,
    chatThreads: List<ChatThread>,
    chatBusy: Boolean,
    streamDraft: String,
    searchLines: List<String>,
    input: String,
    hardware: Boolean,
    onBack: () -> Unit,
    onHandoff: () -> Unit,
    onSelectProvider: (LlmProvider) -> Unit,
    onOpenHistory: () -> Unit,
    onCopy: (String, String) -> Unit,
    onInputChange: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (SlashCommand) -> Unit,
    onHub: () -> Unit,
    hermesActivity: HermesActivityState = HermesActivityState(),
    hermesActionBusy: Boolean = false,
    messageActivities: Map<Long, List<HermesActivityItem>> = emptyMap(),
    onRespondApproval: (String) -> Unit = {},
    onRespondClarify: (String) -> Unit = {},
) {
    val thread = chatId?.let { id -> chatThreads.find { it.id == id } }
    val messages = thread?.messages.orEmpty()
    val listState = rememberLazyListState()
    var providerMenu by remember { mutableStateOf(false) }
    LaunchedEffect(messages.size, chatBusy, streamDraft, searchLines, hermesActivity) {
        val target = if (chatBusy) messages.size else messages.lastIndex
        if (target >= 0) listState.scrollToItem(target)
    }
    Box(Modifier.weight(1f).fillMaxWidth()) {
        Column(Modifier.fillMaxSize()) {
            ScreenHeader(
                title = "chat",
                leading = {
                    ScreenBack(Chats.BACK, onBack = onBack)
                },
                trailing = {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        ProviderIcon(
                            provider,
                            Modifier
                                .semantics { contentDescription = ProviderHandoff.contentDescription(provider) }
                                .combinedClickable(
                                    onClick = onHandoff,
                                    onLongClick = { providerMenu = true },
                                    onLongClickLabel = "switch provider",
                                )
                                .padding(vertical = 6.dp),
                        )
                        HistoryIcon(
                            Modifier
                                .semantics { contentDescription = "history" }
                                .clickable(onClick = onOpenHistory)
                                .padding(vertical = 6.dp),
                        )
                    }
                },
            )
            Spacer(Modifier.height(8.dp))
            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (messages.isEmpty() && !chatBusy) {
                    item {
                        Text("Ask a question.", color = Dim)
                    }
                }
                itemsIndexed(messages, key = { index, it -> "$index-${it.role}-${it.createdAt}" }) { _, msg ->
                    if (msg.fromUser) {
                        Text(
                            msg.content,
                            color = Accent,
                            style = MaterialTheme.typography.bodyLarge,
                            modifier = Modifier.clickable { onCopy("question", msg.content) },
                        )
                    } else if (msg.isNotice) {
                        Text(
                            AiFallback.headline(msg.content),
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.clickable { onCopy("fallback error", msg.content) },
                        )
                    } else {
                        val turnActivity = messageActivities[msg.createdAt].orEmpty()
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (turnActivity.isNotEmpty()) {
                                HermesActivitySummaryBlock(turnActivity)
                            }
                            MarkdownDocument(
                                msg.content,
                                Modifier.clickable { onCopy("reply", msg.content) },
                            )
                        }
                    }
                }
                if (chatBusy) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            if (hermesActivity.hasVisibleContent) {
                                HermesActivityBlock(
                                    state = hermesActivity,
                                    busyAction = hermesActionBusy,
                                    onRespondApproval = onRespondApproval,
                                    onRespondClarify = onRespondClarify,
                                )
                            }
                            if (searchLines.isNotEmpty()) {
                                SearchActivity(searchLines)
                            }
                            if (streamDraft.isNotEmpty()) {
                                MarkdownDocument(streamDraft)
                            } else if (searchLines.isEmpty() && !hermesActivity.hasVisibleContent) {
                                ThinkingDots()
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            CommandBar(
                prompt = '?',
                value = input,
                hardware = hardware,
                onValue = { typed ->
                    onInputChange(if (typed.startsWith(Chats.PREFIX)) typed.drop(1) else typed)
                },
                onPick = onPick,
                onClearMode = onClearMode,
                onSubmit = onSubmit,
                onSlash = onSlash,
                onHub = onHub,
            )
        }
        if (providerMenu) {
            Box(
                Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) {
                        detectTapGestures { providerMenu = false }
                    },
            )
            ProviderMenu(
                current = provider,
                onPick = { next ->
                    onSelectProvider(next)
                    providerMenu = false
                },
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = ProviderMenuBelowIcon, end = ProviderMenuEndInset),
            )
        }
    }
}

@Composable
internal fun ColumnScope.ChatHistoryScreen(
    chatThreads: List<ChatThread>,
    onBack: () -> Unit,
    onOpenThread: (String) -> Unit,
    onDeleteThread: (String) -> Unit,
) {
    val rows = Chats.of(chatThreads)
    ScreenHeader(
        title = "chats",
        leading = {
            ScreenBack(Chats.BACK, onBack = onBack)
        },
    )
    Spacer(Modifier.height(8.dp))
    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (rows.isEmpty()) {
            item {
                Text("No conversations yet.", color = Dim)
            }
        }
        items(rows, key = { it.id }) { item ->
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(
                    Modifier
                        .weight(1f)
                        .clickable { onOpenThread(item.id) }
                        .padding(vertical = 6.dp),
                ) {
                    Text(Chats.title(item.messages), color = Paper)
                    Text(
                        Chats.editedLabel(item.updatedAt),
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                DeleteIcon(
                    Modifier
                        .semantics { contentDescription = "delete conversation" }
                        .clickable { onDeleteThread(item.id) }
                        .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                )
            }
        }
    }
}

@Composable
internal fun HermesActivitySummaryBlock(items: List<HermesActivityItem>) {
    var expanded by remember { mutableStateOf(false) }
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, Dim.copy(alpha = 0.25f), RoundedCornerShape(4.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Text(
            "Hermes · ${HermesActivityParser.summaryLabel(items)} ${if (expanded) "▴" else "▾"}",
            color = Dim,
            style = MaterialTheme.typography.labelSmall,
            modifier = Modifier
                .fillMaxWidth()
                .clickable { expanded = !expanded },
        )
        if (expanded) {
            HermesActivityRows(items)
        }
    }
}

@Composable
internal fun HermesActivityBlock(
    state: HermesActivityState,
    busyAction: Boolean = false,
    onRespondApproval: (String) -> Unit = {},
    onRespondClarify: (String) -> Unit = {},
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        if (state.items.isNotEmpty()) {
            Column(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, Dim.copy(alpha = 0.28f), RoundedCornerShape(4.dp))
                    .padding(10.dp),
            ) {
                HermesActivityRows(state.items)
            }
        }

        state.pendingApproval?.let { approval ->
            Column(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, Accent, RoundedCornerShape(4.dp))
                    .padding(10.dp),
            ) {
                Text(
                    "APPROVAL REQUIRED",
                    color = Accent,
                    style = MaterialTheme.typography.labelSmall,
                )
                if (approval.command.isNotBlank()) {
                    Text(
                        approval.command,
                        color = Paper,
                        style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                    )
                }
                if (approval.description.isNotBlank()) {
                    Text(
                        approval.description,
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.padding(top = 2.dp),
                ) {
                    listOf(
                        "once" to "allow once",
                        "session" to "session",
                        "always" to "always",
                        "deny" to "deny",
                    ).forEach { (choice, label) ->
                        Text(
                            label,
                            color = when {
                                busyAction -> Dim
                                choice == "once" -> Accent
                                else -> Paper
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier
                                .clickable(enabled = !busyAction) { onRespondApproval(choice) }
                                .padding(vertical = 4.dp),
                        )
                    }
                }
            }
        }

        state.pendingClarify?.let { clarify ->
            var replyText by remember(clarify.clarifyId, clarify.question) { mutableStateOf("") }
            Column(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, Accent, RoundedCornerShape(4.dp))
                    .padding(10.dp),
            ) {
                Text(
                    "HERMES ASKS",
                    color = Accent,
                    style = MaterialTheme.typography.labelSmall,
                )
                Text(
                    clarify.question,
                    color = Paper,
                    style = MaterialTheme.typography.bodyMedium,
                )
                if (clarify.choices.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        clarify.choices.forEach { choice ->
                            Text(
                                choice,
                                color = if (busyAction) Dim else Accent,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier
                                    .clickable(enabled = !busyAction) { onRespondClarify(choice) }
                                    .padding(vertical = 4.dp),
                            )
                        }
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    val sendReply = {
                        val text = replyText.trim()
                        if (!busyAction && text.isNotBlank()) {
                            replyText = ""
                            onRespondClarify(text)
                        }
                    }
                    BasicTextField(
                        value = replyText,
                        onValueChange = { replyText = it },
                        singleLine = true,
                        cursorBrush = SolidColor(Accent),
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = Paper),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { sendReply() }),
                        decorationBox = { inner ->
                            if (replyText.isEmpty()) {
                                Text("Reply to Hermes…", color = Dim, style = MaterialTheme.typography.bodyMedium)
                            }
                            inner()
                        },
                        modifier = Modifier
                            .weight(1f)
                            .padding(vertical = 4.dp)
                            .onPreviewKeyEvent { event ->
                                if (event.nativeKeyEvent.action != KeyEvent.ACTION_DOWN) return@onPreviewKeyEvent false
                                val code = event.nativeKeyEvent.keyCode
                                if (CommandBarKeys.shouldIgnoreRepeat(code, event.nativeKeyEvent.repeatCount)) {
                                    return@onPreviewKeyEvent true
                                }
                                if (CommandBarKeys.isEnter(code)) {
                                    sendReply()
                                    true
                                } else {
                                    false
                                }
                            },
                    )
                    Text(
                        "reply",
                        color = if (busyAction || replyText.isBlank()) Dim else Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .clickable(enabled = !busyAction && replyText.isNotBlank()) {
                                sendReply()
                            }
                            .padding(vertical = 4.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun HermesActivityRows(items: List<HermesActivityItem>) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
        items.forEach { item ->
            when (item.kind) {
                HermesActivityKind.TOOL -> {
                    val glyph = when {
                        item.running -> "●"
                        item.isError -> "!"
                        else -> "✓"
                    }
                    val dur = HermesActivityParser.formatDuration(item.durationSec)
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(glyph, color = Accent, style = MaterialTheme.typography.bodyMedium)
                        Text(item.title.ifBlank { "tool" }, color = Paper, style = MaterialTheme.typography.bodyMedium)
                        if (item.summary.isNotBlank()) {
                            Text(
                                item.summary,
                                color = Dim,
                                style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                                maxLines = 1,
                                modifier = Modifier.weight(1f),
                            )
                        } else {
                            Spacer(Modifier.weight(1f))
                        }
                        if (dur.isNotEmpty()) {
                            Text(dur, color = Dim, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                    if (item.detail.isNotBlank()) {
                        Text(
                            item.detail.take(180),
                            color = Dim,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(start = 16.dp),
                        )
                    }
                }
                HermesActivityKind.REASONING -> {
                    val snippet = item.detail.trim().let { if (it.length > 220) "${it.take(220).trimEnd()}…" else it }
                    Text(
                        "reasoning: $snippet",
                        color = Dim,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
                HermesActivityKind.INTERIM -> {
                    Text(
                        item.detail.trim(),
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                HermesActivityKind.APPROVAL, HermesActivityKind.CLARIFY -> {
                    val glyph = if (item.isError) "×" else "✓"
                    Text(
                        buildString {
                            append(glyph)
                            append(' ')
                            append(item.title)
                            if (item.detail.isNotBlank()) {
                                append(" · ")
                                append(item.detail.take(120))
                            }
                        },
                        color = Dim,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
    }
}
