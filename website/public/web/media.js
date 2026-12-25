export const STOCKS_MAX = 100;
export const PODCAST_CONTINUE = 3;
export const ALL_RECENT = '… all recent episodes >';
export const ALL_NEXT = '… all next episodes >';
export const PODCAST_NEW = 5;
export const FINISH_REMAINING_MS = 30_000;
export const HOME_MARK_IDLE_MS = 8_000;

export function homePodcastMark(playing, episodeLoaded, pausedForMs, idleMs = HOME_MARK_IDLE_MS) {
	if (playing && episodeLoaded) return 'PAUSE';
	if (episodeLoaded && pausedForMs != null && pausedForMs < idleMs) return 'PLAY';
	return 'HEADPHONES';
}

export function podcastIndexShowsArticle(articlePlaying, articleLoaded, podcastPlaying, owner = null) {
	if (articlePlaying) return true;
	if (podcastPlaying) return false;
	if (owner && owner !== 'article') return false;
	return Boolean(articleLoaded);
}

export function sessionPlayStartsArticle({ owner, pageVisible }) {
	return owner === 'article' && !pageVisible;
}

export function watchlist(doc) {
	return Array.isArray(doc?.watchlist) ? doc.watchlist : [];
}

export function looksLikeSymbol(query) {
	const q = String(query || '')
		.trim()
		.toUpperCase();
	if (q.length < 1 || q.length > 8) return false;
	return [...q].every((ch) => /[A-Z0-9.\-^]/.test(ch));
}

export function formatPrice(price, currency = 'USD') {
	if (price == null || Number.isNaN(price)) return '';
	const amount =
		price >= 1000
			? price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
			: price.toFixed(2);
	if (!currency || currency.toUpperCase() === 'USD') return `$${amount}`;
	return `${amount} ${currency}`;
}

export function formatPercent(percent) {
	if (percent == null || Number.isNaN(percent)) return '';
	const sign = percent >= 0 ? '+' : '';
	return `${sign}${percent.toFixed(2)}%`;
}

export function addTicker(list, item, insert = 'TOP') {
	const symbol = String(item.symbol || '')
		.trim()
		.toUpperCase();
	if (!symbol) return list;
	if ((list || []).some((row) => String(row.symbol).toUpperCase() === symbol)) return list;
	if ((list || []).length >= STOCKS_MAX) return list;
	const entry = { ...item, symbol, addedAt: item.addedAt || Date.now() };
	if (String(insert || 'TOP').toUpperCase() === 'BOTTOM') return [...(list || []), entry];
	return [entry, ...(list || [])];
}

export function removeTicker(list, symbol) {
	const key = String(symbol || '').toUpperCase();
	return (list || []).filter((row) => String(row.symbol).toUpperCase() !== key);
}

export function moveTicker(list, from, to) {
	const rows = Array.isArray(list) ? list.slice() : [];
	if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return rows;
	const [item] = rows.splice(from, 1);
	rows.splice(to, 0, item);
	return rows;
}

export function watchlistToCsv(list) {
	return (list || [])
		.map((item) => String(item?.symbol || '').trim().toUpperCase())
		.filter(Boolean)
		.join(', ');
}

export function parseWatchlistCsv(raw, now = Date.now()) {
	const tokens = String(raw || '')
		.split(/[\r\n,;]+/)
		.map((s) => s.trim().toUpperCase())
		.filter((s) => looksLikeSymbol(s));
	const seen = new Set();
	const out = [];
	for (const symbol of tokens) {
		if (seen.has(symbol)) continue;
		seen.add(symbol);
		out.push({ symbol, name: symbol, exchange: '', addedAt: now });
		if (out.length >= STOCKS_MAX) break;
	}
	return out;
}

export function chunkList(list, size = 40) {
	const rows = Array.isArray(list) ? list : [];
	const step = Math.max(1, Number(size) || 40);
	const out = [];
	for (let i = 0; i < rows.length; i += step) out.push(rows.slice(i, i + step));
	return out;
}

export function parseYahooSearch(raw, limit = 8) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return [];
	}
	const quotes = root?.quotes;
	if (!Array.isArray(quotes)) return [];
	const hits = [];
	for (const obj of quotes) {
		const symbol = String(obj?.symbol || '')
			.toUpperCase()
			.trim();
		if (!symbol) continue;
		hits.push({
			symbol,
			name: obj.shortname || obj.longname || obj.shortName || symbol,
			type: obj.typeDisp || obj.quoteType || '',
			exchange: obj.exchDisp || obj.exchange || '',
		});
		if (hits.length >= limit) break;
	}
	const seen = new Set();
	return hits.filter((hit) => (seen.has(hit.symbol) ? false : (seen.add(hit.symbol), true)));
}

