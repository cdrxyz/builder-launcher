# Builder Launcher for Omarchy

![Home, with two tasks and the command bar](docs/home.png)

A keyboard desk for the same account as the Android app and the page at
https://builder.cdr.xyz. Sign-in merges this desk with the account. It does
not replace either side. App search and the home-screen launcher stay on the
phone. Text and calls do too.

## Install

This is the Omarchy desk, not the Android app. The phone install is Obtainium, documented in the repo README. This one is an Arch package.

```sh
git clone https://github.com/cdrxyz/builder-launcher.git
cd builder-launcher/omarchy
./bin/install
```

If you already have the repo, `git pull` first, then run the same `cd` and `./bin/install`.

`bin/install` builds with `qmake6`, packages with `makepkg -fsi`, and adds **Builder Launcher** to the app launcher. Open it with Super + Space.

If `qmake6` is missing, install the set Omarchy already ships for its own apps, then run the install again:

```sh
omarchy-pkg-add base-devel qt6-base qt6-declarative qt6-multimedia qt6-svg qt6-wayland ffmpeg
./bin/install
```

To try it without installing the package:

```sh
./bin/build
./build/builder-launcher
```

`./bin/test` checks the account merge against the web client's rules, verifies the i18n catalogs for duplicate, missing, or stale keys, and tests tasks, habits, alarms, timers, world clocks, podcasts, articles, weather, quotes, stocks, and theme/locale fallbacks.

The top bar shows the Builder mark. Click it and a panel opens under the bar with a line to add a task, the first three open tasks, play/pause and `-15`/`+30` controls for active podcasts, videos, or spoken articles, the article that is open, and the watchlist. Enter on that line adds the task. A circle marks a task done. The row stays put, with the circle filled, for a little over a second, then slowly leaves. Click the circle again before it is gone, or press Space on that row, and the task comes back. The same pause runs on the home list and the tasks page. The title opens that page. Clicks go through `bar/desk`, which uses this checkout's build when that binary is present.

After a later `git pull`, run `./bin/install` again. Sign in from Settings with the same account as the phone. Sign-in merges this desk with the account. It does not replace either side.

## Daily auto-update

To keep the Omarchy desk up to date automatically without `sudo` prompts, enable the user `systemd` daily timer:

```sh
./bin/update --enable
./bin/update
```

`builder-launcher-update` maintains a clean shallow checkout under `~/.local/state/builder-launcher-update/repo`, skips rebuilding whenever `omarchy/` has not changed on `master`, smoke-tests the new binary with `--version` before atomically installing to `~/.local/bin/builder-launcher` (plus bar files, desktop entry, and icon under `~/.local/share/`), and restarts the hidden `--resident` daemon automatically once idle (deferring restart with a notification if the desk window is open or media is playing). Run `/update` in the command bar at any time to force-rebuild from `master` and restart immediately, `builder-launcher-update --status` to inspect the installed commit and timer, or `builder-launcher-update --disable` to turn off the daily timer.

## Keys

| Key | Action |
| --- | --- |
| Enter | Submit the command bar. With an empty bar, open or play the selection |
| Tab | Cycle the prompt: task, note, stock, ask, slash, search |
| `-` `+` `$` `?` `/` | Type the prefix at the start of the bar to switch mode, same as the phone |
| `-` | Add a task. On Clock, a time such as `weekdays 7:30` saves an alarm, a duration such as `5m tea` starts a countdown timer, and a city or IANA name such as `zone Tokyo` adds a world clock. On Habits, a schedule such as `stretch daily` adds a habit |
| `+` | New note |
| `$` | On the watchlist, type a ticker or a company name. Matches replace the list. Enter adds the selected one |
| `?` | Ask, once Include AI credentials is on |
| `/` | Open a page: tasks, habits, notes, podcasts, articles, videos, weather, clock, settings, keybindings, or run `/pull`, `/push`, `/update`. A unique prefix is enough |
| Up / Down | Move the selection |
| Drag | On Tasks, Notes, and Stocks, drag a row to change its order. The circle completes a task or reopens it. A click renames a task or opens the row. Enter saves the task, Esc cancels. Done tasks stay put |
| Space | Complete or reopen the selected task, toggle a habit, alarm, or countdown timer, when the bar is empty |
| Click a task title | Rename it. Enter saves, Esc cancels. There is no key that starts the rename |
| Delete / Backspace | Delete the selected row when the bar is empty (tasks, habits, alarms, timers, world clocks, stocks, articles, videos). On an Apple keyboard the key labeled Delete sends Backspace. A note or a podcast holds, then leaves. Press it again and the row stays |
| × | Hold, then delete that note or podcast. Press it again to keep the row. On an open note, the header × does this too |
| `1`–`6` / Left / Right | On a stock chart, `1`–`6` switch between 1D/1W/1M/3M/1Y/5Y ranges and Left/Right scrub points |
| Ctrl+P | Print the open note. Headings, lists, and emphasis are printed as formatted Markdown. The header Print button does this too |
| Ctrl+E | Toggle formatted Markdown preview on the open note (or use the header Preview / Edit button) |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo a local edit. Both stay off while a title is open. Ctrl+Y also redoes |
| `/keybindings` | Show every shortcut. `/keys`, `/shortcuts`, and `/k` do the same. `/help` does too |
| Ctrl+/ | Shortcuts |
| ← / Cmd+[ / Alt+Left | Back. The header button, the mouse back button, and the Back key do this too |
| → / Cmd+] / Alt+Right | Forward, same as the header button, the mouse forward button, and the Forward key |
| Ctrl+Q | Quit. Asks first when a sync is still waiting |
| Esc | Close the quit dialog or shortcuts overlay, clear stock chart scrub, or step up one level (`note -> notes`, `article -> articles`, `stock -> stocks`, `show -> podcasts`, `video -> videos`, otherwise home) |

