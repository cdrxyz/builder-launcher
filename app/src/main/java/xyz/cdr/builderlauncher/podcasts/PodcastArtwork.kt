package xyz.cdr.builderlauncher.podcasts

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.net.HttpClients
import java.io.ByteArrayOutputStream

object PodcastArtwork {
    private const val TARGET_PX = 256
    private const val MAX_BYTES = 8 * 1024 * 1024
    private val cache = LinkedHashMap<String, Bitmap>(16, 0.75f, true)
    private val http: OkHttpClient by lazy {
        HttpClients.derived(connectSec = 8, readSec = 8)
    }

    internal fun allowedUrl(url: String): String? {
        val parsed = url.trim().toHttpUrlOrNull() ?: return null
        return if (parsed.scheme == "http" || parsed.scheme == "https") parsed.toString() else null
    }

    fun get(url: String): Bitmap? {
        val key = allowedUrl(url) ?: return null
        synchronized(cache) {
            cache[key]?.let { return it }
        }
        val bmp = runCatching {
            val req = Request.Builder().url(key).get().build()
            val bytes = http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching null
                val body = resp.body ?: return@runCatching null
                body.byteStream().use { input ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(16 * 1024)
                    var remaining = MAX_BYTES
                    while (remaining > 0) {
                        val n = input.read(buf, 0, minOf(buf.size, remaining))
                        if (n < 0) break
                        out.write(buf, 0, n)
                        remaining -= n
                    }
                    out.toByteArray()
                }
            }
            if (bytes.isEmpty()) return@runCatching null
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            val sample = computeSampleSize(bounds.outWidth, bounds.outHeight, TARGET_PX)
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
        }.getOrNull() ?: return null
        synchronized(cache) {
            if (cache.size >= 24) {
                val oldest = cache.keys.firstOrNull()
                if (oldest != null) cache.remove(oldest)
            }
            cache[key] = bmp
        }
        return bmp
    }

    internal fun computeSampleSize(width: Int, height: Int, targetPx: Int = TARGET_PX): Int {
        if (width <= 0 || height <= 0 || targetPx <= 0) return 1
        var sample = 1
        val maxDim = maxOf(width, height)
        while (maxDim / (sample * 2) >= targetPx) {
            sample *= 2
        }
        return sample
    }
}