export const STOCK_RANGES = [
	{ label: '1D', range: '1d', interval: '5m' },
	{ label: '1W', range: '5d', interval: '15m' },
	{ label: '1M', range: '1mo', interval: '1d' },
	{ label: '3M', range: '3mo', interval: '1d' },
	{ label: '1Y', range: '1y', interval: '1d' },
	{ label: '5Y', range: '5y', interval: '1wk' },
];

export const SPEED_STEPS = [0.8, 1, 1.1, 1.2, 1.4, 1.6, 1.8, 2, 2.5, 3];

export function parseYahooChart(raw) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return null;
	}
	const result = root?.chart?.result?.[0];
	const meta = result?.meta;
	const symbol = String(meta?.symbol || '')
		.toUpperCase()
		.trim();
	const price = num(meta?.regularMarketPrice);
	if (!symbol || price == null) return null;
	const previous = num(meta?.chartPreviousClose) ?? num(meta?.previousClose) ?? price;
	const change = price - previous;
	const changePercent = previous === 0 ? 0 : (change / previous) * 100;
	const quoteArr = result?.indicators?.quote?.[0] || {};
	const timestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
	const closes = Array.isArray(quoteArr.close) ? quoteArr.close : [];
	const volumes = Array.isArray(quoteArr.volume) ? quoteArr.volume : [];
	const points = [];
	for (let i = 0; i < timestamps.length; i++) {
		const close = num(closes[i]);
		if (close == null) continue;
		points.push({ time: Number(timestamps[i]), close });
	}
	const highs = (quoteArr.high || []).map(num).filter((n) => n != null);
	const lows = (quoteArr.low || []).map(num).filter((n) => n != null);
	const volNums = volumes.map((v) => (v == null ? null : Number(v))).filter((n) => Number.isFinite(n));
	return {
		symbol,
		name: meta.shortName || meta.longName || symbol,
		price,
		previousClose: previous,
		change,
		changePercent,
		currency: meta.currency || 'USD',
		exchange: meta.exchangeName || meta.fullExchangeName || '',
		open: num(meta.regularMarketOpen) ?? num((quoteArr.open || []).find((n) => n != null)),
		high: num(meta.regularMarketDayHigh) ?? (highs.length ? Math.max(...highs) : null),
		low: num(meta.regularMarketDayLow) ?? (lows.length ? Math.min(...lows) : null),
		volume: num(meta.regularMarketVolume) ?? (volNums.length ? volNums[volNums.length - 1] : null),
		week52High: num(meta.fiftyTwoWeekHigh),
		week52Low: num(meta.fiftyTwoWeekLow),
		points,
		volumes: volNums,
		...extendedQuote(meta),
	};
}

export function formatVolume(volume) {
	if (volume == null || Number.isNaN(volume)) return '—';
	const abs = Math.abs(volume);
	if (abs >= 1_000_000_000) return `${(volume / 1_000_000_000).toFixed(1)}B`;
	if (abs >= 1_000_000) return `${(volume / 1_000_000).toFixed(1)}M`;
	if (abs >= 1_000) return `${(volume / 1_000).toFixed(1)}K`;
	return String(volume);
}

export function formatNumber(value) {
	if (value == null || Number.isNaN(value)) return '—';
	if (Math.abs(value) >= 1000) {
		return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	}
	return value.toFixed(2);
}

export function formatRatio(value, decimals = 2) {
	if (value == null || Number.isNaN(value)) return '—';
	return value.toFixed(decimals);
}

export function formatCompact(value, prefix = '') {
	if (value == null || Number.isNaN(value)) return '—';
	const abs = Math.abs(value);
	if (abs >= 1_000_000_000_000) return `${prefix}${(value / 1_000_000_000_000).toFixed(1)}T`;
	if (abs >= 1_000_000_000) return `${prefix}${(value / 1_000_000_000).toFixed(1)}B`;
	if (abs >= 1_000_000) return `${prefix}${(value / 1_000_000).toFixed(1)}M`;
	if (abs >= 1_000) return `${prefix}${(value / 1_000).toFixed(1)}K`;
	return prefix + formatNumber(value);
}

export function formatMarketCap(value) {
	return formatCompact(value, '$');
}

export function formatYield(ratio) {
	if (ratio == null || Number.isNaN(ratio)) return '—';
	const percent = Math.abs(ratio) <= 1 ? ratio * 100 : ratio;
	return `${percent.toFixed(2)}%`;
}

export const YEAR_SEC = 365.25 * 86_400;
export const WEEK_SEC = 7 * 86_400;
export const MARKET_SYMBOL = 'SPY';

export function cagr(start, end, years) {
	if (!(start > 0) || !(end > 0) || !(years > 0)) return null;
	return (end / start) ** (1 / years) - 1;
}

