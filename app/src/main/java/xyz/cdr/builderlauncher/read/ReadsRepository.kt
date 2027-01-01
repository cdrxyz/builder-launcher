package xyz.cdr.builderlauncher.read

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import xyz.cdr.builderlauncher.net.HttpClients
import xyz.cdr.builderlauncher.podcasts.Podcasts
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.concurrent.Executors

@Serializable
private data class ReadStore(
    val articles: List<ReadArticle> = emptyList(),
    val progress: List<ReadProgress> = emptyList(),
    val deletedIds: List<String> = emptyList(),
    val deletedAt: Map<String, Long> = emptyMap(),
    val speed: Float = 1f,
    val voice: String = "leo",
)

class ReadsRepository(
    context: Context,
    private val http: OkHttpClient = HttpClients.derived(connectSec = 15, readSec = 20),
) {
    private val file = File(context.applicationContext.filesDir, "reads.json")
    private val noRedirectHttp = http.newBuilder().followRedirects(false).followSslRedirects(false).build()
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val writer = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "reads-store").apply { isDaemon = true }
    }
    private val _articles = MutableStateFlow<List<ReadArticle>>(emptyList())
    val articles: StateFlow<List<ReadArticle>> = _articles.asStateFlow()
    private val _progress = MutableStateFlow<Map<String, ReadProgress>>(emptyMap())
    val progress: StateFlow<Map<String, ReadProgress>> = _progress.asStateFlow()
    private val _speed = MutableStateFlow(1f)
    val speed: StateFlow<Float> = _speed.asStateFlow()
    private val _voice = MutableStateFlow(Reads.GROK_VOICE)
    val voice: StateFlow<String> = _voice.asStateFlow()
    private var deletedIds: List<String> = emptyList()
    private var deletedAt: Map<String, Long> = emptyMap()

    init {
        val stored = load()
        _articles.value = Reads.sorted(stored.articles)
        _progress.value = stored.progress.associateBy { it.articleId }
        deletedIds = stored.deletedIds
        deletedAt = stored.deletedAt
        _speed.value = Podcasts.snapSpeed(stored.speed)
        _voice.value = Reads.voiceId(stored.voice)
    }

    fun exportBackup(): ReadBackup = ReadBackup(
        articles = _articles.value,
        progress = _progress.value.values.toList(),
        deletedIds = deletedIds,
        deletedAt = deletedAt,
        speed = _speed.value,
        voice = _voice.value,
    )

    fun importBackup(backup: ReadBackup) {
        _articles.value = Reads.sorted(backup.articles)
        _progress.value = backup.progress.associateBy { it.articleId }
        deletedIds = backup.deletedIds
        deletedAt = backup.deletedAt
        backup.speed?.let { _speed.value = Podcasts.snapSpeed(it) }
        backup.voice?.let { _voice.value = Reads.voiceId(it) }
        persist()
    }

    fun remember(article: ReadArticle, now: Long = System.currentTimeMillis()) {
        val (next, dropped) = Reads.add(_articles.value, article, now)
        _articles.value = next
        if (dropped.isNotEmpty()) {
            val droppedSet = dropped.toHashSet()
            _progress.update { map -> map.filterKeys { it !in droppedSet } }
        }
        deletedIds = Reads.deletedIdsAfterAdd(deletedIds, article.id, dropped)
        deletedAt = Reads.deletedAtAfterAdd(deletedAt, article.id, dropped, now)
        persist()
    }

    fun remove(id: String, now: Long = System.currentTimeMillis()) {
        _articles.value = Reads.remove(_articles.value, id)
        _progress.update { it - id }
        deletedIds = (deletedIds + id).distinct()
        deletedAt = deletedAt + (id to now)
        persist()
    }

    fun saveProgress(id: String, positionMs: Long, now: Long = System.currentTimeMillis()) {
        if (id.isBlank()) return
        _progress.update { it + (id to ReadProgress(id, positionMs.coerceAtLeast(0L), now)) }
        persist()
    }

    fun setSpeed(speed: Float) {
        _speed.value = Podcasts.snapSpeed(speed)
        persist()
    }

    fun setVoice(id: String) {
        _voice.value = Reads.voiceId(id)
        persist()
    }

    suspend fun fetch(raw: String): ReadArticle? = withContext(Dispatchers.IO) {
        val canonical = Reads.normalizeUrl(raw) ?: return@withContext null
        val id = Reads.articleId(canonical) ?: return@withContext null
        val start = Reads.fetchUrl(raw) ?: return@withContext null
        var teaser: ArticleExtract.Article? = null
        fun consider(downloaded: Downloaded, archive: Boolean): ReadArticle? {
            if (archive && !Reads.isWaybackSnapshotUrl(downloaded.url)) return null
            val html = if (archive) ArticleExtract.stripArchiveChrome(downloaded.html) else downloaded.html
            val extracted = ArticleExtract.extract(html, if (archive) start else downloaded.url) ?: return null
            if (ArticleExtract.looksBlocked(html, extracted.text, extracted.title)) return null
            if (extracted.paywalled || ArticleExtract.looksPaywalled(html, extracted.text)) {
                if (teaser == null) teaser = extracted
                return null
            }
            return ReadArticle(
                id = id,
                url = canonical,
                title = extracted.title,
                publication = extracted.publication,
                text = extracted.text,
            )
        }
        // Live attempts: the page as itself, then any BPC-style site strategy
        // (crawler UA or social referer — these work best from the phone's
        // residential connection), then the social crawler. AMP copies the
        // page advertises join the queue. Archives come last.
        data class LiveAttempt(val url: String, val ua: String, val referer: String = "")
        val live = mutableListOf(LiveAttempt(start, USER_AGENT))
        for (strategy in Reads.siteStrategies(start)) {
            live.add(LiveAttempt(start, strategy.ua.ifBlank { USER_AGENT }, strategy.referer))
        }
        live.add(LiveAttempt(start, Reads.SOCIAL_CRAWLER_UA))
        val tried = mutableSetOf<String>()
        var i = 0
        while (i < live.size && i < 8) {
            val attempt = live[i]
            i += 1
            val key = "${attempt.url}|${attempt.ua}|${attempt.referer}"
            if (!tried.add(key)) continue
            val downloaded = download(attempt.url, attempt.ua, attempt.referer) ?: continue
            val amp = queueableAmp(ArticleExtract.ampUrl(downloaded.html, downloaded.url))
            if (amp != null && live.none { it.url == amp }) live.add(LiveAttempt(amp, USER_AGENT))
            consider(downloaded, archive = false)?.let { return@withContext it }
        }
        for (target in waybackCandidates(start)) {
            val downloaded = download(target, USER_AGENT) ?: continue
            consider(downloaded, archive = true)?.let { return@withContext it }
        }
        val kept = teaser ?: return@withContext null
        ReadArticle(
            id = id,
            url = canonical,
            title = kept.title,
            publication = kept.publication,
            text = kept.text,
        )
    }

    private fun waybackCandidates(start: String): List<String> {
        val out = mutableListOf<String>()
        val cdx = Reads.waybackCdxUrl(start)
        if (cdx != null) {
            val downloaded = runCatching { download(cdx, USER_AGENT) }.getOrNull()
            if (downloaded != null) out.addAll(Reads.waybackSnapshotsFromCdx(downloaded.html))
        }
        Reads.waybackLookupUrl(start)?.let { out.add(it) }
        return out.take(4)
    }

    private data class Downloaded(val html: String, val url: String)

    private fun download(start: String, ua: String = USER_AGENT, referer: String = ""): Downloaded? {
        var current = start
        val seen = mutableSetOf<String>()
        repeat(8) {
            if (!seen.add(current)) return null
            // Every URL that reaches the request — the pasted start URL, an
            // enqueue AMP copy, a wayback candidate, a manual redirect — must
            // pass the same public-host rule as the start URL.
            if (Reads.publicUri(current) == null) return null
            val builder = Request.Builder()
                .url(current)
                .header("User-Agent", ua)
                .header("Accept", "text/html,application/xhtml+xml")
            if (referer.isNotBlank()) builder.header("Referer", referer)
            val request = builder.build()
            noRedirectHttp.newCall(request).execute().use { response ->
                if (response.code in 300..399) {
                    val loc = response.header("Location") ?: return null
                    current = Reads.nextFetchUrl(current, loc) ?: return null
                    return@use
                }
                if (!response.isSuccessful) return null
                val type = response.header("Content-Type").orEmpty()
                if (type.contains("pdf", ignoreCase = true) || type.startsWith("image/")) return null
                val body = response.body ?: return null
                val capped = body.byteStream().use { readBounded(it, MAX_BYTES) }
                return Downloaded(String(capped, Charsets.UTF_8), current)
            }
        }
        return null
    }

    private fun load(): ReadStore {
        if (!file.exists()) return ReadStore()
        return runCatching { json.decodeFromString<ReadStore>(file.readText()) }.getOrDefault(ReadStore())
    }

    private fun persist() {
        val store = ReadStore(
            articles = _articles.value,
            progress = _progress.value.values.toList(),
            deletedIds = deletedIds,
            deletedAt = deletedAt,
            speed = _speed.value,
            voice = _voice.value,
        )
        val task = {
            runCatching { AtomicFileWrite.writeText(file, json.encodeToString(store)) }
            Unit
        }
        if (AtomicFileWrite.isMainThread()) writer.execute(task) else writer.submit(task).get()
    }

    companion object {
        const val USER_AGENT = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 BuilderLauncher"
        const val MAX_BYTES = 1_500_000

        // An AMP copy enters the download queue from publisher HTML, so it must
        // pass the same public-host rule as the pasted start URL.
        internal fun queueableAmp(amp: String?): String? = amp?.let { Reads.fetchUrl(it) }

        internal fun readBounded(input: InputStream, maxBytes: Int = MAX_BYTES): ByteArray {
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var remaining = maxBytes.coerceAtLeast(0)
            while (remaining > 0) {
                val n = input.read(buf, 0, minOf(buf.size, remaining))
                if (n < 0) break
                out.write(buf, 0, n)
                remaining -= n
            }
            return out.toByteArray()
        }
    }
}
