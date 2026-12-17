---
title: Omarchy
description: Install the Builder Launcher desk on Omarchy.
---

![Home, with two tasks and the command bar](../../../assets/screenshots/omarchy-home.png)

The Omarchy app is a keyboard desk for the same account as the phone and the page at [builder.cdr.xyz](https://builder.cdr.xyz). It is not the Android launcher. App search, text, and calls stay on the phone.

Sign-in merges this desk with the account. It does not replace either side.

Checking a task on the desk, or the circle in the bar panel, fills the mark and keeps the row in place. The row then slowly leaves. A second press of the circle, or Space, restores the task, and a click on the title renames it instead. Tasks, Notes, and Stocks can be reordered by dragging a row. /keybindings lists the shortcuts.

A note can be deleted from the list or from the open note, and a podcast can be removed from its list. The row holds, then slowly leaves. Pressing the ×, Delete, or X again keeps it. **Preview** or `Ctrl+E` toggles formatted Markdown preview on the open note, and **Print** or `Ctrl+P` prints it with headings, lists, and emphasis.

Clicking a ticker, or pressing Enter on the stocks list, opens the chart with ranges 1D/1W/1M/3M/1Y/5Y (`1`–`6`), keyboard and pointer scrub (`Left`/`Right`), 1D session stats preserved across ranges, and CAGR. The header back button or `Esc` steps up one level. Typing a ticker or a company name lists the matches. Enter adds the highlighted one. Delete or Backspace, with an empty bar, removes the selected stock. The same keys remove the stock that is open on its chart.

Saved videos support local `yt-dlp` extraction and YouTube search (with direct residential-IP InnerTube and Worker fallbacks), dual-synced adaptive HD playback (`1080p`/`720p`/`480p`/`360p`), audio-only mode, clickable chapters, closed captions (**CC** overlay with WebVTT and YouTube timedtext track selection across inline, floating mini-player, and pop-out windows), **SponsorBlock** auto-skip (configurable in Settings), YouTube **channel subscriptions & feed** (subscribe from the player or paste a channel URL / `@handle` on Videos), **offline video downloads** (saved locally via `yt-dlp` or direct MP4 and played offline with zero network calls), synced resume progress, a draggable in-app mini-player, and an always-on-top pop-out window. Podcasts support RSS and Atom feeds, newest/oldest episode order, and now-playing controls (`-15s`, play/pause, `+30s`, seek bar, and `0.8×`–`2×` speed). Saved articles support full speech playback (**Listen / Pause**, **Retry**, and 8 voices) with top-bar playback controls and synced reading progress. Weather shows hourly rows, feels-like, humidity, wind, UV, sunrise/sunset, AQI, and a `°C`/`°F` toggle in Settings alongside local JSON backup export and end-to-end encrypted S3 backup (`S3 Pull` / `S3 Push`, byte-compatible with Android and the web app). Clock adds alarm chimes, countdown timers (`5m tea` or header presets), and live world clocks (`zone Tokyo`), while Habits displays a 14-day completion chart.

## Install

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

After a later `git pull`, run `./bin/install` again.

## Daily auto-update

To keep the Omarchy desk up to date automatically without `sudo` prompts, enable the daily `systemd --user` timer:

```sh
./bin/update --enable
./bin/update
```

`builder-launcher-update` keeps a clean checkout under `~/.local/state/builder-launcher-update/repo`, rebuilds only when `omarchy/` changes on `master`, verifies the new build with `--version` before atomically installing into `~/.local/bin/builder-launcher` (plus bar assets, desktop entry, and icon under `~/.local/share/`), and restarts the hidden `--resident` desk once idle (deferring restart with a notification while the desk window is open or media is playing). Run `/update` in the command bar at any time to force-rebuild from `master` and restart immediately, `builder-launcher-update --status` to check the installed commit and timer, or `builder-launcher-update --disable` to remove the timer.

## Sign in

Open **Settings**. Sign in with the same email as the phone. Create account appears only while the invite code matches. Otherwise that control joins the waitlist.

A signed-in desk pulls every 5 minutes, including while the window is hidden, and a pull that already matches stays quiet.

Turn on **Include AI credentials** before `?` can use a synced cloud provider key. For **Hermes**, Settings provides separate **Hermes Web UI URL** and optional **Hermes API Base URL** fields plus a **Test Hermes** probe: local, LAN, and Tailscale (`localhost`, `192.168.*`, `10.*`, `172.16-31.*`, `.local`, `.ts.net`) Hermes boxes connect directly from the Omarchy desk without proxying through the cloud Worker, and the AI page header includes an **Open in Hermes** handoff button.

## Optional `yt-dlp` and Hyprland pop-out video

Install `yt-dlp` (`omarchy-pkg-add yt-dlp`) for fast local YouTube resolution and search. To keep the pop-out video window floating and pinned across workspaces in Hyprland, add to `~/.config/hypr/hyprland.conf`:

```ini
windowrulev2 = float, title:^(Builder Launcher — Video)$
windowrulev2 = pin, title:^(Builder Launcher — Video)$
windowrulev2 = keepaspectratio, title:^(Builder Launcher — Video)$
```

