package xyz.cdr.builderlauncher.ui

import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import org.junit.Rule
import org.junit.Test
import xyz.cdr.builderlauncher.apps.AppList
import xyz.cdr.builderlauncher.data.UiTheme
import xyz.cdr.builderlauncher.data.UiTone
import xyz.cdr.builderlauncher.ui.theme.BuilderTheme

/**
 * Unihertz Titan 2 Elite (4.03" 1080x1200 square AMOLED, ~440 dpi -> 393x436 dp).
 * Locks in compact home layout, search filtering, and overlay command menus.
 */
class TitanScreenshotTest {
    @get:Rule
    val paparazzi = Paparazzi(
        deviceConfig = DeviceConfig.PIXEL_5.copy(
            screenWidth = 1080,
            screenHeight = 1200,
        ),
        theme = "android:Theme.Material.NoActionBar",
        showSystemUi = false,
    )

    @Test
    fun titanHome() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    ticker = "NVDA",
                    tickerChange = "+3.4%",
                    tickerUp = true,
                    input = "",
                    todos = listOf("buy milk", "ship keyboard fixes", "call dentist"),
                    pins = listOf("Signal", "Termux", "Firefox", "Camera"),
                    appIcons = true,
                    event = "dentist · 09:00",
                )
            }
        }
    }

    @Test
    fun titanHomePlain() {
        paparazzi.snapshot {
            BuilderTheme(theme = UiTheme.PLAIN, tone = UiTone.LIGHT) {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    ticker = "NVDA",
                    tickerChange = "+3.4%",
                    tickerUp = true,
                    input = "",
                    todos = listOf("buy milk", "ship keyboard fixes"),
                    event = "dentist · 09:00",
                )
            }
        }
    }

    @Test
    fun titanHomeFiltering() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "ter",
                    apps = listOf("Termux", "Terminal", "Telegram", "Tesla", "Textra", AppList.MORE),
                )
            }
        }
    }

    @Test
    fun titanHomeSlashMenu() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    prompt = "/",
                    slashOpen = true,
                )
            }
        }
    }

    @Test
    fun titanHomeCommandMenu() {
        paparazzi.snapshot {
            BuilderTheme {
                HomeChrome(
                    time = "15:42",
                    date = "Mon 7 Sep",
                    weather = "18° cloudy",
                    input = "",
                    commandsOpen = true,
                )
            }
        }
    }
}
