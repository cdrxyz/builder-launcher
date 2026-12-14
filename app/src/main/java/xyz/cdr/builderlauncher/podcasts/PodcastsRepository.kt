package xyz.cdr.builderlauncher.podcasts

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.backup.PodcastBackup
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import xyz.cdr.builderlauncher.net.HttpClients
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

@Serializable
private data class PodcastStore(
    val shows: List<PodcastShow> = emptyList(),
    val episodes: List<PodcastEpisode> = emptyList(),
    val progress: List<EpisodeProgress> = emptyList(),
    val cacheBytes: Long = Podcasts.DEFAULT_CACHE_BYTES,
    val playbackSpeed: Float = Podcasts.DEFAULT_SPEED,
    val skipSilence: Boolean = Podcasts.DEFAULT_SKIP_SILENCE,
    val downloads: List<PodcastDownload> = emptyList(),
    val deletedShowAt: Map<String, Long> = emptyMap(),
)

@Serializable
private data class PodcastIndex(
    val shows: List<PodcastShow> = emptyList(),
    val progress: List<EpisodeProgress> = emptyList(),
    val cacheBytes: Long = Podcasts.DEFAULT_CACHE_BYTES,
    val playbackSpeed: Float = Podcasts.DEFAULT_SPEED,
    val skipSilence: Boolean = Podcasts.DEFAULT_SKIP_SILENCE,
    val downloads: List<PodcastDownload> = emptyList(),
    val deletedShowAt: Map<String, Long> = emptyMap(),
)

@Serializable
private data class ShowCatalog(
    val episodes: List<PodcastEpisode> = emptyList(),
)

@Serializable
data class PodcastDownload(
    val episodeId: String,
    val bytes: Long = 0L,
    val lastAccessAt: Long = 0L,
)

