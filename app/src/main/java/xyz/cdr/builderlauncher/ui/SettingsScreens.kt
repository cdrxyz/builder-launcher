@file:OptIn(
    androidx.compose.foundation.ExperimentalFoundationApi::class,
    androidx.compose.ui.ExperimentalComposeUiApi::class,
)

package xyz.cdr.builderlauncher.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.AutofillNode
import androidx.compose.ui.autofill.AutofillType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalAutofill
import androidx.compose.ui.platform.LocalAutofillTree
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import xyz.cdr.builderlauncher.ai.AccessCheck
import xyz.cdr.builderlauncher.ai.AiPlatforms
import xyz.cdr.builderlauncher.ai.HermesUrls
import xyz.cdr.builderlauncher.ai.OAuthSpec
import xyz.cdr.builderlauncher.ai.ProviderAccess
import xyz.cdr.builderlauncher.ai.oauth.DevicePending
import xyz.cdr.builderlauncher.ai.oauth.OAuthService
import xyz.cdr.builderlauncher.ai.oauth.PkceSession
import xyz.cdr.builderlauncher.apps.InstalledApps
import xyz.cdr.builderlauncher.apps.LaunchableApp
import xyz.cdr.builderlauncher.backup.AccountAutofill
import xyz.cdr.builderlauncher.backup.AccountRefresh
import xyz.cdr.builderlauncher.backup.AccountSignup
import xyz.cdr.builderlauncher.backup.BackupFrequency
import xyz.cdr.builderlauncher.backup.BackupService
import xyz.cdr.builderlauncher.backup.S3Access
import xyz.cdr.builderlauncher.backup.S3Signer
import xyz.cdr.builderlauncher.calendar.CalendarRepository
import xyz.cdr.builderlauncher.calendar.CalendarSelection
import xyz.cdr.builderlauncher.calendar.DeviceCalendar
import xyz.cdr.builderlauncher.calendar.UpcomingEvents
import xyz.cdr.builderlauncher.clock.Clock
import xyz.cdr.builderlauncher.clock.ClockSound
import xyz.cdr.builderlauncher.clock.ClockSoundPlayer
import xyz.cdr.builderlauncher.data.AccentColor
import xyz.cdr.builderlauncher.data.AppIcons
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.ClockFace
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.KeyboardMode
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.data.SettingsRepository
import xyz.cdr.builderlauncher.data.UiTheme
import xyz.cdr.builderlauncher.data.UiTone
import xyz.cdr.builderlauncher.data.WeatherUnits
import xyz.cdr.builderlauncher.hub.HubAppSelection
import xyz.cdr.builderlauncher.hub.HubMessages
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.FieldRule
import xyz.cdr.builderlauncher.ui.theme.LocalTokens
import xyz.cdr.builderlauncher.ui.theme.MinimalSettingCard
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.ui.theme.ThemeChrome
import xyz.cdr.builderlauncher.ui.theme.ThemedChip
import xyz.cdr.builderlauncher.ui.theme.ThemedSectionLabel
import xyz.cdr.builderlauncher.ui.theme.ThemedSegmented
import xyz.cdr.builderlauncher.ui.theme.ThemedSettingsDivider
import xyz.cdr.builderlauncher.ui.theme.ThemedSettingsGroup
import xyz.cdr.builderlauncher.ui.theme.inputChrome
import xyz.cdr.builderlauncher.videos.VideoMedia
import xyz.cdr.builderlauncher.weather.WeatherPlace
import xyz.cdr.builderlauncher.weather.WeatherRepository

