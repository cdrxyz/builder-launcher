package xyz.cdr.builderlauncher.videos

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.net.URI
import kotlin.math.roundToLong

object VideoSearch {
    const val MAX_RESULTS = 15
    private val json = Json { ignoreUnknownKeys = true }
    private val skipKeys = Regex(
        "^(adSlot|promoted|displayAd|searchPyv|reelShelf|reelItem|shortsLockup|inFeedAd|merchandiseShelf)",
        RegexOption.IGNORE_CASE,
    )
    private val adBadge = Regex("ad|sponsored", RegexOption.IGNORE_CASE)

    fun searchUrl(): String = "https://www.youtube.com/youtubei/v1/search?key=${Videos.PLAYER_KEY}&prettyPrint=false"

    fun searchBody(query: String): String = buildJsonObject {
        putJsonObject("context") {
            putJsonObject("client") {
                put("clientName", "WEB")
                put("clientVersion", "2.20250301.00.00")
                put("hl", "en")
                put("gl", "US")
            }
        }
        put("query", query.trim().take(120))
        put("params", "EgIQAQ==")
    }.toString()

    fun safeResolverBase(raw: String): String {
        val text = raw.trim()
        if (text.isEmpty()) return ""
        val uri = runCatching { URI(text) }.getOrNull() ?: return ""
        if (!uri.scheme.equals("https", ignoreCase = true)) return ""
        if (!uri.rawUserInfo.isNullOrEmpty()) return ""
        val host = uri.host?.lowercase()?.trimEnd('.')?.removePrefix("[")?.removeSuffix("]") ?: return ""
        if (host.isEmpty() || isBlockedHost(host)) return ""
        val port = if (uri.port > 0 && uri.port != 443) ":${uri.port}" else ""
        val path = uri.rawPath.orEmpty().trimEnd('/')
        return "https://$host$port$path"
    }

    private fun isBlockedHost(host: String): Boolean {
        if (host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
            return true
        }
        if (host == "::1" || host == "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("::ffff:")) {
            return true
        }
        if (host.contains(':')) return true
        val parts = host.split('.')
        if (parts.size == 4 && parts.all { part -> val n = part.toIntOrNull(); n != null && n in 0..255 }) {
            val a = parts[0].toInt()
            val b = parts[1].toInt()
            return when {
                a == 0 || a == 10 || a == 127 -> true
                a == 100 && b in 64..127 -> true
                a == 169 && b == 254 -> true
                a == 172 && b in 16..31 -> true
                a == 192 && b == 168 -> true
                a >= 224 -> true
                else -> false
            }
        }
        return !host.contains('.')
    }

    fun parseSearchResults(body: String): List<VideoSearchHit> {
        val root = runCatching { json.parseToJsonElement(body) }.getOrNull() ?: return emptyList()
        val results = ArrayList<VideoSearchHit>()
        val seen = HashSet<String>()

        fun walk(node: JsonElement) {
            if (results.size >= MAX_RESULTS) return
            when (node) {
                is JsonArray -> {
                    for (item in node) {
                        walk(item)
                        if (results.size >= MAX_RESULTS) return
                    }
                }
                is JsonObject -> {
                    val v = node["videoRenderer"] as? JsonObject
                    if (v != null) {
                        val id = Videos.youtubeId(v.str("videoId").orEmpty())
                        val isAd = v.bool("isAd") || hasAdBadge(v["badges"] as? JsonArray)
                        if (!isAd && id.isNotEmpty() && id !in seen) {
                            val title = textOf(v["title"])
                            if (title.isNotEmpty()) {
                                seen += id
                                val lengthText = textOf(v["lengthText"])
                                val parsedMs = if (lengthText.isNotEmpty()) Videos.parseTimestampMs(lengthText) else 0L
                                val author = textOf(v["ownerText"])
                                    .ifEmpty { textOf(v["longBylineText"]) }
                                    .ifEmpty { textOf(v["shortBylineText"]) }
                                val thumbs = (v["thumbnail"] as? JsonObject)?.get("thumbnails") as? JsonArray
                                results += VideoSearchHit(
                                    id = id,
                                    url = Videos.canonicalUrl(id),
                                    title = title,
                                    author = author,
                                    durationMs = if (parsedMs > 0L) parsedMs else 0L,
                                    thumbnailUrl = Videos.bestThumbnail(thumbs?.toList().orEmpty()),
                                )
                            }
                        }
                    }
                    for ((key, value) in node) {
                        if (key == "videoRenderer" || skipKeys.containsMatchIn(key)) continue
                        if (value is JsonObject || value is JsonArray) walk(value)
                        if (results.size >= MAX_RESULTS) return
                    }
                }
                else -> Unit
            }
        }

        walk(root)
        return results
    }

