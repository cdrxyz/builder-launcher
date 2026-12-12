package xyz.cdr.builderlauncher.backup

import kotlinx.serialization.Serializable
import xyz.cdr.builderlauncher.clock.Clock
import xyz.cdr.builderlauncher.clock.ClockAlarm
import xyz.cdr.builderlauncher.clock.WorldClock
import xyz.cdr.builderlauncher.data.AppIcons
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.ChatThread
import xyz.cdr.builderlauncher.data.ClockFace
import xyz.cdr.builderlauncher.data.Habit
import xyz.cdr.builderlauncher.data.HabitMark
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.KeyboardMode
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.PinChange
import xyz.cdr.builderlauncher.data.StockInsert
import xyz.cdr.builderlauncher.data.TaskList
import xyz.cdr.builderlauncher.data.UiTheme
import xyz.cdr.builderlauncher.data.UiTone
import xyz.cdr.builderlauncher.data.WeatherUnits
import xyz.cdr.builderlauncher.clock.ClockSound
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PodcastEpisode
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.read.ReadBackup
import xyz.cdr.builderlauncher.videos.VideoBackup
import xyz.cdr.builderlauncher.stocks.WatchItem

@Serializable
data class BackupDocument(
    val version: Int = 1,
    val exportedAt: Long,
    val items: List<LocalItem> = emptyList(),
    val deletedIds: List<String> = emptyList(),
    val taskLists: List<TaskList> = emptyList(),
    val deletedTaskListIds: List<String> = emptyList(),
    val chats: List<ChatThread> = emptyList(),
    val deletedChatIds: List<String> = emptyList(),
    val pins: List<String> = emptyList(),
    val pinChanges: List<PinChange> = emptyList(),
    val watchlist: List<WatchItem> = emptyList(),
    val deletedWatchAt: Map<String, Long> = emptyMap(),
    val podcasts: PodcastBackup = PodcastBackup(),
    val reads: ReadBackup = ReadBackup(),
    val videos: VideoBackup = VideoBackup(),
    val alarms: List<ClockAlarm> = emptyList(),
    val zones: List<WorldClock> = emptyList(),
    val deletedZoneIds: List<String> = emptyList(),
    val habits: List<Habit> = emptyList(),
    val habitMarks: List<HabitMark> = emptyList(),
    val deletedHabitIds: List<String> = emptyList(),
    val settings: BackupSettings = BackupSettings(),
    val deletedAlarmIds: List<String> = emptyList(),
) {
    fun slimForAccount(): BackupDocument = copy(
        watchlist = watchlist.map { item ->
            item.copy(price = null, changePercent = null, previousClose = null)
        },
        podcasts = podcasts.copy(
            episodes = emptyList(),
            cacheBytes = 0L,
            progress = podcasts.progress.filter { it.lastPlayedAt > 0L || it.savedAt > 0L || it.skipped },
        ),
        reads = reads,
        videos = videos,
    )
}

@Serializable
data class PodcastBackup(
    val shows: List<PodcastShow> = emptyList(),
    val episodes: List<PodcastEpisode> = emptyList(),
    val progress: List<EpisodeProgress> = emptyList(),
    val cacheBytes: Long = 0L,
    val deletedShowAt: Map<String, Long> = emptyMap(),
    val playbackSpeed: Float? = null,
    val skipSilence: Boolean? = null,
)

@Serializable
data class BackupSettings(
    val provider: LlmProvider = LlmProvider.HERMES,
    val hermesBaseUrl: String = "",
    val hermesOpenInHermex: Boolean = false,
    val hermesWebUrl: String = "",
    val apiKey: String? = null,
    val oauthAccess: String? = null,
    val oauthRefresh: String? = null,
    val oauthExpiresAtEpochMs: Long? = null,
    val oauthAccount: String? = null,
    val model: String = "",
    val keyboardMode: KeyboardMode = KeyboardMode.AUTO,
    val weatherPlace: String = "",
    val weatherLat: Double? = null,
    val weatherLon: Double? = null,
    val weatherUnits: WeatherUnits = WeatherUnits.METRIC,
    val accentHex: String = "",
    val uiTheme: UiTheme = UiTheme.CYBERPUNK,
    val uiTone: UiTone = UiTone.DARK,
    val stockInsert: StockInsert = StockInsert.TOP,
    val clockSound: ClockSound = ClockSound.PULSE,
    val clockVolume: Int = Clock.DEFAULT_VOLUME,
    val habitReminders: Boolean = true,
    val habitSound: ClockSound = ClockSound.PULSE,
    val appIcons: AppIcons = AppIcons.PLAINTEXT,
    val pinUsage: Boolean = false,
    val clockFace: ClockFace = ClockFace.ANALOG,
    val homeTodoCount: Int = HomeTodos.PREVIEW,
    val videoResolverUrl: String = "",
    val sponsorBlockEnabled: Boolean = true,
    val captionsEnabled: Boolean = false,
) {
    companion object {
        fun from(settings: BuilderSettings, includeApiKey: Boolean): BackupSettings = BackupSettings(
            provider = settings.provider,
            hermesBaseUrl = settings.hermesBaseUrl,
            hermesOpenInHermex = settings.hermesOpenInHermex,
            hermesWebUrl = settings.hermesWebUrl,
            apiKey = if (includeApiKey) settings.apiKey else null,
            oauthAccess = if (includeApiKey) settings.oauthAccess else null,
            oauthRefresh = if (includeApiKey) settings.oauthRefresh else null,
            oauthExpiresAtEpochMs = if (includeApiKey) settings.oauthExpiresAtEpochMs else null,
            oauthAccount = if (includeApiKey) settings.oauthAccount else null,
            model = settings.model,
            keyboardMode = settings.keyboardMode,
            weatherPlace = settings.weatherPlace,
            weatherLat = settings.weatherLat,
            weatherLon = settings.weatherLon,
            weatherUnits = settings.weatherUnits,
            accentHex = settings.accentHex,
            uiTheme = settings.uiTheme,
            uiTone = settings.uiTone,
            stockInsert = settings.stockInsert,
            clockSound = settings.clockSound,
            clockVolume = Clock.volumePercent(settings.clockVolume),
            habitReminders = settings.habitReminders,
            habitSound = settings.habitSound,
            appIcons = settings.appIcons,
            pinUsage = settings.pinUsage,
            clockFace = settings.clockFace,
            homeTodoCount = settings.homeTodoCount,
            videoResolverUrl = settings.videoResolverUrl,
            sponsorBlockEnabled = settings.sponsorBlockEnabled,
            captionsEnabled = settings.captionsEnabled,
        )
    }
}
