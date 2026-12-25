package xyz.cdr.builderlauncher.podcasts

import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.videos.Videos
import kotlinx.serialization.Serializable
import java.security.MessageDigest

object Podcasts {
    const val MORE = "… all podcasts >"
    const val BACK = "<"
    const val HOME = ">"
    const val COMMAND = "podcasts"
    const val DEFAULT_CACHE_BYTES = 5L * 1024 * 1024 * 1024
    const val CONTINUE = 3
    const val NEW = 5
    const val MAX_SHOWS = 200
    const val FINISH_REMAINING_MS = 30_000L
    const val SKIP_MS = 15_000L
    const val BAR_SIDE_DP = 36
    const val SECTION_RECENT = "recent"
    const val SECTION_NEXT = "next 5 episodes"
    const val SECTION_SHOWS = "podcasts"
    const val ALL_RECENT = "… all recent episodes >"
    const val ALL_NEXT = "… all next episodes >"
    const val ART_DP = 36
    const val TITLE_LINES = 3
    const val SHOW_LINES = 1
    const val DEFAULT_SPEED = 1.0f
    const val DEFAULT_SKIP_SILENCE = true
    const val HOME_MARK_IDLE_MS = 8_000L
    const val MEDIA_ACTION_STOP = 1L
    const val MEDIA_ACTION_PAUSE = 1L shl 1
    const val MEDIA_ACTION_PLAY = 1L shl 2
    const val MEDIA_ACTION_REWIND = 1L shl 3
    const val MEDIA_ACTION_SKIP_TO_PREVIOUS = 1L shl 4
    const val MEDIA_ACTION_SKIP_TO_NEXT = 1L shl 5
    const val MEDIA_ACTION_FAST_FORWARD = 1L shl 6
    const val MEDIA_ACTION_SEEK = 1L shl 8
    const val MEDIA_ACTION_PLAY_PAUSE = 1L shl 9
    const val ACTION_NOW_PLAYING = "xyz.cdr.builderlauncher.podcasts.NOW_PLAYING"
    const val EXTRA_OPEN_NOW_PLAYING = "open_now_playing"
    val SPEED_STEPS = listOf(0.8f, 1.0f, 1.1f, 1.2f, 1.4f, 1.6f, 1.8f, 2.0f, 2.5f, 3.0f)
    val CACHE_PRESETS = listOf(
        1L * 1024 * 1024 * 1024,
        5L * 1024 * 1024 * 1024,
        10L * 1024 * 1024 * 1024,
        20L * 1024 * 1024 * 1024,
    )

    fun matchesQuery(query: String): Boolean {
        val q = query.trim().lowercase()
        if (q.length < 2) return false
        return COMMAND.startsWith(q) || "podcast".startsWith(q)
    }

    fun looksLikeFeedUrl(raw: String): Boolean {
        val t = raw.trim()
        if (t.contains(' ') || t.contains('\n')) return false
        return t.startsWith("https://", ignoreCase = true) || t.startsWith("http://", ignoreCase = true)
    }

    fun finished(progress: EpisodeProgress?): Boolean {
        if (progress == null) return false
        if (progress.finished) return true
        val duration = progress.durationMs
        if (duration <= 0L) return false
        val remaining = duration - progress.positionMs
        return remaining <= FINISH_REMAINING_MS || progress.positionMs * 100 >= duration * 95
    }