@Composable
internal fun SettingsPage(
    settings: BuilderSettings,
    hardware: Boolean,
    onBack: () -> Unit,
    onOpenAi: () -> Unit,
    onOpenBackup: () -> Unit,
    repo: SettingsRepository,
    weather: WeatherRepository,
    calendar: CalendarRepository,
    resumeEpoch: Int,
    onRequestHome: () -> Unit,
) {
    var calendarOpen by remember { mutableStateOf(false) }
    var hubAppsOpen by remember { mutableStateOf(false) }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var placeQuery by remember { mutableStateOf(settings.weatherPlace) }
    var suggestions by remember { mutableStateOf<List<WeatherPlace>>(emptyList()) }
    var accentDraft by remember { mutableStateOf(settings.accentHex) }
    LaunchedEffect(placeQuery, settings.weatherPlace, settings.weatherLat) {
        val q = placeQuery.trim()
        if (q.length < 2 || (q == settings.weatherPlace && settings.weatherLat != null)) {
            suggestions = emptyList()
            return@LaunchedEffect
        }
        kotlinx.coroutines.delay(280)
        suggestions = weather.suggest(q)
    }

    if (calendarOpen) {
        BackHandler { calendarOpen = false }
        CalendarSettingsPage(
            settings = settings,
            onBack = { calendarOpen = false },
            repo = repo,
            calendar = calendar,
            resumeEpoch = resumeEpoch,
        )
        return
    }

    if (hubAppsOpen) {
        BackHandler { hubAppsOpen = false }
        HubAppsSettingsPage(
            settings = settings,
            onBack = { hubAppsOpen = false },
            repo = repo,
            resumeEpoch = resumeEpoch,
        )
        return
    }

    val chrome = LocalTokens.current.chrome
    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            title = "settings",
            leading = { if (chrome == ThemeChrome.PLAIN) ScreenBack("<", onBack = onBack) },
            trailing = {
                if (chrome != ThemeChrome.PLAIN) {
                    Text(
                        if (chrome == ThemeChrome.IOS) "Done" else "home",
                        color = if (chrome == ThemeChrome.IOS) Accent else Dim,
                        modifier = Modifier.clickable { onBack() },
                    )
                }
            },
        )
        if (chrome == ThemeChrome.TUI) {
            Spacer(Modifier.height(16.dp))
            Text("Theme", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                UiTheme.entries.forEach { theme ->
                    Text(
                        theme.label,
                        color = if (settings.uiTheme == theme) Accent else Dim,
                        modifier = Modifier.clickable {
                            val tone = theme.defaultTone
                            val accent = theme.defaultAccentHex(tone)
                            accentDraft = accent
                            repo.update { it.copy(uiTheme = theme, uiTone = tone, accentHex = accent) }
                        },
                    )
                }
            }
            Text(
                settings.uiTheme.blurb,
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
            Text("Tone", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                UiTone.entries.forEach { tone ->
                    Text(
                        tone.label,
                        color = if (settings.uiTone == tone) Accent else Dim,
                        modifier = Modifier.clickable {
                            val accent = settings.uiTheme.defaultAccentHex(tone)
                            accentDraft = accent
                            repo.update { it.copy(uiTone = tone, accentHex = accent) }
                        },
                    )
                }
            }
            Text(
                if (settings.uiTone == UiTone.LIGHT) "Light surfaces." else "Dark surfaces.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
            AccentPicker(
                hex = settings.accentHex,
                onPick = { next ->
                    accentDraft = next
                    repo.update { it.copy(accentHex = next) }
                },
            )
            LabeledField("Hex", accentDraft, AccentColor.DEFAULT_HEX) {
                accentDraft = it
                if (AccentColor.parse(it) != null) {
                    repo.update { s -> s.copy(accentHex = AccentColor.normalize(it)) }
                }
            }
            Spacer(Modifier.height(16.dp))
            CaretLink(
                "… AI providers >",
                modifier = Modifier
                    .clickable { onOpenAi() }
                    .padding(vertical = 6.dp)
                    .fillMaxWidth(),
            )
            Text(
                AiPlatforms.of(settings.provider).label,
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
            Text("Keyboard", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                KeyboardMode.entries.forEach { mode ->
                    Text(
                        mode.name.lowercase(),
                        color = if (settings.keyboardMode == mode) Accent else Dim,
                        modifier = Modifier.clickable { repo.update { it.copy(keyboardMode = mode) } },
                    )
                }
            }
            Text(
                if (hardware) {
                    "Hardware keyboard detected — command bar sits at the bottom, above the keys."
                } else {
                    "Slab mode — software keyboard stays open under the command bar."
                },
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
            Text("Home apps", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                AppIcons.entries.forEach { style ->
                    Text(
                        style.name.lowercase(),
                        color = if (settings.appIcons == style) Accent else Dim,
                        modifier = Modifier.clickable { repo.update { it.copy(appIcons = style) } },
                    )
                }
            }
            Text(
                if (settings.appIcons == AppIcons.ICONS) {
                    "Pinned apps as grayscale icons. Home search shows grayscale icons."
                } else {
                    "Pinned apps and home search as names."
                },
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(vertical = 8.dp),
            ) {
                Text("Pin time", color = Dim, style = MaterialTheme.typography.bodyMedium)
                listOf(false to "off", true to "on").forEach { (on, label) ->
                    Text(
                        label,
                        color = if (settings.pinUsage == on) Accent else Dim,
                        modifier = Modifier.clickable { repo.update { it.copy(pinUsage = on) } },
                    )
                }
            }
            Text(
                "Minutes today. Names: 30m (17%) beside the pin. Icons: 30m then 17% under the icon. Green if productive, red if not.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
            Text(HomeTodos.HOME_SETTING, color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                HomeTodos.previewChoices().forEach { count ->
                    Text(
                        count.toString(),
                        color = if (settings.homeTodoCount == count) Accent else Dim,
                        modifier = Modifier.clickable { repo.update { it.copy(homeTodoCount = count) } },
                    )
                }
            }
            Text(
                HomeTodos.HOME_SETTING_BLURB,
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
        } else if (chrome == ThemeChrome.PLAIN) {
            ThemedSectionLabel("style")
            ThemedSettingsGroup {
                MinimalSettingCard {
                    Text("theme", color = Paper, style = MaterialTheme.typography.bodyLarge)
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        UiTheme.entries.forEach { theme ->
                            ThemedChip(
                                label = theme.label,
                                selected = settings.uiTheme == theme,
                                onClick = {
                                    val tone = theme.defaultTone
                                    val accent = theme.defaultAccentHex(tone)
                                    accentDraft = accent
                                    repo.update { it.copy(uiTheme = theme, uiTone = tone, accentHex = accent) }
                                },
                            )
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(settings.uiTheme.blurb, color = Dim, style = MaterialTheme.typography.bodyMedium)
                }
                MinimalSettingCard {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("tone", color = Paper, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            UiTone.entries.forEach { tone ->
                                ThemedChip(
                                    label = tone.label,
                                    selected = settings.uiTone == tone,
                                    onClick = {
                                        val accent = settings.uiTheme.defaultAccentHex(tone)
                                        accentDraft = accent
                                        repo.update { it.copy(uiTone = tone, accentHex = accent) }
                                    },
                                )
                            }
                        }
                    }
                }
                MinimalSettingCard {
                    AccentPicker(
                        hex = settings.accentHex,
                        onPick = { next ->
                            accentDraft = next
                            repo.update { it.copy(accentHex = next) }
                        },
                    )
                    LabeledField("Hex", accentDraft, AccentColor.DEFAULT_HEX) {
                        accentDraft = it
                        if (AccentColor.parse(it) != null) {
                            repo.update { s -> s.copy(accentHex = AccentColor.normalize(it)) }
                        }
                    }
                }
            }
            ThemedSectionLabel("general")
            ThemedSettingsGroup {
                MinimalSettingCard(modifier = Modifier.clickable { onOpenAi() }) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("ai providers", color = Paper, style = MaterialTheme.typography.bodyLarge)
                            Text(AiPlatforms.of(settings.provider).label, color = Dim, style = MaterialTheme.typography.bodyMedium)
                        }
                        Text("›", color = Dim, style = MaterialTheme.typography.titleLarge)
                    }
                }
                MinimalSettingCard {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("keyboard", color = Paper, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            KeyboardMode.entries.forEach { mode ->
                                ThemedChip(
                                    label = mode.name.lowercase(),
                                    selected = settings.keyboardMode == mode,
                                    onClick = { repo.update { it.copy(keyboardMode = mode) } },
                                )
                            }
                        }
                    }
                }
                MinimalSettingCard {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("home apps", color = Paper, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            AppIcons.entries.forEach { style ->
                                ThemedChip(
                                    label = style.name.lowercase(),
                                    selected = settings.appIcons == style,
                                    onClick = { repo.update { it.copy(appIcons = style) } },
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("pin time", color = Dim, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(false to "off", true to "on").forEach { (on, label) ->
                                ThemedChip(
                                    label = label,
                                    selected = settings.pinUsage == on,
                                    onClick = { repo.update { it.copy(pinUsage = on) } },
                                )
                            }
                        }
                    }
                }
                MinimalSettingCard {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("home tasks", color = Paper, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            HomeTodos.previewChoices().forEach { count ->
                                ThemedChip(
                                    label = count.toString(),
                                    selected = settings.homeTodoCount == count,
                                    onClick = { repo.update { it.copy(homeTodoCount = count) } },
                                )
                            }
                        }
                    }
                }
            }
        } else {
            ThemedSectionLabel("appearance")
            ThemedSettingsGroup {
                Text("Theme", color = Dim, style = MaterialTheme.typography.labelSmall)
                Spacer(Modifier.height(6.dp))
                ThemedSegmented(
                    labels = UiTheme.entries.map { it.label },
                    selected = UiTheme.entries.indexOf(settings.uiTheme).coerceAtLeast(0),
                    onSelect = { idx ->
                        val theme = UiTheme.entries[idx]
                        val tone = theme.defaultTone
                        val accent = theme.defaultAccentHex(tone)
                        accentDraft = accent
                        repo.update { it.copy(uiTheme = theme, uiTone = tone, accentHex = accent) }
                    },
                )
                Spacer(Modifier.height(6.dp))
                Text(settings.uiTheme.blurb, color = Dim, style = MaterialTheme.typography.bodyMedium)
                ThemedSettingsDivider()
                Text("Tone", color = Dim, style = MaterialTheme.typography.labelSmall)
                Spacer(Modifier.height(6.dp))
                ThemedSegmented(
                    labels = UiTone.entries.map { it.label },
                    selected = UiTone.entries.indexOf(settings.uiTone).coerceAtLeast(0),
                    onSelect = { idx ->
                        val tone = UiTone.entries[idx]
                        val accent = settings.uiTheme.defaultAccentHex(tone)
                        accentDraft = accent
                        repo.update { it.copy(uiTone = tone, accentHex = accent) }
                    },
                )
                ThemedSettingsDivider()
                AccentPicker(
                    hex = settings.accentHex,
                    onPick = { next ->
                        accentDraft = next
                        repo.update { it.copy(accentHex = next) }
                    },
                )
                LabeledField("Hex", accentDraft, AccentColor.DEFAULT_HEX) {
                    accentDraft = it
                    if (AccentColor.parse(it) != null) {
                        repo.update { s -> s.copy(accentHex = AccentColor.normalize(it)) }
                    }
                }
            }
            ThemedSectionLabel("general")
            ThemedSettingsGroup {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onOpenAi() }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("AI providers", color = Paper, style = MaterialTheme.typography.bodyLarge)
                        Text(AiPlatforms.of(settings.provider).label, color = Dim, style = MaterialTheme.typography.bodyMedium)
                    }
                    Text("›", color = Dim, style = MaterialTheme.typography.titleLarge)
                }
                ThemedSettingsDivider()
                Text("Keyboard", color = Dim, style = MaterialTheme.typography.labelSmall)
                Spacer(Modifier.height(6.dp))
                ThemedSegmented(
                    labels = KeyboardMode.entries.map { it.name.lowercase() },
                    selected = KeyboardMode.entries.indexOf(settings.keyboardMode).coerceAtLeast(0),
                    onSelect = { idx -> repo.update { it.copy(keyboardMode = KeyboardMode.entries[idx]) } },
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    if (hardware) {
                        "Hardware keyboard detected — command bar sits at the bottom, above the keys."
                    } else {
                        "Slab mode — software keyboard stays open under the command bar."
                    },
                    color = Dim,
                    style = MaterialTheme.typography.bodyMedium,
                )
                ThemedSettingsDivider()
                Text("Home apps", color = Dim, style = MaterialTheme.typography.labelSmall)
                Spacer(Modifier.height(6.dp))
                ThemedSegmented(
                    labels = AppIcons.entries.map { it.name.lowercase() },
                    selected = AppIcons.entries.indexOf(settings.appIcons).coerceAtLeast(0),
                    onSelect = { idx -> repo.update { it.copy(appIcons = AppIcons.entries[idx]) } },
                )
                Spacer(Modifier.height(8.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Pin time", color = Dim, style = MaterialTheme.typography.bodyMedium)
                    listOf(false to "off", true to "on").forEach { (on, label) ->
                        ThemedChip(
                            label = label,
                            selected = settings.pinUsage == on,
                            onClick = { repo.update { it.copy(pinUsage = on) } },
                        )
                    }
                }
                ThemedSettingsDivider()
                Text(HomeTodos.HOME_SETTING, color = Dim, style = MaterialTheme.typography.labelSmall)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HomeTodos.previewChoices().forEach { count ->
                        ThemedChip(
                            label = count.toString(),
                            selected = settings.homeTodoCount == count,
                            onClick = { repo.update { it.copy(homeTodoCount = count) } },
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(HomeTodos.HOME_SETTING_BLURB, color = Dim, style = MaterialTheme.typography.bodyMedium)
            }
        }
        Spacer(Modifier.height(16.dp))
        Text("Clock face", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            ClockFace.entries.forEach { face ->
                Text(
                    face.name.lowercase(),
                    color = if (settings.clockFace == face) Accent else Dim,
                    modifier = Modifier.clickable { repo.update { it.copy(clockFace = face) } },
                )
            }
        }
        Text(
            if (settings.clockFace == ClockFace.ANALOG) {
                "Analog clock in the center of home, with the time and date below."
            } else {
                "Digital time and date in the center of home."
            },
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        WeatherLocationField(
            query = placeQuery,
            locked = settings.weatherLat != null && placeQuery == settings.weatherPlace,
            suggestions = suggestions,
            onQuery = { next ->
                placeQuery = next
                if (next.isBlank()) {
                    repo.update { s -> s.copy(weatherPlace = "", weatherLat = null, weatherLon = null) }
                    suggestions = emptyList()
                } else if (settings.weatherLat != null && next != settings.weatherPlace) {
                    repo.update { s -> s.copy(weatherPlace = "", weatherLat = null, weatherLon = null) }
                }
            },
            onPick = { place ->
                placeQuery = place.label
                suggestions = emptyList()
                repo.update {
                    it.copy(
                        weatherPlace = place.label,
                        weatherLat = place.latitude,
                        weatherLon = place.longitude,
                    )
                }
                scope.launch { weather.refresh(force = true) }
            },
        )
        Spacer(Modifier.height(16.dp))
        Text("Weather units", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            WeatherUnits.entries.forEach { units ->
                Text(
                    units.name.lowercase(),
                    color = if (settings.weatherUnits == units) Accent else Dim,
                    modifier = Modifier.clickable { repo.update { it.copy(weatherUnits = units) } },
                )
            }
        }
        Text(
            if (settings.weatherUnits == WeatherUnits.IMPERIAL) {
                "Home weather in Fahrenheit."
            } else {
                "Home weather in Celsius."
            },
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        Text("Clock sound", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            ClockSound.entries.take(3).forEach { sound ->
                Text(
                    sound.label,
                    color = if (settings.clockSound == sound) Accent else Dim,
                    modifier = Modifier.clickable {
                        repo.update { it.copy(clockSound = sound) }
                        ClockSoundPlayer.preview(ctx, sound)
                    },
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(bottom = 8.dp)) {
            ClockSound.entries.drop(3).forEach { sound ->
                Text(
                    sound.label,
                    color = if (settings.clockSound == sound) Accent else Dim,
                    modifier = Modifier.clickable {
                        repo.update { it.copy(clockSound = sound) }
                        ClockSoundPlayer.preview(ctx, sound)
                    },
                )
            }
        }
        Text(
            "Tap a sound to hear it. Each tone loops 10 to 30 seconds.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        Text("Alarm volume", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            Clock.VOLUME_STEPS.forEach { step ->
                Text(
                    "$step",
                    color = if (Clock.volumePercent(settings.clockVolume) == step) Accent else Dim,
                    modifier = Modifier.clickable { repo.update { it.copy(clockVolume = step) } },
                )
            }
        }
        Text(
            "Alarms and timers fade in from silence over 10 seconds, up to this percent.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        CaretLink(
            "… calendar >",
            modifier = Modifier
                .clickable { calendarOpen = true }
                .padding(vertical = 6.dp)
                .fillMaxWidth(),
        )
        Text(
            if (calendar.hasPermission()) "Calendar access: granted" else "Calendar access: not granted",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        CaretLink(
            "… backup >",
            modifier = Modifier
                .clickable { onOpenBackup() }
                .padding(vertical = 6.dp)
                .fillMaxWidth(),
        )
        Text(
            "Last backup: ${BackupService.lastBackupLabel(settings.lastBackupAtEpochMs)}",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        if (settings.lastSyncError.isNotBlank()) {
            Text(
                BackupService.lastSyncErrorLabel(settings.lastSyncError, settings.lastSyncErrorAtEpochMs),
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        Spacer(Modifier.height(16.dp))
        CaretLink(
            "… hub apps >",
            modifier = Modifier
                .clickable { hubAppsOpen = true }
                .padding(vertical = 6.dp)
                .fillMaxWidth(),
        )
        Text(
            "Slack starts on, with Messages and the other messengers.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        Text("Videos", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(vertical = 8.dp),
        ) {
            Text("SponsorBlock", color = Dim, style = MaterialTheme.typography.bodyMedium)
            listOf(true to "on", false to "off").forEach { (on, label) ->
                Text(
                    label,
                    color = if (settings.sponsorBlockEnabled == on) Accent else Dim,
                    modifier = Modifier.clickable {
                        repo.setSponsorBlockEnabled(on)
                        VideoMedia.player?.setSponsorBlockEnabled(on)
                    },
                )
            }
        }
        Text(
            "Automatically skip sponsor, self-promo, intro, and outro segments.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(vertical = 8.dp),
        ) {
            Text("Captions", color = Dim, style = MaterialTheme.typography.bodyMedium)
            listOf(true to "on", false to "off").forEach { (on, label) ->
                Text(
                    label,
                    color = if (settings.captionsEnabled == on) Accent else Dim,
                    modifier = Modifier.clickable {
                        repo.setCaptionsEnabled(on)
                        VideoMedia.player?.setCaptionsEnabled(on)
                    },
                )
            }
        }
        Text(
            "Show closed captions by default when available.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(20.dp))
        Text(
            "Notification access (hub)",
            color = Paper,
            modifier = Modifier.clickable {
                ctx.startActivity(
                    android.content.Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            },
        )
        Spacer(Modifier.height(12.dp))
        Text(
            "Usage access",
            color = Paper,
            modifier = Modifier.clickable {
                ctx.startActivity(
                    android.content.Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            },
        )
        Spacer(Modifier.height(12.dp))
        Text(
            "Set as default home app",
            color = Paper,
            modifier = Modifier.clickable { onRequestHome() },
        )
        Spacer(Modifier.height(24.dp))
        Text("Tokens stay on the device. They are sent only as a Bearer token to the provider you chose.", color = Dim, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun CalendarHomeSync(
    calendar: CalendarRepository,
    settings: BuilderSettings,
    appsEpoch: Int,
) {
    val scope = rememberCoroutineScope()
    val selection = CalendarSelection(settings.calendarRestrict, settings.calendarIds)
    val selectionState = rememberUpdatedState(selection)
    DisposableEffect(calendar) {
        var job: Job? = null
        val stop = calendar.observe {
            job?.cancel()
            job = scope.launch {
                delay(400)
                calendar.refresh(selection = selectionState.value)
            }
        }
        onDispose {
            job?.cancel()
            stop()
        }
    }
    LaunchedEffect(appsEpoch, settings.calendarRestrict, settings.calendarIds) {
        calendar.refresh(selection = CalendarSelection(settings.calendarRestrict, settings.calendarIds))
    }
}

@Composable
internal fun CalendarSettingsPage(
    settings: BuilderSettings,
    onBack: () -> Unit,
    repo: SettingsRepository,
    calendar: CalendarRepository,
    resumeEpoch: Int,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val upcoming by calendar.current.collectAsState()
    var granted by remember { mutableStateOf(calendar.hasPermission()) }
    var listed by remember { mutableStateOf<List<DeviceCalendar>>(emptyList()) }
    val selection = CalendarSelection(settings.calendarRestrict, settings.calendarIds)
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        granted = calendar.hasPermission()
        scope.launch {
            listed = calendar.calendars()
            calendar.refresh(selection = selection)
        }
    }
    LaunchedEffect(resumeEpoch, settings.calendarRestrict, settings.calendarIds) {
        granted = calendar.hasPermission()
        listed = calendar.calendars()
        calendar.refresh(selection = CalendarSelection(settings.calendarRestrict, settings.calendarIds))
    }
    val event = upcoming
    val homeLine = when {
        !granted -> "Home next event stays hidden until access is granted."
        event == null -> "Home: no upcoming event in the next 14 days."
        else -> "Home: ${UpcomingEvents.line(event, System.currentTimeMillis())}"
    }

    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            title = "calendar",
            leading = { ScreenBack(onBack = onBack) },
        )
        Spacer(Modifier.height(16.dp))
        Text(
            "Choose which calendars feed the next event under the home clock. Unchecked calendars stay off home even if they are on in the system calendar app.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(16.dp))
        Text(
            if (granted) "Calendar access: granted" else "Calendar access: not granted",
            color = if (granted) Accent else Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        if (!granted) {
            Text(
                "Grant calendar access",
                color = Paper,
                modifier = Modifier
                    .clickable { permissionLauncher.launch(Manifest.permission.READ_CALENDAR) }
                    .padding(vertical = 8.dp),
            )
            Text(
                "Open Android settings",
                color = Paper,
                modifier = Modifier
                    .clickable {
                        runCatching { ctx.startActivity(calendar.appSettingsIntent()) }
                    }
                    .padding(vertical = 8.dp),
            )
        }
        Spacer(Modifier.height(8.dp))
        Text(homeLine, color = Dim, style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.height(16.dp))
        Text("Include on home", color = Dim, style = MaterialTheme.typography.labelSmall)
        if (!granted) {
            Text(
                "Grant access to list calendars on this phone.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        } else if (listed.isEmpty()) {
            Text(
                "No calendars on this phone.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        } else {
            listed.forEach { item ->
                val on = selection.checked(item)
                Text(
                    if (on) "[x] ${item.name}" else "[ ] ${item.name}",
                    color = Paper,
                    modifier = Modifier
                        .clickable {
                            val next = selection.toggle(item.id, listed)
                            repo.update { it.copy(calendarRestrict = next.restrict, calendarIds = next.ids) }
                            scope.launch { calendar.refresh(selection = next) }
                        }
                        .padding(top = 8.dp),
                )
                if (item.account.isNotBlank() && item.account != item.name) {
                    Text(
                        item.account,
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        }
    }
}

@Composable
internal fun HubAppsSettingsPage(
    settings: BuilderSettings,
    onBack: () -> Unit,
    repo: SettingsRepository,
    resumeEpoch: Int,
) {
    val ctx = LocalContext.current
    var filter by remember { mutableStateOf("") }
    var installed by remember { mutableStateOf<List<LaunchableApp>?>(null) }
    LaunchedEffect(resumeEpoch) {
        installed = withContext(Dispatchers.IO) { InstalledApps(ctx).all() }
            .distinctBy { it.packageName.lowercase() }
            .sortedWith(
                compareByDescending<LaunchableApp> { HubMessages.isKnownMessenger(it.packageName) }
                    .thenBy { it.label.lowercase() },
            )
    }
    val selection = HubAppSelection(settings.hubRestrict, settings.hubPackages)
    val query = filter.trim().lowercase()
    val loaded = installed.orEmpty()
    val shown = if (query.isEmpty()) {
        loaded
    } else {
        loaded.filter {
            it.label.lowercase().contains(query) || it.packageName.lowercase().contains(query)
        }
    }
    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            title = "hub apps",
            leading = { ScreenBack(onBack = onBack) },
        )
        Spacer(Modifier.height(16.dp))
        Text(
            "Choose which apps feed the hub. Slack starts on, with Messages and the other messengers. Unchecked apps stay out, even if Android marks the notification as a message.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        LabeledField(
            label = "Filter",
            value = filter,
            placeholder = "app name",
            onChange = { filter = it },
        )
        Spacer(Modifier.height(16.dp))
        Text("Include in hub", color = Dim, style = MaterialTheme.typography.labelSmall)
        val apps = installed
        if (apps == null) {
            Text(
                "Loading apps.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        } else if (apps.isEmpty()) {
            Text(
                "No other apps on this phone.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        } else if (shown.isEmpty()) {
            Text(
                "No app matches.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        } else {
            shown.forEach { app ->
                val on = selection.checked(app.packageName)
                Text(
                    if (on) "[x] ${app.label}" else "[ ] ${app.label}",
                    color = Paper,
                    modifier = Modifier
                        .clickable {
                            val next = selection.toggle(app.packageName, loaded.map { it.packageName })
                            repo.update { it.copy(hubRestrict = next.restrict, hubPackages = next.packages) }
                        }
                        .padding(top = 8.dp),
                )
            }
        }
    }
}

@Composable
internal fun BackupSettingsPage(
    settings: BuilderSettings,
    onBack: () -> Unit,
    repo: SettingsRepository,
    backup: BackupService,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var s3Endpoint by remember { mutableStateOf(settings.s3Endpoint) }
    var s3Bucket by remember { mutableStateOf(settings.s3Bucket) }
    var s3Access by remember { mutableStateOf(settings.s3AccessKey) }
    var s3Secret by remember { mutableStateOf(settings.s3SecretKey) }
    var s3Encryption by remember { mutableStateOf(settings.s3EncryptionKey) }
    var accountEmail by remember { mutableStateOf(settings.accountEmail) }
    var accountPassword by remember { mutableStateOf("") }
    var signupCode by remember { mutableStateOf("") }
    var recoveryKeyShown by remember { mutableStateOf("") }
    var showRecoveryReminder by remember { mutableStateOf(false) }
    var showRecoveryForm by remember { mutableStateOf(false) }
    var recoveryKeyInput by remember { mutableStateOf("") }
    var recoveryNewPassword by remember { mutableStateOf("") }
    var unlockPassword by remember { mutableStateOf("") }
    var pendingUpgrade by remember { mutableStateOf<BackupService.PendingE2eeUpgrade?>(null) }
    var upgradeBackupSaved by remember { mutableStateOf(false) }
    var upgradeRecoveryCopied by remember { mutableStateOf(false) }
    var backupMsg by remember { mutableStateOf<String?>(null) }
    var backupBusy by remember { mutableStateOf(false) }
    var confirmRestore by remember { mutableStateOf(false) }
    val saveUpgradeBackupLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json"),
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        backupBusy = true
        scope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val jsonText = backup.exportBackupJsonText()
                    ctx.contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(jsonText.toByteArray(Charsets.UTF_8))
                        out.flush()
                    } ?: error("Could not open file to save backup.")
                }
            }.fold(
                onSuccess = {
                    upgradeBackupSaved = true
                    backupMsg = "Backup JSON saved."
                },
                onFailure = {
                    backupMsg = it.message ?: "Could not save backup JSON."
                },
            )
            backupBusy = false
        }
    }
    var s3Probe by remember { mutableStateOf<S3Access>(S3Access.Idle) }
    LaunchedEffect(settings.s3Endpoint, settings.s3Bucket, settings.s3AccessKey, settings.s3SecretKey, settings.s3EncryptionKey) {
        if (!S3Signer.credentialsReady(settings.s3Endpoint, settings.s3Bucket, settings.s3AccessKey, settings.s3SecretKey)) {
            s3Probe = S3Access.Idle
            return@LaunchedEffect
        }
        s3Probe = S3Access.Testing
        delay(700)
        s3Probe = withContext(Dispatchers.IO) { backup.probe() }
    }

    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            title = "backup",
            leading = { ScreenBack(onBack = onBack) },
        )
        Spacer(Modifier.height(16.dp))
        Text(
            "Builder account (recommended). Same email and password on the phone and builder.cdr.xyz. Sign-in merges this phone with the account. It does not replace either side. OAuth tokens travel only when Include AI credentials is on.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        if (settings.accountToken.isNotBlank()) {
            val isE2ee = settings.accountAuthVersion >= 2
            val unlocked = settings.accountVaultKey.isNotBlank()
            val badge = when {
                isE2ee && unlocked -> " · E2EE"
                isE2ee -> " · locked"
                else -> ""
            }
            Text(
                "Signed in as ${settings.accountEmail}$badge",
                color = Accent,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(top = 8.dp, bottom = 4.dp),
            )
            Text(
                when {
                    isE2ee && unlocked && settings.accountHasRecoveryKey ->
                        "Private vault is end-to-end encrypted. Recovery key is set."
                    isE2ee && unlocked ->
                        "Private vault is end-to-end encrypted. Generate a recovery key in case you forget your password."
                    isE2ee ->
                        "Private vault is end-to-end encrypted. Enter your password to unlock on this phone."
                    else ->
                        "Update your other devices first, then enter your password to enable end-to-end vault encryption."
                },
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(bottom = 8.dp),
            )
            if (showRecoveryReminder && recoveryKeyShown.isBlank() && !settings.accountHasRecoveryKey) {
                Text(
                    "Your private vault is now end-to-end encrypted. Save a recovery key — forgotten passwords cannot be reset without it.",
                    color = Accent,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text(
                        "Generate recovery key",
                        color = if (backupBusy) Dim else Paper,
                        modifier = Modifier
                            .clickable(enabled = !backupBusy) {
                                backupBusy = true
                                scope.launch {
                                    runCatching { withContext(Dispatchers.IO) { backup.generateRecoveryKey() } }.fold(
                                        onSuccess = { key ->
                                            showRecoveryReminder = false
                                            recoveryKeyShown = key
                                            backupMsg = "Recovery key created. Save it somewhere safe."
                                        },
                                        onFailure = {
                                            backupMsg = it.message ?: "Could not create recovery key"
                                        },
                                    )
                                    backupBusy = false
                                }
                            }
                            .padding(vertical = 6.dp),
                    )
                    Text(
                        "Later",
                        color = Dim,
                        modifier = Modifier
                            .clickable { showRecoveryReminder = false }
                            .padding(vertical = 6.dp),
                    )
                }
            }
            if (recoveryKeyShown.isNotBlank()) {
                Text(
                    "Save this recovery key now (shown once):",
                    color = Accent,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    recoveryKeyShown,
                    color = Paper,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.padding(vertical = 6.dp),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text(
                        "Copy key",
                        color = Accent,
                        modifier = Modifier
                            .clickable {
                                val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                                cm?.setPrimaryClip(android.content.ClipData.newPlainText("Recovery key", recoveryKeyShown))
                                backupMsg = "Recovery key copied."
                            }
                            .padding(vertical = 6.dp),
                    )
                    Text(
                        "Done",
                        color = Dim,
                        modifier = Modifier
                            .clickable { recoveryKeyShown = "" }
                            .padding(vertical = 6.dp),
                    )
                }
            }
            if (isE2ee && unlocked) {
                Text(
                    if (settings.accountHasRecoveryKey) "Rotate recovery key" else "Generate recovery key",
                    color = if (backupBusy) Dim else Paper,
                    modifier = Modifier
                        .clickable(enabled = !backupBusy) {
                            backupBusy = true
                            scope.launch {
                                runCatching { withContext(Dispatchers.IO) { backup.generateRecoveryKey() } }.fold(
                                    onSuccess = { key ->
                                        showRecoveryReminder = false
                                        recoveryKeyShown = key
                                        backupMsg = "Recovery key created. Save it somewhere safe."
                                    },
                                    onFailure = {
                                        backupMsg = it.message ?: "Could not create recovery key"
                                    },
                                )
                                backupBusy = false
                            }
                        }
                        .padding(vertical = 8.dp),
                )
            } else if (isE2ee) {
                LabeledField(
                    "Password",
                    unlockPassword,
                    "8+ characters",
                    keyboardType = KeyboardType.Password,
                    password = true,
                ) { unlockPassword = it }
                Text(
                    "Unlock vault",
                    color = if (backupBusy) Dim else Accent,
                    modifier = Modifier
                        .clickable(enabled = !backupBusy) {
                            backupBusy = true
                            scope.launch {
                                backupMsg = runCatching {
                                    withContext(Dispatchers.IO) {
                                        val msg = backup.unlockOrUpgrade(unlockPassword)
                                        val merged = backup.mergeAccount()
                                        "$msg. $merged"
                                    }
                                }.getOrElse { it.message ?: "Unlock failed" }
                                unlockPassword = ""
                                backupBusy = false
                            }
                        }
                        .padding(vertical = 8.dp),
                )
            } else {
                val upg = pendingUpgrade
                if (upg == null) {
                    Text(
                        "Enable E2EE",
                        color = if (backupBusy) Dim else Accent,
                        modifier = Modifier
                            .clickable(enabled = !backupBusy) {
                                pendingUpgrade = backup.prepareE2eeUpgrade()
                                upgradeBackupSaved = false
                                upgradeRecoveryCopied = false
                            }
                            .padding(vertical = 8.dp),
                    )
                } else {
                    Text(
                        "Complete both steps below before enabling end-to-end vault encryption:",
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(top = 6.dp, bottom = 4.dp),
                    )
                    Text(
                        "${if (upgradeBackupSaved) "[x]" else "[ ]"} 1. Save a backup JSON copy of your vault",
                        color = Paper,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(
                        if (upgradeBackupSaved) "Save backup JSON again" else "Save backup JSON",
                        color = if (backupBusy) Dim else Accent,
                        modifier = Modifier
                            .clickable(enabled = !backupBusy) {
                                saveUpgradeBackupLauncher.launch("builder-launcher-backup.json")
                            }
                            .padding(vertical = 6.dp),
                    )
                    Text(
                        "${if (upgradeRecoveryCopied) "[x]" else "[ ]"} 2. Copy and save your recovery key (passwords cannot be reset without it)",
                        color = Paper,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                    Text(
                        upg.recoveryKey,
                        color = Paper,
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.padding(vertical = 4.dp),
                    )
                    Text(
                        if (upgradeRecoveryCopied) "Copy recovery key again" else "Copy recovery key",
                        color = if (backupBusy) Dim else Accent,
                        modifier = Modifier
                            .clickable(enabled = !backupBusy) {
                                val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                                cm?.setPrimaryClip(android.content.ClipData.newPlainText("Recovery key", upg.recoveryKey))
                                upgradeRecoveryCopied = true
                                backupMsg = "Recovery key copied. Store it somewhere safe."
                            }
                            .padding(vertical = 6.dp),
                    )
                    LabeledField(
                        "Password",
                        unlockPassword,
                        "8+ characters",
                        keyboardType = KeyboardType.Password,
                        password = true,
                    ) { unlockPassword = it }
                    val canConfirm = !backupBusy && upgradeBackupSaved && upgradeRecoveryCopied
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        Text(
                            "Confirm & enable E2EE",
                            color = if (canConfirm) Accent else Dim,
                            modifier = Modifier
                                .clickable(enabled = canConfirm) {
                                    backupBusy = true
                                    scope.launch {
                                        backupMsg = runCatching {
                                            withContext(Dispatchers.IO) {
                                                val msg = backup.completeE2eeUpgrade(unlockPassword, upg)
                                                val merged = backup.mergeAccount()
                                                "$msg. $merged"
                                            }
                                        }.fold(
                                            onSuccess = {
                                                pendingUpgrade = null
                                                upgradeBackupSaved = false
                                                upgradeRecoveryCopied = false
                                                unlockPassword = ""
                                                it
                                            },
                                            onFailure = { it.message ?: "Upgrade failed" },
                                        )
                                        backupBusy = false
                                    }
                                }
                                .padding(vertical = 8.dp),
                        )
                        Text(
                            "Cancel",
                            color = Dim,
                            modifier = Modifier
                                .clickable(enabled = !backupBusy) {
                                    pendingUpgrade = null
                                    upgradeBackupSaved = false
                                    upgradeRecoveryCopied = false
                                    unlockPassword = ""
                                }
                                .padding(vertical = 8.dp),
                        )
                    }
                }
            }
            Text(
                "Sign out",
                color = Paper,
                modifier = Modifier
                    .clickable(enabled = !backupBusy) {
                        backupBusy = true
                        scope.launch {
                            recoveryKeyShown = ""
                            showRecoveryReminder = false
                            pendingUpgrade = null
                            upgradeBackupSaved = false
                            upgradeRecoveryCopied = false
                            backupMsg = runCatching { withContext(Dispatchers.IO) { backup.logout() } }
                                .getOrElse { it.message ?: "Sign out failed" }
                            backupBusy = false
                        }
                    }
                    .padding(vertical = 8.dp),
            )
        }
        if (AccountRefresh.showsSignIn(settings.accountEmail, settings.accountToken)) {
            val emailFocus = remember { FocusRequester() }
            LaunchedEffect(Unit) { emailFocus.requestFocus() }
            LabeledField(
                "Email",
                accountEmail,
                "you@example.com",
                keyboardType = KeyboardType.Email,
                autofillTypes = AccountAutofill.emailTypes,
                focusRequester = emailFocus,
            ) { accountEmail = it }
            LabeledField(
                "Password",
                accountPassword,
                "8+ characters",
                keyboardType = KeyboardType.Password,
                password = true,
                autofillTypes = AccountAutofill.passwordTypes,
            ) { accountPassword = it }
            LabeledField(
                "Code",
                signupCode,
                "invite code",
            ) { signupCode = it }
            if (AccountSignup.opens(signupCode)) {
                Text(
                    "Create account",
                    color = if (backupBusy) Dim else Paper,
                    modifier = Modifier
                        .clickable(enabled = !backupBusy) {
                            backupBusy = true
                            scope.launch {
                                backupMsg = runCatching {
                                    withContext(Dispatchers.IO) {
                                        val created = backup.signup(accountEmail, accountPassword, signupCode)
                                        val merged = backup.mergeAccount()
                                        backup.hydrateMedia()
                                        "$created. $merged"
                                    }
                                }.fold(
                                    onSuccess = {
                                        AccountAutofill.commit(ctx)
                                        showRecoveryReminder = true
                                        it
                                    },
                                    onFailure = {
                                        AccountAutofill.cancel(ctx)
                                        it.message ?: "Could not create the account."
                                    },
                                )
                                accountPassword = ""
                                backupBusy = false
                            }
                        }
                        .padding(vertical = 8.dp),
                )
            } else {
                Text(
                    "Join waitlist",
                    color = if (backupBusy) Dim else Paper,
                    modifier = Modifier
                        .clickable(enabled = !backupBusy) {
                            backupBusy = true
                            scope.launch {
                                backupMsg = runCatching {
                                    withContext(Dispatchers.IO) { backup.joinWaitlist(accountEmail) }
                                }.getOrElse { it.message ?: "Could not join the waitlist." }
                                backupBusy = false
                            }
                        }
                        .padding(vertical = 8.dp),
                )
            }
            Text(
                "Sign in",
                color = if (backupBusy) Dim else Paper,
                modifier = Modifier
                    .clickable(enabled = !backupBusy) {
                        backupBusy = true
                        scope.launch {
                            backupMsg = runCatching {
                                withContext(Dispatchers.IO) {
                                    val signed = backup.login(accountEmail, accountPassword)
                                    val merged = backup.mergeAccount()
                                    backup.hydrateMedia()
                                    "$signed. $merged"
                                }
                            }.fold(
                                onSuccess = {
                                    AccountAutofill.commit(ctx)
                                    it
                                },
                                onFailure = {
                                    AccountAutofill.cancel(ctx)
                                    it.message ?: "Sign in failed"
                                },
                            )
                            accountPassword = ""
                            backupBusy = false
                        }
                    }
                    .padding(vertical = 8.dp),
            )
            Text(
                if (showRecoveryForm) "Hide recovery" else "Recover with recovery key",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier
                    .clickable { showRecoveryForm = !showRecoveryForm }
                    .padding(vertical = 8.dp),
            )
            if (showRecoveryForm) {
                LabeledField("Recovery key", recoveryKeyInput, "XXXX-XXXX-…") { recoveryKeyInput = it }
                LabeledField(
                    "New password",
                    recoveryNewPassword,
                    "8+ characters",
                    keyboardType = KeyboardType.Password,
                    password = true,
                ) { recoveryNewPassword = it }
                Text(
                    "Recover account",
                    color = if (backupBusy) Dim else Accent,
                    modifier = Modifier
                        .clickable(enabled = !backupBusy) {
                            backupBusy = true
                            scope.launch {
                                backupMsg = runCatching {
                                    withContext(Dispatchers.IO) {
                                        val msg = backup.recoverWithKey(accountEmail, recoveryKeyInput, recoveryNewPassword)
                                        val merged = backup.mergeAccount()
                                        backup.hydrateMedia()
                                        "$msg. $merged"
                                    }
                                }.getOrElse { it.message ?: "Recovery failed" }
                                recoveryKeyInput = ""
                                recoveryNewPassword = ""
                                backupBusy = false
                            }
                        }
                        .padding(vertical = 8.dp),
                )
            }
        }
        Spacer(Modifier.height(16.dp))
        Text(
            "S3 backup (optional). Use this only if you want your own bucket instead of a Builder account.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        LabeledField("Endpoint", s3Endpoint, "https://ACCOUNT.r2.cloudflarestorage.com") {
            s3Endpoint = it
            repo.update { s -> s.copy(s3Endpoint = it.trim()) }
        }
        LabeledField("Bucket", s3Bucket, "bucket") {
            s3Bucket = it
            repo.update { s -> s.copy(s3Bucket = it.trim()) }
        }
        LabeledField("Access key", s3Access, "access key id") {
            s3Access = it
            repo.update { s -> s.copy(s3AccessKey = it.trim()) }
        }
        LabeledField(
            "Secret key",
            s3Secret,
            "secret access key",
            keyboardType = KeyboardType.Password,
            password = true,
        ) {
            s3Secret = it
            repo.update { s -> s.copy(s3SecretKey = it) }
        }
        Spacer(Modifier.height(8.dp))
        when (val result = s3Probe) {
            S3Access.Idle -> Text(
                "Set endpoint, bucket, and keys to test S3.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            S3Access.Testing -> Text("Testing S3 access…", color = Dim, style = MaterialTheme.typography.bodyMedium)
            is S3Access.Done -> Text(
                result.line,
                color = if (result.ok) Accent else Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        LabeledField(
            "Encryption key",
            s3Encryption,
            "passphrase",
            keyboardType = KeyboardType.Password,
            password = true,
        ) {
            s3Encryption = it
            repo.update { s -> s.copy(s3EncryptionKey = it) }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            if (settings.backupIncludeAiCredentials) "[x] Include AI credentials" else "[ ] Include AI credentials",
            color = Paper,
            modifier = Modifier
                .clickable {
                    repo.update { it.copy(backupIncludeAiCredentials = !it.backupIncludeAiCredentials) }
                }
                .padding(vertical = 8.dp),
        )
        Text(
            if (settings.backupIncludeAiCredentials) {
                "On. The current provider API key and OAuth tokens are included in Builder account sync, S3 backups, and the JSON share so the web app can use the same ?. Do not enable unless you understand the risk."
            } else {
                "Off. API keys stay out of Builder account sync, S3 backups, and the JSON share."
            },
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(8.dp))
        Text("Frequency", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            BackupFrequency.entries.forEach { item ->
                Text(
                    item.label,
                    color = if (settings.backupFrequency == item) Accent else Dim,
                    modifier = Modifier.clickable { repo.update { it.copy(backupFrequency = item) } },
                )
            }
        }
        Text(
            settings.backupFrequency.hint,
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            if (settings.accountToken.isNotBlank()) "Sync now" else "Backup now",
            color = if (backupBusy) Dim else Paper,
            modifier = Modifier
                .clickable(enabled = !backupBusy) {
                    backupBusy = true
                    confirmRestore = false
                    backupMsg = "Uploading…"
                    scope.launch {
                        backupMsg = runCatching {
                            withContext(Dispatchers.IO) {
                                val msg = backup.upload()
                                backup.hydrateMedia()
                                msg
                            }
                        }.getOrElse { it.message ?: "Backup failed" }
                        backupBusy = false
                    }
                }
                .padding(vertical = 8.dp),
        )
        Text(
            "Restore from account".takeIf { settings.accountToken.isNotBlank() } ?: "Restore from S3",
            color = if (backupBusy) Dim else Paper,
            modifier = Modifier
                .clickable(enabled = !backupBusy) { confirmRestore = true }
                .padding(vertical = 8.dp),
        )
        if (confirmRestore) {
            AlertDialog(
                onDismissRequest = { confirmRestore = false },
                containerColor = LocalTokens.current.card,
                titleContentColor = Paper,
                textContentColor = Dim,
                title = { Text("Overwrite local data?", color = Paper) },
                text = { Text(BackupService.OVERWRITE_WARNING, color = Dim) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            confirmRestore = false
                            backupBusy = true
                            backupMsg = "Restoring…"
                            scope.launch {
                                backupMsg = runCatching {
                                    withContext(Dispatchers.IO) {
                                        val msg = backup.restore()
                                        backup.hydrateMedia()
                                        msg
                                    }
                                }.getOrElse { it.message ?: "Restore failed" }
                                backupBusy = false
                            }
                        },
                    ) {
                        Text("Overwrite", color = Accent)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { confirmRestore = false }) {
                        Text("Cancel", color = Dim)
                    }
                },
            )
        }
        Text(
            "Share unencrypted JSON",
            color = Paper,
            modifier = Modifier
                .clickable(enabled = !backupBusy) {
                    confirmRestore = false
                    backupBusy = true
                    scope.launch {
                        runCatching {
                            val chooser = withContext(Dispatchers.IO) { backup.buildUnencryptedShareIntent() }
                            ctx.startActivity(chooser)
                        }.onFailure { backupMsg = it.message ?: "Share failed" }
                        backupBusy = false
                    }
                }
                .padding(vertical = 8.dp),
        )
        Text(
            "Last backup: ${BackupService.lastBackupLabel(settings.lastBackupAtEpochMs)}",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        if (settings.lastSyncError.isNotBlank()) {
            Text(
                BackupService.lastSyncErrorLabel(settings.lastSyncError, settings.lastSyncErrorAtEpochMs),
                color = Paper,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        backupMsg?.let {
            Text(it, color = Dim, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp))
        }
    }
}

@Composable
internal fun AiProvidersPage(
    settings: BuilderSettings,
    onBack: () -> Unit,
    repo: SettingsRepository,
    oauth: OAuthService,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val platform = AiPlatforms.of(settings.provider)
    val accessClient = remember { ProviderAccess(repo, oauth) }
    var baseUrl by remember { mutableStateOf(settings.hermesBaseUrl) }
    var webUrl by remember { mutableStateOf(settings.hermesWebUrl) }
    var key by remember { mutableStateOf(settings.apiKey) }
    var model by remember { mutableStateOf(settings.model) }
    var paste by remember { mutableStateOf("") }
    var oauthMsg by remember { mutableStateOf<String?>(null) }
    var pending by remember { mutableStateOf<DevicePending?>(null) }
    var pkce by remember { mutableStateOf<PkceSession?>(null) }
    var pollJob by remember { mutableStateOf<Job?>(null) }
    var access by remember { mutableStateOf<AccessCheck>(AccessCheck.Testing) }
    LaunchedEffect(settings.provider, settings.hermesBaseUrl, settings.hermesWebUrl, settings.apiKey, settings.model) {
        baseUrl = settings.hermesBaseUrl
        webUrl = settings.hermesWebUrl
        key = settings.apiKey
        model = settings.model
    }
    LaunchedEffect(
        settings.provider,
        settings.hermesBaseUrl,
        settings.hermesWebUrl,
        settings.apiKey,
        settings.model,
        settings.oauthAccess,
        settings.oauthRefresh,
    ) {
        access = AccessCheck.Testing
        delay(700)
        access = accessClient.check(settings)
    }

    fun cancelAuth() {
        pollJob?.cancel()
        pollJob = null
        pending = null
        pkce = null
        oauthMsg = null
    }

    fun openHttps(url: String) {
        try {
            ctx.startActivity(
                android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(url))
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (_: ActivityNotFoundException) {
            oauthMsg = "No browser app available."
        }
    }

    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            title = "ai",
            leading = { ScreenBack(onBack = onBack) },
        )
        Spacer(Modifier.height(16.dp))
        Text("Provider", color = Dim, style = MaterialTheme.typography.labelSmall)
        Spacer(Modifier.height(8.dp))
        AiPlatforms.all.chunked(2).forEach { row ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
            ) {
                row.forEach { item ->
                    Text(
                        item.label,
                        color = if (settings.provider == item.provider) Accent else Dim,
                        modifier = Modifier
                            .weight(1f)
                            .clickable {
                                cancelAuth()
                                repo.setProvider(item.provider)
                            },
                    )
                }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        Spacer(Modifier.height(8.dp))
        if (settings.provider == LlmProvider.HERMES) {
            LabeledField(
                "Web UI URL",
                webUrl,
                HermesUrls.DEFAULT_WEBUI,
            ) {
                webUrl = it
                repo.update { s -> s.copy(hermesWebUrl = it) }
            }
        } else if (platform.needsBaseUrl) {
            LabeledField(
                "Base URL",
                baseUrl,
                platform.defaultLocalBase ?: HermesUrls.DEFAULT_API,
            ) {
                baseUrl = it
                repo.update { s -> s.copy(hermesBaseUrl = it) }
            }
        }
        if (settings.provider == LlmProvider.HERMES) {
            Text("Open question in", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                Text(
                    "web ui",
                    color = if (!settings.hermesOpenInHermex) Accent else Dim,
                    modifier = Modifier.clickable {
                        repo.update { it.copy(hermesOpenInHermex = false) }
                    },
                )
                Text(
                    "hermex",
                    color = if (settings.hermesOpenInHermex) Accent else Dim,
                    modifier = Modifier.clickable {
                        repo.update { it.copy(hermesOpenInHermex = true) }
                    },
                )
            }
            Text(
                if (settings.hermesOpenInHermex) {
                    "The Hermes mark shares the question into Hermex. If Hermex is not installed it opens your Web UI."
                } else {
                    "The Hermes mark opens your Web UI in the browser."
                },
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(8.dp))
        }
        if (!platform.needsBaseUrl) {
            Text(
                "${platform.apiBase} — sign in or paste an API key. Used only for ? questions.",
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(8.dp))
        }
        OauthBlock(
            settings = settings,
            platformLabel = platform.label,
            spec = platform.oauth,
            pending = pending,
            pkce = pkce,
            paste = paste,
            message = oauthMsg,
            onPaste = { paste = it },
            onSignIn = {
                val spec = platform.oauth ?: return@OauthBlock
                oauthMsg = null
                pollJob?.cancel()
                pollJob = scope.launch {
                    try {
                        when (spec) {
                            is OAuthSpec.Device -> {
                                val existing = pending
                                val next = if (existing != null) {
                                    existing
                                } else {
                                    oauth.beginDevice(settings.provider).also { started ->
                                        pending = started
                                        pkce = null
                                        oauth.browserUrl(started, settings.provider)?.let { openHttps(it) }
                                    }
                                }
                                oauth.pollUntilAuthorized(settings.provider, next)
                                pending = null
                                oauthMsg = "Signed in"
                            }
                            is OAuthSpec.PkcePaste -> {
                                val session = oauth.beginPkce(settings.provider)
                                pkce = session
                                pending = null
                                openHttps(session.authorizeUrl)
                                oauthMsg = "Authorize, then paste the code or callback URL."
                            }
                        }
                    } catch (_: CancellationException) {
                    } catch (e: Exception) {
                        oauthMsg = e.message ?: "Sign-in failed"
                        pending = null
                    }
                }
            },
            onCompletePaste = {
                val session = pkce ?: return@OauthBlock
                scope.launch {
                    try {
                        oauth.completePkce(settings.provider, session, paste)
                        pkce = null
                        paste = ""
                        oauthMsg = "Signed in"
                    } catch (e: Exception) {
                        oauthMsg = e.message ?: "Could not finish sign-in"
                    }
                }
            },
            onSignOut = {
                cancelAuth()
                oauth.signOut()
                oauthMsg = "Signed out"
            },
        )
        LabeledField(
            if (settings.provider == LlmProvider.HERMES) {
                "Web UI password (stored on device)"
            } else {
                "API key (stored on device)"
            },
            key,
            if (settings.provider == LlmProvider.HERMES) {
                "optional if the instance is open"
            } else if (platform.keyOptional) {
                "optional"
            } else {
                "optional if signed in"
            },
            keyboardType = KeyboardType.Password,
            password = true,
        ) {
            key = it
            repo.update { s -> s.copy(apiKey = it) }
        }
        LabeledField("Model", model, platform.defaultModel) {
            model = it
            repo.update { s -> s.copy(model = it) }
        }
        Spacer(Modifier.height(12.dp))
        when (val result = access) {
            AccessCheck.Testing -> Text("Testing access…", color = Dim, style = MaterialTheme.typography.bodyMedium)
            is AccessCheck.Done -> Text(
                result.line,
                color = if (result.ok) Accent else Dim,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        Spacer(Modifier.height(24.dp))
        Text(
            "Each provider keeps its own sign-in. Tokens stay on the device and are sent only as a Bearer token.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
internal fun OauthBlock(
    settings: BuilderSettings,
    platformLabel: String,
    spec: OAuthSpec?,
    pending: DevicePending?,
    pkce: PkceSession?,
    paste: String,
    message: String?,
    onPaste: (String) -> Unit,
    onSignIn: () -> Unit,
    onCompletePaste: () -> Unit,
    onSignOut: () -> Unit,
) {
    if (spec == null) return
    val signInLabel = when {
        pending != null -> "Finish sign-in"
        settings.provider == LlmProvider.XAI -> "Sign in with SuperGrok"
        settings.provider == LlmProvider.OPENAI -> "Sign in with ChatGPT"
        settings.provider == LlmProvider.ANTHROPIC -> "Sign in with Claude"
        else -> "Sign in"
    }
    if (settings.signedIn) {
        Text(
            if (settings.oauthAccount.isNotBlank()) "Signed in as ${settings.oauthAccount}" else "Signed in with $platformLabel",
            color = Paper,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(8.dp))
        Text("Sign out", color = Accent, modifier = Modifier.clickable { onSignOut() })
    } else {
        Text(signInLabel, color = Paper, modifier = Modifier.clickable { onSignIn() })
    }
    pending?.let {
        Spacer(Modifier.height(8.dp))
        Text("Enter this code in the browser", color = Dim, style = MaterialTheme.typography.labelSmall)
        Text(it.userCode, color = Accent, style = MaterialTheme.typography.headlineSmall)
        Text("Waiting for approval…", color = Dim, style = MaterialTheme.typography.bodyMedium)
    }
    if (pkce != null) {
        LabeledField("Paste code or callback URL", paste, "code from the page") { onPaste(it) }
        Text("Finish sign-in", color = Accent, modifier = Modifier.clickable { onCompletePaste() }.padding(vertical = 8.dp))
    }
    message?.let {
        Spacer(Modifier.height(6.dp))
        Text(it, color = Dim, style = MaterialTheme.typography.bodyMedium)
    }
    Spacer(Modifier.height(8.dp))
}

@Composable
internal fun LabeledField(
    label: String,
    value: String,
    placeholder: String,
    keyboardType: KeyboardType = KeyboardType.Text,
    password: Boolean = false,
    autofillTypes: List<AutofillType> = emptyList(),
    focusRequester: FocusRequester? = null,
    onChange: (String) -> Unit,
) {
    Text(label, color = Dim, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 10.dp))
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        cursorBrush = SolidColor(Accent),
        textStyle = MaterialTheme.typography.bodyMedium.copy(color = Paper),
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            keyboardType = keyboardType,
        ),
        visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
        decorationBox = { inner ->
            if (value.isEmpty()) Text(placeholder, color = Dim, style = MaterialTheme.typography.bodyMedium)
            inner()
        },
        modifier = Modifier
            .fillMaxWidth()
            .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier)
            .accountAutofill(autofillTypes, onChange)
            .inputChrome()
            .padding(vertical = 6.dp),
    )
    FieldRule()
}

@Composable
private fun Modifier.accountAutofill(
    types: List<AutofillType>,
    onFill: (String) -> Unit,
): Modifier {
    if (types.isEmpty()) return this
    val autofill = LocalAutofill.current
    val latestFill by rememberUpdatedState(onFill)
    val node = remember(types) {
        AutofillNode(autofillTypes = types, onFill = { latestFill(it) })
    }
    val tree = LocalAutofillTree.current
    DisposableEffect(tree, node) {
        tree += node
        onDispose { tree.children.remove(node.id) }
    }
    return this
        .onGloballyPositioned { node.boundingBox = it.boundsInWindow() }
        .onFocusChanged { focus ->
            if (focus.isFocused) autofill?.requestAutofillForNode(node)
            else autofill?.cancelAutofillForNode(node)
        }
}

@Composable
internal fun WeatherLocationField(
    query: String,
    locked: Boolean,
    suggestions: List<WeatherPlace>,
    onQuery: (String) -> Unit,
    onPick: (WeatherPlace) -> Unit,
) {
    Text("Weather location", color = Dim, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 10.dp))
    BasicTextField(
        value = query,
        onValueChange = onQuery,
        singleLine = true,
        cursorBrush = SolidColor(Accent),
        textStyle = MaterialTheme.typography.bodyMedium.copy(color = Paper),
        decorationBox = { inner ->
            if (query.isEmpty()) Text("New York", color = Dim, style = MaterialTheme.typography.bodyMedium)
            inner()
        },
        modifier = Modifier
            .fillMaxWidth()
            .inputChrome()
            .padding(vertical = 6.dp),
    )
    FieldRule()
    Text(
        if (locked) {
            "Weather uses this city. No GPS."
        } else {
            "Type a city. Pick a match. No GPS required."
        },
        color = Dim,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.padding(top = 6.dp),
    )
    suggestions.forEach { place ->
        Text(
            place.label,
            color = Paper,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onPick(place) }
                .padding(vertical = 8.dp),
        )
    }
}
