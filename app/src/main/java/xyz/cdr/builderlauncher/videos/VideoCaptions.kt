package xyz.cdr.builderlauncher.videos

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.net.HttpClients
import kotlin.math.roundToLong

data class CaptionCue(
    val startMs: Long,
    val endMs: Long,
    val text: String,
)

object VideoCaptions {
    private val defaultHttp: OkHttpClient by lazy {
        HttpClients.derived(connectSec = 6, readSec = 10)
    }
    private val xmlTag = Regex("""<[^>]+>""")
    private val textTag = Regex("""<text\b([^>]*)>([\s\S]*?)</text>""", RegexOption.IGNORE_CASE)
    private val pTag = Regex("""<p\b([^>]*)>([\s\S]*?)</p>""", RegexOption.IGNORE_CASE)
    private val vttTiming = Regex("""^\s*([0-9:.]+(?:[.,]\d+)?)\s*-->\s*([0-9:.]+(?:[.,]\d+)?)""")
    private val vttHeader = Regex("""^WEBVTT(?:\s|$)""", RegexOption.IGNORE_CASE)
    private val vttSkipBlock = Regex("""^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)""", RegexOption.IGNORE_CASE)
    private val multiBlank = Regex("""\n{2,}""")
    private val attrCache = mutableMapOf<String, Regex>()

    fun parse(raw: String): List<CaptionCue> {
        val cleaned = raw.removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n')
        val trimmed = cleaned.trim()
        if (trimmed.isEmpty()) return emptyList()
        if (vttHeader.containsMatchIn(trimmed) || trimmed.contains("-->")) {
            val vtt = parseVtt(trimmed)
            if (vtt.isNotEmpty() || vttHeader.containsMatchIn(trimmed)) return vtt
        }
        return parseTimedTextXml(trimmed)
    }

