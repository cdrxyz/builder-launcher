package xyz.cdr.builderlauncher.videos

import android.content.Context
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.net.HttpClients
import java.io.File
import java.io.FileOutputStream

class VideoDownloads(
    context: Context,
    private val http: OkHttpClient = HttpClients.derived(connectSec = 15, readSec = 60),
) {
    private val dir = File(context.applicationContext.filesDir, "videos")
    private val _downloadedIds = MutableStateFlow<Set<String>>(emptySet())
    val downloadedIds: StateFlow<Set<String>> = _downloadedIds.asStateFlow()
    private val _progress = MutableStateFlow<Map<String, Float>>(emptyMap())
    val progress: StateFlow<Map<String, Float>> = _progress.asStateFlow()

    init {
        refreshIndex()
    }

    fun localFile(id: String): File? {
        val key = storageKey(id)
        if (key.isEmpty()) return null
        val file = File(dir, "$key.mp4")
        return if (file.exists() && file.length() > 0L) file else null
    }

    fun isDownloaded(id: String): Boolean = localFile(id) != null

    suspend fun download(id: String, streamUrl: String): File? = withContext(Dispatchers.IO) {
        val key = storageKey(id)
        val url = streamUrl.trim()
        if (key.isEmpty() || url.isEmpty()) return@withContext null
        localFile(key)?.let { return@withContext it }
        if (_progress.value.containsKey(key)) return@withContext null

        dir.mkdirs()
        val part = File(dir, "$key.mp4.part")
        val target = File(dir, "$key.mp4")
        _progress.update { it + (key to 0f) }
        try {
            val request = Request.Builder()
                .url(url)
                .header("User-Agent", Videos.PLAYER_UA)
                .get()
                .build()
            val ok = http.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) return@use false
                val body = resp.body ?: return@use false
                val total = body.contentLength()
                var written = 0L
                val buf = ByteArray(16 * 1024)
                body.byteStream().use { input ->
                    FileOutputStream(part).use { out ->
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            out.write(buf, 0, read)
                            written += read
                            if (total > 0L) {
                                val frac = (written.toFloat() / total.toFloat()).coerceIn(0f, 1f)
                                _progress.update { map -> map + (key to frac) }
                            }
                        }
                        out.fd.sync()
                    }
                }
                written > 0L
            }
            if (!ok) {
                part.delete()
                return@withContext null
            }
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) {
                part.copyTo(target, overwrite = true)
                part.delete()
            }
            refreshIndex()
            target.takeIf { it.exists() && it.length() > 0L }
        } catch (e: CancellationException) {
            part.delete()
            throw e
        } catch (_: Throwable) {
            part.delete()
            null
        } finally {
            _progress.update { it - key }
        }
    }

    fun deleteDownload(id: String): Boolean {
        val key = storageKey(id)
        if (key.isEmpty()) return false
        val target = File(dir, "$key.mp4")
        val part = File(dir, "$key.mp4.part")
        part.delete()
        val deleted = target.delete()
        refreshIndex()
        return deleted
    }

    private fun refreshIndex() {
        val ids = dir.listFiles()
            ?.asSequence()
            ?.filter { it.isFile && it.name.endsWith(".mp4") && it.length() > 0L }
            ?.map { it.name.removeSuffix(".mp4") }
            ?.toSet()
            .orEmpty()
        _downloadedIds.value = ids
    }

    companion object {
        private val safeKeyPattern = Regex("[^A-Za-z0-9_-]")

        fun storageKey(idOrUrl: String): String {
            val trimmed = idOrUrl.trim()
            if (trimmed.isEmpty()) return ""
            val direct = Videos.youtubeId(trimmed)
            if (direct.isNotEmpty()) return direct
            if (trimmed.startsWith("v") && trimmed.length == 12) {
                val stripped = Videos.youtubeId(trimmed.substring(1))
                if (stripped.isNotEmpty()) return stripped
            }
            return trimmed.replace(safeKeyPattern, "").take(64)
        }

        fun bestDownloadUrl(picked: PickedVideo): String {
            if (picked.isLive) return ""
            val muxedMp4 = picked.qualities
                .filter {
                    it.muxed &&
                        it.videoUrl.isNotBlank() &&
                        !Videos.isManifestUrl(it.videoUrl) &&
                        it.videoType.equals("video/mp4", ignoreCase = true)
                }
                .maxByOrNull { it.height }
            if (muxedMp4 != null) return muxedMp4.videoUrl
            val anyMuxed = picked.qualities
                .filter { it.muxed && it.videoUrl.isNotBlank() && !Videos.isManifestUrl(it.videoUrl) }
                .maxByOrNull { it.height }
            if (anyMuxed != null) return anyMuxed.videoUrl
            if (picked.muxed && picked.videoUrl.isNotBlank() && !Videos.isManifestUrl(picked.videoUrl)) {
                return picked.videoUrl
            }
            val fallback = picked.videoUrl.ifBlank { picked.audioUrl }
            return if (Videos.isManifestUrl(fallback)) "" else fallback
        }
    }
}
