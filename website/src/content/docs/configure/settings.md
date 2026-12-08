---
title: Settings
description: Type settings. Theme, AI providers, keyboard, home tasks, clock face, weather, clock sound, alarm volume, calendar, hub apps, backup, hub and usage access, default Home.
---

Type `settings` or `/settings`.

![Settings: accent, AI providers link, keyboard, weather](../../../assets/screenshots/settings.png)

| Block | What to set |
| --- | --- |
| Theme | `cyberpunk` (default), `plain` (Minimal OS / Minimal Phone 2), `material`, or `ios`. Changes type, color, surfaces, and command-bar chrome. `plain` renders Minimal OS chrome: pure OLED black or warm e-ink paper, vermilion coral accent (`#F05232` / `#E04828`), stacked lowercase Peek Widget, 24-dot hourly Activity Bar, 4-tile Quick-Action bar, and outlined cards. Picking a theme also sets its default tone and accent; you can still pick another color. [Compare screens](../themes/). |
| Tone | `dark` or `light`. Each theme has both. Default is dark for cyberpunk and plain, light for material and ios. |
| Accent | Color chips for the cursor, `>` prompt, selected chips, and the `>` on settings links like AI providers. Home shortcuts such as `… more tasks >` stay grey like the date. Default cyberpunk green. |
| AI providers | `… AI providers >` opens the dedicated screen. [Details](../ai-providers/). |
| Keyboard | `auto`, `hardware`, or `software`. [Keyboard](../keyboard/). |
| Home apps | `plaintext` (default) or `icons`. Names vs grayscale icons for pins and home search. All apps stays in color. **Pin time** `off` (default) or `on` shows minutes today and share of phone time. Names: `30m (17%)` beside the pin. Icons: `30m` then `17%` under the icon. Green if the app is productive, red if not. Needs [usage](../../use/usage/) access. |
| Home tasks | `0` through `5`. How many open todos sit on home. Default `3`. `0` hides the task lines. `… more tasks >` still opens the full list. |
| Clock face | `analog` (default) or `digital`. Analog sits in the center of home with the time and date below. |
| Weather location | Type a city, pick a match. Placeholder: New York. No GPS required. |
| Weather units | `metric` (Celsius) or `imperial` (Fahrenheit). |
| Clock sound | `pulse`, `chime`, `bell`, `orthodox`, `hum`, or `off`. Tap a name to hear it. Pulse, chime, bell, and hum are Android Open Source Project tones (Apache 2.0). Orthodox is a public-domain Eastern Orthodox chant loop. Alerts play on the alarm stream through silent and vibrate. |
| Alarm volume | `25`, `50`, `75`, or `100`. Default `50`. Alarms and timers fade in from silence over 10 seconds, up to that percent. |
| Calendar | `… calendar >` opens the dedicated screen. Shows whether calendar access is granted and which calendars feed the next event on home. [Details](../calendar/). |
| Backup | `… backup >` opens the dedicated screen. **Builder account** (preferred) or optional encrypted S3. [Details](../backup/). Same account and S3 backup sync across Android, [web](../web/), [iOS](../../start/ios/), and [Omarchy](../../start/omarchy/). |
| Hub apps | `… hub apps >` opens the dedicated screen. Slack starts on, with Messages and the other messengers. Uncheck an app to keep its notifications out of the hub. [Details](../hub/). |
| Videos — SponsorBlock | `on` (default) or `off`. Automatically skips sponsor, self-promo, intro, and outro segments during video playback. Synced across devices. See [Videos](../../use/videos/). |
| Videos — Captions | `on` or `off`. Show closed captions (CC) by default when available. |
| Videos — Video resolver URL | Optional Piped API base URL (for example `https://pipedapi.kavin.rocks`) synced across Android, Web, iOS, and Omarchy as a fallback for YouTube search and stream resolution when direct extraction fails. |
| Notification access (hub) | Opens Android's notification listener settings. |
| Usage access | Opens Android's usage-access settings so [usage](../../use/usage/) can read screen time. |
| Set as default home app | Asks Android again if you declined the first prompt. |

Footer: tokens stay on the device and are sent only as a Bearer token to the provider you chose.