export function closeBefore(points, target, maxSkewSec = 21 * 86_400) {
	let hit = null;
	for (const point of points || []) {
		if (point.time <= target && (!hit || point.time > hit.time)) hit = point;
	}
	if (!hit || target - hit.time > maxSkewSec) return null;
	return hit;
}

export function performance(points, endPrice, nowSec) {
	const list = points || [];
	const now = nowSec || list[list.length - 1]?.time || 0;
	if (list.length < 2 || !(endPrice > 0) || !(now > 0)) return { y1: null, y3: null, y5: null, y10: null };
	const at = (years) => {
		const target = now - years * YEAR_SEC;
		const start = closeBefore(list, target);
		if (!start) return null;
		const actualYears = (now - start.time) / YEAR_SEC;
		if (actualYears < years * 0.85) return null;
		const rate = cagr(start.close, endPrice, actualYears);
		return rate == null ? null : rate * 100;
	};
	return { y1: at(1), y3: at(3), y5: at(5), y10: at(10) };
}

export function weeklyReturns(points) {
	const sorted = [...(points || [])].sort((a, b) => a.time - b.time);
	const out = new Map();
	for (let i = 1; i < sorted.length; i++) {
		const prev = sorted[i - 1].close;
		const cur = sorted[i].close;
		if (prev > 0) out.set(Math.floor(sorted[i].time / WEEK_SEC), cur / prev - 1);
	}
	return out;
}

export function beta(stock, market, nowSec) {
	const now = nowSec || stock?.[stock.length - 1]?.time || 0;
	if ((stock || []).length < 30 || (market || []).length < 30 || !(now > 0)) return null;
	const cutoff = now - 5 * YEAR_SEC;
	const stockRet = weeklyReturns(stock.filter((p) => p.time >= cutoff));
	const marketRet = weeklyReturns(market.filter((p) => p.time >= cutoff));
	const keys = [...stockRet.keys()].filter((k) => marketRet.has(k)).sort((a, b) => a - b);
	if (keys.length < 26) return null;
	const xs = keys.map((k) => marketRet.get(k));
	const ys = keys.map((k) => stockRet.get(k));
	const xMean = xs.reduce((a, b) => a + b, 0) / xs.length;
	const yMean = ys.reduce((a, b) => a + b, 0) / ys.length;
	let cov = 0;
	let varX = 0;
	for (let i = 0; i < xs.length; i++) {
		const dx = xs[i] - xMean;
		cov += dx * (ys[i] - yMean);
		varX += dx * dx;
	}
	if (varX === 0) return null;
	return cov / varX;
}

export function avgVolume(volumes) {
	if (!volumes?.length) return null;
	return Math.round(volumes.reduce((a, b) => a + b, 0) / volumes.length);
}

export function formatExtended(quote) {
	const label = String(quote?.extendedLabel || '').trim();
	const extendedPrice = quote?.extendedPrice;
	if (!label || extendedPrice == null) return '';
	const price = formatPrice(extendedPrice, quote.currency);
	const change = quote.extendedChange;
	const percent = quote.extendedPercent;
	if (change != null && percent != null) {
		return `${label} ${price} ${formatChange(change)} (${formatPercent(percent)})`;
	}
	return `${label} ${price}`;
}

export function parseTimeseries(raw) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return {};
	}
	const result = root?.timeseries?.result;
	if (!Array.isArray(result)) return {};
	const values = {};
	for (const obj of result) {
		if (!obj || typeof obj !== 'object') continue;
		const type =
			obj.meta?.type?.[0] ||
			Object.keys(obj).find((key) => key !== 'meta' && key !== 'timestamp');
		if (!type) continue;
		const n = latestNumber(obj);
		if (n != null) values[type] = n;
	}
	return {
		pe: values.trailingPeRatio ?? null,
		marketCap: values.trailingMarketCap ?? null,
		dividendYield: values.trailingDividendYield ?? null,
		eps: values.trailingDilutedEPS ?? null,
	};
}

export function quoteStats(quote) {
	return [
		{ leftLabel: 'Open', leftValue: formatNumber(quote?.open), rightLabel: 'High', rightValue: formatNumber(quote?.high) },
		{ leftLabel: 'Low', leftValue: formatNumber(quote?.low), rightLabel: 'Vol', rightValue: formatVolume(quote?.volume) },
		{ leftLabel: 'P/E', leftValue: formatRatio(quote?.pe), rightLabel: 'Mkt Cap', rightValue: formatMarketCap(quote?.marketCap) },
		{ leftLabel: 'EPS', leftValue: formatRatio(quote?.eps), rightLabel: 'Yield', rightValue: formatYield(quote?.dividendYield) },
		{ leftLabel: 'Beta', leftValue: formatRatio(quote?.beta), rightLabel: 'Avg Vol', rightValue: quote?.avgVolume != null ? formatVolume(quote.avgVolume) : '—' },
		{ leftLabel: '52W H', leftValue: formatNumber(quote?.week52High), rightLabel: '52W L', rightValue: formatNumber(quote?.week52Low) },
	];
}

