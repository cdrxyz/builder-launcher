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

class VideosRepository(
    context: Context,
    private val http: OkHttpClient = HttpClients.derived(connectSec = 15, readSec = 20),
) {
    private val appContext = context.applicationContext
    private val file = File(context.applicationContext.filesDir, "videos.json")
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val _videos = MutableStateFlow<List<SavedVideo>>(emptyList())
    val videos: StateFlow<List<SavedVideo>> = _videos.asStateFlow()
    private val _progress = MutableStateFlow<Map<String, VideoProgress>>(emptyMap())
    val progress: StateFlow<Map<String, VideoProgress>> = _progress.asStateFlow()
    private var deletedIds: List<String> = emptyList()
    private var deletedAt: Map<String, Long> = emptyMap()

    init {
        val stored = load()
        _videos.value = Videos.sorted(stored.videos)
        _progress.value = stored.progress.associateBy { it.videoId }
        deletedIds = stored.deletedIds
        deletedAt = stored.deletedAt
    }

    fun exportBackup(): VideoBackup = VideoBackup(
        videos = _videos.value,
        progress = _progress.value.values.toList(),
        deletedIds = deletedIds,
        deletedAt = deletedAt,
    )

    fun importBackup(backup: VideoBackup) {
        _videos.value = Videos.sorted(backup.videos)
        _progress.value = backup.progress.associateBy { it.videoId }
        deletedIds = backup.deletedIds
        deletedAt = backup.deletedAt
        persist()
    }

    fun remember(video: SavedVideo, now: Long = System.currentTimeMillis()) {
        val (next, dropped) = Videos.addWithDropped(_videos.value, video, now)
        _videos.value = next
        if (dropped.isNotEmpty()) {
            _progress.update { map -> map.filterKeys { it !in dropped.toSet() } }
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

    suspend fun resolve(raw: String): PickedVideo? = withContext(Dispatchers.IO) {
        val id = Videos.youtubeId(raw)
        if (id.isBlank()) return@withContext null
        val proof = runCatching { VideoProofWeb.mint(appContext, id, http) }.getOrNull()
        if (proof != null) {
            val proved = post(Videos.playerUrl(), VideoProofs.WEB_UA, VideoProofs.webPlayerBody(id, proof))
            if (proved != null) return@withContext VideoProofs.apply(proved, proof.streamingPot)
        }
        for ((ua, body) in Videos.playerAttempts(id)) {
            post(Videos.playerUrl(), ua, body)?.let { return@withContext it }
        }
        return@withContext null
    }

    private fun post(url: String, ua: String, body: String): PickedVideo? {
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", ua)
            .post(body.toRequestBody("application/json".toMediaType()))
            .build()
        val text = runCatching {
            http.newCall(request).execute().use { if (it.isSuccessful) it.body?.string() else null }
        }.getOrNull() ?: return null
        return Videos.pick(text)
    }

    private fun load(): VideoBackup {
        if (!file.exists()) return VideoBackup()
        return runCatching { json.decodeFromString<VideoBackup>(file.readText()) }.getOrDefault(VideoBackup())
    }

    private fun persist() {
        AtomicFileWrite.writeText(file, json.encodeToString(exportBackup()))
    }
}
