# AGENTS.md — Builder Launcher Agent Guide

Concise repository reference for coding agents working in `builder-launcher`.

## Repository architecture

Builder Launcher is a 5-target monorepo sharing one vault schema, merge rules, and `BLB1` AES-256-GCM S3 backup format:

| Directory | Platform | Stack | Notes |
| --- | --- | --- | --- |
| `app/` | Android launcher | Kotlin, Jetpack Compose, Gradle 8.11.1 + JDK 17 (Hermit `bin/`) | Primary home screen (`xyz.cdr.builderlauncher`), Paparazzi screenshot goldens under `app/src/test/snapshots/` |
| `ios/` | iOS / iPadOS companion | SwiftUI (iOS 17+), SwiftPM `ios/Core`, XcodeGen `ios/project.yml` | Native PiP, Keychain S3/session storage, direct LAN Hermes, unsigned Feather `.ipa` on `ios-latest` |
| `omarchy/` | Omarchy Linux desktop | C++ / Qt 6 Quick (`qmake6` + `makepkg`) | Keyboard desk, `yt-dlp` video resolution & pop-out window, direct LAN Hermes, `omarchy/tests/fixtures/merge.json` |
| `website/` | Docs site + Web PWA | Astro + Starlight (`src/content/docs/`), vanilla JS PWA (`public/web/`), Playwright E2E (`e2e/`) | Starlight deploys to GitHub Pages at `/builder-launcher/`; PWA assets sync into `cloudflare/public/` |
| `cloudflare/` | Cloud API & PWA host | TypeScript Cloudflare Worker, D1 (auth/revisions), R2 (vault JSON & article audio) | Serves `builder.cdr.xyz`; `npm run sync-assets` copies `website/public/web/` into `cloudflare/public/` |

## Build & test commands

### Android (`app/`)

Always use the Hermit-pinned JDK 17 and Gradle 8.11.1 (never machine-wide Java/Gradle):

```bash
source bin/activate-hermit
gradle :app:testDebugUnitTest :app:verifyPaparazziDebug :app:lintDebug :app:assembleRelease
```

`./bin/gradle` also works without sourcing. Record updated UI goldens with:

```bash
./bin/gradle :app:recordPaparazziDebug
```

### Website & Web PWA (`website/`)

```bash
cd website
npm ci
npm test           # Node unit tests under scripts/*-test.mjs
npm run build      # Build Starlight docs into website/dist/
npm run test:e2e   # Playwright E2E tests (run `npx playwright install --with-deps chromium` once)
```

### Cloudflare Worker (`cloudflare/`)

```bash
cd cloudflare
npm ci
npm test           # Runs sync-assets + Worker unit tests (node --experimental-strip-types --experimental-sqlite)
npm run typecheck  # tsc --noEmit
```

### Omarchy desktop (`omarchy/`)

```bash
cd omarchy
./bin/test         # Merge parity fixtures, i18n catalog checks, C++/Qt unit tests
./bin/build        # qmake6 + make -> ./build/builder-launcher
./bin/install      # Build + makepkg -fsi
```

### iOS companion (`ios/`)

```bash
cd ios/Core && swift test
cd .. && xcodegen generate
xcodebuild -project BuilderLauncher.xcodeproj -scheme BuilderLauncher \
  -configuration Release -sdk iphoneos -destination 'generic/platform=iOS' \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGNING_IDENTITY="" clean build
```

## PR conventions

- **Branch & worktree:** use `YYYY-MM-DD.<agent>.<description>` in a dedicated git worktree. Do not check out feature branches in the main clone.
- **Reviewer:** `@adrw`.
- **PR template:** fill out `.github/pull_request_template.md` (Summary, Documentation checklist, Screenshots before/after or `n/a`, Test Plan).
- **Never commit:** keystores (`.p12`/`.jks`), API keys, secrets, or `*-ai.png` drafts.
- **Cross-platform merge parity:** any change to vault schema or merge rules must stay consistent across Android (`app/`), Web (`website/public/web/merge.js`), Omarchy (`omarchy/tests/fixtures/merge.json`), and iOS (`ios/Core`).

## Docs sync rules (required on every feature PR)

Matches `website/src/content/docs/develop/docs.md`. Every user-facing feature PR must update the Starlight manual:

| Change | Also update |
| --- | --- |
| Existing feature changed | Matching page under `website/src/content/docs/` (steps, tables, screenshots) |
| Net-new feature | New page, sidebar entry in `website/astro.config.mjs`, screenshot in `website/src/assets/screenshots/`, link from `use/commands.md` or `configure/settings.md` |
| Feature removed | Delete or rewrite the page and remove its sidebar entry in `website/astro.config.mjs` |
| UI copy or layout | Paparazzi goldens (`app/src/test/snapshots/`), `docs/screenshots/`, and `website/src/assets/screenshots/` |
| New prefix / built-in | `use/commands.md` **and** the feature page **and** on-screen help |
| New settings field | `configure/settings.md` plus the topic page |
| README-only fact | `README.md` **and** the matching docs page — keep them in sync |

### Starlight relative link rule

Starlight builds `website/src/content/docs/<a>/<b>.md` to `/builder-launcher/<a>/<b>/index.html` (trailing-slash directory URLs):

- Sibling page `<a>/<c>.md` → link as `../<c>/` (not `<c>/` or `./<c>/`).
- Page in another section `<x>/<y>.md` → link as `../../<x>/<y>/` (not `../<x>/<y>/`).
- Root `index.mdx` → link as `<a>/<b>/`.
- Markdown image imports (`![alt](../../../assets/screenshots/foo.png)`) resolve relative to the source file on disk and should stay `../../../assets/...`.

Always verify with `cd website && npm run build` and check `website/dist/` for zero broken internal links.

## Paparazzi screenshots

- Run `./bin/gradle :app:recordPaparazziDebug` after intentional Android UI changes and commit updated snapshots under `app/src/test/snapshots/`.
- Copy matching PNGs into `docs/screenshots/` (for `README.md`) and `website/src/assets/screenshots/` (for Starlight docs).
- CI enforces `./bin/gradle :app:verifyPaparazziDebug`.

## Web PWA service worker (`sw.js`) cache rule

Whenever you add, rename, or modify **any** file under `website/public/web/`:

1. Bump the `CACHE` constant version in `website/public/web/sw.js` (e.g., `builder-launcher-web-v73` → `builder-launcher-web-v74`).
2. Add any newly created static assets under `website/public/web/` to the `SHELL` array in `website/public/web/sw.js`.
3. Run `cd website && npm test` and `cd cloudflare && npm test` (which runs `npm run sync-assets` to copy `website/public/web/` into `cloudflare/public/`).
