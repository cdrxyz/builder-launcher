package xyz.cdr.builderlauncher.ui

import android.content.ActivityNotFoundException
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.PagerState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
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
    val people: List<xyz.cdr.builderlauncher.contacts.PhoneContact>,
    val setPeople: (List<xyz.cdr.builderlauncher.contacts.PhoneContact>) -> Unit,
    val appQuery: Boolean,
    val setAppQuery: (Boolean) -> Unit,
    val leavingComplete: Map<String, Boolean>,
    val habitState: HabitSnapshot,
    val habits: xyz.cdr.builderlauncher.data.HabitStore,
    val ctx: android.content.Context,
    val smsDraft: xyz.cdr.builderlauncher.commands.ExecResult.SmsDraft?,
    val setSmsDraft: (xyz.cdr.builderlauncher.commands.ExecResult.SmsDraft?) -> Unit,
    val help: Boolean,
    val pinPkgs: List<String>,
    val appsEpoch: Int,
    val apps: xyz.cdr.builderlauncher.apps.InstalledApps,
    val choices: List<xyz.cdr.builderlauncher.apps.LaunchableApp>,
    val setChoices: (List<xyz.cdr.builderlauncher.apps.LaunchableApp>) -> Unit,
    val pick: xyz.cdr.builderlauncher.commands.AppPick,
    val executor: xyz.cdr.builderlauncher.commands.CommandExecutor,
    val pins: xyz.cdr.builderlauncher.data.PinnedApps,
    val contactAction: xyz.cdr.builderlauncher.commands.ContactAction?,
    val setContactAction: (xyz.cdr.builderlauncher.commands.ContactAction?) -> Unit,
    val contactBody: String,
    val hardware: Boolean,
    val onStrip: Boolean,
    val mode: () -> xyz.cdr.builderlauncher.commands.PrefixCommands.Mode,
    val applyMode: (xyz.cdr.builderlauncher.commands.PrefixCommands.Mode) -> Unit,
    val runCommand: () -> Unit,
    val pickSlash: (xyz.cdr.builderlauncher.commands.SlashCommand) -> Unit,
    val taskMode: () -> Unit,
    val openClock: (xyz.cdr.builderlauncher.clock.ClockTab?) -> Unit,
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
)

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
)
val overlayMenus = actionMenuOpen || prompt == SlashCommands.PROMPT
val filtering = people.isEmpty() && appQuery
if (!overlayMenus) {
if (!filtering) {
Spacer(Modifier.height(8.dp))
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
)
Spacer(Modifier.height(8.dp))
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
if (!overlayMenus) {
if (filtering) {
    Column(
        modifier = Modifier.weight(1f),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (pick == AppPick.Launch && Notes.matchesQuery(input)) {
            CaretLink(
                Notes.MORE,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { openNotesList() }
                    .padding(vertical = 6.dp),
                color = Dim,
                caretColor = Dim,
            )
        }
        if (pick == AppPick.Launch && Stocks.matchesQuery(input)) {
            CaretLink(
                Stocks.MORE,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { openStocksList() }
                    .padding(vertical = 6.dp),
                color = Dim,
                caretColor = Dim,
            )
        }
        if (pick == AppPick.Launch && Podcasts.matchesQuery(input)) {
            CaretLink(
                Podcasts.MORE,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { openPodcastsList() }
                    .padding(vertical = 6.dp),
                color = Dim,
                caretColor = Dim,
            )
        }
        shown.forEach { app ->
            HomeAppRow(
                app = app,
                icons = settings.appIcons == AppIcons.ICONS,
                bitmap = if (settings.appIcons == AppIcons.ICONS) apps.iconBitmap(app) else null,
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
        CaretLink(
            AppList.MORE,
            modifier = Modifier
                .fillMaxWidth()
                .clickable { openAppsList(true) }
                .padding(vertical = 6.dp),
            color = Dim,
            caretColor = Dim,
        )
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
        Spacer(Modifier.height(8.dp))
    }
    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (people.isNotEmpty()) {
            items(people, key = { it.name + it.number }) { person ->
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clickable {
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
                                setInput(if (body.isBlank()) {
                                    "${person.name} "
                                } else {
                                    "${person.name} $body"
                                })
                                setPeople(emptyList())
                            }
                        }
                        .padding(vertical = 6.dp),
                ) {
                    Text(person.name, color = Paper)
                    Text(person.number, color = Dim, style = MaterialTheme.typography.bodyMedium)
                }
            }
        } else {
            items(shown, key = { it.packageName + it.activityName }) { app ->
                HomeAppRow(
                    app = app,
                    icons = settings.appIcons == AppIcons.ICONS,
                    bitmap = if (settings.appIcons == AppIcons.ICONS) apps.iconBitmap(app) else null,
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
Spacer(Modifier.height(8.dp))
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
modifier = if (overlayMenus) Modifier.weight(1f) else Modifier,
actionMenuOpen = actionMenuOpen,
onActionMenuChange = { setActionMenuOpen(it) },
)

}