`?` in the command bar asks. `/keybindings` and Ctrl+/ show the shortcuts. Enter on the stocks list opens the selected ticker's chart with 1D session stats preserved across range switches. Typing a ticker or a company name there lists the matches. Enter adds the highlighted one. Delete or Backspace, with an empty bar, removes the selected stock, and does the same for the stock open on its chart. On articles, `1` opens the first article, scrolling saves reading progress back to the vault, and the header **Listen / Pause**, **Retry**, and **Voice** controls synthesize and play saved articles with automatic multi-piece chaining and synced reading progress. On videos, paste a YouTube URL or type a search query to search YouTube directly from your residential IP (via local `yt-dlp` when installed, falling back to direct InnerTube and then the Worker), play muxed or dual-synced adaptive HD streams (`1080p`/`720p`/`480p`/`360p`) with chapters, synced resume progress, closed captions (**CC** with WebVTT & timedtext track switching across inline, floating mini-player, and pop-out windows), **SponsorBlock** auto-skip (toggleable in Settings), YouTube **channel subscriptions & feed** (subscribe from the player or paste a `youtube.com/channel/UC…` / `@handle` URL on Videos), **offline video downloads** (`yt-dlp` or direct MP4 saved locally for instant offline playback), a draggable in-app floating mini-player while browsing other pages, or an always-on-top pop-out window. For **Hermes** AI, Settings exposes separate **Hermes Web UI URL** and optional **Hermes API Base URL** fields, talks directly to local, LAN, and Tailscale (`localhost`, RFC1918, `.local`, `.ts.net`) Hermes boxes from this desk without proxying through the cloud Worker, includes a **Test Hermes** connection probe, and provides an **Open in Hermes** handoff on the AI page header. Podcast feeds support both RSS `<item>` and Atom `<entry>`, honor each show's newest/oldest episode order, and the now-playing bar includes `-15s`, play/pause, `+30s`, seek slider, and speed (`0.8×`–`2×`). Weather shows current conditions, feels-like, humidity, wind, UV, sunrise/sunset, AQI, hourly rows, and 7-day forecast, with a `°C`/`°F` toggle in Settings. Habits shows a 14-day completion chart. Settings includes local JSON backup export and end-to-end encrypted S3 backup (`BLB1` AES-256-GCM + PBKDF2-HMAC-SHA256, compatible with Android and the web app; credentials are saved locally with `0600` permissions and never synced into the vault).

### Optional `yt-dlp` & Hyprland Floating Video Tip

Installing `yt-dlp` (`omarchy-pkg-add yt-dlp`) enables fast local YouTube resolution and search straight from your desktop IP. For the always-on-top pop-out video window under Hyprland, you can pin it across workspaces in `~/.config/hypr/hyprland.conf`:

```ini
windowrulev2 = float, title:^(Builder Launcher — Video)$
windowrulev2 = pin, title:^(Builder Launcher — Video)$
windowrulev2 = keepaspectratio, title:^(Builder Launcher — Video)$
```

## Account

Settings keeps Sign in next to Sign out. Create account appears only while the
invite code matches. Otherwise the same control joins the waitlist. A saved
email is not treated as a live session. Logout revokes the refresh token.

Sync waits 2 seconds after an ordinary edit, 5 seconds after a reorder, and
8 seconds after a note keystroke. While the desk is signed in it also pulls
every 5 minutes, including while the window is hidden, so edits from the phone
arrive on their own. A pull that matches the local vault stays quiet. Podcast
episode files stay on this desk.
The playhead is written about every 10 seconds, and the next play continues
from that place, the same way the page does. The account copy keeps shows
and progress.

Built by [Cedar Labs](https://cdr.xyz).
