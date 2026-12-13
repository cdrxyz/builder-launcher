package xyz.cdr.builderlauncher.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import xyz.cdr.builderlauncher.ai.AiPlatforms
import xyz.cdr.builderlauncher.ai.HermesUrls
import xyz.cdr.builderlauncher.ai.oauth.OAuthTokens
import xyz.cdr.builderlauncher.backup.BackupFrequency
import xyz.cdr.builderlauncher.backup.BackupSettings
import xyz.cdr.builderlauncher.calendar.CalendarSelection
import xyz.cdr.builderlauncher.clock.Clock
import xyz.cdr.builderlauncher.clock.ClockSound
import xyz.cdr.builderlauncher.hub.HubAppSelection

enum class LlmProvider {
    HERMES, XAI, OPENAI, ANTHROPIC, GEMINI, OPENROUTER, GROQ, DEEPSEEK, MISTRAL, LMSTUDIO, OLLAMA, GENERIC,
}

data class BuilderSettings(
    val provider: LlmProvider = LlmProvider.HERMES,
    val hermesBaseUrl: String = "",
    val hermesOpenInHermex: Boolean = false,
    val hermesWebUrl: String = "",
    val apiKey: String = "",
    val model: String = "",
    val keyboardMode: KeyboardMode = KeyboardMode.AUTO,
    val weatherPlace: String = "",
    val weatherLat: Double? = null,
    val weatherLon: Double? = null,
    val weatherUnits: WeatherUnits = WeatherUnits.METRIC,
    val oauthAccess: String = "",
    val oauthRefresh: String = "",
    val oauthExpiresAtEpochMs: Long = 0L,
    val oauthAccount: String = "",
    val accentHex: String = AccentColor.DEFAULT_HEX,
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
    val s3Endpoint: String = "",
    val s3Bucket: String = "",
    val s3AccessKey: String = "",
    val s3SecretKey: String = "",
    val s3EncryptionKey: String = "",
    val accountEmail: String = "",
    val accountToken: String = "",
    val accountRefresh: String = "",
    val accountAuthVersion: Int = 1,
    val accountVaultKey: String = "",
    val accountHasRecoveryKey: Boolean = false,
    val backupFrequency: BackupFrequency = BackupFrequency.AUTO,
    val lastBackupAtEpochMs: Long = 0L,
    val lastSyncError: String = "",
    val lastSyncErrorAtEpochMs: Long = 0L,
    val backupIncludeAiCredentials: Boolean = false,
    val calendarRestrict: Boolean = false,
    val calendarIds: Set<Long> = emptySet(),
    val hubRestrict: Boolean = false,
    val hubPackages: Set<String> = emptySet(),
    val videoResolverUrl: String = "",
    val sponsorBlockEnabled: Boolean = true,
    val captionsEnabled: Boolean = false,
) {
    val signedIn: Boolean get() = oauthAccess.isNotBlank() || oauthRefresh.isNotBlank()

    fun clearedOAuth(): BuilderSettings = copy(
        oauthAccess = "",
        oauthRefresh = "",
        oauthExpiresAtEpochMs = 0L,
        oauthAccount = "",
    )
}

enum class KeyboardMode { AUTO, HARDWARE, SOFTWARE }

enum class StockInsert { TOP, BOTTOM }

enum class AppIcons { PLAINTEXT, ICONS }

enum class ClockFace { ANALOG, DIGITAL }

enum class WeatherUnits {
    METRIC,
    IMPERIAL,
    ;

    fun displayTemperature(celsius: Int): Int =
        if (this == IMPERIAL) kotlin.math.round(celsius * 9.0 / 5.0 + 32.0).toInt() else celsius

    fun displayWind(kmh: Double): Int =
        if (this == IMPERIAL) kotlin.math.round(kmh * 0.621371).toInt() else kotlin.math.round(kmh).toInt()
}

