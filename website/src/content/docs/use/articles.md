---
title: Articles
description: Paste an article URL and listen to it, with the place you left off saved.
---

Type `articles` or `/articles`.

![Article list with spoken position](../../../assets/screenshots/read-list.png)

The bar takes a URL. Enter adds it to the top of the list and keeps the title and publication. Each row shows where you left off, the same way a podcast episode shows position of length (`1:30 of 5:00`).

Type `1` to open the first article.

![Player with the article under the controls](../../../assets/screenshots/read-player.png)

The player has the title, play and skip controls, the article text, and **open in browser**. Scrolling a long article saves the place about every 10 seconds, and again when you leave, the same way a podcast saves position. Playback uses that same place. The article text and the place are in the account snapshot and in an S3 backup, so Android, [the web app](../../configure/web/), [iOS](../../start/ios/), and [Omarchy](../../start/omarchy/) all pick up where you left off days later.

The web app fetches the page through `/api/articles` on the same host, because article sites do not allow a browser to read them directly. A trailing slash the site requires is kept, including when the site redirects to add one. When a site blocks the reader or returns only a subscriber teaser, the host retries the page as a social crawler and then looks for a public copy in the Wayback Machine, picking the newest capture that is a real page rather than a saved block or paywall screen; the saved article keeps the original URL. The phone runs the same fallbacks when it fetches a page directly. Substack pages that arrive as a JavaScript shell are read from the post data embedded in the page, so the article saves in full instead of just the footer. Very long articles keep up to 200,000 characters for reading. Saving an article asks the account host to generate the speech (`/api/articles/audio`) and store the file. Before that recording, the host drops advertisements, sponsorships, newsletter plugs, and URLs from the spoken track only. The article text on the player stays as written. Play uses the stored file. It does not call xAI from the browser, and a saved file plays without an xAI sign-in. The voice control sits beside the speed, offers 8 voices, and defaults to Leo across Android, Web, iOS, and Omarchy. An article is one speech request (or automatically chained pieces for long articles). The list shows preparing audio, then audio ready. A failure stays on the row as audio failed, with the reason — tap **Retry** right beside the error status to clear the failed job and trigger a clean regeneration. Switching voices probes and prepares audio cleanly for the newly selected voice. Each row, and the player, shows generating… only while speech is actually being made. A file already on the phone stays downloaded, including one recorded before the spoken track dropped links. It is not shown as generating. The phone has a download control after the file exists. The web app does not: a download would replace the page. The phone also asks the account host to generate speech, and plays a file already on the phone without that request. Private and non-http links are refused.

On **[iOS](../../start/ios/)** and **[Omarchy](../../start/omarchy/)**, saved articles share the same clean reader, synced reading progress, `/api/articles/audio` speech generation with 8 voices, **Retry**, local MP3 piece caching, and automatic multi-piece chaining. iOS integrates article audio with Control Center, Lock Screen scrubbing, ±15s skip, and AirPods disconnect auto-pause; Omarchy exposes **Listen / Pause**, **Retry**, and **Voice** controls in the reader header and top-bar playback controls.

While an article is playing, the home podcast mark controls that article. Leaving the article screen, or leaving the app, does not stop it. Audio keeps playing in the background. Opening the page does not start a saved article. Starting a podcast or a saved video stops the article, and starting an article stops the podcast and the video. The lock screen and media controls show whichever one is actually playing. An article appears under a show called Saved Articles. That show also appears in the podcast list, opens the article list, and cannot be unsubscribed.
