---
title: Videos
description: Ad-free YouTube search, playback, captions, SponsorBlock, channel feeds, PiP, and offline downloads synced across devices.
---

Type `videos` or `/videos`.

Builder Launcher includes a NewPipe-class YouTube player without sign-in, ads, or algorithmic feeds. Saved videos, channel subscriptions, and playback progress sync across Android, the [web app](../../configure/web/), [iOS](../../start/ios/), and [Omarchy](../../start/omarchy/).

Every saved video row and the player offer **re-process**: it drops any cached stream pick and resolves the video again through the current player chain, so a failed or stale stream is easy to retry after a fix lands. On the phone it also skips the offline file for that attempt. The video player also offers **open in browser** and **copy link** buttons to jump directly to the source URL or share it.

## Search, save, and subscribe

The command bar on Videos accepts three inputs:

- **YouTube video URL** — saves the video and opens the player.
- **YouTube channel URL or handle** (`youtube.com/@handle` or `/channel/UC...`) — subscribes to the channel and loads its Atom RSS feed.
- **Search query** — searches YouTube directly and lists ad-free hits on the Videos screen. Tapping a search hit or feed item saves and plays it immediately.

You can also tap **Subscribe / Subscribed** inside the player to add or remove a channel. Subscribed channels appear in the **Channels** list and feed recent uploads into the **Channel Feed** without an account.

## Playback, quality, speed, and chapters

- **Controls** — scrub bar with elapsed/total time, `−15s` / play-pause / `+15s`, and playback speed (`0.8×`–`2×`).
- **Stream quality** — switch between `Auto`, adaptive HD (`1080p`, `720p`, `480p`, `360p`), and `Audio only` while keeping your current playback position. YouTube livestreams (`youtube.com/live/...` or live `watch?v=...` links) resolve their HLS/DASH manifests on Android and display a `LIVE` indicator instead of a scrub bar or offline download chip.
- **Chapters & description** — clickable chapter list parsed from the video and a collapsible description.
- **Synced resume progress** — playhead checkpoints save about every 10 seconds and sync across Android, Web, iOS, and Omarchy so you can pick up where you left off on another device.
- **Background audio & Podcasts** — Saved Videos also appear alongside Saved Articles in [Podcasts](../podcasts/). Playing audio in the background keeps lock-screen and AirPods/headphone controls active; tapping the row opens the full video player.

## Captions (CC) and SponsorBlock

- **Closed captions (CC)** — toggle captions directly in the player and pick from available WebVTT / YouTube timedtext language tracks. Captions stay rendered across inline playback, the floating mini-player, and Omarchy's pop-out window. Set default captions on or off in [Settings](../../configure/settings/).
- **SponsorBlock** — automatically skips sponsor, self-promo, intro, and outro segments during playback (on by default; toggleable in [Settings](../../configure/settings/)).

## Floating mini-player and system Picture-in-Picture

- **In-app floating mini-player** — tap **float** or navigate away while a video is active to shrink playback into a draggable mini-player with play/pause, expand, PiP, and close controls while you check Home, Tasks, Notes, or Stocks.
- **System Picture-in-Picture (PiP)** —
  - **Android** enters system PiP when you tap PiP or leave the app during video playback.
  - **iOS** uses native `AVPictureInPictureController`, including automatic PiP when swiping home (enable *Start PiP Automatically* in iOS Settings).
  - **Web** uses browser Picture-in-Picture while keeping split audio synchronized.
  - **Omarchy** opens an always-on-top pop-out window (`Builder Launcher — Video`) that can be floated and pinned across Hyprland workspaces.

## Resolution, Piped fallback, and offline downloads

Stream URLs expire, so playback resolves fresh streams on demand without asking for a YouTube login:

1. **Direct residential-IP extraction** — Android runs YouTube's check and direct InnerTube extraction on device; iOS resolves directly via InnerTube from your phone's IP; Omarchy prefers local `yt-dlp` when installed and falls back to direct InnerTube.
2. **Optional Piped resolver** — configure a Piped API URL (such as `https://pipedapi.kavin.rocks`) in [Settings](../../configure/settings/) as a synced fallback for both search and playback.
3. **Worker fallback** — when direct extraction and Piped are unavailable, clients fall back to the Builder Launcher Worker. On the web app, streams and captions proxy through the Worker because stream hosts block direct browser CORS reads.

**Offline downloads** are available on Android, iOS, and Omarchy (`yt-dlp` or direct MP4). Downloaded videos play locally with zero network calls. A private or unavailable video stays unplayed and reports why.