class SettingsRepository(context: Context) {
    private val appContext = context.applicationContext
    private val lock = Any()
    private val prefsResult: PrefsResult = createPrefs(appContext)
    private val prefs: SharedPreferences = prefsResult.prefs
    private val _storageDegraded = MutableStateFlow(prefsResult.degraded)
    val storageDegraded: StateFlow<Boolean> = _storageDegraded.asStateFlow()
    val isStorageDegraded: Boolean get() = _storageDegraded.value
    private val json = Json { ignoreUnknownKeys = true }
    private val _settings = MutableStateFlow(read())
    val settings: StateFlow<BuilderSettings> = _settings.asStateFlow()
    private var accounts: Map<String, ProviderAccount> = readAccounts()

    fun update(transform: (BuilderSettings) -> BuilderSettings) {
        synchronized(lock) {
            val next = transform(_settings.value)
            write(next)
            _settings.value = next
        }
    }

    fun saveOAuth(tokens: OAuthTokens) {
        synchronized(lock) {
            saveOAuthLocked(_settings.value.provider, tokens)
        }
    }

    fun saveOAuth(provider: LlmProvider, tokens: OAuthTokens) {
        synchronized(lock) {
            saveOAuthLocked(provider, tokens)
        }
    }

    private fun saveOAuthLocked(provider: LlmProvider, tokens: OAuthTokens) {
        val current = _settings.value
        val (nextAccounts, nextSettings) = ProviderAccounts.saveOAuth(accounts, current, provider, tokens)
        accounts = nextAccounts
        if (current.provider == provider) {
            write(nextSettings)
            _settings.value = nextSettings
        } else {
            prefs.edit()
                .putString(KEY_ACCOUNTS, json.encodeToString(accounts))
                .apply()
        }
    }

    fun clearOAuth() {
        update { it.clearedOAuth() }
    }

    fun setProvider(provider: LlmProvider) {
        update { current ->
            if (current.provider == provider) current
            else ProviderAccounts.view(accounts, current, provider)
        }
    }

    fun viewAs(provider: LlmProvider): BuilderSettings = synchronized(lock) {
        ProviderAccounts.view(accounts, _settings.value, provider)
    }

    fun connectedProviders(nowMs: Long = System.currentTimeMillis()): List<LlmProvider> = synchronized(lock) {
        ProviderAccounts.connected(accounts, _settings.value, nowMs)
    }

    fun markBackup(atEpochMs: Long) {
        update { it.copy(lastBackupAtEpochMs = atEpochMs, lastSyncError = "", lastSyncErrorAtEpochMs = 0L) }
    }

    fun markSyncError(message: String, atEpochMs: Long) {
        update { it.copy(lastSyncError = message.take(200), lastSyncErrorAtEpochMs = atEpochMs) }
    }

    fun setSponsorBlockEnabled(enabled: Boolean) {
        update { it.copy(sponsorBlockEnabled = enabled) }
    }

    fun setCaptionsEnabled(enabled: Boolean) {
        update { it.copy(captionsEnabled = enabled) }
    }

    fun applyBackup(restored: BackupSettings) {
        update { current ->
            accounts = ProviderAccounts.remember(accounts, current)
            applyBackupSettings(accounts, current, restored)
        }
    }

    fun effectiveBaseUrl(snapshot: BuilderSettings = _settings.value): String {
        val platform = AiPlatforms.of(snapshot.provider)
        if (snapshot.provider == LlmProvider.HERMES) return HermesUrls.apiBase(snapshot)
        return platform.apiBase ?: snapshot.hermesBaseUrl.trim().trimEnd('/')
    }

    fun effectiveModel(snapshot: BuilderSettings = _settings.value): String {
        if (snapshot.model.isNotBlank()) return snapshot.model.trim()
        return AiPlatforms.of(snapshot.provider).defaultModel
    }