class PodcastsRepository internal constructor(
    private val file: File,
    private val cacheDir: File,
    private val http: OkHttpClient = OkHttpClient(),
) {
    constructor(
        context: Context,
        http: OkHttpClient = HttpClients.derived(connectSec = 15, readSec = 30),
    ) : this(
        File(context.applicationContext.filesDir, "podcasts.json"),
        File(context.applicationContext.filesDir, "podcasts"),
        http,
    )

    private val json = Json { ignoreUnknownKeys = true }
    private val catalogDir = File(file.parentFile ?: file, "podcast-catalogs")
    private val legacyEmbedded = AtomicBoolean(false)
    private val _shows = MutableStateFlow<List<PodcastShow>>(emptyList())
    val shows: StateFlow<List<PodcastShow>> = _shows.asStateFlow()
    private val _episodes = MutableStateFlow<List<PodcastEpisode>>(emptyList())
    val episodes: StateFlow<List<PodcastEpisode>> = _episodes.asStateFlow()
    private val _progress = MutableStateFlow<Map<String, EpisodeProgress>>(emptyMap())
    val progress: StateFlow<Map<String, EpisodeProgress>> = _progress.asStateFlow()
    private val _downloads = MutableStateFlow<Map<String, PodcastDownload>>(emptyMap())
    val downloads: StateFlow<Map<String, PodcastDownload>> = _downloads.asStateFlow()
    private val _downloadProgress = MutableStateFlow<Map<String, DownloadProgress>>(emptyMap())
    val downloadProgress: StateFlow<Map<String, DownloadProgress>> = _downloadProgress.asStateFlow()
    private val downloadMutex = Mutex()
    private val _cacheBytes = MutableStateFlow(Podcasts.DEFAULT_CACHE_BYTES)
    val cacheBytes: StateFlow<Long> = _cacheBytes.asStateFlow()
    private val _playbackSpeed = MutableStateFlow(Podcasts.DEFAULT_SPEED)
    val playbackSpeed: StateFlow<Float> = _playbackSpeed.asStateFlow()
    private val _skipSilence = MutableStateFlow(Podcasts.DEFAULT_SKIP_SILENCE)
    val skipSilence: StateFlow<Boolean> = _skipSilence.asStateFlow()
    private val _deletedShowAt = MutableStateFlow<Map<String, Long>>(emptyMap())
    val deletedShowAt: StateFlow<Map<String, Long>> = _deletedShowAt.asStateFlow()

    init {
        val stored = load()
        _shows.value = stored.shows
        _episodes.value = stored.episodes
        _progress.value = stored.progress.associateBy { it.episodeId }
        _downloads.value = stored.downloads.associateBy { it.episodeId }
        _cacheBytes.value = stored.cacheBytes.takeIf { it > 0L } ?: Podcasts.DEFAULT_CACHE_BYTES
        _playbackSpeed.value = Podcasts.snapSpeed(stored.playbackSpeed)
        _skipSilence.value = stored.skipSilence
        _deletedShowAt.value = stored.deletedShowAt
        cacheDir.mkdirs()
    }

    fun homeRows(): List<PodcastHomeRow> = Podcasts.homeRows(_shows.value, _episodes.value, _progress.value)

    fun exportBackup(): PodcastBackup =
        PodcastBackup(
            shows = _shows.value,
            episodes = _episodes.value,
            progress = _progress.value.values.toList(),
            cacheBytes = _cacheBytes.value,
            deletedShowAt = _deletedShowAt.value,
            playbackSpeed = _playbackSpeed.value,
            skipSilence = _skipSilence.value,
        )

    fun importBackup(backup: PodcastBackup) {
        snapshotLock.withLock {
            val feeds = backup.shows.map { it.feedUrl.lowercase() }.toSet()
            _shows.value = backup.shows
            _episodes.value = if (backup.episodes.isEmpty()) {
                _episodes.value.filter { it.showId.lowercase() in feeds }
            } else {
                backup.episodes
            }
            _progress.value = backup.progress.associateBy { it.episodeId }
            if (backup.cacheBytes > 0L) _cacheBytes.value = backup.cacheBytes
            _deletedShowAt.value = backup.deletedShowAt
            backup.playbackSpeed?.let { _playbackSpeed.value = Podcasts.snapSpeed(it) }
            backup.skipSilence?.let { _skipSilence.value = it }
        }
        persist(replaceCatalogs = true)
    }

    fun show(feedUrl: String): PodcastShow? =
        _shows.value.find { it.feedUrl.equals(feedUrl, ignoreCase = true) }

    fun episodesFor(feedUrl: String): List<PodcastEpisode> {
        val order = show(feedUrl)?.episodeOrder ?: EpisodeOrder.NEWEST
        return Podcasts.sortEpisodes(
            _episodes.value.filter { it.showId.equals(feedUrl, ignoreCase = true) },
            order,
        )
    }

    fun episode(id: String): PodcastEpisode? = _episodes.value.find { it.id == id }

    fun downloadedFile(episodeId: String): File? {
        val rec = _downloads.value[episodeId] ?: return null
        val f = File(cacheDir, Podcasts.cacheFileName(episodeId))
        return f.takeIf { it.exists() && it.length() > 0L }?.also {
            touchDownload(episodeId, rec.bytes)
        }
    }

    fun setCacheBytes(bytes: Long) {
        snapshotLock.withLock {
            _cacheBytes.value = bytes.coerceAtLeast(1L * 1024 * 1024)
        }
        persist()
        evict()
    }

    fun setPlaybackSpeed(speed: Float) {
        snapshotLock.withLock {
            _playbackSpeed.value = Podcasts.snapSpeed(speed)
        }
        persist()
    }

    fun setSkipSilence(on: Boolean) {
        snapshotLock.withLock {
            _skipSilence.value = on
        }
        persist()
    }

    fun setEpisodeOrder(feedUrl: String, order: EpisodeOrder) {
        snapshotLock.withLock {
            _shows.value = _shows.value.map {
                if (it.feedUrl.equals(feedUrl, ignoreCase = true)) it.copy(episodeOrder = order) else it
            }
        }
        persist()
    }

    suspend fun search(query: String): List<PodcastHit> = withContext(Dispatchers.IO) {
        val q = query.trim()
        if (q.isEmpty()) return@withContext emptyList()
        val url = PodcastSearch.HOST.toHttpUrl().newBuilder()
            .addQueryParameter("term", q)
            .addQueryParameter("media", "podcast")
            .addQueryParameter("entity", "podcast")
            .addQueryParameter("limit", "8")
            .build()
        runCatching {
            http.newCall(request(url.toString())).execute().use { resp ->
                if (!resp.isSuccessful) return@use emptyList()
                PodcastSearch.parse(resp.body?.string().orEmpty())
            }
        }.getOrDefault(emptyList())
    }

    suspend fun subscribe(feedUrl: String, title: String = "", author: String = "", artworkUrl: String = ""): PodcastShow? {
        val url = feedUrl.trim()
        if (!Podcasts.looksLikeFeedUrl(url)) return null
        val placeholder = snapshotLock.withLock {
            val existing = show(url)
            if (existing != null) return@withLock null to true
            if (_shows.value.size >= Podcasts.MAX_SHOWS) return@withLock null to false
            val created = PodcastShow(
                feedUrl = url,
                title = title.ifBlank { url },
                author = author,
                artworkUrl = artworkUrl,
                subscribedAt = System.currentTimeMillis(),
            )
            _shows.value = _shows.value + created
            _deletedShowAt.value = _deletedShowAt.value - url.lowercase()
            created to false
        }
        val (created, alreadySubscribed) = placeholder
        if (alreadySubscribed) {
            refreshShow(url)
            return show(url)
        }
        if (created == null) return null
        persist()
        refreshShow(url)
        return show(url) ?: created
    }

    fun unsubscribe(feedUrl: String, now: Long = System.currentTimeMillis()) {
        val next = snapshotLock.withLock {
            val removed = Podcasts.withoutShow(_shows.value, _episodes.value, _progress.value, feedUrl)
            _shows.value = removed.shows
            _episodes.value = removed.episodes
            _progress.value = removed.progress
            _deletedShowAt.value = _deletedShowAt.value + (feedUrl.lowercase() to now)
            _downloads.value = _downloads.value.filterKeys { it !in removed.removedIds }
            removed
        }
        if (next.removedIds.isNotEmpty()) {
            _downloadProgress.update { it - next.removedIds }
        }
        next.removedIds.forEach { id ->
            File(cacheDir, Podcasts.cacheFileName(id)).delete()
            File(cacheDir, Podcasts.cacheFileName(id) + ".part").delete()
        }
        persist(dropFeed = feedUrl)
    }

    suspend fun importHits(hits: List<PodcastHit>): Int {
        val toAdd = snapshotLock.withLock {
            val existing = _shows.value.mapTo(HashSet(_shows.value.size)) { it.feedUrl.lowercase() }
            val remaining = (Podcasts.MAX_SHOWS - _shows.value.size).coerceAtLeast(0)
            if (remaining == 0) return@withLock emptyList()
            val now = System.currentTimeMillis()
            val added = ArrayList<PodcastShow>()
            val deletedNext = _deletedShowAt.value.toMutableMap()
            for (hit in hits) {
                if (added.size >= remaining) break
                val url = hit.feedUrl.trim()
                if (!Podcasts.looksLikeFeedUrl(url)) continue
                val key = url.lowercase()
                if (!existing.add(key)) continue
                added += PodcastShow(
                    feedUrl = url,
                    title = hit.title.ifBlank { url },
                    author = hit.author,
                    artworkUrl = hit.artworkUrl,
                    subscribedAt = now,
                )
                deletedNext.remove(key)
            }
            if (added.isNotEmpty()) {
                _shows.value = _shows.value + added
                _deletedShowAt.value = deletedNext
            }
            added
        }
        if (toAdd.isEmpty()) return 0
        persist()
        val semaphore = Semaphore(6)
        coroutineScope {
            toAdd.map { show ->
                async {
                    semaphore.withPermit { refreshShow(show.feedUrl) }
                }
            }.awaitAll()
        }
        return toAdd.size
    }

    suspend fun refreshAll() {
        val urls = _shows.value.map { it.feedUrl }
        if (urls.isEmpty()) return
        val semaphore = Semaphore(6)
        coroutineScope {
            urls.map { url ->
                async {
                    semaphore.withPermit { refreshShow(url) }
                }
            }.awaitAll()
        }
    }

    suspend fun refreshShow(feedUrl: String) = withContext(Dispatchers.IO) {
        val xml = fetchText(feedUrl) ?: return@withContext
        val feed = PodcastRss.parse(xml, feedUrl) ?: return@withContext
        val updated = snapshotLock.withLock {
            val existing = _shows.value.find { it.feedUrl.equals(feedUrl, ignoreCase = true) }
                ?: return@withLock false
            val mergedShow = Podcasts.mergeShow(existing, feed.show)
            _shows.value = _shows.value.map {
                if (it.feedUrl.equals(feedUrl, ignoreCase = true)) mergedShow else it
            }
            val keepOther = _episodes.value.filterNot { it.showId.equals(feedUrl, ignoreCase = true) }
            val byId = _episodes.value.associateBy { it.id }
            val incoming = feed.episodes.map { ep ->
                val old = byId[ep.id]
                if (old == null) ep
                else ep.copy(
                    durationMs = if (ep.durationMs > 0) ep.durationMs else old.durationMs,
                    description = ep.description.ifBlank { old.description },
                )
            }
            _episodes.value = keepOther + incoming
            true
        }
        if (updated) persist(feedUrl = feedUrl)
    }

    fun saveProgress(episodeId: String, positionMs: Long, durationMs: Long, finished: Boolean = false) {
        val now = System.currentTimeMillis()
        val done = snapshotLock.withLock {
            val prev = _progress.value[episodeId]
            val dur = durationMs.takeIf { it > 0L } ?: prev?.durationMs ?: 0L
            val pos = positionMs.coerceAtLeast(0L)
            val isDone = finished || Podcasts.finished(
                EpisodeProgress(episodeId, pos, dur, now, finished),
            )
            _progress.value = _progress.value + (episodeId to EpisodeProgress(
                episodeId = episodeId,
                positionMs = if (isDone) dur else pos,
                durationMs = dur,
                lastPlayedAt = now,
                finished = isDone,
                skipped = if (isDone) false else (prev?.skipped == true),
                savedAt = prev?.savedAt ?: 0L,
            ))
            isDone
        }
        persist()
        if (done) {
            Podcasts.playedDownloadsToDelete(_downloads.value.keys, _progress.value)
                .forEach { deleteDownload(it) }
        }
    }

    fun checkpoint(episodeId: String, positionMs: Long, durationMs: Long) {
        val changed = snapshotLock.withLock {
            val prev = _progress.value[episodeId]
            val next = Podcasts.checkpointProgress(
                previous = prev,
                episodeId = episodeId,
                positionMs = positionMs,
                durationMs = durationMs,
                now = System.currentTimeMillis(),
            )
            if (prev != null &&
                prev.positionMs == next.positionMs &&
                prev.durationMs == next.durationMs &&
                !prev.finished &&
                !prev.skipped
            ) {
                return@withLock false
            }
            _progress.value = _progress.value + (episodeId to next)
            true
        }
        if (changed) persist()
    }

    fun setSkipped(episodeId: String, skipped: Boolean, durationMs: Long = 0L) {
        snapshotLock.withLock {
            val prev = _progress.value[episodeId]
            val dur = durationMs.takeIf { it > 0L } ?: prev?.durationMs ?: 0L
            _progress.value = _progress.value + (episodeId to Podcasts.progressAfterSkip(
                previous = prev,
                episodeId = episodeId,
                durationMs = dur,
                now = System.currentTimeMillis(),
                skipped = skipped,
            ))
        }
        persist()
        if (skipped) {
            deleteDownload(episodeId)
            File(cacheDir, Podcasts.cacheFileName(episodeId) + ".part").delete()
            _downloadProgress.update { it - episodeId }
        }
    }

    fun saveToRecent(episodeId: String, durationMs: Long = 0L) {
        if (episodeId.isBlank()) return
        snapshotLock.withLock {
            val prev = _progress.value[episodeId]
            _progress.value = _progress.value + (episodeId to Podcasts.savedProgress(
                previous = prev,
                episodeId = episodeId,
                durationMs = durationMs,
                now = System.currentTimeMillis(),
            ))
        }
        persist()
    }

    fun markDownloadQueued(episodeId: String) {
        if (episodeId.isBlank()) return
        _downloadProgress.update { current ->
            if (current.containsKey(episodeId)) current
            else current + (episodeId to DownloadProgress(episodeId, 0L, 0L))
        }
    }

    suspend fun download(episode: PodcastEpisode): File? {
        markDownloadQueued(episode.id)
        return try {
            withContext(NonCancellable) {
                downloadMutex.withLock { downloadOne(episode) }
            }
        } finally {
            _downloadProgress.update { it - episode.id }
        }
    }

    private suspend fun downloadOne(episode: PodcastEpisode): File? = withContext(Dispatchers.IO) {
        val url = episode.enclosureUrl
        if (url.isBlank()) return@withContext null
        if (abandonDownload(episode.id)) {
            File(cacheDir, Podcasts.cacheFileName(episode.id)).delete()
            File(cacheDir, Podcasts.cacheFileName(episode.id) + ".part").delete()
            return@withContext null
        }
        cacheDir.mkdirs()
        val dest = File(cacheDir, Podcasts.cacheFileName(episode.id))
        if (dest.exists() && dest.length() > 0L) {
            touchDownload(episode.id, dest.length())
            return@withContext dest
        }
        val tmp = File(cacheDir, dest.name + ".part")
        setTransfer(episode.id, 0L, 0L)
        val ok = runCatching {
            http.newCall(request(url)).execute().use { resp ->
                if (!resp.isSuccessful) return@use false
                val body = resp.body ?: return@use false
                val total = body.contentLength()
                tmp.outputStream().use { out ->
                    body.byteStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        var received = 0L
                        var lastEpisodesRef = _episodes.value
                        var lastPct = -1
                        var lastEmitNs = 0L
                        var lastEmittedBytes = -1L
                        val minIntervalNs = 150_000_000L
                        while (true) {
                            if (Podcasts.skipped(_progress.value[episode.id])) return@use false
                            val currentEpisodes = _episodes.value
                            if (currentEpisodes !== lastEpisodesRef) {
                                lastEpisodesRef = currentEpisodes
                                if (currentEpisodes.none { it.id == episode.id }) return@use false
                            }
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            received += n
                            val pct = if (total > 0L) Podcasts.downloadPercent(received, total) else -1
                            val nowNs = System.nanoTime()
                            val pctChanged = pct >= 0 && pct != lastPct
                            if (pctChanged || nowNs - lastEmitNs >= minIntervalNs) {
                                setTransfer(episode.id, received, total)
                                lastPct = pct
                                lastEmitNs = nowNs
                                lastEmittedBytes = received
                            }
                        }
                        if (received != lastEmittedBytes) {
                            setTransfer(episode.id, received, total)
                        }
                    }
                }
                true
            }
        }.getOrDefault(false)
        if (!ok) {
            tmp.delete()
            return@withContext null
        }
        if (dest.exists()) dest.delete()
        if (!tmp.renameTo(dest)) {
            tmp.copyTo(dest, overwrite = true)
            tmp.delete()
        }
        if (abandonDownload(episode.id)) {
            dest.delete()
            tmp.delete()
            return@withContext null
        }
        touchDownload(episode.id, dest.length())
        evict(keepIds = _downloadProgress.value.keys)
        dest.takeIf { it.exists() }
    }

    private fun setTransfer(episodeId: String, received: Long, total: Long) {
        _downloadProgress.update { it + (episodeId to DownloadProgress(episodeId, received, total)) }
    }

    fun deleteDownload(episodeId: String) {
        File(cacheDir, Podcasts.cacheFileName(episodeId)).delete()
        snapshotLock.withLock {
            _downloads.value = _downloads.value - episodeId
        }
        persist()
    }

    fun cacheUsedBytes(): Long = _downloads.value.values.sumOf { it.bytes }

    private fun touchDownload(episodeId: String, bytes: Long) {
        val kept = snapshotLock.withLock {
            if (abandonDownload(episodeId)) return@withLock false
            _downloads.value = _downloads.value + (episodeId to PodcastDownload(
                episodeId = episodeId,
                bytes = bytes,
                lastAccessAt = System.currentTimeMillis(),
            ))
            true
        }
        if (!kept) {
            File(cacheDir, Podcasts.cacheFileName(episodeId)).delete()
            File(cacheDir, Podcasts.cacheFileName(episodeId) + ".part").delete()
            return
        }
        persist()
    }

    private fun evict(keepIds: Set<String> = emptySet()) {
        val files = _downloads.value.values.map { rec ->
            val onDisk = File(cacheDir, Podcasts.cacheFileName(rec.episodeId))
            val bytes = if (onDisk.exists()) onDisk.length() else rec.bytes
            PodcastCacheFile(rec.episodeId, bytes, rec.lastAccessAt)
        }
        val drop = Podcasts.filesToDelete(files, _cacheBytes.value, keepIds)
        drop.forEach { deleteDownload(it) }
        val activeParts = _downloadProgress.value.keys.map { Podcasts.cacheFileName(it) + ".part" }.toSet()
        cacheDir.listFiles()?.forEach { f ->
            if (f.name.endsWith(".part") && f.name !in activeParts) f.delete()
        }
    }

    private fun fetchText(url: String): String? = runCatching {
        http.newCall(request(url)).execute().use { resp ->
            if (!resp.isSuccessful) return@use null
            resp.body?.string()
        }
    }.getOrNull()

    private fun request(url: String): Request =
        Request.Builder()
            .url(url)
            .header("User-Agent", "BuilderLauncher/1.0")
            .header("Accept", "*/*")
            .get()
            .build()

    private val snapshotLock = ReentrantLock()
    private val writeLock = ReentrantLock()
    private val writer = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "podcast-store").apply { isDaemon = true }
    }

    /** Writes observed by tests. A click must not pay one of these per episode. */
    internal var persistWrites: Int = 0
        private set

    internal fun catalogFile(feedUrl: String): File = File(catalogDir, Podcasts.catalogName(feedUrl))

    private fun abandonDownload(episodeId: String): Boolean =
        Podcasts.skipped(_progress.value[episodeId]) || _episodes.value.none { it.id == episodeId }

    private fun onMainThread(): Boolean = try {
        android.os.Looper.getMainLooper()?.thread == Thread.currentThread()
    } catch (_: Throwable) {
        false
    }

    private data class DiskJob(
        val index: PodcastStore,
        val catalogs: Map<String, List<PodcastEpisode>>? = null,
        val replaceCatalogs: Boolean = false,
        val dropFeed: String? = null,
    )

    private fun episodesOf(feedUrl: String): List<PodcastEpisode> =
        _episodes.value.filter { it.showId.equals(feedUrl, ignoreCase = true) }

    private fun catalogSnapshot(): Map<String, List<PodcastEpisode>> =
        _shows.value.associate { show -> show.feedUrl to episodesOf(show.feedUrl) }

    private fun snapshotIndex(): PodcastStore = PodcastStore(
        shows = _shows.value,
        episodes = emptyList(),
        progress = _progress.value.values.toList(),
        cacheBytes = _cacheBytes.value,
        playbackSpeed = _playbackSpeed.value,
        skipSilence = _skipSilence.value,
        downloads = _downloads.value.values.toList(),
        deletedShowAt = _deletedShowAt.value,
    )

    /**
     * Episode notes are one file per show. The index is shows, progress, and
     * downloads only, so a click does not allocate a string of every other show.
     */
    private fun persist(
        dropFeed: String? = null,
        feedUrl: String? = null,
        replaceCatalogs: Boolean = false,
    ) {
        val job = snapshotLock.withLock {
            val flushAll = legacyEmbedded.get() || replaceCatalogs
            val catalogs = when {
                flushAll -> catalogSnapshot()
                feedUrl != null -> mapOf(feedUrl to episodesOf(feedUrl))
                else -> null
            }
            DiskJob(snapshotIndex(), catalogs, replaceCatalogs, dropFeed)
        }
        val write = { runJob(job) }
        if (onMainThread()) writer.execute(write) else writer.submit(write).get()
    }

    private fun runJob(job: DiskJob) {
        writeLock.lock()
        try {
            persistWrites++
            val wrote = runCatching {
                job.catalogs?.forEach { (feed, episodes) -> writeCatalog(feed, episodes) }
                if (job.replaceCatalogs) deleteUnknownCatalogs(job.catalogs.orEmpty().keys)
                writeIndex(job.index)
                job.dropFeed?.let { deleteCatalog(it) }
            }
            if (wrote.isSuccess && job.catalogs != null) legacyEmbedded.set(false)
        } finally {
            writeLock.unlock()
        }
    }

    private fun writeIndex(stored: PodcastStore) {
        val index = PodcastIndex(
            shows = stored.shows,
            progress = stored.progress,
            cacheBytes = stored.cacheBytes,
            playbackSpeed = stored.playbackSpeed,
            skipSilence = stored.skipSilence,
            downloads = stored.downloads,
            deletedShowAt = stored.deletedShowAt,
        )
        writeAtomic(file, json.encodeToString(index))
    }

    private fun writeCatalog(feedUrl: String, episodes: List<PodcastEpisode>) {
        writeAtomic(catalogFile(feedUrl), json.encodeToString(ShowCatalog(episodes)))
    }

    private fun deleteCatalog(feedUrl: String) {
        catalogFile(feedUrl).delete()
    }

    private fun deleteUnknownCatalogs(feeds: Set<String>) {
        val keep = feeds.map { Podcasts.catalogName(it) }.toSet()
        catalogDir.listFiles()?.forEach { child ->
            if (child.isFile && child.name !in keep) child.delete()
        }
    }

    private fun writeAtomic(dest: File, text: String) {
        AtomicFileWrite.writeText(dest, text)
    }

    private fun load(): PodcastStore {
        if (!file.exists()) return PodcastStore()
        val stored = runCatching {
            json.decodeFromString<PodcastStore>(file.readText())
        }.getOrDefault(PodcastStore())
        if (stored.episodes.isNotEmpty()) legacyEmbedded.set(true)
        val showFeeds = stored.shows.mapTo(HashSet(stored.shows.size)) { it.feedUrl.lowercase() }
        val fromFiles = readCatalogs().filter { episode ->
            episode.showId.lowercase() in showFeeds
        }
        val covered = fromFiles.map { it.showId.lowercase() }.toSet()
        val episodes = if (fromFiles.isEmpty()) {
            stored.episodes
        } else {
            fromFiles + stored.episodes.filter { it.showId.lowercase() !in covered }
        }
        val keepNames = stored.shows.map { Podcasts.catalogName(it.feedUrl) }.toSet()
        catalogDir.listFiles()?.forEach { child ->
            if (child.isFile && child.name.endsWith(".json") && child.name !in keepNames) child.delete()
        }
        return stored.copy(episodes = episodes)
    }

    private fun readCatalogs(): List<PodcastEpisode> {
        if (!catalogDir.isDirectory) return emptyList()
        return catalogDir.listFiles().orEmpty()
            .filter { it.isFile && it.name.endsWith(".json") }
            .flatMap { child ->
                runCatching { json.decodeFromString<ShowCatalog>(child.readText()).episodes }
                    .getOrDefault(emptyList())
            }
    }
}
