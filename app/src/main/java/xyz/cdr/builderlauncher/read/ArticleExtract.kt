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

    private val META = Regex("""<meta\b[^>]*>""", RegexOption.IGNORE_CASE)
    private val DROP = Regex(
        """<(script|style|nav|header|footer|aside|form|noscript|svg|iframe|button)\b[^>]*>[\s\S]*?</\1>""",
        RegexOption.IGNORE_CASE,
    )
    private val BR = Regex("""<br\s*/?>""", RegexOption.IGNORE_CASE)
    private val BLOCK = Regex("""</(p|div|h[1-6]|li|blockquote|tr|section|article|figcaption)>""", RegexOption.IGNORE_CASE)
    private val TAGS = Regex("""<[^>]+>""")

    fun extract(html: String, pageUrl: String): Article? {
        val title = meta(html, "og:title")
            ?: meta(html, "twitter:title")
            ?: elementText(html, "title")
            ?: ""
        val publication = meta(html, "og:site_name")
            ?: meta(html, "application-name")
            ?: meta(html, "publisher")
            ?: Reads.publicationFromUrl(pageUrl)
        val substack = substackPost(html)
        if (substack != null) {
            val bodyText = plain(substack.bodyHtml).take(Reads.MAX_TEXT)
            if (bodyText.length >= 40) {
                return Article(
                    title = substack.title.ifBlank { title.ifBlank { bodyText.lineSequence().first() } }.trim().take(180),
                    publication = substack.publication.ifBlank { publication.ifBlank { Reads.publicationFromUrl(pageUrl) } },
                    text = bodyText,
                    paywalled = substack.paywalled,
                )
            }
        }
        val region = elementInner(html, "article")
            ?: elementInner(html, "main")
            ?: elementInner(html, "body")
            ?: html
        var text = plain(region).take(Reads.MAX_TEXT)
        var ldHeadline = ""
        var ldPublisher = ""
        val ld = jsonLdArticle(html)
        if (ld != null) {
            val ldText = plain(ld.body).take(Reads.MAX_TEXT)
            if (ldText.length > text.length) {
                text = ldText
                ldHeadline = ld.headline
                ldPublisher = ld.publisher
            }
        }
        if (text.length < 40) return null
        return Article(
            title = title.ifBlank { ldHeadline.ifBlank { text.lineSequence().first() } }.trim().take(180),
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
    private val HREF_ATTR = Regex("""href=["']([^"']+)["']""", RegexOption.IGNORE_CASE)

    fun ampUrl(html: String, pageUrl: String): String? {
        val tag = AMP_LINK.find(html)?.value ?: return null
        val href = HREF_ATTR.find(tag)?.groupValues?.get(1) ?: return null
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

    private fun clean(raw: String): String = decode(raw).replace(Regex("""\s+"""), " ").trim()

    fun substackPost(html: String): SubstackPost? {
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
        val body = text.lowercase(Locale.ROOT)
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
        val body = text.lowercase(Locale.ROOT)
        val page = html.lowercase(Locale.ROOT)
        // A paywall sales pitch can run past 250 words; phrases in the opening
        // lines are a teaser signal at any length.
        val opening = body.take(600)
        if (PAYWALL_PHRASES.any { opening.contains(it) }) return true
        if (Reads.wordCount(text) >= 250) return false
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

    private fun meta(html: String, key: String): String? {
        for (match in META.findAll(html)) {
            val tag = match.value
            val name = attr(tag, "property") ?: attr(tag, "name") ?: continue
            if (!name.equals(key, ignoreCase = true)) continue
            val content = attr(tag, "content")?.let(::decode)?.trim().orEmpty()
            if (content.isNotEmpty()) return content
        }
        return null
    }

    private fun elementText(html: String, tag: String): String? =
        elementInner(html, tag)?.let(::plain)?.ifBlank { null }

    private fun elementInner(html: String, tag: String): String? {
        val re = Regex("""<$tag\b[^>]*>([\s\S]*?)</$tag>""", RegexOption.IGNORE_CASE)
        return re.find(html)?.groupValues?.get(1)
    }

    private fun attr(tag: String, name: String): String? {
        val re = Regex("""\b${Regex.escape(name)}\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)
        val match = re.find(tag) ?: return null
        return match.groupValues[1].ifEmpty { match.groupValues[2] }
    }

    private fun plain(html: String): String {
        var body = DROP.replace(html, " ")
        body = BR.replace(body, "\n")
        body = BLOCK.replace(body, "\n")
        body = TAGS.replace(body, " ")
        return decode(body)
            .lines()
            .map { it.replace(Regex("""\s+"""), " ").trim() }
            .filter { it.isNotEmpty() }
            .joinToString("\n")
    }

    internal fun decode(raw: String): String {
        val named = raw
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
        return Regex("""&#(x?[0-9a-fA-F]+);""").replace(named) { match ->
            val token = match.groupValues[1]
            val code = if (token.startsWith("x", ignoreCase = true)) {
                token.drop(1).toIntOrNull(16)
            } else {
                token.toIntOrNull()
            }
            if (code == null || code !in 1..0x10FFFF) match.value else String(Character.toChars(code))
        }
    }
}