    private fun read(): BuilderSettings {
        val provider = runCatching {
            LlmProvider.valueOf(prefs.getString(KEY_PROVIDER, LlmProvider.HERMES.name)!!)
        }.getOrDefault(LlmProvider.HERMES)
        val kb = runCatching {
            KeyboardMode.valueOf(prefs.getString(KEY_KB, KeyboardMode.AUTO.name)!!)
        }.getOrDefault(KeyboardMode.AUTO)
        val units = runCatching {
            WeatherUnits.valueOf(prefs.getString(KEY_WEATHER_UNITS, WeatherUnits.METRIC.name)!!)
        }.getOrDefault(WeatherUnits.METRIC)
        val insert = runCatching {
            StockInsert.valueOf(prefs.getString(KEY_STOCK_INSERT, StockInsert.TOP.name)!!)
        }.getOrDefault(StockInsert.TOP)
        val appIcons = runCatching {
            AppIcons.valueOf(prefs.getString(KEY_APP_ICONS, AppIcons.PLAINTEXT.name)!!)
        }.getOrDefault(AppIcons.PLAINTEXT)
        val clockFace = runCatching {
            ClockFace.valueOf(prefs.getString(KEY_CLOCK_FACE, ClockFace.ANALOG.name)!!)
        }.getOrDefault(ClockFace.ANALOG)
        val calendar = CalendarSelection.decode(
            prefs.getString(KEY_CALENDAR_RESTRICT, ""),
            prefs.getString(KEY_CALENDAR_IDS, ""),
        )
        val hubApps = HubAppSelection.decode(
            prefs.getString(KEY_HUB_RESTRICT, ""),
            prefs.getString(KEY_HUB_PACKAGES, ""),
        )
        return BuilderSettings(
            provider = provider,
            hermesBaseUrl = prefs.getString(KEY_HERMES, "") ?: "",
            hermesOpenInHermex = prefs.getBoolean(KEY_HERMES_HERMEX, false),
            hermesWebUrl = prefs.getString(KEY_HERMES_WEB, "") ?: "",
            apiKey = prefs.getString(KEY_API, "") ?: "",
            model = prefs.getString(KEY_MODEL, "") ?: "",
            keyboardMode = kb,
            weatherPlace = prefs.getString(KEY_WEATHER_PLACE, "") ?: "",
            weatherLat = prefs.getString(KEY_WEATHER_LAT, "")?.toDoubleOrNull(),
            weatherLon = prefs.getString(KEY_WEATHER_LON, "")?.toDoubleOrNull(),
            weatherUnits = units,
            oauthAccess = prefs.getString(KEY_OAUTH_ACCESS, "") ?: "",
            oauthRefresh = prefs.getString(KEY_OAUTH_REFRESH, "") ?: "",
            oauthExpiresAtEpochMs = prefs.getString(KEY_OAUTH_EXPIRES, "0")?.toLongOrNull() ?: 0L,
            oauthAccount = prefs.getString(KEY_OAUTH_ACCOUNT, "") ?: "",
            accentHex = AccentColor.normalize(prefs.getString(KEY_ACCENT, AccentColor.DEFAULT_HEX)),
            uiTheme = UiTheme.parse(prefs.getString(KEY_UI_THEME, UiTheme.CYBERPUNK.name)),
            uiTone = UiTone.parse(prefs.getString(KEY_UI_TONE, UiTone.DARK.name)),
            stockInsert = insert,
            clockSound = ClockSound.parse(prefs.getString(KEY_CLOCK_SOUND, ClockSound.PULSE.name)),
            clockVolume = Clock.volumePercent(prefs.getString(KEY_CLOCK_VOLUME, null)?.toIntOrNull()),
            habitReminders = prefs.getBoolean(KEY_HABIT_REMINDERS, true),
            habitSound = ClockSound.parse(prefs.getString(KEY_HABIT_SOUND, ClockSound.PULSE.name)),
            appIcons = appIcons,
            pinUsage = prefs.getBoolean(KEY_PIN_USAGE, false),
            clockFace = clockFace,
            homeTodoCount = HomeTodos.clampPreview(
                prefs.getString(KEY_HOME_TODO_COUNT, HomeTodos.PREVIEW.toString())?.toIntOrNull()
                    ?: HomeTodos.PREVIEW,
            ),
            s3Endpoint = prefs.getString(KEY_S3_ENDPOINT, "") ?: "",
            s3Bucket = prefs.getString(KEY_S3_BUCKET, "") ?: "",
            s3AccessKey = prefs.getString(KEY_S3_ACCESS, "") ?: "",
            s3SecretKey = prefs.getString(KEY_S3_SECRET, "") ?: "",
            s3EncryptionKey = prefs.getString(KEY_S3_ENCRYPTION, "") ?: "",
            accountEmail = prefs.getString(KEY_ACCOUNT_EMAIL, "") ?: "",
            accountToken = prefs.getString(KEY_ACCOUNT_TOKEN, "") ?: "",
            accountRefresh = prefs.getString(KEY_ACCOUNT_REFRESH, "") ?: "",
            accountAuthVersion = prefs.getInt(KEY_ACCOUNT_AUTH_VERSION, 1),
            accountVaultKey = prefs.getString(KEY_ACCOUNT_VAULT_KEY, "") ?: "",
            accountHasRecoveryKey = prefs.getBoolean(KEY_ACCOUNT_HAS_RECOVERY_KEY, false),
            backupFrequency = BackupFrequency.parse(prefs.getString(KEY_BACKUP_FREQ, BackupFrequency.AUTO.name)),
            lastBackupAtEpochMs = prefs.getString(KEY_BACKUP_LAST, "0")?.toLongOrNull() ?: 0L,
            lastSyncError = prefs.getString(KEY_SYNC_ERROR, "") ?: "",
            lastSyncErrorAtEpochMs = prefs.getString(KEY_SYNC_ERROR_AT, "0")?.toLongOrNull() ?: 0L,
            backupIncludeAiCredentials = prefs.getString(KEY_BACKUP_AI, "") == "true",
            calendarRestrict = calendar.restrict,
            calendarIds = calendar.ids,
            hubRestrict = hubApps.restrict,
            hubPackages = hubApps.packages,
            videoResolverUrl = prefs.getString(KEY_VIDEO_RESOLVER_URL, "") ?: "",
            sponsorBlockEnabled = prefs.getBoolean(KEY_SPONSOR_BLOCK_ENABLED, true),
            captionsEnabled = prefs.getBoolean(KEY_CAPTIONS_ENABLED, false),
        )
    }

