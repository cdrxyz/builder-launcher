package xyz.cdr.builderlauncher

import android.Manifest
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import xyz.cdr.builderlauncher.ai.LlmClient
import xyz.cdr.builderlauncher.ai.oauth.OAuthService
import xyz.cdr.builderlauncher.apps.InstalledApps
import xyz.cdr.builderlauncher.commands.CommandExecutor
import xyz.cdr.builderlauncher.clock.ClockStore
import xyz.cdr.builderlauncher.clock.ClockScheduler
import xyz.cdr.builderlauncher.clock.ClockAlertService
import xyz.cdr.builderlauncher.contacts.PhoneContacts
import xyz.cdr.builderlauncher.sms.SmsSender
import xyz.cdr.builderlauncher.data.HabitScheduler
import xyz.cdr.builderlauncher.home.HomeGesture
import xyz.cdr.builderlauncher.home.HomeRole
import xyz.cdr.builderlauncher.ui.BuilderRoot
import xyz.cdr.builderlauncher.ui.FloatingVideoLogic
import xyz.cdr.builderlauncher.ui.theme.BuilderTheme
import xyz.cdr.builderlauncher.ui.theme.accentColor
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.calendar.CalendarRepository
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind
import xyz.cdr.builderlauncher.weather.WeatherRepository
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.ArticleMedia
import xyz.cdr.builderlauncher.videos.VideoMedia
import xyz.cdr.builderlauncher.read.ArticlePlayer
import xyz.cdr.builderlauncher.read.ReadSpeaker
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.videos.VideoPlayer

