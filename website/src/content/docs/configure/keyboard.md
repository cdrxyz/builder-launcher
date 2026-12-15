---
title: Keyboard
description: Auto, hardware, or software. Shortcuts and layout for Unihertz Titan 2 Elite and other keyboard phones.
---

<div class="shot-row">

![Builder Launcher home on Unihertz Titan 2 Elite](../../../assets/screenshots/titan-home.png)
![Minimal OS theme on Unihertz Titan 2 Elite](../../../assets/screenshots/titan-home-plain.png)
![Type-to-search app filtering on Unihertz Titan 2 Elite](../../../assets/screenshots/titan-home-apps.png)
![Slash command menu on Unihertz Titan 2 Elite](../../../assets/screenshots/titan-slash.png)

</div>

Keyboard mode in settings: `auto` (default), `hardware`, or `software`.

| Mode | Behavior |
| --- | --- |
| auto | Treats an exposed hardware QWERTY as present (Titan 2 Elite, Titan 2/Pocket/Slim, Minimal Phone, Clicks keyboards, and open sliders). Falls back to the software keyboard when a slider is closed or an external keyboard is detached. |
| hardware | Always hide the software keyboard; bar sits above the physical keys. |
| software | Always keep the software keyboard open under the command bar. |

## Hardware keyboard shortcuts

The command bar always sits at the bottom and keeps focus on the home screen.

| Key | Action |
| --- | --- |
| `Enter` | Submit command, launch highlighted search match, send Hub reply, or submit Hermes reply |
| `Shift + Enter` | Insert a newline in multi-line modes (`-` todos, `?` AI) |
| `Tab` / `Ctrl + K` / `>` | Open the prefix menu when the bar is empty (avoids digging for `>` in the `Sym` layer) |
| `↑` / `↓` | Move through `/` slash commands, `>` prefixes, app matches, contacts, stock hits, podcast hits, Hub messages, and weather city suggestions |
| `←` / `→` | Open Podcasts (`←`) or Hub (`→`) when the bar is empty; when typing, arrows and Cursor Assistant move the text cursor instead. Press `←` in Hub to return home |
| `Esc` | Close menus, clear the current prompt or search, save and close a note, or go back from an inner screen |
| `Ctrl + S` | Save and close in the note editor |
| `Space` / `Enter` | On an alarm alert: `Space` or `S` snoozes, `Enter`/`Esc`/`D` dismisses. On a timer alert: `Space`/`Enter`/`Esc` stops, `R` runs again |

## Square & short screens

On compact displays under 560 dp tall (such as the 4.03" 1080×1200 Unihertz Titan 2 Elite or 716×720 Titan Pocket):

- The home clock face and header spacing tighten automatically so tasks, pinned apps, and the command bar stay visible together.
- Filtering apps or opening the `/` or `>` menu hides the clock header and scrolls results cleanly so matches are not clipped off-screen.
- Full-screen alarm and timer alerts scale to fit short displays without pushing actions below the fold.

## Unihertz Titan 2 / Titan 2 Elite tips

- **Turn off stock A–Z Home shortcuts:** Unihertz firmware includes single-letter app shortcuts (`Settings → Intelligent assistance / Shortcut keys`) that intercept letters on the home screen before Builder Launcher sees them. Disable single-letter home shortcuts (or keep long-press shortcuts only) so typing goes straight into the command bar.
- **Cursor Assistant & Scroll Assistant:** Swiping left/right with Cursor Assistant moves the cursor while typing and only switches to Podcasts/Hub when the command bar is empty. Swiping up/down scrolls filtered app results, menus, and lists.
- **Extra vertical space:** If your physical-keyboard IME shows a bottom candidate/symbol toolbar strip, turning that strip off in system keyboard settings gives you more room above the command bar on the 4.03" screen.

## E-ink keyboard phones (Minimal Phone)

Switch **Clock face** to **digital** in Settings to avoid 1-second analog hand redraws on e-ink panels. The `plain` (Minimal OS) light and dark themes are built for high-contrast e-ink screens.

## Autocorrect & period spacing

On software and hardware keyboards, default `>` mode disables autocorrect so the calculator is not rewritten, and drops the extra space a keyboard inserts after a period. Switching the prompt to `-` (todos), `+` (notes), or `?` (AI) turns autocorrect back on and keeps that space, unless the line is an equation.
