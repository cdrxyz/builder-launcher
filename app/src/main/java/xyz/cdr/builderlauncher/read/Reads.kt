package xyz.cdr.builderlauncher.read

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.podcasts.Podcasts
import java.net.URI
import java.net.URLEncoder
import java.util.Locale

@Serializable
data class ReadArticle(
    val id: String,
    val url: String,
    val title: String,
    val publication: String,
    val text: String,
    val addedAt: Long = 0L,
)

@Serializable
data class ReadProgress(
    val articleId: String,
    val positionMs: Long = 0L,
    val updatedAt: Long = 0L,
)

@Serializable
data class ReadBackup(
    val articles: List<ReadArticle> = emptyList(),
    val progress: List<ReadProgress> = emptyList(),
    val deletedIds: List<String> = emptyList(),
    val deletedAt: Map<String, Long> = emptyMap(),
    val speed: Float? = null,
    val voice: String? = null,
)

data class ReadChunk(val start: Int, val end: Int, val startMs: Long, val endMs: Long)

data class ArticleLink(val start: Int, val end: Int, val url: String)

data class ArticleImage(val offset: Int, val alt: String, val url: String)

data class ParsedArticleText(
    val plain: String,
    val links: List<ArticleLink>,
    val images: List<ArticleImage> = emptyList(),
)

object Reads {
    const val BACK = "<"
    const val TITLE = "articles"
    const val OPEN = "open in browser"
    const val REPROCESS = "re-process"
    const val REMOVE = "remove"
    const val EMPTY = "Paste a URL."
    const val READING = "Reading…"
    const val FAILED = "Could not read that page."
    const val REPROCESS_FAILED = "Could not re-process."
    const val UP_TO_DATE = "Article already up to date."
    const val GROK_VOICE = "leo"
    val VOICES = listOf(
        "leo" to "Leo",
        "eve" to "Eve",
        "ara" to "Ara",
        "rex" to "Rex",
        "sal" to "Sal",
        "orion" to "Orion",
        "luna" to "Luna",
        "atlas" to "Atlas",
    )
    const val SPEECH_START_BYTES = 16_000
    const val NOT_A_URL = "Paste a URL."
    const val MAX_ARTICLES = 100
    const val MAX_TEXT = 200_000
    const val SOCIAL_CRAWLER_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"

    // Site strategies adapted from Bypass Paywalls Clean (gitlab.com/magnolia1234).
    const val GOOGLEBOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
    const val BINGBOT_UA = "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"
    data class SiteStrategy(val ua: String = "", val referer: String = "", val hosts: List<String>)
    val SITE_STRATEGIES = listOf(
        SiteStrategy(referer = "https://www.facebook.com/", hosts = listOf(
            "fd.nl", "intrafish.com", "law.com", "rechargenews.com", "sloanreview.mit.edu",
            "tradewindsnews.com", "upstreamonline.com"
        )),
        SiteStrategy(referer = "https://www.google.com/", hosts = listOf(
            "investorschronicle.co.uk", "lecho.be", "statista.com", "the-tls.co.uk", "tijd.be"
        )),
        SiteStrategy(referer = "https://t.co/", hosts = listOf(
            "law360.com"
        )),
        SiteStrategy(ua = BINGBOT_UA, hosts = listOf(
            "haaretz.co.il", "haaretz.com", "nzherald.co.nz", "stratfor.com", "themarker.com"
        )),
        SiteStrategy(ua = GOOGLEBOT_UA, hosts = listOf(
            "aamulehti.fi", "abc.es", "abendblatt.de", "adelaidenow.com.au", "aftonbladet.se",
            "aisnenouvelle.fr", "ara.cat", "arabalears.cat", "arvopaperi.fi", "azcentral.com", "barrons.com",
            "berlingske.dk", "blogfolha.uol.com.br", "bnn.de", "bonappetit.com", "braunschweiger-zeitung.de",
            "cairnspost.com.au", "cincinnati.com", "codesports.com.au", "courier-journal.com",
            "couriermail.com.au", "courrier-picard.fr", "dailytelegraph.com.au", "dallasnews.com",
            "detroitnews.com", "deutsche-wirtschafts-nachrichten.de", "df.cl", "di.se", "dn.se",
            "economictimes.com", "economictimes.indiatimes.com", "editorialedomani.it", "elmercurio.com",
            "euobserver.com", "eurekareport.com.au", "fnlondon.com", "folha.uol.com.br", "freep.com",
            "ft.com", "geelongadvertiser.com.au", "goldcoastbulletin.com.au", "gq.com", "handelsblatt.com",
            "heraldsun.com.au", "hilltimes.com", "hs.fi", "iltalehti.fi", "indystar.com",
            "intelligentinvestor.com.au", "jsonline.com", "kauppalehti.fi", "lalibre.be", "lardennais.fr",
            "lavoixdunord.fr", "lenouveleconomiste.fr", "leparisien.fr", "lesoir.be", "lest-eclair.fr",
            "liberation-champagne.fr", "lunion.fr", "mainichi.jp", "marmai.fi", "mediuutiset.fi",
            "mikrobitti.fi", "morgenpost.de", "nationalreview.com", "newleftreview.org", "newyorker.com",
            "nordeclair.fr", "nordlittoral.fr", "northjersey.com", "nouvelobs.com", "nrz.de",
            "ntnews.com.au", "nzz.ch", "otz.de", "paris-normandie.fr", "piqd.de", "quora.com",
            "rhein-zeitung.de", "rheinpfalz.de", "statesman.com", "sudinfo.be", "talouselama.fi",
            "tekniikkatalous.fi", "telerama.fr", "tennessean.com", "theaustralian.com.au",
            "thechronicle.com.au", "thelawyersdaily.ca", "themarket.ch", "themercury.com.au",
            "thetimes.co.uk", "thueringer-allgemeine.de", "timesofindia.com", "timesofindia.indiatimes.com",
            "tivi.fi", "tlz.de", "townsvillebulletin.com.au", "usatoday.com", "usinenouvelle.com",
            "uusisuomi.fi", "vanityfair.com", "vogue.com", "voguebusiness.com", "waz.de",
            "weeklytimesnow.com.au", "westfalen-blatt.de", "wired.com", "wn.de", "worldpoliticsreview.com",
            "wp.de", "wr.de", "wsj.com", "wz.de", "zeit.de"
        )),
    )

