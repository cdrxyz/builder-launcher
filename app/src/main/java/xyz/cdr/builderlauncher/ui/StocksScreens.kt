@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package xyz.cdr.builderlauncher.ui

import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.commands.PromptRouting
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.data.ListReorder
import xyz.cdr.builderlauncher.data.StockInsert
import xyz.cdr.builderlauncher.stocks.StockCagr
import xyz.cdr.builderlauncher.stocks.StockChartData
import xyz.cdr.builderlauncher.stocks.StockDetails
import xyz.cdr.builderlauncher.stocks.StockHit
import xyz.cdr.builderlauncher.stocks.StockQuote
import xyz.cdr.builderlauncher.stocks.StockRange
import xyz.cdr.builderlauncher.stocks.Stocks
import xyz.cdr.builderlauncher.stocks.StocksCsv
import xyz.cdr.builderlauncher.stocks.StocksRepository
import xyz.cdr.builderlauncher.stocks.WatchItem
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Gain
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.LocalTokens
import xyz.cdr.builderlauncher.ui.theme.Loss
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.ui.theme.ThemeChrome
import xyz.cdr.builderlauncher.ui.theme.ThemedBadge
import xyz.cdr.builderlauncher.ui.theme.ThemedRow

@Composable
internal fun ColumnScope.StocksListScreen(
    stocks: StocksRepository,
    watch: List<WatchItem>,
    quotes: Map<String, StockQuote>,
    stockHits: List<StockHit>,
    stockBusy: Boolean,
    prompt: Char,
    input: String,
    hardware: Boolean,
    onBack: () -> Unit,
    onOpenSettings: () -> Unit,
    onAddTicker: (String) -> Unit,
    onOpenDetail: (String) -> Unit,
    onValue: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (SlashCommand) -> Unit,
    onHub: () -> Unit,
) {
    val searching = PromptRouting.screenOwns('$', prompt) && Stocks.queryFromInput(input).isNotEmpty()
    ScreenHeader(
        title = Stocks.COMMAND,
        leading = {
            ScreenBack(Stocks.BACK, onBack = onBack)
        },
        trailing = {
            GearIcon(
                Modifier
                    .semantics { contentDescription = "stocks settings" }
                    .clickable(onClick = onOpenSettings)
                    .padding(vertical = 6.dp),
            )
        },
    )
    Spacer(Modifier.height(8.dp))
    var dragFrom by remember { mutableStateOf<Int?>(null) }
    var dragTo by remember { mutableStateOf<Int?>(null) }
    var dragY by remember { mutableFloatStateOf(0f) }
    var rowHeight by remember { mutableFloatStateOf(0f) }
    var selectedHit by remember { mutableIntStateOf(-1) }
    val listState = rememberLazyListState()
    LaunchedEffect(searching, stockHits.size, input) {
        selectedHit = -1
    }
    LaunchedEffect(selectedHit, searching) {
        if (searching && selectedHit in stockHits.indices) {
            listState.animateScrollToItem(selectedHit)
        }
    }
    val tokens = LocalTokens.current
    val gapDp = if (tokens.chrome == ThemeChrome.IOS || tokens.chrome == ThemeChrome.PLAIN) 0.dp else tokens.listGap
    val gap = with(LocalDensity.current) { gapDp.toPx() }
    val liveWatch = rememberUpdatedState(watch)
    LazyColumn(state = listState, modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(gapDp)) {
        if (searching) {
            if (stockHits.isEmpty()) {
                item {
                    Text(if (stockBusy) "Searching tickers…" else "No ticker matches", color = Dim)
                }
            }
            itemsIndexed(stockHits, key = { _, it -> "h" + it.symbol }) { hitIdx, hit ->
                val isSelected = hitIdx == selectedHit
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onAddTicker(hit.symbol) }
                        .padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            if (isSelected) "▸ ${hit.symbol}" else hit.symbol,
                            color = if (isSelected) Accent else Paper,
                        )
                        Text(hit.name, color = Dim, style = MaterialTheme.typography.bodyMedium)
                    }
                    if (hit.exchange.isNotBlank()) {
                        Text(hit.exchange, color = Dim, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        } else {
            if (watch.isEmpty()) {
                item {
                    Text("Type \$AAPL to add a ticker.", color = Dim)
                }
            }
            itemsIndexed(watch, key = { _, it -> it.symbol }) { index, item ->
                val quote = quotes[item.symbol]
                val price = quote?.price ?: item.price
                val percent = quote?.changePercent ?: item.changePercent
                val up = (percent ?: 0.0) >= 0.0
                val tone = if (up) Gain else Loss
                val lifting = dragFrom == index
                val stepPx = (rowHeight + gap).takeIf { it > 1f } ?: 0f
                val shift = when {
                    lifting -> dragY
                    dragFrom != null && dragTo != null && stepPx > 0f ->
                        ListReorder.neighborOffset(index, dragFrom!!, dragTo!!, stepPx)
                    else -> 0f
                }
                ThemedRow(
                    modifier = Modifier
                        .zIndex(if (lifting) 1f else 0f)
                        .graphicsLayer { translationY = shift }
                        .onSizeChanged { rowHeight = it.height.toFloat() }
                        .then(if (dragFrom == null) Modifier.animateItem() else Modifier),
                    last = index == watch.lastIndex,
                ) {
                    Row(
                        Modifier
                            .weight(1f)
                            .pointerInput(item.symbol) {
                                detectDragGesturesAfterLongPress(
                                    onDragStart = {
                                        val i = ListReorder.liveIndex(liveWatch.value) { it.symbol == item.symbol }
                                        if (i < 0) return@detectDragGesturesAfterLongPress
                                        dragFrom = i
                                        dragTo = i
                                        dragY = 0f
                                    },
                                    onDragEnd = {
                                        val from = dragFrom
                                        val to = dragTo
                                        dragFrom = null
                                        dragTo = null
                                        dragY = 0f
                                        if (from != null && to != null) stocks.move(from, to)
                                    },
                                    onDragCancel = {
                                        dragFrom = null
                                        dragTo = null
                                        dragY = 0f
                                    },
                                    onDrag = { change, amount ->
                                        change.consume()
                                        dragY += amount.y
                                        val from = dragFrom ?: return@detectDragGesturesAfterLongPress
                                        val step = (rowHeight + gap).takeIf { it > 1f }
                                            ?: return@detectDragGesturesAfterLongPress
                                        dragTo = ListReorder.targetIndex(from, dragY, step, liveWatch.value.lastIndex)
                                    },
                                )
                            }
                            .clickable { onOpenDetail(item.symbol) }
                            .padding(vertical = if (tokens.tui) 6.dp else 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(item.symbol, color = Paper)
                            Text(
                                quote?.name ?: item.name,
                                color = Dim,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                if (price != null) Stocks.formatPrice(price, quote?.currency ?: item.currency) else "—",
                                color = Paper,
                            )
                            ThemedBadge(
                                text = if (percent != null) Stocks.formatPercent(percent) else "—",
                                tone = if (percent == null) Dim else tone,
                            )
                        }
                    }
                    DeleteIcon(
                        Modifier
                            .semantics { contentDescription = "delete stock" }
                            .clickable { stocks.remove(item.symbol) }
                            .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                    )
                }
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    CommandBar(
        prompt = prompt,
        value = input,
        hardware = hardware,
        onValue = onValue,
        onPick = onPick,
        onClearMode = onClearMode,
        onSubmit = onSubmit,
        onSlash = onSlash,
        onHub = onHub,
        hasResults = searching && stockHits.isNotEmpty(),
        onResultUp = {
            if (searching && stockHits.isNotEmpty()) {
                selectedHit = if (selectedHit < 0) stockHits.lastIndex else (selectedHit - 1).mod(stockHits.size)
            }
        },
        onResultDown = {
            if (searching && stockHits.isNotEmpty()) {
                selectedHit = if (selectedHit < 0) 0 else (selectedHit + 1).mod(stockHits.size)
            }
        },
        onResultSubmit = {
            val hit = if (searching) stockHits.getOrNull(selectedHit) else null
            if (hit != null) {
                onAddTicker(hit.symbol)
                true
            } else {
                false
            }
        },
    )
}

@Composable
internal fun ColumnScope.StockDetailScreen(
    symbol: String,
    watch: List<WatchItem>,
    quotes: Map<String, StockQuote>,
    stockChart: StockChartData?,
    stockDetails: StockDetails?,
    stockRange: StockRange,
    stockScrub: Int?,
    onBack: () -> Unit,
    onSelectScrub: (Int?) -> Unit,
    onSelectRange: (StockRange) -> Unit,
) {
    val day = stockChart?.quote ?: quotes[symbol]
    val extra = stockDetails?.quote
    val live = quotes[symbol]
    val quote = day?.copy(
        pe = extra?.pe,
        marketCap = extra?.marketCap,
        dividendYield = extra?.dividendYield,
        eps = extra?.eps,
        beta = extra?.beta,
        avgVolume = extra?.avgVolume,
        extendedLabel = live?.extendedLabel ?: day.extendedLabel ?: extra?.extendedLabel,
        extendedPrice = live?.extendedPrice ?: day.extendedPrice ?: extra?.extendedPrice,
        extendedChange = live?.extendedChange ?: day.extendedChange ?: extra?.extendedChange,
        extendedPercent = live?.extendedPercent ?: day.extendedPercent ?: extra?.extendedPercent,
    ) ?: extra
    val item = watch.firstOrNull { it.symbol.equals(symbol, ignoreCase = true) }
    val name = quote?.name ?: item?.name ?: symbol
    val points = stockChart?.points.orEmpty()
    val scrubPoint = stockScrub?.let { points.getOrNull(it) }
    val currency = quote?.currency ?: item?.currency ?: "USD"
    val livePrice = quote?.price ?: item?.price
    val liveChange = quote?.change
    val livePercent = quote?.changePercent ?: item?.changePercent
    val baseline = scrubPoint?.let { Stocks.scrubBaseline(points, stockRange, quote?.previousClose) }
    val price = scrubPoint?.close ?: livePrice
    val change = if (scrubPoint != null && baseline != null) scrubPoint.close - baseline else liveChange
    val percent = if (scrubPoint != null && baseline != null && baseline != 0.0) {
        (scrubPoint.close - baseline) / baseline * 100.0
    } else {
        livePercent
    }
    val up = (percent ?: 0.0) >= 0.0
    val tone = if (up) Gain else Loss
    val chartUp = (livePercent ?: 0.0) >= 0.0
    val changeLine = when {
        change != null && percent != null ->
            "${Stocks.formatChange(change)} (${Stocks.formatPercent(percent)})"
        percent != null -> Stocks.formatPercent(percent)
        else -> ""
    }
    val dateLine = scrubPoint?.let { Stocks.formatChartTime(it.time, stockRange) }.orEmpty()
    val extendedLine = if (scrubPoint == null) quote?.let { Stocks.formatExtended(it) }.orEmpty() else ""
    Column(
        modifier = Modifier
            .weight(1f)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
    ) {
        Text(
            Stocks.BACK,
            color = Accent,
            modifier = Modifier
                .clickable(onClick = onBack)
                .padding(vertical = 6.dp),
        )
        Spacer(Modifier.height(8.dp))
        Text(symbol, style = MaterialTheme.typography.headlineLarge, color = Paper)
        Text(name, color = Dim, style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.height(12.dp))
        Text(
            if (price != null) Stocks.formatPrice(price, currency) else "—",
            style = MaterialTheme.typography.headlineLarge,
            color = Paper,
        )
        if (changeLine.isNotBlank()) {
            Text(changeLine, color = tone, style = MaterialTheme.typography.bodyMedium)
        }
        if (dateLine.isNotBlank()) {
            Text(dateLine, color = Dim, style = MaterialTheme.typography.bodyMedium)
        }
        if (extendedLine.isNotBlank()) {
            val extendedUp = (quote?.extendedChange ?: 0.0) >= 0.0
            Text(
                extendedLine,
                color = if (extendedUp) Gain else Loss,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        Spacer(Modifier.height(16.dp))
        StockChart(
            points = points,
            up = chartUp,
            selectedIndex = stockScrub,
            onSelect = onSelectScrub,
            modifier = Modifier.fillMaxWidth().height(180.dp),
        )
        Spacer(Modifier.height(12.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            StockRange.entries.forEach { range ->
                Text(
                    range.label,
                    color = if (range == stockRange) Accent else Dim,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .clickable { onSelectRange(range) }
                        .padding(vertical = 6.dp, horizontal = 2.dp),
                )
            }
        }
        Spacer(Modifier.height(16.dp))
        val statsQuote = quote
        if (statsQuote != null) {
            Stocks.quoteStats(statsQuote).forEach { StockStatPair(it) }
        }
        Spacer(Modifier.height(16.dp))
        Text("CAGR", color = Dim, style = MaterialTheme.typography.labelSmall)
        Stocks.cagrStats(stockDetails?.cagr ?: StockCagr()).forEach { StockStatPair(it) }
    }
}

@Composable
internal fun StockSettingsScreen(
    stockInsert: StockInsert,
    watch: List<WatchItem>,
    onBack: () -> Unit,
    onSelectInsert: (StockInsert) -> Unit,
    onCopyList: (String) -> Unit,
    onPasteAdd: () -> Unit,
    onReplaceList: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                Stocks.BACK,
                color = Accent,
                modifier = Modifier
                    .clickable(onClick = onBack)
                    .padding(vertical = 6.dp),
            )
            Text("stocks", color = Dim)
        }
        Spacer(Modifier.height(16.dp))
        Text("New stocks", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            StockInsert.entries.forEach { insert ->
                Text(
                    insert.name.lowercase(),
                    color = if (stockInsert == insert) Accent else Dim,
                    modifier = Modifier.clickable { onSelectInsert(insert) },
                )
            }
        }
        Text(
            if (stockInsert == StockInsert.BOTTOM) {
                "New tickers go to the bottom of the list."
            } else {
                "New tickers go to the top of the list."
            },
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(20.dp))
        Text("Import / export", color = Dim, style = MaterialTheme.typography.labelSmall)
        Text(
            "${watch.size} of ${Stocks.MAX} tickers",
            color = Paper,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(top = 8.dp, bottom = 8.dp),
        )
        Text(
            "copy list",
            color = Paper,
            modifier = Modifier
                .clickable { onCopyList(StocksCsv.export(watch)) }
                .padding(vertical = 8.dp),
        )
        Text(
            "paste (add)",
            color = Paper,
            modifier = Modifier
                .clickable(onClick = onPasteAdd)
                .padding(vertical = 8.dp),
        )
        Text(
            "replace list",
            color = Paper,
            modifier = Modifier
                .clickable(onClick = onReplaceList)
                .padding(vertical = 8.dp),
        )
        Spacer(Modifier.height(8.dp))
        Text(
            "Copy writes Exchange,Ticker,Name. Paste adds tickers from the clipboard and skips ones already on the list. Replace swaps the whole list for the clipboard. New tickers from paste follow the top/bottom setting.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(10.dp))
        Text(
            "Accepted: our CSV, an Apple Stocks Symbol,Name export, or one ticker per line. Cap is ${Stocks.MAX}.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
internal fun StocksDataEffects(
    page: Page,
    prompt: Char,
    input: String,
    stockSymbol: String?,
    stockRange: StockRange,
    stockDetails: StockDetails?,
    stocks: StocksRepository,
    onStockHits: (List<StockHit>) -> Unit,
    onStockBusy: (Boolean) -> Unit,
    onStockChart: (StockChartData?) -> Unit,
    onStockDetails: (StockDetails?) -> Unit,
    onClearScrub: () -> Unit,
) {
    LaunchedEffect(page, input, prompt) {
        if (page != Page.Stocks || !PromptRouting.screenOwns('$', prompt)) {
            onStockHits(emptyList())
            return@LaunchedEffect
        }
        val q = Stocks.queryFromInput(input)
        if (q.isEmpty()) {
            onStockHits(emptyList())
            onStockBusy(false)
            return@LaunchedEffect
        }
        onStockBusy(true)
        delay(280)
        onStockHits(stocks.search(q))
        onStockBusy(false)
    }
    LaunchedEffect(page, stockSymbol, stockRange) {
        onClearScrub()
        val symbol = stockSymbol
        if (page != Page.StockDetail || symbol.isNullOrBlank()) {
            onStockChart(null)
            return@LaunchedEffect
        }
        onStockChart(stocks.chart(symbol, stockRange))
    }
    LaunchedEffect(page, stockSymbol) {
        val symbol = stockSymbol
        if (page != Page.StockDetail || symbol.isNullOrBlank()) return@LaunchedEffect
        if (!stockDetails?.quote?.symbol.equals(symbol, ignoreCase = true)) {
            onStockDetails(null)
        }
        onStockDetails(stocks.details(symbol))
    }
}

internal fun importStockTickers(
    ctx: Context,
    scope: CoroutineScope,
    stocks: StocksRepository,
    insert: StockInsert,
    raw: String,
    replace: Boolean = false,
    onDone: () -> Unit,
) {
    val text = Stocks.queryFromInput(raw).ifBlank { raw }
    val hits = StocksCsv.parse(text)
    if (hits.isEmpty()) {
        Toast.makeText(ctx, "No tickers in clipboard", Toast.LENGTH_SHORT).show()
        return
    }
    val count = if (replace) stocks.replaceHits(hits) else stocks.importHits(hits, insert)
    Toast.makeText(
        ctx,
        when {
            replace -> "Loaded $count"
            count == 0 -> "Already on the list"
            else -> "Added $count"
        },
        Toast.LENGTH_SHORT,
    ).show()
    onDone()
    if (count > 0) {
        scope.launch { stocks.refreshQuotes() }
    }
}
