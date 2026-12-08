---
title: Build from source
description: Build and test commands for Android, Website/PWA, Cloudflare Worker, Omarchy desktop, and iOS.
---

Builder Launcher spans five targets in one monorepo. Each target has its own toolchain and CI workflow.

## Android (`app/`)

JDK 17 and Gradle 8.11.1 are pinned with [Hermit](https://cashapp.github.io/hermit/) (`bin/`). Android SDK 35.

```bash
source bin/activate-hermit
gradle :app:testDebugUnitTest :app:verifyPaparazziDebug :app:lintDebug :app:assembleRelease
```

`./bin/gradle` works without sourcing. Do not rely on a machine-wide JDK or Gradle.

Release signing uses PKCS12 env vars:

| Variable | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_PATH` | Path to the `.p12` |
| `ANDROID_KEYSTORE_PASSWORD` | Store password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

CI (`.github/workflows/ci.yml`) runs unit tests, Paparazzi verify, lint, and (when signing secrets are available) a signed assemble. Same-repo pull requests publish prerelease `pr-<number>`; merges to `master` publish the latest GitHub Release. Fork PRs run unit tests, Paparazzi verify, and lint without requiring signing secrets.

Application id: `xyz.cdr.builderlauncher`. APK asset name: `builder-launcher-release.apk`.

## Docs site & Web PWA (`website/`)

Node 22. Astro + Starlight powers the manual (`website/src/content/docs/`), and Playwright covers browser E2E tests for the PWA (`website/public/web/`).

```bash
cd website
npm ci
npm test           # PWA unit tests (merge, reads, speech, habits, videos, sync)
npm run build      # Build Starlight docs site into website/dist/
npm run dev        # Local docs preview
npx playwright install --with-deps chromium
npm run test:e2e   # Playwright browser E2E tests
```

## Cloudflare Worker (`cloudflare/`)

TypeScript + Wrangler serving `builder.cdr.xyz` (D1 auth/revisions, R2 vault snapshots, feeds/articles/videos API, and static PWA assets synced from `website/public/web/`).

```bash
cd cloudflare
npm ci
npm test           # Syncs assets from website/public/web/ and runs Worker unit tests
npm run typecheck  # tsc --noEmit
npm run dev        # Local Wrangler dev server
npm run deploy     # Sync assets, apply schema.sql to D1, and deploy Worker
```

## Omarchy desktop (`omarchy/`)

C++ and Qt 6 Quick built with `qmake6` and packaged with `makepkg`. Requires `base-devel qt6-base qt6-declarative qt6-multimedia qt6-svg qt6-wayland ffmpeg`.

```bash
cd omarchy
./bin/test         # Merge fixtures, i18n checks, and C++/Qt unit tests
./bin/build        # Compile ./build/builder-launcher with qmake6 + make
./bin/install      # Package with makepkg -fsi and add to app launcher
```

## iOS companion (`ios/`)

Swift 5.9+ / SwiftUI targeting iOS 17.0+, with a shared SwiftPM package (`ios/Core`) and an XcodeGen project (`ios/project.yml`). Requires macOS + Xcode 15.4+ and `xcodegen` (`brew install xcodegen`).

```bash
cd ios/Core
swift test

cd ..
xcodegen generate
xcodebuild -project BuilderLauncher.xcodeproj \
  -scheme BuilderLauncher \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  clean build
```

CI (`.github/workflows/ios.yml`) packages the unsigned `.app` into `BuilderLauncher-unsigned.ipa` and publishes it to the `ios-latest` GitHub prerelease for sideloading with Feather, SideStore, AltStore, or TrollStore.
