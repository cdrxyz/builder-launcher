@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package xyz.cdr.builderlauncher.ui

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import xyz.cdr.builderlauncher.ai.LlmClient
import xyz.cdr.builderlauncher.ai.oauth.OAuthService
import xyz.cdr.builderlauncher.apps.InstalledApps
import xyz.cdr.builderlauncher.apps.LaunchableApp
import xyz.cdr.builderlauncher.backup.BackupService
import xyz.cdr.builderlauncher.calendar.CalendarRepository
import xyz.cdr.builderlauncher.clock.ClockScheduler
import xyz.cdr.builderlauncher.clock.ClockSoundPlayer
import xyz.cdr.builderlauncher.clock.ClockStore
import xyz.cdr.builderlauncher.clock.ClockTab
import xyz.cdr.builderlauncher.commands.AppPick
import xyz.cdr.builderlauncher.commands.AppPickQuery
import xyz.cdr.builderlauncher.commands.AppTaskFallback
import xyz.cdr.builderlauncher.commands.Calculator
import xyz.cdr.builderlauncher.commands.CommandExecutor
import xyz.cdr.builderlauncher.commands.CommandParser
import xyz.cdr.builderlauncher.commands.ContactAction
import xyz.cdr.builderlauncher.commands.ExecResult
import xyz.cdr.builderlauncher.commands.PrefixCommands
import xyz.cdr.builderlauncher.commands.PromptRouting
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.commands.SlashCommands
import xyz.cdr.builderlauncher.contacts.PhoneContact
import xyz.cdr.builderlauncher.contacts.PhoneContacts
import xyz.cdr.builderlauncher.data.ChatMessage
import xyz.cdr.builderlauncher.data.ChatStore
import xyz.cdr.builderlauncher.data.Chats
import xyz.cdr.builderlauncher.data.HabitScheduler
import xyz.cdr.builderlauncher.data.HabitStore
import xyz.cdr.builderlauncher.data.Habits
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.LocalLists
import xyz.cdr.builderlauncher.data.Notes
import xyz.cdr.builderlauncher.data.PinnedApps
import xyz.cdr.builderlauncher.data.SettingsRepository
import xyz.cdr.builderlauncher.data.SharedStore
import xyz.cdr.builderlauncher.data.SharesSnapshot
import xyz.cdr.builderlauncher.home.BackPress
import xyz.cdr.builderlauncher.home.BackResult
import xyz.cdr.builderlauncher.hub.HubAppSelection
import xyz.cdr.builderlauncher.hub.HubFilter
import xyz.cdr.builderlauncher.hub.HubStore
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.MediaKind
import xyz.cdr.builderlauncher.podcasts.PodcastHit
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.podcasts.PodcastsRepository
import xyz.cdr.builderlauncher.read.ArticlePlayer
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.ReadSpeaker
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.read.ReadsRepository
import xyz.cdr.builderlauncher.stocks.StockChartData
import xyz.cdr.builderlauncher.stocks.StockDetails
import xyz.cdr.builderlauncher.stocks.StockHit
import xyz.cdr.builderlauncher.stocks.StockRange
import xyz.cdr.builderlauncher.stocks.Stocks
import xyz.cdr.builderlauncher.stocks.StocksCsv
import xyz.cdr.builderlauncher.stocks.StocksRepository
import xyz.cdr.builderlauncher.ui.theme.Ink
import xyz.cdr.builderlauncher.usage.Usage
import xyz.cdr.builderlauncher.usage.UsagePeriod
import xyz.cdr.builderlauncher.usage.UsageReader
import xyz.cdr.builderlauncher.usage.UsageStore
import xyz.cdr.builderlauncher.usage.UsageToday
import xyz.cdr.builderlauncher.videos.SavedVideo
import xyz.cdr.builderlauncher.videos.VideoMedia
import xyz.cdr.builderlauncher.videos.VideoPlayback
import xyz.cdr.builderlauncher.videos.VideoPlaybackService
import xyz.cdr.builderlauncher.videos.VideoSearchHit
import xyz.cdr.builderlauncher.videos.Videos
import xyz.cdr.builderlauncher.weather.WeatherPlace
import xyz.cdr.builderlauncher.weather.WeatherRepository


private var lastPage: Page = Page.Home

