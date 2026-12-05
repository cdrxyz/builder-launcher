@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package xyz.cdr.builderlauncher.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.ai.AiFallback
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
        )
        if (currentToken() == token && chats.get(threadId) != null) {
            reply.notice?.let { notice ->
                chats.addMessage(threadId, ChatMessage(role = "notice", content = notice))
            }
            chats.addMessage(
                threadId,
                ChatMessage(role = "assistant", content = reply.text.ifBlank { "Empty reply from the model." }),
            )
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
) {
    val thread = chatId?.let { id -> chatThreads.find { it.id == id } }
    val messages = thread?.messages.orEmpty()
    val listState = rememberLazyListState()
    var providerMenu by remember { mutableStateOf(false) }
    LaunchedEffect(messages.size, chatBusy, streamDraft, searchLines) {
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
                        MarkdownDocument(
                            msg.content,
                            Modifier.clickable { onCopy("reply", msg.content) },
                        )
                    }
                }
                if (chatBusy) {
                    item {
                        if (searchLines.isNotEmpty()) {
                            SearchActivity(searchLines)
                        }
                        if (streamDraft.isNotEmpty()) {
                            MarkdownDocument(streamDraft)
                        } else if (searchLines.isEmpty()) {
                            ThinkingDots()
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
