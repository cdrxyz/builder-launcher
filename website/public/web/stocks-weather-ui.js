import { bindScrub, button, empty, iconButton, listRow, section, stockTrail } from './dom-ui.js';
import {
	STOCK_RANGES,
	cagrStats,
	formatChange,
	formatChartTime,
	formatExtended,
	formatPercent,
	formatPrice,
	indexAt,
	parseWatchlistCsv,
	quoteStats,
	scrubBaseline,
	watchlist,
	watchlistToCsv,
} from './media.js';
import {
	aqiLabel,
	cloud,
	daySummary,
	hourLabel,
	humidity,
	kindOfCode,
	precipChance,
	pressure,
	temp,
	todayIso,
	uvLabel,
	visibility,
	weatherGlyphSvg,
	weatherLabel,
	weekday,
	wind,
} from './weather.js';

export function buildStockSettingsDrawer({
	list,
	insertMode = 'TOP',
	onSetInsertMode,
	onCopyCsv,
	onImportCsv,
	onReplaceCsv,
	onStatus,
}) {
	const box = document.createElement('div');
	box.className = 'settings stock-settings-drawer';
	const insertRow = document.createElement('div');
	insertRow.className = 'actions';
	insertRow.append(section('new ticker position'));
	for (const opt of ['TOP', 'BOTTOM']) {
		insertRow.append(
			button(opt.toLowerCase(), () => onSetInsertMode?.(opt), insertMode === opt ? 'primary' : 'ghost'),
		);
	}
	box.append(insertRow);

	const csvLabel = document.createElement('label');
	const csvSpan = document.createElement('span');
	csvSpan.textContent = 'Watchlist CSV (comma or newline separated)';
	const csvArea = document.createElement('textarea');
	csvArea.name = 'stockCsv';
	csvArea.className = 'csv-input';
	csvArea.rows = 3;
	csvArea.value = watchlistToCsv(list);
	csvArea.placeholder = 'AAPL, MSFT, NVDA';
	csvLabel.append(csvSpan, csvArea);
	box.append(csvLabel);

	const csvActions = document.createElement('div');
	csvActions.className = 'actions';
	csvActions.append(
		button('copy CSV', () => onCopyCsv?.(), 'ghost'),
		button('add from CSV', () => {
			const parsed = parseWatchlistCsv(csvArea.value);
			if (!parsed.length) {
				onStatus?.('No valid tickers found in CSV.');
				return;
			}
			onImportCsv?.(parsed);
		}, 'ghost'),
		button('replace watchlist', () => {
			const parsed = parseWatchlistCsv(csvArea.value);
			if (!parsed.length) {
				onStatus?.('No valid tickers found in CSV.');
				return;
			}
			onReplaceCsv?.(parsed);
		}, 'ghost danger'),
	);
	box.append(csvActions);
	return box;
}