export function cagrStats(cagrRow) {
	const row = cagrRow || {};
	return [
		{ leftLabel: '1Y', leftValue: row.y1 != null ? formatPercent(row.y1) : '—', rightLabel: '3Y', rightValue: row.y3 != null ? formatPercent(row.y3) : '—' },
		{ leftLabel: '5Y', leftValue: row.y5 != null ? formatPercent(row.y5) : '—', rightLabel: '10Y', rightValue: row.y10 != null ? formatPercent(row.y10) : '—' },
	];
}

function latestNumber(obj) {
	const key = Object.keys(obj).find((k) => k !== 'meta' && k !== 'timestamp');
	if (!key || !Array.isArray(obj[key]) || !obj[key].length) return null;
	const last = obj[key][obj[key].length - 1];
	if (!last || typeof last !== 'object') return null;
	return num(last.reportedValue?.raw) ?? num(last.dataValue) ?? num(last.raw);
}

function extendedQuote(meta) {
	const nowSec = Math.floor(Date.now() / 1000);
	const label = extendedSession(nowSec, meta?.hasPrePostMarketData === true, meta?.currentTradingPeriod);
	const extendedPrice = label ? num(meta?.fulldayPrice) : null;
	if (!label || extendedPrice == null) return {};
	return {
		extendedLabel: label,
		extendedPrice,
		extendedChange: num(meta?.fulldayChange),
		extendedPercent: num(meta?.fulldayChangePercent),
	};
}

function extendedSession(nowSec, hasPrePost, periods) {
	if (!hasPrePost || !periods) return null;
	const preStart = num(periods.pre?.start);
	const preEnd = num(periods.pre?.end);
	const regStart = num(periods.regular?.start);
	const regEnd = num(periods.regular?.end);
	const postStart = num(periods.post?.start);
	const postEnd = num(periods.post?.end);
	if (preStart != null && preEnd != null && nowSec >= preStart && nowSec <= preEnd) return 'Pre-Market';
	if (postStart != null && postEnd != null && nowSec >= postStart && nowSec <= postEnd) return 'After Hours';
	if (regStart != null && regEnd != null && nowSec >= regStart && nowSec <= regEnd) return null;
	if (regEnd != null && nowSec > regEnd) return 'After Hours';
	if (preStart != null && nowSec < preStart) return 'After Hours';
	return null;
}

export function formatChange(change) {
	if (change == null || Number.isNaN(change)) return '';
	const sign = change >= 0 ? '+' : '';
	return `${sign}${change.toFixed(2)}`;
}

export function indexAt(x, width, count) {
	if (count <= 1 || width <= 0) return 0;
	const t = Math.min(1, Math.max(0, x / width));
	return Math.round(t * (count - 1));
}

export function scrubBaseline(points, rangeLabel, previousClose) {
	if (rangeLabel === '1D' && previousClose > 0) return previousClose;
	return points?.[0]?.close > 0 ? points[0].close : null;
}