    fun activeCueText(cues: List<CaptionCue>, positionMs: Long): String {
        if (cues.isEmpty() || positionMs < 0L) return ""
        var lo = 0
        var hi = cues.lastIndex
        var idx = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (cues[mid].startMs <= positionMs) {
                idx = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        if (idx < 0) return ""
        val active = ArrayList<String>(2)
        val floor = (idx - 16).coerceAtLeast(0)
        for (i in floor..idx) {
            val cue = cues[i]
            if (positionMs >= cue.startMs && positionMs < cue.endMs) {
                active += cue.text
            }
        }
        return active.joinToString("\n")
    }

    fun pickDefaultTrack(tracks: List<CaptionTrack>): CaptionTrack? {
        if (tracks.isEmpty()) return null
        return tracks.firstOrNull { it.languageCode.lowercase().startsWith("en") && !it.isAuto }
            ?: tracks.firstOrNull { it.languageCode.lowercase().startsWith("en") }
            ?: tracks.firstOrNull { !it.isAuto }
            ?: tracks.first()
    }

    suspend fun fetch(url: String, http: OkHttpClient = defaultHttp): List<CaptionCue> = withContext(Dispatchers.IO) {
        val target = url.trim()
        if (target.isEmpty()) return@withContext emptyList()
        val request = Request.Builder()
            .url(target)
            .header("User-Agent", VideoProofs.WEB_UA)
            .get()
            .build()
        val body = runCatching {
            http.newCall(request).execute().use { resp ->
                if (resp.isSuccessful) resp.body?.string() else null
            }
        }.getOrNull() ?: return@withContext emptyList()
        parse(body)
    }

    private fun parseVtt(text: String): List<CaptionCue> {
        val out = ArrayList<CaptionCue>()
        for (block in multiBlank.split(text)) {
            val trimmed = block.trim()
            if (trimmed.isEmpty() || vttSkipBlock.containsMatchIn(trimmed)) continue
            val lines = trimmed.split('\n')
            val timingIndex = lines.indexOfFirst { vttTiming.containsMatchIn(it) }
            if (timingIndex < 0) continue
            val match = vttTiming.find(lines[timingIndex]) ?: continue
            val startMs = parseVttTimestampMs(match.groupValues[1])
            val endMs = parseVttTimestampMs(match.groupValues[2])
            if (startMs < 0L || endMs <= startMs) continue
            val body = lines.drop(timingIndex + 1)
                .map { cleanCueText(it) }
                .filter { it.isNotEmpty() }
                .joinToString("\n")
                .trim()
            if (body.isEmpty()) continue
            out += CaptionCue(startMs = startMs, endMs = endMs, text = body)
        }
        return out.sortedWith(compareBy<CaptionCue> { it.startMs }.thenBy { it.endMs })
    }

    private fun parseTimedTextXml(xml: String): List<CaptionCue> {
        val rawCues = ArrayList<RawXmlCue>()
        for (match in textTag.findAll(xml)) {
            val attrs = match.groupValues[1]
            val startSec = attrValue(attrs, "start").toDoubleOrNull() ?: continue
            if (!startSec.isFinite() || startSec < 0.0) continue
            val durSec = attrValue(attrs, "dur").toDoubleOrNull()
            val body = cleanCueText(match.groupValues[2])
            if (body.isEmpty()) continue
            val startMs = (startSec * 1000.0).roundToLong()
            val durMs = if (durSec != null && durSec.isFinite() && durSec > 0.0) {
                (durSec * 1000.0).roundToLong()
            } else {
                0L
            }
            rawCues += RawXmlCue(startMs = startMs, durMs = durMs, text = body)
        }
        if (rawCues.isEmpty()) {
            for (match in pTag.findAll(xml)) {
                val attrs = match.groupValues[1]
                val startMs = attrValue(attrs, "t").toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 }?.roundToLong()
                    ?: continue
                val durMs = attrValue(attrs, "d").toDoubleOrNull()?.takeIf { it.isFinite() && it > 0.0 }?.roundToLong()
                    ?: 0L
                val body = cleanCueText(match.groupValues[2])
                if (body.isEmpty()) continue
                rawCues += RawXmlCue(startMs = startMs, durMs = durMs, text = body)
            }
        }
        if (rawCues.isEmpty()) return emptyList()
        rawCues.sortBy { it.startMs }
        return rawCues.mapIndexed { index, cue ->
            val nextStart = rawCues.getOrNull(index + 1)?.startMs ?: 0L
            val fallbackEnd = if (nextStart > cue.startMs) {
                minOf(nextStart, cue.startMs + 4_000L)
            } else {
                cue.startMs + 2_000L
            }
            val endMs = if (cue.durMs > 0L) cue.startMs + cue.durMs else fallbackEnd
            CaptionCue(
                startMs = cue.startMs,
                endMs = maxOf(cue.startMs + 1L, endMs),
                text = cue.text,
            )
        }
    }

    private fun parseVttTimestampMs(raw: String): Long {
        val normalized = raw.trim().replace(',', '.')
        val secAndMs = normalized.split('.')
        if (secAndMs.size > 2) return -1L
        val parts = secAndMs[0].split(':').map { it.toLongOrNull() ?: return -1L }
        if (parts.size !in 2..3 || parts.any { it < 0L }) return -1L
        val msPart = if (secAndMs.size == 2) {
            val digits = secAndMs[1]
            if (digits.isEmpty() || !digits.all { it.isDigit() }) return -1L
            when (digits.length) {
                1 -> digits.toLong() * 100L
                2 -> digits.toLong() * 10L
                else -> digits.take(3).toLong()
            }
        } else {
            0L
        }
        val baseSec = if (parts.size == 2) {
            val (m, s) = parts
            if (s >= 60L) return -1L
            m * 60L + s
        } else {
            val (h, m, s) = parts
            if (m >= 60L || s >= 60L) return -1L
            h * 3600L + m * 60L + s
        }
        return baseSec * 1000L + msPart
    }

    private fun cleanCueText(raw: String): String {
        val stripped = Videos.decodeXmlEntities(raw.replace(xmlTag, ""))
        return stripped.lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .joinToString("\n")
            .trim()
    }

    private fun attrValue(attrs: String, name: String): String {
        val re = synchronized(attrCache) {
            attrCache.getOrPut(name) {
                Regex("""(?:^|\s)${Regex.escape(name)}\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
            }
        }
        val match = re.find(attrs) ?: return ""
        return match.groupValues[1].ifEmpty { match.groupValues[2] }.trim()
    }

    private data class RawXmlCue(
        val startMs: Long,
        val durMs: Long,
        val text: String,
    )
}