    fun siteStrategies(pageUrl: String): List<SiteStrategy> {
        val host = runCatching { java.net.URI(pageUrl).host?.lowercase() }.getOrNull() ?: return emptyList()
        return SITE_STRATEGIES.filter { row -> row.hosts.any { h -> host == h || host.endsWith(".$h") } }
    }
    const val WPM = 160
    const val SKIP_MS = 15_000L
    private const val FNV_OFFSET = 0xcbf29ce484222325UL
    private const val FNV_PRIME = 0x100000001b3UL

    private fun isBlockedHost(rawHost: String): Boolean {
        val stripped = rawHost.trim().lowercase(Locale.ROOT)
        if (stripped.isEmpty()) return true
        val host = stripped.removePrefix("[").removeSuffix("]").trimEnd('.')
        if (host.isEmpty() || host.startsWith(".")) return true
        // Block IPv6 literals (loopback ::1, private fc00::/7, link-local fe80::/10, IPv4-mapped ::ffff:...).
        if (':' in host) return true
        if (host == "localhost" ||
            host.endsWith(".localhost") ||
            host.endsWith(".local") ||
            host.endsWith(".internal") ||
            host == "ip6-localhost" ||
            host == "ip6-loopback"
        ) {
            return true
        }
        val labels = host.split('.')
        val allNumeric = labels.all { label ->
            label.isNotEmpty() && (
                label.all { it.isDigit() } ||
                    (label.startsWith("0x") && label.length > 2 && label.drop(2).all { it.isDigit() || it in 'a'..'f' })
                )
        }
        if (allNumeric) {
            if (labels.size != 4) return true
            val octets = labels.map { label ->
                // Reject octal/hex obfuscation such as 0177.0.0.1 or 0x7f.0.0.1
                if (label.startsWith("0x") || (label.length > 1 && label.startsWith("0"))) return true
                label.toIntOrNull()?.takeIf { it in 0..255 } ?: return true
            }
            val a = octets[0]
            val b = octets[1]
            if (a == 0) return true // 0.0.0.0/8
            if (a == 10) return true // 10.0.0.0/8
            if (a == 100 && b in 64..127) return true // 100.64.0.0/10 (CGNAT)
            if (a == 127) return true // 127.0.0.0/8 (loopback)
            if (a == 169 && b == 254) return true // 169.254.0.0/16 (link-local / cloud metadata)
            if (a == 172 && b in 16..31) return true // 172.16.0.0/12
            if (a == 192 && b == 168) return true // 192.168.0.0/16
            if (a == 198 && (b == 18 || b == 19)) return true // 198.18.0.0/15 (benchmark)
            if (a in 224..255) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
        }
        return false
    }

    fun fnv1a64(text: String): String {
        var hash = FNV_OFFSET
        for (b in text.encodeToByteArray()) {
            hash = hash xor b.toUByte().toULong()
            hash *= FNV_PRIME
        }
        return hash.toString(16).padStart(16, '0')
    }

    fun speechHash(text: String): String = fnv1a64("60000\nclean\n$text")

