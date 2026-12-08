---
title: Install
description: Install Builder Launcher on Android, iOS, Omarchy desktop, or the Web PWA.
---

## Android — Obtainium (recommended)

1. Install [Obtainium](https://github.com/ImranR98/Obtainium/releases).
2. Open this link on the phone (Obtainium must already be installed):

   https://apps.obtainium.imranr.dev/redirect.html?r=obtainium://add/https://github.com/cdrxyz/builder-launcher

3. Confirm these fields if Obtainium asks:

   | Field | Value |
   | --- | --- |
   | App source URL | `https://github.com/cdrxyz/builder-launcher` |
   | App ID | `xyz.cdr.builderlauncher` |
   | APK filter | `builder-launcher-release` |
   | Include prereleases | off (on only if you want APKs from open pull requests) |

4. Add the app, install the APK, then open **Builder Launcher**.

## Android — Sideload

Download `builder-launcher-release.apk` from [Releases](https://github.com/cdrxyz/builder-launcher/releases) and install it.

Every pull request also publishes a **prerelease** tagged `pr-<number>` (replaced on each push to that PR). Merges to `master` publish a latest GitHub Release so Obtainium can update.

## Set as Home

Android asks once to make Builder Launcher the default Home app. If you declined, type `settings` → **Set as default home app**. See [Default home app](../../configure/default-home/).

## iOS (iPhone & iPad)

A native SwiftUI companion app (iOS 17.0+) shares the same account sync, encrypted S3 backup, native Picture-in-Picture videos, and direct LAN Hermes. Unsigned arm64 `.ipa` builds for **Feather**, SideStore, AltStore, and TrollStore are published on `ios-latest`. Install steps: [iOS](../ios/).

## Omarchy desktop

The native Qt Quick keyboard desk for Arch/Omarchy shares the same account and encrypted S3 backup, with local `yt-dlp` video resolution, pop-out video, and direct LAN Hermes. Install steps: [Omarchy](../omarchy/).

## Web PWA

Open [builder.cdr.xyz](https://builder.cdr.xyz) in Safari, Chrome, or Firefox and install it to your Home Screen or desktop. Setup: [Web](../../configure/web/).
