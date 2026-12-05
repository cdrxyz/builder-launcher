package xyz.cdr.builderlauncher.videos

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.net.HttpClients
import java.net.URI

object VideoChannels {
    private val handlePattern = Regex("^@[A-Za-z0-9._-]{2,64}$")
    private val htmlChannelPatterns = listOf(
        Regex("\"externalId\"\\s*:\\s*\"(UC[A-Za-z0-9_-]{1,64})\""),
        Regex("""channel_id=(UC[A-Za-z0-9_-]{1,64})"""),
        Regex("\"channelId\"\\s*:\\s*\"(UC[A-Za-z0-9_-]{1,64})\""),
        Regex(
            """<link[^>]+rel=["']canonical["'][^>]+href=["']https?://www\.youtube\.com/channel/(UC[A-Za-z0-9_-]{1,64})["']""",
            RegexOption.IGNORE_CASE,
        ),
    )
    private val defaultHttp: OkHttpClient by lazy {
        HttpClients.derived(connectSec = 10, readSec = 12)
    }

    fun extractChannelId(raw: String): String = Videos.extractChannelId(raw)

    fun normalizeChannelUrl(raw: String): String {
        val text = raw.trim()
        if (text.isEmpty()) return ""
        val directId = extractChannelId(text)
        if (directId.isNotEmpty()) return "https://www.youtube.com/channel/$directId"
        if (handlePattern.matches(text)) return "https://www.youtube.com/$text"
        val withScheme = if (text.contains("://")) text else "https://$text"
        val uri = runCatching { URI(withScheme) }.getOrNull() ?: return ""
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme != "https" && scheme != "http") return ""
        val host = uri.host?.lowercase()?.removePrefix("www.").orEmpty()
        if (host == "youtu.be") {
            val vid = Videos.youtubeId(text)
            return if (vid.isNotEmpty()) "https://www.youtube.com/watch?v=$vid" else ""
        }
        if (host != "youtube.com" && host != "m.youtube.com") return ""
        val path = uri.rawPath.orEmpty()
        if (path.isEmpty() || path == "/") return ""
        val query = uri.rawQuery?.takeIf { it.isNotBlank() }?.let { "?$it" }.orEmpty()
        return "https://www.youtube.com$path$query"
    }

    fun looksLikeChannelInput(raw: String): Boolean {
        val text = raw.trim()
        if (text.isEmpty()) return false
        if (extractChannelId(text).isNotEmpty()) return true
        if (handlePattern.matches(text)) return true
        val withScheme = if (text.contains("://")) text else "https://$text"
        val uri = runCatching { URI(withScheme) }.getOrNull() ?: return false
        val host = uri.host?.lowercase()?.removePrefix("www.").orEmpty()
        if (host != "youtube.com" && host != "m.youtube.com") return false
        val path = uri.rawPath.orEmpty()
        return path.startsWith("/@") ||
            path.startsWith("/channel/") ||
            path.startsWith("/c/") ||
            path.startsWith("/user/") ||
            path.startsWith("/feeds/videos.xml")
    }

    fun extractChannelIdFromHtml(html: String): String {
        if (html.isBlank()) return ""
        for (pattern in htmlChannelPatterns) {
            val found = pattern.find(html)?.groupValues?.getOrNull(1).orEmpty()
            val valid = extractChannelId(found)
            if (valid.isNotEmpty()) return valid
        }
        return ""
    }

    suspend fun resolveChannelId(raw: String, http: OkHttpClient = defaultHttp): String =
        withContext(Dispatchers.IO) {
            val direct = extractChannelId(raw)
            if (direct.isNotEmpty()) return@withContext direct
            val pageUrl = normalizeChannelUrl(raw)
            if (pageUrl.isEmpty()) return@withContext ""
            val request = Request.Builder()
                .url(pageUrl)
                .header("User-Agent", VideoProofs.WEB_UA)
                .header("Accept", "text/html,application/xhtml+xml")
                .header("Accept-Language", "en-US,en;q=0.9")
                .get()
                .build()
            val html = runCatching {
                http.newCall(request).execute().use { resp ->
                    if (resp.isSuccessful) resp.body?.string() else null
                }
            }.getOrNull() ?: return@withContext ""
            extractChannelIdFromHtml(html)
        }

    suspend fun fetchFeed(channelIdOrUrl: String, http: OkHttpClient = defaultHttp): ChannelFeed? =
        withContext(Dispatchers.IO) {
            val channelId = resolveChannelId(channelIdOrUrl, http)
            if (channelId.isEmpty()) return@withContext null
            val feedUrl = Videos.channelFeedUrl(channelId)
            val request = Request.Builder()
                .url(feedUrl)
                .header("User-Agent", VideoProofs.WEB_UA)
                .header("Accept", "application/atom+xml, application/xml, text/xml")
                .get()
                .build()
            val xml = runCatching {
                http.newCall(request).execute().use { resp ->
                    if (resp.isSuccessful) resp.body?.string() else null
                }
            }.getOrNull() ?: return@withContext null
            val parsed = Videos.parseYouTubeChannelFeed(xml)
            parsed.copy(
                channelId = parsed.channelId.ifBlank { channelId },
                feedUrl = parsed.feedUrl.ifBlank { feedUrl },
            )
        }

    suspend fun fetchAllFeeds(
        channels: List<SavedChannel>,
        http: OkHttpClient = defaultHttp,
        limit: Int = 40,
    ): List<ChannelFeedVideo> = coroutineScope {
        if (channels.isEmpty()) return@coroutineScope emptyList()
        val feeds = channels.map { channel ->
            async(Dispatchers.IO) {
                fetchFeed(channel.channelId, http)
            }
        }.awaitAll()
        val byId = LinkedHashMap<String, ChannelFeedVideo>()
        for (feed in feeds) {
            if (feed == null) continue
            for (video in feed.videos) {
                val prev = byId[video.id]
                if (prev == null || video.publishedAt > prev.publishedAt) {
                    byId[video.id] = video
                }
            }
        }
        byId.values
            .sortedByDescending { it.publishedAt }
            .take(limit.coerceAtLeast(1))
    }
}