    fun homeRows(
        shows: List<PodcastShow>,
        episodes: List<PodcastEpisode>,
        progress: Map<String, EpisodeProgress>,
        currentEpisodeId: String? = null,
        articleCount: Int = 0,
        videoCount: Int = 0,
    ): List<PodcastHomeRow> {
        val showById = shows.associateBy { it.feedUrl.lowercase() }
        val episodesById = episodes.associateBy { it.id }
        val currentId = currentEpisodeId?.takeIf { it.isNotBlank() }
        val continueRows = progress.values
            .filter { inRecent(it) && it.episodeId != currentId }
            .sortedWith(recentComparator())
            .mapNotNull { p ->
                val episode = episodesById[p.episodeId] ?: return@mapNotNull null
                val show = showById[episode.showId.lowercase()] ?: return@mapNotNull null
                PodcastHomeRow.Continue(episode, show, p)
            }
            .take(CONTINUE)
        val skipIds = HashSet<String>(continueRows.size + 1)
        for (row in continueRows) skipIds.add(row.episode.id)
        if (currentId != null) skipIds.add(currentId)
        val fresh = ArrayList<PodcastHomeRow.Fresh>(NEW + 1)
        var minFreshDate = Long.MIN_VALUE
        for (episode in episodes) {
            if (fresh.size == NEW && episode.pubDate <= minFreshDate) continue
            if (episode.id in skipIds) continue
            val p = progress[episode.id]
            if (finished(p) || skipped(p)) continue
            val show = showById[episode.showId.lowercase()] ?: continue
            val row = PodcastHomeRow.Fresh(episode, show)
            var pos = fresh.size
            while (pos > 0 && fresh[pos - 1].episode.pubDate < episode.pubDate) {
                pos--
            }
            if (pos < NEW) {
                fresh.add(pos, row)
                if (fresh.size > NEW) fresh.removeAt(NEW)
                if (fresh.size == NEW) minFreshDate = fresh[NEW - 1].episode.pubDate
            }
        }
        val subs = shows.filter { it.feedUrl != Reads.SAVED_FEED && it.feedUrl != Videos.SAVED_FEED }.sortedBy { it.title.lowercase() }
            .map { PodcastHomeRow.Subscription(it) }
            .toMutableList()
        Reads.savedArticlesShow(articleCount)?.let { subs.add(0, PodcastHomeRow.Subscription(it)) }
        Videos.savedShow(videoCount)?.let { subs.add(if (articleCount > 0) 1 else 0, PodcastHomeRow.Subscription(it)) }
        val rows = mutableListOf<PodcastHomeRow>()
        if (continueRows.isNotEmpty()) {
            rows += PodcastHomeRow.Header(SECTION_RECENT)
            rows += continueRows
            rows += PodcastHomeRow.More(ALL_RECENT)
        }
        if (fresh.isNotEmpty()) {
            rows += PodcastHomeRow.Header(SECTION_NEXT)
            rows += fresh
            rows += PodcastHomeRow.More(ALL_NEXT)
        }
        if (subs.isNotEmpty()) {
            rows += PodcastHomeRow.Header(SECTION_SHOWS)
            rows += subs
        }
        return rows
    }

    fun filesToDelete(
        files: List<PodcastCacheFile>,
        capBytes: Long,
        keepIds: Set<String> = emptySet(),
    ): List<String> {
        if (capBytes <= 0L) return files.filter { it.episodeId !in keepIds }.map { it.episodeId }
        val total = files.sumOf { it.bytes }
        if (total <= capBytes) return emptyList()
        var used = total
        val drop = mutableListOf<String>()
        for (file in files.sortedBy { it.lastAccessAt }) {
            if (used <= capBytes) break
            if (file.episodeId in keepIds) continue
            drop += file.episodeId
            used -= file.bytes
        }
        return drop
    }

    fun formatDuration(ms: Long): String {
        val totalSec = (ms / 1000).coerceAtLeast(0)
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        val s = totalSec % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
    }

    fun formatPosition(positionMs: Long, durationMs: Long): String =
        "${formatDuration(positionMs)} of ${formatDuration(durationMs)}"

    fun parseDuration(raw: String): Long {
        val t = raw.trim()
        if (t.isEmpty()) return 0L
        if (t.contains(':')) {
            val parts = t.split(':')
            if (parts.any { it.toLongOrNull() == null }) return 0L
            val nums = parts.map { it.toLong() }
            val sec = when (nums.size) {
                3 -> nums[0] * 3600 + nums[1] * 60 + nums[2]
                2 -> nums[0] * 60 + nums[1]
                1 -> nums[0]
                else -> return 0L
            }
            return sec * 1000L
        }
        val sec = t.toLongOrNull() ?: return 0L
        return sec * 1000L
    }

