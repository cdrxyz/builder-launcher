# Builder Launcher

<p align="center">
  <img src="docs/logo/mark.svg" alt="Builder Launcher — B in a gear" width="120" />
</p>

A simple Android launcher for builders who want to be deliberate with their phone. Open it, do the work, put it down, get back to life off screen.

Manual: [Builder Launcher docs](https://cdrxyz.github.io/builder-launcher/) (Starlight on GitHub Pages). Source lives in `website/`.

The home screen is a command bar, not an icon grid. Works on ordinary slab phones and hardware-keyboard devices such as the Unihertz Titan 2 Elite, with synced native companion apps for **iOS** and **Omarchy Linux** plus the **[web PWA](https://builder.cdr.xyz)**. Settings can switch the same screens between `cyberpunk`, Minimal OS (`plain` — Minimal Phone 2 chrome with pure OLED black or warm e-ink paper, vermilion coral accent, Peek Widget, 24-dot hourly Activity Bar, and 4-tile Quick-Action bar), `material` (Material 3), and `ios` chrome.

AI stays optional and private: point `?` at your own Hermes instance (direct LAN/Tailscale connections from Android, iOS, and Omarchy), or sign in to xAI / OpenAI / Anthropic (API key still works as a fallback). Tokens never leave the device except as a Bearer token to the provider you chose.

<p align="center">
  <img src="docs/screenshots/titan-home.png" alt="Builder Launcher on Unihertz Titan 2 Elite: analog clock, weather, NVDA ticker, tasks, pinned apps, and command bar above physical QWERTY keys" width="240" />
  <img src="docs/screenshots/titan-home-plain.png" alt="Builder Launcher Minimal OS (plain) theme on Unihertz Titan 2 Elite" width="240" />
  <img src="docs/screenshots/titan-home-apps.png" alt="Type-to-search app filtering on Unihertz Titan 2 Elite with compact header hiding" width="240" />
  <img src="docs/screenshots/titan-slash.png" alt="Slash command menu on Unihertz Titan 2 Elite" width="240" />
</p>

<p align="center">
  <img src="docs/screenshots/home.png" alt="Home: analog clock, next calendar event, weather on the left, headphones mark, command bar" width="240" />
  <img src="docs/screenshots/home-timer.png" alt="Home with a running timer in place of the clock" width="240" />
  <img src="docs/screenshots/home-ticker.png" alt="Home with weather on the left and watchlist ticker on the right" width="240" />
  <img src="docs/screenshots/usage.png" alt="Usage: 1W / 1M chart, productive vs distracting, most-used apps" width="240" />
  <img src="docs/screenshots/hub.png" alt="Hub: messages you can reply to" width="240" />
  <img src="docs/screenshots/settings.png" alt="Settings: theme, accent color, Hermes or xAI, keyboard mode" width="240" />
</p>

<p align="center">
  <img src="docs/screenshots/notes.png" alt="Notes list sorted by date edited" width="240" />
  <img src="docs/screenshots/note-editor.png" alt="Full-screen markdown note editor" width="240" />
  <img src="docs/screenshots/home-notes.png" alt="Typing notes shows … all notes >" width="240" />
  <img src="docs/screenshots/home-apps.png" alt="Typing filters apps and shows … all apps >" width="240" />
  <img src="docs/screenshots/all-apps.png" alt="All apps with icons, info, and delete" width="240" />
</p>

<p align="center">
  <img src="docs/screenshots/stocks.png" alt="Stocks watchlist with price and percent change" width="240" />
  <img src="docs/screenshots/stock-detail.png" alt="Ticker detail with chart, timeframes, and stats" width="240" />
  <img src="docs/screenshots/stock-detail-scrub.png" alt="Dragging across a ticker chart updates price, date, and percent" width="240" />
  <img src="docs/screenshots/stocks-settings.png" alt="Stocks settings: new tickers, copy, paste, replace" width="240" />
  <img src="docs/screenshots/home-podcasts.png" alt="Typing podcasts shows … all podcasts >" width="240" />
  <img src="docs/screenshots/podcasts.png" alt="Podcasts: now playing bar, unfinished plays, new episodes, subscriptions" width="240" />
  <img src="docs/screenshots/podcast-episode.png" alt="Podcast episode with play, position, and download" width="240" />
  <img src="docs/screenshots/podcasts-settings.png" alt="Podcasts settings: playback speed, skip silence, cache size, and Overcast OPML paste" width="240" />
  <img src="docs/screenshots/chat.png" alt="Full-screen AI chat with a markdown table answer" width="240" />
  <img src="docs/screenshots/chat-history.png" alt="Past AI conversations with dates and delete" width="240" />
</p>

| Home | Hub | Settings |
| --- | --- | --- |
| Analog clock (timer countdown) with todos completed today on the left and productive % on the right, next calendar event under the date, weather left, headphones mark, rotating ticker, open todos (count in settings), messages icon, command bar | Messages you can reply to | Hermes, xAI, OpenAI, Anthropic |

## Install with Obtainium

1. Install [Obtainium](https://github.com/ImranR98/Obtainium/releases).
2. Open this link on the phone (Obtainium must already be installed):

   https://apps.obtainium.imranr.dev/redirect.html?r=obtainium://add/https://github.com/cdrxyz/builder-launcher

3. Confirm these fields if Obtainium asks:

   - App source URL: `https://github.com/cdrxyz/builder-launcher`
   - App ID: `xyz.cdr.builderlauncher`
   - APK filter: `builder-launcher-release`
   - Include prereleases: off (on only if you want APKs from open pull requests)

4. Add the app, install the APK, then open **Builder Launcher**. Android will ask to set it as the default Home app (once). Settings → Set as default home app asks again if you declined.

Sideload without Obtainium: download `builder-launcher-release.apk` from [Releases](https://github.com/cdrxyz/builder-launcher/releases).

## Omarchy

The desk for the same account lives in [`omarchy/`](omarchy/README.md). It is not the phone app. App search, text, and calls stay on the phone.

```sh
git clone https://github.com/cdrxyz/builder-launcher.git
cd builder-launcher/omarchy
./bin/install
```

If you already have the repo, `git pull` first, then the same `cd` and `./bin/install`. That builds with `qmake6`, packages with `makepkg`, and adds Builder Launcher to the app launcher. Open it with Super + Space. If `qmake6` is missing:

```sh
omarchy-pkg-add base-devel qt6-base qt6-declarative qt6-multimedia qt6-svg qt6-wayland ffmpeg
```

Full steps: [omarchy/README.md](omarchy/README.md). The manual page is [Omarchy](https://cdrxyz.github.io/builder-launcher/start/omarchy/).

## iOS (Feather unsigned IPA)

A native SwiftUI companion app for iPhone and iPad (iOS 17.0+) lives in [`ios/`](ios/README.md) and shares the same account sync, encrypted `BLB1` S3 backup, native Picture-in-Picture (`AVPictureInPictureController`) videos, background audio, and direct LAN/Tailscale Hermes connections.

1. Download **`BuilderLauncher-unsigned.ipa`** from the [`ios-latest` GitHub Release](https://github.com/cdrxyz/builder-launcher/releases/tag/ios-latest).
2. Open **Feather** → **Library** → **`+`** → import `BuilderLauncher-unsigned.ipa`, sign with your certificate, and tap **Install**.
3. Also compatible with **SideStore**, **AltStore**, and **TrollStore**.

Full steps: [ios/README.md](ios/README.md). The manual page is [iOS](https://cdrxyz.github.io/builder-launcher/start/ios/).

## Commands

Type on the home screen, then Enter.

| Prefix | Example | Action |
| --- | --- | --- |
| `@` | `@jason on my way!` | Draft an SMS in the launcher; Enter again to send |
| `#` | `#lauren` | Dial |
| `*` | `*dentist friday 9a` | Create a calendar event |
| `-` | `-buy milk` | Save a todo on home and the tasks list |
| `+` | `+` then write | Full-screen markdown note; first line starts as `# ` h1. `<` or Home saves |
| | `notes` | Open all notes. App search shows `… all notes >` so it is not an installed Notes app |
| | `apps` | Open all installed apps. App search truncates and always ends with `… all apps >` |
| `$` | `$AAPL` or `$ apple` | Search and add a ticker to the stocks list |
| | `stocks` | Open all stocks. App search shows `… all stocks >` |
| | `podcasts` | Open all podcasts. App search shows `… all podcasts >` |
| | `articles` | Open saved articles. Paste a URL, then `1` opens the player with synced speech & Retry |
| | `videos` | Open saved videos. Paste a YouTube video or channel URL (`@handle` / `/channel/UC...`), or search YouTube ad-free with HD quality, CC captions, SponsorBlock, channel feeds, floating mini-player, system PiP, and offline downloads |
| `?` | `?` then write, Enter | Write on home (bar stays at the bottom, one line until it wraps). Submit opens full-screen AI chat with the same bar at the bottom. Markdown answers (tables, lists, code). `<` home; tap the provider mark to open Grok/ChatGPT/Claude/Hermes with the prompt; long-press it to switch providers; history icon lists past chats with a date and delete |
| `/` | `/` then pick `settings` | Slash commands listed above the bar (ai, apps, articles, clock, habits, help, hub, notes, podcasts, settings, stocks, usage, videos, weather) |
| (none) | `Termux` | Search and launch apps. Tap a match to open it |
| | `pin Termux` / `unpin Termux` | Filter by the name after `pin` or `unpin`; tap a match to pin or unpin. Names on home; icons if settings says so. Pin time (off by default) shows `30m (17%)` beside names, or `30m` then `17%` under icons |
| | `hub` / `notes` / `apps` / `stocks` / `podcasts` / `articles` / `videos` / `clock` / `weather` / `settings` / `help` / `ai` / `habits` | Built-ins. Screen time is `/usage`. Habits are `/habits` |

Swipe up to Home (or the Home button) while already in the launcher returns to this home screen. Home from another app restores the last launcher page (tasks, hub, notes, and so on). Back from an inner page returns home; Back on home resets the command bar to normal `>` mode.

Home always shows a centered analog clock (digital time and date below; settings can switch to digital only), todos completed today to the left of the face, today's productive share of screen time to the right (needs usage access), the next calendar event under the date when calendar access is granted, current weather as a condition icon over the temperature on the left, a headphones mark at the top left (pause while playing), and up to 5 open todos (3 by default; settings can change the count, including 0). If the watchlist is not empty, one ticker and today's percent sit to the right of the clock and rotate every 5 seconds; tap it for the watchlist. Set the weather city and metric or imperial units in settings (autocomplete, no GPS). Tap a todo to strike it through; tap again to reopen it. `… more tasks >` is always on home and opens the full todos list (no clock; `<` returns home). The command bar there starts in `-` task mode. The copy icon copies open todos to the clipboard as a markdown checklist dated `YYYY-MM-DD` (no share sheet). Delete on the right permanently removes a task. Pencil before delete loads the task into the bar to edit. Long-press and drag an open row to reorder; home preview stays tap-only. Finished items sit below open ones, newest completed first. Type `+` to expand a full-screen markdown note. The first line is seeded with `# ` (`<` home, copy icon top right). Type `notes` (or tap `… all notes >` in the filtered app list) for notes sorted by date edited; first line is the title, delete on the right. Type `$` (or `stocks`, or tap `… all stocks >`) for the watchlist: ticker, company, price, and today's % change. Type `$AAPL` or `$ apple` to search and add. Delete on the right removes a ticker. Long-press and drag a row across the list to reorder. The gear opens stocks settings: new tickers top or bottom, copy list, paste to add, or replace the list. Copy writes `Exchange,Ticker,Name`. Paste accepts that CSV, an Apple Stocks `Symbol,Name,…` export, or one ticker per line. Enter a CSV in the bar still imports. Tap a row for a chart with 1D / 1W / 1M / 3M / 1Y / 5Y and a stats box. Type `podcasts` (or tap `… all podcasts >`) to search shows, subscribe, stream, and download. Unfinished plays (up to 3) sit first, then 5 new episodes, then subscriptions A–Z. Scrub, −15/+15, and a 1×–3× speed bar are on the episode. Gear sets skip silence (on by default), a download cache (default 5 GB; oldest files delete first) and pastes Overcast OPML. Type an app name to filter a short, non-scrolling list that always ends with `… all apps >`. That opens every installed app (icons on the left; info for system app settings and delete to uninstall on the right). The command bar there filters the list as you type. The headphones mark (top left), a swipe from the left, D-pad left, or `podcasts` opens podcasts. `/usage` opens screen time. The messages icon (top right), a swipe from the right, D-pad right, or `hub` opens the hub: SMS and chat threads you can answer. Reply (arrow on the right) sends through the notification when the app allows it; otherwise it opens the same screen as tapping the row (typical for Signal and Molly). Dismiss (x on the right) clears the notification. Todos stay on home and `… more tasks >`; notes stay on `notes`; stocks stay on `stocks`; podcasts stay on `podcasts`. Type `?` to open a full-screen AI chat (`<` home; history icon for past conversations with a date and delete). Hold an app in search or all apps to pin or unpin. Pinned apps sit as names on home (settings → Home apps → icons for a row of icons); hold and drag to reorder. `@` and `#` complete contacts as you type. Tap the clock for timer, alarm, and time zones. When a timer or alarm fires while the phone is locked, the same full-screen stop / run again or dismiss / snooze screen opens over the lock. Tap the next event under the date to open it. Tap the weather mark for the forecast. Type `settings` for settings.

## AI settings

Settings (`settings` or `/settings`) → **… AI providers >**:

- **Hermes** — Web UI URL, example `http://192.168.1.10:8787`. Paste the Web UI password. `?` logs in for a session cookie and also sends `Authorization: Bearer` when a password is set. If that host is `hermes dashboard` (`:9119`) and login 401s, `?` retries the API server on `:8642` with the same password. Settings exposes a searchable model dropdown grouped by provider (`/api/models` with `/v1/models` fallback), and `?` chat surfaces live Hermes intermediary activity (tool calls, reasoning, interim notes, interactive approval buttons, and inline clarification prompts). **Open question in**: **web ui** opens that URL; **hermex** shares the question into Hermex (`com.uzairansar.hermex`). Changing provider, URL, password, or model runs an access test. Password optional if the instance is open. Cleartext LAN URLs are allowed so a home box works.
- **xAI** — Sign in with SuperGrok / X Premium+ (device-code OAuth at `auth.x.ai`) or paste an API key. Default model `grok-4.6`. Hits `https://api.x.ai/v1`.
- **OpenAI** — Paste an API key. Default model `gpt-4o`. Hits `https://api.openai.com/v1`.
- **Anthropic** — Paste an API key. Default model `claude-sonnet-4-5`. Hits `https://api.anthropic.com`.
- **Gemini** — Google AI Studio key. Default `gemini-2.5-flash`.
- **OpenRouter** — OpenRouter key. Default `openrouter/auto`.
- **Groq / DeepSeek / Mistral** — Provider API keys.
- **LM Studio** — Local server, default `http://127.0.0.1:1234/v1`.
- **Ollama** — Local server, default `http://127.0.0.1:11434/v1`.
- **OpenAI API** — Any OpenAI-compatible host: base URL + key.

OAuth tokens are stored in encrypted prefs on the device and refreshed automatically. Each provider keeps its own sign-in. If Hermes is selected and unreachable, `?` falls back to a connected cloud account and notes that above the reply. Sign out from settings. An API key remains as a fallback if OAuth is unavailable for your plan.

Nothing is sent anywhere until you submit a question. No analytics.

## Videos (NewPipe-class YouTube)

Type `videos` or `/videos` to search YouTube ad-free, paste a video URL, or subscribe to channels (`youtube.com/@handle` / `/channel/UC...`) with an Atom RSS Channel Feed. Playback supports adaptive HD quality (`1080p`/`720p`/`480p`/`360p` and `Audio only`), speed (`0.8×`–`2×`), clickable chapters, closed captions (**CC** overlay & language picker), **SponsorBlock** auto-skip, draggable in-app floating mini-player, system Picture-in-Picture (Android PiP, native iOS `AVPictureInPictureController`, browser PiP, and Omarchy always-on-top pop-out window), optional Piped resolver fallback, offline downloads (Android, iOS, Omarchy), and synced resume progress across all devices.

## Backup

Settings → **… backup >**. Preferred: a builder.cdr.xyz account (email + password) for two-way sync across Android, [web](https://builder.cdr.xyz), iOS, and Omarchy. Optional end-to-end encrypted `BLB1` S3 snapshot (R2, AWS, B2, MinIO — byte-compatible across Android, Web, iOS, and Omarchy): endpoint, bucket, access key, secret key, encryption key. Frequency `auto` (default) / `off` / `daily` / `weekly`. Auto uploads a few seconds after a local change, and while a podcast is playing, and pulls every 5 minutes while the launcher is open. Encrypted locally before S3 upload; S3 keys never sync into the vault. Restore/sync merges or replaces local todos, notes, chats, pins, stocks, podcasts, articles, videos, alarms, and settings. **Include AI credentials** is off by default. When on, the current API key and OAuth tokens are in the snapshot so `?` works across devices. **Share unencrypted JSON** uses the Android share sheet (email, Signal, another program).

## Keyboard phones

Built for hardware-keyboard phones such as the **Unihertz Titan 2 Elite** (1080×1200 square display), Titan 2/Pocket/Slim, Minimal Phone, Clicks keyboards, and sliders. Keyboard mode (`auto`, `hardware`, `software`) hides the software keyboard automatically when an exposed hardware QWERTY is present, tightens the home layout for square displays, hides the clock header while filtering apps or browsing `/` and `>` menus, and supports full keyboard navigation (`Tab` / `Ctrl+K` for prefixes, `↑`/`↓` + `Enter` for search matches and Hub, `Shift+Enter` for newlines, `Esc` to clear/back, and Cursor Assistant / Scroll Assistant without hijacking text editing). See [Keyboard](https://cdrxyz.github.io/builder-launcher/configure/keyboard/).

## Releases and CI

Every pull request builds a signed APK and publishes a **prerelease** tagged `pr-<number>` (replaced on each push to that PR). Merges to `master` publish a latest GitHub Release so Obtainium can update.

## Build from source

JDK 17 and Gradle 8.11.1 are pinned with Hermit (`bin/`). Android SDK 35.

```bash
source bin/activate-hermit
gradle :app:testDebugUnitTest :app:assembleRelease
```

Release signing uses PKCS12 env vars: `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

## License

MIT. Built by [Cedar Labs](https://cdr.xyz).
