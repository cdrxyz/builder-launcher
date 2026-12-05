package xyz.cdr.builderlauncher.stocks

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import xyz.cdr.builderlauncher.data.StockInsert
import xyz.cdr.builderlauncher.net.HttpClients
import java.io.File

@Serializable
data class WatchItem(
    val symbol: String,
    val name: String,
    val addedAt: Long = System.currentTimeMillis(),
    val price: Double? = null,
    val changePercent: Double? = null,
    val previousClose: Double? = null,
    val currency: String = "USD",
    val exchange: String = "",
)

class StocksRepository(
    context: Context,
    private val http: OkHttpClient = HttpClients.shared,
) {
    private val watchLock = Any()
    private val file = File(context.applicationContext.filesDir, "watchlist.json")
    private val deletedFile = File(context.applicationContext.filesDir, "watchlist-deleted.json")
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }
    private val _watch = MutableStateFlow(load())
    val watch: StateFlow<List<WatchItem>> = _watch.asStateFlow()
    private val _deletedWatchAt = MutableStateFlow(loadDeleted())
    val deletedWatchAt: StateFlow<Map<String, Long>> = _deletedWatchAt.asStateFlow()
    private val _quotes = MutableStateFlow<Map<String, StockQuote>>(emptyMap())
    val quotes: StateFlow<Map<String, StockQuote>> = _quotes.asStateFlow()
    private val _details = MutableStateFlow<Map<String, StockDetails>>(emptyMap())
    val details: StateFlow<Map<String, StockDetails>> = _details.asStateFlow()
    @Volatile private var marketPoints: List<StockPoint> = emptyList()
    @Volatile private var marketFetchedAt = 0L

    suspend fun search(query: String): List<StockHit> = withContext(Dispatchers.IO) {
        val q = query.trim()
        if (q.isEmpty()) return@withContext emptyList()
        val url = YahooFinance.SEARCH_HOST.toHttpUrl().newBuilder()
            .addQueryParameter("q", q)
            .addQueryParameter("quotesCount", "8")
            .addQueryParameter("newsCount", "0")
            .addQueryParameter("listsCount", "0")
            .build()
        runCatching {
            http.newCall(request(url)).execute().use { resp ->
                if (!resp.isSuccessful) return@use emptyList()
                YahooFinance.parseSearch(resp.body?.string().orEmpty())
            }
        }.getOrDefault(emptyList())
    }

    suspend fun add(query: String, insert: StockInsert = StockInsert.TOP): WatchItem? {
        val q = query.trim()
        if (q.isBlank()) return null
        val initial = _watch.value
        val existing = initial.firstOrNull { it.symbol.equals(q, ignoreCase = true) }
        if (existing != null) return existing
        if (initial.size >= Stocks.MAX) return null
        val hits = search(q)
        val hit = hits.firstOrNull { it.symbol.equals(q, ignoreCase = true) }
            ?: hits.singleOrNull()
            ?: hits.firstOrNull()
        val symbol = (hit?.symbol ?: q.takeIf { Stocks.looksLikeSymbol(it) }?.uppercase()) ?: return null
        val (item, isNew) = synchronized(watchLock) {
            val current = _watch.value
            val already = current.firstOrNull { it.symbol.equals(symbol, ignoreCase = true) }
            if (already != null) return@synchronized already to false
            if (current.size >= Stocks.MAX) return@synchronized null to false
            val created = WatchItem(symbol = symbol, name = hit?.name ?: symbol, exchange = hit?.exchange.orEmpty())
            clearDeleted(listOf(symbol))
            persist(Stocks.place(current, created, insert))
            created to true
        }
        if (item == null) return null
        if (isNew) refreshOne(symbol)
        return item
    }

    fun importHits(hits: List<StockHit>, insert: StockInsert = StockInsert.TOP): Int {
        if (hits.isEmpty()) return 0
        return synchronized(watchLock) {
            val current = _watch.value
            val added = mutableListOf<WatchItem>()
            for (hit in hits) {
                if (current.size + added.size >= Stocks.MAX) break
                val symbol = hit.symbol.uppercase()
                if (!Stocks.looksLikeSymbol(symbol)) continue
                if (current.any { it.symbol.equals(symbol, ignoreCase = true) }) continue
                if (added.any { it.symbol.equals(symbol, ignoreCase = true) }) continue
                added += WatchItem(
                    symbol = symbol,
                    name = hit.name.ifBlank { symbol },
                    exchange = hit.exchange,
                )
            }
            if (added.isEmpty()) return@synchronized 0
            clearDeleted(added.map { it.symbol })
            persist(Stocks.placeAll(current, added, insert))
            added.size
        }
    }

    fun move(from: Int, to: Int) {
        synchronized(watchLock) {
            persist(Stocks.move(_watch.value, from, to))
        }
    }

    fun replaceAll(next: List<WatchItem>, deletedAt: Map<String, Long> = _deletedWatchAt.value) {
        synchronized(watchLock) {
            persistDeleted(deletedAt)
            persist(next)
        }
    }

    fun replaceHits(hits: List<StockHit>): Int = synchronized(watchLock) {
        val next = hits.mapNotNull { hit ->
            val symbol = hit.symbol.uppercase()
            if (!Stocks.looksLikeSymbol(symbol)) null
            else WatchItem(
                symbol = symbol,
                name = hit.name.ifBlank { symbol },
                exchange = hit.exchange,
            )
        }.distinctBy { it.symbol }.take(Stocks.MAX)
        val keep = next.map { it.symbol }.toSet()
        val now = System.currentTimeMillis()
        val updatedDeleted = LinkedHashMap(_deletedWatchAt.value)
        _watch.value.forEach { old ->
            val sym = old.symbol.uppercase()
            if (sym !in keep) updatedDeleted[sym] = now
        }
        keep.forEach { updatedDeleted.remove(it) }
        persistDeleted(updatedDeleted)
        persist(next)
        _quotes.value = _quotes.value.filterKeys { it in keep }
        next.size
    }

    fun remove(symbol: String, now: Long = System.currentTimeMillis()) {
        synchronized(watchLock) {
            val sym = symbol.uppercase()
            persistDeleted(_deletedWatchAt.value + (sym to now))
            persist(_watch.value.filterNot { it.symbol.equals(symbol, ignoreCase = true) })
            _quotes.value = _quotes.value - sym
        }
    }

    suspend fun refreshQuotes() {
        val symbols = _watch.value.map { it.symbol }
        if (symbols.isEmpty()) return
        val fetched = mutableMapOf<String, StockQuote>()
        symbols.chunked(4).forEach { batch ->
            coroutineScope {
                batch.map { symbol ->
                    async { fetchChart(symbol, StockRange.D1)?.quote }
                }.awaitAll().forEach { quote ->
                    if (quote != null) fetched[quote.symbol] = quote
                }
            }
        }
        if (fetched.isEmpty()) return
        synchronized(watchLock) {
            _quotes.value = _quotes.value + fetched
            persist(
                _watch.value.map { item ->
                    val quote = fetched[item.symbol] ?: return@map item
                    item.copy(
                        name = quote.name.ifBlank { item.name },
                        price = quote.price,
                        changePercent = quote.changePercent,
                        previousClose = quote.previousClose,
                        currency = quote.currency,
                    )
                },
            )
        }
    }

    suspend fun chart(symbol: String, range: StockRange): StockChartData? = fetchChart(symbol, range)

    suspend fun details(symbol: String): StockDetails? = withContext(Dispatchers.IO) {
        coroutineScope {
            val longChart = async { fetchChart(symbol, "10y", "1wk") }
            val volChart = async { fetchChart(symbol, "3mo", "1d") }
            val stats = async { fetchTimeseries(symbol) }
            val market = async { marketWeekly() }
            val long = longChart.await()
            val vol = volChart.await()
            val fundamentals = stats.await()
            val base = long?.quote ?: vol?.quote ?: return@coroutineScope null
            val quote = base.copy(
                pe = fundamentals.pe,
                marketCap = fundamentals.marketCap,
                dividendYield = fundamentals.dividendYield,
                eps = fundamentals.eps,
                beta = Stocks.beta(long?.points.orEmpty(), market.await()),
                avgVolume = Stocks.avgVolume(vol?.volumes.orEmpty()),
            )
            val details = StockDetails(
                quote = quote,
                cagr = Stocks.performance(long?.points.orEmpty(), quote.price),
            )
            _details.value = _details.value + (quote.symbol to details)
            details
        }
    }

    private suspend fun refreshOne(symbol: String) {
        val quote = fetchChart(symbol, StockRange.D1)?.quote ?: return
        synchronized(watchLock) {
            _quotes.value = _quotes.value + (quote.symbol to quote)
            persist(
                _watch.value.map { item ->
                    if (!item.symbol.equals(quote.symbol, ignoreCase = true)) item
                    else item.copy(
                        name = quote.name.ifBlank { item.name },
                        price = quote.price,
                        changePercent = quote.changePercent,
                        previousClose = quote.previousClose,
                        currency = quote.currency,
                    )
                },
            )
        }
    }

    private suspend fun fetchChart(symbol: String, range: StockRange): StockChartData? =
        fetchChart(symbol, range.yahooRange, range.interval)

    private suspend fun fetchChart(symbol: String, range: String, interval: String): StockChartData? =
        withContext(Dispatchers.IO) {
            val url = YahooFinance.CHART_HOST.toHttpUrl().newBuilder()
                .addPathSegment(symbol)
                .addQueryParameter("range", range)
                .addQueryParameter("interval", interval)
                .addQueryParameter("includePrePost", "true")
                .build()
            runCatching {
                http.newCall(request(url)).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    YahooFinance.parseChart(resp.body?.string().orEmpty())
                }
            }.getOrNull()
        }

    private suspend fun fetchTimeseries(symbol: String): StockFundamentals = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis() / 1000
        val start = now - 400L * 86_400L
        val url = YahooFinance.TIMESERIES_HOST.toHttpUrl().newBuilder()
            .addPathSegment(symbol)
            .addQueryParameter("symbol", symbol)
            .addQueryParameter("type", YahooFinance.TIMESERIES_TYPES)
            .addQueryParameter("period1", start.toString())
            .addQueryParameter("period2", now.toString())
            .build()
        runCatching {
            http.newCall(request(url)).execute().use { resp ->
                if (!resp.isSuccessful) return@use StockFundamentals()
                YahooFinance.parseTimeseries(resp.body?.string().orEmpty())
            }
        }.getOrDefault(StockFundamentals())
    }

    private suspend fun marketWeekly(): List<StockPoint> {
        val now = System.currentTimeMillis()
        if (marketPoints.size >= 30 && now - marketFetchedAt < 6 * 60 * 60 * 1000L) return marketPoints
        val chart = fetchChart(YahooFinance.MARKET_SYMBOL, "10y", "1wk")
        val points = chart?.points.orEmpty()
        if (points.size >= 30) {
            marketPoints = points
            marketFetchedAt = now
        }
        return points
    }

    private fun request(url: okhttp3.HttpUrl): Request =
        Request.Builder()
            .url(url)
            .header("User-Agent", YahooFinance.USER_AGENT)
            .header("Accept", "application/json")
            .get()
            .build()

    private fun clearDeleted(symbols: Collection<String>) {
        val keys = symbols.map { it.uppercase() }.toSet()
        if (_deletedWatchAt.value.keys.none { it in keys }) return
        persistDeleted(_deletedWatchAt.value - keys)
    }

    private fun persistDeleted(next: Map<String, Long>) {
        _deletedWatchAt.value = next
        AtomicFileWrite.writeText(deletedFile, json.encodeToString(next))
    }

    private fun loadDeleted(): Map<String, Long> {
        if (!deletedFile.exists()) return emptyMap()
        return runCatching {
            json.decodeFromString<Map<String, Long>>(deletedFile.readText())
        }.getOrDefault(emptyMap())
    }

    private fun persist(next: List<WatchItem>) {
        _watch.value = next
        AtomicFileWrite.writeText(file, json.encodeToString(next))
    }

    private fun load(): List<WatchItem> {
        if (!file.exists()) return emptyList()
        return runCatching {
            json.decodeFromString<List<WatchItem>>(file.readText())
        }.getOrDefault(emptyList())
    }
}
