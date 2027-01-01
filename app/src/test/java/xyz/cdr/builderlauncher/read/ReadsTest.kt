package xyz.cdr.builderlauncher.read

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReadsTest {
    private val html = """
        <!doctype html>
        <html><head>
        <title>Browser title</title>
        <meta property="og:title" content="The Real Title">
        <meta property="og:site_name" content="The Atlantic">
        </head><body>
        <nav>Home About</nav>
        <article>
        <h1>The Real Title</h1>
        <p>First paragraph of the piece.</p>
        <p>Second paragraph continues the argument.</p>
        <script>var secret = "do not read";</script>
        </article>
        <footer>Copyright 2026</footer>
        </body></html>
    """.trimIndent()

    @Test
    fun hashMatchesTheWebApp() {
        assertEquals("046a4934057f51cf", Reads.fnv1a64("https://example.com/a"))
        assertEquals("r046a4934057f51cf", Reads.articleId("https://example.com/a"))
        assertEquals("r046a4934057f51cf", Reads.articleId("HTTPS://Example.com/a/"))
    }

    @Test
    fun publicUrlRejectsPrivateAndBareNumbers() {
        assertEquals("https://example.com/a", Reads.normalizeUrl("https://example.com/a"))
        assertEquals("https://nytimes.com/story", Reads.normalizeUrl("nytimes.com/story"))
        assertEquals(
            "https://solidstarts.com/articles/paced-bottle-feeding/",
            Reads.fetchUrl("https://solidstarts.com/articles/paced-bottle-feeding/"),
        )
        assertEquals(
            "https://solidstarts.com/articles/paced-bottle-feeding",
            Reads.normalizeUrl("https://solidstarts.com/articles/paced-bottle-feeding/"),
        )
        assertEquals(
            "https://solidstarts.com/articles/paced-bottle-feeding/",
            Reads.nextFetchUrl(
                "https://solidstarts.com/articles/paced-bottle-feeding",
                "/articles/paced-bottle-feeding/",
            ),
        )
        assertEquals(
            Reads.articleId("https://solidstarts.com/articles/paced-bottle-feeding/"),
            Reads.articleId("https://solidstarts.com/articles/paced-bottle-feeding"),
        )
        assertNull(Reads.normalizeUrl("1"))
        assertNull(Reads.normalizeUrl("ftp://example.com/a"))
        assertNull(Reads.normalizeUrl("https://localhost/a"))
        assertNull(Reads.normalizeUrl("https://10.1.2.3/a"))
        assertNull(Reads.normalizeUrl("https://user:pass@example.com/a"))
        assertEquals("nytimes.com", Reads.publicationFromUrl("https://www.nytimes.com/story"))
    }

    @Test
    fun extractTitlePublicationAndBody() {
        val article = ArticleExtract.extract(html, "https://www.theatlantic.com/story")
        assertEquals("The Real Title", article?.title)
        assertEquals("The Atlantic", article?.publication)
        assertTrue(article!!.text.contains("First paragraph of the piece."))
        assertTrue(article.text.contains("Second paragraph continues the argument."))
        assertTrue(!article.text.contains("Home About"))
        assertTrue(!article.text.contains("do not read"))
        assertTrue(!article.text.contains("Copyright"))
    }

    @Test
    fun publicationFallsBackToHost() {
        val bare = """
            <html><head><title>A dispatch from the city desk this morning</title></head>
            <body><article><p>A dispatch from the city desk this morning, with enough words to count as an article.</p></article></body></html>
        """.trimIndent()
        val article = ArticleExtract.extract(bare, "https://www.nytimes.com/2024/story")
        assertEquals("nytimes.com", article?.publication)
        assertEquals("A dispatch from the city desk this morning", article?.title)
    }

    @Test
    fun paywallFallbackHelpersMatchTheWebApp() {
        assertTrue(Reads.SOCIAL_CRAWLER_UA.startsWith("facebookexternalhit/"))
        assertEquals(
            "https://web.archive.org/web/2/https://www.theatlantic.com/newsletters/archive/2025/01/choices-isolation-america/681293/",
            Reads.waybackLookupUrl("https://www.theatlantic.com/newsletters/archive/2025/01/choices-isolation-america/681293/"),
        )
        assertNull(Reads.waybackLookupUrl("not a url"))
        assertTrue(Reads.isWaybackSnapshotUrl("https://web.archive.org/web/20260424040514/https://www.theatlantic.com/story"))
        assertTrue(!Reads.isWaybackSnapshotUrl("https://web.archive.org/web/2/https://www.theatlantic.com/story"))
        assertTrue(!Reads.isWaybackSnapshotUrl("https://example.com/web/20260424040514/https://www.theatlantic.com/story"))

        assertTrue(ArticleExtract.looksBlocked("", "Please enable JS and disable any ad blocker", "nytimes.com"))
        assertTrue(ArticleExtract.looksBlocked("", "Terms of service apply to this content.", "Not Found - The New York Times"))
        assertTrue(ArticleExtract.looksBlocked("", "Your access has been blocked.", "Your access has been blocked – The Atlantic"))
        assertTrue(
            ArticleExtract.looksBlocked(
                "<html><head><script src=\"/cdn-cgi/challenge-platform/x.js\"></script></head></html>",
                "A real paragraph.",
                "Story",
            ),
        )
        val fullText = "The full body of the story. ".repeat(60)
        assertTrue(!ArticleExtract.looksBlocked("", fullText, "The Choices That Create Isolation"))
        assertTrue(ArticleExtract.looksBlocked("", "Keep the news in the Wayback Machine. Sign up.", "Wayback Machine"))

        assertTrue(ArticleExtract.looksPaywalled("<div>Subscribe to continue reading.</div>", "A short teaser paragraph."))
        assertTrue(ArticleExtract.looksPaywalled("", "You have reached your article limit for this month."))
        assertTrue(!ArticleExtract.looksPaywalled("", "A short story with no markers at all."))
        assertTrue(!ArticleExtract.looksPaywalled("<div>subscribe to continue</div>", fullText))

        val snapshot =
            "<!-- BEGIN WAYBACK TOOLBAR INSERT --><div id=\"wm-ipp-base\"><div>toolbar chrome</div></div><!-- END WAYBACK TOOLBAR INSERT -->" +
                "<article><p>First paragraph of the piece, with enough words to count as an article.</p></article>"
        val stripped = ArticleExtract.stripArchiveChrome(snapshot)
        assertTrue(!stripped.contains("toolbar chrome"))
        assertTrue(!stripped.contains("WAYBACK TOOLBAR"))
        assertTrue(stripped.contains("First paragraph of the piece"))
        val extracted = ArticleExtract.extract(stripped, "https://www.theatlantic.com/story")
        assertTrue(extracted!!.text.contains("First paragraph of the piece"))
        assertTrue(!extracted.text.contains("toolbar chrome"))
    }

    @Test
    fun cdxSnapshotSelectionAndTextCeiling() {
        assertEquals(200_000, Reads.MAX_TEXT)
        assertEquals(
            "https://web.archive.org/cdx/search/cdx?url=www.theatlantic.com%2Fmagazine%2Farchive%2F2025%2F02%2Famerican-loneliness-personality-politics%2F681091%2F&output=json&filter=statuscode:200&filter=mimetype:text/html&limit=-3",
            Reads.waybackCdxUrl("https://www.theatlantic.com/magazine/archive/2025/02/american-loneliness-personality-politics/681091/"),
        )
        assertNull(Reads.waybackCdxUrl("not a url"))
        val rows = """
            [["urlkey","timestamp","original","mimetype","statuscode","digest","length"],
             ["com,theatlantic)/story","20250108131713","https://www.theatlantic.com/story/","text/html","200","A","1"],
             ["com,theatlantic)/story","20261104152620","https://www.theatlantic.com/story/","text/html","200","B","1"]]
        """.trimIndent()
        assertEquals(
            listOf(
                "https://web.archive.org/web/20261104152620/https://www.theatlantic.com/story/",
                "https://web.archive.org/web/20250108131713/https://www.theatlantic.com/story/",
            ),
            Reads.waybackSnapshotsFromCdx(rows),
        )
        assertEquals(emptyList<String>(), Reads.waybackSnapshotsFromCdx("not json"))
        assertEquals(emptyList<String>(), Reads.waybackSnapshotsFromCdx("[]"))
        assertEquals(
            emptyList<String>(),
            Reads.waybackSnapshotsFromCdx("""[["timestamp","original"],["bad","https://e/"]]"""),
        )
        assertTrue(
            ArticleExtract.looksBlocked(
                "",
                "We are just confirming your site connection is secure.",
                "Please hold a moment… – The Atlantic",
            ),
        )
        assertTrue(ArticleExtract.looksBlocked("", "Checking if the site connection is secure. Enable cookies.", "Example"))
        val longHtml =
            "<html><head><meta property=\"og:title\" content=\"Long Read\"></head><body><article><p>" +
                "word ".repeat(45_000) + "</p></article></body></html>"
        val long = ArticleExtract.extract(longHtml, "https://example.com/long")
        assertEquals(200_000, long!!.text.length)
    }

    @Test
    fun substackShellsReadFromThePreloadsJsonIsland() {
        val bodyHtml =
            "<p>First paragraph of the post, long enough to stand on its own.</p>" +
                "<p>Second paragraph carries the argument forward to a proper conclusion.</p>"
        fun shell(postJson: String, pubJson: String = """{"name":"Eleutherius"}"""): String =
            "<html><head><title>Eleutherius | Substack</title></head>" +
                "<body><div id=\"app\">Eleutherius Subscribe Sign in © 2026 Eleutherius · Privacy ∙ Terms</div>" +
                "<script nonce=\"x\" id=\"preloads-json\" type=\"application/json\">{\"post\":$postJson,\"pub\":$pubJson}</script>" +
                "<script>window._preloads = JSON.parse(document.querySelector('script#preloads-json').textContent)</script></body></html>"
        val url = "https://junkerjorgai.substack.com/p/1c2af182-a189-4695-b0dc-c51ab72885a9"
        val bodyJson = """{"title":"The Hope, Cope, and Doom","audience":"everyone","body_html":"$bodyHtml"}"""

        val free = ArticleExtract.extract(shell(bodyJson), url)!!
        assertEquals("The Hope, Cope, and Doom", free.title)
        assertEquals("Eleutherius", free.publication)
        assertTrue(free.text.contains("First paragraph of the post"))
        assertTrue(free.text.contains("proper conclusion"))
        assertTrue(!free.text.contains("Privacy ∙ Terms"))
        assertTrue(!free.paywalled)

        val paidJson = """{"title":"Paid Post","audience":"only_paid","body_html":"$bodyHtml"}"""
        val paid = ArticleExtract.extract(shell(paidJson), url)!!
        assertTrue(paid.paywalled)
        assertTrue(paid.text.contains("First paragraph of the post"))

        assertNull(ArticleExtract.substackPost("<html><body>no island here</body></html>"))
        assertNull(ArticleExtract.substackPost(shell("""{"title":"x"}""")))
        val broken =
            "<html><body><article><p>" + "Real DOM article text that is long enough to extract. ".repeat(3) +
                "</p></article><script id=\"preloads-json\" type=\"application/json\">{not json</script></body></html>"
        assertNull(ArticleExtract.substackPost(broken))
        val dom = ArticleExtract.extract(broken, url)!!
        assertTrue(dom.text.contains("Real DOM article text"))

        val encodedJson = """{"title":"Hope &amp; Cope","audience":"everyone","body_html":"$bodyHtml"}"""
        val encoded = ArticleExtract.extract(shell(encodedJson, "{}"), url)!!
        assertEquals("Hope & Cope", encoded.title)
        assertEquals("junkerjorgai.substack.com", encoded.publication)
    }

    @Test
    fun refreshArticleHealsBadCopiesButNeverDegradesGoodOnes() {
        val prev = ReadArticle("r1", "https://e.com/a", "Footer Junk", "e.com", "© 2026 Example · Privacy", addedAt = 10)
        val fresh = ReadArticle("r1", "https://e.com/a", "Real Title", "Example", "The full article body, much longer than the footer.")
        val healed = Reads.refreshArticle(prev, fresh, 99)
        assertEquals("r1", healed.id)
        assertEquals("Real Title", healed.title)
        assertEquals("Example", healed.publication)
        assertEquals(fresh.text, healed.text)
        assertEquals(99L, healed.addedAt)

        val good = prev.copy(title = "Real Title", text = "The full article body that was already saved in full.")
        val teaser = fresh.copy(text = "Subscribe to continue.")
        val kept = Reads.refreshArticle(good, teaser, 100)
        assertEquals(good.text, kept.text)
        assertEquals(100L, kept.addedAt)

        val equal = Reads.refreshArticle(good, fresh.copy(text = "x".repeat(good.text.length), title = "", publication = ""), 101)
        assertEquals(good.text.length, equal.text.length)
        assertEquals("Real Title", equal.title)
        assertEquals(good.publication, equal.publication)
    }

    @Test
    fun siteStrategiesResolveByHostAndSubdomain() {
        val ft = Reads.siteStrategies("https://www.ft.com/content/abc")
        assertEquals(1, ft.size)
        assertEquals(Reads.GOOGLEBOT_UA, ft[0].ua)
        assertEquals("", ft[0].referer)
        assertEquals(Reads.GOOGLEBOT_UA, Reads.siteStrategies("https://wsj.com/articles/x")[0].ua)
        assertEquals(Reads.BINGBOT_UA, Reads.siteStrategies("https://www.haaretz.com/news/x")[0].ua)
        val fd = Reads.siteStrategies("https://fd.nl/ondernemen/x")
        assertEquals("https://www.facebook.com/", fd[0].referer)
        assertEquals("", fd[0].ua)
        assertEquals("https://www.google.com/", Reads.siteStrategies("https://statista.com/x")[0].referer)
        assertEquals("https://t.co/", Reads.siteStrategies("https://law360.com/x")[0].referer)
        assertTrue(Reads.siteStrategies("https://example.com/story").isEmpty())
        assertTrue(Reads.siteStrategies("not a url").isEmpty())
        assertTrue(Reads.siteStrategies("https://notft.com/x").isEmpty())
        assertTrue(Reads.siteStrategies("https://ft.com.evil.net/x").isEmpty())
    }

    @Test
    fun jsonLdIslandsRecoverFullTextFromTeaserPages() {
        val body = "The complete article body. ".repeat(120)
        fun ld(objJson: String) = "<script type=\"application/ld+json\">$objJson</script>"
        val html =
            "<html><head><title>Teaser</title>" +
                ld("""{"@type":"NewsArticle","headline":"Real Headline","articleBody":"$body","publisher":{"name":"Example News"}}""") +
                "</head><body><article><p>A short teaser paragraph.</p><div>Subscribe to continue reading.</div></article></body></html>"
        val found = ArticleExtract.jsonLdArticle(html)!!
        assertEquals("Real Headline", found.headline)
        assertEquals("Example News", found.publisher)
        assertEquals(body, found.body)
        val article = ArticleExtract.extract(html, "https://example.com/story")!!
        assertEquals(body.trim(), article.text)
        assertEquals("Teaser", article.title)
        assertTrue(!ArticleExtract.looksPaywalled(html, article.text))

        val graph = ld(
            """{"@graph":[{"@type":"WebSite","name":"x"},""" +
                """{"@type":"NewsArticle","articleBody":"short body that is still long enough to matter here."},""" +
                """{"@type":["BlogPosting"],"articleBody":"$body","headline":"Graph Headline"}]}""",
        )
        assertEquals(body, ArticleExtract.jsonLdArticle("<html><head>$graph</head><body></body></html>")!!.body)

        assertNull(ArticleExtract.jsonLdArticle("<html><head><script type=\"application/ld+json\">{broken</script></head></html>"))
        assertNull(ArticleExtract.jsonLdArticle(ld("""{"@type":"NewsArticle","headline":"no body"}""")))
        val domOnly = ArticleExtract.extract(
            "<html><head>" + ld("""{"@type":"NewsArticle","articleBody":"tiny"}""") +
                "</head><body><article><p>" + "Real DOM text. ".repeat(20) + "</p></article></body></html>",
            "https://example.com/x",
        )!!
        assertTrue(domOnly.text.contains("Real DOM text"))

        val noOg = ArticleExtract.extract(
            "<html><head>" + ld("""{"@type":"NewsArticle","headline":"Island Headline","articleBody":"$body"}""") +
                "</head><body><article><p>teaser</p></article></body></html>",
            "https://example.com/x",
        )!!
        assertEquals("Island Headline", noOg.title)
    }

    @Test
    fun ampUrlResolvesTheAdvertisedAmpCopySafely() {
        assertEquals(
            "https://example.com/amp/story",
            ArticleExtract.ampUrl("<html><head><link rel=\"amphtml\" href=\"https://example.com/amp/story\"></head></html>", "https://example.com/story"),
        )
        assertEquals(
            "https://example.com/amp/story",
            ArticleExtract.ampUrl("<html><head><link rel=\"amphtml\" href=\"/amp/story\"></head></html>", "https://example.com/news/story"),
        )
        assertNull(ArticleExtract.ampUrl("<html><head><link rel=\"amphtml\" href=\"javascript:alert(1)\"></head></html>", "https://example.com/"))
        assertNull(ArticleExtract.ampUrl("<html><head><link rel=\"stylesheet\" href=\"/x.css\"></head></html>", "https://example.com/"))
        assertNull(ArticleExtract.ampUrl("", "https://example.com/"))
    }

    @Test
    fun ampCopyJoinsTheQueueOnlyWhenItPassesThePublicHostRule() {
        assertEquals(
            "https://example.com/amp/story",
            ReadsRepository.queueableAmp("https://example.com/amp/story"),
        )
        assertNull(ReadsRepository.queueableAmp("http://10.0.0.1/admin"))
        assertNull(ReadsRepository.queueableAmp("http://127.0.0.1:1234/v1/models"))
        assertNull(ReadsRepository.queueableAmp("http://169.254.169.254/latest/meta-data/"))
        assertNull(ReadsRepository.queueableAmp("file:///etc/hosts"))
        assertNull(ReadsRepository.queueableAmp(null))
    }

    @Test
    fun longPaywallSalesPitchIsStillATeaser() {
        val pitch = "The bull case for 2026\nSubscribe to unlock this article\nTry unlimited access\nOnly CA$1 for 4 weeks\n" +
            "Then cancel anytime. ".repeat(90)
        assertTrue(Reads.wordCount(pitch) > 250)
        assertTrue(ArticleExtract.looksPaywalled("", pitch))
        val real = "A long reported piece about the economy. ".repeat(40) + " Readers can subscribe to the newsletter for updates."
        assertTrue(!ArticleExtract.looksPaywalled("", real))
        val deep = "Intro paragraph. ".repeat(100) + " subscribe to continue reading " + "More reporting. ".repeat(40)
        assertTrue(!ArticleExtract.looksPaywalled("", deep))
    }

    @Test
    fun ftClientChallengeAndSecurityVerificationPagesAreBlocks() {
        val challenge = "A required part of this site couldn’t load. This may be due to a browser / extension, network issues, or browser settings. Please check your connection, disable any ad blockers, or try using a different browser."
        assertTrue(ArticleExtract.looksBlocked("", challenge, "Client Challenge"))
        assertTrue(ArticleExtract.looksBlocked("", challenge, ""))
        assertTrue(ArticleExtract.looksBlocked("", "x".repeat(500), "Security verification | Financial Times"))
    }

    @Test
    fun durationAndIndex() {
        val words = (1..160).joinToString(" ") { "word" }
        assertEquals(60_000L, Reads.durationMs(words))
        assertEquals("0:00 of 1:00", Reads.positionLabel(0, 60_000L))
        assertEquals("12:00 of 45:00", Reads.positionLabel(12 * 60 * 1000L, 45 * 60 * 1000L))
        assertEquals(0, Reads.indexFromInput("1", 3))
        assertEquals(2, Reads.indexFromInput(" 3 ", 3))
        assertNull(Reads.indexFromInput("4", 3))
        assertNull(Reads.indexFromInput("https://example.com", 3))
    }

    @Test
    fun addPutsTheUrlOnTopAndDropsTheOldestPastTheCap() {
        val older = article("old", addedAt = 1)
        val newer = article("new", addedAt = 5)
        val (added, dropped) = Reads.add(listOf(older), newer, now = 9)
        assertEquals(listOf("new", "old"), added.map { it.id })
        assertEquals(9L, added.first().addedAt)
        assertTrue(dropped.isEmpty())

        val many = (1..Reads.MAX_ARTICLES).map { article("a$it", addedAt = it.toLong()) }
        val (capped, gone) = Reads.add(many, article("fresh", addedAt = 1), now = 500)
        assertEquals(Reads.MAX_ARTICLES, capped.size)
        assertEquals("fresh", capped.first().id)
        assertEquals(listOf("a1"), gone)
    }

    @Test
    fun reAddClearsTheDeletedId() {
        assertEquals(listOf("other", "old"), Reads.deletedIdsAfterAdd(listOf("r1", "other"), "r1", listOf("old")))
    }

    @Test
    fun mergeKeepsNewerTextAndLaterPosition() {
        val left = ReadBackup(
            articles = listOf(article("r1", title = "Old", text = "short text that is still long enough to keep", addedAt = 1)),
            progress = listOf(ReadProgress("r1", positionMs = 1000, updatedAt = 5)),
        )
        val right = ReadBackup(
            articles = listOf(article("r1", title = "New", text = "a much longer body that should win because it was added later and has more words", addedAt = 8)),
            progress = listOf(ReadProgress("r1", positionMs = 200, updatedAt = 4)),
            deletedIds = listOf("gone"),
        )
        val merged = Reads.mergeBackup(left, right)
        assertEquals("New", merged.articles.single().title)
        assertTrue(merged.articles.single().text.startsWith("a much longer"))
        assertEquals(1000L, merged.progress.single().positionMs)
        assertEquals(listOf("gone"), merged.deletedIds)
        val dropped = Reads.mergeBackup(merged, ReadBackup(deletedIds = listOf("r1")))
        assertTrue(dropped.articles.isEmpty())
        assertTrue(dropped.progress.isEmpty())
    }

    @Test
    fun chunksCoverTheTextAndSeekIntoTheSecondSentence() {
        val text = "First sentence here. Second sentence follows."
        val chunks = Reads.chunks(text)
        assertEquals(2, chunks.size)
        assertEquals("First sentence here.", text.substring(chunks[0].start, chunks[0].end))
        assertEquals(1, Reads.chunkIndexAt(chunks, chunks[1].startMs))
        assertEquals(15_000L, Reads.skip(0, 60_000L, Reads.SKIP_MS))
    }

    @Test
    fun audioProgressNamesPreparingReadyAndFailed() {
        assertEquals("preparing audio", Reads.audioProgressLabel("preparing", 0, 1))
        assertEquals("audio ready", Reads.audioProgressLabel("ready", 17, 17))
        assertEquals("audio failed · Speech HTTP 429", Reads.audioProgressLabel("failed", 3, 17, "Speech HTTP 429"))
        assertEquals("audio failed", Reads.audioProgressLabel("failed"))
        assertEquals("50e04c3a88df016c", Reads.speechHash("Hello there."))
        assertEquals(true, Reads.usesGrokVoice(true, "token"))
        assertEquals(false, Reads.usesGrokVoice(true, " "))
        assertEquals(false, Reads.usesGrokVoice(false, "token"))
        assertEquals(true, Reads.usesAccountSpeech("token"))
        assertEquals(false, Reads.usesAccountSpeech(" "))
        assertEquals(true, Reads.downloadKept(cacheBytes = 80, storeBytes = 0))
        assertEquals(true, Reads.downloadKept(cacheBytes = 0, storeBytes = 80))
        assertEquals(false, Reads.downloadKept(cacheBytes = 0, storeBytes = 0))
        assertEquals(true, Reads.homeControlsArticle(articlePlaying = true, articleLoaded = true, podcastPlaying = false))
        assertEquals(false, Reads.homeControlsArticle(articlePlaying = false, articleLoaded = true, podcastPlaying = true))
        assertEquals(true, Reads.podcastIndexShowsArticle(articlePlaying = true, articleLoaded = true, podcastPlaying = false))
        assertEquals(true, Reads.podcastIndexShowsArticle(articlePlaying = true, articleLoaded = true, podcastPlaying = true))
        assertEquals(false, Reads.podcastIndexShowsArticle(articlePlaying = false, articleLoaded = true, podcastPlaying = true))
        assertEquals(false, Reads.pausesArticleWhenLeavingScreen())
        assertEquals(true, Reads.storedAudioReady(listOf(0)))
        assertEquals(false, Reads.storedAudioReady(emptyList()))
        assertEquals(
            "/api/articles/audio?id=r046a4934057f51cf&voice=leo&hash=50e04c3a88df016c",
            Reads.storedAudioQuery("r046a4934057f51cf", hash = "50e04c3a88df016c"),
        )
        assertEquals(30_000L, Reads.wordMsFromAudio(15_000L, 30_000L, 60_000L))
        assertEquals(15_000L, Reads.audioMsFromWord(30_000L, 30_000L, 60_000L))
        assertEquals(true, Reads.speechSocketUrl().startsWith("wss://api.x.ai/v1/tts?"))
        assertEquals(true, Reads.speechSocketUrl().contains("optimize_streaming_latency=1"))
        val frames = Reads.speechTextFrames("a".repeat(9_000))
        assertEquals("text.done", Reads.speechEvent(frames.last()).first)
        assertEquals(3, frames.count { Reads.speechEvent(it).first == "text.delta" })
        assertEquals("audio.delta", Reads.speechEvent("""{"type":"audio.delta","delta":"YQ=="}""").first)
        assertEquals("YQ==", Reads.speechEvent("""{"type":"audio.delta","delta":"YQ=="}""").second)
        assertEquals(false, Reads.shouldStartSpeech(100))
        assertEquals(true, Reads.shouldStartSpeech(Reads.SPEECH_START_BYTES))
        assertEquals(true, Reads.shouldStreamGrowingFile(false))
        assertEquals(false, Reads.shouldStreamGrowingFile(true))
        assertEquals("generating…", Reads.articleDownloadLabel(""))
        assertEquals("generating…", Reads.articleDownloadLabel("preparing audio"))
        assertEquals("generating…", Reads.articleDownloadLabel("preparing audio", 0, 0))
        assertEquals("", Reads.articleDownloadLabel("audio ready"))
        assertEquals("downloading…", Reads.articleDownloadLabel("audio ready", 0, 0))
        assertEquals("downloading…", Reads.articleDownloadLabel("audio ready", 10, 0))
        assertEquals("37%", Reads.articleDownloadLabel("audio ready", 37, 100))
        assertEquals("", Reads.articleDownloadLabel("audio failed"))
        assertEquals("The Real Title.mp3", Reads.articleFileName("The Real Title"))
        assertEquals("article.mp3", Reads.articleFileName(""))
        assertEquals(false, Reads.shouldProbeStoredAudio("audio ready"))
        assertEquals(false, Reads.shouldProbeStoredAudio("audio failed"))
        assertEquals(false, Reads.shouldProbeStoredAudio("audio failed · Speech HTTP 429"))
        assertEquals(true, Reads.shouldProbeStoredAudio(""))
        assertEquals(true, Reads.shouldProbeStoredAudio("preparing audio"))
        assertEquals(true, Reads.shouldProbeStoredAudio("generating…"))
        assertEquals(false, Reads.articleDownloadVisible("preparing audio"))
        assertEquals(false, Reads.articleDownloadVisible(""))
        assertEquals(false, Reads.articleDownloadVisible("audio failed"))
        assertEquals(true, Reads.articleDownloadVisible("audio ready"))
        assertEquals(8000L, Reads.expectedSpeechBytes(1000L))
        assertEquals("", Reads.articleGenerationLabel("audio ready", 8000, 8000))
        assertEquals("", Reads.articleGenerationLabel("audio failed", 10, 8000))
        assertEquals("generating…", Reads.articleGenerationLabel("preparing audio", 0, 8000))
        assertEquals("generating… 37%", Reads.articleGenerationLabel("preparing audio", 2960, 8000))
        assertEquals("generating… 99%", Reads.articleGenerationLabel("preparing audio", 9000, 8000))
        assertEquals("", Reads.articleGenerationLabel("", 0, 8000))
        assertEquals(true, Reads.cachedArticleName("article-r1-leo-old.mp3", "r1", "leo"))
        assertEquals(true, Reads.cachedArticleName("article-r1-old.mp3", "r1", "leo"))
        assertEquals(false, Reads.cachedArticleName("article-r1-eve-old.mp3", "r1", "leo"))
        assertEquals(false, Reads.cachedArticleName("article-other-leo-old.mp3", "r1", "leo"))
        assertEquals(true, Reads.deviceFileCountsAsReady(onDevice = true, audioLabel = ""))
        assertEquals(false, Reads.deviceFileCountsAsReady(onDevice = false, audioLabel = ""))
        assertEquals(true, Reads.localAudioPlayable(64L))
        assertEquals(false, Reads.localAudioPlayable(0L))
        assertEquals(false, Reads.localAudioPlayable(63L))
    }

    @Test
    fun voiceMatchesTheWebListAndASilentPlayingRowStillLoads() {
        assertEquals("leo", Reads.voiceId(null))
        assertEquals("leo", Reads.voiceId("nope"))
        assertEquals("eve", Reads.voiceId("Eve"))
        assertEquals("Eve", Reads.voiceLabel("eve"))
        assertEquals(false, Reads.shouldPausePlayback(playing = true, audible = false))
        assertEquals(true, Reads.shouldPausePlayback(playing = true, audible = true))
        assertEquals(true, Reads.shouldSpeakStored(hasLocal = true, useGrok = false))
        assertEquals(false, Reads.shouldSpeakStored(hasLocal = false, useGrok = false))
        assertEquals("article-r1-eve-abc.mp3", Reads.cacheFileName("r1", "Eve", "abc"))
        assertEquals("article-r1-abc.mp3", Reads.legacyCacheFileName("r1", "abc"))
        assertEquals("The Real Title.mp3", Reads.mediaStoreName("The Real Title", "leo"))
        assertEquals("The Real Title - Eve.mp3", Reads.mediaStoreName("The Real Title", "eve"))
    }

    @Test
    fun aDownloadKeepsAPlayableCacheCopy() {
        val dir = java.io.File(System.getProperty("java.io.tmpdir"), "article-play-" + System.nanoTime())
        val file = java.io.File(dir, "cache.mp3")
        val bytes = ByteArray(80) { 1 }
        assertEquals(false, Reads.localAudioPlayable(file.length()))
        file.parentFile?.mkdirs()
        file.writeBytes(bytes)
        assertEquals(true, Reads.localAudioPlayable(file.length()))
        dir.deleteRecursively()
    }

    @Test
    fun readingPlaceUsesTheSameClockAsAudioAndSurvivesARoundTrip() {
        val text = "Alpha sentence one. Beta sentence two is longer than the first. Gamma ends the piece."
        val rows = Reads.chunks(text)
        assertEquals(rows[1].startMs, Reads.positionMsAtChar(text, rows[1].start))
        assertEquals(rows[1].start, Reads.charIndexAtPosition(text, rows[1].startMs))
        val mid = rows[1].start + (rows[1].end - rows[1].start) / 2
        val ms = Reads.positionMsAtChar(text, mid)
        assertTrue(ms >= rows[1].startMs)
        assertTrue(ms <= rows[1].endMs)
        val back = Reads.charIndexAtPosition(text, ms)
        assertEquals(1, Reads.chunkIndexAt(rows, Reads.positionMsAtChar(text, back)))
    }

    @Test
    fun scrollMapsToTheLineAtTheTopAndBack() {
        val lines = listOf(
            Reads.ReadingLine(0, 0),
            Reads.ReadingLine(40, 22),
            Reads.ReadingLine(80, 60),
        )
        assertEquals(22, Reads.charAtReadingScroll(scrollPx = 140, textTopPx = 100, lines = lines))
        assertEquals(180, Reads.scrollForReadingChar(textTopPx = 100, lines = lines, charIndex = 61))
        assertEquals(0, Reads.scrollForReadingChar(textTopPx = 100, lines = lines, charIndex = 0))
    }

    @Test
    fun readingSaveWaitsUntilTheReaderMovesThenMatchesPodcastCadence() {
        assertEquals(false, Reads.shouldSaveReading(0L, 1_000L, 0L, 5_000L, userMoved = false, force = false))
        assertEquals(false, Reads.shouldSaveReading(0L, 1_000L, 5_000L, 5_000L, userMoved = true, force = true))
        assertEquals(true, Reads.shouldSaveReading(0L, 1_000L, 0L, 5_000L, userMoved = true, force = true))
        assertEquals(false, Reads.shouldSaveReading(1_000L, 2_000L, 0L, 5_000L, userMoved = true, force = false))
        assertEquals(true, Reads.shouldSaveReading(1_000L, 12_000L, 0L, 5_000L, userMoved = true, force = false))
        assertEquals(true, Reads.readingMoved(100, 140))
        assertEquals(false, Reads.readingMoved(100, 110))
    }

    @Test
    fun decodeHandlesBmpAndSupplementaryNumericEntities() {
        assertEquals("A—😀", ArticleExtract.decode("&#65;&#x2014;&#x1F600;"))
        assertEquals("&#99999999;", ArticleExtract.decode("&#99999999;"))
    }

    @Test
    fun jsonEscapeEscapesControlCharacters() {
        val raw = "a\u0000b\u0007c\bd\u000Ce\nf\rg\th\u001Fi\"\\z"
        val escaped = Reads.jsonEscape(raw)
        assertEquals("""a\u0000b\u0007c\bd\fe\nf\rg\th\u001fi\"\\z""", escaped)
        val frames = Reads.speechTextFrames("hi\u0001there")
        assertTrue(frames.first().contains("""\u0001"""))
    }

    @Test
    fun readBoundedStopsReadingAtLimit() {
        var totalServed = 0
        val infinite = object : java.io.InputStream() {
            override fun read(): Int {
                totalServed++
                return 'a'.code
            }

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                java.util.Arrays.fill(b, off, off + len, 'a'.code.toByte())
                totalServed += len
                return len
            }
        }
        val bytes = ReadsRepository.readBounded(infinite, 1024)
        assertEquals(1024, bytes.size)
        assertEquals(1024, totalServed)
    }

    @Test
    fun chosenSpeakerAndPlaybackSelectionHonorLocalCachedAudio() {
        assertEquals(
            true,
            Reads.shouldControlStored(activeStoredId = "r1", articleId = "r1", hasLocal = false, useGrok = false),
        )
        assertEquals(
            true,
            Reads.shouldControlStored(activeStoredId = null, articleId = "r1", hasLocal = true, useGrok = false),
        )
        assertEquals(
            true,
            Reads.shouldControlStored(activeStoredId = "r1", articleId = null, hasLocal = false, useGrok = false),
        )
        assertEquals(
            false,
            Reads.shouldControlStored(activeStoredId = null, articleId = "r1", hasLocal = false, useGrok = false),
        )
        assertEquals(
            false,
            Reads.shouldControlStored(activeStoredId = "other", articleId = "r1", hasLocal = false, useGrok = false),
        )

        val grok = ReadPlayback(articleId = "r1", positionMs = 5_000L, durationMs = 60_000L, playing = true)
        val idleSys = ReadPlayback()
        assertEquals(grok, Reads.activePlayback(grok, idleSys))

        val grokPaused = grok.copy(playing = false)
        assertEquals(grokPaused, Reads.activePlayback(grokPaused, idleSys))

        val sysPlaying = ReadPlayback(articleId = "r2", positionMs = 1_000L, durationMs = 30_000L, playing = true)
        assertEquals(sysPlaying, Reads.activePlayback(grokPaused, sysPlaying))
    }

    @Test
    fun readSpeakerUtteranceIdEncodesTokenAndIndex() {
        val id = ReadSpeaker.formatUtteranceId(7L, 12)
        assertEquals(7L to 12, ReadSpeaker.parseUtteranceId(id))
        assertNull(ReadSpeaker.parseUtteranceId("r12"))
        assertNull(ReadSpeaker.parseUtteranceId(null))
        assertNull(ReadSpeaker.parseUtteranceId("bad"))
    }

    @Test
    fun publicUrlBlocksExpandedSsrfTargets() {
        val blocked = listOf(
            "https://localhost./a",
            "https://foo.localhost/a",
            "https://printer.local/a",
            "https://printer.local./a",
            "https://service.internal/a",
            "https://metadata.google.internal./a",
            "http://127.0.0.2/a",
            "http://127.255.255.254/a",
            "http://0.0.0.0/a",
            "http://0.1.2.3/a",
            "http://100.64.0.1/a",
            "http://100.127.255.254/a",
            "http://198.18.0.1/a",
            "http://198.19.255.254/a",
            "http://224.0.0.1/a",
            "http://240.0.0.1/a",
            "http://[::1]/a",
            "http://[fc00::1]/a",
            "http://[::ffff:127.0.0.1]/a",
            "http://0177.0.0.1/a",
            "http://2130706433/a",
        )
        for (url in blocked) {
            assertNull("Expected SSRF block for $url", Reads.publicUri(url))
        }
        assertEquals("https://example.com/a", Reads.normalizeUrl("https://example.com./a"))
        assertEquals("http://100.63.0.1/a", Reads.normalizeUrl("http://100.63.0.1/a"))
        assertEquals("http://100.128.0.1/a", Reads.normalizeUrl("http://100.128.0.1/a"))
        assertEquals("http://198.20.0.1/a", Reads.normalizeUrl("http://198.20.0.1/a"))
    }

    @Test
    fun extractionPreservesPublicHyperlinksAndAlignsChunksWithVisibleText() {
        val html = """
            <!doctype html>
            <html>
            <head><title>Linked <a href="https://example.com/nope">Title</a></title></head>
            <body>
            <article>
                <p>See <a href="/other-post">the follow-up</a> and <a href="https://other.org/a(1)">this paper</a> for details.</p>
                <p>Ignore <a href="javascript:alert(1)">js</a>, <a href="#top">anchor</a>, <a href="http://127.0.0.1/secret">private</a>, and <a href="mailto:a@b.com">email</a>.</p>
                <p>Archived <a href="https://web.archive.org/web/20260424040514/https://news.example.com/story">snapshot</a> unwraps cleanly.</p>
            </article>
            </body>
            </html>
        """.trimIndent()
        val article = ArticleExtract.extract(html, "https://example.com/posts/main")!!
        assertEquals("Linked Title", article.title)
        assertTrue(article.text.contains("[the follow-up](https://example.com/other-post)"))
        assertTrue(article.text.contains("[this paper](https://other.org/a%281%29)"))
        assertTrue(article.text.contains("[snapshot](https://news.example.com/story)"))
        assertTrue(!article.text.contains("javascript:"))
        assertTrue(!article.text.contains("127.0.0.1"))
        assertTrue(!article.text.contains("mailto:"))
        assertTrue(!article.text.contains("#top"))

        val parsed = Reads.parseLinks(article.text)
        assertEquals(3, parsed.links.size)
        assertEquals("the follow-up", parsed.plain.substring(parsed.links[0].start, parsed.links[0].end))
        assertEquals("https://example.com/other-post", parsed.links[0].url)
        assertEquals("this paper", parsed.plain.substring(parsed.links[1].start, parsed.links[1].end))
        assertEquals("https://other.org/a%281%29", parsed.links[1].url)
        assertEquals("snapshot", parsed.plain.substring(parsed.links[2].start, parsed.links[2].end))
        assertEquals("https://news.example.com/story", parsed.links[2].url)

        // Word count and sentence chunks operate on the visible plain text, not raw markdown URLs.
        assertEquals(Reads.wordCount(parsed.plain), Reads.wordCount(article.text))
        val chunks = Reads.chunks(article.text)
        assertTrue(chunks.isNotEmpty())
        val firstSentence = parsed.plain.substring(chunks.first().start, chunks.first().end)
        assertEquals("See the follow-up and this paper for details.", firstSentence)
        assertTrue(!firstSentence.contains("https://"))
    }

    @Test
    fun substackExtractionPreservesBodyLinks() {
        val bodyHtml = """<p>Read <a href="/p/part-two">part two</a> and <a href="https://example.org/ref">reference</a> to follow along with the full post.</p>"""
        val json = """{"post":{"title":"Substack Links","audience":"everyone","body_html":${'"'}${Reads.jsonEscape(bodyHtml)}${'"'}},"pub":{"name":"Pub"}}"""
        val html = """<html><body><script id="preloads-json" type="application/json">$json</script></body></html>"""
        val article = ArticleExtract.extract(html, "https://pub.substack.com/p/part-one")!!
        assertTrue(article.text.contains("[part two](https://pub.substack.com/p/part-two)"))
        assertTrue(article.text.contains("[reference](https://example.org/ref)"))
    }

    @Test
    fun extractionPreservesParagraphBreaksAndEmbeddedImages() {
        val html = """
            <!doctype html>
            <html>
            <head><title>Visual Essay</title></head>
            <body>
            <article>
                <p>First paragraph introduces the workshop layout and why the bench sits near the window.</p>
                <figure><img src="/img/bench.jpg" alt="Oak workbench by window" width="800" height="500"></figure>
                <p>Second paragraph explains the lighting choices and tool wall.</p>
                <img src="https://cdn.example.com/pixel.gif" width="1" height="1" alt="tracker">
                <img src="/icons/logo.svg" alt="logo">
                <img data-src="https://cdn.example.com/chart.png" alt="Measurement chart">
                <p>Third paragraph wraps up the build notes.</p>
            </article>
            </body>
            </html>
        """.trimIndent()
        val article = ArticleExtract.extract(html, "https://example.com/posts/bench")!!
        assertTrue(article.text.contains("![Oak workbench by window](https://example.com/img/bench.jpg)"))
        assertTrue(article.text.contains("![Measurement chart](https://cdn.example.com/chart.png)"))
        assertTrue(!article.text.contains("pixel.gif"))
        assertTrue(!article.text.contains("logo.svg"))

        val parsed = Reads.parseLinks(article.text)
        assertEquals(2, parsed.images.size)
        assertEquals("https://example.com/img/bench.jpg", parsed.images[0].url)
        assertEquals("Oak workbench by window", parsed.images[0].alt)
        assertEquals("https://cdn.example.com/chart.png", parsed.images[1].url)
        assertTrue(!parsed.plain.contains("bench.jpg"))
        assertTrue(!parsed.plain.contains("chart.png"))
        assertEquals(3, parsed.plain.split('\n').count { it.isNotBlank() })
        assertEquals(Reads.wordCount(parsed.plain), Reads.wordCount(article.text))
    }

    @Test
    fun extractionIgnoresRegionTagNamesInsideStyleAndHtmlComments() {
        val html = """
            <!doctype html>
            <html>
            <head>
                <title>Personal Knowledge Graph — Eighth Rank</title>
                <style>/* the citation is the first <section> in <main> — so the article ran into the entry. */ .sec{border-top:1px solid #333}</style>
                <!-- fake <article> inside comment -->
            </head>
            <body>
                <main id="main">
                    <h1>Anatomy of the Graph</h1>
                    <p>Every computer ships a pair of daemons whose job is to build a local graph of your contacts and activity.</p>
                    <p>In this write-up we inspect the database schema and show how the graph stays on device.</p>
                </main>
            </body>
            </html>
        """.trimIndent()
        val article = ArticleExtract.extract(html, "https://8rank.ai/game/example")!!
        assertTrue(article.text.contains("Every computer ships a pair of daemons"))
        assertTrue(!article.text.contains("border-top:1px"))
        assertTrue(!article.text.contains("ran into the entry"))
    }

    private fun article(id: String, title: String = id, text: String = "body", addedAt: Long = 0) =
        ReadArticle(id = id, url = "https://example.com/$id", title = title, publication = "Example", text = text, addedAt = addedAt)
}