@Composable
fun BuilderRoot(
    settingsRepo: SettingsRepository,
    apps: InstalledApps,
    lists: LocalLists,
    chats: ChatStore,
    pins: PinnedApps,
    contacts: PhoneContacts,
    llm: LlmClient,
    oauth: OAuthService,
    executor: CommandExecutor,
    weather: WeatherRepository,
    stocks: StocksRepository,
    podcasts: PodcastsRepository,
    reads: ReadsRepository,
    speaker: ReadSpeaker,
    articlePlayer: ArticlePlayer,
    calendar: CalendarRepository,
    clock: ClockStore,
    habits: HabitStore,
    backup: BackupService,
    shared: SharedStore? = null,
    homePresses: StateFlow<Int> = MutableStateFlow(0),
    nowPlayingRequests: StateFlow<Int> = MutableStateFlow(0),
    nowPlayingKind: StateFlow<MediaKind?> = MutableStateFlow(null),
    inPictureInPicture: StateFlow<Boolean> = MutableStateFlow(false),
    onEnterPip: () -> Boolean = { false },
    onRequestHome: () -> Unit = {},
) {
    val settings by settingsRepo.settings.collectAsState()
    val hub by HubStore.items.collectAsState()
    val local by lists.items.collectAsState()
    val taskLists by lists.taskLists.collectAsState()
    val emptyShares = remember { MutableStateFlow(SharesSnapshot()) }
    val sharesState by (shared?.state ?: emptyShares).collectAsState()
    var activeTaskListId by remember { mutableStateOf(HomeTodos.PRIORITIES_LIST_ID) }
    var noteSettingsTargetId by remember { mutableStateOf<String?>(null) }
    var shareStatus by remember { mutableStateOf("") }
    var shareBusy by remember { mutableStateOf(false) }
    val chatThreads by chats.threads.collectAsState()
    val forecast by weather.current.collectAsState()
    val weatherForecast by weather.forecast.collectAsState()
    val clockState by clock.state.collectAsState()
    val habitState by habits.state.collectAsState()
    val watch by stocks.watch.collectAsState()
    val quotes by stocks.quotes.collectAsState()
    val podcastShows by podcasts.shows.collectAsState()
    val podcastEpisodes by podcasts.episodes.collectAsState()
    val podcastProgress by podcasts.progress.collectAsState()
    val podcastDownloads by podcasts.downloads.collectAsState()
    val podcastTransfer by podcasts.downloadProgress.collectAsState()
    val podcastCache by podcasts.cacheBytes.collectAsState()
    val podcastSpeed by podcasts.playbackSpeed.collectAsState()
    val podcastSkipSilence by podcasts.skipSilence.collectAsState()
    val readArticles by reads.articles.collectAsState()
    val readProgress by reads.progress.collectAsState()
    val readSpeed by reads.speed.collectAsState()
    val systemPlayback by speaker.state.collectAsState()
    val grokPlayback by articlePlayer.state.collectAsState()
    val readPlayback = Reads.activePlayback(grokPlayback, systemPlayback)
    val playback by PodcastPlayer.state.collectAsState()
    val emptyVideoPlayback = remember { MutableStateFlow(VideoPlayback()) }
    val emptySavedVideos = remember { MutableStateFlow(emptyList<SavedVideo>()) }
    val videoPlayback by (VideoMedia.player?.state ?: emptyVideoPlayback).collectAsState()
    val savedVideos by (VideoMedia.videos?.videos ?: emptySavedVideos).collectAsState()
    val activeMedia by ActiveMediaRegistry.active.collectAsState()
    val upcoming by calendar.current.collectAsState()
    val homePressCount by homePresses.collectAsState()
    val nowPlayingRequestCount by nowPlayingRequests.collectAsState()
    val inPip by inPictureInPicture.collectAsState()
    var page by remember { mutableStateOf(lastPage) }
    var prompt by remember { mutableStateOf(PrefixCommands.DEFAULT_PROMPT) }
    var actionMenuOpen by remember { mutableStateOf(false) }
    var input by remember { mutableStateOf("") }
    var help by remember { mutableStateOf(false) }
    var chatId by remember { mutableStateOf<String?>(null) }
    var chatBusy by remember { mutableStateOf(false) }
    var askJob by remember { mutableStateOf<Job?>(null) }
    var askToken by remember { mutableIntStateOf(0) }
    var streamDraft by remember { mutableStateOf("") }
    var searchLines by remember { mutableStateOf<List<String>>(emptyList()) }
    var choices by remember { mutableStateOf<List<LaunchableApp>>(emptyList()) }
    var appQuery by remember { mutableStateOf(false) }
    var appMiss by remember { mutableStateOf(AppTaskFallback.State()) }
    val appsVersion by apps.version.collectAsState()
    var appsEpoch by remember { mutableIntStateOf(0) }
    val effectiveAppsEpoch = appsEpoch + appsVersion
    var people by remember { mutableStateOf<List<PhoneContact>>(emptyList()) }
    var contactAction by remember { mutableStateOf<ContactAction?>(null) }
    var contactBody by remember { mutableStateOf("") }
    var smsDraft by remember { mutableStateOf<ExecResult.SmsDraft?>(null) }
    var pick by remember { mutableStateOf(AppPick.Launch) }
    var noteId by remember { mutableStateOf<String?>(null) }
    var noteDraft by remember { mutableStateOf("") }
    var noteStored by remember { mutableStateOf<String?>(null) }
    var noteFromList by remember { mutableStateOf(false) }

    val scope = rememberCoroutineScope()

    fun persistOpenNote() {
        val write = Notes.leave(noteId, noteDraft) ?: return
        if (write.text == noteStored && noteId != null) return
        val id = write.id
        if (id == null) {
            noteId = lists.add("note", write.text)
        } else if (shared?.isCollaboratorNote(id) == true) {
            shared.updateCollaboratorNote(id, write.text)
            scope.launch(Dispatchers.IO) { backup.pushDirtySharesBestEffort() }
        } else {
            lists.update(id, write.text)
            if (shared?.isOwnedShared(id) == true) {
                shared.markDirty(id)
                scope.launch(Dispatchers.IO) { backup.pushDirtySharesBestEffort() }
            }
        }
        noteStored = write.text
    }
    var replyKey by remember { mutableStateOf<String?>(null) }
    var replyText by remember { mutableStateOf("") }
    var stockSymbol by remember { mutableStateOf<String?>(null) }
    var stockRange by remember { mutableStateOf(StockRange.default) }
    var stockHits by remember { mutableStateOf<List<StockHit>>(emptyList()) }
    var stockBusy by remember { mutableStateOf(false) }
    var stockChart by remember { mutableStateOf<StockChartData?>(null) }
    var stockDetails by remember { mutableStateOf<StockDetails?>(null) }
    var stockScrub by remember { mutableStateOf<Int?>(null) }
    var podcastHits by remember { mutableStateOf<List<PodcastHit>>(emptyList()) }
    var podcastBusy by remember { mutableStateOf(false) }
    var podcastShowUrl by remember { mutableStateOf<String?>(null) }
    var podcastEpisodeId by remember { mutableStateOf<String?>(null) }
    var readArticleId by remember { mutableStateOf<String?>(null) }
    var videoId by remember { mutableStateOf<String?>(null) }
    var videoSearchHits by remember { mutableStateOf<List<VideoSearchHit>>(emptyList()) }
    var videoSearchBusy by remember { mutableStateOf(false) }
    var videoSearchQuery by remember { mutableStateOf("") }
    var videoFullscreen by remember { mutableStateOf(false) }
    var floatingDismissed by remember { mutableStateOf(false) }
    var lastFloatingVideoId by remember { mutableStateOf<String?>(null) }
    var videoReturnPage by remember { mutableStateOf(Page.Home) }
    var readBusy by remember { mutableStateOf(false) }
    var articleAudio by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var clockTab by remember { mutableStateOf(ClockTab.Timer) }
    var zoneHits by remember { mutableStateOf<List<WeatherPlace>>(emptyList()) }
    var tickerIndex by remember { mutableIntStateOf(0) }
    var usagePeriod by remember { mutableStateOf(UsagePeriod.W1) }
    var usageSnapshot by remember { mutableStateOf(Usage.build(emptyList(), emptyMap(), UsagePeriod.W1, false)) }
    var usageToday by remember { mutableStateOf(UsageToday(granted = false)) }
    var editingTodoId by remember { mutableStateOf<String?>(null) }
    var editingHabitId by remember { mutableStateOf<String?>(null) }
    var wipeBarOnHome by remember { mutableStateOf(false) }
    val pinPkgs by pins.packages.collectAsState()
    val todoAnim = remember(lists) { TodoCompleteAnimator(scope, lists) }
    val pendingComplete = todoAnim.pendingComplete
    val leavingComplete = todoAnim.leavingComplete
    val enteringComplete = todoAnim.enteringComplete
    fun pushSharedAsync() {
        scope.launch(Dispatchers.IO) { backup.pushDirtySharesBestEffort() }
    }
    fun toggleTodoAnimated(id: String) {
        val collabList = sharesState.resources.firstOrNull { res ->
            res.kind == "list" && !res.isOwner && res.document?.items?.any { it.id == id } == true
        }
        if (collabList != null && shared != null) {
            todoAnim.toggle(
                local = collabList.document?.items.orEmpty(),
                id = id,
                onCommitToggle = { itemId ->
                    shared.toggleCollaboratorTask(collabList.id, itemId)
                    pushSharedAsync()
                },
            )
            return
        }
        val target = local.firstOrNull { it.id == id }
        val lid = target?.listId.orEmpty()
        todoAnim.toggle(local, id, listId = lid)
        if (lid.isNotEmpty() && shared?.isOwnedShared(lid) == true) {
            shared.markDirty(lid)
            pushSharedAsync()
        }
    }
    fun moveTodoBetweenLists(taskId: String, targetListId: String) {
        val now = System.currentTimeMillis()
        val sourceCollab = sharesState.resources.firstOrNull { res ->
            res.kind == "list" && !res.isOwner && res.document?.items?.any { it.id == taskId } == true
        }
        val destCollab = sharesState.resources.firstOrNull { res ->
            res.kind == "list" && !res.isOwner && res.id == targetListId
        }
        val task = sourceCollab?.document?.items?.firstOrNull { it.id == taskId }
            ?: local.firstOrNull { it.id == taskId && it.kind.equals("todo", ignoreCase = true) }
            ?: return
        val sourceListId = sourceCollab?.id ?: task.listId
        if (sourceListId == targetListId) return
        val sourceOwnedShared = sourceListId.isNotEmpty() && shared?.isOwnedShared(sourceListId) == true
        val destOwnedShared = targetListId.isNotEmpty() && shared?.isOwnedShared(targetListId) == true
        val crossesShared = sourceCollab != null || destCollab != null || sourceOwnedShared || destOwnedShared
        if (!crossesShared) {
            lists.moveToList(taskId, targetListId, now)
            return
        }
        val movedCopy = LocalItem(
            id = AtomicFileWrite.newId(),
            kind = "todo",
            text = task.text,
            createdAt = task.createdAt,
            completedAt = task.completedAt,
            updatedAt = now,
            order = 0L,
            orderedAt = 0L,
            listId = targetListId,
        )
        if (destCollab != null && shared != null) {
            shared.addCollaboratorTaskItem(destCollab.id, movedCopy)
        } else {
            lists.addItem(movedCopy)
            if (destOwnedShared) shared?.markDirty(targetListId)
        }
        if (sourceCollab != null && shared != null) {
            shared.removeCollaboratorTask(sourceCollab.id, taskId)
        } else {
            lists.remove(taskId)
            if (sourceOwnedShared) shared?.recordOwnedListDelete(sourceListId, taskId)
        }
        pushSharedAsync()
    }
    val ctx = LocalContext.current
    val usageStore = remember { UsageStore(ctx) }
    val usageReader = remember { UsageReader(ctx) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP && page == Page.NoteEditor) persistOpenNote()
            if (event == Lifecycle.Event.ON_RESUME) {
                apps.refreshAsync()
                appsEpoch++
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    CalendarHomeSync(calendar, settings, appsEpoch)
    LaunchedEffect(settings.hubRestrict, settings.hubPackages) {
        HubFilter.publish(HubAppSelection(settings.hubRestrict, settings.hubPackages))
    }
    DisposableEffect(page) {
        if (page != Page.Settings) ClockSoundPlayer.stopPreview()
        onDispose { ClockSoundPlayer.stopPreview() }
    }
    DisposableEffect(page) {
        val editing = page == Page.NoteEditor
        onDispose {
            if (editing) persistOpenNote()
        }
    }
    LaunchedEffect(page) {
        lastPage = page
        if (page != Page.Home) actionMenuOpen = false
        if (page == Page.Home && wipeBarOnHome) {
            wipeBarOnHome = false
            prompt = PrefixCommands.DEFAULT_PROMPT
            input = ""
        }
        if (page != Page.Todos) editingTodoId = null
        if (page != Page.Habits) editingHabitId = null
        if (page != Page.VideoPlayer) videoFullscreen = false
    }
    LaunchedEffect(videoPlayback.videoId) {
        if (videoPlayback.videoId != null && videoPlayback.videoId != lastFloatingVideoId) {
            floatingDismissed = false
            lastFloatingVideoId = videoPlayback.videoId
        }
    }
    DisposableEffect(Unit) {
        val player = VideoMedia.player
        val videosRepo = VideoMedia.videos
        if (player != null && videosRepo != null) {
            player.onProgress = { id, pos, dur -> videosRepo.saveProgress(id, pos, dur) }
            player.onCaptionsEnabledChanged = { enabled -> settingsRepo.setCaptionsEnabled(enabled) }
        }
        onDispose { }
    }
    LaunchedEffect(settings.sponsorBlockEnabled, settings.captionsEnabled) {
        VideoMedia.player?.setSponsorBlockEnabled(settings.sponsorBlockEnabled)
        VideoMedia.player?.setCaptionsEnabled(settings.captionsEnabled)
    }
    LaunchedEffect(page, usagePeriod, appsEpoch) {
        if (page == Page.Usage) {
            usageSnapshot = withContext(Dispatchers.IO) {
                usageReader.load(usageStore, usagePeriod)
            }
        }
    }
    LaunchedEffect(page, appsEpoch, settings.pinUsage) {
        if (page == Page.Home && settings.pinUsage) {
            usageToday = withContext(Dispatchers.IO) {
                usageReader.loadToday(usageStore)
            }
        }
    }

    BackHandler {
        if (page == Page.VideoPlayer && videoFullscreen) {
            videoFullscreen = false
            return@BackHandler
        }
        when (
            BackPress.result(
                onHome = page == Page.Home,
                overlayOpen = help ||
                    choices.isNotEmpty() ||
                    people.isNotEmpty() ||
                    smsDraft != null,
                promptActive = PrefixCommands.isModePrompt(prompt) || input.isNotBlank(),
            )
        ) {
            BackResult.Stay -> Unit
            BackResult.ResetPrompt -> {
                prompt = PrefixCommands.DEFAULT_PROMPT
                input = ""
            }
            BackResult.DismissUi -> {
                help = false
                choices = emptyList()
                people = emptyList()
                contactAction = null
                smsDraft = null
                appQuery = false
            }
            BackResult.OpenHome -> {
                when (page) {
                    Page.Todos -> {
                        editingTodoId = null
                        wipeBarOnHome = false
                        prompt = PrefixCommands.DEFAULT_PROMPT
                        input = ""
                        page = HomeStrip.homeAfterOverlay()
                    }
                    Page.NoteEditor -> {
                        persistOpenNote()
                        noteId = null
                        noteDraft = ""
                        noteStored = null
                        page = HomeStrip.parentPage(page, noteFromList = noteFromList)
                        noteFromList = false
                    }
                    else -> {
                        val parent = HomeStrip.parentPage(
                            page = page,
                            hasPodcastShow = podcastShowUrl != null,
                            noteFromList = noteFromList,
                        )
                        page = parent
                        if (parent == Page.Videos) {
                            prompt = PrefixCommands.DEFAULT_PROMPT
                            input = ""
                            choices = emptyList()
                            people = emptyList()
                            help = false
                            appQuery = false
                        } else if (parent == Page.Home && (wipeBarOnHome || prompt == SlashCommands.PROMPT)) {
                            wipeBarOnHome = false
                            prompt = PrefixCommands.DEFAULT_PROMPT
                            input = ""
                        }
                    }
                }
            }
        }
    }
    val hardware = remember(settings.keyboardMode, ctx.resources.configuration.keyboard) {
        KeyboardPresence.usesHardwareKeys(
            settings.keyboardMode,
            ctx.resources.configuration.keyboard,
        )
    }
    val window = (ctx as? Activity)?.window
    SideEffect {
        window?.setSoftInputMode(KeyboardPresence.softInputMode(hardware))
    }
    LaunchedEffect(Unit) {
        PodcastPlayer.attach(ctx)
        PodcastPlayer.setSpeed(podcasts.playbackSpeed.value)
        PodcastPlayer.setSkipSilence(podcasts.skipSilence.value)
        speaker.onCheckpoint = { id, pos -> reads.saveProgress(id, pos) }
        articlePlayer.onCheckpoint = { id, pos -> reads.saveProgress(id, pos) }
    }
    LaunchedEffect(page) {
        if (page != Page.Read && page != Page.ReadPlayer) {
            speaker.pause()
            if (Reads.pausesArticleWhenLeavingScreen()) articlePlayer.pause()
        }
    }
    BuilderLoops(
        lifecycleOwner = lifecycleOwner,
        settings = settings,
        page = page,
        watchSize = watch.size,
        playing = playback.playing,
        episodeId = playback.episodeId,
        weather = weather,
        backup = backup,
        stocks = stocks,
        podcasts = podcasts,
        tickerIndex = tickerIndex,
        onTickerIndex = { tickerIndex = it },
    )
    StocksDataEffects(
        page = page,
        prompt = prompt,
        input = input,
        stockSymbol = stockSymbol,
        stockRange = stockRange,
        stockDetails = stockDetails,
        stocks = stocks,
        onStockHits = { stockHits = it },
        onStockBusy = { stockBusy = it },
        onStockChart = { stockChart = it },
        onStockDetails = { stockDetails = it },
        onClearScrub = { stockScrub = null },
    )
    PodcastsSearchEffect(
        page = page,
        prompt = prompt,
        input = input,
        podcasts = podcasts,
        onHits = { podcastHits = it },
        onBusy = { podcastBusy = it },
    )

    fun openNoteEditor(id: String?, draft: String, fromList: Boolean) {
        noteId = id
        noteDraft = if (id == null) Notes.headingDraft(draft) else draft
        noteStored = if (id == null) null else Notes.leave(id, noteDraft)?.text
        noteFromList = fromList
        prompt = PrefixCommands.DEFAULT_PROMPT
        input = ""
        choices = emptyList()
        people = emptyList()
        appQuery = false
        page = Page.NoteEditor
    }

    fun sendAsk(question: String) {
        val q = question.trim()
        if (q.isEmpty() || chatBusy) return
        val user = ChatMessage(role = "user", content = q)
        val thread = chats.addMessage(chatId, user)
        chatId = thread.id
        prompt = '?'
        input = ""
        chatBusy = true
        streamDraft = ""
        searchLines = emptyList()
        val snapshot = chats.get(thread.id) ?: thread
        val token = ++askToken
        askJob?.cancel()
        askJob = launchChatAsk(
            scope = scope,
            chats = chats,
            llm = llm,
            threadId = thread.id,
            messages = snapshot.messages,
            token = token,
            currentToken = { askToken },
            onDelta = { streamDraft = it },
            onSearch = { searchLines = it },
            onDone = {
                streamDraft = ""
                searchLines = emptyList()
                chatBusy = false
                askJob = null
            },
        )
    }

    fun openAsk(question: String, id: String? = null) {
        askToken += 1
        askJob?.cancel()
        askJob = null
        chatId = id
        chatBusy = false
        streamDraft = ""
        searchLines = emptyList()
        prompt = '?'
        input = ""
        choices = emptyList()
        people = emptyList()
        help = false
        appQuery = false
        page = Page.Chat
        if (id == null && question.isNotBlank()) {
            sendAsk(question)
        }
    }

    fun resetNavBar(next: Page, clearHelp: Boolean = true) {
        prompt = PrefixCommands.DEFAULT_PROMPT
        input = ""
        choices = emptyList()
        people = emptyList()
        if (clearHelp) help = false
        appQuery = false
        page = next
    }

    fun openNotesList() = resetNavBar(Page.Notes, clearHelp = false)

    fun openAppsList(keepQuery: Boolean) {
        if (!keepQuery) {
            prompt = PrefixCommands.DEFAULT_PROMPT
            input = ""
        }
        choices = emptyList()
        people = emptyList()
        appQuery = false
        page = Page.Apps
    }

    fun openStocksList(draft: String = "") {
        prompt = '$'
        input = Stocks.queryFromInput(draft)
        choices = emptyList()
        people = emptyList()
        help = false
        appQuery = false
        page = Page.Stocks
    }

    fun openPodcastsList() {
        podcastHits = emptyList()
        resetNavBar(Page.Podcasts)
    }

    fun openPodcastShow(feedUrl: String) {
        podcastShowUrl = feedUrl
        resetNavBar(Page.PodcastShow)
        scope.launch { podcasts.refreshShow(feedUrl) }
    }

    fun openPodcastEpisode(id: String) {
        podcastEpisodeId = id
        resetNavBar(Page.PodcastEpisode)
    }

    fun openVideoList() = resetNavBar(Page.Videos)

    fun openVideo(id: String) {
        if (page != Page.VideoPlayer) videoReturnPage = page
        videoId = id
        videoFullscreen = false
        resetNavBar(Page.VideoPlayer)
    }

    fun openReadList() = resetNavBar(Page.Read)

    fun openReadArticle(id: String) {
        readArticleId = id
        resetNavBar(Page.ReadPlayer)
    }

    val articlePlayback = remember {
        ArticlePlayback(scope, ctx, speaker, articlePlayer, reads, { settings }, backup) { id, label ->
            articleAudio = articleAudio + (id to label)
        }
    }
    val articleControls = articlePlayback.controls
    LaunchedEffect(articlePlayback) { articlePlayback.bind() }

    fun prepareArticleSpeech(article: ReadArticle) {
        articlePlayback.prepare(article)
    }

    fun submitRead(line: String) {
        submitReadInput(
            ctx = ctx,
            scope = scope,
            reads = reads,
            readArticles = readArticles,
            line = line,
            isReadPlayer = { page == Page.ReadPlayer },
            onClearInput = { input = "" },
            onBusy = { readBusy = it },
            onPrepareSpeech = { prepareArticleSpeech(it) },
            onOpenArticle = { openReadArticle(it) },
        )
    }

    val podcastActions = PodcastActions(
        ctx = ctx,
        scope = scope,
        podcasts = podcasts,
        speaker = speaker,
        articlePlayer = articlePlayer,
        playback = { playback },
        episodes = { podcastEpisodes },
        progress = { podcastProgress },
        showUrl = { podcastShowUrl },
        clearShowUrl = { podcastShowUrl = null },
        onClearHitsAndInput = {
            input = ""
            podcastHits = emptyList()
        },
        onOpenShow = { openPodcastShow(it) },
        onReturnToPodcasts = { if (page == Page.PodcastShow) page = Page.Podcasts },
    )

    PodcastPlayerCallbacksEffect(
        ctx = ctx,
        podcasts = podcasts,
        isEpisodePage = { page == Page.PodcastEpisode },
        onPlayEpisode = { podcastActions.playEpisode(it) },
        onOpenEpisode = { openPodcastEpisode(it) },
    )

    fun openClock(tab: ClockTab? = null) {
        if (tab != null) clockTab = tab
        zoneHits = emptyList()
        resetNavBar(Page.Clock)
        ClockScheduler.sync(ctx, clock.snapshot())
    }

    fun openWeather() {
        resetNavBar(Page.Weather)
        scope.launch { weather.refresh(force = true) }
    }

    fun openUsage() = resetNavBar(Page.Usage)

    fun openStockDetail(symbol: String) {
        stockSymbol = symbol
        stockRange = StockRange.default
        stockChart = null
        page = Page.StockDetail
    }

    fun addTicker(query: String) {
        scope.launch {
            val item = stocks.add(query, settings.stockInsert)
            if (item == null) {
                Toast.makeText(ctx, "No ticker matches", Toast.LENGTH_SHORT).show()
            }
            stockHits = emptyList()
        }
        prompt = '$'
        input = ""
    }

    fun clipboardText(): String {
        val clip = ctx.getSystemService(ClipboardManager::class.java)
        val data = clip?.primaryClip ?: return ""
        if (data.itemCount < 1) return ""
        return data.getItemAt(0).coerceToText(ctx).toString()
    }

    fun importTickers(raw: String, replace: Boolean = false) {
        importStockTickers(
            ctx = ctx,
            scope = scope,
            stocks = stocks,
            insert = settings.stockInsert,
            raw = raw,
            replace = replace,
        ) {
            stockHits = emptyList()
            prompt = '$'
            input = ""
        }
    }

    fun saveAndCloseNote() {
        persistOpenNote()
        noteId = null
        noteDraft = ""
        noteStored = null
        page = if (noteFromList) Page.Notes else Page.Home
        noteFromList = false
    }

    fun copyText(label: String, value: String) {
        val clip = ctx.getSystemService(ClipboardManager::class.java)
        clip?.setPrimaryClip(ClipData.newPlainText(label, value))
        Toast.makeText(ctx, "Copied", Toast.LENGTH_SHORT).show()
    }

    fun handoffToProvider() {
        handoffPromptToProvider(ctx, settings, chatId, chatThreads, input)
    }

    fun openHub() {
        replyKey = null
        replyText = ""
        page = Page.Hub
    }

    fun sendHubReply(key: String) {
        val text = replyText.trim()
        if (text.isEmpty()) return
        HubStore.reply(key, text)
        replyKey = null
        replyText = ""
    }

    fun mode() = PrefixCommands.Mode(prompt, input)

    fun applyMode(next: PrefixCommands.Mode) {
        prompt = next.prompt
        val line = next.line
        if (line.startsWith(Notes.PREFIX) && page != Page.NoteEditor && page != Page.Apps && page != Page.Chat && page != Page.ChatHistory) {
            openNoteEditor(id = null, draft = Notes.draftFromInput(line), fromList = false)
            return
        }
        if (line.startsWith(Stocks.PREFIX) && page == Page.Home) {
            openStocksList(line)
            return
        }
        input = next.input
        contactAction = null
        if (next.cancelsDraft) {
            smsDraft = null
        }
        if (page == Page.Apps) {
            choices = emptyList()
            people = emptyList()
            appQuery = false
            appMiss = AppTaskFallback.State()
            return
        }
        if (page == Page.Clock || page == Page.Weather || page == Page.Usage ||
            page == Page.Podcasts || page == Page.PodcastShow || page == Page.PodcastEpisode || page == Page.PodcastSettings ||
                page == Page.PodcastRecent || page == Page.PodcastNext ||
                page == Page.Videos || page == Page.VideoPlayer
        ) {
            choices = emptyList()
            people = emptyList()
            appQuery = false
            appMiss = AppTaskFallback.State()
            if (page == Page.Clock && clockTab == ClockTab.Zones) {
                val q = line.trim()
                if (q.length >= 2 && (line.isEmpty() || !PrefixCommands.isModePrompt(line.first()))) {
                    scope.launch { zoneHits = weather.suggest(q) }
                } else {
                    zoneHits = emptyList()
                }
            } else {
                zoneHits = emptyList()
            }
            return
        }
        if (line.isBlank()) {
            choices = emptyList()
            people = emptyList()
            appQuery = false
            pick = AppPick.Launch
            appMiss = AppTaskFallback.State()
            return
        }
        val first = line.first()
        if (first == '@' || first == '#') {
            // First token only — body after the name is the message, not a search.
            val needle = line.drop(1).trim().split(Regex("\\s+")).firstOrNull().orEmpty()
            people = if (needle.isEmpty()) emptyList() else contacts.search(needle)
            choices = emptyList()
            appQuery = false
            pick = AppPick.Launch
            appMiss = AppTaskFallback.State()
        } else if (PrefixCommands.isModePrompt(first)) {
            val back = if (page == Page.Home) AppTaskFallback.returnToCalculator(next) else null
            if (back != null) {
                applyMode(back.mode)
                return
            }
            people = emptyList()
            choices = emptyList()
            appQuery = false
            pick = AppPick.Launch
            appMiss = AppTaskFallback.State()
        } else {
            people = emptyList()
            val parsed = AppPickQuery.parse(line)
            pick = parsed.pick
            choices = parsed.filter(apps.all(), pins.packages().toSet())
            appQuery = true
            if (page == Page.Home) {
                val fallback = AppTaskFallback.step(next, choices.size, appMiss)
                appMiss = fallback.state
                if (fallback.suppressApps) {
                    appQuery = false
                    choices = emptyList()
                }
                if (fallback.switched) {
                    applyMode(fallback.mode)
                    return
                }
            } else {
                appMiss = AppTaskFallback.State()
            }
        }
    }

    fun clearBar() {
        applyMode(PrefixCommands.Mode())
    }

    fun taskMode() {
        applyMode(PrefixCommands.pick(PrefixCommands.Mode(), '-'))
    }

    fun openHomeDefault() {
        editingTodoId = null
        wipeBarOnHome = false
        clearBar()
        page = HomeStrip.homeAfterOverlay()
    }

    fun addWorldClock(place: WeatherPlace) {
        addWorldClockZone(ctx, clock, place) {
            zoneHits = emptyList()
            clearBar()
        }
    }

    fun handleClockInput(line: String): Boolean = handleClockCommandInput(
        ctx = ctx,
        scope = scope,
        clock = clock,
        weather = weather,
        clockTab = clockTab,
        zoneHits = zoneHits,
        line = line,
        onZoneHits = { zoneHits = it },
        onClearBar = { clearBar() },
    )

    fun runCommand(line: String = mode().line) {
        if (PromptRouting.screenOwns('-', prompt) && page == Page.Habits) {
            val trimmed = line.trim().removePrefix("-").trim()
            if (trimmed.isEmpty()) {
                editingHabitId = null
                taskMode()
                return
            }
            val draft = Habits.parse(trimmed)
            if (draft == null) {
                Toast.makeText(ctx, Habits.HINT, Toast.LENGTH_SHORT).show()
                return
            }
            val editId = editingHabitId
            if (editId != null) habits.update(editId, draft) else habits.add(draft)
            editingHabitId = null
            HabitScheduler.reconcile(ctx, habits)
            taskMode()
            return
        }
        if (PromptRouting.screenOwns('-', prompt) && page == Page.Todos) {
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed == HomeTodos.TASK_PREFIX) {
                taskMode()
                return
            }
            val text = if (trimmed.startsWith(HomeTodos.TASK_PREFIX)) trimmed.drop(1).trim() else trimmed
            val editId = editingTodoId
            if (editId != null) {
                val collabList = sharesState.resources.firstOrNull { res ->
                    res.kind == "list" && !res.isOwner && res.document?.items?.any { it.id == editId } == true
                }
                if (collabList != null && shared != null) {
                    shared.updateCollaboratorTask(collabList.id, editId, text)
                    pushSharedAsync()
                } else {
                    val existing = local.firstOrNull { it.id == editId }
                    lists.update(editId, text)
                    val lid = existing?.listId.orEmpty()
                    if (lid.isNotEmpty() && shared?.isOwnedShared(lid) == true) {
                        shared.markDirty(lid)
                        pushSharedAsync()
                    }
                }
                editingTodoId = null
                taskMode()
                return
            }
            if (activeTaskListId.isNotEmpty()) {
                if (shared?.isCollaboratorList(activeTaskListId) == true) {
                    shared.addCollaboratorTask(activeTaskListId, text)
                    pushSharedAsync()
                } else {
                    lists.add("todo", text, activeTaskListId)
                    if (shared?.isOwnedShared(activeTaskListId) == true) {
                        shared.markDirty(activeTaskListId)
                        pushSharedAsync()
                    }
                }
                taskMode()
                return
            }
        }
        val editingOffTask = page == Page.Todos && editingTodoId != null && !PromptRouting.screenOwns('-', prompt)
        if (PromptRouting.screenOwns('$', prompt) && page == Page.Stocks) {
            val q = Stocks.queryFromInput(line)
            if (q.isEmpty()) {
                prompt = '$'
                input = ""
                return
            }
            if (StocksCsv.looksLikeList(line) || StocksCsv.looksLikeList(q)) {
                importTickers(line)
                return
            }
            addTicker(q)
            return
        }
        if (PromptRouting.screenOwns(PrefixCommands.DEFAULT_PROMPT, prompt) &&
            (page == Page.Videos || page == Page.VideoPlayer)
        ) {
            handleVideosCommandInput(
                scope = scope,
                ctx = ctx,
                line = line,
                onVideosPage = page == Page.Videos,
                resolverUrl = settings.videoResolverUrl,
                currentSearchQuery = { videoSearchQuery },
                onClearInput = { input = "" },
                onExitPlayerToList = {
                    videoFullscreen = false
                    page = Page.Videos
                },
                onOpenVideo = { openVideo(it) },
                onSearchState = { query, busy, hits ->
                    videoSearchQuery = query
                    videoSearchBusy = busy
                    videoSearchHits = hits
                },
            )
            return
        }
        if (PromptRouting.screenOwns(PrefixCommands.DEFAULT_PROMPT, prompt) &&
            (page == Page.Read || page == Page.ReadPlayer)
        ) {
            submitRead(line)
            return
        }
        if (PromptRouting.screenOwns(PrefixCommands.DEFAULT_PROMPT, prompt) && page == Page.Podcasts) {
            podcastActions.handleCommand(
                line = line,
                currentHits = podcastHits,
                onBusy = { podcastBusy = it },
                onHits = { podcastHits = it },
            )
            return
        }
        if (PromptRouting.screenOwns('?', prompt) && page == Page.Chat) {
            val q = Chats.questionFromInput(line)
            if (q.isEmpty()) {
                prompt = '?'
                input = ""
                return
            }
            sendAsk(q)
            return
        }
        if (PromptRouting.screenOwns(PrefixCommands.DEFAULT_PROMPT, prompt) && page == Page.Clock && handleClockInput(line)) {
            return
        }
        val draft = smsDraft
        if (draft != null) {
            if (line.isBlank() || line.equals("send", ignoreCase = true)) {
                executor.sendSms(draft.contact, draft.body)
            }
            smsDraft = null
            clearBar()
            people = emptyList()
            if (editingOffTask) editingTodoId = null
            return
        }
        if (prompt == PrefixCommands.DEFAULT_PROMPT) {
            Calculator.commit(line)?.let { result ->
                applyMode(PrefixCommands.Mode(input = result))
                if (editingOffTask) editingTodoId = null
                return
            }
        }
        val result = executor.execute(CommandParser.parse(line))
        when (result) {
            ExecResult.None -> {
                clearBar()
                choices = emptyList()
                people = emptyList()
                contactAction = null
                smsDraft = null
                help = false
                appQuery = false
            }
            ExecResult.ShowHelp -> {
                help = true
            }
            ExecResult.NavigateSettings -> page = Page.Settings
            ExecResult.NavigateHub -> openHub()
            ExecResult.NavigateNotes -> openNotesList()
            ExecResult.NavigateApps -> openAppsList(keepQuery = false)
            ExecResult.NavigateStocks -> openStocksList()
            ExecResult.NavigatePodcasts -> openPodcastsList()
            ExecResult.NavigateRead -> openReadList()
            ExecResult.NavigateVideos -> openVideoList()
            ExecResult.NavigateClock -> openClock()
            ExecResult.NavigateWeather -> openWeather()
            ExecResult.NavigateUsage -> openUsage()
            ExecResult.NavigateHabits -> {
                taskMode()
                page = Page.Habits
            }
            ExecResult.NavigateChat -> openAsk("")
            is ExecResult.AddStock -> {
                openStocksList()
                addTicker(result.query)
            }
            is ExecResult.Ask -> openAsk(result.question)
            is ExecResult.AppChoices -> {
                choices = result.apps
                pick = result.pick
                people = emptyList()
                help = false
                appQuery = result.pick == AppPick.Launch
            }
            is ExecResult.ContactChoices -> {
                people = result.contacts
                contactBody = result.body
                contactAction = result.action
                choices = emptyList()
                help = false
            }
            is ExecResult.SmsDraft -> {
                smsDraft = result
                clearBar()
                people = emptyList()
                contactAction = null
                help = false
            }
        }
        if (editingOffTask && PromptRouting.abandonTodoEdit(page == Page.Todos, CommandParser.parse(line))) {
            editingTodoId = null
        }
        if (page == Page.Todos && input.isBlank()) {
            taskMode()
        }
    }

    fun pickSlash(cmd: SlashCommand) {
        wipeBarOnHome = true
        applyMode(PrefixCommands.Mode(SlashCommands.PROMPT, cmd.name))
        runCommand()
        if (page == Page.Home) {
            wipeBarOnHome = false
            clearBar()
        }
    }

    @Composable
    fun RootCommandBar() {
        CommandBar(
            prompt = prompt,
            value = input,
            hardware = hardware,
            onValue = { applyMode(PrefixCommands.type(mode(), it)) },
            onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
            onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
            onSubmit = { runCommand() },
            onSlash = { pickSlash(it) },
            onHub = { openHub() },
        )
    }

    val onStrip = HomeStrip.contains(page)
    val pagerState = rememberPagerState(
        initialPage = HomeStrip.indexOf(page) ?: HomeStrip.HOME,
        pageCount = { HomeStrip.COUNT },
    )
    LaunchedEffect(homePressCount) {
        if (homePressCount > 0) {
            if (page == Page.NoteEditor) persistOpenNote()
            openHomeDefault()
            pagerState.scrollToPage(HomeStrip.HOME)
        }
    }
    LaunchedEffect(nowPlayingRequestCount) {
        if (nowPlayingRequestCount > 0) {
            val openedExplicit = when (nowPlayingKind.value) {
                MediaKind.PODCAST -> playback.episodeId?.let { openPodcastEpisode(it); true } ?: false
                MediaKind.ARTICLE -> readPlayback.articleId?.let { openReadArticle(it); true } ?: false
                MediaKind.VIDEO -> videoPlayback.videoId?.let { openVideo(it); true } ?: false
                null -> false
            }
            if (!openedExplicit) {
                when (
                    val target = HomeStrip.nowPlayingTarget(
                        episodeId = playback.episodeId,
                        episodePlaying = playback.playing,
                        articleId = readPlayback.articleId,
                        articlePlaying = readPlayback.playing,
                        videoId = videoPlayback.videoId,
                        videoPlaying = videoPlayback.playing,
                    )
                ) {
                    is NowPlayingTarget.Podcast -> openPodcastEpisode(target.episodeId)
                    is NowPlayingTarget.Article -> openReadArticle(target.articleId)
                    is NowPlayingTarget.Video -> openVideo(target.videoId)
                    null -> Unit
                }
            }
        }
    }
    LaunchedEffect(page) {
        val target = HomeStrip.indexOf(page) ?: return@LaunchedEffect
        if (pagerState.settledPage != target && !pagerState.isScrollInProgress) {
            pagerState.animateScrollToPage(target)
        }
    }
    LaunchedEffect(pagerState.settledPage, pagerState.currentPage, pagerState.isScrollInProgress, page) {
        val next = HomeStrip.followSettled(
            page = page,
            settledIndex = pagerState.settledPage,
            currentIndex = pagerState.currentPage,
            scrolling = pagerState.isScrollInProgress,
        ) ?: return@LaunchedEffect
        when (next) {
            Page.Podcasts -> openPodcastsList()
            Page.Hub -> openHub()
            Page.Home -> page = Page.Home
            else -> Unit
        }
    }

    @Composable
    fun ColumnScope.HomePagerPage(index: Int) {
                    when (HomeStrip.pageAt(index)) {
                        Page.Home -> {
                fun homeArgs() = HomePageArgs(
                        local = local,
                        settings = settings,
                        pendingComplete = pendingComplete,
                        watch = watch,
                        quotes = quotes,
                        tickerIndex = tickerIndex,
                        forecast = forecast,
                        upcoming = upcoming,
                        clockState = clockState,
                        usageToday = usageToday,
                        clock = clock,
                        calendar = calendar,
                        page = page,
                        setPage = { page = it },
                        pagerState = pagerState,
                        index = index,
                        grokPlayback = grokPlayback,
                        playback = playback,
                        videoPlayback = videoPlayback,
                        activeMediaKind = activeMedia?.kind,
                        podcastProgress = podcastProgress,
                        readArticles = readArticles,
                        readSpeed = readSpeed,
                        articleControls = articleControls,
                        actionMenuOpen = actionMenuOpen,
                        setActionMenuOpen = { actionMenuOpen = it },
                        prompt = prompt,
                        setPrompt = { prompt = it },
                        input = input,
                        setInput = { input = it },
                        people = people,
                        setPeople = { people = it },
                        appQuery = appQuery,
                        setAppQuery = { appQuery = it },
                        leavingComplete = leavingComplete,
                        habitState = habitState,
                        habits = habits,
                        ctx = ctx,
                        smsDraft = smsDraft,
                        setSmsDraft = { smsDraft = it },
                        help = help,
                        pinPkgs = pinPkgs,
                        appsEpoch = effectiveAppsEpoch,
                        apps = apps,
                        choices = choices,
                        setChoices = { choices = it },
                        pick = pick,
                        executor = executor,
                        pins = pins,
                        contactAction = contactAction,
                        setContactAction = { contactAction = it },
                        contactBody = contactBody,
                        hardware = hardware,
                        onStrip = onStrip,
                        mode = { mode() },
                        applyMode = { applyMode(it) },
                        runCommand = { runCommand() },
                        pickSlash = { pickSlash(it) },
                        taskMode = { taskMode() },
                        openClock = { openClock(it) },
                        openWeather = { openWeather() },
                        openHub = { openHub() },
                        openStocksList = { openStocksList() },
                        openUsage = { openUsage() },
                        openPodcastsList = { openPodcastsList() },
                        openNotesList = { openNotesList() },
                        openAppsList = { openAppsList(it) },
                        togglePlayback = { podcastActions.togglePlayback() },
                        toggleVideoPlayback = {
                            val player = VideoMedia.player
                            if (player != null && videoPlayback.videoId != null) {
                                if (videoPlayback.playing) {
                                    player.pause()
                                } else if (player.canResume()) {
                                    pauseOtherMedia(ctx)
                                    player.resume()
                                    VideoPlaybackService.start(ctx, videoPlayback.title.ifBlank { Videos.TITLE })
                                }
                            }
                        },
                        toggleTodoAnimated = { toggleTodoAnimated(it) },
                        clearBar = { clearBar() },
                    )
                HomePageContent(homeArgs())
                        }
                        Page.Hub -> HubPane(
                            hub = hub,
                            replyKey = replyKey,
                            replyText = replyText,
                            onBack = { page = Page.Home },
                            onStartReply = {
                                replyKey = it
                                replyText = ""
                            },
                            onReplyText = { replyText = it },
                            onDismiss = {
                                replyKey = null
                                replyText = ""
                                HubStore.dismiss(it)
                            },
                            onSend = { sendHubReply(it) },
                        )
                        Page.Podcasts -> PodcastsIndexScreen(
                            ctx = ctx,
                            scope = scope,
                            podcasts = podcasts,
                            podcastShows = podcastShows,
                            podcastEpisodes = podcastEpisodes,
                            podcastProgress = podcastProgress,
                            podcastDownloads = podcastDownloads,
                            podcastTransfer = podcastTransfer,
                            podcastHits = podcastHits,
                            podcastBusy = podcastBusy,
                            playback = playback,
                            readArticles = readArticles,
                            readPlayback = readPlayback,
                            readSpeed = readSpeed,
                            articleControls = articleControls,
                            savedVideos = savedVideos,
                            videoPlayback = videoPlayback,
                            videoResolverUrl = settings.videoResolverUrl,
                            prompt = prompt,
                            input = input,
                            hardware = hardware,
                            grabFocus = onStrip && index == pagerState.currentPage,
                            onOpenSettings = { page = Page.PodcastSettings },
                            onBackHome = {
                                clearBar()
                                page = Page.Home
                            },
                            onOpenVideo = { openVideo(it) },
                            onOpenVideoList = { openVideoList() },
                            onOpenReadList = { page = Page.Read },
                            onOpenReadArticle = { openReadArticle(it) },
                            onOpenEpisode = { openPodcastEpisode(it) },
                            onTogglePodcast = { podcastActions.togglePlayback() },
                            onPlayEpisode = { podcastActions.playEpisode(it) },
                            onQueueDownload = { podcastActions.queueDownload(it) },
                            onSkipEpisode = { podcastActions.skipEpisode(it) },
                            onOpenRecent = { page = Page.PodcastRecent },
                            onOpenNext = { page = Page.PodcastNext },
                            onOpenShow = { openPodcastShow(it) },
                            onUnsubscribeShow = { podcastActions.unsubscribeShow(it) },
                            onSubscribeHit = { podcastActions.subscribeHit(it) },
                            onValue = { applyMode(PrefixCommands.type(mode(), it)) },
                            onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
                            onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
                            onSubmit = { runCommand() },
                            onSlash = { pickSlash(it) },
                            onHub = { page = Page.Home },
                        )
                        else -> Unit
                    }
    }

    @Composable
    fun ColumnScope.CoveredPages() {
            when (page) {
            Page.Todos -> TodosPageScreen(
                local = local,
                lists = lists,
                taskLists = taskLists,
                sharedLists = sharesState.resources.filter { it.kind == "list" },
                ownedShareMetaById = sharesState.resources.filter { it.kind == "list" && it.isOwner }.associateBy { it.id },
                invites = sharesState.invites.filter { it.kind == "list" },
                activeListId = activeTaskListId,
                signedIn = settings.accountToken.isNotBlank(),
                shareStatus = shareStatus,
                shareBusy = shareBusy,
                pendingComplete = pendingComplete,
                leavingComplete = leavingComplete,
                enteringComplete = enteringComplete,
                editingTodoId = editingTodoId,
                prompt = prompt,
                input = input,
                hardware = hardware,
                onSelectList = {
                    activeTaskListId = it
                    editingTodoId = null
                    shareStatus = ""
                },
                onCreateList = { name ->
                    val newId = lists.addTaskList(name)
                    if (newId.isNotEmpty()) activeTaskListId = newId
                },
                onRenameList = { id, name ->
                    lists.renameTaskList(id, name)
                    if (shared?.isOwnedShared(id) == true) {
                        shared.markDirty(id)
                        pushSharedAsync()
                    }
                    shareStatus = "Saved."
                },
                onDeleteList = { id ->
                    lists.removeTaskList(id)
                    scope.launch(Dispatchers.IO) { backup.deleteSharedResourceBestEffort(id) }
                    if (activeTaskListId == id) activeTaskListId = HomeTodos.PRIORITIES_LIST_ID
                },
                onInviteList = { listId, email ->
                    scope.launch {
                        shareBusy = true
                        shareStatus = ""
                        shareStatus = runCatching {
                            withContext(Dispatchers.IO) { backup.inviteShare("list", listId, email) }
                            "Invited $email."
                        }.getOrElse { it.message ?: "Invite failed." }
                        shareBusy = false
                    }
                },
                onRevokeList = { listId, email ->
                    scope.launch {
                        shareBusy = true
                        shareStatus = ""
                        shareStatus = runCatching {
                            withContext(Dispatchers.IO) { backup.revokeShareMember(listId, email) }
                            "Removed $email."
                        }.getOrElse { it.message ?: "Remove failed." }
                        shareBusy = false
                    }
                },
                onLeaveList = { listId ->
                    scope.launch {
                        shareBusy = true
                        val err = runCatching {
                            withContext(Dispatchers.IO) { backup.leaveSharedResource(listId) }
                            if (activeTaskListId == listId) activeTaskListId = HomeTodos.PRIORITIES_LIST_ID
                            ""
                        }.getOrElse { it.message ?: "Leave failed." }
                        shareStatus = err
                        shareBusy = false
                    }
                },
                onAcceptInvite = { inv ->
                    scope.launch {
                        runCatching {
                            withContext(Dispatchers.IO) { backup.acceptShareInvite(inv) }
                            if (inv.kind == "list") activeTaskListId = inv.resourceId
                        }.onFailure { Toast.makeText(ctx, it.message ?: "Accept failed", Toast.LENGTH_SHORT).show() }
                    }
                },
                onDeclineInvite = { inv ->
                    scope.launch {
                        runCatching {
                            withContext(Dispatchers.IO) { backup.declineShareInvite(inv) }
                        }.onFailure { Toast.makeText(ctx, it.message ?: "Decline failed", Toast.LENGTH_SHORT).show() }
                    }
                },
                onMoveTodoToList = { taskId, targetListId -> moveTodoBetweenLists(taskId, targetListId) },
                onMoveOpen = { from, to ->
                    if (activeTaskListId.isNotEmpty() && shared?.isCollaboratorList(activeTaskListId) == true) {
                        shared.moveCollaboratorOpen(activeTaskListId, from, to)
                        pushSharedAsync()
                    } else {
                        lists.moveOpen(from, to, listId = activeTaskListId)
                        if (activeTaskListId.isNotEmpty() && shared?.isOwnedShared(activeTaskListId) == true) {
                            shared.markDirty(activeTaskListId)
                            pushSharedAsync()
                        }
                    }
                },
                onDeleteTodo = { id ->
                    val collabList = sharesState.resources.firstOrNull { res ->
                        res.kind == "list" && !res.isOwner && res.document?.items?.any { it.id == id } == true
                    }
                    if (collabList != null && shared != null) {
                        shared.removeCollaboratorTask(collabList.id, id)
                        pushSharedAsync()
                    } else {
                        val existing = local.firstOrNull { it.id == id }
                        lists.remove(id)
                        val lid = existing?.listId.orEmpty()
                        if (lid.isNotEmpty() && shared?.isOwnedShared(lid) == true) {
                            shared.recordOwnedListDelete(lid, id)
                            pushSharedAsync()
                        }
                    }
                },
                onBack = { openHomeDefault() },
                onCopyTodos = { copyText("todos", it) },
                onToggleTodo = { toggleTodoAnimated(it) },
                onEditTodo = { item ->
                    editingTodoId = item.id
                    applyMode(PrefixCommands.Mode(prompt = '-', input = item.text))
                },
                onValue = { applyMode(PrefixCommands.type(mode(), it)) },
                onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
                onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
                onSubmit = { runCommand() },
                onSlash = { pickSlash(it) },
                onHub = { openHub() },
            )
            Page.Notes -> NotesListScreen(
                local = local,
                sharedNotes = shared?.collaboratorNotes().orEmpty(),
                shareMetaById = sharesState.resources.filter { it.kind == "note" }.associateBy { it.id },
                invites = sharesState.invites.filter { it.kind == "note" },
                initialSettingsNoteId = noteSettingsTargetId,
                signedIn = settings.accountToken.isNotBlank(),
                shareStatus = shareStatus,
                shareBusy = shareBusy,
                onClearInitialSettings = {
                    noteSettingsTargetId = null
                    shareStatus = ""
                },
                onInviteNote = { nid, email ->
                    scope.launch {
                        shareBusy = true
                        shareStatus = ""
                        shareStatus = runCatching {
                            withContext(Dispatchers.IO) { backup.inviteShare("note", nid, email) }
                            "Invited $email."
                        }.getOrElse { it.message ?: "Invite failed." }
                        shareBusy = false
                    }
                },
                onRevokeNote = { nid, email ->
                    scope.launch {
                        shareBusy = true
                        shareStatus = ""
                        shareStatus = runCatching {
                            withContext(Dispatchers.IO) { backup.revokeShareMember(nid, email) }
                            "Removed $email."
                        }.getOrElse { it.message ?: "Remove failed." }
                        shareBusy = false
                    }
                },
                onLeaveNote = { nid ->
                    scope.launch {
                        shareBusy = true
                        val err = runCatching {
                            withContext(Dispatchers.IO) { backup.leaveSharedResource(nid) }
                            ""
                        }.getOrElse { it.message ?: "Leave failed." }
                        shareStatus = err
                        shareBusy = false
                    }
                },
                onAcceptInvite = { inv ->
                    scope.launch {
                        runCatching {
                            withContext(Dispatchers.IO) { backup.acceptShareInvite(inv) }
                        }.onFailure { Toast.makeText(ctx, it.message ?: "Accept failed", Toast.LENGTH_SHORT).show() }
                    }
                },
                onDeclineInvite = { inv ->
                    scope.launch {
                        runCatching {
                            withContext(Dispatchers.IO) { backup.declineShareInvite(inv) }
                        }.onFailure { Toast.makeText(ctx, it.message ?: "Decline failed", Toast.LENGTH_SHORT).show() }
                    }
                },
                onBack = { page = Page.Home },
                onOpenNote = { openNoteEditor(it.id, it.text, fromList = true) },
                onDeleteNote = { id ->
                    lists.remove(id)
                    if (shared?.isOwnedShared(id) == true) {
                        scope.launch(Dispatchers.IO) { backup.deleteSharedResourceBestEffort(id) }
                    }
                },
            )
            Page.NoteEditor -> NoteEditorScreen(
                noteDraft = noteDraft,
                onDraftChange = { noteDraft = it },
                onSaveAndClose = { saveAndCloseNote() },
                onCopy = { copyText("note", noteDraft) },
                onOpenSettings = {
                    persistOpenNote()
                    val currentId = noteId
                    if (currentId != null) {
                        noteSettingsTargetId = currentId
                        shareStatus = ""
                        page = Page.Notes
                    }
                },
            )
            Page.Chat -> ChatPageScreen(
                provider = settings.provider,
                chatId = chatId,
                chatThreads = chatThreads,
                chatBusy = chatBusy,
                streamDraft = streamDraft,
                searchLines = searchLines,
                input = input,
                hardware = hardware,
                onBack = {
                    page = Page.Home
                    clearBar()
                },
                onHandoff = { handoffToProvider() },
                onSelectProvider = { settingsRepo.setProvider(it) },
                onOpenHistory = { page = Page.ChatHistory },
                onCopy = { label, value -> copyText(label, value) },
                onInputChange = { input = it },
                onPick = { glyph ->
                    page = Page.Home
                    applyMode(PrefixCommands.pick(PrefixCommands.Mode(), glyph))
                },
                onClearMode = {
                    page = Page.Home
                    clearBar()
                },
                onSubmit = { runCommand() },
                onSlash = { pickSlash(it) },
                onHub = { openHub() },
            )
            Page.ChatHistory -> ChatHistoryScreen(
                chatThreads = chatThreads,
                onBack = { page = Page.Chat },
                onOpenThread = { openAsk("", id = it) },
                onDeleteThread = { id ->
                    chats.remove(id)
                    if (chatId == id) {
                        askToken += 1
                        askJob?.cancel()
                        askJob = null
                        chatId = null
                        chatBusy = false
                        streamDraft = ""
                        searchLines = emptyList()
                    }
                },
            )
            Page.Apps -> AppsListScreen(
                apps = apps,
                appsEpoch = effectiveAppsEpoch,
                prompt = prompt,
                input = input,
                hardware = hardware,
                onBack = {
                    page = Page.Home
                    if (input.isNotBlank() || PrefixCommands.find(prompt) != null) applyMode(mode())
                },
                onLaunch = { app ->
                    apps.launch(app)
                    clearBar()
                },
                onValue = { applyMode(PrefixCommands.type(mode(), it)) },
                onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
                onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
                onSubmit = { runCommand() },
                onSlash = { pickSlash(it) },
                onHub = { openHub() },
            )
            Page.Clock -> {
                ClockPageHost(
                    ctx = ctx,
                    clock = clock,
                    snapshot = clockState,
                    tab = clockTab,
                    zoneHits = zoneHits,
                    modifier = Modifier.weight(1f),
                    onBack = { page = Page.Home },
                    onTab = { clockTab = it; zoneHits = emptyList() },
                    onPickZone = { addWorldClock(it) },
                )
                Spacer(Modifier.height(8.dp))
                RootCommandBar()
            }
            Page.Weather -> {
                WeatherScreen(
                    place = settings.weatherPlace,
                    units = settings.weatherUnits,
                    forecast = weatherForecast,
                    modifier = Modifier.weight(1f),
                    onBack = { page = Page.Home },
                    onOpenSettings = { page = Page.Settings },
                )
                Spacer(Modifier.height(8.dp))
                RootCommandBar()
            }
            Page.Usage -> {
                UsageScreen(
                    snapshot = usageSnapshot,
                    todos = HomeTodos.of(local),
                    todayDots = usageToday.hourlyDots,
                    modifier = Modifier.weight(1f),
                    onBack = { page = Page.Home },
                    onPeriod = { next -> usagePeriod = next },
                    onGrant = {
                        runCatching { ctx.startActivity(usageReader.settingsIntent()) }
                    },
                    onCycleApp = { pkg ->
                        usageStore.cycle(pkg)
                        val period = usagePeriod
                        scope.launch {
                            val loaded = withContext(Dispatchers.IO) {
                                usageReader.load(usageStore, period)
                            }
                            if (usagePeriod == period) usageSnapshot = loaded
                        }
                    },
                )
                Spacer(Modifier.height(8.dp))
                RootCommandBar()
            }
            Page.Habits -> HabitsHost(
                habits = habitState.habits,
                marks = habitState.marks,
                reminders = settings.habitReminders,
                sound = settings.habitSound,
                onReminders = { on ->
                    settingsRepo.update { it.copy(habitReminders = on) }
                    HabitScheduler.reconcile(ctx, habits)
                },
                onSound = { tone ->
                    settingsRepo.update { it.copy(habitSound = tone) }
                    ClockSoundPlayer.preview(ctx, tone)
                },
                prompt = prompt,
                input = input,
                hardware = hardware,
                onBack = { page = Page.Home },
                onToggle = { id, slot ->
                    habits.toggle(id, slot)
                    HabitScheduler.reconcile(ctx, habits)
                },
                onDelete = { id ->
                    habits.remove(id)
                    if (editingHabitId == id) editingHabitId = null
                    HabitScheduler.reconcile(ctx, habits)
                },
                onUpdate = { id, draft ->
                    habits.update(id, draft)
                    HabitScheduler.reconcile(ctx, habits)
                },
                onMove = { from, to ->
                    habits.move(from, to)
                },
                onValue = { applyMode(PrefixCommands.type(mode(), it)) },
                onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
                onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
                onSubmit = { runCommand() },
                onSlash = { pickSlash(it) },
                onHub = { openHub() },
            )
            Page.Settings -> {
                SettingsPage(
                    settings = settings,
                    hardware = hardware,
                    onBack = { page = Page.Home },
                    onOpenAi = { page = Page.AiSettings },
                    onOpenBackup = { page = Page.BackupSettings },
                    repo = settingsRepo,
                    weather = weather,
                    calendar = calendar,
                    resumeEpoch = appsEpoch,
                    onRequestHome = onRequestHome,
                )
            }
            Page.AiSettings -> {
                AiProvidersPage(
                    settings = settings,
                    onBack = { page = Page.Settings },
                    repo = settingsRepo,
                    oauth = oauth,
                )
            }
            Page.BackupSettings -> {
                BackupSettingsPage(
                    settings = settings,
                    onBack = { page = Page.Settings },
                    repo = settingsRepo,
                    backup = backup,
                )
            }
            Page.Stocks -> StocksListScreen(
                stocks = stocks,
                watch = watch,
                quotes = quotes,
                stockHits = stockHits,
                stockBusy = stockBusy,
                prompt = prompt,
                input = input,
                hardware = hardware,
                onBack = {
                    applyMode(
                        PrefixCommands.type(
                            PrefixCommands.Mode(),
                            Stocks.leaveDraft(mode().line),
                        ),
                    )
                    page = Page.Home
                },
                onOpenSettings = { page = Page.StockSettings },
                onAddTicker = { addTicker(it) },
                onOpenDetail = { openStockDetail(it) },
                onValue = { applyMode(PrefixCommands.type(mode(), it)) },
                onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
                onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
                onSubmit = { runCommand() },
                onSlash = { pickSlash(it) },
                onHub = { openHub() },
            )
            Page.StockDetail -> StockDetailScreen(
                symbol = stockSymbol.orEmpty(),
                watch = watch,
                quotes = quotes,
                stockChart = stockChart,
                stockDetails = stockDetails,
                stockRange = stockRange,
                stockScrub = stockScrub,
                onBack = { page = Page.Stocks },
                onSelectScrub = { stockScrub = it },
                onSelectRange = { stockRange = it },
            )
            Page.StockSettings -> StockSettingsScreen(
                stockInsert = settings.stockInsert,
                watch = watch,
                onBack = { page = Page.Stocks },
                onSelectInsert = { insert -> settingsRepo.update { it.copy(stockInsert = insert) } },
                onCopyList = { copyText("stocks", it) },
                onPasteAdd = { importTickers(clipboardText()) },
                onReplaceList = { importTickers(clipboardText(), replace = true) },
            )
            Page.PodcastRecent -> {
                PodcastListPage(
                    title = "recent",
                    onBack = { page = Page.Podcasts },
                    episodes = Podcasts.recentEpisodes(podcastShows, podcastEpisodes, podcastProgress),
                    shows = podcastShows,
                    progress = podcastProgress,
                    onOpen = { openPodcastEpisode(it.id) },
                    onDownload = { podcastActions.queueDownload(it) },
                    downloaded = { podcastDownloads.containsKey(it.id) },
                    downloadPercent = { episodeDownloadPercent(it.id, podcastTransfer) },
                )
            }
            Page.PodcastNext -> {
                PodcastListPage(
                    title = "next",
                    onBack = { page = Page.Podcasts },
                    episodes = Podcasts.catalogEpisodes(podcastShows, podcastEpisodes),
                    shows = podcastShows,
                    progress = podcastProgress,
                    onOpen = { openPodcastEpisode(it.id) },
                    onSave = { podcasts.saveToRecent(it.id, it.durationMs) },
                )
            }
            Page.PodcastShow -> PodcastShowScreen(
                feed = podcastShowUrl.orEmpty(),
                podcasts = podcasts,
                podcastShows = podcastShows,
                podcastProgress = podcastProgress,
                podcastDownloads = podcastDownloads,
                podcastTransfer = podcastTransfer,
                onBack = { page = Page.Podcasts },
                onOpenEpisode = { openPodcastEpisode(it) },
                onQueueDownload = { podcastActions.queueDownload(it) },
                onSkipEpisode = { podcastActions.skipEpisode(it) },
            )
            Page.PodcastEpisode -> PodcastEpisodeScreen(
                ctx = ctx,
                episodeId = podcastEpisodeId,
                podcasts = podcasts,
                podcastEpisodes = podcastEpisodes,
                podcastProgress = podcastProgress,
                podcastDownloads = podcastDownloads,
                podcastTransfer = podcastTransfer,
                playback = playback,
                speaker = speaker,
                articlePlayer = articlePlayer,
                onBack = { page = if (podcastShowUrl != null) Page.PodcastShow else Page.Podcasts },
                onQueueDownload = { podcastActions.queueDownload(it) },
                onApplySpeed = { podcastActions.applySpeed(it) },
                onPlayEpisode = { podcastActions.playEpisode(it) },
                onSeekEpisode = { ep, ms -> podcastActions.seekEpisode(ep, ms) },
            )
            Page.PodcastSettings -> PodcastSettingsScreen(
                podcasts = podcasts,
                podcastShowsCount = podcastShows.size,
                podcastSpeed = podcastSpeed,
                podcastSkipSilence = podcastSkipSilence,
                podcastCache = podcastCache,
                onBack = { page = Page.Podcasts },
                onApplySpeed = { podcastActions.applySpeed(it) },
                onApplySkipSilence = { podcastActions.applySkipSilence(it) },
                onPasteOpml = { podcastActions.importOpml(clipboardText()) },
            )
            Page.Read, Page.ReadPlayer -> ReadHost(
                player = page == Page.ReadPlayer,
                articles = readArticles,
                progress = readProgress,
                busy = readBusy,
                articleId = readArticleId,
                playback = readPlayback,
                speed = readSpeed,
                prompt = prompt,
                input = input,
                hardware = hardware,
                reads = reads,
                speaker = articleControls,
                audio = articleAudio,
                setAudio = { articleAudio = it },
                prepareSpeech = { prepareArticleSpeech(it) },
                settings = { settings },
                backup = backup,
                onEvent = { event ->
                    when (event) {
                        ReadEvent.Home -> page = Page.Home
                        ReadEvent.List -> page = Page.Read
                        is ReadEvent.Open -> openReadArticle(event.id)
                        is ReadEvent.Value -> applyMode(PrefixCommands.type(mode(), event.text))
                        is ReadEvent.Pick -> applyMode(PrefixCommands.pick(mode(), event.glyph))
                        ReadEvent.Clear -> applyMode(PrefixCommands.clearMode(mode()))
                        ReadEvent.Submit -> runCommand()
                        is ReadEvent.Slash -> pickSlash(event.cmd)
                        is ReadEvent.Browser -> openArticleInBrowser(ctx, event.url)
                    }
                },
            )
            Page.Videos, Page.VideoPlayer -> {
                Column(modifier = Modifier.weight(1f).fillMaxWidth()) {
                    VideosHost(
                        openId = if (page == Page.VideoPlayer) videoId else null,
                        onOpen = { openVideo(it) },
                        onBack = {
                            if (page == Page.VideoPlayer) {
                                videoFullscreen = false
                                openVideoList()
                            } else {
                                page = Page.Home
                            }
                        },
                        searchHits = videoSearchHits,
                        searchBusy = videoSearchBusy,
                        searchQuery = videoSearchQuery,
                        onPickSearchHit = { hit ->
                            playSearchHit(scope, ctx, hit, resolverUrl = settings.videoResolverUrl) { id ->
                                videoSearchHits = emptyList()
                                videoSearchQuery = ""
                                videoSearchBusy = false
                                input = ""
                                openVideo(id)
                            }
                        },
                        onClearSearch = {
                            videoSearchHits = emptyList()
                            videoSearchQuery = ""
                            videoSearchBusy = false
                        },
                        onFloat = {
                            floatingDismissed = false
                            videoFullscreen = false
                            page = if (videoReturnPage == Page.VideoPlayer) Page.Home else videoReturnPage
                        },
                        onEnterPip = { onEnterPip() },
                        resolverUrl = settings.videoResolverUrl,
                        fullscreen = videoFullscreen,
                        onToggleFullscreen = { videoFullscreen = !videoFullscreen },
                    )
                }
                if (!(page == Page.VideoPlayer && videoFullscreen)) {
                    Spacer(Modifier.height(8.dp))
                    RootCommandBar()
                }
            }
                else -> Unit
            }
    }

    val activeVideoPlayer = VideoMedia.player
    if (inPip && activeVideoPlayer != null) {
        PipVideoSurface(player = activeVideoPlayer)
        return
    }

    Box(Modifier.fillMaxSize()) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Ink)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = 20.dp, vertical = 12.dp),
    ) {
        Box(Modifier.fillMaxSize()) {
            HorizontalPager(
                state = pagerState,
                modifier = Modifier.fillMaxSize().clipToBounds(),
                userScrollEnabled = onStrip,
                beyondViewportPageCount = 1,
            ) { index ->
                Column(Modifier.fillMaxSize().clipToBounds().background(Ink)) {
                    HomePagerPage(index)
                }
            }
            if (HomeStrip.coversPager(page)) {
            Column(
                Modifier
                    .zIndex(1f)
                    .fillMaxSize()
                    .background(Ink)
                    .clickable(
                        indication = null,
                        interactionSource = remember { MutableInteractionSource() },
                    ) {},
            ) {
            CoveredPages()
            }
            }
        }
    }
        if (activeVideoPlayer != null &&
            FloatingVideoLogic.shouldShowFloating(inPip, page, videoPlayback, floatingDismissed)
        ) {
            FloatingVideoHost(
                ctx = ctx,
                player = activeVideoPlayer,
                playback = videoPlayback,
                onExpand = { openVideo(it) },
                onPip = { onEnterPip() },
                onDismiss = { floatingDismissed = true },
            )
        }
        clockState.alert?.let { alert ->
            ClockAlertHost(
                ctx = ctx,
                clock = clock,
                alert = alert,
                sound = settings.clockSound,
            )
        }
    }
}