    fun cacheLabel(bytes: Long): String {
        val gb = 1024L * 1024L * 1024L
        val mb = 1024L * 1024L
        val n = bytes.coerceAtLeast(0L)
        return when {
            n >= gb && n % gb == 0L -> "${n / gb} GB"
            n >= gb -> "%.1f GB".format(n / gb.toDouble())
            n >= mb && n % mb == 0L -> "${n / mb} MB"
            n >= mb -> "%.1f MB".format(n / mb.toDouble())
            else -> "0 MB"
        }
    }

    fun cacheFileName(episodeId: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(episodeId.toByteArray(Charsets.UTF_8))
        return digest.take(16).joinToString("") { "%02x".format(it) } + ".bin"
    }

    /** One file per show. Unsubscribe deletes it instead of rewriting every other show's notes. */
    fun catalogName(feedUrl: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(feedUrl.trim().lowercase().toByteArray(Charsets.UTF_8))
        return digest.take(8).joinToString("") { "%02x".format(it) } + ".json"
    }

    fun skip(positionMs: Long, durationMs: Long, deltaMs: Long): Long {
        val cap = durationMs.coerceAtLeast(0L)
        return (positionMs + deltaMs).coerceIn(0L, cap)
    }

    fun progressAt(x: Float, width: Float, durationMs: Long): Long {
        if (durationMs <= 0L || width <= 0f) return 0L
        val t = (x / width).coerceIn(0f, 1f)
        return (t * durationMs).toLong()
    }