export function formatChartTime(timeSec, rangeLabel) {
	if (!timeSec) return '';
	const d = new Date(timeSec * 1000);
	if (rangeLabel === '1D') {
		return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
	}
	if (rangeLabel === '1W') {
		return d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
	}
	if (rangeLabel === '1M' || rangeLabel === '3M') {
		return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	}
	return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatPosition(positionMs, durationMs) {
	return `${formatDuration(positionMs)} of ${formatDuration(durationMs)}`;
}

export function formatSpeed(speed) {
	const s = snapSpeed(speed);
	return Number.isInteger(s) ? `${s}×` : `${s.toFixed(1)}×`;
}

export function snapSpeed(speed) {
	return SPEED_STEPS.reduce((best, step) => (Math.abs(step - speed) < Math.abs(best - speed) ? step : best), SPEED_STEPS[1]);
}

export function timestamps(text) {
	const hits = [];
	const re = /\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b/g;
	let match;
	const src = String(text || '');
	while ((match = re.exec(src))) {
		const ms = parseDuration(match[0]);
		if (ms == null) continue;
		hits.push({ start: match.index, end: match.index + match[0].length, positionMs: ms, raw: match[0] });
	}
	return hits;
}

export const FETCH_TIMEOUT_MS = 12_000;
export const FEED_HYDRATE_LIMIT = 6;

/** Successful RSS may be reused by the browser and the Worker. Shorter than FEED_STALE_MS so a later check still reaches the origin. */
export const FEED_CACHE_CONTROL = 'public, max-age=900';

/** Newest episodes kept per show in the on-device catalog. Enough to open a show without waiting on RSS. */
export const CATALOG_PER_SHOW = 60;

/** Plain-text show notes stored with the catalog. Full HTML stays in memory after a fetch. */
export const CATALOG_NOTE_CHARS = 2000;

export function podcastsOf(doc) {
	const bag = doc?.podcasts || {};
	return {
		shows: Array.isArray(bag.shows) ? bag.shows : [],
		episodes: Array.isArray(bag.episodes) ? bag.episodes : [],
		progress: Array.isArray(bag.progress) ? bag.progress : [],
		cacheBytes: bag.cacheBytes || 0,
		deletedShowAt: bag.deletedShowAt && typeof bag.deletedShowAt === 'object' ? bag.deletedShowAt : {},
	};
}

/** How long an in-memory episode list may be shown before the web app rechecks the feed. */
export const FEED_STALE_MS = 30 * 60_000;

export function feedKey(url) {
	return String(url || '').trim().toLowerCase();
}

export function clampSkipSeconds(currentSec, deltaMs, durationSec) {
	const current = Number.isFinite(currentSec) ? currentSec : 0;
	const target = Math.max(0, current + (Number(deltaMs) || 0) / 1000);
	const cap = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Infinity;
	return Math.min(target, cap);
}

/**
 * Empty shows always hydrate. Shows that already have episodes re-check when
 * lastCheckedAt is missing or older than FEED_STALE_MS. A snapshot export is
 * not a feed check — podcastsOf() does not carry exportedAt, and a pull must
 * not look like a successful RSS fetch.
 */
export function showsNeedingFeed(bag, now = Date.now(), staleMs = FEED_STALE_MS) {
	const shows = bag?.shows || [];
	const have = new Set((bag?.episodes || []).map((ep) => feedKey(ep.showId)));
	return shows.filter((show) => {
		const feedUrl = feedKey(show.feedUrl);
		if (!have.has(feedUrl)) return true;
		const last = Number(show.lastCheckedAt) || 0;
		return !last || now - last >= staleMs;
	});
}

/** Open show first, so that screen fills before the rest of the library. */
export function showsInFeedOrder(stale, showId) {
	const id = feedKey(showId);
	if (!id) return stale || [];
	return [...(stale || [])].sort((a, b) => {
		const rank = (show) => (feedKey(show?.feedUrl) === id ? 0 : 1);
		return rank(a) - rank(b);
	});
}

export function compactEpisode(episode) {
	if (!episode?.id || !episode.showId) return null;
	const description = decode(stripTags(episode.description || '')).replace(/\s+/g, ' ').trim().slice(0, CATALOG_NOTE_CHARS);
	return {
		id: String(episode.id),
		showId: episode.showId,
		title: episode.title || 'untitled',
		pubDate: episode.pubDate || 0,
		durationMs: episode.durationMs || 0,
		enclosureUrl: episode.enclosureUrl || '',
		description,
	};
}

/** Compact episode lists for IndexedDB. Account sync stays slim; this cache is this browser only. */
export function compactCatalog(episodes, perShow = CATALOG_PER_SHOW) {
	const byShow = new Map();
	for (const episode of episodes || []) {
		const compact = compactEpisode(episode);
		if (!compact) continue;
		const key = feedKey(compact.showId);
		const list = byShow.get(key) || [];
		list.push(compact);
		byShow.set(key, list);
	}
	const out = [];
	for (const list of byShow.values()) {
		list.sort((a, b) => (b.pubDate || 0) - (a.pubDate || 0));
		out.push(...list.slice(0, perShow));
	}
	return out;
}

/**
 * Put a saved catalog back onto a slim snapshot. In-memory episodes win, but a
 * cached description or enclosure fills a blank. Episodes for unsubscribed shows are dropped.
 */
export function restoreCatalog(doc, cached) {
	if (!doc) return doc;
	const pods = podcastsOf(doc);
	const feeds = new Set(pods.shows.map((show) => feedKey(show.feedUrl)));
	const byId = new Map();
	for (const episode of cached || []) {
		if (!episode?.id || !feeds.has(feedKey(episode.showId))) continue;
		byId.set(String(episode.id), episode);
	}
	for (const episode of pods.episodes) {
		if (!episode?.id) continue;
		const prev = byId.get(String(episode.id));
		if (!prev) byId.set(String(episode.id), episode);
		else {
			byId.set(String(episode.id), {
				...prev,
				...episode,
				description: episode.description || prev.description || '',
				enclosureUrl: episode.enclosureUrl || prev.enclosureUrl || '',
				durationMs: Math.max(episode.durationMs || 0, prev.durationMs || 0),
			});
		}
	}
	return { ...doc, podcasts: { ...pods, episodes: [...byId.values()] } };
}

export function progressMap(progress) {
	const map = new Map();
	for (const row of progress || []) {
		if (row?.episodeId) map.set(row.episodeId, row);
	}
	return map;
}

export function finished(progress) {
	if (!progress) return false;
	if (progress.finished) return true;
	const duration = progress.durationMs || 0;
	if (duration <= 0) return false;
	const remaining = duration - (progress.positionMs || 0);
	return remaining <= FINISH_REMAINING_MS || progress.positionMs * 100 >= duration * 95;
}

export function skipped(progress) {
	return progress?.skipped === true;
}

export function inRecent(progress) {
	if (!progress || finished(progress) || skipped(progress)) return false;
	return (progress.lastPlayedAt || 0) > 0 || (progress.savedAt || 0) > 0;
}

export function recentAt(progress) {
	return Math.max(progress?.lastPlayedAt || 0, progress?.savedAt || 0);
}

export function progressAfterSkip(previous, episodeId, durationMs, now, skipped) {
	const dur = durationMs > 0 ? durationMs : previous?.durationMs || 0;
	return {
		episodeId,
		positionMs: previous?.positionMs || 0,
		durationMs: dur,
		lastPlayedAt: now,
		finished: previous?.finished === true,
		skipped: skipped === true,
		savedAt: previous?.savedAt || 0,
	};
}

export function savedProgress(previous, episodeId, durationMs, now) {
	const dur = durationMs > 0 ? durationMs : previous?.durationMs || 0;
	return {
		episodeId,
		positionMs: previous?.positionMs || 0,
		durationMs: dur,
		lastPlayedAt: previous?.lastPlayedAt || 0,
		finished: previous?.finished === true,
		skipped: false,
		savedAt: now,
	};
}

function compareRecent(a, b) {
	const aPlayed = (a?.lastPlayedAt || 0) > 0;
	const bPlayed = (b?.lastPlayedAt || 0) > 0;
	if (aPlayed !== bPlayed) return aPlayed ? -1 : 1;
	if (aPlayed) return (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0);
	return (b?.savedAt || 0) - (a?.savedAt || 0);
}

export function recentEpisodes(shows, episodes, progress) {
	const feeds = new Set((shows || []).map((show) => feedKey(show.feedUrl)));
	const byId = new Map((episodes || []).map((episode) => [episode.id, episode]));
	return [...(progress || [])]
		.filter((row) => inRecent(row))
		.sort(compareRecent)
		.map((row) => byId.get(row.episodeId))
		.filter((episode) => episode && feeds.has(feedKey(episode.showId)));
}

export function catalogEpisodes(shows, episodes) {
	const feeds = new Set((shows || []).map((show) => feedKey(show.feedUrl)));
	return [...(episodes || [])]
		.filter((episode) => feeds.has(feedKey(episode.showId)))
		.sort((a, b) => (b.pubDate || 0) - (a.pubDate || 0));
}

export function homeRows(shows, episodes, progress, currentEpisodeId = null) {
	const showById = new Map((shows || []).map((show) => [feedKey(show.feedUrl), show]));
	const epList = episodes || [];
	const epById = new Map();
	for (let i = 0; i < epList.length; i += 1) {
		const ep = epList[i];
		if (ep && !epById.has(ep.id)) epById.set(ep.id, ep);
	}
	const byId = progressMap(progress);
	const currentId = currentEpisodeId || null;
	const continueRows = [...byId.values()]
		.filter((row) => inRecent(row) && row.episodeId !== currentId)
		.sort(compareRecent)
		.map((row) => {
			const episode = epById.get(row.episodeId);
			const show = episode ? showById.get(feedKey(episode.showId)) : null;
			if (!episode || !show) return null;
			return { kind: 'continue', episode, show, progress: row };
		})
		.filter(Boolean)
		.slice(0, PODCAST_CONTINUE);
	const skipIds = new Set(continueRows.map((row) => row.episode.id));
	if (currentId) skipIds.add(currentId);
	// O(E) single-pass top-K selection (stable on equal pubDate) instead of O(E log E) full sort.
	const topFresh = [];
	for (let i = 0; i < epList.length; i += 1) {
		const episode = epList[i];
		if (!episode || skipIds.has(episode.id)) continue;
		const pub = episode.pubDate || 0;
		if (topFresh.length === PODCAST_NEW && pub <= topFresh[PODCAST_NEW - 1].pub) continue;
		const p = byId.get(episode.id);
		if (finished(p) || skipped(p)) continue;
		const show = showById.get(feedKey(episode.showId));
		if (!show) continue;
		let pos = topFresh.length;
		while (pos > 0 && pub > topFresh[pos - 1].pub) pos -= 1;
		topFresh.splice(pos, 0, { pub, row: { kind: 'fresh', episode, show } });
		if (topFresh.length > PODCAST_NEW) topFresh.pop();
	}
	const fresh = topFresh.map((entry) => entry.row);
	const subs = [...(shows || [])]
		.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' }))
		.map((show) => ({ kind: 'subscription', show }));
	const rows = [];
	if (continueRows.length) {
		rows.push({ kind: 'header', title: 'recent' });
		rows.push(...continueRows);
		rows.push({ kind: 'more', label: ALL_RECENT });
	}
	if (fresh.length) {
		rows.push({ kind: 'header', title: 'next 5 episodes' });
		rows.push(...fresh);
		rows.push({ kind: 'more', label: ALL_NEXT });
	}
	if (subs.length) {
		rows.push({ kind: 'header', title: 'podcasts' });
		rows.push(...subs);
	}
	return rows;
}

export function formatDuration(ms) {
	const total = Math.max(0, Math.floor((ms || 0) / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
	return `${m}:${String(s).padStart(2, '0')}`;
}

export function parseDuration(raw) {
	const t = String(raw || '').trim();
	if (!t) return 0;
	if (/^\d+(?:\.\d+)?$/.test(t)) {
		return Math.round(Number(t) * 1000);
	}
	const parts = t.split(':').map((p) => Number(p));
	if (parts.some((n) => Number.isNaN(n))) return 0;
	if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
	if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
	return 0;
}

export function parseItunes(raw) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return [];
	}
	const results = root?.results;
	if (!Array.isArray(results)) return [];
	return results
		.map((obj) => {
			const feedUrl = String(obj?.feedUrl || '').trim();
			const title = String(obj?.collectionName || obj?.trackName || '').trim();
			if (!feedUrl || !title) return null;
			return {
				title,
				author: String(obj?.artistName || '').trim(),
				feedUrl,
				artworkUrl: String(obj?.artworkUrl600 || obj?.artworkUrl100 || '').trim(),
			};
		})
		.filter(Boolean);
}

export function parseOpml(xml) {
	const urls = [];
	const re = /<outline\b[^>]*>/gi;
	let match;
	while ((match = re.exec(xml))) {
		const tag = match[0];
		const feed = attr(tag, 'xmlUrl') || attr(tag, 'xmlurl');
		if (!feed) continue;
		urls.push({
			feedUrl: feed,
			title: attr(tag, 'text') || attr(tag, 'title') || feed,
			author: '',
			artworkUrl: '',
		});
	}
	return urls;
}

export function isHttpUrl(raw) {
	const value = String(raw || '').trim();
	if (!value) return false;
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

export function parseRss(xml, feedUrl) {
	const channel = inner(xml, 'channel') || xml;
	const title = text(channel, 'title');
	if (!title) return null;
	const author = text(channel, 'itunes:author') || text(channel, 'author');
	const rawArtwork =
		attr(openTag(channel, 'itunes:image'), 'href') ||
		text(inner(channel, 'image') || '', 'url') ||
		'';
	const artwork = isHttpUrl(rawArtwork) ? rawArtwork.trim() : '';
	const show = { feedUrl, title, author, artworkUrl: artwork, subscribedAt: Date.now(), episodeOrder: 'NEWEST' };
	const episodes = [];
	const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
	let match;
	while ((match = itemRe.exec(channel))) {
		const item = match[1];
		const enclosure = openTag(item, 'enclosure');
		const encUrl = attr(enclosure, 'url');
		const linkUrl = text(item, 'link');
		const url = isHttpUrl(encUrl) ? encUrl.trim() : isHttpUrl(linkUrl) ? linkUrl.trim() : '';
		if (!url) continue;
		const guid = text(item, 'guid') || url;
		episodes.push({
			id: guid,
			showId: feedUrl,
			title: text(item, 'title') || 'untitled',
			pubDate: Date.parse(text(item, 'pubDate')) || 0,
			durationMs: parseDuration(text(item, 'itunes:duration')),
			enclosureUrl: url,
			description: text(item, 'content:encoded') || text(item, 'itunes:summary') || text(item, 'description'),
		});
	}
	return { show, episodes };
}

export function looksLikeFeedUrl(raw) {
	const t = String(raw || '').trim();
	if (!t || t.includes(' ') || t.includes('\n')) return false;
	return t.startsWith('https://') || t.startsWith('http://');
}

export function mergeFeed(existingShows, existingEpisodes, feed) {
	const shows = [...(existingShows || [])];
	const targetKey = feedKey(feed.show.feedUrl);
	const idx = shows.findIndex((show) => feedKey(show.feedUrl) === targetKey);
	const mergedShow = {
		...(idx >= 0 ? shows[idx] : {}),
		...feed.show,
		episodeOrder: idx >= 0 ? shows[idx].episodeOrder : feed.show.episodeOrder,
		subscribedAt: idx >= 0 ? shows[idx].subscribedAt : feed.show.subscribedAt,
	};
	if (idx >= 0) shows[idx] = mergedShow;
	else shows.push(mergedShow);
	const kept = (existingEpisodes || []).filter((episode) => feedKey(episode.showId) !== targetKey);
	return { shows, episodes: [...kept, ...feed.episodes] };
}

/** Merge feeds that parsed. A null feed leaves that show unchanged and lists it in failed. */
export function applyCheckedFeeds(shows, episodes, parsed, checkedAt) {
	const nextShows = [...(shows || [])];
	const showIndexByKey = new Map();
	for (let i = 0; i < nextShows.length; i += 1) {
		const k = feedKey(nextShows[i]?.feedUrl);
		if (k && !showIndexByKey.has(k)) showIndexByKey.set(k, i);
	}
	const replacedKeys = new Set();
	const freshByFeed = new Map();
	const failed = [];
	for (const row of parsed || []) {
		if (!row?.feed) {
			if (row?.feedUrl) failed.push(row.feedUrl);
			continue;
		}
		const targetKey = feedKey(row.feed.show?.feedUrl);
		const idx = showIndexByKey.get(targetKey);
		const prev = idx !== undefined ? nextShows[idx] : null;
		const mergedShow = {
			...(prev || {}),
			...row.feed.show,
			episodeOrder: prev ? prev.episodeOrder : row.feed.show.episodeOrder,
			subscribedAt: prev ? prev.subscribedAt : row.feed.show.subscribedAt,
			lastCheckedAt: checkedAt,
		};
		if (idx !== undefined) {
			nextShows[idx] = mergedShow;
		} else {
			showIndexByKey.set(targetKey, nextShows.length);
			nextShows.push(mergedShow);
		}
		replacedKeys.add(targetKey);
		freshByFeed.set(targetKey, row.feed.episodes || []);
	}
	if (!replacedKeys.size) {
		return { shows: nextShows, episodes: episodes || [], failed };
	}
	const nextEpisodes = [];
	for (const episode of episodes || []) {
		if (!replacedKeys.has(feedKey(episode.showId))) nextEpisodes.push(episode);
	}
	for (const list of freshByFeed.values()) {
		for (let i = 0; i < list.length; i += 1) nextEpisodes.push(list[i]);
	}
	return { shows: nextShows, episodes: nextEpisodes, failed };
}

export function unsubscribe(shows, episodes, progress, feedUrl) {
	const key = feedKey(feedUrl);
	const nextEpisodes = [];
	const keptIds = new Set();
	for (const episode of episodes || []) {
		if (feedKey(episode.showId) !== key) {
			nextEpisodes.push(episode);
			keptIds.add(episode.id);
		}
	}
	return {
		shows: (shows || []).filter((show) => feedKey(show.feedUrl) !== key),
		episodes: nextEpisodes,
		progress: (progress || []).filter((row) => keptIds.has(row.episodeId)),
	};
}

export function upsertProgress(progress, next) {
	const rest = (progress || []).filter((row) => row.episodeId !== next.episodeId);
	return [...rest, next];
}

function num(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

function attr(tag, name) {
	if (!tag) return '';
	const re = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i');
	return decode(re.exec(tag)?.[1] || '');
}

function openTag(xml, name) {
	const re = new RegExp(`<${escapeRe(name)}\\b[^>]*>`, 'i');
	return re.exec(xml)?.[0] || '';
}

function inner(xml, name) {
	const re = new RegExp(`<${escapeRe(name)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRe(name)}>`, 'i');
	return re.exec(xml)?.[1] || '';
}

function text(xml, name) {
	return decode(stripTags(inner(xml, name)).trim());
}

function stripTags(value) {
	return String(value || '')
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
		.replace(/<[^>]+>/g, '');
}

const NAMED_ENTITIES = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	mdash: '—',
	ndash: '–',
	rsquo: '’',
	lsquo: '‘',
	rdquo: '”',
	ldquo: '“',
	hellip: '…',
};

export function decode(value) {
	return String(value || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (all, token) => {
		if (token[0] === '#') {
			const code = token[1] === 'x' || token[1] === 'X'
				? Number.parseInt(token.slice(2), 16)
				: Number.parseInt(token.slice(1), 10);
			if (!Number.isFinite(code) || code < 1 || code > 0x10ffff) return all;
			return String.fromCodePoint(code);
		}
		const mapped = NAMED_ENTITIES[token.toLowerCase()];
		return mapped !== undefined ? mapped : all;
	});
}

function escapeRe(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
