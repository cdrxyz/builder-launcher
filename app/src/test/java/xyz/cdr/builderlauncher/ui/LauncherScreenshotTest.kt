package xyz.cdr.builderlauncher.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import java.util.Locale
import java.util.TimeZone
import org.junit.Rule
import org.junit.Test
import xyz.cdr.builderlauncher.backup.PendingInvite
import xyz.cdr.builderlauncher.backup.SharedMember
import xyz.cdr.builderlauncher.backup.SharedResource
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.KeyboardMode
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.LocalLists
import xyz.cdr.builderlauncher.data.TaskList
import java.nio.file.Files
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.HomePodcastMark
import xyz.cdr.builderlauncher.podcasts.PodcastEpisode
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.ReadProgress
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.stocks.StockCagr
import xyz.cdr.builderlauncher.stocks.StockPoint
import xyz.cdr.builderlauncher.stocks.StockQuote
import xyz.cdr.builderlauncher.stocks.Stocks
import xyz.cdr.builderlauncher.ui.theme.BuilderTheme
import xyz.cdr.builderlauncher.ui.theme.Ink
import xyz.cdr.builderlauncher.ui.theme.accentColor
import xyz.cdr.builderlauncher.usage.PinUsageMark
import xyz.cdr.builderlauncher.data.UiTheme
import xyz.cdr.builderlauncher.data.UiTone

class LauncherScreenshotTest {
    @get:Rule
    val paparazzi = Paparazzi(
        deviceConfig = DeviceConfig.PIXEL_5,
        theme = "android:Theme.Material.NoActionBar",
        showSystemUi = false,
    )