    private fun readAccounts(): Map<String, ProviderAccount> {
        val raw = prefs.getString(KEY_ACCOUNTS, "") ?: return emptyMap()
        if (raw.isBlank()) {
            val s = _settings.value
            return mapOf(s.provider.name to ProviderAccount.of(s))
        }
        return runCatching {
            json.decodeFromString<Map<String, ProviderAccount>>(raw)
        }.getOrDefault(emptyMap())
    }

    private fun write(next: BuilderSettings) {
        accounts = ProviderAccounts.remember(accounts, next)
        prefs.edit()
            .putString(KEY_PROVIDER, next.provider.name)
            .putString(KEY_HERMES, next.hermesBaseUrl)
            .putBoolean(KEY_HERMES_HERMEX, next.hermesOpenInHermex)
            .putString(KEY_HERMES_WEB, next.hermesWebUrl)
            .putString(KEY_API, next.apiKey)
            .putString(KEY_MODEL, next.model)
            .putString(KEY_KB, next.keyboardMode.name)
            .putString(KEY_WEATHER_PLACE, next.weatherPlace)
            .putString(KEY_WEATHER_LAT, next.weatherLat?.toString() ?: "")
            .putString(KEY_WEATHER_LON, next.weatherLon?.toString() ?: "")
            .putString(KEY_WEATHER_UNITS, next.weatherUnits.name)
            .putString(KEY_OAUTH_ACCESS, next.oauthAccess)
            .putString(KEY_OAUTH_REFRESH, next.oauthRefresh)
            .putString(KEY_OAUTH_EXPIRES, next.oauthExpiresAtEpochMs.toString())
            .putString(KEY_OAUTH_ACCOUNT, next.oauthAccount)
            .putString(KEY_ACCENT, AccentColor.normalize(next.accentHex))
            .putString(KEY_UI_THEME, next.uiTheme.name)
            .putString(KEY_UI_TONE, next.uiTone.name)
            .putString(KEY_STOCK_INSERT, next.stockInsert.name)
            .putString(KEY_CLOCK_SOUND, next.clockSound.name)
            .putString(KEY_CLOCK_VOLUME, Clock.volumePercent(next.clockVolume).toString())
            .putBoolean(KEY_HABIT_REMINDERS, next.habitReminders)
            .putString(KEY_HABIT_SOUND, next.habitSound.name)
            .putString(KEY_APP_ICONS, next.appIcons.name)
            .putBoolean(KEY_PIN_USAGE, next.pinUsage)
            .putString(KEY_CLOCK_FACE, next.clockFace.name)
            .putString(KEY_HOME_TODO_COUNT, HomeTodos.clampPreview(next.homeTodoCount).toString())
            .putString(KEY_S3_ENDPOINT, next.s3Endpoint)
            .putString(KEY_S3_BUCKET, next.s3Bucket)
            .putString(KEY_S3_ACCESS, next.s3AccessKey)
            .putString(KEY_S3_SECRET, next.s3SecretKey)
            .putString(KEY_S3_ENCRYPTION, next.s3EncryptionKey)
            .putString(KEY_ACCOUNT_EMAIL, next.accountEmail)
            .putString(KEY_ACCOUNT_TOKEN, next.accountToken)
            .putString(KEY_ACCOUNT_REFRESH, next.accountRefresh)
            .putInt(KEY_ACCOUNT_AUTH_VERSION, next.accountAuthVersion)
            .putString(KEY_ACCOUNT_VAULT_KEY, next.accountVaultKey)
            .putBoolean(KEY_ACCOUNT_HAS_RECOVERY_KEY, next.accountHasRecoveryKey)
            .putString(KEY_BACKUP_FREQ, next.backupFrequency.name)
            .putString(KEY_BACKUP_LAST, next.lastBackupAtEpochMs.toString())
            .putString(KEY_SYNC_ERROR, next.lastSyncError)
            .putString(KEY_SYNC_ERROR_AT, next.lastSyncErrorAtEpochMs.toString())
            .putString(KEY_BACKUP_AI, if (next.backupIncludeAiCredentials) "true" else "false")
            .putString(
                KEY_CALENDAR_RESTRICT,
                CalendarSelection.encodeRestrict(CalendarSelection(next.calendarRestrict, next.calendarIds)),
            )
            .putString(
                KEY_CALENDAR_IDS,
                CalendarSelection.encodeIds(CalendarSelection(next.calendarRestrict, next.calendarIds)),
            )
            .putString(
                KEY_HUB_RESTRICT,
                HubAppSelection.encodeRestrict(HubAppSelection(next.hubRestrict, next.hubPackages)),
            )
            .putString(
                KEY_HUB_PACKAGES,
                HubAppSelection.encodePackages(HubAppSelection(next.hubRestrict, next.hubPackages)),
            )
            .putString(KEY_VIDEO_RESOLVER_URL, next.videoResolverUrl)
            .putBoolean(KEY_SPONSOR_BLOCK_ENABLED, next.sponsorBlockEnabled)
            .putBoolean(KEY_CAPTIONS_ENABLED, next.captionsEnabled)
            .putString(KEY_ACCOUNTS, json.encodeToString(accounts))
            .apply()
    }

