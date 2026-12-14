package xyz.cdr.builderlauncher.videos

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import java.net.URLEncoder
import java.time.Instant
import java.time.OffsetDateTime
import java.util.Locale

@Serializable
data class SavedVideo(
    val id: String,
    val url: String,
    val title: String,
    val author: String = "",
    val durationMs: Long = 0L,
    val addedAt: Long = 0L,
)

@Serializable
data class VideoProgress(
    val videoId: String,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val lastPlayedAt: Long = 0L,
)

@Serializable
data class SavedChannel(
    val channelId: String,
    val title: String,
    val feedUrl: String,
    val subscribedAt: Long = 0L,
    val lastCheckedAt: Long = 0L,
)

@Serializable
data class VideoBackup(
    val videos: List<SavedVideo> = emptyList(),
    val progress: List<VideoProgress> = emptyList(),
    val deletedIds: List<String> = emptyList(),
    val deletedAt: Map<String, Long> = emptyMap(),
    val channels: List<SavedChannel> = emptyList(),
    val deletedChannelIds: List<String> = emptyList(),
    val deletedChannelsAt: Map<String, Long> = emptyMap(),
)

data class ChannelFeedVideo(
    val id: String,
    val url: String,
    val title: String,
    val author: String = "",
    val publishedAt: Long = 0L,
    val thumbnailUrl: String = "",
)

data class ChannelFeed(
    val channelId: String,
    val title: String,
    val feedUrl: String,
    val videos: List<ChannelFeedVideo>,
)

data class VideoQuality(
    val label: String,
    val height: Int,
    val videoUrl: String,
    val audioUrl: String,
    val muxed: Boolean,
    val videoType: String = "",
    val audioType: String = "",
)

data class VideoChapter(
    val title: String,
    val startMs: Long,
)

data class VideoSearchHit(
    val id: String,
    val url: String,
    val title: String,
    val author: String = "",
    val durationMs: Long = 0L,
    val thumbnailUrl: String = "",
)

data class CaptionTrack(
    val languageCode: String,
    val name: String,
    val url: String,
    val isAuto: Boolean = false,
)

data class PickedVideo(
    val id: String,
    val title: String,
    val author: String,
    val durationMs: Long,
    val audioUrl: String,
    val videoUrl: String,
    val muxed: Boolean,
    val qualities: List<VideoQuality> = emptyList(),
    val description: String = "",
    val chapters: List<VideoChapter> = emptyList(),
    val thumbnailUrl: String = "",
    val channelId: String = "",
    val captionTracks: List<CaptionTrack> = emptyList(),
    val isLive: Boolean = false,
    val hlsUrl: String = "",
    val dashUrl: String = "",
    val userAgent: String = Videos.PLAYER_UA,
)

object Videos {
    const val TITLE = "videos"
    const val SAVED_FEED = "saved-videos"