    fun publicUri(raw: String): URI? {
        var text = raw.trim()
        if (text.isEmpty() || text.any { it.isWhitespace() }) return null
        if (!text.contains("://")) {
            if (!text.contains('.') || text.startsWith("/") || text.startsWith(".")) return null
            text = "https://$text"
        }
        val uri = runCatching { URI(text) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        if (!uri.userInfo.isNullOrEmpty()) return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        if (isBlockedHost(host)) return null
        return uri
    }

    fun fetchUrl(raw: String): String? = assemble(raw, stripSlash = false)

    fun nextFetchUrl(current: String, location: String): String? {
        val base = runCatching { URI(current) }.getOrNull() ?: return null
        val resolved = runCatching { base.resolve(location) }.getOrNull()?.toString() ?: return null
        return fetchUrl(resolved)
    }

    fun normalizeUrl(raw: String): String? = assemble(raw, stripSlash = true)

    fun waybackLookupUrl(raw: String): String? {
        val url = fetchUrl(raw) ?: return null
        return "https://web.archive.org/web/2/$url"
    }

    private val WAYBACK_PATH = Regex("^/web/\\d{6,14}/")
    private val WAYBACK_LINK = Regex("^https?://web\\.archive\\.org/web/\\d{4,14}(?:[a-z_]+)?/(https?://.+)$", RegexOption.IGNORE_CASE)
    private val WAYBACK_TS = Regex("^\\d{14}$")

    fun resolveArticleLink(rawHref: String, baseUrl: String?): String? {
        val decoded = ArticleExtract.decode(rawHref).trim()
        if (decoded.isEmpty() || decoded.startsWith("#")) return null
        val lower = decoded.lowercase(Locale.ROOT)
        if (lower.startsWith("javascript:") || lower.startsWith("mailto:") || lower.startsWith("tel:") || lower.startsWith("data:")) {
            return null
        }
        val candidate = if (!baseUrl.isNullOrBlank()) {
            runCatching { URI(baseUrl).resolve(decoded).toString() }.getOrNull() ?: return null
        } else {
            decoded
        }
        val unwrapped = WAYBACK_LINK.matchEntire(candidate)?.groupValues?.get(1) ?: candidate
        val resolved = fetchUrl(unwrapped) ?: return null
        return resolved.replace("(", "%28").replace(")", "%29").replace(" ", "%20")
    }

    fun parseLinks(raw: String): ParsedArticleText {
        if (!raw.contains("](")) return ParsedArticleText(raw, emptyList(), emptyList())
        val out = StringBuilder(raw.length)
        val links = ArrayList<ArticleLink>()
        val images = ArrayList<ArticleImage>()
        var i = 0
        val len = raw.length
        while (i < len) {
            if (raw[i] == '!' && i + 1 < len && raw[i + 1] == '[') {
                val closeBracket = raw.indexOf("](", i + 2)
                if (closeBracket >= i + 2) {
                    val closeParen = raw.indexOf(')', closeBracket + 2)
                    if (closeParen > closeBracket + 2) {
                        val alt = raw.substring(i + 2, closeBracket)
                        if ('\n' !in alt && '[' !in alt) {
                            val rawUrl = raw.substring(closeBracket + 2, closeParen).trim()
                            val safeUrl = fetchUrl(rawUrl)
                            if (safeUrl != null) {
                                images.add(ArticleImage(out.length, alt.trim(), safeUrl))
                                i = closeParen + 1
                                if (i < len && raw[i] == '\n' && (out.isEmpty() || out[out.length - 1] == '\n')) {
                                    i++
                                }
                                continue
                            }
                        }
                    }
                }
            }
            if (raw[i] == '[') {
                val closeBracket = raw.indexOf("](", i + 1)
                if (closeBracket > i + 1) {
                    val closeParen = raw.indexOf(')', closeBracket + 2)
                    if (closeParen > closeBracket + 2) {
                        val label = raw.substring(i + 1, closeBracket)
                        if ('\n' !in label && '[' !in label && label.isNotBlank()) {
                            val rawUrl = raw.substring(closeBracket + 2, closeParen).trim()
                            val safeUrl = fetchUrl(rawUrl)
                            if (safeUrl != null) {
                                val start = out.length
                                out.append(label)
                                val end = out.length
                                links.add(ArticleLink(start, end, safeUrl))
                                i = closeParen + 1
                                continue
                            }
                        }
                    }
                }
            }
            out.append(raw[i])
            i++
        }
        return ParsedArticleText(out.toString(), links, images)
    }

    fun plainText(raw: String): String = if (raw.contains("](")) parseLinks(raw).plain else raw
    private val FILE_CLEAN = Regex("[^A-Za-z0-9._ -]")
    private val WS = Regex("\\s+")

    fun isWaybackSnapshotUrl(raw: String): Boolean {
        val uri = runCatching { URI(raw) }.getOrNull() ?: return false
        if (uri.host?.lowercase(Locale.ROOT) != "web.archive.org") return false
        return WAYBACK_PATH.containsMatchIn(uri.rawPath ?: "")
    }

    fun waybackCdxUrl(raw: String): String? {
        val uri = publicUri(raw) ?: return null
        val key = uri.host + (uri.rawPath ?: "") + (uri.rawQuery?.let { "?$it" } ?: "")
        val encoded = URLEncoder.encode(key, "UTF-8")
        return "https://web.archive.org/cdx/search/cdx?url=$encoded&output=json&filter=statuscode:200&filter=mimetype:text/html&limit=-3"
    }

    fun waybackSnapshotsFromCdx(raw: String): List<String> {
        val rows = runCatching { Json.parseToJsonElement(raw).jsonArray }.getOrNull() ?: return emptyList()
        if (rows.size < 2) return emptyList()
        val header = rows[0] as? JsonArray ?: return emptyList()
        val tsCol = header.indexOfFirst { it.jsonPrimitive.contentOrNull == "timestamp" }
        val origCol = header.indexOfFirst { it.jsonPrimitive.contentOrNull == "original" }
        if (tsCol < 0 || origCol < 0) return emptyList()
        val out = mutableListOf<String>()
        for (i in 1 until rows.size) {
            val row = rows[i] as? JsonArray ?: continue
            val ts = row.getOrNull(tsCol)?.jsonPrimitive?.contentOrNull.orEmpty()
            val original = row.getOrNull(origCol)?.jsonPrimitive?.contentOrNull.orEmpty()
            if (!WAYBACK_TS.matches(ts) || !original.startsWith("http")) continue
            out.add("https://web.archive.org/web/$ts/$original")
        }
        return out.reversed()
    }

    private fun assemble(raw: String, stripSlash: Boolean): String? {
        val uri = publicUri(raw) ?: return null
        val scheme = uri.scheme.lowercase(Locale.ROOT)
        val host = uri.host.lowercase(Locale.ROOT).trimEnd('.')
        var path = uri.rawPath ?: ""
        if (stripSlash && path.length > 1 && path.endsWith("/")) path = path.dropLast(1)
        val port = uri.port
        val portPart = when {
            port <= 0 -> ""
            scheme == "https" && port == 443 -> ""
            scheme == "http" && port == 80 -> ""
            else -> ":$port"
        }
        val query = uri.rawQuery?.let { "?$it" }.orEmpty()
        return "$scheme://$host$portPart$path$query"
    }

    fun articleId(raw: String): String? {
        val key = normalizeUrl(raw) ?: return null
        return "r" + fnv1a64(key)
    }

    fun publicationFromUrl(raw: String): String {
        val host = publicUri(raw)?.host?.lowercase()?.removePrefix("www.") ?: return ""
        return host
    }

    fun indexFromInput(raw: String, count: Int): Int? {
        val q = raw.trim()
        if (q.isEmpty() || q.any { !it.isDigit() }) return null
        val n = q.toIntOrNull() ?: return null
        if (n < 1 || n > count) return null
        return n - 1
    }

    fun wordCount(text: String): Int {
        val visible = plainText(text)
        return wordCountRange(visible, 0, visible.length)
    }

    private fun wordCountRange(text: String, start: Int, end: Int): Int {
        var count = 0
        var inWord = false
        var hasAlnum = false
        var i = start
        while (i < end) {
            val c = text[i]
            if (c.isWhitespace()) {
                if (inWord && hasAlnum) count++
                inWord = false
                hasAlnum = false
            } else {
                inWord = true
                if (!hasAlnum && c.isLetterOrDigit()) hasAlnum = true
            }
            i++
        }
        if (inWord && hasAlnum) count++
        return count
    }

    private fun hasLetterOrDigit(text: String, start: Int, end: Int): Boolean {
        var i = start
        while (i < end) {
            if (text[i].isLetterOrDigit()) return true
            i++
        }
        return false
    }

    fun durationMs(text: String): Long {
        val words = wordCount(text)
        if (words <= 0) return 0L
        return words * 60_000L / WPM
    }

    fun positionLabel(positionMs: Long, durationMs: Long): String {
        if (durationMs <= 0L) return ""
        return Podcasts.formatPosition(positionMs.coerceIn(0L, durationMs), durationMs)
    }

    fun usesGrokVoice(providerIsXai: Boolean, bearer: String?): Boolean =
        providerIsXai && !bearer.isNullOrBlank()

    fun usesAccountSpeech(accountToken: String?): Boolean = !accountToken.isNullOrBlank()

    const val SAVED_ARTICLES = "Saved Articles"
    const val SAVED_FEED = "saved-articles"

    fun downloadKept(cacheBytes: Long, storeBytes: Long): Boolean =
        localAudioPlayable(cacheBytes) || localAudioPlayable(storeBytes)

    fun homeControlsArticle(articlePlaying: Boolean, articleLoaded: Boolean, podcastPlaying: Boolean): Boolean =
        articlePlaying || (articleLoaded && !podcastPlaying)

    fun podcastIndexShowsArticle(articlePlaying: Boolean, articleLoaded: Boolean, podcastPlaying: Boolean): Boolean =
        homeControlsArticle(articlePlaying, articleLoaded, podcastPlaying)

    fun pausesArticleWhenLeavingScreen(): Boolean = false

    fun savedArticlesShow(count: Int): PodcastShow? {
        if (count <= 0) return null
        return PodcastShow(feedUrl = SAVED_FEED, title = SAVED_ARTICLES, author = "$count saved")
    }

    fun storedAudioReady(indexes: List<Int>, index: Int = 0): Boolean = index in indexes

    fun storedAudioQuery(articleId: String, voice: String = GROK_VOICE, hash: String, index: Int? = null): String {
        val enc = { v: String -> java.net.URLEncoder.encode(v, "UTF-8") }
        val base = "/api/articles/audio?id=${enc(articleId)}&voice=${enc(voice)}&hash=${enc(hash)}"
        return if (index == null) base else "$base&index=$index"
    }

    fun articleDownloadLabel(audioLabel: String, received: Long = -1, total: Long = 0): String {
        if (audioLabel.startsWith("audio failed")) return ""
        if (audioLabel != "audio ready") return "generating…"
        if (received < 0L) return ""
        if (total <= 0L || received <= 0L) return "downloading…"
        if (received >= total) return ""
        val pct = ((received * 100) / total).toInt().coerceIn(0, 100)
        return if (pct > 0) "$pct%" else "downloading…"
    }

    fun articleFileName(title: String): String {
        val clean = FILE_CLEAN.replace(title, "").replace(WS, " ").trim().take(80)
        return "${clean.ifBlank { "article" }}.mp3"
    }

    fun voiceId(raw: String?): String {
        val id = raw?.trim()?.lowercase().orEmpty()
        return if (VOICES.any { it.first == id }) id else GROK_VOICE
    }

    fun voiceLabel(id: String): String = VOICES.find { it.first == voiceId(id) }?.second ?: "Leo"

    fun shouldPausePlayback(playing: Boolean, audible: Boolean): Boolean = playing && audible

    fun shouldSpeakStored(hasLocal: Boolean, useGrok: Boolean): Boolean = hasLocal || useGrok

    fun shouldControlStored(
        activeStoredId: String?,
        articleId: String?,
        hasLocal: Boolean,
        useGrok: Boolean,
    ): Boolean {
        if (activeStoredId != null && (articleId == null || activeStoredId == articleId)) return true
        return shouldSpeakStored(hasLocal, useGrok)
    }

    fun activePlayback(grok: ReadPlayback, system: ReadPlayback): ReadPlayback = when {
        system.playing && !grok.playing -> system
        grok.articleId != null -> grok
        else -> system
    }

    fun cacheFileName(articleId: String, voice: String, hash: String): String =
        "article-$articleId-${voiceId(voice)}-$hash.mp3"

    fun legacyCacheFileName(articleId: String, hash: String): String = "article-$articleId-$hash.mp3"

    fun mediaStoreName(title: String, voice: String): String {
        val file = articleFileName(title)
        val id = voiceId(voice)
        if (id == GROK_VOICE) return file
        return "${file.removeSuffix(".mp3")} - ${voiceLabel(id)}.mp3"
    }

    fun shouldProbeStoredAudio(audioLabel: String): Boolean =
        audioLabel != "audio ready" && !audioLabel.startsWith("audio failed")

    fun articleDownloadVisible(audioLabel: String): Boolean = audioLabel == "audio ready"

    fun expectedSpeechBytes(durationMs: Long): Long = if (durationMs <= 0L) 0L else durationMs * 8L

    fun cachedArticleName(name: String, articleId: String, voice: String): Boolean {
        if (articleId.isBlank() || !name.endsWith(".mp3")) return false
        val spoken = voiceId(voice)
        val voiced = "article-$articleId-$spoken-"
        if (name.startsWith(voiced)) return true
        if (spoken != GROK_VOICE) return false
        val legacy = "article-$articleId-"
        if (!name.startsWith(legacy)) return false
        val rest = name.removePrefix(legacy).removeSuffix(".mp3")
        return VOICES.none { rest.startsWith("${it.first}-") }
    }

    fun deviceFileCountsAsReady(onDevice: Boolean, audioLabel: String): Boolean =
        onDevice && shouldProbeStoredAudio(audioLabel)

    fun articleGenerationLabel(audioLabel: String, received: Long = 0, expected: Long = 0): String {
        if (!audioLabel.startsWith("preparing")) return ""
        if (expected <= 0L || received <= 0L) return "generating…"
        val pct = ((received * 100) / expected).toInt().coerceIn(0, 99)
        return if (pct > 0) "generating… $pct%" else "generating…"
    }

    fun localAudioPlayable(bytes: Long): Boolean = bytes >= 64L

    fun wordMsFromAudio(audioPos: Long, audioDur: Long, textDur: Long): Long {
        if (audioDur <= 0L || textDur <= 0L) return audioPos.coerceAtLeast(0L)
        return (textDur * audioPos.coerceAtLeast(0L) / audioDur).coerceIn(0L, textDur)
    }

    fun audioMsFromWord(wordPos: Long, audioDur: Long, textDur: Long): Long {
        if (audioDur <= 0L || textDur <= 0L) return wordPos.coerceAtLeast(0L)
        return (audioDur * wordPos.coerceIn(0L, textDur) / textDur).coerceIn(0L, audioDur)
    }

    fun speechSocketUrl(voice: String = GROK_VOICE): String =
        "wss://api.x.ai/v1/tts?language=en&voice=$voice&codec=mp3&sample_rate=24000&bit_rate=64000&speed=1.0&text_normalization=true&optimize_streaming_latency=1"

    fun speechTextFrames(text: String): List<String> {
        val frames = mutableListOf<String>()
        var start = 0
        val source = text
        if (source.isEmpty()) frames += """{"type":"text.delta","delta":""}"""
        while (start < source.length) {
            val end = minOf(start + 4_000, source.length)
            val delta = jsonEscape(source.substring(start, end))
            frames += """{"type":"text.delta","delta":"$delta"}"""
            start = end
        }
        frames += """{"type":"text.done"}"""
        return frames
    }

    fun speechEvent(raw: String): Pair<String, String> {
        val type = jsonField(raw, "type")
        val payload = when (type) {
            "audio.delta" -> jsonField(raw, "delta")
            "error" -> jsonField(raw, "message")
            else -> ""
        }
        return type to payload
    }

    fun shouldStartSpeech(bytes: Int): Boolean = bytes >= SPEECH_START_BYTES

    fun shouldStreamGrowingFile(complete: Boolean): Boolean = !complete

    private fun jsonField(raw: String, name: String): String {
        val key = "\"$name\""
        val at = raw.indexOf(key)
        if (at < 0) return ""
        val colon = raw.indexOf(':', at + key.length)
        if (colon < 0) return ""
        var i = colon + 1
        while (i < raw.length && raw[i].isWhitespace()) i += 1
        if (i >= raw.length || raw[i] != '"') return ""
        val out = StringBuilder()
        i += 1
        while (i < raw.length) {
            val ch = raw[i]
            if (ch == '\\' && i + 1 < raw.length) {
                out.append(raw[i + 1])
                i += 2
                continue
            }
            if (ch == '"') break
            out.append(ch)
            i += 1
        }
        return out.toString()
    }

    internal fun jsonEscape(text: String): String = buildString(text.length) {
        for (ch in text) {
            when {
                ch == '\\' -> append("\\\\")
                ch == '"' -> append("\\\"")
                ch == '\b' -> append("\\b")
                ch == '\u000C' -> append("\\f")
                ch == '\n' -> append("\\n")
                ch == '\r' -> append("\\r")
                ch == '\t' -> append("\\t")
                ch.code < 0x20 -> append("\\u%04x".format(Locale.US, ch.code))
                else -> append(ch)
            }
        }
    }

    fun audioProgressLabel(status: String, done: Int = 0, total: Int = 0, error: String = ""): String {
        val capped = if (total > 0) done.coerceIn(0, total) else done.coerceAtLeast(0)
        return when (status) {
            "failed" -> {
                val reason = WS.replace(error, " ").trim().let { if (it.length > 80) it.take(77) + "…" else it }
                if (reason.isEmpty()) "audio failed" else "audio failed · $reason"
            }
            "ready" -> "audio ready"
            "preparing" -> if (total <= 1) "preparing audio" else "preparing audio $capped of $total"
            "partial" -> if (total > 0 && capped in 1 until total) "audio $capped of $total" else ""
            else -> ""
        }
    }

    fun sorted(articles: List<ReadArticle>): List<ReadArticle> =
        articles.sortedByDescending { it.addedAt }

    fun add(
        articles: List<ReadArticle>,
        article: ReadArticle,
        now: Long,
    ): Pair<List<ReadArticle>, List<String>> {
        val prev = articles.find { it.id == article.id }
        val merged = if (prev == null) {
            article.copy(addedAt = now)
        } else {
            article.copy(
                addedAt = now,
                title = article.title.ifBlank { prev.title },
                publication = article.publication.ifBlank { prev.publication },
                text = article.text.ifBlank { prev.text },
            )
        }
        val next = sorted(listOf(merged) + articles.filterNot { it.id == merged.id })
        if (next.size <= MAX_ARTICLES) return next to emptyList()
        val kept = next.take(MAX_ARTICLES)
        return kept to next.drop(MAX_ARTICLES).map { it.id }
    }

    // Re-processing re-fetches the saved URL through the current pipeline. A
    // longer extraction heals a truncated or footer-only copy; a shorter one
    // (a new teaser or block page) never degrades the saved body.
    fun refreshArticle(prev: ReadArticle, fresh: ReadArticle, now: Long): ReadArticle =
        prev.copy(
            url = fresh.url.ifBlank { prev.url },
            title = fresh.title.ifBlank { prev.title },
            publication = fresh.publication.ifBlank { prev.publication },
            text = if (fresh.text.length >= prev.text.length) fresh.text else prev.text,
            addedAt = now,
        )

    fun remove(articles: List<ReadArticle>, id: String): List<ReadArticle> =
        articles.filterNot { it.id == id }

    fun chunks(text: String): List<ReadChunk> {
        val visible = plainText(text)
        val spans = sentenceSpans(visible)
        if (spans.isEmpty()) return emptyList()
        val count = spans.size
        val words = IntArray(count)
        var total = 0
        for (i in 0 until count) {
            val span = spans[i]
            val w = wordCountRange(visible, span.first, span.second).coerceAtLeast(1)
            words[i] = w
            total += w
        }
        val denom = total.coerceAtLeast(1)
        val dur = durationMs(visible).coerceAtLeast(1L)
        var cursor = 0L
        val out = ArrayList<ReadChunk>(count)
        val lastIdx = count - 1
        for (index in 0 until count) {
            val span = spans[index]
            val slice = if (index == lastIdx) dur - cursor else dur * words[index] / denom
            out.add(ReadChunk(span.first, span.second, cursor, cursor + slice))
            cursor += slice
        }
        return out
    }

    fun chunkIndexAt(chunks: List<ReadChunk>, positionMs: Long): Int {
        if (chunks.isEmpty()) return 0
        val pos = positionMs.coerceAtLeast(0L)
        var lo = 0
        var hi = chunks.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (pos < chunks[mid].endMs) hi = mid else lo = mid + 1
        }
        return if (lo >= chunks.size) chunks.lastIndex else lo
    }