    fun parsePipedStreams(id: String, body: String): PickedVideo? {
        val root = runCatching { json.parseToJsonElement(body) as? JsonObject }.getOrNull() ?: return null
        val err = root["error"]
        if (err != null && err !is JsonNull) return null
        val hlsUrl = root.str("hls").orEmpty().trim()
        val dashUrl = root.str("dash").orEmpty().trim()
        val manifestUrl = hlsUrl.ifBlank { dashUrl }
        val isLive = root.bool("livestream")
        val audioArray = root["audioStreams"] as? JsonArray
        val videoArray = root["videoStreams"] as? JsonArray
        if (audioArray == null && videoArray == null && manifestUrl.isEmpty()) return null

        val audioFormats = audioArray.orEmpty().mapNotNull { it as? JsonObject }.filter { !it.str("url").isNullOrBlank() }
        val videoFormats = videoArray.orEmpty().mapNotNull { it as? JsonObject }.filter { !it.str("url").isNullOrBlank() }

        val audio = Videos.best(audioFormats) { Videos.mime(it) == "audio/mp4" }
            ?: Videos.best(audioFormats) { Videos.mime(it).startsWith("audio/") }
            ?: Videos.best(audioFormats) { true }
        val isMuxedPiped: (JsonObject) -> Boolean = { (it["videoOnly"] as? JsonPrimitive)?.booleanOrNull == false }
        val muxed = Videos.best(videoFormats) { isMuxedPiped(it) && Videos.mime(it) == "video/mp4" }
            ?: Videos.best(videoFormats, isMuxedPiped)
        val picture = muxed
            ?: Videos.best(videoFormats) { Videos.mime(it) == "video/mp4" }
            ?: Videos.best(videoFormats) { true }
        val useManifest = (isLive && manifestUrl.isNotEmpty()) || (audio == null && picture == null && manifestUrl.isNotEmpty())
        if (!useManifest && audio == null && picture == null) return null

        val audioUrl = if (useManifest) manifestUrl else (audio?.str("url") ?: picture?.str("url").orEmpty())
        val videoUrl = if (useManifest) manifestUrl else picture?.str("url").orEmpty()
        if (audioUrl.isBlank() && videoUrl.isBlank()) return null

        val seconds = root.double("duration")
        val durationMs = if (isLive) 0L else if (seconds.isFinite() && seconds > 0.0) (seconds * 1000.0).roundToLong() else 0L
        val description = root.str("description").orEmpty()
        val thumbnailUrl = root.str("thumbnailUrl").orEmpty()
        val rawChapters = (root["chapters"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
        val chapters = if (isLive) {
            emptyList()
        } else if (rawChapters.isNotEmpty()) {
            rawChapters.mapNotNull { ch ->
                val title = ch.str("title").orEmpty().trim()
                if (title.isEmpty()) return@mapNotNull null
                val startSec = ch.double("start")
                val startMs = if (startSec.isFinite() && startSec >= 0.0) (startSec * 1000.0).roundToLong() else 0L
                VideoChapter(title = title, startMs = startMs)
            }.sortedBy { it.startMs }
        } else {
            Videos.parseChapters(description, durationMs)
        }
        val qualities = if (useManifest) emptyList() else Videos.buildQualities(videoFormats, audio, isMuxedPiped)
        val channelId = Videos.extractChannelId(
            root.str("uploaderUrl").orEmpty().ifBlank { root.str("channelId").orEmpty() },
        )
        val captionTracks = (root["subtitles"] as? JsonArray)
            ?.mapNotNull { elem ->
                val sub = elem as? JsonObject ?: return@mapNotNull null
                val url = sub.str("url").orEmpty().trim()
                if (url.isEmpty()) return@mapNotNull null
                val code = sub.str("code").orEmpty().ifBlank { sub.str("languageCode").orEmpty() }.trim()
                val name = sub.str("name").orEmpty().trim().ifEmpty { code }.ifEmpty { "Captions" }
                CaptionTrack(
                    languageCode = code,
                    name = name,
                    url = url,
                    isAuto = sub.bool("autoGenerated"),
                )
            }
            .orEmpty()
        val cleanId = Videos.youtubeId(id).ifEmpty { id.trim() }
        return PickedVideo(
            id = Videos.savedId(cleanId),
            title = root.str("title").orEmpty().ifBlank { "Video" },
            author = root.str("uploader").orEmpty().ifBlank { root.str("author").orEmpty() },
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
        )
    }

    fun parsePipedSearch(body: String): List<VideoSearchHit> {
        val root = runCatching { json.parseToJsonElement(body) }.getOrNull() ?: return emptyList()
        val items = when (root) {
            is JsonArray -> root
            is JsonObject -> root["items"] as? JsonArray ?: return emptyList()
            else -> return emptyList()
        }
        val results = ArrayList<VideoSearchHit>()
        val seen = HashSet<String>()
        for (elem in items) {
            val item = elem as? JsonObject ?: continue
            val type = item.str("type")
            if (!type.isNullOrEmpty() && type != "stream") continue
            if (item.bool("isShort")) continue
            val rawUrl = item.str("url").orEmpty()
            val candidate = if (rawUrl.startsWith("/")) "https://www.youtube.com$rawUrl" else rawUrl
            val id = Videos.youtubeId(candidate)
            if (id.isEmpty() || id in seen) continue
            val title = item.str("title").orEmpty().trim()
            if (title.isEmpty()) continue
            seen += id
            val seconds = item.double("duration")
            val durationMs = if (seconds.isFinite() && seconds > 0.0) (seconds * 1000.0).roundToLong() else 0L
            results += VideoSearchHit(
                id = id,
                url = Videos.canonicalUrl(id),
                title = title,
                author = item.str("uploaderName").orEmpty().ifBlank { item.str("author").orEmpty() }.trim(),
                durationMs = durationMs,
                thumbnailUrl = item.str("thumbnail").orEmpty().ifBlank { item.str("thumbnailUrl").orEmpty() }.trim(),
            )
            if (results.size >= MAX_RESULTS) break
        }
        return results
    }

    private fun hasAdBadge(badges: JsonArray?): Boolean {
        if (badges == null) return false
        for (item in badges) {
            val renderer = (item as? JsonObject)?.get("metadataBadgeRenderer") as? JsonObject ?: continue
            val label = textOf(renderer["label"])
            if (adBadge.containsMatchIn(label)) return true
        }
        return false
    }

    private fun textOf(node: JsonElement?): String = when (node) {
        is JsonPrimitive -> node.contentOrNull.orEmpty().trim()
        is JsonObject -> {
            val simple = (node["simpleText"] as? JsonPrimitive)?.contentOrNull
            if (simple != null) {
                simple.trim()
            } else {
                val runs = node["runs"] as? JsonArray
                runs?.mapNotNull { ((it as? JsonObject)?.get("text") as? JsonPrimitive)?.contentOrNull }
                    ?.joinToString("")
                    ?.trim()
                    .orEmpty()
            }
        }
        else -> ""
    }

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.bool(key: String): Boolean = (this[key] as? JsonPrimitive)?.booleanOrNull == true

    private fun JsonObject.double(key: String): Double {
        val prim = this[key] as? JsonPrimitive ?: return 0.0
        return prim.doubleOrNull ?: prim.longOrNull?.toDouble() ?: prim.intOrNull?.toDouble() ?: 0.0
    }
}