    fun savedShow(count: Int): PodcastShow? {
        if (count <= 0) return null
        return PodcastShow(feedUrl = SAVED_FEED, title = "Saved Videos", author = "$count saved")
    }
    const val EMPTY = "Paste a YouTube URL."
    const val FAILED = "Could not play that video."
    const val MAX_VIDEOS = 100
    const val PLAYER_KEY = "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w"
    const val ANDROID_VR_UA = "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip"
    const val PLAYER_UA = "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip"
    const val IOS_UA = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)"
    const val TV_EMBEDDED_UA = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version"
    private val idPattern = Regex("^[A-Za-z0-9_-]{11}$")
    private val channelIdPattern = Regex("^UC[A-Za-z0-9_-]{1,64}$")
    private val channelPathPattern = Regex("/channel/(UC[A-Za-z0-9_-]{1,64})")
    private val channelQueryPattern = Regex("(?:^|[?&])channel_id=(UC[A-Za-z0-9_-]{1,64})")
    private val muxedAudioCodecs = Regex("mp4a|opus", RegexOption.IGNORE_CASE)
    private val heightFromLabel = Regex("""(\d{3,4})p""", RegexOption.IGNORE_CASE)
    private val av1Codec = Regex("av01|av1", RegexOption.IGNORE_CASE)
    private val avcCodec = Regex("avc1|h264", RegexOption.IGNORE_CASE)
    private val vpCodec = Regex("vp9|vp8", RegexOption.IGNORE_CASE)
    private val chapterLeading = Regex("""^\s*(?:[-–—•*]|\d+[.)])?\s*(?:\[|\()?(\d{1,2}:\d{2}(?::\d{2})?)(?:\]|\))?\s*(?:[-–—:|]\s*)?(.+?)\s*$""")
    private val chapterTrailing = Regex("""^\s*(?:[-–—•*]|\d+[.)])?\s*(.+?)\s*(?:[-–—:|]\s*(?:\[|\()?(\d{1,2}:\d{2}(?::\d{2})?)(?:\]|\))?|(?:\[|\()(\d{1,2}:\d{2}(?::\d{2})?)(?:\]|\)))\s*$""")
    private val trimLeadTitle = Regex("""^[-–—:|•*\s]+""")
    private val trimTrailTitle = Regex("""[-–—:|\s]+$""")
    private val xmlEntity = Regex("""&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);""")
    private val xmlTag = Regex("""<[^>]+>""")
    private val entryStart = Regex("""<entry\b""", RegexOption.IGNORE_CASE)
    private val entryPattern = Regex("""<entry\b[^>]*>([\s\S]*?)</entry>""", RegexOption.IGNORE_CASE)
    private val authorBlockPattern = Regex("""<author\b[^>]*>([\s\S]*?)</author>""", RegexOption.IGNORE_CASE)
    private val linkHrefPattern = Regex("""<link\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val thumbUrlPattern = Regex("""<media:thumbnail\b[^>]*\burl\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val xmlTagPatterns = mapOf(
        "yt:channelId" to Regex("""<yt:channelId\b[^>]*>([\s\S]*?)</yt:channelId>""", RegexOption.IGNORE_CASE),
        "title" to Regex("""<title\b[^>]*>([\s\S]*?)</title>""", RegexOption.IGNORE_CASE),
        "yt:videoId" to Regex("""<yt:videoId\b[^>]*>([\s\S]*?)</yt:videoId>""", RegexOption.IGNORE_CASE),
        "id" to Regex("""<id\b[^>]*>([\s\S]*?)</id>""", RegexOption.IGNORE_CASE),
        "name" to Regex("""<name\b[^>]*>([\s\S]*?)</name>""", RegexOption.IGNORE_CASE),
        "published" to Regex("""<published\b[^>]*>([\s\S]*?)</published>""", RegexOption.IGNORE_CASE),
    )
    private val json = Json { ignoreUnknownKeys = true }

    fun youtubeId(raw: String): String {
        val text = raw.trim()
        if (text.isEmpty()) return ""
        if (idPattern.matches(text)) return text
        val withScheme = if (text.contains("://")) text else "https://$text"
        val uri = runCatching { java.net.URI(withScheme) }.getOrNull() ?: return ""
        val host = uri.host?.removePrefix("www.")?.lowercase().orEmpty()
        if (host == "youtu.be") {
            val id = uri.path.orEmpty().trim('/').substringBefore('/')
            return if (idPattern.matches(id)) id else ""
        }
        if (host != "youtube.com" && host != "m.youtube.com" && host != "music.youtube.com") return ""
        val query = uri.rawQuery.orEmpty().split('&')
            .firstOrNull { it.startsWith("v=") }
            ?.removePrefix("v")
            ?.removePrefix("=")
            .orEmpty()
        if (idPattern.matches(query)) return query
        val parts = uri.path.orEmpty().split('/').filter { it.isNotEmpty() }
        val marker = parts.indexOfFirst { it == "shorts" || it == "embed" || it == "live" || it == "v" }
        val id = if (marker >= 0) parts.getOrNull(marker + 1).orEmpty() else ""
        return if (idPattern.matches(id)) id else ""
    }

    fun savedId(youtubeId: String): String = if (youtubeId.isBlank()) "" else "v$youtubeId"

    fun canonicalUrl(youtubeId: String): String =
        if (idPattern.matches(youtubeId)) "https://www.youtube.com/watch?v=$youtubeId" else ""

    fun extractChannelId(raw: String): String {
        val text = raw.trim()
        if (text.isEmpty()) return ""
        if (channelIdPattern.matches(text)) return text
        channelPathPattern.find(text)?.groupValues?.getOrNull(1)?.let { return it }
        channelQueryPattern.find(text)?.groupValues?.getOrNull(1)?.let { return it }
        return ""
    }

    fun channelFeedUrl(channelId: String): String {
        val clean = channelId.trim()
        if (clean.isEmpty()) return ""
        return "https://www.youtube.com/feeds/videos.xml?channel_id=${URLEncoder.encode(clean, Charsets.UTF_8.name())}"
    }

    fun parseYouTubeChannelFeed(xml: String): ChannelFeed {
        if (xml.isBlank()) return ChannelFeed(channelId = "", title = "", feedUrl = "", videos = emptyList())
        val firstEntry = entryStart.find(xml)?.range?.first ?: -1
        val header = if (firstEntry >= 0) xml.substring(0, firstEntry) else xml
        var channelId = xmlTagText(header, "yt:channelId")
        val title = xmlTagText(header, "title")
        val videos = ArrayList<ChannelFeedVideo>()
        val seen = HashSet<String>()
        for (match in entryPattern.findAll(xml)) {
            val chunk = match.groupValues[1]
            if (channelId.isEmpty()) channelId = xmlTagText(chunk, "yt:channelId")
            var id = youtubeId(xmlTagText(chunk, "yt:videoId"))
            if (id.isEmpty()) {
                val linkMatch = linkHrefPattern.find(chunk)
                val href = linkMatch?.let { decodeXmlEntities(it.groupValues[1].ifEmpty { it.groupValues[2] }) }.orEmpty()
                id = youtubeId(href)
            }
            if (id.isEmpty()) {
                val entryId = xmlTagText(chunk, "id")
                if (entryId.startsWith("yt:video:")) id = youtubeId(entryId.removePrefix("yt:video:"))
            }
            if (id.isEmpty() || id in seen) continue
            val videoTitle = xmlTagText(chunk, "title")
            if (videoTitle.isEmpty()) continue
            seen += id
            val authorBlock = authorBlockPattern.find(chunk)?.groupValues?.get(1).orEmpty()
            val author = xmlTagText(authorBlock, "name").ifEmpty { title }
            val publishedRaw = xmlTagText(chunk, "published")
            val publishedAt = parseIsoTimestampMs(publishedRaw)
            val thumbMatch = thumbUrlPattern.find(chunk)
            val thumbnailUrl = thumbMatch
                ?.let { decodeXmlEntities(it.groupValues[1].ifEmpty { it.groupValues[2] }).trim() }
                .orEmpty()
                .ifEmpty { "https://i.ytimg.com/vi/$id/hqdefault.jpg" }
            videos += ChannelFeedVideo(
                id = id,
                url = canonicalUrl(id),
                title = videoTitle,
                author = author,
                publishedAt = publishedAt,
                thumbnailUrl = thumbnailUrl,
            )
        }
        return ChannelFeed(
            channelId = channelId,
            title = title,
            feedUrl = channelFeedUrl(channelId),
            videos = videos,
        )
    }

    internal fun decodeXmlEntities(text: String): String = xmlEntity.replace(text) { m ->
        val ent = m.groupValues[1]
        when {
            ent == "amp" -> "&"
            ent == "lt" -> "<"
            ent == "gt" -> ">"
            ent == "quot" -> "\""
            ent == "apos" -> "'"
            ent.startsWith("#x", ignoreCase = true) -> {
                val code = ent.substring(2).toIntOrNull(16)
                if (code != null && code in 1..0x10ffff) String(Character.toChars(code)) else m.value
            }
            ent.startsWith("#") -> {
                val code = ent.substring(1).toIntOrNull(10)
                if (code != null && code in 1..0x10ffff) String(Character.toChars(code)) else m.value
            }
            else -> m.value
        }
    }

    private fun xmlTagText(xml: String, tag: String): String {
        val re = xmlTagPatterns[tag]
            ?: Regex("""<${Regex.escape(tag)}\b[^>]*>([\s\S]*?)</${Regex.escape(tag)}>""", RegexOption.IGNORE_CASE)
        val raw = re.find(xml)?.groupValues?.get(1) ?: return ""
        return decodeXmlEntities(raw.replace(xmlTag, "")).trim()
    }

    private fun parseIsoTimestampMs(raw: String): Long {
        if (raw.isBlank()) return 0L
        return runCatching { OffsetDateTime.parse(raw.trim()).toInstant().toEpochMilli() }
            .recoverCatching { Instant.parse(raw.trim()).toEpochMilli() }
            .getOrDefault(0L)
            .coerceAtLeast(0L)
    }

    fun playerUrl(): String = "https://www.youtube.com/youtubei/v1/player?key=$PLAYER_KEY&prettyPrint=false"

    fun androidVrBody(youtubeId: String): String =
        """{"context":{"client":{"clientName":"ANDROID_VR","clientVersion":"1.60.19","deviceMake":"Oculus","deviceModel":"Quest 3","osName":"Android","osVersion":"12L","androidSdkVersion":32,"hl":"en","gl":"US"}},"videoId":"$youtubeId","contentCheckOk":true,"racyCheckOk":true}"""

    fun playerBody(youtubeId: String): String =
        """{"context":{"client":{"clientName":"ANDROID","clientVersion":"20.10.38","hl":"en","gl":"US","androidSdkVersion":34}},"videoId":"$youtubeId","contentCheckOk":true,"racyCheckOk":true}"""

    fun iosBody(youtubeId: String): String =
        """{"context":{"client":{"clientName":"IOS","clientVersion":"20.10.4","hl":"en","gl":"US"}},"videoId":"$youtubeId","contentCheckOk":true,"racyCheckOk":true}"""

    fun tvEmbeddedBody(youtubeId: String): String =
        """{"context":{"client":{"clientName":"TVHTML5_SIMPLY_EMBEDDED_PLAYER","clientVersion":"2.0","hl":"en","gl":"US"},"thirdParty":{"embedUrl":"https://www.youtube.com/"}},"videoId":"$youtubeId","contentCheckOk":true,"racyCheckOk":true}"""

    fun playerAttempts(youtubeId: String): List<Pair<String, String>> = listOf(
        ANDROID_VR_UA to androidVrBody(youtubeId),
        PLAYER_UA to playerBody(youtubeId),
        IOS_UA to iosBody(youtubeId),
    )

    fun isHlsUrl(url: String): Boolean {
        val lower = url.trim().lowercase()
        if (lower.isEmpty()) return false
        return lower.contains(".m3u8") ||
            lower.contains("/hls_variant/") ||
            lower.contains("/hls_playlist/") ||
            lower.contains("/manifest/hls")
    }

    fun isDashUrl(url: String): Boolean {
        val lower = url.trim().lowercase()
        if (lower.isEmpty()) return false
        return lower.contains(".mpd") ||
            lower.contains("/manifest/dash")
    }

    fun isManifestUrl(url: String): Boolean = isHlsUrl(url) || isDashUrl(url)

    fun pick(body: String, userAgent: String = PLAYER_UA): PickedVideo? {
        val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull() ?: return null
        val status = root.obj("playabilityStatus")?.str("status").orEmpty()
        if (status != "OK") return null
        val details = root.obj("videoDetails")
        val streaming = root.obj("streamingData") ?: return null
        val hlsUrl = streaming.str("hlsManifestUrl").orEmpty().trim()
        val dashUrl = streaming.str("dashManifestUrl").orEmpty().trim()
        val manifestUrl = hlsUrl.ifBlank { dashUrl }
        val seconds = details?.str("lengthSeconds")?.toLongOrNull() ?: 0L
        val isLiveFlag = details?.bool("isLive") == true
        val isLiveContent = details?.bool("isLiveContent") == true
        val isLiveNow = root.obj("microformat")
            ?.obj("playerMicroformatRenderer")
            ?.obj("liveBroadcastDetails")
            ?.bool("isLiveNow") == true
        val isLive = isLiveFlag || isLiveNow || (isLiveContent && seconds <= 0L && manifestUrl.isNotEmpty())
        val formats = (streaming.arr("formats") + streaming.arr("adaptiveFormats")).mapNotNull { it as? JsonObject }
        val audio = best(formats) { mime(it) == "audio/mp4" } ?: best(formats) { mime(it).startsWith("audio/") }
        val isMuxedFormat: (JsonObject) -> Boolean = {
            mime(it).startsWith("video/") && muxedAudioCodecs.containsMatchIn(it.str("mimeType").orEmpty())
        }
        val muxed = best(formats, isMuxedFormat)
        val picture = muxed ?: best(formats) { mime(it) == "video/mp4" } ?: best(formats) { mime(it).startsWith("video/") }
        val useManifest = (isLive && manifestUrl.isNotEmpty()) || (audio == null && picture == null && manifestUrl.isNotEmpty())
        if (!useManifest && audio == null && picture == null) return null
        val audioUrl = if (useManifest) manifestUrl else (audio?.str("url") ?: picture?.str("url").orEmpty())
        val videoUrl = if (useManifest) manifestUrl else picture?.str("url").orEmpty()
        if (audioUrl.isBlank() && videoUrl.isBlank()) return null
        val durationMs = if (isLive) 0L else seconds.coerceAtLeast(0L) * 1000L
        val youtubeId = details?.str("videoId").orEmpty()
        val channelId = extractChannelId(details?.str("channelId").orEmpty())
        val description = details?.str("shortDescription").orEmpty()
        val thumbnailUrl = bestThumbnail(details?.obj("thumbnail")?.arr("thumbnails").orEmpty())
        val chapters = if (isLive) emptyList() else parseChapters(description, durationMs)
        val captionTracks = extractCaptionTracks(root)
        val videoFormats = playable(formats).filter { mime(it).startsWith("video/") }
        val qualities = if (useManifest) emptyList() else buildQualities(videoFormats, audio, isMuxedFormat)
        return PickedVideo(
            id = savedId(youtubeId),
            title = details?.str("title").orEmpty().ifBlank { "Video" },
            author = details?.str("author").orEmpty(),
            durationMs = durationMs,
            audioUrl = audioUrl,
            videoUrl = videoUrl,
            muxed = useManifest || muxed != null,
            qualities = qualities,
            description = description,
            chapters = chapters,
            thumbnailUrl = thumbnailUrl,
            channelId = channelId,
            captionTracks = captionTracks,
            isLive = isLive,
            hlsUrl = hlsUrl,
            dashUrl = dashUrl,
            userAgent = userAgent.ifBlank { PLAYER_UA },
        )
    }

    private fun extractCaptionTracks(root: JsonObject): List<CaptionTrack> {
        val tracks = root.obj("captions")
            ?.obj("playerCaptionsTracklistRenderer")
            ?.arr("captionTracks")
            .orEmpty()
        if (tracks.isEmpty()) return emptyList()
        val out = ArrayList<CaptionTrack>(tracks.size)
        for (item in tracks) {
            val obj = item as? JsonObject ?: continue
            val url = (obj.str("baseUrl") ?: obj.str("url")).orEmpty().trim()
            if (url.isEmpty()) continue
            val languageCode = obj.str("languageCode").orEmpty().trim()
            val name = captionText(obj["name"]).ifEmpty { languageCode }.ifEmpty { "Captions" }
            val isAuto = obj.str("kind").equals("asr", ignoreCase = true)
            out += CaptionTrack(
                languageCode = languageCode,
                name = name,
                url = url,
                isAuto = isAuto,
            )
        }
        return out
    }

    private fun captionText(node: JsonElement?): String = when (node) {
        is JsonPrimitive -> node.contentOrNull.orEmpty().trim()
        is JsonObject -> {
            val simple = node.str("simpleText")
            if (!simple.isNullOrBlank()) {
                simple.trim()
            } else {
                node.arr("runs")
                    .mapNotNull { (it as? JsonObject)?.str("text") }
                    .joinToString("")
                    .trim()
            }
        }
        else -> ""
    }

    fun parseTimestampMs(raw: String): Long {
        val parts = raw.trim().split(':').map { it.toLongOrNull() ?: return -1L }
        if (parts.size !in 2..3 || parts.any { it < 0L }) return -1L
        return if (parts.size == 2) {
            val (m, s) = parts
            if (s >= 60L) -1L else (m * 60L + s) * 1000L
        } else {
            val (h, m, s) = parts
            if (m >= 60L || s >= 60L) -1L else (h * 3600L + m * 60L + s) * 1000L
        }
    }

    fun parseChapters(description: String, durationMs: Long = 0L): List<VideoChapter> {
        if (description.isBlank()) return emptyList()
        val maxMs = if (durationMs > 0L) durationMs else 0L
        val byStart = LinkedHashMap<Long, VideoChapter>()
        for (line in description.lineSequence()) {
            val trimmed = line.trim()
            if (trimmed.isEmpty()) continue
            var ts = ""
            var title = ""
            val lead = chapterLeading.matchEntire(trimmed)
            if (lead != null) {
                ts = lead.groupValues[1]
                title = lead.groupValues[2]
            } else {
                val trail = chapterTrailing.matchEntire(trimmed)
                if (trail != null) {
                    title = trail.groupValues[1]
                    ts = trail.groupValues[2].ifEmpty { trail.groupValues[3] }
                }
            }
            if (ts.isEmpty()) continue
            val startMs = parseTimestampMs(ts)
            if (startMs < 0L) continue
            if (maxMs > 0L && startMs > 0L && startMs >= maxMs) continue
            val clean = title.replace(trimLeadTitle, "").replace(trimTrailTitle, "").trim()
            if (clean.isEmpty()) continue
            if (!byStart.containsKey(startMs)) {
                byStart[startMs] = VideoChapter(title = clean, startMs = startMs)
            }
        }
        return byStart.values.sortedBy { it.startMs }
    }

    fun formatTime(ms: Long): String {
        val totalSeconds = (ms.coerceAtLeast(0L) / 1000L)
        val hours = totalSeconds / 3600L
        val minutes = (totalSeconds % 3600L) / 60L
        val seconds = totalSeconds % 60L
        return if (hours > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format(Locale.US, "%d:%02d", minutes, seconds)
        }
    }

    fun resumePositionMs(savedPositionMs: Long, durationMs: Long): Long {
        if (savedPositionMs <= 0L) return 0L
        if (durationMs > 0L && savedPositionMs >= durationMs - 3_000L) return 0L
        return savedPositionMs
    }

    fun sorted(videos: List<SavedVideo>): List<SavedVideo> = videos.sortedByDescending { it.addedAt }

    fun addWithDropped(videos: List<SavedVideo>, video: SavedVideo, now: Long): Pair<List<SavedVideo>, List<String>> {
        val next = video.copy(addedAt = now)
        val combined = sorted(listOf(next) + videos.filterNot { it.id == next.id })
        if (combined.size <= MAX_VIDEOS) return combined to emptyList()
        return combined.take(MAX_VIDEOS) to combined.drop(MAX_VIDEOS).map { it.id }
    }

    fun add(videos: List<SavedVideo>, video: SavedVideo, now: Long): List<SavedVideo> =
        addWithDropped(videos, video, now).first

    fun deletedIdsAfterAdd(deletedIds: List<String>, id: String, dropped: List<String> = emptyList()): List<String> =
        (deletedIds + dropped).distinct().filterNot { it == id }

    fun deletedAtAfterAdd(
        deletedAt: Map<String, Long>,
        id: String,
        dropped: List<String> = emptyList(),
        now: Long = System.currentTimeMillis(),
    ): Map<String, Long> {
        val out = LinkedHashMap(deletedAt)
        out.remove(id)
        for (drop in dropped) {
            if (drop.isNotBlank()) out[drop] = maxOf(out[drop] ?: 0L, now)
        }
        return out
    }

    fun restoredIds(backup: VideoBackup): Set<String> {
        val deleted = backup.deletedIds.toSet()
        return backup.videos.map { it.id }.filter { it.isNotBlank() && it !in deleted }.toSet()
    }

    fun restoredChannelIds(backup: VideoBackup): Set<String> {
        val deleted = backup.deletedChannelIds.toSet()
        return backup.channels.map { it.channelId }.filter { it.isNotBlank() && it !in deleted }.toSet()
    }

    fun sortedChannels(channels: List<SavedChannel>): List<SavedChannel> =
        channels.sortedWith(compareByDescending<SavedChannel> { it.subscribedAt }.thenBy { it.channelId })

    fun upsertChannel(channels: List<SavedChannel>, channel: SavedChannel, now: Long): List<SavedChannel> {
        val id = channel.channelId.trim()
        if (id.isEmpty()) return sortedChannels(channels)
        val existing = channels.firstOrNull { it.channelId.trim() == id }
        val next = SavedChannel(
            channelId = id,
            title = channel.title.trim().ifEmpty { existing?.title?.trim().orEmpty() }.ifEmpty { id },
            feedUrl = channel.feedUrl.trim().ifEmpty { existing?.feedUrl?.trim().orEmpty() }.ifEmpty { channelFeedUrl(id) },
            subscribedAt = if (channel.subscribedAt > 0L) channel.subscribedAt else now,
            lastCheckedAt = maxOf(existing?.lastCheckedAt ?: 0L, channel.lastCheckedAt),
        )
        return sortedChannels(listOf(next) + channels.filterNot { it.channelId.trim() == id })
    }

    fun deletedChannelIdsAfterAdd(deletedChannelIds: List<String>, channelId: String): List<String> =
        deletedChannelIds.filterNot { it == channelId }.distinct().sorted()

    fun deletedChannelsAtAfterAdd(deletedChannelsAt: Map<String, Long>, channelId: String): Map<String, Long> =
        deletedChannelsAt - channelId

    private fun mergeChannel(prev: SavedChannel?, item: SavedChannel): SavedChannel {
        if (prev == null) return item
        val pickItem = item.subscribedAt > prev.subscribedAt ||
            (item.subscribedAt == prev.subscribedAt && item.lastCheckedAt >= prev.lastCheckedAt)
        val chosen = if (pickItem) item else prev
        val other = if (pickItem) prev else item
        val id = chosen.channelId.ifBlank { other.channelId }
        return SavedChannel(
            channelId = id,
            title = chosen.title.ifBlank { other.title },
            feedUrl = chosen.feedUrl.ifBlank { other.feedUrl }.ifBlank { channelFeedUrl(id) },
            subscribedAt = maxOf(prev.subscribedAt, item.subscribedAt),
            lastCheckedAt = maxOf(prev.lastCheckedAt, item.lastCheckedAt),
        )
    }

    fun mergeBackup(
        a: VideoBackup,
        b: VideoBackup,
        restoredIds: Set<String> = emptySet(),
        restoredChannelIds: Set<String> = emptySet(),
    ): VideoBackup {
        val deletedAt = LinkedHashMap<String, Long>()
        for (src in listOf(a.deletedAt, b.deletedAt)) {
            for ((k, v) in src) {
                if (k.isBlank() || v <= 0L) continue
                val prev = deletedAt[k] ?: 0L
                if (v > prev) deletedAt[k] = v
            }
        }
        val rawLegacy = LinkedHashSet<String>()
        (a.deletedIds + b.deletedIds).forEach { if (it.isNotBlank()) rawLegacy += it }

        val candidates = LinkedHashMap<String, SavedVideo>()
        (a.videos + b.videos).forEach { item ->
            if (item.id.isBlank()) return@forEach
            val prev = candidates[item.id]
            candidates[item.id] = if (prev == null || item.addedAt >= prev.addedAt) item else prev
        }

        val videos = LinkedHashMap<String, SavedVideo>()
        for ((id, item) in candidates) {
            val delAt = deletedAt[id] ?: 0L
            if (delAt > 0L) {
                if (item.addedAt > delAt) {
                    deletedAt.remove(id)
                    rawLegacy.remove(id)
                    videos[id] = item
                }
                continue
            }
            if (id in rawLegacy && id !in restoredIds) continue
            rawLegacy.remove(id)
            videos[id] = item
        }

        val deletedSet = LinkedHashSet<String>()
        deletedSet += deletedAt.keys
        for (id in rawLegacy) {
            if (id !in videos && id !in restoredIds) deletedSet += id
        }
        val progress = LinkedHashMap<String, VideoProgress>()
        (a.progress + b.progress).forEach { row ->
            if (row.videoId.isBlank() || row.videoId !in videos) return@forEach
            progress[row.videoId] = mergeProgress(progress[row.videoId], row)
        }

        val deletedChannelsAt = LinkedHashMap<String, Long>()
        for (src in listOf(a.deletedChannelsAt, b.deletedChannelsAt)) {
            for ((k, v) in src) {
                if (k.isBlank() || v <= 0L) continue
                val prev = deletedChannelsAt[k] ?: 0L
                if (v > prev) deletedChannelsAt[k] = v
            }
        }
        val rawLegacyChannels = LinkedHashSet<String>()
        (a.deletedChannelIds + b.deletedChannelIds).forEach { if (it.isNotBlank()) rawLegacyChannels += it }

        val channelCandidates = LinkedHashMap<String, SavedChannel>()
        (a.channels + b.channels).forEach { item ->
            val id = item.channelId.trim()
            if (id.isEmpty()) return@forEach
            channelCandidates[id] = mergeChannel(channelCandidates[id], item)
        }

        val channels = LinkedHashMap<String, SavedChannel>()
        for ((id, item) in channelCandidates) {
            val delAt = deletedChannelsAt[id] ?: 0L
            if (delAt > 0L) {
                if (item.subscribedAt > delAt) {
                    deletedChannelsAt.remove(id)
                    rawLegacyChannels.remove(id)
                    channels[id] = item
                }
                continue
            }
            if (id in rawLegacyChannels && id !in restoredChannelIds) continue
            rawLegacyChannels.remove(id)
            channels[id] = item
        }

        val deletedChannelSet = LinkedHashSet<String>()
        deletedChannelSet += deletedChannelsAt.keys
        for (id in rawLegacyChannels) {
            if (id !in channels && id !in restoredChannelIds) deletedChannelSet += id
        }

        return VideoBackup(
            videos = sorted(videos.values.toList()),
            progress = progress.values.toList(),
            deletedIds = deletedSet.toList(),
            deletedAt = deletedAt,
            channels = sortedChannels(channels.values.toList()),
            deletedChannelIds = deletedChannelSet.sorted(),
            deletedChannelsAt = deletedChannelsAt,
        )
    }

    private fun mergeProgress(prev: VideoProgress?, row: VideoProgress): VideoProgress {
        if (prev == null) return row
        return when {
            row.lastPlayedAt > prev.lastPlayedAt -> row
            row.lastPlayedAt < prev.lastPlayedAt -> prev
            row.positionMs > prev.positionMs -> row
            else -> prev
        }
    }

    private data class RankedQuality(
        val rank: Int,
        val muxed: Boolean,
        val bitrate: Long,
        val entry: VideoQuality,
    )

    internal fun playable(formats: List<JsonObject>): List<JsonObject> =
        formats.filter { !it.str("url").isNullOrBlank() && it.str("signatureCipher") == null && it.str("cipher") == null }

    internal fun best(formats: List<JsonObject>, test: (JsonObject) -> Boolean): JsonObject? =
        playable(formats).filter(test).maxByOrNull { it.long("bitrate") }

    internal fun mime(format: JsonObject): String = format.str("mimeType").orEmpty().substringBefore(';').trim().lowercase()

    internal fun bestThumbnail(thumbnails: List<JsonElement>): String {
        var bestUrl = ""
        var bestArea = -1L
        for (item in thumbnails) {
            val obj = item as? JsonObject ?: continue
            val url = obj.str("url").orEmpty().trim()
            if (url.isEmpty()) continue
            val area = obj.long("width").coerceAtLeast(0L) * obj.long("height").coerceAtLeast(0L)
            if (area >= bestArea) {
                bestArea = area
                bestUrl = url
            }
        }
        return bestUrl
    }

    private fun formatHeight(format: JsonObject): Int {
        val direct = format.long("height").toInt()
        if (direct > 0) return direct
        val label = format.str("qualityLabel") ?: format.str("quality").orEmpty()
        val match = heightFromLabel.find(label) ?: return 0
        return match.groupValues[1].toIntOrNull() ?: 0
    }

    private fun videoCodecRank(format: JsonObject): Int {
        val raw = "${format.str("mimeType").orEmpty()} ${format.str("codec").orEmpty()}".lowercase()
        val type = mime(format)
        if (av1Codec.containsMatchIn(raw)) return 1
        if (type == "video/mp4" && avcCodec.containsMatchIn(raw)) return 4
        if (type == "video/mp4") return 3
        if (type == "video/webm" && vpCodec.containsMatchIn(raw)) return 2
        return 1
    }

    internal fun buildQualities(
        videoFormats: List<JsonObject>,
        audio: JsonObject?,
        isMuxedFn: (JsonObject) -> Boolean,
    ): List<VideoQuality> {
        val byHeight = LinkedHashMap<Int, RankedQuality>()
        for (format in videoFormats) {
            val url = format.str("url").orEmpty()
            if (url.isBlank()) continue
            val height = formatHeight(format)
            if (height <= 0) continue
            val isMuxed = isMuxedFn(format)
            val rank = videoCodecRank(format)
            val bitrate = format.long("bitrate")
            val prev = byHeight[height]
            val better = prev == null ||
                rank > prev.rank ||
                (rank == prev.rank && isMuxed && !prev.muxed) ||
                (rank == prev.rank && isMuxed == prev.muxed && bitrate > prev.bitrate)
            if (better) {
                val videoType = mime(format)
                val audioUrl = audio?.str("url").orEmpty().ifBlank { if (isMuxed) url else "" }
                val audioType = if (audio != null) mime(audio) else if (isMuxed) videoType else ""
                byHeight[height] = RankedQuality(
                    rank = rank,
                    muxed = isMuxed,
                    bitrate = bitrate,
                    entry = VideoQuality(
                        label = "${height}p",
                        height = height,
                        videoUrl = url,
                        audioUrl = audioUrl,
                        muxed = isMuxed,
                        videoType = videoType,
                        audioType = audioType,
                    ),
                )
            }
        }
        return byHeight.values
            .sortedByDescending { it.entry.height }
            .map { it.entry }
    }

    private fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject

    private fun JsonObject.arr(key: String) = (this[key] as? JsonArray)?.toList().orEmpty()

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.bool(key: String): Boolean = (this[key] as? JsonPrimitive)?.booleanOrNull == true

    private fun JsonObject.long(key: String): Long = (this[key] as? JsonPrimitive)?.longOrNull
        ?: (this[key] as? JsonPrimitive)?.intOrNull?.toLong()
        ?: 0L
}