    companion object {
        internal fun applyBackupSettings(
            accounts: Map<String, ProviderAccount>,
            current: BuilderSettings,
            restored: BackupSettings,
        ): BuilderSettings {
            val base = if (restored.provider != current.provider) {
                ProviderAccounts.view(accounts, current, restored.provider)
            } else {
                current
            }
            return base.copy(
                provider = restored.provider,
                hermesBaseUrl = restored.hermesBaseUrl,
                hermesOpenInHermex = restored.hermesOpenInHermex,
                hermesWebUrl = restored.hermesWebUrl,
                apiKey = restored.apiKey ?: base.apiKey,
                oauthAccess = restored.oauthAccess ?: base.oauthAccess,
                oauthRefresh = restored.oauthRefresh ?: base.oauthRefresh,
                oauthExpiresAtEpochMs = restored.oauthExpiresAtEpochMs ?: base.oauthExpiresAtEpochMs,
                oauthAccount = restored.oauthAccount ?: base.oauthAccount,
                model = restored.model,
                keyboardMode = restored.keyboardMode,
                weatherPlace = restored.weatherPlace,
                weatherLat = restored.weatherLat,
                weatherLon = restored.weatherLon,
                weatherUnits = restored.weatherUnits,
                accentHex = restored.accentHex.ifBlank { base.accentHex },
                uiTheme = restored.uiTheme,
                uiTone = restored.uiTone,
                stockInsert = restored.stockInsert,
                clockSound = restored.clockSound,
                clockVolume = Clock.volumePercent(restored.clockVolume),
                habitReminders = restored.habitReminders,
                habitSound = restored.habitSound,
                appIcons = restored.appIcons,
                pinUsage = restored.pinUsage,
                clockFace = restored.clockFace,
                homeTodoCount = HomeTodos.clampPreview(restored.homeTodoCount),
                videoResolverUrl = restored.videoResolverUrl,
                sponsorBlockEnabled = restored.sponsorBlockEnabled,
                captionsEnabled = restored.captionsEnabled,
            )
        }

        private const val TAG = "SettingsRepository"
        private const val PREFS = "builder.secure"
        private const val FALLBACK_PREFS = "builder.fallback"
        private const val KEY_PROVIDER = "provider"
        private const val KEY_HERMES = "hermes_base"
        private const val KEY_HERMES_HERMEX = "hermes_open_hermex"
        private const val KEY_HERMES_WEB = "hermes_web"
        private const val KEY_API = "api_key"
        private const val KEY_MODEL = "model"
        private const val KEY_KB = "keyboard"
        private const val KEY_WEATHER_PLACE = "weather_place"
        private const val KEY_WEATHER_LAT = "weather_lat"
        private const val KEY_WEATHER_LON = "weather_lon"
        private const val KEY_WEATHER_UNITS = "weather_units"
        private const val KEY_OAUTH_ACCESS = "oauth_access"
        private const val KEY_OAUTH_REFRESH = "oauth_refresh"
        private const val KEY_OAUTH_EXPIRES = "oauth_expires"
        private const val KEY_OAUTH_ACCOUNT = "oauth_account"
        private const val KEY_ACCENT = "accent"
        private const val KEY_UI_THEME = "ui_theme"
        private const val KEY_UI_TONE = "ui_tone"
        private const val KEY_STOCK_INSERT = "stock_insert"
        private const val KEY_CLOCK_SOUND = "clock_sound"
        private const val KEY_CLOCK_VOLUME = "clock_volume"
        private const val KEY_HABIT_REMINDERS = "habit_reminders"
        private const val KEY_HABIT_SOUND = "habit_sound"
        private const val KEY_APP_ICONS = "app_icons"
        private const val KEY_PIN_USAGE = "pin_usage"
        private const val KEY_CLOCK_FACE = "clock_face"
        private const val KEY_HOME_TODO_COUNT = "home_todo_count"
        private const val KEY_S3_ENDPOINT = "s3_endpoint"
        private const val KEY_S3_BUCKET = "s3_bucket"
        private const val KEY_S3_ACCESS = "s3_access"
        private const val KEY_S3_SECRET = "s3_secret"
        private const val KEY_S3_ENCRYPTION = "s3_encryption"
        private const val KEY_ACCOUNT_EMAIL = "account_email"
        private const val KEY_ACCOUNT_TOKEN = "account_token"
        private const val KEY_ACCOUNT_REFRESH = "account_refresh"
        private const val KEY_ACCOUNT_AUTH_VERSION = "account_auth_version"
        private const val KEY_ACCOUNT_VAULT_KEY = "account_vault_key"
        private const val KEY_ACCOUNT_HAS_RECOVERY_KEY = "account_has_recovery_key"
        private const val KEY_BACKUP_FREQ = "backup_frequency"
        private const val KEY_BACKUP_LAST = "backup_last"
        private const val KEY_SYNC_ERROR = "sync_error"
        private const val KEY_SYNC_ERROR_AT = "sync_error_at"
        private const val KEY_BACKUP_AI = "backup_include_ai"
        private const val KEY_CALENDAR_RESTRICT = "calendar_restrict"
        private const val KEY_CALENDAR_IDS = "calendar_ids"
        private const val KEY_HUB_RESTRICT = "hub_restrict"
        private const val KEY_HUB_PACKAGES = "hub_packages"
        private const val KEY_VIDEO_RESOLVER_URL = "video_resolver_url"
        private const val KEY_SPONSOR_BLOCK_ENABLED = "sponsor_block_enabled"
        private const val KEY_CAPTIONS_ENABLED = "captions_enabled"
        private const val KEY_ACCOUNTS = "provider_accounts"

        private data class PrefsResult(
            val prefs: SharedPreferences,
            val degraded: Boolean,
        )

        private fun createPrefs(context: Context): PrefsResult {
            fun open(): SharedPreferences {
                val master = MasterKey.Builder(context)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build()
                return EncryptedSharedPreferences.create(
                    context,
                    PREFS,
                    master,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
                )
            }
            return try {
                PrefsResult(open(), degraded = false)
            } catch (first: Exception) {
                runCatching { Log.w(TAG, "EncryptedSharedPreferences open failed; retrying without wiping credentials", first) }
                try {
                    PrefsResult(open(), degraded = false)
                } catch (second: Exception) {
                    runCatching { Log.e(TAG, "EncryptedSharedPreferences unavailable; falling back to unencrypted private storage without wiping secure store", second) }
                    val fallback = runCatching {
                        context.getSharedPreferences(FALLBACK_PREFS, Context.MODE_PRIVATE)
                    }.getOrElse { MemoryPrefs() }
                    PrefsResult(fallback, degraded = true)
                }
            }
        }
    }
}

