package xyz.cdr.builderlauncher.videos

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.net.HttpClients
import java.net.URLEncoder
import kotlin.math.roundToLong

data class SkipSegment(
    val startMs: Long,
    val endMs: Long,
    val category: String,
)

object SponsorBlock {
    const val API_BASE = "https://sponsor.ajay.app/api/skipSegments"
    private const val CATEGORIES_QUERY =
        "%5B%22sponsor%22%2C%22selfpromo%22%2C%22interaction%22%2C%22intro%22%2C%22outro%22%5D"
    private const val END_MARGIN_MS = 250L
    private val json = Json { ignoreUnknownKeys = true }
    private val defaultHttp: OkHttpClient by lazy {
        HttpClients.derived(connectSec = 4, readSec = 4)
    }

    fun segmentsUrl(youtubeId: String): String {
        val id = Videos.youtubeId(youtubeId)
        if (id.isEmpty()) return ""
        return "$API_BASE?videoID=${URLEncoder.encode(id, Charsets.UTF_8.name())}&categories=$CATEGORIES_QUERY"
    }

    fun parseSegments(raw: String): List<SkipSegment> {
        if (raw.isBlank()) return emptyList()
        val array = runCatching { json.parseToJsonElement(raw) as? JsonArray }.getOrNull()
            ?: return emptyList()
        val out = ArrayList<SkipSegment>(array.size)
        for (elem in array) {
            val obj = elem as? JsonObject ?: continue
            val seg = obj["segment"] as? JsonArray ?: continue
            if (seg.size < 2) continue
            val startSec = numberOf(seg[0]) ?: continue
            val endSec = numberOf(seg[1]) ?: continue
            if (!startSec.isFinite() || !endSec.isFinite() || startSec < 0.0 || endSec <= startSec) continue
            val startMs = (startSec * 1000.0).roundToLong()
            val endMs = (endSec * 1000.0).roundToLong()
            if (endMs <= startMs) continue
            val category = (obj["category"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty().ifEmpty { "sponsor" }
            out += SkipSegment(startMs = startMs, endMs = endMs, category = category)
        }
        return out.sortedWith(compareBy<SkipSegment> { it.startMs }.thenBy { it.endMs })
    }

    fun labelFor(category: String): String = when (category.trim().lowercase()) {
        "sponsor" -> "Skipped sponsor"
        "selfpromo" -> "Skipped self-promo"
        "interaction" -> "Skipped reminder"
        "intro" -> "Skipped intro"
        "outro" -> "Skipped outro"
        else -> "Skipped ${category.trim().ifEmpty { "segment" }}"
    }

    fun segmentToSkip(
        segments: List<SkipSegment>,
        positionMs: Long,
        skippedIndices: Set<Int>,
    ): Pair<Int, SkipSegment>? {
        if (segments.isEmpty() || positionMs < 0L) return null
        for (i in segments.indices) {
            if (i in skippedIndices) continue
            val seg = segments[i]
            if (positionMs >= seg.startMs && positionMs < seg.endMs - END_MARGIN_MS) {
                return i to seg
            }
        }
        return null
    }

    suspend fun fetch(youtubeId: String, http: OkHttpClient = defaultHttp): List<SkipSegment> =
        withContext(Dispatchers.IO) {
            val url = segmentsUrl(youtubeId)
            if (url.isEmpty()) return@withContext emptyList()
            val request = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
                .get()
                .build()
            val body = runCatching {
                http.newCall(request).execute().use { resp ->
                    if (resp.isSuccessful) resp.body?.string() else null
                }
            }.getOrNull() ?: return@withContext emptyList()
            parseSegments(body)
        }

    private fun numberOf(elem: kotlinx.serialization.json.JsonElement): Double? {
        val prim = elem as? JsonPrimitive ?: return null
        return prim.doubleOrNull ?: prim.longOrNull?.toDouble() ?: prim.intOrNull?.toDouble()
    }
}
