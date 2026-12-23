package xyz.cdr.builderlauncher.read

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.Locale

object ArticleExtract {
    data class Article(val title: String, val publication: String, val text: String, val paywalled: Boolean = false)

    private val WS = Regex("""\s+""")
    private val ATTR_PROPERTY = Regex("""\bproperty\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_NAME = Regex("""\bname\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_CONTENT = Regex("""\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_SRC = Regex("""\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_DATA_SRC = Regex("""\bdata-src\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_DATA_LAZY_SRC = Regex("""\bdata-lazy-src\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_DATA_ORIGINAL = Regex("""\bdata-original\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_SRCSET = Regex("""\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_DATA_SRCSET = Regex("""\bdata-srcset\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_ALT = Regex("""\balt\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_WIDTH = Regex("""\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ATTR_HEIGHT = Regex("""\bheight\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
    private val ICON_OR_TRACKER_URL = Regex("""\.svg(?:[?#]|$)|/(?:pixel|spacer|blank|1x1)\b""", RegexOption.IGNORE_CASE)

    fun extract(html: String, pageUrl: String): Article? {
        val metas = collectMetas(html)
        val title = metas["og:title"]
            ?: metas["twitter:title"]
            ?: elementText(html, "title")
            ?: ""
        val publication = metas["og:site_name"]
            ?: metas["application-name"]
            ?: metas["publisher"]
            ?: Reads.publicationFromUrl(pageUrl)
        val substack = substackPost(html)
        if (substack != null) {
            val bodyText = plain(substack.bodyHtml, Reads.MAX_TEXT, pageUrl)
            val visibleSubstack = Reads.plainText(bodyText)
            if (visibleSubstack.length >= 40) {
                return Article(
                    title = substack.title.ifBlank { title.ifBlank { visibleSubstack.lineSequence().first() } }.trim().take(180),
                    publication = substack.publication.ifBlank { publication.ifBlank { Reads.publicationFromUrl(pageUrl) } },
                    text = bodyText,
                    paywalled = substack.paywalled,
                )
            }
        }
        val layout = stripMarkupNoise(html)
        val region = elementInner(layout, "article")
            ?: elementInner(layout, "main")
            ?: elementInner(layout, "body")
            ?: layout
        var text = plain(region, Reads.MAX_TEXT, pageUrl)
        var ldHeadline = ""
        var ldPublisher = ""
        val ld = jsonLdArticle(html)
        if (ld != null) {
            val ldText = plain(ld.body, Reads.MAX_TEXT)
            if (ldText.length > Reads.plainText(text).length) {
                text = ldText
                ldHeadline = ld.headline
                ldPublisher = ld.publisher
            }
        }
        val visible = Reads.plainText(text)
        if (visible.length < 40) return null
        return Article(
            title = title.ifBlank { ldHeadline.ifBlank { visible.lineSequence().first() } }.trim().take(180),
            publication = publication.ifBlank { ldPublisher.ifBlank { Reads.publicationFromUrl(pageUrl) } },
            text = text,
        )
    }

    // Many sites embed the full article in a schema.org JSON-LD island even
    // when the visible DOM is a teaser. Pick the longest articleBody.
    data class JsonLdArticle(val body: String, val headline: String, val publisher: String)

    private val LD_JSON = Regex(
        """<script[^>]*application/ld\+json[^>]*>([\s\S]*?)</script>""",
        RegexOption.IGNORE_CASE,
    )
    private val LD_TYPE = Regex("Article|BlogPosting")

    fun jsonLdArticle(html: String): JsonLdArticle? {
        if (indexOfAsciiIgnoreCase(html, "ld+json", 0) < 0) return null
        var best: JsonLdArticle? = null
        fun visit(node: JsonElement) {
            when (node) {
                is JsonArray -> node.forEach { visit(it) }
                is JsonObject -> {
                    val typeEl = node["@type"]
                    val type = when (typeEl) {
                        is JsonArray -> typeEl.joinToString(" ") { it.jsonPrimitive.contentOrNull ?: "" }
                        else -> typeEl?.jsonPrimitive?.contentOrNull ?: ""
                    }
                    val body = node["articleBody"]?.jsonPrimitive?.contentOrNull
                    if (LD_TYPE.containsMatchIn(type) && !body.isNullOrBlank()) {
                        val current = best
                        if (current == null || body.length > current.body.length) {
                            val publisher = (node["publisher"] as? JsonObject)
                                ?.get("name")?.jsonPrimitive?.contentOrNull ?: ""
                            best = JsonLdArticle(
                                body = body,
                                headline = node["headline"]?.jsonPrimitive?.contentOrNull ?: "",
                                publisher = publisher,
                            )
                        }
                    }
                    node["@graph"]?.let { visit(it) }
                }
                else -> {}
            }
        }
        for (match in LD_JSON.findAll(html)) {
            runCatching { visit(Json.parseToJsonElement(match.groupValues[1])) }
        }
        return best
    }

    // Some publishers keep a free AMP copy; the page advertises it itself.
    private val AMP_LINK = Regex("""<link[^>]*rel=["']amphtml["'][^>]*>""", RegexOption.IGNORE_CASE)
    private val HREF_ATTR = Regex("""\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)

    fun ampUrl(html: String, pageUrl: String): String? {
        val tag = AMP_LINK.find(html)?.value ?: return null
        val href = attr(tag, HREF_ATTR) ?: return null
        return runCatching {
            val uri = java.net.URI(pageUrl).resolve(href)
            if (uri.scheme == "http" || uri.scheme == "https") uri.toString() else null
        }.getOrNull()
    }

    // Substack serves non-browser clients a JavaScript shell whose only visible
    // text is the footer. The whole post sits in a JSON island instead.
    private val SUBSTACK_PRELOADS = Regex(
        """<script[^>]*id=["']preloads-json["'][^>]*>([\s\S]*?)</script>""",
        RegexOption.IGNORE_CASE,
    )

    data class SubstackPost(val title: String, val publication: String, val bodyHtml: String, val paywalled: Boolean)

    private fun clean(raw: String): String = WS.replace(decode(raw), " ").trim()

    fun substackPost(html: String): SubstackPost? {
        if (indexOfAsciiIgnoreCase(html, "preloads-json", 0) < 0) return null
        val match = SUBSTACK_PRELOADS.find(html) ?: return null
        val data = runCatching { Json.parseToJsonElement(match.groupValues[1]).jsonObject }.getOrNull() ?: return null
        val post = data["post"]?.jsonObject ?: return null
        val bodyHtml = post["body_html"]?.jsonPrimitive?.contentOrNull ?: return null
        if (bodyHtml.isBlank()) return null
        val pubName = data["pub"]?.jsonObject?.get("name")?.jsonPrimitive?.contentOrNull ?: ""
        val audience = post["audience"]?.jsonPrimitive?.contentOrNull ?: ""
        return SubstackPost(
            title = clean(post["title"]?.jsonPrimitive?.contentOrNull ?: ""),
            publication = clean(pubName),
            bodyHtml = bodyHtml,
            paywalled = audience.isNotEmpty() && audience != "everyone",
        )
    }

    private val BLOCK_TITLE_START = Regex(
        """^(?:404|403|error|not found|access denied|attention required|just a moment|please hold a moment|wayback machine|client challenge|security verification)\b""",
        RegexOption.IGNORE_CASE,
    )
    private val BLOCK_TITLE_ANY = Regex(
        """\b(?:not found|page not found|access denied|access has been blocked)\b""",
        RegexOption.IGNORE_CASE,
    )
    private val BLOCK_HEAD = Regex("""cf-chl|challenge-platform|px-captcha|please enable js""", RegexOption.IGNORE_CASE)
    private val BLOCK_PHRASES = listOf(
        "please enable js",
        "enable javascript",
        "access denied",
        "access has been blocked",
        "just a moment",
        "please hold a moment",
        "attention required",
        "verify you are human",
        "are you a robot",
        "checking your browser",
        "confirming your site connection",
        "checking if the site connection is secure",
        "captcha",
        "page not found",
        "404 not found",
        "a required part of this site",
        "disable any ad blockers",
    )

    fun looksBlocked(html: String, text: String, title: String = ""): Boolean {
        if (BLOCK_TITLE_START.containsMatchIn(title) || BLOCK_TITLE_ANY.containsMatchIn(title)) return true
        val body = Reads.plainText(text).lowercase(Locale.ROOT)
        if (body.length < 400 && BLOCK_PHRASES.any { body.contains(it) }) return true
        return BLOCK_HEAD.containsMatchIn(html.take(4000))
    }

    private val PAYWALL_PHRASES = listOf(
        "subscribe to continue",
        "subscribe to read",
        "subscribe to keep reading",
        "subscribe to unlock",
        "already a subscriber",
        "sign in to continue reading",
        "sign in to read this",
        "this article is for subscribers",
        "this content is for subscribers",
        "for subscribers only",
        "exclusive to subscribers",
        "subscription required",
        "continue reading with a subscription",
        "to continue reading, subscribe",
        "reached your article limit",
        "reached your limit of",
        "create an account to continue reading",
    )

    fun looksPaywalled(html: String, text: String): Boolean {
        val visible = Reads.plainText(text)
        val body = visible.lowercase(Locale.ROOT)
        val page = html.lowercase(Locale.ROOT)
        // A paywall sales pitch can run past 250 words; phrases in the opening
        // lines are a teaser signal at any length.
        val opening = body.take(600)
        if (PAYWALL_PHRASES.any { opening.contains(it) }) return true
        if (Reads.wordCount(visible) >= 250) return false
        return PAYWALL_PHRASES.any { body.contains(it) || page.contains(it) }
    }

    private val WAYBACK_TOOLBAR = Regex(
        """<!--\s*BEGIN WAYBACK TOOLBAR INSERT\s*-->[\s\S]*?<!--\s*END WAYBACK TOOLBAR INSERT\s*-->""",
        RegexOption.IGNORE_CASE,
    )
    private val WAYBACK_IPP = Regex(
        """<div\b[^>]*\bid=["']wm-ipp-base["'][^>]*>[\s\S]*?</div>""",
        RegexOption.IGNORE_CASE,
    )

    fun stripArchiveChrome(html: String): String =
        WAYBACK_IPP.replace(WAYBACK_TOOLBAR.replace(html, " "), " ")

    private fun indexOfAsciiIgnoreCase(haystack: String, lowerNeedle: String, fromIndex: Int): Int {
        val hLen = haystack.length
        val nLen = lowerNeedle.length
        if (nLen == 0) return fromIndex
        val limit = hLen - nLen
        if (fromIndex > limit) return -1
        val firstLower = lowerNeedle[0]
        val firstUpper = if (firstLower in 'a'..'z') (firstLower.code - 32).toChar() else firstLower
        var i = fromIndex
        while (i <= limit) {
            val ch = haystack[i]
            if (ch == firstLower || ch == firstUpper) {
                var matched = true
                for (j in 1 until nLen) {
                    val hc = haystack[i + j]
                    val nc = lowerNeedle[j]
                    if (hc != nc && (hc !in 'A'..'Z' || (hc.code + 32).toChar() != nc)) {
                        matched = false
                        break
                    }
                }
                if (matched) return i
            }
            i++
        }
        return -1
    }

    private fun collectMetas(html: String): Map<String, String> {
        val out = HashMap<String, String>(8)
        val len = html.length
        var search = 0
        while (search < len) {
            val start = indexOfAsciiIgnoreCase(html, "<meta", search)
            if (start < 0) break
            val after = start + 5
            if (after < len) {
                val boundary = html[after]
                if (boundary.isLetterOrDigit() || boundary == '_' || boundary == '-') {
                    search = after
                    continue
                }
            }
            val gt = html.indexOf('>', after)
            if (gt < 0) break
            val tag = html.substring(start, gt + 1)
            val name = attr(tag, ATTR_PROPERTY) ?: attr(tag, ATTR_NAME)
            if (name != null) {
                val key = name.lowercase(Locale.ROOT)
                if (key !in out) {
                    val content = attr(tag, ATTR_CONTENT)?.let(::decode)?.trim().orEmpty()
                    if (content.isNotEmpty()) out[key] = content
                }
            }
            search = gt + 1
        }
        return out
    }

    private fun elementText(html: String, tag: String): String? =
        elementInner(html, tag)?.let(::plain)?.ifBlank { null }

    private fun elementInner(html: String, tag: String): String? {
        val lowerTag = tag.lowercase(Locale.ROOT)
        val openNeedle = "<$lowerTag"
        val closeNeedle = "</$lowerTag>"
        val len = html.length
        var search = 0
        while (search < len) {
            val start = indexOfAsciiIgnoreCase(html, openNeedle, search)
            if (start < 0) return null
            val afterName = start + openNeedle.length
            if (afterName < len) {
                val boundary = html[afterName]
                if (boundary.isLetterOrDigit() || boundary == '_' || boundary == '-') {
                    search = afterName
                    continue
                }
            }
            val gt = html.indexOf('>', afterName)
            if (gt < 0) return null
            val close = indexOfAsciiIgnoreCase(html, closeNeedle, gt + 1)
            if (close < 0) return null
            return html.substring(gt + 1, close)
        }
        return null
    }

    private val HTML_COMMENT = Regex("""<!--[\s\S]*?-->""")
    private val MARKUP_NOISE_BLOCK = Regex("""<(style|script|noscript|template)\b[^>]*>[\s\S]*?</\1\s*>""", RegexOption.IGNORE_CASE)

    private fun stripMarkupNoise(html: String): String {
        val noComments = HTML_COMMENT.replace(html, " ")
        return MARKUP_NOISE_BLOCK.replace(noComments, " ")
    }

    private fun attr(tag: String, pattern: Regex): String? {
        val match = pattern.find(tag) ?: return null
        return match.groupValues[1].ifEmpty { match.groupValues[2] }
    }

    private fun pickSrcsetUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        var bestUrl: String? = null
        var bestW = -1
        for (part in decode(raw).split(',')) {
            val trimmed = part.trim()
            if (trimmed.isEmpty()) continue
            val pieces = trimmed.split(WS)
            val url = pieces.firstOrNull()?.takeIf { it.isNotEmpty() } ?: continue
            val desc = pieces.getOrNull(1) ?: ""
            val w = if (desc.endsWith("w")) desc.dropLast(1).toIntOrNull() ?: 0 else 0
            if (bestUrl == null || (w > bestW && w <= 1600)) {
                bestUrl = url
                bestW = w
            }
        }
        return bestUrl
    }

    private fun isTinyOrIconImage(tag: String, url: String): Boolean {
        val w = attr(tag, ATTR_WIDTH)?.trim()?.toIntOrNull()
        val h = attr(tag, ATTR_HEIGHT)?.trim()?.toIntOrNull()
        if ((w != null && w in 1..24) || (h != null && h in 1..24)) return true
        return ICON_OR_TRACKER_URL.containsMatchIn(url)
    }

    private fun plain(html: String, maxChars: Int = Int.MAX_VALUE, baseUrl: String? = null): String {
        val len = html.length
        val out = StringBuilder(minOf(len, minOf(maxChars, 65_536)))
        var lineStarted = false
        var pendingSpace = false
        var hasLine = false
        var lastImgUrl: String? = null
        var imgCount = 0
        var i = 0
        while (i < len && out.length < maxChars) {
            val c = html[i]
            if (c == '<') {
                val gt = html.indexOf('>', i + 1)
                if (gt > i) {
                    var p = i + 1
                    val closing = p < gt && html[p] == '/'
                    if (closing) p++
                    val nameStart = p
                    while (p < gt && html[p].isLetterOrDigit()) p++
                    val nameLen = p - nameStart
                    if (!closing) {
                        val dropTag = matchDropTag(html, nameStart, nameLen)
                        if (dropTag != null) {
                            val closeEnd = indexOfAsciiIgnoreCase(html, "</$dropTag>", gt + 1)
                            if (closeEnd >= 0) {
                                if (lineStarted) pendingSpace = true
                                i = closeEnd + dropTag.length + 3
                                continue
                            }
                        }
                        if (baseUrl != null &&
                            nameLen == 1 &&
                            (html[nameStart] == 'a' || html[nameStart] == 'A') &&
                            html[gt - 1] != '/'
                        ) {
                            val closeAnchor = indexOfAsciiIgnoreCase(html, "</a>", gt + 1)
                            if (closeAnchor >= 0) {
                                val tag = html.substring(i, gt + 1)
                                val href = attr(tag, HREF_ATTR)
                                val resolved = href?.let { Reads.resolveArticleLink(it, baseUrl) }
                                if (resolved != null) {
                                    val inner = html.substring(gt + 1, closeAnchor)
                                    val label = WS.replace(plain(inner, maxChars = 400, baseUrl = null), " ")
                                        .replace('[', '(')
                                        .replace(']', ')')
                                        .trim()
                                    if (label.isNotEmpty() && label.any { it.isLetterOrDigit() }) {
                                        val token = "[$label]($resolved)"
                                        if (!lineStarted) {
                                            if (hasLine) {
                                                if (out.length >= maxChars) break
                                                out.append('\n')
                                            }
                                            hasLine = true
                                            lineStarted = true
                                        } else if (pendingSpace) {
                                            if (out.length >= maxChars) break
                                            out.append(' ')
                                        }
                                        pendingSpace = false
                                        if (out.length + token.length <= maxChars) {
                                            out.append(token)
                                        } else {
                                            val rem = maxChars - out.length
                                            if (rem > 0) out.append(label.take(rem))
                                        }
                                        i = closeAnchor + 4
                                        continue
                                    }
                                }
                            }
                        }
                        if (baseUrl != null &&
                            imgCount < 40 &&
                            nameLen == 3 &&
                            html.regionMatches(nameStart, "img", 0, 3, ignoreCase = true)
                        ) {
                            val tag = html.substring(i, gt + 1)
                            val rawSrc = attr(tag, ATTR_SRC)
                                ?: attr(tag, ATTR_DATA_SRC)
                                ?: attr(tag, ATTR_DATA_LAZY_SRC)
                                ?: attr(tag, ATTR_DATA_ORIGINAL)
                                ?: pickSrcsetUrl(attr(tag, ATTR_SRCSET) ?: attr(tag, ATTR_DATA_SRCSET))
                            val resolved = rawSrc?.let { Reads.resolveArticleLink(it, baseUrl) }
                            if (resolved != null && resolved != lastImgUrl && !isTinyOrIconImage(tag, resolved)) {
                                val alt = WS.replace(decode(attr(tag, ATTR_ALT) ?: ""), " ")
                                    .replace('[', '(')
                                    .replace(']', ')')
                                    .trim()
                                    .take(160)
                                val token = "![$alt]($resolved)"
                                if (hasLine && out.length < maxChars) out.append('\n')
                                if (out.length + token.length <= maxChars) {
                                    out.append(token)
                                    hasLine = true
                                    lineStarted = false
                                    pendingSpace = false
                                    lastImgUrl = resolved
                                    imgCount++
                                }
                            }
                            i = gt + 1
                            continue
                        }
                        if (nameLen == 2 && html.regionMatches(nameStart, "br", 0, 2, ignoreCase = true)) {
                            lineStarted = false
                            pendingSpace = false
                        } else if (lineStarted) {
                            pendingSpace = true
                        }
                    } else if (isBlockEndTag(html, nameStart, nameLen)) {
                        lineStarted = false
                        pendingSpace = false
                    } else if (lineStarted) {
                        pendingSpace = true
                    }
                    i = gt + 1
                    continue
                }
            }
            if (c == '&') {
                val semi = findEntityEnd(html, i, len)
                if (semi > i) {
                    val codePoint = decodeEntityCodePoint(html, i + 1, semi)
                    if (codePoint > 0) {
                        if (codePoint == ' '.code || codePoint == '\t'.code) {
                            if (lineStarted) pendingSpace = true
                        } else if (codePoint == '\n'.code || codePoint == '\r'.code) {
                            lineStarted = false
                            pendingSpace = false
                        } else {
                            if (!lineStarted) {
                                if (hasLine) {
                                    if (out.length >= maxChars) break
                                    out.append('\n')
                                }
                                hasLine = true
                                lineStarted = true
                            } else if (pendingSpace) {
                                if (out.length >= maxChars) break
                                out.append(' ')
                            }
                            pendingSpace = false
                            if (out.length >= maxChars) break
                            if (codePoint <= 0xFFFF) {
                                out.append(codePoint.toChar())
                            } else {
                                val pair = Character.toChars(codePoint)
                                for (dc in pair) {
                                    if (out.length < maxChars) out.append(dc)
                                }
                            }
                        }
                        i = semi + 1
                        continue
                    }
                }
            }
            if (c == '\n' || c == '\r') {
                if (c == '\r' && i + 1 < len && html[i + 1] == '\n') i++
                lineStarted = false
                pendingSpace = false
            } else if (c == ' ' || c == '\t' || (c > '\u007F' && c.isWhitespace()) || c < ' ') {
                if (lineStarted) pendingSpace = true
            } else {
                if (!lineStarted) {
                    if (hasLine) {
                        if (out.length >= maxChars) break
                        out.append('\n')
                    }
                    hasLine = true
                    lineStarted = true
                } else if (pendingSpace) {
                    if (out.length >= maxChars) break
                    out.append(' ')
                }
                pendingSpace = false
                if (out.length >= maxChars) break
                out.append(c)
            }
            i++
        }
        return out.toString()
    }

    private fun matchDropTag(s: String, start: Int, len: Int): String? = when (len) {
        3 -> when {
            s.regionMatches(start, "nav", 0, 3, ignoreCase = true) -> "nav"
            s.regionMatches(start, "svg", 0, 3, ignoreCase = true) -> "svg"
            else -> null
        }
        4 -> if (s.regionMatches(start, "form", 0, 4, ignoreCase = true)) "form" else null
        5 -> when {
            s.regionMatches(start, "style", 0, 5, ignoreCase = true) -> "style"
            s.regionMatches(start, "aside", 0, 5, ignoreCase = true) -> "aside"
            else -> null
        }
        6 -> when {
            s.regionMatches(start, "script", 0, 6, ignoreCase = true) -> "script"
            s.regionMatches(start, "header", 0, 6, ignoreCase = true) -> "header"
            s.regionMatches(start, "footer", 0, 6, ignoreCase = true) -> "footer"
            s.regionMatches(start, "iframe", 0, 6, ignoreCase = true) -> "iframe"
            s.regionMatches(start, "button", 0, 6, ignoreCase = true) -> "button"
            else -> null
        }
        8 -> if (s.regionMatches(start, "noscript", 0, 8, ignoreCase = true)) "noscript" else null
        else -> null
    }

    private fun isBlockEndTag(s: String, start: Int, len: Int): Boolean = when (len) {
        1 -> s[start] == 'p' || s[start] == 'P'
        2 -> s.regionMatches(start, "li", 0, 2, ignoreCase = true) ||
            s.regionMatches(start, "tr", 0, 2, ignoreCase = true) ||
            ((s[start] == 'h' || s[start] == 'H') && s[start + 1] in '1'..'6')
        3 -> s.regionMatches(start, "div", 0, 3, ignoreCase = true)
        7 -> s.regionMatches(start, "section", 0, 7, ignoreCase = true) ||
            s.regionMatches(start, "article", 0, 7, ignoreCase = true)
        10 -> s.regionMatches(start, "blockquote", 0, 10, ignoreCase = true) ||
            s.regionMatches(start, "figcaption", 0, 10, ignoreCase = true)
        else -> false
    }

    private fun findEntityEnd(s: String, ampIdx: Int, len: Int): Int {
        val max = minOf(len, ampIdx + 12)
        var j = ampIdx + 1
        while (j < max) {
            val ch = s[j]
            if (ch == ';') return j
            if (ch == '&' || ch == '<' || ch.isWhitespace()) return -1
            j++
        }
        return -1
    }

    private fun decodeEntityCodePoint(s: String, start: Int, end: Int): Int {
        val n = end - start
        if (n <= 0) return -1
        if (s[start] == '#') {
            if (n < 2) return -1
            val code = if (s[start + 1] == 'x' || s[start + 1] == 'X') {
                parseIntRange(s, start + 2, end, 16)
            } else {
                parseIntRange(s, start + 1, end, 10)
            }
            return if (code != null && code in 1..0x10FFFF) code else -1
        }
        return when {
            n == 4 && s.regionMatches(start, "nbsp", 0, 4) -> ' '.code
            n == 3 && s.regionMatches(start, "amp", 0, 3) -> '&'.code
            n == 2 && s.regionMatches(start, "lt", 0, 2) -> '<'.code
            n == 2 && s.regionMatches(start, "gt", 0, 2) -> '>'.code
            n == 4 && s.regionMatches(start, "quot", 0, 4) -> '"'.code
            n == 4 && s.regionMatches(start, "apos", 0, 4) -> '\''.code
            else -> -1
        }
    }

    private fun parseIntRange(s: String, start: Int, end: Int, radix: Int): Int? {
        if (start >= end) return null
        var acc = 0
        var i = start
        while (i < end) {
            val d = Character.digit(s[i], radix)
            if (d < 0) return null
            acc = acc * radix + d
            if (acc > 0x10FFFF) return null
            i++
        }
        return acc
    }

    internal fun decode(raw: String): String {
        val firstAmp = raw.indexOf('&')
        if (firstAmp < 0) return raw
        val len = raw.length
        val out = StringBuilder(len)
        out.append(raw, 0, firstAmp)
        var i = firstAmp
        while (i < len) {
            val c = raw[i]
            if (c == '&') {
                val semi = findEntityEnd(raw, i, len)
                if (semi > i) {
                    val cp = decodeEntityCodePoint(raw, i + 1, semi)
                    if (cp > 0) {
                        if (cp <= 0xFFFF) out.append(cp.toChar()) else out.append(Character.toChars(cp))
                        i = semi + 1
                        continue
                    }
                }
            }
            out.append(c)
            i++
        }
        return out.toString()
    }
}