export function buildStocksScreen({
	doc,
	quotes = {},
	hits = [],
	stockSettingsOpen = false,
	insertMode = 'TOP',
	onToggleSettings,
	onSetInsertMode,
	onCopyCsv,
	onImportCsv,
	onReplaceCsv,
	onStatus,
	onOpenStock,
	onMoveTicker,
	onRemoveTicker,
	onAddStockHit,
}) {
	const wrap = document.createElement('div');
	const list = watchlist(doc);
	const topBar = document.createElement('div');
	topBar.className = 'actions screen-toolbar';
	topBar.append(
		button(stockSettingsOpen ? 'close stock settings' : 'stock settings', () => onToggleSettings?.(), stockSettingsOpen ? 'primary' : 'ghost'),
	);
	wrap.append(topBar);
	if (stockSettingsOpen) {
		wrap.append(buildStockSettingsDrawer({
			list,
			insertMode,
			onSetInsertMode,
			onCopyCsv,
			onImportCsv,
			onReplaceCsv,
			onStatus,
		}));
	}
	if (!list.length && !hits.length) wrap.append(empty('No tickers yet. Sync your account or type $AAPL.'));
	list.forEach((item, index) => {
		const live = quotes[String(item.symbol).toUpperCase()];
		const price = live?.price ?? item.price;
		const pct = live?.changePercent ?? item.changePercent;
		const row = document.createElement('div');
		row.className = 'row stock-row';
		const open = document.createElement('button');
		open.type = 'button';
		open.className = 'copy row-open';
		const symEl = document.createElement('span');
		symEl.className = 'body';
		symEl.textContent = item.symbol;
		open.append(symEl);
		if (item.name) {
			const sub = document.createElement('span');
			sub.className = 'sub';
			sub.textContent = item.name;
			open.append(sub);
		}
		open.addEventListener('click', () => onOpenStock?.(item.symbol));
		const trail = stockTrail(
			formatPrice(price, live?.currency || item.currency),
			formatPercent(pct),
			pct == null ? 'meta' : pct >= 0 ? 'meta up' : 'meta down',
		);
		row.append(open, trail);
		if (stockSettingsOpen && list.length > 1) {
			const move = document.createElement('div');
			move.className = 'task-move';
			move.append(
				iconButton('move ticker up', 'M5 11.5L9 6.5l4 5', () => onMoveTicker?.(item.symbol, -1), index === 0),
				iconButton('move ticker down', 'M5 6.5L9 11.5l4-5', () => onMoveTicker?.(item.symbol, 1), index === list.length - 1),
			);
			row.append(move);
		}
		const del = iconButton('remove ticker', 'M5 5l8 8M13 5L5 13', () => onRemoveTicker?.(item.symbol));
		del.classList.add('danger');
		row.append(del);
		row.addEventListener('contextmenu', (event) => {
			event.preventDefault();
			onRemoveTicker?.(item.symbol);
		});
		wrap.append(row);
	});
	for (const hit of hits) {
		wrap.append(
			listRow({
				title: hit.symbol,
				subtitle: hit.name,
				meta: hit.exchange || 'add',
				onClick: () => onAddStockHit?.(hit),
			}),
		);
	}
	return wrap;
}

export function buildStatRow(row) {
	const line = document.createElement('div');
	line.className = 'stat-row';
	const left = document.createElement('div');
	const leftLabel = document.createElement('span');
	leftLabel.className = 'hint';
	leftLabel.textContent = String(row.leftLabel ?? '');
	const leftVal = document.createElement('div');
	leftVal.textContent = String(row.leftValue ?? '');
	left.append(leftLabel, leftVal);
	const right = document.createElement('div');
	right.className = 'stat-right';
	const rightLabel = document.createElement('span');
	rightLabel.className = 'hint';
	rightLabel.textContent = String(row.rightLabel ?? '');
	const rightVal = document.createElement('div');
	rightVal.textContent = String(row.rightValue ?? '');
	right.append(rightLabel, rightVal);
	line.append(left, right);
	return line;
}

export function stockChartCoords(points, w = 320, h = 140) {
	const ys = points.map((p) => p.close);
	const min = Math.min(...ys);
	const max = Math.max(...ys);
	const span = max - min || 1;
	const dx = points.length > 1 ? w / (points.length - 1) : w;
	return points.map((p, i) => [i * dx, h - ((p.close - min) / span) * h]);
}

