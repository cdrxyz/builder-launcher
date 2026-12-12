---
title: Home
description: Analog clock, next calendar event, weather on the left, podcasts, rotating watchlist ticker, open todos, pinned apps, and the command bar.
---

![Home with clock, next calendar event, weather, last three todos, and the command bar](../../../assets/screenshots/home.png)

![Home with a running timer in place of the clock](../../../assets/screenshots/home-timer.png)

![Home with a snooze countdown in place of the clock](../../../assets/screenshots/home-snooze.png)

![Home with weather on the left and the watchlist ticker on the right](../../../assets/screenshots/home-ticker.png)

Home is empty on purpose. There is no icon grid. Apps you pin sit as names, or as a compact row of icons if you turn that on in [settings](../../configure/settings/).

| Piece | What it does |
| --- | --- |
| Podcasts | Headphones mark, top left. Tap it for [podcasts](../podcasts/). While audio is playing it is pause (tap to pause); after pause it is play for 8 seconds, then headphones again. While a saved article or saved video is playing, that mark controls the active article or video. Swipe from the left of home, or D-pad left, also opens the list. The whole home screen slides with your finger. |
| Weather | Condition icon over the temperature, on the left of the clock. Tap it for the [weather](../weather/) forecast. [Configure weather](../../configure/weather/). |
| Clock | Centered. Analog face by default, with digital time and weekday/date below. Settings can switch to digital only. While a timer is running, or an alarm is snoozed, the large time is the countdown instead. Tap a timer countdown for [clock](../clock/). Tap a snooze countdown for the alarm list, where that row has dismiss. Fired timers and alarms cover home full screen; over the lock when the phone is locked, and also when the phone is already unlocked. Todos completed today sit to the left of the face; today's productive share of screen time sits to the right (needs [usage](../usage/) access). Tap the count for [tasks](../todos/), the percent for usage. |
| Next event | Under the date. Title and time from the device calendar (`dentist · 09:00`, or `dentist · Tue 09:00` if it is not today). All-day events say `today` or the weekday. Hidden until you grant calendar access, and while nothing is upcoming. Tap it to open that event. Pick calendars in [settings](../../configure/calendar/). See [Calendar](../calendar/). |
| Ticker | To the right of the clock, left of the hub icon. Cycles the [watchlist](../stocks/) every 5 seconds with today's percent (green up, red down). Hidden when the list is empty. Tap it for the watchlist. |
| Hub | Messages icon, top right. Tap, swipe from the right of home, or D-pad right opens the [hub](../hub/). |
| Open todos | Up to the count in [settings](../../configure/settings/) (default 3, or 0 to hide). Tap to strike through; tap again to reopen. Hidden while the prefix menu or slash list is open, and while typing to filter apps. Swipe that list left for [habits](../habits/) and right to come back. |
| `… more tasks >` | Always on home, except while those menus are open or apps are filtering. Grey like the date, quieter than the task titles. Opens the full tasks list (no clock). `<` returns home. On the habits side this is `… more habits >`. |
| Pinned apps | Names by default. Tap to launch. Hold and drag to reorder. [Settings](../../configure/settings/) can switch to a centered icon row. Hidden while the prefix menu or slash list is open. See [apps](../apps/). |
| Command bar | Bottom of the screen. Type, then Enter. |

Finished todos do **not** sit on home. They live on the tasks list under open items, newest completed first.

Swipe up to Home (or the Home button) while already in Builder Launcher returns to this home screen — tasks, hub, notes, settings, and the rest. An open note is saved first. Home from another app restores the last launcher page instead: leave from tasks, come back on tasks.

Back is not Home. From tasks, hub, notes, and the rest it returns to this home screen. On home it resets the command bar to normal `>` mode if a prefix is active. It does not finish the launcher or reload the page you were on.

## Tasks list

![Full todos list with more-tasks command bar in dash mode](../../../assets/screenshots/todos.png)

On the tasks list the command bar starts in `-` task mode. Long-press and drag an open row to reorder. On the web app, up and down arrows do the same. A new task lands at the top on both, including after sync, until you move it lower. That position syncs with the account. Home preview stays tap-only. Pencil on an open task loads it into the bar to edit. Delete is only on completed tasks, and it stays deleted on a signed-in account. The copy icon copies open todos to the clipboard as a markdown checklist dated `YYYY-MM-DD` (no share sheet).

See [Todos](../todos/) for the `-` command.
