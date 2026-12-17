package xyz.cdr.builderlauncher.ui

import android.content.ActivityNotFoundException
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import xyz.cdr.builderlauncher.apps.AppList
import xyz.cdr.builderlauncher.apps.LaunchableApp
import xyz.cdr.builderlauncher.clock.Clock
import xyz.cdr.builderlauncher.clock.ClockTab
import xyz.cdr.builderlauncher.commands.AppPick
import xyz.cdr.builderlauncher.commands.ExecResult
import xyz.cdr.builderlauncher.commands.PrefixCommands
import xyz.cdr.builderlauncher.commands.SlashCommands
import xyz.cdr.builderlauncher.contacts.PhoneContact
import xyz.cdr.builderlauncher.data.AppIcons
import xyz.cdr.builderlauncher.data.ClockFace
import xyz.cdr.builderlauncher.data.HabitScheduler
import xyz.cdr.builderlauncher.data.HabitSnapshot
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.Notes
import xyz.cdr.builderlauncher.media.MediaKind
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PlaybackState
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.ArticleControls
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.ReadPlayback
import xyz.cdr.builderlauncher.stocks.HomeTicker
import xyz.cdr.builderlauncher.stocks.StockQuote
import xyz.cdr.builderlauncher.stocks.Stocks
import xyz.cdr.builderlauncher.stocks.WatchItem
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.LocalTokens
import xyz.cdr.builderlauncher.ui.theme.MinimalQuickTiles
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.ui.theme.ThemeChrome
import xyz.cdr.builderlauncher.usage.UsageToday
import xyz.cdr.builderlauncher.videos.VideoPlayback
import xyz.cdr.builderlauncher.weather.WeatherSnapshot

internal class HomePageArgs(
    val local: List<xyz.cdr.builderlauncher.data.LocalItem>,
    val settings: xyz.cdr.builderlauncher.data.BuilderSettings,
    val pendingComplete: Map<String, Int>,
    val watch: List<WatchItem>,
    val quotes: Map<String, StockQuote>,
    val tickerIndex: Int,
    val forecast: WeatherSnapshot?,
    val upcoming: xyz.cdr.builderlauncher.calendar.UpcomingEvent?,
    val clockState: xyz.cdr.builderlauncher.clock.ClockSnapshot,
    val usageToday: UsageToday,
    val clock: xyz.cdr.builderlauncher.clock.ClockStore,
    val calendar: xyz.cdr.builderlauncher.calendar.CalendarRepository,
    val page: Page,
    val setPage: (Page) -> Unit,
    val homePane: Int = 0,
    val setHomePane: (Int) -> Unit = {},
    val pagerState: PagerState,
    val index: Int,
    val grokPlayback: ReadPlayback,
    val playback: PlaybackState,
    val videoPlayback: VideoPlayback,
    val activeMediaKind: MediaKind?,
    val podcastProgress: Map<String, EpisodeProgress>,
    val readArticles: List<ReadArticle>,
    val readSpeed: Float,
    val articleControls: ArticleControls,
    val actionMenuOpen: Boolean,
    val setActionMenuOpen: (Boolean) -> Unit,
    val prompt: Char,
    val setPrompt: (Char) -> Unit,
    val input: String,
    val setInput: (String) -> Unit,
    val people: List<PhoneContact>,
    val setPeople: (List<PhoneContact>) -> Unit,
    val appQuery: Boolean,
    val setAppQuery: (Boolean) -> Unit,
    val leavingComplete: Map<String, Boolean>,
    val habitState: HabitSnapshot,
    val habits: xyz.cdr.builderlauncher.data.HabitStore,
    val ctx: android.content.Context,
    val smsDraft: ExecResult.SmsDraft?,
    val setSmsDraft: (ExecResult.SmsDraft?) -> Unit,
    val help: Boolean,
    val pinPkgs: List<String>,
    val appsEpoch: Int,
    val apps: xyz.cdr.builderlauncher.apps.InstalledApps,
    val choices: List<LaunchableApp>,
    val setChoices: (List<LaunchableApp>) -> Unit,
    val pick: AppPick,
    val executor: xyz.cdr.builderlauncher.commands.CommandExecutor,
    val pins: xyz.cdr.builderlauncher.data.PinnedApps,
    val contactAction: xyz.cdr.builderlauncher.commands.ContactAction?,
    val setContactAction: (xyz.cdr.builderlauncher.commands.ContactAction?) -> Unit,
    val contactBody: String,
    val hardware: Boolean,
    val onStrip: Boolean,
    val mode: () -> PrefixCommands.Mode,
    val applyMode: (PrefixCommands.Mode) -> Unit,
    val runCommand: () -> Unit,
    val pickSlash: (xyz.cdr.builderlauncher.commands.SlashCommand) -> Unit,
    val taskMode: () -> Unit,
    val openClock: (ClockTab?) -> Unit,
    val openWeather: () -> Unit,
    val openHub: () -> Unit,
    val openStocksList: () -> Unit,
    val openUsage: () -> Unit,
    val openPodcastsList: () -> Unit,
    val openNotesList: () -> Unit,
    val openAppsList: (Boolean) -> Unit,
    val togglePlayback: () -> Unit,
    val toggleVideoPlayback: () -> Unit,
    val toggleTodoAnimated: (String) -> Unit,
    val clearBar: () -> Unit,
    val onEscape: () -> Unit = {},
)

