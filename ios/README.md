# Builder Launcher for iOS

Native SwiftUI iOS/iPadOS companion desk for Builder Launcher (iOS 17.0+), sharing the same vault schema and merge rules as Android, Omarchy, and [builder.cdr.xyz](https://builder.cdr.xyz).

## Features

- **Desk & Command Bar**: Home clock/date header, open tasks preview, quick jump to Tasks, Habits (14-day strip + local reminders), Notes (Markdown Edit/Preview), Videos, Read, Podcasts, AI/Hermes, Weather, Stocks, Timers, and Settings; bottom `/`, `?`, `=` command bar.
- **Native Videos + System PiP**: Direct residential-IP YouTube InnerTube resolution/search (with optional Piped & Worker fallbacks), **native iOS Picture-in-Picture** (`AVPictureInPictureController` with automatic inline-to-PiP handoff when swiping home), draggable in-app floating mini-player, WebVTT/timedtext **CC** overlay & track picker, **SponsorBlock** auto-skip, chapters, quality & speed switcher, audio-only mode, channel subscriptions & Atom RSS feed, and offline MP4 downloads.
- **Background Audio & Lock-Screen Controls**: Full `AVAudioSession`, `MPNowPlayingInfoCenter`, and `MPRemoteCommandCenter` support (play/pause, ±15s skip, lock-screen scrubber, artwork, AirPods disconnect pause) across Videos, Article TTS, and Podcasts.
- **Article Speech (TTS)**: Clean article reader with synced `/api/articles/audio` generation, local MP3 piece caching, automatic chaining, Retry, and 8 voices.
- **Direct LAN / Tailscale Hermes**: Connects directly from your iPhone to local/LAN/Tailscale Hermes Web UI (`:9119`) or API (`:8642`) with `Test Hermes access` probe and `?q=` handoff.
- **Sync & Encrypted S3 Backup**: Account vault sync with Keychain-stored session + automatic refresh, plus end-to-end encrypted `BLB1` AES-256-GCM S3 push/pull (`BackupCrypto`).

## Install with Feather (Sideloading)

Every release / CI run publishes an unsigned arm64 `.ipa` (`BuilderLauncher-unsigned.ipa`) on the `ios-latest` GitHub Release (and in the `ios-build` GitHub Actions workflow artifacts).

1. Download **`BuilderLauncher-unsigned.ipa`** from the [`ios-latest` release](https://github.com/cdrxyz/builder-launcher/releases/tag/ios-latest) on your iPhone/iPad (or transfer via AirDrop).
2. Open **Feather** → **Library** → tap **`+`** → **Import** and choose `BuilderLauncher-unsigned.ipa`.
3. Select **Builder Launcher**, tap **Sign**, pick your signing certificate (personal Apple developer cert or p12 + provisioning profile), and tap **Start Signing**.
4. Tap **Install** once signed. If prompted on first launch, trust the certificate in **Settings → General → VPN & Device Management**.

You can also sideload the same `.ipa` with **SideStore**, **AltStore**, or **TrollStore** (no signing required on TrollStore devices).

## Local LAN Hermes & Native PiP

- **Local LAN Hermes**: When connecting to a local Wi-Fi or Tailscale Hermes box (`http://192.168.x.x:9119`, `*.local`, `*.ts.net`), accept the iOS **Local Network** permission prompt on first connection. You can toggle it later in **iOS Settings → Privacy & Security → Local Network → Builder**.
- **Native Picture-in-Picture**: Ensure **iOS Settings → General → Picture in Picture → Start PiP Automatically** is enabled. While watching a video in Builder, swipe home or tap the PiP button to float the video over any other iOS app.

## Building from Source (macOS + Xcode 15.4+)

```sh
cd ios/Core && swift test
cd ..
xcodegen generate
xcodebuild -project BuilderLauncher.xcodeproj -scheme BuilderLauncher -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```
