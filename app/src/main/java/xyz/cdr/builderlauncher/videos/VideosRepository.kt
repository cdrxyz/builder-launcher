package xyz.cdr.builderlauncher.videos

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import xyz.cdr.builderlauncher.net.HttpClients
import java.io.File
import java.net.URLEncoder
import java.util.concurrent.Executors

class VideosRepository(
    context: Context,
    private val http: OkHttpClient = HttpClients.derived(connectSec = 15, readSec = 20),
) {
    private val appContext = context.applicationContext
    private val file = File(context.applicationContext.filesDir, "videos.json")
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val writer = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "videos-store").apply { isDaemon = true }
    }
    private val _videos = MutableStateFlow<List<SavedVideo>>(emptyList())
    val videos: StateFlow<List<SavedVideo>> = _videos.asStateFlow()
    private val _progress = MutableStateFlow<Map<String, VideoProgress>>(emptyMap())
    val progress: StateFlow<Map<String, VideoProgress>> = _progress.asStateFlow()
    private val _channels = MutableStateFlow<List<SavedChannel>>(emptyList())
    val channels: StateFlow<List<SavedChannel>> = _channels.asStateFlow()
    private var deletedIds: List<String> = emptyList()
    private var deletedAt: Map<String, Long> = emptyMap()
    private var deletedChannelIds: List<String> = emptyList()
    private var deletedChannelsAt: Map<String, Long> = emptyMap()

    init {
        val stored = load()
        _videos.value = Videos.sorted(stored.videos)
        _progress.value = stored.progress.associateBy { it.videoId }
        _channels.value = Videos.sortedChannels(stored.channels)
        deletedIds = stored.deletedIds
        deletedAt = stored.deletedAt
        deletedChannelIds = stored.deletedChannelIds.distinct().sorted()
        deletedChannelsAt = stored.deletedChannelsAt
    }

    fun exportBackup(): VideoBackup = VideoBackup(
        videos = _videos.value,
        progress = _progress.value.values.toList(),
        deletedIds = deletedIds,
        deletedAt = deletedAt,
        channels = _channels.value,
        deletedChannelIds = deletedChannelIds,
        deletedChannelsAt = deletedChannelsAt,
    )

    fun importBackup(backup: VideoBackup) {
        _videos.value = Videos.sorted(backup.videos)
        _progress.value = backup.progress.associateBy { it.videoId }
        _channels.value = Videos.sortedChannels(backup.channels)
        deletedIds = backup.deletedIds
        deletedAt = backup.deletedAt
        deletedChannelIds = backup.deletedChannelIds.distinct().sorted()
        deletedChannelsAt = backup.deletedChannelsAt
        persist()
    }

    fun remember(video: SavedVideo, now: Long = System.currentTimeMillis()) {
        val (next, dropped) = Videos.addWithDropped(_videos.value, video, now)
        _videos.value = next
        if (dropped.isNotEmpty()) {
            val droppedSet = dropped.toHashSet()
            _progress.update { map -> map.filterKeys { it !in droppedSet } }
        }
        deletedIds = Videos.deletedIdsAfterAdd(deletedIds, video.id, dropped)
        deletedAt = Videos.deletedAtAfterAdd(deletedAt, video.id, dropped, now)
        persist()
    }

    fun remove(id: String, now: Long = System.currentTimeMillis()) {
        _videos.value = _videos.value.filterNot { it.id == id }
        _progress.update { it - id }
        deletedIds = (deletedIds + id).distinct()
        deletedAt = deletedAt + (id to now)
        persist()
    }

    fun subscribeChannel(channel: SavedChannel, now: Long = System.currentTimeMillis()) {
        val id = channel.channelId.trim()
        if (id.isEmpty()) return
        _channels.value = Videos.upsertChannel(_channels.value, channel, now)
        deletedChannelIds = Videos.deletedChannelIdsAfterAdd(deletedChannelIds, id)
        deletedChannelsAt = Videos.deletedChannelsAtAfterAdd(deletedChannelsAt, id)
        persist()
    }

    fun unsubscribeChannel(channelId: String, now: Long = System.currentTimeMillis()) {
        val id = channelId.trim()
        if (id.isEmpty()) return
        _channels.value = Videos.sortedChannels(_channels.value.filterNot { it.channelId.trim() == id })
        deletedChannelIds = (deletedChannelIds + id).distinct().sorted()
        deletedChannelsAt = deletedChannelsAt + (id to now)
        persist()
    }

    fun saveProgress(
        videoId: String,
        positionMs: Long,
        durationMs: Long = 0L,
        now: Long = System.currentTimeMillis(),
    ) {
        if (videoId.isBlank()) return
        _progress.update { current ->
            val prev = current[videoId]
            val dur = if (durationMs > 0L) durationMs else prev?.durationMs ?: 0L
            current + (
                videoId to VideoProgress(
                    videoId = videoId,
                    positionMs = positionMs.coerceAtLeast(0L),
                    durationMs = dur.coerceAtLeast(0L),
                    lastPlayedAt = now,
                )
            )
        }
        persist()
    }

    suspend fun resolve(raw: String, resolverUrl: String = ""): PickedVideo? = withContext(Dispatchers.IO) {
        val id = Videos.youtubeId(raw)
        if (id.isBlank()) return@withContext null
        val proof = runCatching { VideoProofWeb.mint(appContext, id, http) }.getOrNull()
        if (proof != null) {
            val proved = postPlayer(Videos.playerUrl(), VideoProofs.WEB_UA, VideoProofs.webPlayerBody(id, proof))
            if (proved != null) return@withContext VideoProofs.apply(proved, proof.streamingPot)
        }
        for ((ua, body) in Videos.playerAttempts(id)) {
            val candidate = postPlayer(Videos.playerUrl(), ua, body) ?: continue
            val probeUrl = candidate.videoUrl.ifBlank { candidate.audioUrl }
            if (probeUrl.isBlank() || probeStreamPlayable(probeUrl, candidate.userAgent.ifBlank { ua })) {
                return@withContext candidate
            }
        }
        val base = VideoSearch.safeResolverBase(resolverUrl)
        if (base.isNotEmpty()) {
            val encoded = URLEncoder.encode(id, Charsets.UTF_8.name())
            val body = getJson("$base/streams/$encoded")
            if (body != null) {
                VideoSearch.parsePipedStreams(id, body)?.let { return@withContext it }
            }
        }
        return@withContext null
    }

    suspend fun search(query: String, resolverUrl: String = ""): List<VideoSearchHit> = withContext(Dispatchers.IO) {
        val q = query.trim().take(120)
        if (q.isEmpty()) return@withContext emptyList()
        val base = VideoSearch.safeResolverBase(resolverUrl)
        val innerBody = postJson(VideoSearch.searchUrl(), VideoProofs.WEB_UA, VideoSearch.searchBody(q))
        if (innerBody != null) {
            val hits = VideoSearch.parseSearchResults(innerBody)
            if (hits.isNotEmpty() || base.isEmpty()) return@withContext hits
        }
        if (base.isNotEmpty()) {
            val encoded = URLEncoder.encode(q, Charsets.UTF_8.name())
            val pipedBody = getJson("$base/search?q=$encoded&filter=videos")
            if (pipedBody != null) {
                return@withContext VideoSearch.parsePipedSearch(pipedBody)
            }
        }
        return@withContext emptyList()
    }

    private fun postPlayer(url: String, ua: String, body: String): PickedVideo? {
        val text = postJson(url, ua, body) ?: return null
        return Videos.pick(text, ua)
    }

    private fun probeStreamPlayable(url: String, ua: String): Boolean {
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", ua.ifBlank { Videos.PLAYER_UA })
            .header("Range", "bytes=0-0")
            .get()
            .build()
        return runCatching {
            http.newCall(request).execute().use { it.code != 403 && it.code != 410 }
        }.getOrDefault(true)
    }

    private fun postJson(url: String, ua: String, body: String): String? {
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", ua)
            .post(body.toRequestBody("application/json".toMediaType()))
            .build()
        return runCatching {
            http.newCall(request).execute().use { if (it.isSuccessful) it.body?.string() else null }
        }.getOrNull()
    }

    private fun getJson(url: String): String? {
        val request = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .get()
            .build()
        return runCatching {
            http.newCall(request).execute().use { if (it.isSuccessful) it.body?.string() else null }
        }.getOrNull()
    }

    private fun load(): VideoBackup {
        if (!file.exists()) return VideoBackup()
        return runCatching { json.decodeFromString<VideoBackup>(file.readText()) }.getOrDefault(VideoBackup())
    }

    private fun persist() {
        val snapshot = exportBackup()
        val task = {
            runCatching { AtomicFileWrite.writeText(file, json.encodeToString(snapshot)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }
}