class MainActivity : ComponentActivity() {
    private val homeRoleLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { }
    private val homePresses = MutableStateFlow(0)
    private val nowPlayingRequests = MutableStateFlow(0)
    private val nowPlayingKind = MutableStateFlow<MediaKind?>(null)
    private val _inPip = MutableStateFlow(false)
    val inPictureInPicture = _inPip.asStateFlow()
    private var stopped = true
    private var speaker: ReadSpeaker? = null
    private var articlePlayer: ArticlePlayer? = null
    private var videoPlayer: VideoPlayer? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = false
        val requested = buildList {
            add(Manifest.permission.READ_CONTACTS)
            add(Manifest.permission.READ_CALENDAR)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        val needed = requested.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 1)
        }
        val stores = AccountSync.stores(this)
        val settings = stores.settings
        val apps = InstalledApps(this)
        val lists = stores.lists
        val chats = stores.chats
        val pins = stores.pins
        val people = PhoneContacts(this)
        val sms = SmsSender(this)
        val oauth = OAuthService(settings)
        val llm = LlmClient(settings, oauth)
        val executor = CommandExecutor(this, apps, lists, pins, people, sms)
        val weather = WeatherRepository(this, settings)
        val stocks = stores.stocks
        val podcasts = stores.podcasts
        val reads = stores.reads
        val videos = stores.videos
        val reader = ReadSpeaker(this)
        val grok = ArticleMedia.obtain(this)
        val picture = VideoMedia.obtain(this)
        val videoDownloads = VideoMedia.obtainDownloads(this)
        picture.setSponsorBlockEnabled(settings.settings.value.sponsorBlockEnabled)
        picture.setCaptionsEnabled(settings.settings.value.captionsEnabled)
        picture.onCaptionsEnabledChanged = { enabled -> settings.setCaptionsEnabled(enabled) }
        grok.onCheckpoint = { id, pos -> reads.saveProgress(id, pos) }
        ArticleMedia.bind(grok, reader)
        VideoMedia.bind(picture)
        VideoMedia.videos = videos
        VideoMedia.downloads = videoDownloads
        picture.onProgress = { id, pos, dur -> videos.saveProgress(id, pos, dur) }
        speaker = reader
        articlePlayer = grok
        videoPlayer = picture
        stores.articlePlayer = grok
        val calendar = CalendarRepository(this)
        val clock = ClockStore.get(this)
        val habits = stores.habits
        val backup = stores.backup
        AccountSync.install(this)
        ClockScheduler.reconcile(this, clock)
        HabitScheduler.reconcile(this, habits)
        applyAlertWindow()
        PodcastPlayer.attach(this)
        PodcastPlayer.onCheckpoint = { id, pos, dur -> podcasts.checkpoint(id, pos, dur) }
        setContent {
            val current by settings.settings.collectAsState()
            BuilderTheme(theme = current.uiTheme, tone = current.uiTone, accent = accentColor(current.accentHex)) {
                BuilderRoot(
                    settingsRepo = settings,
                    apps = apps,
                    lists = lists,
                    chats = chats,
                    pins = pins,
                    contacts = people,
                    llm = llm,
                    oauth = oauth,
                    executor = executor,
                    weather = weather,
                    stocks = stocks,
                    podcasts = podcasts,
                    reads = reads,
                    speaker = reader,
                    articlePlayer = grok,
                    calendar = calendar,
                    clock = clock,
                    habits = habits,
                    backup = backup,
                    shared = stores.shared,
                    homePresses = homePresses,
                    nowPlayingRequests = nowPlayingRequests,
                    nowPlayingKind = nowPlayingKind,
                    inPictureInPicture = inPictureInPicture,
                    onEnterPip = { enterVideoPip() },
                    onRequestHome = { askToBeHome(fromSettings = true) },
                )
            }
        }
        applyNowPlaying(intent)
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration,
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        _inPip.value = isInPictureInPictureMode
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        val state = videoPlayer?.state?.value ?: return
        if (FloatingVideoLogic.shouldAutoEnterPip(state)) {
            enterVideoPip()
        }
    }

    fun enterVideoPip(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return false
        val state = videoPlayer?.state?.value ?: return false
        if (state.videoId.isNullOrBlank() || state.audioOnly || !state.hasPicture) return false
        return runCatching {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
                .build()
            enterPictureInPictureMode(params)
        }.getOrDefault(false)
    }

    override fun onStop() {
        super.onStop()
        stopped = true
        PodcastPlayer.persist()
        videoPlayer?.persist()
        speaker?.pause()
        if (Reads.pausesArticleWhenLeavingScreen()) articlePlayer?.pause() else articlePlayer?.persist()
        AccountSync.pulse()
    }

    override fun onDestroy() {
        speaker?.shutdown()
        if (ArticleMedia.speaker === speaker) ArticleMedia.speaker = null
        articlePlayer?.persist()
        videoPlayer?.persist()
        speaker = null
        articlePlayer = null
        videoPlayer = null
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyAlertWindow()
        applyNowPlaying(intent)
        if (HomeGesture.shouldOpenHome(stopped, intent.action, intent.categories)) {
            homePresses.value += 1
        }
    }

    override fun onResume() {
        super.onResume()
        stopped = false
        ClockScheduler.reconcile(this, ClockStore.get(this))
        applyAlertWindow()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        askToBeHome(fromSettings = false)
    }

    private fun applyNowPlaying(intent: Intent?) {
        val open = intent?.getBooleanExtra(Podcasts.EXTRA_OPEN_NOW_PLAYING, false) == true
        val kindName = intent?.getStringExtra(BuilderMediaSessionService.EXTRA_MEDIA_KIND)
        val kind = kindName?.let { runCatching { MediaKind.valueOf(it) }.getOrNull() }
        if (Podcasts.shouldOpenNowPlaying(intent?.action, open) || kind != null) {
            nowPlayingKind.value = kind
            nowPlayingRequests.value += 1
        }
    }

    private fun applyAlertWindow() {
        if (ClockStore.get(this).snapshot().alert != null) ClockAlertService.start(this)
    }

    private fun askToBeHome(fromSettings: Boolean) {
        val prefs = getSharedPreferences(HomeRole.PREFS, MODE_PRIVATE)
        val asked = prefs.getBoolean(HomeRole.ASKED, false)
        val held = HomeRole.isHeld(this)
        if (!fromSettings && !HomeRole.shouldAsk(asked, held)) return
        homeRoleLauncher.launch(HomeRole.requestIntent(this))
        prefs.edit().putBoolean(HomeRole.ASKED, true).apply()
    }
}