export function paintStockScrub({ points, coords = null, live, stockRange, stockScrub }) {
	const mark = stockScrub != null ? points[stockScrub] : null;
	const price = mark?.close ?? live.price;
	const base = scrubBaseline(points, stockRange, live.previousClose);
	const change = mark && base ? mark.close - base : live.change;
	const pct = mark && base ? ((mark.close - base) / base) * 100 : live.changePercent;
	const up = (pct ?? 0) >= 0;
	const priceEl = document.getElementById('stock-price');
	const changeEl = document.getElementById('stock-change');
	const dateEl = document.getElementById('stock-date');
	if (priceEl) priceEl.textContent = formatPrice(price, live.currency);
	if (changeEl) {
		changeEl.className = `hint ${up ? 'up' : 'down'}`;
		changeEl.textContent = [formatChange(change), formatPercent(pct)].filter(Boolean).join('  ');
	}
	if (dateEl) dateEl.textContent = mark ? formatChartTime(mark.time, stockRange) : '';
	const extEl = document.getElementById('stock-extended');
	if (extEl) {
		const line = mark ? '' : formatExtended(live);
		extEl.textContent = line;
		extEl.classList.toggle('hidden', !line);
	}
	const hairline = document.getElementById('stock-scrub-line');
	const dot = document.getElementById('stock-scrub-dot');
	if (hairline && dot) {
		const pts = coords || (points.length ? stockChartCoords(points) : []);
		const pos = stockScrub != null ? pts[stockScrub] : null;
		if (pos) {
			hairline.setAttribute('x1', String(pos[0]));
			hairline.setAttribute('x2', String(pos[0]));
			hairline.removeAttribute('visibility');
			dot.setAttribute('cx', String(pos[0]));
			dot.setAttribute('cy', String(pos[1]));
			dot.removeAttribute('visibility');
		} else {
			hairline.setAttribute('visibility', 'hidden');
			dot.setAttribute('visibility', 'hidden');
		}
	}
}