    @Test
    fun home() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "summarize this PR",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                    event = "dentist · 09:00",
                )
            }
        }
    }

    @Test
    fun homePlaying() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "summarize this PR",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                    event = "dentist · 09:00",
                    podcastMark = HomePodcastMark.PAUSE,
                )
            }
        }
    }

    @Test
    fun homeTimer() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "4:12",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "summarize this PR",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                    analog = false,
                )
            }
        }
    }

    @Test
    fun homeSnooze() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "7:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    prompt = ">",
                    todos = listOf("buy milk"),
                    analog = false,
                )
            }
        }
    }

    @Test
    fun homeTicker() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "summarize this PR",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                    ticker = "AAPL",
                    tickerChange = "-2.51%",
                    tickerUp = false,
                )
            }
        }
    }

    @Test
    fun homeCalculator() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "15*37",
                    prompt = ">",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                )
            }
        }
    }

    @Test
    fun homeCalculatorAsk() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "15*37",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                )
            }
        }
    }

    @Test
    fun homeAskSingleLine() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "weather tomorrow",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                )
            }
        }
    }

    @Test
    fun homeAskWrap() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "write a longer follow-up that wraps instead of scrolling sideways on this screen",
                    prompt = "?",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                )
            }
        }
    }

    @Test
    fun homeTodoWrap() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "pack a charger, review the PR after lunch, and pick up oat milk on the way home",
                    prompt = "-",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                )
            }
        }
    }

    @Test
    fun homeTodoSingleLine() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "buy milk",
                    prompt = "-",
                    todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
                )
            }
        }
    }

    @Test
    fun todosMultiListMove() {
        val dir = Files.createTempDirectory("shot-todos-lists").toFile()
        val lists = LocalLists(dir.resolve("lists.json"))
        val local = listOf(
            LocalItem(id = "t1", kind = "todo", text = "ship builder-launcher PR", createdAt = 3000L),
            LocalItem(id = "t2", kind = "todo", text = "pick up coffee beans", createdAt = 2000L),
            LocalItem(id = "t3", kind = "todo", text = "call dentist", createdAt = 1000L),
            LocalItem(id = "t4", kind = "todo", text = "mail keys", createdAt = 500L, completedAt = 2500L),
        )
        val groceries = TaskList(id = "l-groceries", name = "Groceries", createdAt = 100L, updatedAt = 100L)
        val backlog = TaskList(id = "l-backlog", name = "Backlog", createdAt = 200L, updatedAt = 200L)
        val groceriesShare = SharedResource(
            id = "l-groceries",
            kind = "list",
            title = "Groceries",
            ownerEmail = "you@cdr.xyz",
            isOwner = true,
            members = listOf(SharedMember(email = "bob@cdr.xyz", status = "accepted")),
        )
        paparazzi.snapshot {
            BuilderTheme {
                Column(
                    Modifier
                        .fillMaxSize()
                        .background(Ink)
                        .padding(20.dp),
                ) {
                    TodosPageScreen(
                        local = local,
                        lists = lists,
                        taskLists = listOf(groceries, backlog),
                        ownedShareMetaById = mapOf(groceries.id to groceriesShare),
                        invites = listOf(
                            PendingInvite(
                                shareId = "inv-1",
                                resourceId = "l-trip",
                                kind = "list",
                                title = "Weekend Trip",
                                ownerEmail = "alex@cdr.xyz",
                            ),
                        ),
                        activeListId = "",
                        signedIn = true,
                        pendingComplete = emptyMap(),
                        leavingComplete = emptyMap(),
                        enteringComplete = emptyMap(),
                        editingTodoId = null,
                        initialMovingTodoId = "t2",
                        prompt = '-',
                        input = "",
                        hardware = false,
                        onBack = {},
                        onCopyTodos = {},
                        onToggleTodo = {},
                        onEditTodo = {},
                        onValue = {},
                        onPick = {},
                        onClearMode = {},
                        onSubmit = {},
                        onSlash = {},
                        onHub = {},
                    )
                }
            }
        }
    }

    @Test
    fun taskListSettings() {
        val tab = TaskListTab(
            id = "l-groceries",
            name = "Groceries",
            isOwner = true,
            shared = true,
            ownerEmail = "you@cdr.xyz",
            members = listOf(
                SharedMember(email = "bob@cdr.xyz", status = "accepted"),
                SharedMember(email = "carol@cdr.xyz", status = "pending"),
            ),
        )
        paparazzi.snapshot {
            BuilderTheme {
                Column(
                    Modifier
                        .fillMaxSize()
                        .background(Ink)
                        .padding(20.dp),
                ) {
                    TaskListSettingsScreen(
                        tab = tab,
                        signedIn = true,
                        shareStatus = "Invited carol@cdr.xyz.",
                        shareBusy = false,
                        onBack = {},
                        onRename = { _, _ -> },
                        onDelete = {},
                        onInvite = { _, _ -> },
                        onRevoke = { _, _ -> },
                        onLeave = {},
                    )
                }
            }
        }
    }

    @Test
    fun notesShared() {
        val prevTz = TimeZone.getDefault()
        val prevLocale = Locale.getDefault()
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        Locale.setDefault(Locale.US)
        try {
            val stamp = 1_757_259_720_000L
            val local = listOf(
                LocalItem(id = "n1", kind = "note", text = "# Ship notes\nChecklist for release", createdAt = stamp, updatedAt = stamp),
                LocalItem(id = "n2", kind = "note", text = "# Reading list\nBooks for autumn", createdAt = stamp - 86_400_000L, updatedAt = stamp - 86_400_000L),
            )
            val sharedExternal = listOf(
                LocalItem(id = "n3", kind = "note", text = "# Cabin packing\nBoots, lantern, coffee", createdAt = stamp - 3_600_000L, updatedAt = stamp - 3_600_000L),
            )
            val meta = mapOf(
                "n1" to SharedResource(
                    id = "n1",
                    kind = "note",
                    title = "Ship notes",
                    ownerEmail = "you@cdr.xyz",
                    isOwner = true,
                    members = listOf(SharedMember(email = "bob@cdr.xyz", status = "accepted")),
                ),
                "n3" to SharedResource(
                    id = "n3",
                    kind = "note",
                    title = "Cabin packing",
                    ownerEmail = "bob@cdr.xyz",
                    isOwner = false,
                    members = listOf(SharedMember(email = "you@cdr.xyz", status = "accepted")),
                ),
            )
            paparazzi.snapshot {
                BuilderTheme {
                    Column(
                        Modifier
                            .fillMaxSize()
                            .background(Ink)
                            .padding(20.dp),
                    ) {
                        NotesListScreen(
                            local = local,
                            sharedNotes = sharedExternal,
                            shareMetaById = meta,
                            invites = listOf(
                                PendingInvite(
                                    shareId = "inv-n1",
                                    resourceId = "n-trip",
                                    kind = "note",
                                    title = "Roadtrip Itinerary",
                                    ownerEmail = "alex@cdr.xyz",
                                ),
                            ),
                            signedIn = true,
                            onBack = {},
                            onOpenNote = {},
                            onDeleteNote = {},
                        )
                    }
                }
            }
        } finally {
            TimeZone.setDefault(prevTz)
            Locale.setDefault(prevLocale)
        }
    }

    @Test
    fun noteSettings() {
        val note = LocalItem(id = "n1", kind = "note", text = "# Ship notes\nChecklist for release", createdAt = 1_757_259_720_000L)
        val meta = SharedResource(
            id = "n1",
            kind = "note",
            title = "Ship notes",
            ownerEmail = "you@cdr.xyz",
            isOwner = true,
            members = listOf(
                SharedMember(email = "bob@cdr.xyz", status = "accepted"),
                SharedMember(email = "carol@cdr.xyz", status = "pending"),
            ),
        )
        paparazzi.snapshot {
            BuilderTheme {
                Column(
                    Modifier
                        .fillMaxSize()
                        .background(Ink)
                        .padding(20.dp),
                ) {
                    NoteSettingsScreen(
                        note = note,
                        shareMeta = meta,
                        signedIn = true,
                        shareStatus = "",
                        shareBusy = false,
                        onBack = {},
                        onInvite = { _, _ -> },
                        onRevoke = { _, _ -> },
                        onLeave = {},
                        onDelete = {},
                    )
                }
            }
        }
    }

    @Test
    fun todos() {
        paparazzi.snapshot {
            BuilderTheme {
                TodosChrome(
                    todos = listOf(
                        "buy milk",
                        "ship builder-launcher CI",
                        "call dentist",
                        "pack charger",
                        "review PR after lunch",
                    ),
                    doneTodos = listOf("mail keys"),
                    input = "",
                )
            }
        }
    }

    @Test
    fun todosEdit() {
        paparazzi.snapshot {
            BuilderTheme {
                TodosChrome(
                    todos = listOf(
                        "buy milk",
                        "ship builder-launcher CI",
                        "call dentist",
                    ),
                    input = "buy oat milk, pack a charger, and review the PR after lunch",
                    confirm = true,
                )
            }
        }
    }

    @Test
    fun homeCommandMenu() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    pins = listOf("Termux", "Signal"),
                    commandsOpen = true,
                )
            }
        }
    }

    @Test
    fun homeSlashCommands() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    prompt = "/",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    pins = listOf("Termux", "Signal"),
                    slashOpen = true,
                )
            }
        }
    }

    @Test
    fun notes() {
        paparazzi.snapshot {
            BuilderTheme {
                NotesChrome(
                    rows = listOf(
                        NoteListRow("Ship notes", "7 Sep 15:42"),
                        NoteListRow("PR review", "6 Sep 09:18"),
                    ),
                )
            }
        }
    }

    @Test
    fun noteEditor() {
        paparazzi.snapshot {
            BuilderTheme {
                NoteEditorChrome(
                    body = "# Ship notes\n\nWrite the markdown here.\n\n- first\n- second",
                )
            }
        }
    }

    @Test
    fun noteEditorH1() {
        paparazzi.snapshot {
            BuilderTheme {
                NoteEditorChrome(body = "# ")
            }
        }
    }

    @Test
    fun homePinned() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    pins = listOf("Phone", "Messages", "Maps", "Camera"),
                )
            }
        }
    }

    @Test
    fun homePinnedIcons() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    pins = listOf("Phone", "Messages", "Maps", "Camera"),
                    appIcons = true,
                )
            }
        }
    }

    @Test
    fun homePinnedUsage() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    pins = listOf("Phone", "Messages", "Maps", "Camera"),
                    pinUsage = listOf(
                        PinUsageMark("12m", "7%", false),
                        PinUsageMark("45m", "25%", false),
                        PinUsageMark("30m", "17%", true),
                        PinUsageMark("8m", "4%", true),
                    ),
                )
            }
        }
    }

    @Test
    fun homePinnedIconsUsage() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    pins = listOf("Phone", "Messages", "Maps", "Camera"),
                    appIcons = true,
                    pinUsage = listOf(
                        PinUsageMark("12m", "7%", false),
                        PinUsageMark("45m", "25%", false),
                        PinUsageMark("30m", "17%", true),
                        PinUsageMark("8m", "4%", true),
                    ),
                )
            }
        }
    }

    @Test
    fun homeNotesShortcut() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "notes",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    apps = listOf("… all notes >", "Notes", "… all apps >"),
                )
            }
        }
    }

    @Test
    fun homeAppsFilter() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "c",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    apps = listOf("Calendar", "Camera", "Clock", "Contacts", "… all apps >"),
                )
            }
        }
    }

    @Test
    fun allApps() {
        paparazzi.snapshot {
            BuilderTheme {
                AllAppsChrome(
                    rows = listOf(
                        AppListRow("Calendar"),
                        AppListRow("Camera"),
                        AppListRow("Clock"),
                        AppListRow("Contacts"),
                        AppListRow("Maps"),
                        AppListRow("Messages"),
                        AppListRow("Phone"),
                        AppListRow("Settings"),
                    ),
                )
            }
        }
    }

    @Test
    fun allAppsFilter() {
        paparazzi.snapshot {
            BuilderTheme {
                AllAppsChrome(
                    rows = listOf(
                        AppListRow("Calendar"),
                        AppListRow("Camera"),
                        AppListRow("Clock"),
                        AppListRow("Contacts"),
                    ),
                    input = "c",
                )
            }
        }
    }

    @Test
    fun homeStocksShortcut() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "stocks",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    apps = listOf("… all stocks >"),
                )
            }
        }
    }

    @Test
    fun homePodcastsShortcut() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "podcasts",
                    todos = listOf("buy milk", "ship builder-launcher CI"),
                    apps = listOf("… all podcasts >"),
                )
            }
        }
    }

    @Test
    fun readList() {
        val body = (1..800).joinToString(" ") { "word" }
        paparazzi.snapshot {
            BuilderTheme {
                Column(
                    Modifier
                        .fillMaxSize()
                        .background(Ink)
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                ) {
                ReadListChrome(
                    articles = listOf(
                        ReadArticle(
                            id = "1",
                            url = "https://www.theatlantic.com/story",
                            title = "The Real Title",
                            publication = "The Atlantic",
                            text = body,
                            addedAt = 2,
                        ),
                        ReadArticle(
                            id = "2",
                            url = "https://www.nytimes.com/story",
                            title = "A dispatch from the city desk",
                            publication = "nytimes.com",
                            text = body,
                            addedAt = 1,
                        ),
                    ),
                    progress = mapOf("1" to ReadProgress("1", 90_000L, 1)),
                    downloadLabel = { if (it.id == "1") "generating… 37%" else "" },
                    downloadVisible = { it.id == "2" },
                )
                }
            }
        }
    }

    @Test
    fun readPlayer() {
        val text = "First sentence of the article. Second sentence follows with the rest of the piece."
        paparazzi.snapshot {
            BuilderTheme {
                Column(
                    Modifier
                        .fillMaxSize()
                        .background(Ink)
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                ) {
                ReadPlayerChrome(
                    publication = "The Atlantic",
                    title = "The Real Title",
                    position = Reads.positionLabel(90_000L, 5 * 60 * 1000L),
                    playing = true,
                    progress = 0.3f,
                    text = text,
                    highlightStart = 0,
                    highlightEnd = text.indexOf('.'),
                    downloadLabel = "generating… 37%",
                    speed = { ReadSpeedLabel(1.4f) },
                    voice = {
                        ArticleVoiceMenu(
                            voice = "leo",
                            expanded = false,
                            onExpanded = {},
                            onPick = {},
                        )
                    },
                )
                }
            }
        }
    }

    @Test
    fun podcasts() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastsChrome(
                    nowPlayingTitle = "Playing analog with a title long enough to wrap past three lines on the home list so the rest is cut",
                    nowPlayingShow = "The Talk Show",
                    nowPlaying = true,
                    continueRows = listOf(
                        PodcastListRow(
                            "Playing analog with a title long enough to wrap past three lines on the home list so the rest is cut",
                            "The Talk Show",
                            "12:00 of 45:00",
                            highlight = true,
                            maxTitleLines = Podcasts.TITLE_LINES,
                            deletable = true,
                            downloadable = true,
                            downloaded = true,
                        ),
                    ),
                    newRows = listOf(
                        PodcastListRow(
                            "Newest",
                            "Accidental Tech Podcast with a show name long enough that it must stay on one line",
                            "1:02:03",
                            maxTitleLines = Podcasts.TITLE_LINES,
                            maxSubtitleLines = Podcasts.SHOW_LINES,
                            deletable = true,
                            downloadable = true,
                            downloadPercent = "37%",
                        ),
                        PodcastListRow("New two", "The Talk Show", "45:00", maxTitleLines = Podcasts.TITLE_LINES, maxSubtitleLines = Podcasts.SHOW_LINES, deletable = true, downloadable = true, downloadPercent = "0%"),
                    ),
                    shows = listOf(
                        PodcastListRow("Accidental Tech Podcast", "Marco Arment", deletable = true),
                        PodcastListRow("The Talk Show", "John Gruber", deletable = true),
                    ),
                )
            }
        }
    }

    @Test
    fun podcastsSearch() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastsChrome(
                    nowPlayingTitle = "Playing analog",
                    nowPlayingShow = "The Talk Show",
                    nowPlaying = true,
                    hits = listOf(
                        PodcastListRow("Accidental Tech Podcast", "Marco Arment", art = true),
                        PodcastListRow("The Talk Show", "John Gruber", art = true),
                    ),
                    input = "tech",
                )
            }
        }
    }

    @Test
    fun podcastsSettings() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastsSettingsChrome(cache = "5 GB", used = "1.2 GB", count = 2, speed = "1.4×", speedProgress = 0.2f, skipSilence = true)
            }
        }
    }

    @Test
    fun podcastShow() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastShowChrome(
                    show = "Accidental Tech Podcast",
                    author = "Marco Arment",
                    order = "oldest first",
                    episodes = listOf(
                        PodcastListRow(
                            "Episode 1: Hello with the full title shown on the show screen even when it is long",
                            "12:00 of 1:02:03",
                            meta = "15 Dec 2023",
                            metaBelow = true,
                            deletable = true,
                            downloadable = true,
                            downloadPercent = "0%",
                        ),
                        PodcastListRow(
                            "Episode 2",
                            "45:00",
                            meta = "1 Jan 2024",
                            metaBelow = true,
                            deletable = true,
                            downloadable = true,
                            dimmed = true,
                        ),
                    ),
                )
            }
        }
    }

    @Test
    fun podcastEpisode() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastEpisodeChrome(
                    show = "Accidental Tech Podcast",
                    title = "Episode 1: Hello",
                    position = "12:00 of 1:02:03",
                    playing = true,
                    downloaded = true,
                    progress = 0.19f,
                    speed = "1.4×",
                    notes = "0:00 Intro\n12:34 Deep cut\n1:02:03 Credits",
                )
            }
        }
    }

    @Test
    fun stocks() {
        paparazzi.snapshot {
            BuilderTheme {
                StocksChrome(
                    rows = listOf(
                        StockListRow("AAPL", "Apple Inc.", "$319.97", "-2.51%", up = false),
                        StockListRow("MSFT", "Microsoft Corporation", "$428.10", "+1.24%", up = true),
                    ),
                    input = "",
                )
            }
        }
    }

    @Test
    fun stocksSettings() {
        paparazzi.snapshot {
            BuilderTheme {
                StocksSettingsChrome(insert = xyz.cdr.builderlauncher.data.StockInsert.TOP, count = 2)
            }
        }
    }

    @Test
    fun stockDetail() {
        val points = listOf(
            328.0, 326.4, 324.1, 325.8, 323.0, 321.2, 322.5, 320.1, 319.97,
        ).mapIndexed { i, close -> StockPoint(time = i.toLong(), close = close) }
        paparazzi.snapshot {
            BuilderTheme {
                StockDetailChrome(
                    symbol = "AAPL",
                    name = "Apple Inc.",
                    price = "$319.97",
                    changeLine = "-8.24 (-2.51%)",
                    up = false,
                    extendedLine = "Pre-Market $318.55 -1.42 (-0.44%)",
                    extendedUp = false,
                    points = points,
                    range = xyz.cdr.builderlauncher.stocks.StockRange.D1,
                    stats = Stocks.quoteStats(
                        StockQuote(
                            symbol = "AAPL",
                            name = "Apple Inc.",
                            price = 319.97,
                            previousClose = 328.21,
                            change = -8.24,
                            changePercent = -2.51,
                            open = 328.00,
                            high = 328.93,
                            low = 317.86,
                            volume = 39_600_000,
                            week52High = 344.57,
                            week52Low = 225.95,
                            pe = 36.61,
                            marketCap = 4.67e12,
                            dividendYield = 0.0034,
                            eps = 8.74,
                            beta = 1.09,
                            avgVolume = 53_800_000,
                        ),
                    ),
                    cagr = Stocks.cagrStats(StockCagr(y1 = 12.40, y3 = 18.20, y5 = 16.10, y10 = 27.50)),
                )
            }
        }
    }

    @Test
    fun stockDetailScrub() {
        val points = listOf(
            328.0, 326.4, 324.1, 325.8, 323.0, 321.2, 322.5, 320.1, 319.97,
        ).mapIndexed { i, close -> StockPoint(time = 1_700_000_000L + i * 300L, close = close) }
        paparazzi.snapshot {
            BuilderTheme {
                StockDetailChrome(
                    symbol = "AAPL",
                    name = "Apple Inc.",
                    price = "$325.80",
                    changeLine = "-2.41 (-0.73%)",
                    up = false,
                    dateLine = "10:28 PM",
                    selectedIndex = 3,
                    points = points,
                    range = xyz.cdr.builderlauncher.stocks.StockRange.D1,
                )
            }
        }
    }

    @Test
    fun chat() {
        paparazzi.snapshot {
            BuilderTheme {
                ChatChrome(
                    messages = listOf(
                        ChatBubble(user = true, body = "compare kotlin and rust"),
                        ChatBubble(
                            user = false,
                            body = """
                                # Quick take

                                | Lang | GC |
                                | --- | --- |
                                | Kotlin | yes |
                                | Rust | no |

                                Use **Kotlin** on Android.
                            """.trimIndent(),
                        ),
                    ),
                    input = "write a longer follow-up that wraps instead of scrolling sideways on this screen",
                )
            }
        }
    }

    @Test
    fun chatSearching() {
        paparazzi.snapshot {
            BuilderTheme {
                ChatChrome(
                    messages = listOf(
                        ChatBubble(user = true, body = "weather in Kitchener"),
                    ),
                    input = "",
                    busy = true,
                    activity = listOf(
                        "Searching",
                        "weather in Kitchener",
                        "· weather.gc.ca",
                        "· en.wikipedia.org",
                    ),
                )
            }
        }
    }

    @Test
    fun chatProviderMenu() {
        paparazzi.snapshot {
            BuilderTheme {
                ChatChrome(
                    messages = listOf(
                        ChatBubble(user = true, body = "compare kotlin and rust"),
                        ChatBubble(user = false, body = "Use **Kotlin** on Android."),
                    ),
                    input = "write a longer follow-up",
                    providerMenu = true,
                )
            }
        }
    }

    @Test
    fun chatHistory() {
        paparazzi.snapshot {
            BuilderTheme {
                ChatHistoryChrome(
                    rows = listOf(
                        ChatListRow("compare kotlin and rust", "7 Sep 15:42"),
                        ChatListRow("weather tomorrow", "6 Sep 09:18"),
                    ),
                )
            }
        }
    }

    @Test
    fun hub() {
        paparazzi.snapshot {
            BuilderTheme {
                HubChrome(
                    rows = listOf(
                        HubRow("Messages", "Jason", "on my way"),
                        HubRow(
                            "Signal",
                            "Lauren",
                            "running late — also can you grab milk, eggs, and the parcel " +
                                "from the porch after you pick up the kids? the meeting ran over " +
                                "and traffic downtown is a mess so I will be later than I said",
                        ),
                    ),
                )
            }
        }
    }

    @Test
    fun hubReply() {
        paparazzi.snapshot {
            BuilderTheme {
                HubChrome(
                    rows = listOf(
                        HubRow("Messages", "Jason", "on my way", reply = "sounds good"),
                        HubRow("Signal", "Lauren", "running late"),
                    ),
                )
            }
        }
    }

    @Test
    fun settings() {
        paparazzi.snapshot {
            BuilderTheme {
                SettingsChrome(
                    settings = BuilderSettings(
                        provider = LlmProvider.HERMES,
                        hermesBaseUrl = "http://192.168.1.10:8642",
                        keyboardMode = KeyboardMode.AUTO,
                    ),
                    hardware = true,
                    hermes = "http://192.168.1.10:8642",
                    apiKey = "",
                    model = "",
                    weatherPlace = "Kitchener, Ontario, Canada",
                    weatherSuggestions = listOf(
                        "Kitchener, Ontario, Canada",
                        "Kitchener, British Columbia, Canada",
                    ),
                )
            }
        }
    }

    @Test
    fun settingsBackup() {
        paparazzi.snapshot {
            BuilderTheme {
                BackupChrome()
            }
        }
    }

    @Test
    fun settingsCalendar() {
        paparazzi.snapshot {
            BuilderTheme {
                CalendarChrome()
            }
        }
    }

    @Test
    fun settingsCalendarDenied() {
        paparazzi.snapshot {
            BuilderTheme {
                CalendarChrome(
                    accessGranted = false,
                    homeLine = "Home next event stays hidden until access is granted.",
                    rows = emptyList(),
                )
            }
        }
    }

    @Test
    fun settingsHubApps() {
        paparazzi.snapshot {
            BuilderTheme {
                HubAppsChrome()
            }
        }
    }

    @Test
    fun aiProviders() {
        paparazzi.snapshot {
            BuilderTheme {
                AiProvidersChrome()
            }
        }
    }

    @Test
    fun clock() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockChrome(tab = "Timer", timer = "5:00")
            }
        }
    }

    @Test
    fun clockNamedTimers() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockChrome(
                    tab = "Timer",
                    timers = listOf("8:00" to "Pasta", "3:00" to "eggs"),
                )
            }
        }
    }

    @Test
    fun clockTimerAlert() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockAlertChrome()
            }
        }
    }

    @Test
    fun clockAlarmAlert() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockAlertChrome(kind = "alarm", label = "Alarm")
            }
        }
    }

    @Test
    fun clockAlarmAlertKeyboard() {
        paparazzi.snapshot {
            BuilderTheme {
                val bottom = with(LocalDensity.current) { 320.dp.roundToPx() }
                ClockAlertChrome(
                    kind = "alarm",
                    label = "Take out garbage",
                    contentInsets = WindowInsets(0, 0, 0, bottom),
                )
            }
        }
    }

    @Test
    fun clockAlarm() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockChrome(
                    tab = "Alarm",
                    alarms = listOf(
                        xyz.cdr.builderlauncher.clock.ClockAlarm(
                            id = "1",
                            hour = 22,
                            minute = 30,
                            enabled = true,
                            label = "Take out garbage",
                            days = setOf(3),
                        ),
                        xyz.cdr.builderlauncher.clock.ClockAlarm(id = "2", hour = 7, minute = 15, enabled = false),
                    ),
                )
            }
        }
    }

    @Test
    fun clockAlarmSnoozed() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockChrome(
                    tab = "Alarm",
                    alarms = listOf(
                        xyz.cdr.builderlauncher.clock.ClockAlarm(
                            id = "1",
                            hour = 6,
                            minute = 30,
                            enabled = true,
                            label = "Wake",
                            snoozeUntil = System.currentTimeMillis() + xyz.cdr.builderlauncher.clock.Clock.SNOOZE_MS,
                        ),
                    ),
                )
            }
        }
    }

    @Test
    fun clockAlarmScroll() {
        paparazzi.snapshot {
            BuilderTheme {
                ClockChrome(
                    tab = "Alarm",
                    alarms = (0 until 12).map { index ->
                        xyz.cdr.builderlauncher.clock.ClockAlarm(
                            id = index.toString(),
                            hour = index % 12,
                            minute = index * 5 % 60,
                            enabled = index % 2 == 0,
                            label = "Alarm $index",
                        )
                    },
                )
            }
        }
    }

    @Test
    fun weather() {
        paparazzi.snapshot {
            BuilderTheme {
                WeatherChrome()
            }
        }
    }

    @Test
    fun usage() {
        paparazzi.snapshot {
            BuilderTheme {
                UsageChrome()
            }
        }
    }

    @Test
    fun usageScrub() {
        paparazzi.snapshot {
            BuilderTheme {
                UsageChrome(selectedIndex = 3)
            }
        }
    }

    @Test
    fun homeThemePlain() { snap(UiTheme.PLAIN) { sampleHome() } }

    @Test
    fun homeThemeMaterial() { snap(UiTheme.MATERIAL) { sampleHome() } }

    @Test
    fun homeThemeIos() { snap(UiTheme.IOS) { sampleHome() } }

    @Test
    fun homeThemeCyberpunkLight() { snap(UiTheme.CYBERPUNK, UiTone.LIGHT) { sampleHome() } }

    @Test
    fun homeThemePlainLight() { snap(UiTheme.PLAIN, UiTone.LIGHT) { sampleHome() } }

    @Test
    fun homeThemeMaterialDark() { snap(UiTheme.MATERIAL, UiTone.DARK) { sampleHome() } }

    @Test
    fun homeThemeIosDark() { snap(UiTheme.IOS, UiTone.DARK) { sampleHome() } }

    @Test
    fun settingsThemePlain() {
        paparazzi.snapshot {
            BuilderTheme(theme = UiTheme.PLAIN, tone = UiTone.DARK, accent = accentColor(UiTheme.PLAIN.defaultAccentHex)) {
                SettingsChrome(
                    settings = BuilderSettings(
                        provider = LlmProvider.HERMES,
                        hermesBaseUrl = "http://192.168.1.10:8642",
                        keyboardMode = KeyboardMode.AUTO,
                        uiTheme = UiTheme.PLAIN,
                        uiTone = UiTone.DARK,
                        accentHex = UiTheme.PLAIN.defaultAccentHex,
                    ),
                    hardware = true,
                    hermes = "http://192.168.1.10:8642",
                    apiKey = "",
                    model = "",
                    weatherPlace = "Kitchener, Ontario, Canada",
                )
            }
        }
    }

    @Test
    fun settingsThemeMaterial() {
        paparazzi.snapshot {
            BuilderTheme(theme = UiTheme.MATERIAL, tone = UiTone.LIGHT, accent = accentColor(UiTheme.MATERIAL.defaultAccentHex)) {
                SettingsChrome(
                    settings = BuilderSettings(
                        provider = LlmProvider.HERMES,
                        hermesBaseUrl = "http://192.168.1.10:8642",
                        keyboardMode = KeyboardMode.AUTO,
                        uiTheme = UiTheme.MATERIAL,
                        uiTone = UiTone.LIGHT,
                        accentHex = UiTheme.MATERIAL.defaultAccentHex,
                    ),
                    hardware = true,
                    hermes = "http://192.168.1.10:8642",
                    apiKey = "",
                    model = "",
                    weatherPlace = "Kitchener, Ontario, Canada",
                )
            }
        }
    }

    @Test
    fun settingsThemeIos() {
        paparazzi.snapshot {
            BuilderTheme(theme = UiTheme.IOS, tone = UiTone.LIGHT, accent = accentColor(UiTheme.IOS.defaultAccentHex)) {
                SettingsChrome(
                    settings = BuilderSettings(
                        provider = LlmProvider.HERMES,
                        hermesBaseUrl = "http://192.168.1.10:8642",
                        keyboardMode = KeyboardMode.AUTO,
                        uiTheme = UiTheme.IOS,
                        uiTone = UiTone.LIGHT,
                        accentHex = UiTheme.IOS.defaultAccentHex,
                    ),
                    hardware = true,
                    hermes = "http://192.168.1.10:8642",
                    apiKey = "",
                    model = "",
                    weatherPlace = "Kitchener, Ontario, Canada",
                )
            }
        }
    }

    @Test
    fun stocksThemePlain() { snap(UiTheme.PLAIN) { sampleStocks() } }

    @Test
    fun stocksThemeMaterial() { snap(UiTheme.MATERIAL) { sampleStocks() } }

    @Test
    fun stocksThemeIos() { snap(UiTheme.IOS) { sampleStocks() } }

    @Test
    fun usageThemePlain() { snap(UiTheme.PLAIN) { UsageChrome() } }

    @Test
    fun usageThemeMaterial() { snap(UiTheme.MATERIAL) { UsageChrome() } }

    @Test
    fun usageThemeIos() { snap(UiTheme.IOS) { UsageChrome() } }

    @Test
    fun podcastsThemePlain() { snap(UiTheme.PLAIN) { samplePodcasts() } }

    @Test
    fun podcastsThemeMaterial() { snap(UiTheme.MATERIAL) { samplePodcasts() } }

    @Test
    fun podcastsThemeIos() { snap(UiTheme.IOS) { samplePodcasts() } }

    @Test
    fun podcastRecent() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastListPage(
                    title = "recent",
                    onBack = {},
                    episodes = listOf(
                        PodcastEpisode("a", "https://atp.fm/rss", "Kept episode", enclosureUrl = "https://cdn.example/a.mp3"),
                        PodcastEpisode("b", "https://atp.fm/rss", "Saved episode", enclosureUrl = "https://cdn.example/b.mp3"),
                    ),
                    shows = listOf(PodcastShow("https://atp.fm/rss", "Accidental Tech Podcast")),
                    progress = emptyMap(),
                    onOpen = {},
                    onDownload = {},
                    downloaded = { it.id == "a" },
                )
            }
        }
    }

    @Test
    fun podcastNext() {
        paparazzi.snapshot {
            BuilderTheme {
                PodcastListPage(
                    title = "next",
                    onBack = {},
                    episodes = listOf(
                        PodcastEpisode("n", "https://atp.fm/rss", "Newest", pubDate = 9, durationMs = 3_600_000),
                        PodcastEpisode("o", "https://atp.fm/rss", "Older", pubDate = 1, durationMs = 1_800_000),
                    ),
                    shows = listOf(PodcastShow("https://atp.fm/rss", "Accidental Tech Podcast")),
                    progress = emptyMap(),
                    onOpen = {},
                    onSave = {},
                )
            }
        }
    }

    private fun snap(theme: UiTheme, tone: UiTone = theme.defaultTone, content: @Composable () -> Unit) {
        paparazzi.snapshot {
            BuilderTheme(
                theme = theme,
                tone = tone,
                accent = accentColor(theme.defaultAccentHex(tone)),
                content = content,
            )
        }
    }

    @Composable
    private fun sampleHome() {
        HomeChrome(
            time = "15:42",
            date = "Mon 7 Sep",
            weather = "18° cloudy",
            input = "summarize this PR",
            prompt = "?",
            todos = listOf("buy milk", "ship builder-launcher CI", "call dentist"),
            event = "dentist · 09:00",
        )
    }

    @Composable
    private fun sampleStocks() {
        StocksChrome(
            rows = listOf(
                StockListRow("AAPL", "Apple Inc.", "$319.97", "-2.51%", up = false),
                StockListRow("MSFT", "Microsoft Corporation", "$428.10", "+1.24%", up = true),
            ),
            input = "",
        )
    }

    @Composable
    private fun samplePodcasts() {
        PodcastsChrome(
            nowPlayingTitle = "Playing analog with a title long enough to wrap past three lines on the home list so the rest is cut",
            nowPlayingShow = "The Talk Show",
            nowPlaying = true,
            continueRows = listOf(
                PodcastListRow(
                    "Playing analog with a title long enough to wrap past three lines on the home list so the rest is cut",
                    "The Talk Show",
                    "12:00 of 45:00",
                    highlight = true,
                    maxTitleLines = Podcasts.TITLE_LINES,
                    deletable = true,
                    downloadable = true,
                    downloaded = true,
                ),
            ),
            newRows = listOf(
                PodcastListRow(
                    "Newest",
                    "Accidental Tech Podcast with a show name long enough that it must stay on one line",
                    "1:02:03",
                    maxTitleLines = Podcasts.TITLE_LINES,
                    maxSubtitleLines = Podcasts.SHOW_LINES,
                    deletable = true,
                    downloadable = true,
                    downloadPercent = "37%",
                ),
                PodcastListRow("New two", "The Talk Show", "45:00", maxTitleLines = Podcasts.TITLE_LINES, maxSubtitleLines = Podcasts.SHOW_LINES, deletable = true, downloadable = true, downloadPercent = "0%"),
            ),
            shows = listOf(
                PodcastListRow("Accidental Tech Podcast", "Marco Arment", deletable = true),
                PodcastListRow("The Talk Show", "John Gruber", deletable = true),
            ),
        )
    }
}
