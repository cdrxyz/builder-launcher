---
title: iOS
description: Install and sideload the native Builder Launcher app on iPhone and iPad with Feather.
---

The iOS app is a native SwiftUI companion desk for iPhone and iPad (iOS 17.0+) using the same account and vault merge engine as Android, Omarchy, and [builder.cdr.xyz](https://builder.cdr.xyz).

Sign-in merges this device with your account. It never overwrites local changes.

## What is included

- **Desk & Command Bar**: Tasks, Habits with a 14-day progress strip and local reminders, Markdown Notes with Edit/Preview toggle, Weather (forecast + AQI), Stocks watchlist with sparkline charts, and local countdown Timers.
- **Videos with Native iOS Picture-in-Picture**: Direct YouTube resolution and search from your phone's IP (with optional Piped resolver and Worker fallbacks), system-wide iOS Picture-in-Picture (`AVPictureInPictureController`, including automatic PiP when swiping home), a draggable in-app mini-player, closed captions (**CC**), **SponsorBlock** auto-skip, chapters, quality/speed/audio-only controls, channel subscriptions & feed, and offline MP4 downloads.
- **Lock-Screen & AirPods Media Controls**: Background audio with Control Center, Lock Screen scrubbing, ±15s skip, and auto-pause on headphone disconnect across Videos, Article Speech, and Podcasts.
- **Read & Listen**: Clean article reader with synced speech generation, local MP3 caching, Retry, and 8 voices.
- **Direct LAN Hermes**: Connects directly from your iPhone to a Hermes box on your local Wi-Fi or Tailscale network (`192.168.*`, `10.*`, `.local`, `.ts.net`) without proxying through the cloud Worker, with **Test Hermes access** and **Open in Hermes (`?q=`)** handoff.
- **Encrypted S3 Backup**: Byte-compatible `BLB1` AES-256-GCM push/pull with S3 credentials kept strictly in iOS Keychain (never synced to the vault).

## Install with Feather

Unsigned arm64 `.ipa` builds are published on the [`ios-latest` GitHub Release](https://github.com/cdrxyz/builder-launcher/releases/tag/ios-latest) (and as artifacts on the `ios-build` GitHub Actions workflow).

1. Download **`BuilderLauncher-unsigned.ipa`** onto your iPhone or iPad.
2. Open **Feather** → **Library** → tap **`+`** → import `BuilderLauncher-unsigned.ipa`.
3. Tap **Builder Launcher** → **Sign** → select your certificate and tap **Start Signing**.
4. Tap **Install**. On first launch, trust your certificate in **Settings → General → VPN & Device Management** if prompted.

### Other sideloaders

The same unsigned `.ipa` also works with **SideStore**, **AltStore**, and **TrollStore** (no re-signing needed on TrollStore devices).

## Enable local LAN Hermes & Picture-in-Picture

- **Local LAN Hermes**: Open **Settings → Hermes & AI**, enter your Hermes Web UI URL (for example `http://192.168.1.20:9119` or `http://hermes.tailnet.ts.net:9119`), and tap **Test Hermes access**. When iOS asks for **Local Network** permission, tap **Allow**.
- **Native Picture-in-Picture**: Keep **Settings → General → Picture in Picture → Start PiP Automatically** enabled on your iPhone/iPad. Tap the PiP icon in the video player or swipe home while a video is playing to keep watching in system Picture-in-Picture over other apps.