export function buildStockChartEl(points, up, selectedIndex, { onScrubIndex, onEndScrub }) {
	const box = document.createElement('div');
	box.className = `stock-chart${up ? ' up' : ' down'}`;
	if (!points.length) {
		box.append(empty('Loading chart…'));
		return box;
	}
	const w = 320;
	const h = 140;
	const coords = stockChartCoords(points, w, h);
	const line = coords.map((c, i) => `${i ? 'L' : 'M'}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ');
	const fill = `${line} L${w},${h} L0,${h} Z`;
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
	svg.setAttribute('preserveAspectRatio', 'none');
	svg.innerHTML = `<path class="fill" d="${fill}"></path><path class="line" d="${line}"></path>`;
	const hairline = document.createElementNS('http://www.w3.org/2000/svg', 'line');
	hairline.id = 'stock-scrub-line';
	hairline.setAttribute('class', 'mark');
	hairline.setAttribute('y1', '0');
	hairline.setAttribute('y2', String(h));
	const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
	dot.id = 'stock-scrub-dot';
	dot.setAttribute('class', 'mark');
	dot.setAttribute('r', '3.5');
	if (selectedIndex != null && coords[selectedIndex]) {
		const [x, y] = coords[selectedIndex];
		hairline.setAttribute('x1', String(x));
		hairline.setAttribute('x2', String(x));
		dot.setAttribute('cx', String(x));
		dot.setAttribute('cy', String(y));
	} else {
		hairline.setAttribute('visibility', 'hidden');
		dot.setAttribute('visibility', 'hidden');
	}
	svg.append(hairline, dot);
	bindScrub(box, (t) => {
		onScrubIndex?.(indexAt(t * 100, 100, points.length), points, coords);
	});
	const endScrub = () => {
		onEndScrub?.(points, coords);
	};
	box.addEventListener('pointerup', endScrub);
	box.addEventListener('pointercancel', endScrub);
	box.append(svg);
	return box;
}

export function buildStockDetailScreen({
	doc,
	stockSymbol,
	stockRange,
	stockChart,
	stockDetails,
	stockScrub,
	live,
	onSelectRange,
	onScrubIndex,
	onEndScrub,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'stock-detail';
	const list = watchlist(doc);
	const item = list.find((row) => String(row.symbol).toUpperCase() === stockSymbol) || { symbol: stockSymbol, name: '' };
	const points = stockChart?.points || [];
	const mark = stockScrub != null ? points[stockScrub] : null;
	const price = mark?.close ?? live.price ?? item.price;
	const base = scrubBaseline(points, stockRange, live.previousClose);
	const change = mark && base ? mark.close - base : live.change;
	const pct = mark && base ? ((mark.close - base) / base) * 100 : live.changePercent ?? item.changePercent;
	const up = (pct ?? 0) >= 0;
	const symbol = document.createElement('h2');
	symbol.textContent = live.symbol || stockSymbol;
	const name = document.createElement('p');
	name.className = 'hint';
	name.textContent = live.name || item.name || '';
	const priceEl = document.createElement('h2');
	priceEl.id = 'stock-price';
	priceEl.textContent = formatPrice(price, live.currency || item.currency);
	const changeEl = document.createElement('p');
	changeEl.id = 'stock-change';
	changeEl.className = `hint ${up ? 'up' : 'down'}`;
	changeEl.textContent = [formatChange(change), formatPercent(pct)].filter(Boolean).join('  ');
	wrap.append(symbol, name, priceEl, changeEl);
	const date = document.createElement('p');
	date.className = 'hint';
	date.id = 'stock-date';
	date.textContent = mark ? formatChartTime(mark.time, stockRange) : '';
	wrap.append(date);
	const extended = document.createElement('p');
	extended.id = 'stock-extended';
	const extLine = mark ? '' : formatExtended(live);
	extended.className = `hint ${(live.extendedChange ?? 0) >= 0 ? 'up' : 'down'}`;
	extended.textContent = extLine;
	if (!extLine) extended.classList.add('hidden');
	wrap.append(extended);
	wrap.append(buildStockChartEl(points, up, stockScrub, { onScrubIndex, onEndScrub }));
	const ranges = document.createElement('div');
	ranges.className = 'ranges';
	for (const row of STOCK_RANGES) {
		const btn = button(row.label, () => onSelectRange?.(row.label), row.label === stockRange ? 'primary' : 'ghost');
		ranges.append(btn);
	}
	wrap.append(ranges);
	for (const row of quoteStats(live)) wrap.append(buildStatRow(row));
	const cagrHead = document.createElement('p');
	cagrHead.className = 'hint cagr-label';
	cagrHead.textContent = 'CAGR';
	wrap.append(cagrHead);
	for (const row of cagrStats(stockDetails?.cagr)) wrap.append(buildStatRow(row));
	return wrap;
}

export function buildWeatherStat(label, value) {
	const col = document.createElement('div');
	col.className = 'weather-stat';
	const name = document.createElement('span');
	name.className = 'weather-stat-label';
	name.textContent = label.toUpperCase();
	const val = document.createElement('span');
	val.className = 'weather-stat-value';
	val.textContent = value;
	col.append(name, val);
	return col;
}

export function buildWeatherScreen({ weather, settings = {}, units = 'METRIC', onOpenSettings, onRefreshWeather }) {
	const wrap = document.createElement('div');
	wrap.className = 'weather';
	const place = String(settings.weatherPlace || '').trim();
	if (!settings.weatherLat) {
		wrap.append(empty('Set a city in settings.'));
		wrap.append(button('settings', () => onOpenSettings?.(), 'linkish'));
		return wrap;
	}
	if (!weather?.current) {
		wrap.append(empty('Waiting on forecast…'));
		onRefreshWeather?.();
		return wrap;
	}
	const now = weather.current;
	const today = (weather.daily || [])[0];
	const placeEl = document.createElement('p');
	placeEl.className = 'weather-place';
	placeEl.textContent = place || 'Here';
	const hero = document.createElement('div');
	hero.className = 'weather-hero';
	const tempEl = document.createElement('div');
	tempEl.className = 'weather-temp';
	tempEl.textContent = String(temp(now.temperatureC, units)).replace(/°$/, '');
	const glyph = document.createElement('span');
	glyph.className = 'weather-glyph hero';
	glyph.innerHTML = weatherGlyphSvg(kindOfCode(now.code), now.isDay);
	glyph.setAttribute('aria-label', weatherLabel(now.code));
	hero.append(tempEl, glyph);
	const cond = document.createElement('p');
	cond.className = 'weather-cond';
	cond.textContent = weatherLabel(now.code);
	wrap.append(placeEl, hero, cond);
	if (today) {
		const hl = document.createElement('p');
		hl.className = 'weather-hl';
		hl.textContent = `H ${temp(today.highC, units)}  L ${temp(today.lowC, units)}`;
		wrap.append(hl);
	}
	const stats = document.createElement('div');
	stats.className = 'weather-stats';
	stats.append(
		buildWeatherStat('Feels', temp(now.feelsC, units)),
		buildWeatherStat('Precip', precipChance(now.precipProb)),
		buildWeatherStat('Wind', wind(now.windKmh, now.windDir, units)),
	);
	wrap.append(stats);
	const hours = document.createElement('div');
	hours.className = 'weather-hours';
	for (const hour of weather.hourly || []) {
		const col = document.createElement('div');
		col.className = 'weather-hour';
		const when = document.createElement('span');
		when.className = 'weather-hour-label';
		when.textContent = hourLabel(hour.epochMs, weather.timezone);
		const icon = document.createElement('span');
		icon.className = 'weather-glyph sm';
		icon.innerHTML = weatherGlyphSvg(kindOfCode(hour.code), hour.isDay);
		const deg = document.createElement('span');
		deg.className = 'weather-hour-temp';
		deg.textContent = temp(hour.temperatureC, units);
		const pop = document.createElement('span');
		pop.className = 'weather-hour-pop';
		pop.textContent = precipChance(hour.precipProb);
		col.append(when, icon, deg, pop);
		hours.append(col);
	}
	wrap.append(hours);
	const days = document.createElement('div');
	days.className = 'weather-days';
	const todayKey = todayIso();
	for (const day of (weather.daily || []).slice(0, 7)) {
		const row = document.createElement('div');
		row.className = 'weather-day';
		const name = document.createElement('span');
		name.className = 'weather-day-name';
		name.textContent = weekday(day.date, todayKey);
		const icon = document.createElement('span');
		icon.className = 'weather-glyph sm';
		icon.innerHTML = weatherGlyphSvg(kindOfCode(day.code), true);
		const note = document.createElement('span');
		note.className = 'weather-day-note';
		note.textContent = daySummary(day, units);
		const hi = document.createElement('span');
		hi.className = 'weather-day-hi';
		hi.textContent = `${temp(day.highC, units)}  ${temp(day.lowC, units)}`;
		row.append(name, icon, note, hi);
		days.append(row);
	}
	wrap.append(days);
	const details = document.createElement('div');
	details.className = 'weather-details';
	const rows = [
		['Humidity', humidity(now.humidity)],
		['Dew point', now.dewC == null ? '—' : temp(now.dewC, units)],
		['UV index', uvLabel(now.uv ?? today?.uv)],
		['Pressure', pressure(now.pressureHpa, units)],
		['Visibility', visibility(now.visibilityM, units)],
		['Cloud cover', cloud(now.cloud)],
		['Sunrise', today?.sunrise || '—'],
		['Sunset', today?.sunset || '—'],
		['Wind', wind(now.windKmh, now.windDir, units)],
		['Gusts', now.gustKmh == null ? '—' : wind(now.gustKmh, null, units)],
		['Air quality', aqiLabel(weather.aqi)],
	];
	for (const [label, value] of rows) {
		const row = document.createElement('div');
		row.className = 'stat-row weather-detail';
		const left = document.createElement('span');
		left.className = 'hint';
		left.textContent = label;
		const right = document.createElement('span');
		right.textContent = value;
		row.append(left, right);
		details.append(row);
	}
	wrap.append(details);
	return wrap;
}