    fun fraction(positionMs: Long, durationMs: Long): Float {
        if (durationMs <= 0L) return 0f
        return (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
    }

    fun speedAt(x: Float, width: Float): Float {
        val i = indexAt(x, width, SPEED_STEPS.size)
        return SPEED_STEPS[i]
    }

    fun snapSpeed(speed: Float): Float =
        SPEED_STEPS.minBy { kotlin.math.abs(it - speed) }

    fun skipSilenceLabel(on: Boolean): String = if (on) "on" else "off"

    fun formatSpeed(speed: Float): String {
        val s = snapSpeed(speed)
        val whole = s.toInt()
        return if (s == whole.toFloat()) "${whole}×" else "%.1f×".format(java.util.Locale.US, s)
    }

    const val POSITION_PUBLISH_MS = 1_000L
    const val POSITION_SAVE_MS = 10_000L
    const val POSITION_SYNC_MS = 15_000L

    fun shouldPublishPlayback(previous: PlaybackState, next: PlaybackState): Boolean {
        if (previous.episodeId != next.episodeId) return true
        if (previous.playing != next.playing) return true
        if (previous.speed != next.speed) return true
        if (previous.skipSilence != next.skipSilence) return true
        if (previous.durationMs != next.durationMs) return true
        if (previous.error != next.error) return true
        return previous.positionMs / POSITION_PUBLISH_MS != next.positionMs / POSITION_PUBLISH_MS
    }

    fun shouldCheckpointPlayback(
        lastSavedAtElapsedMs: Long,
        nowElapsedMs: Long,
        lastSavedPositionMs: Long,
        positionMs: Long,
        intervalMs: Long = POSITION_SAVE_MS,
    ): Boolean {
        if (positionMs == lastSavedPositionMs) return false
        if (nowElapsedMs - lastSavedAtElapsedMs >= intervalMs) return true
        return kotlin.math.abs(positionMs - lastSavedPositionMs) >= intervalMs
    }

    fun shouldUploadPlayback(
        lastUploadElapsedMs: Long,
        nowElapsedMs: Long,
        playing: Boolean,
        intervalMs: Long = POSITION_SYNC_MS,
    ): Boolean {
        if (!playing) return false
        if (lastUploadElapsedMs <= 0L) return true
        return nowElapsedMs - lastUploadElapsedMs >= intervalMs
    }

    fun checkpointProgress(
        previous: EpisodeProgress?,
        episodeId: String,
        positionMs: Long,
        durationMs: Long,
        now: Long,
    ): EpisodeProgress {
        val dur = durationMs.takeIf { it > 0L } ?: previous?.durationMs ?: 0L
        val pos = positionMs.coerceAtLeast(0L)
        return EpisodeProgress(
            episodeId = episodeId,
            positionMs = pos,
            durationMs = dur,
            lastPlayedAt = now,
            finished = false,
            skipped = previous?.skipped == true,
            savedAt = previous?.savedAt ?: 0L,
        )
    }

    fun speedProgress(speed: Float): Float =
        fraction(
            SPEED_STEPS.indexOf(snapSpeed(speed)).coerceAtLeast(0).toLong(),
            SPEED_STEPS.lastIndex.toLong(),
        )

    private val EPISODE_DATE_FMT = ThreadLocal.withInitial {
        HashMap<java.util.Locale, java.text.SimpleDateFormat>()
    }

    fun formatEpisodeDate(
        pubDate: Long,
        locale: java.util.Locale = java.util.Locale.US,
        timeZone: java.util.TimeZone = java.util.TimeZone.getDefault(),
    ): String {
        if (pubDate <= 0L) return ""
        val fmt = EPISODE_DATE_FMT.get()!!.getOrPut(locale) {
            java.text.SimpleDateFormat("d MMM yyyy", locale)
        }
        fmt.timeZone = timeZone
        return fmt.format(java.util.Date(pubDate))
    }

    fun inRecent(progress: EpisodeProgress?): Boolean {
        if (progress == null || finished(progress) || skipped(progress)) return false
        return progress.lastPlayedAt > 0L || progress.savedAt > 0L
    }

    fun recentAt(progress: EpisodeProgress): Long = maxOf(progress.lastPlayedAt, progress.savedAt)

    // Played episodes always rank ahead of saved-only (+) episodes, ordered by most recently played.
    private fun recentComparator(): Comparator<EpisodeProgress> = Comparator { a, b ->
        val aPlayed = a.lastPlayedAt > 0L
        val bPlayed = b.lastPlayedAt > 0L
        when {
            aPlayed != bPlayed -> if (aPlayed) -1 else 1
            aPlayed -> b.lastPlayedAt.compareTo(a.lastPlayedAt)
            else -> b.savedAt.compareTo(a.savedAt)
        }
    }

    fun savedProgress(
        previous: EpisodeProgress?,
        episodeId: String,
        durationMs: Long,
        now: Long,
    ): EpisodeProgress {
        val dur = durationMs.takeIf { it > 0L } ?: previous?.durationMs ?: 0L
        return EpisodeProgress(
            episodeId = episodeId,
            positionMs = previous?.positionMs ?: 0L,
            durationMs = dur,
            lastPlayedAt = previous?.lastPlayedAt ?: 0L,
            finished = previous?.finished == true,
            skipped = false,
            savedAt = now,
        )
    }

    fun progressAfterSkip(
        previous: EpisodeProgress?,
        episodeId: String,
        durationMs: Long,
        now: Long,
        skipped: Boolean,
    ): EpisodeProgress {
        val dur = durationMs.takeIf { it > 0L } ?: previous?.durationMs ?: 0L
        return EpisodeProgress(
            episodeId = episodeId,
            positionMs = previous?.positionMs ?: 0L,
            durationMs = dur,
            lastPlayedAt = now,
            finished = previous?.finished == true,
            skipped = skipped,
            savedAt = previous?.savedAt ?: 0L,
        )
    }

    fun recentEpisodes(
        shows: List<PodcastShow>,
        episodes: List<PodcastEpisode>,
        progress: Map<String, EpisodeProgress>,
    ): List<PodcastEpisode> {
        val showById = shows.associateBy { it.feedUrl.lowercase() }
        val episodesById = episodes.associateBy { it.id }
        return progress.values
            .filter { inRecent(it) }
            .sortedWith(recentComparator())
            .mapNotNull { row ->
                val episode = episodesById[row.episodeId] ?: return@mapNotNull null
                if (showById[episode.showId.lowercase()] == null) return@mapNotNull null
                episode
            }
    }

    fun catalogEpisodes(
        shows: List<PodcastShow>,
        episodes: List<PodcastEpisode>,
    ): List<PodcastEpisode> {
        val feeds = shows.map { it.feedUrl.lowercase() }.toSet()
        return episodes
            .filter { it.showId.lowercase() in feeds }
            .sortedByDescending { it.pubDate }
    }

    fun skipped(progress: EpisodeProgress?): Boolean = progress?.skipped == true

    fun episodeListDimmed(skipped: Boolean, finished: Boolean): Boolean = skipped || finished

    fun nowPlayingVisible(playing: Boolean, episodeId: String?): Boolean =
        playing && !episodeId.isNullOrBlank()

    fun homePodcastMark(
        playing: Boolean,
        episodeLoaded: Boolean,
        pausedForMs: Long?,
        idleMs: Long = HOME_MARK_IDLE_MS,
    ): HomePodcastMark = when {
        playing && episodeLoaded -> HomePodcastMark.PAUSE
        episodeLoaded && pausedForMs != null && pausedForMs < idleMs -> HomePodcastMark.PLAY
        else -> HomePodcastMark.HEADPHONES
    }

    fun nowPlayingBarVisible(episodeId: String?, finished: Boolean = false): Boolean =
        !episodeId.isNullOrBlank() && !finished

    fun playbackEnded(playing: Boolean, positionMs: Long, durationMs: Long): Boolean =
        !playing && finished(EpisodeProgress("", positionMs, durationMs))

    fun episodeLeftMeta(progress: EpisodeProgress?, durationMs: Long): String {
        if (skipped(progress)) {
            return if (durationMs > 0) formatDuration(durationMs) else ""
        }
        if (progress != null && !finished(progress) && progress.positionMs > 0L) {
            val dur = progress.durationMs.takeIf { it > 0L } ?: durationMs
            return if (dur > 0L) formatPosition(progress.positionMs, dur) else ""
        }
        val dur = progress?.durationMs?.takeIf { it > 0L } ?: durationMs
        return if (dur > 0L) formatDuration(dur) else ""
    }

    fun downloadPercent(received: Long, total: Long): Int {
        if (total <= 0L) return 0
        return ((received * 100) / total).toInt().coerceIn(0, 100)
    }

    fun downloadLabel(
        downloaded: Boolean,
        busy: Boolean,
        percent: Int,
        knownTotal: Boolean,
    ): String = when {
        downloaded && !busy -> "downloaded"
        busy && knownTotal -> "downloading $percent%"
        busy -> "downloading…"
        else -> "download"
    }

    fun canQueueDownload(
        episodeId: String,
        enclosureUrl: String,
        downloaded: Set<String>,
        queued: Set<String>,
    ): Boolean {
        if (episodeId.isBlank() || enclosureUrl.isBlank()) return false
        if (episodeId in downloaded || episodeId in queued) return false
        return true
    }

    fun enqueueDownload(
        queued: List<String>,
        episodeId: String,
        enclosureUrl: String,
        downloaded: Set<String>,
    ): List<String> {
        if (!canQueueDownload(episodeId, enclosureUrl, downloaded, queued.toSet())) return queued
        return queued + episodeId
    }

    fun downloadProgressLabel(
        episodeId: String,
        transfers: Map<String, DownloadProgress>,
    ): String {
        val transfer = transfers[episodeId] ?: return ""
        if (transfer.totalBytes > 0L) return "${downloadPercent(transfer.receivedBytes, transfer.totalBytes)}%"
        return "0%"
    }

    fun playedDownloadsToDelete(
        downloads: Set<String>,
        progress: Map<String, EpisodeProgress>,
    ): List<String> = downloads.filter { finished(progress[it]) || skipped(progress[it]) }

    /** One removal. Do not walk the show's episodes and rewrite the catalog per row. */
    fun withoutShow(
        shows: List<PodcastShow>,
        episodes: List<PodcastEpisode>,
        progress: Map<String, EpisodeProgress>,
        feedUrl: String,
    ): ShowRemoval {
        val removedIds = episodes
            .filter { it.showId.equals(feedUrl, ignoreCase = true) }
            .map { it.id }
            .toSet()
        return ShowRemoval(
            shows = shows.filterNot { it.feedUrl.equals(feedUrl, ignoreCase = true) },
            episodes = episodes.filterNot { it.showId.equals(feedUrl, ignoreCase = true) },
            progress = progress.filterKeys { it !in removedIds },
            removedIds = removedIds,
        )
    }

    fun mediaSessionActive(
        episodeId: String?,
        stopped: Boolean,
        playing: Boolean = true,
    ): Boolean {
        if (stopped || episodeId.isNullOrBlank()) return false
        return true
    }

    fun mediaActions(playing: Boolean): Long {
        val common = MEDIA_ACTION_PLAY_PAUSE or MEDIA_ACTION_STOP or MEDIA_ACTION_SEEK or
            MEDIA_ACTION_REWIND or MEDIA_ACTION_FAST_FORWARD or
            MEDIA_ACTION_SKIP_TO_PREVIOUS or MEDIA_ACTION_SKIP_TO_NEXT
        return common or if (playing) MEDIA_ACTION_PAUSE else MEDIA_ACTION_PLAY
    }

    fun mediaSkipMs(forward: Boolean): Long = if (forward) SKIP_MS else -SKIP_MS

    /** Starting a foreground service only to stop it crashes the launcher if startForeground is skipped. */
    fun startsForegroundServiceToStop(): Boolean = false

    /**
     * stopService destroys the service without onStartCommand. The foreground
     * notification has to drop before the session is released, or Android kills
     * a mediaPlayback service that never called stopForeground.
     */
    fun releaseForegroundPlayback(stopForeground: () -> Unit, release: () -> Unit) {
        stopForeground()
        release()
    }

    fun foregroundReleaseOrder(): List<String> {
        val order = mutableListOf<String>()
        releaseForegroundPlayback(
            stopForeground = { order += "foreground" },
            release = { order += "release" },
        )
        return order
    }

    fun shouldOpenNowPlaying(action: String?, openExtra: Boolean): Boolean =
        action == ACTION_NOW_PLAYING || openExtra

    fun searchRowShowsArt(artworkUrl: String): Boolean = artworkUrl.trim().isNotEmpty()

    fun titleMaxLines(home: Boolean): Int = if (home) TITLE_LINES else Int.MAX_VALUE

    fun showMaxLines(nextEpisodes: Boolean): Int = if (nextEpisodes) SHOW_LINES else Int.MAX_VALUE

    fun pickNotes(encoded: String, summary: String, description: String): String {
        val raw = listOf(encoded, summary, description).firstOrNull { it.isNotBlank() }.orEmpty()
        return plainNotes(raw)
    }

    fun plainNotes(raw: String): String {
        if (raw.isBlank()) return ""
        val len = raw.length
        val out = StringBuilder(len)
        var pendingSpace = false
        var pendingNewlines = 0
        var started = false

        fun emitNewline() {
            pendingSpace = false
            if (started && pendingNewlines < 2) pendingNewlines++
        }

        fun emitChar(c: Char) {
            when (c) {
                '\n' -> emitNewline()
                ' ', '\t' -> if (started && pendingNewlines == 0) pendingSpace = true
                else -> {
                    if (pendingNewlines > 0) {
                        repeat(pendingNewlines) { out.append('\n') }
                        pendingNewlines = 0
                        pendingSpace = false
                    } else if (pendingSpace) {
                        out.append(' ')
                        pendingSpace = false
                    }
                    started = true
                    out.append(c)
                }
            }
        }

        var i = 0
        while (i < len) {
            val c = raw[i]
            if (c == '\r') {
                if (i + 1 < len && raw[i + 1] == '\n') {
                    emitNewline()
                    i += 2
                    continue
                }
                emitChar(c)
                i++
                continue
            }
            if (c == '<') {
                val gt = raw.indexOf('>', i + 1)
                if (gt > i) {
                    var p = i + 1
                    val closing = p < gt && raw[p] == '/'
                    if (closing) p++
                    val nameStart = p
                    while (p < gt && raw[p].isLetterOrDigit()) p++
                    val tagLen = p - nameStart
                    if (!closing && tagLen == 2 && raw.regionMatches(nameStart, "br", 0, 2, ignoreCase = true)) {
                        emitNewline()
                    } else if (closing && isNoteBlockTag(raw, nameStart, tagLen)) {
                        emitNewline()
                        emitNewline()
                    }
                    i = gt + 1
                    continue
                }
            }
            if (c == '&') {
                val semi = findNoteEntityEnd(raw, i, len)
                if (semi > i) {
                    val decoded = decodeNoteEntity(raw, i + 1, semi)
                    if (decoded != null) {
                        for (dc in decoded) emitChar(dc)
                        i = semi + 1
                        continue
                    }
                }
            }
            emitChar(c)
            i++
        }
        return out.toString().trim()
    }

    private fun isNoteBlockTag(s: String, start: Int, len: Int): Boolean = when (len) {
        1 -> s[start] == 'p' || s[start] == 'P'
        2 -> s.regionMatches(start, "li", 0, 2, ignoreCase = true) ||
            s.regionMatches(start, "tr", 0, 2, ignoreCase = true) ||
            ((s[start] == 'h' || s[start] == 'H') && s[start + 1] in '1'..'6')
        3 -> s.regionMatches(start, "div", 0, 3, ignoreCase = true)
        10 -> s.regionMatches(start, "blockquote", 0, 10, ignoreCase = true)
        else -> false
    }

    private fun findNoteEntityEnd(s: String, ampIdx: Int, len: Int): Int {
        val max = minOf(len, ampIdx + 12)
        var j = ampIdx + 1
        while (j < max) {
            val ch = s[j]
            if (ch == ';') return j
            if (ch == '&' || ch == '<' || ch.isWhitespace()) return -1
            j++
        }
        return -1
    }

    private fun decodeNoteEntity(s: String, start: Int, end: Int): String? {
        val n = end - start
        if (n <= 0) return null
        if (s[start] == '#') {
            if (n < 2) return null
            var acc = 0
            for (k in start + 1 until end) {
                val ch = s[k]
                if (ch !in '0'..'9') return null
                acc = acc * 10 + (ch - '0')
                if (acc > 0x10FFFF) return null
            }
            if (acc !in 1..0x10FFFF) return null
            return if (acc <= 0xFFFF) acc.toChar().toString() else String(Character.toChars(acc))
        }
        return when {
            n == 4 && s.regionMatches(start, "nbsp", 0, 4, ignoreCase = true) -> " "
            n == 3 && s.regionMatches(start, "amp", 0, 3) -> "&"
            n == 2 && s.regionMatches(start, "lt", 0, 2) -> "<"
            n == 2 && s.regionMatches(start, "gt", 0, 2) -> ">"
            n == 4 && s.regionMatches(start, "quot", 0, 4) -> "\""
            n == 4 && s.regionMatches(start, "apos", 0, 4) -> "'"
            else -> null
        }
    }

    fun parseTimestamp(raw: String): Long? {
        val t = raw.trim().trim('[', ']', '(', ')')
        if (!t.contains(':')) return null
        val parts = t.split(':')
        if (parts.size !in 2..3) return null
        if (parts.any { it.toLongOrNull() == null }) return null
        val ms = parseDuration(t)
        return ms.takeIf { it >= 0L }
    }

    fun timestamps(text: String): List<TimestampHit> {
        if (text.isBlank()) return emptyList()
        return CLOCK.findAll(text).mapNotNull { m ->
            val raw = m.value
            val ms = parseTimestamp(raw) ?: return@mapNotNull null
            TimestampHit(m.range.first, m.range.last + 1, ms, raw)
        }.toList()
    }

    fun timestampAt(text: String, index: Int): Long? =
        timestamps(text).firstOrNull { index in it.start until it.end }?.positionMs

    fun sortEpisodes(episodes: List<PodcastEpisode>, order: EpisodeOrder): List<PodcastEpisode> =
        when (order) {
            EpisodeOrder.NEWEST -> episodes.sortedByDescending { it.pubDate }
            EpisodeOrder.OLDEST -> episodes.sortedBy { it.pubDate }
        }

    fun nextEpisode(
        episodes: List<PodcastEpisode>,
        currentId: String,
        progress: Map<String, EpisodeProgress>,
    ): PodcastEpisode? {
        val start = episodes.indexOfFirst { it.id == currentId }
        if (start < 0) return null
        for (i in start + 1 until episodes.size) {
            val episode = episodes[i]
            val seen = progress[episode.id]
            if (finished(seen) || skipped(seen)) continue
            return episode
        }
        return null
    }

    fun episodeOrderLabel(order: EpisodeOrder): String = when (order) {
        EpisodeOrder.NEWEST -> "newest first"
        EpisodeOrder.OLDEST -> "oldest first"
    }

    fun parseEpisodeOrder(raw: String?): EpisodeOrder = when (raw?.trim()?.lowercase()) {
        "oldest", "oldest first", "ascending", "asc" -> EpisodeOrder.OLDEST
        else -> EpisodeOrder.NEWEST
    }

    fun mergeShow(existing: PodcastShow?, incoming: PodcastShow): PodcastShow {
        if (existing == null) return incoming
        return incoming.copy(
            subscribedAt = existing.subscribedAt.takeIf { it > 0L } ?: incoming.subscribedAt,
            artworkUrl = incoming.artworkUrl.ifBlank { existing.artworkUrl },
            episodeOrder = existing.episodeOrder,
        )
    }

    private fun indexAt(x: Float, width: Float, count: Int): Int {
        if (count <= 1 || width <= 0f) return 0
        val t = (x / width).coerceIn(0f, 1f)
        return kotlin.math.round(t * (count - 1)).toInt().coerceIn(0, count - 1)
    }

    private val CLOCK = Regex("(?<!\\d)(?:\\d{1,2}:)?\\d{1,2}:\\d{2}(?!\\d)")
}

data class ShowRemoval(
    val shows: List<PodcastShow>,
    val episodes: List<PodcastEpisode>,
    val progress: Map<String, EpisodeProgress>,
    val removedIds: Set<String>,
)

@Serializable
enum class EpisodeOrder {
    NEWEST,
    OLDEST,
}

enum class HomePodcastMark {
    HEADPHONES,
    PLAY,
    PAUSE,
}

@Serializable
data class PodcastShow(
    val feedUrl: String,
    val title: String,
    val author: String = "",
    val artworkUrl: String = "",
    val subscribedAt: Long = 0L,
    val episodeOrder: EpisodeOrder = EpisodeOrder.NEWEST,
)

@Serializable
data class PodcastEpisode(
    val id: String,
    val showId: String,
    val title: String,
    val pubDate: Long = 0L,
    val durationMs: Long = 0L,
    val enclosureUrl: String = "",
    val description: String = "",
)

@Serializable
data class EpisodeProgress(
    val episodeId: String,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val lastPlayedAt: Long = 0L,
    val finished: Boolean = false,
    val skipped: Boolean = false,
    val savedAt: Long = 0L,
)

data class PodcastCacheFile(
    val episodeId: String,
    val bytes: Long,
    val lastAccessAt: Long,
)

data class DownloadProgress(
    val episodeId: String? = null,
    val receivedBytes: Long = 0L,
    val totalBytes: Long = 0L,
)

data class TimestampHit(
    val start: Int,
    val end: Int,
    val positionMs: Long,
    val raw: String,
)

data class PodcastHit(
    val title: String,
    val author: String = "",
    val feedUrl: String,
    val artworkUrl: String = "",
)

data class PodcastFeed(
    val show: PodcastShow,
    val episodes: List<PodcastEpisode>,
)

sealed class PodcastHomeRow {
    data class Header(val title: String) : PodcastHomeRow()

    data class Continue(
        val episode: PodcastEpisode,
        val show: PodcastShow,
        val progress: EpisodeProgress,
    ) : PodcastHomeRow()

    data class Fresh(
        val episode: PodcastEpisode,
        val show: PodcastShow,
    ) : PodcastHomeRow()

    data class Subscription(
        val show: PodcastShow,
    ) : PodcastHomeRow()

    data class More(val label: String) : PodcastHomeRow()
}