internal class MemoryPrefs : SharedPreferences {
    private val lock = Any()
    private val values = mutableMapOf<String, Any>()

    override fun getAll(): MutableMap<String, *> = synchronized(lock) { values.toMutableMap() }
    override fun getString(key: String?, defValue: String?): String? = synchronized(lock) {
        (values[key] as? String) ?: defValue
    }
    @Suppress("UNCHECKED_CAST")
    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = synchronized(lock) {
        (values[key] as? Set<String>)?.toMutableSet() ?: defValues
    }
    override fun getInt(key: String?, defValue: Int): Int = synchronized(lock) {
        (values[key] as? Int) ?: defValue
    }
    override fun getLong(key: String?, defValue: Long): Long = synchronized(lock) {
        (values[key] as? Long) ?: defValue
    }
    override fun getFloat(key: String?, defValue: Float): Float = synchronized(lock) {
        (values[key] as? Float) ?: defValue
    }
    override fun getBoolean(key: String?, defValue: Boolean): Boolean = synchronized(lock) {
        (values[key] as? Boolean) ?: defValue
    }
    override fun contains(key: String?): Boolean = synchronized(lock) { values.containsKey(key) }
    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
        private val staged = mutableMapOf<String, Any?>()
        private var clearRequested = false
        override fun putString(key: String?, value: String?): SharedPreferences.Editor {
            if (key != null) staged[key] = value
            return this
        }
        override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor {
            if (key != null) staged[key] = values?.toSet()
            return this
        }
        override fun putInt(key: String?, value: Int): SharedPreferences.Editor {
            if (key != null) staged[key] = value
            return this
        }
        override fun putLong(key: String?, value: Long): SharedPreferences.Editor {
            if (key != null) staged[key] = value
            return this
        }
        override fun putFloat(key: String?, value: Float): SharedPreferences.Editor {
            if (key != null) staged[key] = value
            return this
        }
        override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor {
            if (key != null) staged[key] = value
            return this
        }
        override fun remove(key: String?): SharedPreferences.Editor {
            if (key != null) staged[key] = null
            return this
        }
        override fun clear(): SharedPreferences.Editor {
            clearRequested = true
            staged.clear()
            return this
        }
        override fun commit(): Boolean {
            apply()
            return true
        }
        override fun apply() {
            synchronized(lock) {
                if (clearRequested) values.clear()
                staged.forEach { (k, v) ->
                    if (v == null) values.remove(k) else values[k] = v
                }
            }
            clearRequested = false
            staged.clear()
        }
    }
    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
}