    data class ReadingLine(val topPx: Int, val start: Int)

    fun positionMsAtChar(
        chunks: List<ReadChunk>,
        charIndex: Int,
        totalDurationMs: Long = chunks.lastOrNull()?.endMs ?: 0L,
    ): Long {
        if (chunks.isEmpty()) return 0L
        val maxChar = chunks.last().end
        val index = charIndex.coerceIn(0, maxChar)
        var lo = 0
        var hi = chunks.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (chunks[mid].start <= index) lo = mid + 1 else hi = mid
        }
        val hit = lo - 1
        val row = chunks[if (hit < 0) 0 else hit]
        if (index <= row.start) return row.startMs
        val span = (row.end - row.start).coerceAtLeast(1)
        val into = (index - row.start).coerceIn(0, span)
        val ms = (row.endMs - row.startMs).coerceAtLeast(0L)
        val raw = (row.startMs + ms * into / span).coerceIn(row.startMs, row.endMs.coerceAtLeast(row.startMs))
        return if (totalDurationMs > 0L) raw.coerceAtMost(totalDurationMs) else raw
    }

    fun positionMsAtChar(text: String, charIndex: Int): Long {
        if (text.isEmpty()) return 0L
        val rows = chunks(text)
        if (rows.isEmpty()) return 0L
        return positionMsAtChar(rows, charIndex, rows.last().endMs)
    }

    fun charIndexAtPosition(chunks: List<ReadChunk>, positionMs: Long): Int {
        if (chunks.isEmpty()) return 0
        val row = chunks[chunkIndexAt(chunks, positionMs)]
        val spanMs = (row.endMs - row.startMs).coerceAtLeast(1L)
        val into = (positionMs - row.startMs).coerceIn(0L, spanMs)
        val span = (row.end - row.start).coerceAtLeast(0)
        val index = row.start + (span.toLong() * into / spanMs)
        return index.coerceIn(0L, chunks.last().end.toLong()).toInt()
    }

    fun charIndexAtPosition(text: String, positionMs: Long): Int {
        if (text.isEmpty()) return 0
        val rows = chunks(text)
        if (rows.isEmpty()) return 0
        return charIndexAtPosition(rows, positionMs).coerceIn(0, text.length)
    }

    fun charAtReadingScroll(scrollPx: Int, textTopPx: Int, lines: List<ReadingLine>): Int {
        if (lines.isEmpty()) return 0
        val y = scrollPx - textTopPx
        var lo = 0
        var hi = lines.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (lines[mid].topPx <= y) lo = mid + 1 else hi = mid
        }
        val hit = lo - 1
        return lines[if (hit < 0) 0 else hit].start
    }

    fun scrollForReadingChar(textTopPx: Int, lines: List<ReadingLine>, charIndex: Int): Int {
        if (charIndex <= 0 || lines.isEmpty()) return 0
        var lo = 0
        var hi = lines.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (lines[mid].start <= charIndex) lo = mid + 1 else hi = mid
        }
        val hit = lo - 1
        val line = lines[if (hit < 0) 0 else hit]
        if (line.start <= 0 && charIndex <= 0) return 0
        return (textTopPx + line.topPx).coerceAtLeast(0)
    }

    fun readingMoved(restoredScrollPx: Int, scrollPx: Int, slopPx: Int = 24): Boolean =
        kotlin.math.abs(scrollPx - restoredScrollPx) > slopPx

    fun shouldSaveReading(
        lastSavedAtElapsedMs: Long,
        nowElapsedMs: Long,
        lastSavedPositionMs: Long,
        positionMs: Long,
        userMoved: Boolean,
        force: Boolean,
    ): Boolean {
        if (!userMoved || positionMs == lastSavedPositionMs) return false
        if (force) return true
        return Podcasts.shouldCheckpointPlayback(
            lastSavedAtElapsedMs = lastSavedAtElapsedMs,
            nowElapsedMs = nowElapsedMs,
            lastSavedPositionMs = lastSavedPositionMs,
            positionMs = positionMs,
        )
    }

    fun skip(positionMs: Long, durationMs: Long, deltaMs: Long): Long =
        Podcasts.skip(positionMs, durationMs, deltaMs)

    fun fraction(positionMs: Long, durationMs: Long): Float =
        Podcasts.fraction(positionMs, durationMs)

    fun progressAt(fraction: Float, durationMs: Long): Long =
        Podcasts.progressAt(fraction, 1f, durationMs)

    fun deletedIdsAfterAdd(deletedIds: List<String>, articleId: String, dropped: List<String> = emptyList()): List<String> =
        (deletedIds + dropped).distinct().filter { it != articleId }

    fun deletedAtAfterAdd(
        deletedAt: Map<String, Long>,
        articleId: String,
        dropped: List<String> = emptyList(),
        now: Long = System.currentTimeMillis(),
    ): Map<String, Long> {
        val out = LinkedHashMap(deletedAt)
        out.remove(articleId)
        for (drop in dropped) {
            if (drop.isNotBlank()) out[drop] = maxOf(out[drop] ?: 0L, now)
        }
        return out
    }

    fun restoredIds(backup: ReadBackup): Set<String> {
        val deleted = backup.deletedIds.toSet()
        return backup.articles.map { it.id }.filter { it.isNotBlank() && it !in deleted }.toSet()
    }

    fun mergeBackup(
        a: ReadBackup,
        b: ReadBackup,
        restoredIds: Set<String> = emptySet(),
        preferA: Boolean = true,
    ): ReadBackup {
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

        val candidates = LinkedHashMap<String, ReadArticle>()
        (a.articles + b.articles).forEach { item ->
            if (item.id.isBlank()) return@forEach
            candidates[item.id] = mergeArticle(candidates[item.id], item)
        }

        val articles = LinkedHashMap<String, ReadArticle>()
        val drop = HashSet<String>()
        for ((id, item) in candidates) {
            val delAt = deletedAt[id] ?: 0L
            if (delAt > 0L) {
                if (item.addedAt > delAt) {
                    deletedAt.remove(id)
                    rawLegacy.remove(id)
                    articles[id] = item
                } else {
                    drop += id
                }
                continue
            }
            if (id in rawLegacy && id !in restoredIds) {
                drop += id
                continue
            }
            rawLegacy.remove(id)
            articles[id] = item
        }

        val deletedSet = LinkedHashSet<String>()
        deletedSet += deletedAt.keys
        for (id in rawLegacy) {
            if (id !in articles && id !in restoredIds) deletedSet += id
        }
        drop += deletedSet

        val progress = LinkedHashMap<String, ReadProgress>()
        (a.progress + b.progress).forEach { row ->
            if (row.articleId in drop || row.articleId !in articles) return@forEach
            progress[row.articleId] = mergeProgress(progress[row.articleId], row)
        }
        val newer = if (preferA) a else b
        val older = if (preferA) b else a
        return ReadBackup(
            articles = sorted(articles.values.toList()),
            progress = progress.values.toList(),
            deletedIds = deletedSet.toList(),
            deletedAt = deletedAt,
            speed = newer.speed ?: older.speed,
            voice = newer.voice ?: older.voice,
        )
    }

    private fun mergeArticle(prev: ReadArticle?, item: ReadArticle): ReadArticle {
        if (prev == null) return item
        val text = if (item.text.length >= prev.text.length) item.text else prev.text
        val newer = if (item.addedAt >= prev.addedAt) item else prev
        val older = if (newer === item) prev else item
        return newer.copy(
            title = newer.title.ifBlank { older.title },
            publication = newer.publication.ifBlank { older.publication },
            text = text.ifBlank { older.text },
        )
    }

    private fun mergeProgress(prev: ReadProgress?, row: ReadProgress): ReadProgress {
        if (prev == null) return row
        return when {
            row.updatedAt > prev.updatedAt -> row
            row.updatedAt < prev.updatedAt -> prev
            row.positionMs >= prev.positionMs -> row
            else -> prev
        }
    }

    private fun sentenceSpans(text: String): List<Pair<Int, Int>> {
        if (text.isBlank()) return emptyList()
        val spans = ArrayList<Pair<Int, Int>>()
        var start = 0
        var i = 0
        val len = text.length
        while (i < len) {
            val c = text[i]
            val boundary = c == '\n' ||
                ((c == '.' || c == '!' || c == '?') && (i + 1 >= len || text[i + 1].isWhitespace()))
            if (boundary) {
                val end = if (c == '\n') i else i + 1
                if (hasLetterOrDigit(text, start, end)) {
                    appendSplitLong(text, start, end, spans)
                }
                var next = end
                while (next < len && text[next].isWhitespace()) next++
                start = next
                i = next
                continue
            }
            i++
        }
        if (start < len && hasLetterOrDigit(text, start, len)) {
            appendSplitLong(text, start, len, spans)
        }
        return spans
    }

    private fun appendSplitLong(text: String, rawStart: Int, end: Int, out: MutableList<Pair<Int, Int>>) {
        var start = rawStart
        while (end - start > 240) {
            var cut = -1
            var j = start + 240
            val minPos = start + 41
            while (j >= minPos) {
                if (text[j] == ' ') {
                    cut = j - start
                    break
                }
                j--
            }
            val mid = start + if (cut > 40) cut else 240
            out.add(start to mid)
            start = mid
        }
        out.add(start to end)
    }
}