private sealed class FilterRow {
    data class Shortcut(val key: String, val label: String, val onClick: () -> Unit) : FilterRow()
    data class App(val app: LaunchableApp) : FilterRow()
}

@Composable
internal fun ColumnScope.HomePageContent(a: HomePageArgs) {
    val local = a.local
    val settings = a.settings
    val pendingComplete = a.pendingComplete
    val watch = a.watch
    val quotes = a.quotes
    val tickerIndex = a.tickerIndex
    val forecast = a.forecast
    val upcoming = a.upcoming
    val clockState = a.clockState
    val usageToday = a.usageToday
    val clock = a.clock
    val calendar = a.calendar
    val page = a.page
    val setPage = a.setPage
    val homePane = a.homePane
    val setHomePane = a.setHomePane
    val pagerState = a.pagerState
    val index = a.index
    val grokPlayback = a.grokPlayback
    val playback = a.playback
    val videoPlayback = a.videoPlayback
    val activeMediaKind = a.activeMediaKind
    val podcastProgress = a.podcastProgress
    val readArticles = a.readArticles
    val readSpeed = a.readSpeed
    val articleControls = a.articleControls
    val actionMenuOpen = a.actionMenuOpen
    val setActionMenuOpen = a.setActionMenuOpen
    val prompt = a.prompt
    val setPrompt = a.setPrompt
    val input = a.input
    val setInput = a.setInput
    val people = a.people
    val setPeople = a.setPeople
    val appQuery = a.appQuery
    val setAppQuery = a.setAppQuery
    val leavingComplete = a.leavingComplete
    val habitState = a.habitState
    val habits = a.habits
    val ctx = a.ctx
    val smsDraft = a.smsDraft
    val setSmsDraft = a.setSmsDraft
    val help = a.help
    val pinPkgs = a.pinPkgs
    val appsEpoch = a.appsEpoch
    val apps = a.apps
    val choices = a.choices
    val setChoices = a.setChoices
    val pick = a.pick
    val executor = a.executor
    val pins = a.pins
    val contactAction = a.contactAction
    val setContactAction = a.setContactAction
    val contactBody = a.contactBody
    val hardware = a.hardware
    val onStrip = a.onStrip
    val mode = a.mode
    val applyMode = a.applyMode
    val runCommand = a.runCommand
    val pickSlash = a.pickSlash
    val taskMode = a.taskMode
    val openClock = a.openClock
    val openWeather = a.openWeather
    val openHub = a.openHub
    val openStocksList = a.openStocksList
    val openUsage = a.openUsage
    val openPodcastsList = a.openPodcastsList
    val openNotesList = a.openNotesList
    val openAppsList = a.openAppsList
    val togglePlayback = a.togglePlayback
    val toggleVideoPlayback = a.toggleVideoPlayback
    val toggleTodoAnimated = a.toggleTodoAnimated
    val clearBar = a.clearBar
    val onEscape = a.onEscape

    val previewTodos = HomeTodos.preview(HomeTodos.of(local), settings.homeTodoCount, pendingComplete)
    val ticker = HomeTicker.line(watch, quotes, tickerIndex)
    val podcastLoaded = Podcasts.nowPlayingBarVisible(
        playback.episodeId,
        Podcasts.finished(playback.episodeId?.let { podcastProgress[it] }) ||
            Podcasts.playbackEnded(playback.playing, playback.positionMs, playback.durationMs),
    )
    val homeMedia = HomeStrip.homeMediaControl(
        episodeId = playback.episodeId,
        episodePlaying = playback.playing,
        episodeLoaded = podcastLoaded,
        articleId = grokPlayback.articleId,
        articlePlaying = grokPlayback.playing,
        videoId = videoPlayback.videoId,
        videoPlaying = videoPlayback.playing,
        activeKind = activeMediaKind,
    )
    val overlayMenus = actionMenuOpen || prompt == SlashCommands.PROMPT
    val filtering = people.isEmpty() && appQuery
    val pinned = remember(pinPkgs, appsEpoch) {
        val all = apps.all()
        pinPkgs.mapNotNull { pkg -> all.find { it.packageName == pkg } }
    }
    val shown = if (filtering) {
        AppList.preview(choices)
    } else {
        choices
    }

    fun pickApp(app: LaunchableApp) {
        if (choices.isNotEmpty() || filtering) {
            executor.applyPick(app, pick)
            clearBar()
            setChoices(emptyList())
            setAppQuery(false)
        } else {
            apps.launch(app)
        }
    }

    fun pickPerson(person: PhoneContact) {
        val pending = contactAction
        if (pending != null) {
            when (val result = executor.applyContact(person, contactBody, pending)) {
                is ExecResult.SmsDraft -> {
                    setSmsDraft(result)
                    clearBar()
                }
                else -> {
                    clearBar()
                }
            }
            setPeople(emptyList())
            setContactAction(null)
        } else {
            val glyph = if (prompt == '#') '#' else '@'
            val rest = if (PrefixCommands.find(prompt) != null) input else input.drop(1)
            val body = if (glyph == '@') {
                rest.trim().split(Regex("\\s+"), limit = 2)
                    .getOrElse(1) { "" }
            } else {
                ""
            }
            setPrompt(glyph)
            setInput(
                if (body.isBlank()) {
                    "${person.name} "
                } else {
                    "${person.name} $body"
                },
            )
            setPeople(emptyList())
        }
    }

    val filterRows = remember(filtering, pick, input, shown) {
        if (!filtering) {
            emptyList()
        } else {
            buildList {
                if (pick == AppPick.Launch && Notes.matchesQuery(input)) {
                    add(FilterRow.Shortcut("notes-more", Notes.MORE) { openNotesList() })
                }
                if (pick == AppPick.Launch && Stocks.matchesQuery(input)) {
                    add(FilterRow.Shortcut("stocks-more", Stocks.MORE) { openStocksList() })
                }
                if (pick == AppPick.Launch && Podcasts.matchesQuery(input)) {
                    add(FilterRow.Shortcut("podcasts-more", Podcasts.MORE) { openPodcastsList() })
                }
                shown.forEach { add(FilterRow.App(it)) }
                add(FilterRow.Shortcut("apps-more", AppList.MORE) { openAppsList(true) })
            }
        }
    }

    val resultCount = when {
        overlayMenus -> 0
        filtering -> filterRows.size
        people.isNotEmpty() -> people.size
        shown.isNotEmpty() -> shown.size
        else -> 0
    }
    var selectedResult by remember { mutableIntStateOf(-1) }
    val filterListState = rememberLazyListState()
    val resultListState = rememberLazyListState()

    LaunchedEffect(input, prompt, filtering, people.size, shown.size, overlayMenus) {
        selectedResult = -1
    }
    LaunchedEffect(selectedResult, filtering) {
        if (selectedResult >= 0) {
            if (filtering && selectedResult in filterRows.indices) {
                filterListState.animateScrollToItem(selectedResult)
            } else if (!filtering && selectedResult < resultCount) {
                resultListState.animateScrollToItem(selectedResult)
            }
        }
    }

    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
        val heightDp = maxHeight.value.toInt()
        val widthDp = maxWidth.value.toInt()
        val compactHeight = HomeLayout.isCompactHeight(heightDp)
        val narrowWidth = HomeLayout.isNarrowWidth(widthDp)
        val hideHeader = HomeLayout.hideHeader(heightDp, overlayMenus, filtering)
        val sectionGap = HomeLayout.sectionGapDp(heightDp).dp

        Column(Modifier.fillMaxSize()) {
            if (!hideHeader) {
                ClockHeader(
                    weather = forecast?.line(settings.weatherUnits),
                    weatherKind = forecast?.kind(),
                    isDay = forecast?.isDay ?: true,
                    ticker = ticker,
                    event = upcoming,
                    timer = clockState.timer,
                    timers = clockState.timers,
                    alarms = clockState.alarms,
                    analog = settings.clockFace == ClockFace.ANALOG &&
                        index == pagerState.currentPage &&
                        !HomeStrip.coversPager(page),
                    todosToday = HomeTodos.completedToday(HomeTodos.of(local)),
                    productiveShare = if (usageToday.granted) usageToday.productiveShare else null,
                    hourlyDots = usageToday.hourlyDots,
                    onOpenClock = {
                        val snap = clock.snapshot()
                        val tab = if (!Clock.anyTimerRunning(snap.timers.ifEmpty { listOf(snap.timer) }) && Clock.activeSnooze(snap.alarms, System.currentTimeMillis()) != null) {
                            ClockTab.Alarm
                        } else {
                            null
                        }
                        openClock(tab)
                    },
                    onOpenWeather = { openWeather() },
                    onOpenHub = { openHub() },
                    onOpenTicker = { openStocksList() },
                    onOpenTodos = {
                        taskMode()
                        setPage(Page.Todos)
                    },
                    onOpenUsage = { openUsage() },
                    playing = homeMedia.playing,
                    episodeLoaded = homeMedia.loaded,
                    onOpenPodcasts = { openPodcastsList() },
                    onTogglePlayback = {
                        when (val target = homeMedia.target) {
                            is NowPlayingTarget.Video -> toggleVideoPlayback()
                            is NowPlayingTarget.Article -> {
                                val article = readArticles.find { it.id == target.articleId } ?: return@ClockHeader
                                articleControls.toggle(article, grokPlayback.positionMs, readSpeed)
                            }
                            is NowPlayingTarget.Podcast -> togglePlayback()
                            null -> Unit
                        }
                    },
                    onOpenEvent = {
                        val item = upcoming ?: return@ClockHeader
                        try {
                            ctx.startActivity(calendar.viewIntent(item))
                        } catch (_: ActivityNotFoundException) {
                            Toast.makeText(ctx, "No calendar app", Toast.LENGTH_SHORT).show()
                        }
                    },
                    compactHeight = compactHeight,
                    narrowWidth = narrowWidth,
                )
            }
            if (!overlayMenus) {
                if (!filtering) {
                    Spacer(Modifier.height(sectionGap))
                    HomeLists(
                        previewTodos = previewTodos,
                        leavingIds = leavingComplete.keys,
                        habits = habitState.habits,
                        marks = habitState.marks,
                        onToggleTodo = { toggleTodoAnimated(it) },
                        onOpenTodos = {
                            taskMode()
                            setPage(Page.Todos)
                        },
                        onToggleHabit = { id, slot ->
                            habits.toggle(id, slot)
                            HabitScheduler.reconcile(ctx, habits)
                        },
                        onOpenHabits = {
                            taskMode()
                            setPage(Page.Habits)
                        },
                        openTodoCount = HomeTodos.of(local).count { !it.done },
                        homePane = homePane,
                        onHomePane = setHomePane,
                    )
                    Spacer(Modifier.height(sectionGap))
                }
                smsDraft?.let { draft ->
                    Text(
                        "Send to ${draft.contact.name} (${draft.contact.number})",
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(draft.body, color = Paper, style = MaterialTheme.typography.bodyMedium)
                    Text("Enter to send. Type anything else to cancel.", color = Dim, style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(12.dp))
                }
                if (help) {
                    HelpBlock()
                    Spacer(Modifier.height(12.dp))
                }
            }
            if (!overlayMenus) {
                if (filtering) {
                    LazyColumn(
                        state = filterListState,
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        itemsIndexed(
                            filterRows,
                            key = { _, row ->
                                when (row) {
                                    is FilterRow.Shortcut -> row.key
                                    is FilterRow.App -> row.app.packageName + row.app.activityName
                                }
                            },
                        ) { rowIndex, row ->
                            val isSelected = rowIndex == selectedResult
                            when (row) {
                                is FilterRow.Shortcut -> CaretLink(
                                    row.label,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable(onClick = row.onClick)
                                        .padding(vertical = 6.dp),
                                    color = if (isSelected) Accent else Dim,
                                    caretColor = if (isSelected) Accent else Dim,
                                )
                                is FilterRow.App -> HomeAppRow(
                                    app = row.app,
                                    icons = settings.appIcons == AppIcons.ICONS,
                                    bitmap = if (settings.appIcons == AppIcons.ICONS) apps.iconBitmap(row.app) else null,
                                    selected = isSelected,
                                    onClick = { pickApp(row.app) },
                                    onLongClick = {
                                        if (pins.isPinned(row.app.packageName)) {
                                            pins.unpin(row.app.packageName)
                                        } else {
                                            pins.pin(row.app.packageName)
                                        }
                                    },
                                )
                            }
                        }
                    }
                } else {
                    Column(modifier = Modifier.weight(1f)) {
                        val isPlain = LocalTokens.current.chrome == ThemeChrome.PLAIN
                        val showPins = people.isEmpty() && pinned.isNotEmpty() && shown.isEmpty()
                        if (showPins) {
                            if (settings.appIcons == AppIcons.ICONS) {
                                PinnedAppsRow(
                                    apps = pinned,
                                    iconBitmap = { apps.iconBitmap(it) },
                                    usage = { if (settings.pinUsage) usageToday.mark(it.packageName) else null },
                                    onLaunch = { apps.launch(it) },
                                    onMove = { from, to -> pins.moveVisible(pinned.map { it.packageName }, from, to) },
                                )
                            } else {
                                PinnedAppsTextList(
                                    apps = pinned,
                                    usage = { if (settings.pinUsage) usageToday.mark(it.packageName) else null },
                                    onLaunch = { apps.launch(it) },
                                    onMove = { from, to -> pins.moveVisible(pinned.map { it.packageName }, from, to) },
                                )
                            }
                            Spacer(Modifier.height(sectionGap))
                        }
                        LazyColumn(
                            state = resultListState,
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (people.isNotEmpty()) {
                                itemsIndexed(people, key = { _, it -> it.name + it.number }) { idx, person ->
                                    val isSelected = idx == selectedResult
                                    Column(
                                        Modifier
                                            .fillMaxWidth()
                                            .clickable { pickPerson(person) }
                                            .padding(vertical = 6.dp),
                                    ) {
                                        Text(
                                            if (isSelected) "▸ ${person.name}" else person.name,
                                            color = if (isSelected) Accent else Paper,
                                        )
                                        Text(person.number, color = Dim, style = MaterialTheme.typography.bodyMedium)
                                    }
                                }
                            } else {
                                itemsIndexed(shown, key = { _, it -> it.packageName + it.activityName }) { idx, app ->
                                    HomeAppRow(
                                        app = app,
                                        icons = settings.appIcons == AppIcons.ICONS,
                                        bitmap = if (settings.appIcons == AppIcons.ICONS) apps.iconBitmap(app) else null,
                                        selected = idx == selectedResult,
                                        onClick = { pickApp(app) },
                                        onLongClick = {
                                            if (pins.isPinned(app.packageName)) {
                                                pins.unpin(app.packageName)
                                            } else {
                                                pins.pin(app.packageName)
                                            }
                                        },
                                    )
                                }
                                if (shown.isEmpty() && pinned.isEmpty() && input.isBlank()) {
                                    if (!isPlain) {
                                        item {
                                            Text("Type to work. help for commands. Then put it down.", color = Dim)
                                        }
                                    }
                                }
                            }
                        }
                        if (isPlain && people.isEmpty() && shown.isEmpty() && (pinned.isEmpty() || settings.appIcons == AppIcons.ICONS)) {
                            MinimalQuickTiles(
                                onOpenNotes = { openNotesList() },
                                onOpenClock = { openClock(null) },
                                onOpenPodcasts = { openPodcastsList() },
                                onOpenHub = { openHub() },
                            )
                            Spacer(Modifier.height(4.dp))
                        }
                    }
                }
            }
            Spacer(Modifier.height(sectionGap))
            CommandBar(
                prompt = prompt,
                value = input,
                hardware = hardware,
                grabFocus = onStrip && index == pagerState.currentPage,
                onValue = { applyMode(PrefixCommands.type(mode(), it)) },
                onPick = { applyMode(PrefixCommands.pick(mode(), it)) },
                onClearMode = { applyMode(PrefixCommands.clearMode(mode())) },
                onSubmit = { runCommand() },
                onSlash = { pickSlash(it) },
                onHub = { openHub() },
                onLeft = { openPodcastsList() },
                onEscape = onEscape,
                hasResults = resultCount > 0,
                onResultUp = {
                    if (resultCount > 0) {
                        selectedResult = if (selectedResult < 0) resultCount - 1 else (selectedResult - 1).mod(resultCount)
                    }
                },
                onResultDown = {
                    if (resultCount > 0) {
                        selectedResult = if (selectedResult < 0) 0 else (selectedResult + 1).mod(resultCount)
                    }
                },
                onResultSubmit = {
                    val idx = selectedResult
                    if (idx < 0 || idx >= resultCount) {
                        false
                    } else if (filtering) {
                        when (val row = filterRows.getOrNull(idx)) {
                            is FilterRow.Shortcut -> {
                                row.onClick()
                                true
                            }
                            is FilterRow.App -> {
                                pickApp(row.app)
                                true
                            }
                            null -> false
                        }
                    } else if (people.isNotEmpty()) {
                        val person = people.getOrNull(idx)
                        if (person != null) {
                            pickPerson(person)
                            true
                        } else {
                            false
                        }
                    } else {
                        val app = shown.getOrNull(idx)
                        if (app != null) {
                            pickApp(app)
                            true
                        } else {
                            false
                        }
                    }
                },
                modifier = if (overlayMenus) Modifier.weight(1f) else Modifier,
                actionMenuOpen = actionMenuOpen,
                onActionMenuChange = { setActionMenuOpen(it) },
            )
        }
    }
}
