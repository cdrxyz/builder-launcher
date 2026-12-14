package xyz.cdr.builderlauncher.podcasts

import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element
import org.w3c.dom.Node
import org.xml.sax.InputSource
import java.io.StringReader

object PodcastRss {
    fun parse(xml: String, feedUrl: String): PodcastFeed? {
        val doc = document(xml) ?: return null
        val channel = first(doc.documentElement, "channel") ?: return null
        val title = text(channel, "title").ifBlank { return null }
        val author = text(channel, "itunes:author").ifBlank { text(channel, "author") }
        val images = children(channel, "image")
        val itunesImage = images.firstOrNull { attr(it, "href").isNotBlank() }
        val rssImage = images.firstOrNull { !it.tagName.contains(':') && text(it, "url").isNotBlank() }
            ?: images.firstOrNull { !it.tagName.contains(':') }
        val artwork = attr(itunesImage, "href").ifBlank { text(rssImage, "url") }
        val show = PodcastShow(
            feedUrl = feedUrl,
            title = title,
            author = author,
            artworkUrl = artwork,
        )
        val items = children(channel, "item").mapNotNull { item ->
            var enclosureUrl = ""
            var link = ""
            var guid = ""
            var epTitle = ""
            var pubDateRaw = ""
            var durationRaw = ""
            var encoded = ""
            var itunesSummary = ""
            var summary = ""
            var description = ""
            val kids = item.childNodes
            for (i in 0 until kids.length) {
                val n = kids.item(i) as? Element ?: continue
                val tag = n.tagName
                val loc = localName(tag)
                when {
                    enclosureUrl.isEmpty() && loc == "enclosure" -> {
                        enclosureUrl = attr(n, "url")
                    }
                    link.isEmpty() && loc == "link" -> {
                        link = n.textContent.trim()
                    }
                    guid.isEmpty() && loc == "guid" -> {
                        guid = n.textContent.trim()
                    }
                    epTitle.isEmpty() && loc == "title" -> {
                        epTitle = n.textContent.trim()
                    }
                    pubDateRaw.isEmpty() && loc == "pubdate" -> {
                        pubDateRaw = n.textContent.trim()
                    }
                    durationRaw.isEmpty() && (tag.equals("itunes:duration", ignoreCase = true) || loc == "duration") -> {
                        durationRaw = n.textContent.trim()
                    }
                    encoded.isEmpty() && (tag.equals("content:encoded", ignoreCase = true) || loc == "encoded") -> {
                        encoded = n.textContent.trim()
                    }
                    tag.equals("itunes:summary", ignoreCase = true) && itunesSummary.isEmpty() -> {
                        itunesSummary = n.textContent.trim()
                    }
                    summary.isEmpty() && loc == "summary" -> {
                        summary = n.textContent.trim()
                    }
                    description.isEmpty() && loc == "description" -> {
                        description = n.textContent.trim()
                    }
                }
            }
            val url = enclosureUrl.ifBlank { link }
            if (url.isBlank()) return@mapNotNull null
            val resolvedGuid = guid.ifBlank { url }
            PodcastEpisode(
                id = resolvedGuid,
                showId = feedUrl,
                title = epTitle.ifBlank { "untitled" },
                pubDate = parsePubDate(pubDateRaw),
                durationMs = Podcasts.parseDuration(durationRaw),
                enclosureUrl = url,
                description = Podcasts.pickNotes(
                    encoded = encoded,
                    summary = itunesSummary.ifBlank { summary },
                    description = description,
                ),
            )
        }
        if (items.isEmpty() && title.isBlank()) return null
        if (items.isEmpty() && children(channel, "item").isEmpty()) {
            // channel with no items is still a valid empty show
        }
        return PodcastFeed(show, items)
    }

    internal fun document(xml: String) = runCatching {
        val factory = DocumentBuilderFactory.newInstance()
        factory.isNamespaceAware = false
        factory.isExpandEntityReferences = false
        runCatching { factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
        val builder = factory.newDocumentBuilder()
        builder.setEntityResolver { _, _ -> InputSource(StringReader("")) }
        builder.parse(InputSource(StringReader(xml)))
    }.getOrNull()

    internal fun first(parent: Node?, name: String): Element? {
        if (parent == null) return null
        val kids = parent.childNodes
        val targetLocal = localName(name)
        var localFallback: Element? = null
        for (i in 0 until kids.length) {
            val n = kids.item(i)
            if (n is Element) {
                if (n.tagName.equals(name, ignoreCase = true)) return n
                if (localFallback == null && local(n) == targetLocal) localFallback = n
            }
        }
        return localFallback
    }

    internal fun children(parent: Node, name: String): List<Element> {
        val out = mutableListOf<Element>()
        val kids = parent.childNodes
        for (i in 0 until kids.length) {
            val n = kids.item(i)
            if (n is Element && local(n) == localName(name)) out += n
        }
        return out
    }

    internal fun text(parent: Node?, name: String): String {
        val el = first(parent, name) ?: return ""
        return el.textContent.trim()
    }

    internal fun text(el: Element?): String = el?.textContent?.trim().orEmpty()

    internal fun attr(el: Element?, name: String): String = el?.getAttribute(name)?.trim().orEmpty()

    private fun local(el: Element): String {
        val tag = el.tagName
        return localName(tag)
    }

    private fun localName(name: String): String {
        val i = name.indexOf(':')
        return if (i >= 0) name.substring(i + 1).lowercase() else name.lowercase()
    }

    private val GMT = TimeZone.getTimeZone("GMT")
    private val PUB_DATE_FORMATS = ThreadLocal.withInitial {
        arrayOf(
            SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss Z", Locale.US),
            SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss z", Locale.US),
            SimpleDateFormat("dd MMM yyyy HH:mm:ss Z", Locale.US),
        )
    }

    internal fun parsePubDate(raw: String): Long {
        if (raw.isBlank()) return 0L
        val formats = PUB_DATE_FORMATS.get()!!
        for (fmt in formats) {
            fmt.timeZone = GMT
            runCatching { fmt.parse(raw)?.time }.getOrNull()?.let { return it }
        }
        return 0L
    }
}
