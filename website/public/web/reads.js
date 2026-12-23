import { formatPosition } from './media.js';

export const MAX_ARTICLES = 100;
export const MAX_TEXT = 200_000;
export const WPM = 160;
const fnvEncoder = new TextEncoder();
const durationCache = new Map();
const chunksCache = new Map();
const DURATION_CACHE_MAX = 256;
const CHUNKS_CACHE_MAX = 64;
function isPrivateHost(rawHost) {
	const host = String(rawHost || '').toLowerCase().replace(/\.+$/, '');
	if (
		!host ||
		!host.includes('.') ||
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
		host.endsWith('.localdomain') ||
		host.endsWith('.lan') ||
		host.endsWith('.home.arpa') ||
		host.endsWith('.internal')
	) {
		return true;
	}
	if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) return true;
	const parts = host.split('.');
	if (parts.length === 4 && parts.every((part) => /^(?:0|[1-9]\d*)$/.test(part))) {
		const nums = parts.map(Number);
		if (nums.some((n) => n < 0 || n > 255)) return true;
		const [a, b, c] = nums;
		if (
			a === 0 ||
			a === 10 ||
			(a === 100 && b >= 64 && b <= 127) ||
			a === 127 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 0 && c === 0) ||
			(a === 192 && b === 168) ||
			(a === 198 && (b === 18 || b === 19)) ||
			a >= 224
		) {
			return true;
		}
		return false;
	}
	if (/^(?:0x[0-9a-f]+|\d+)$/i.test(parts[parts.length - 1])) return true;
	return false;
}

export function fnv1a64(text) {
	const bytes = fnvEncoder.encode(String(text ?? ''));
	let hi = 0xcbf29ce4;
	let lo = 0x84222325;
	for (let i = 0; i < bytes.length; i += 1) {
		lo = (lo ^ bytes[i]) >>> 0;
		const prod = lo * 0x1b3;
		const carry = Math.floor(prod / 0x100000000);
		hi = (Math.imul(hi, 0x1b3) + ((lo << 8) >>> 0) + carry) >>> 0;
		lo = prod >>> 0;
	}
	return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

export function publicUrl(raw) {
	let text = String(raw || '').trim();
	if (!text || /\s/.test(text)) return null;
	if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
		if (!text.includes('.') || text.startsWith('/') || text.startsWith('.')) return null;
		text = `https://${text}`;
	}
	let url;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	if (url.username || url.password) return null;
	if (isPrivateHost(url.hostname)) return null;
	return url;
}

export function fetchUrl(raw) {
	const url = publicUrl(raw);
	if (!url) return null;
	url.hash = '';
	url.hostname = url.hostname.toLowerCase();
	if ((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80')) {
		url.port = '';
	}
	return url.toString();
}

export function nextFetchUrl(current, location) {
	let next;
	try {
		next = new URL(location, current).toString();
	} catch {
		return null;
	}
	return fetchUrl(next);
}

export function normalizeUrl(raw) {
	const text = fetchUrl(raw);
	if (!text) return null;
	const url = new URL(text);
	if (url.pathname.length > 1 && url.pathname.endsWith('/')) url.pathname = url.pathname.slice(0, -1);
	return url.toString();
}

export function articleId(raw) {
	const key = normalizeUrl(raw);
	return key ? `r${fnv1a64(key)}` : null;
}

export function publicationFromUrl(raw) {
	const url = publicUrl(raw);
	return url ? url.hostname.toLowerCase().replace(/^www\./, '') : '';
}

export function indexFromInput(raw, count) {
	const q = String(raw || '').trim();
	if (!q || !/^\d+$/.test(q)) return null;
	const n = Number(q);
	if (n < 1 || n > count) return null;
	return n - 1;
}

function isWhitespaceCode(c) {
	if (c <= 32) return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;
	if (c < 128) return false;
	return (
		c === 0x00a0 ||
		c === 0xfeff ||
		(c >= 0x2000 && c <= 0x200a) ||
		c === 0x2028 ||
		c === 0x2029 ||
		c === 0x202f ||
		c === 0x205f ||
		c === 0x3000 ||
		c === 0x1680
	);
}

export function parseArticleLinks(raw) {
	const src = String(raw || '');
	if (!src.includes('](')) return { text: src, links: [], images: [] };
	let out = '';
	const links = [];
	const images = [];
	let i = 0;
	const len = src.length;
	while (i < len) {
		if (src[i] === '!' && src[i + 1] === '[') {
			const closeBracket = src.indexOf('](', i + 2);
			if (closeBracket >= i + 2) {
				const closeParen = src.indexOf(')', closeBracket + 2);
				const alt = src.slice(i + 2, closeBracket);
				if (closeParen > closeBracket + 2 && !alt.includes('\n') && !alt.includes('[')) {
					const rawUrl = src.slice(closeBracket + 2, closeParen).trim();
					const safeUrl = fetchUrl(rawUrl);
					if (safeUrl) {
						images.push({ offset: out.length, alt: alt.trim(), url: safeUrl });
						i = closeParen + 1;
						if (src[i] === '\n' && (!out.length || out[out.length - 1] === '\n')) {
							i += 1;
						}
						continue;
					}
				}
			}
		}
		if (src[i] === '[') {
			const closeBracket = src.indexOf('](', i + 1);
			if (closeBracket > i + 1) {
				const closeParen = src.indexOf(')', closeBracket + 2);
				const label = src.slice(i + 1, closeBracket);
				if (closeParen > closeBracket + 2 && !label.includes('\n') && !label.includes('[')) {
					const rawUrl = src.slice(closeBracket + 2, closeParen).trim();
					const safeUrl = fetchUrl(rawUrl);
					if (safeUrl && label.trim()) {
						const start = out.length;
						out += label;
						const end = out.length;
						links.push({ start, end, url: safeUrl });
						i = closeParen + 1;
						continue;
					}
				}
			}
		}
		out += src[i];
		i += 1;
	}
	return { text: out, links, images };
}

export function plainArticleText(raw) {
	const src = String(raw || '');
	if (!src.includes('](')) return src;
	return parseArticleLinks(src).text;
}

export function wordCount(text) {
	const s = plainArticleText(text);
	const len = s.length;
	let count = 0;
	let hasAlnum = false;
	for (let i = 0; i < len; i += 1) {
		const c = s.charCodeAt(i);
		if (isWhitespaceCode(c)) {
			if (hasAlnum) {
				count += 1;
				hasAlnum = false;
			}
		} else if (!hasAlnum && ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122))) {
			hasAlnum = true;
		}
	}
	if (hasAlnum) count += 1;
	return count;
}

export function durationMs(text) {
	const key = String(text || '');
	if (!key) return 0;
	const hit = durationCache.get(key);
	if (hit !== undefined) {
		durationCache.delete(key);
		durationCache.set(key, hit);
		return hit;
	}
	const words = wordCount(key);
	const ms = words <= 0 ? 0 : Math.floor((words * 60_000) / WPM);
	if (durationCache.size >= DURATION_CACHE_MAX) {
		durationCache.delete(durationCache.keys().next().value);
	}
	durationCache.set(key, ms);
	return ms;
}

export function positionLabel(positionMs, totalMs) {
	if (!totalMs || totalMs <= 0) return '';
	const pos = Math.min(Math.max(0, positionMs || 0), totalMs);
	return formatPosition(pos, totalMs);
}

export function sorted(articles) {
	return [...(articles || [])].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}

export function addArticle(articles, article, now) {
	const prev = (articles || []).find((item) => item.id === article.id);
	const merged = prev
		? {
				...article,
				addedAt: now,
				title: article.title || prev.title,
				publication: article.publication || prev.publication,
				text: article.text || prev.text,
			}
		: { ...article, addedAt: now };
	const next = sorted([merged, ...(articles || []).filter((item) => item.id !== merged.id)]);
	if (next.length <= MAX_ARTICLES) return { articles: next, droppedIds: [] };
	return { articles: next.slice(0, MAX_ARTICLES), droppedIds: next.slice(MAX_ARTICLES).map((item) => item.id) };
}

// Re-processing a saved article re-fetches its URL through the current
// pipeline. A longer extraction heals a truncated or footer-only copy; a
// shorter one (a new teaser or block page) never degrades the saved body.
export function refreshArticle(prev, fresh, now) {
	if (!prev) return { ...fresh, addedAt: now };
	const freshText = String(fresh.text || '');
	const prevText = String(prev.text || '');
	return {
		...prev,
		url: fresh.url || prev.url,
		title: fresh.title || prev.title,
		publication: fresh.publication || prev.publication,
		text: freshText.length >= prevText.length ? freshText : prevText,
		addedAt: now,
	};
}

export function chunks(text) {
	const key = plainArticleText(text);
	if (!key) return [];
	const cached = chunksCache.get(key);
	if (cached !== undefined) {
		chunksCache.delete(key);
		chunksCache.set(key, cached);
		return cached;
	}
	const spans = sentenceSpans(key);
	if (!spans.length) return [];
	const words = spans.map((span) => Math.max(1, wordCount(key.slice(span.start, span.end))));
	const total = words.reduce((sum, n) => sum + n, 0) || 1;
	const dur = Math.max(1, durationMs(key));
	let cursor = 0;
	const out = spans.map((span, index) => {
		const slice = index === spans.length - 1 ? dur - cursor : Math.floor((dur * words[index]) / total);
		const chunk = { start: span.start, end: span.end, startMs: cursor, endMs: cursor + slice };
		cursor += slice;
		return chunk;
	});
	if (chunksCache.size >= CHUNKS_CACHE_MAX) {
		chunksCache.delete(chunksCache.keys().next().value);
	}
	chunksCache.set(key, out);
	return out;
}

export function chunkIndexAt(rows, positionMs) {
	const n = rows.length;
	if (!n) return 0;
	const pos = Math.max(0, positionMs || 0);
	let lo = 0;
	let hi = n - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (pos < rows[mid].endMs) hi = mid;
		else lo = mid + 1;
	}
	return pos < rows[lo].endMs ? lo : n - 1;
}

export function positionMsAtChar(text, charIndex) {
	const body = String(text || '');
	if (!body) return 0;
	const rows = chunks(body);
	if (!rows.length) return 0;
	const index = Math.min(Math.max(0, charIndex || 0), body.length);
	let lo = 0;
	let hi = rows.length - 1;
	if (index < rows[0].start) {
		lo = 0;
	} else {
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (rows[mid].start <= index) lo = mid;
			else hi = mid - 1;
		}
	}
	const row = rows[lo];
	if (index <= row.start) return row.startMs;
	const span = Math.max(1, row.end - row.start);
	const into = Math.min(Math.max(0, index - row.start), span);
	const ms = Math.max(0, row.endMs - row.startMs);
	return Math.min(Math.max(row.startMs, row.startMs + Math.floor((ms * into) / span)), Math.max(row.startMs, row.endMs));
}

export function charIndexAtPosition(text, positionMs) {
	const body = String(text || '');
	if (!body) return 0;
	const rows = chunks(body);
	if (!rows.length) return 0;
	const row = rows[chunkIndexAt(rows, positionMs)];
	const spanMs = Math.max(1, row.endMs - row.startMs);
	const into = Math.min(Math.max(0, (positionMs || 0) - row.startMs), spanMs);
	const span = Math.max(0, row.end - row.start);
	return Math.min(Math.max(0, row.start + Math.floor((span * into) / spanMs)), body.length);
}

export function charAtReadingScroll(scrollPx, textTopPx, lines) {
	if (!lines?.length) return 0;
	const y = scrollPx - textTopPx;
	let hit = -1;
	lines.forEach((line, i) => {
		if (line.topPx <= y) hit = i;
	});
	return lines[hit < 0 ? 0 : hit].start;
}

export function scrollForReadingChar(textTopPx, lines, charIndex) {
	if (!charIndex || charIndex <= 0 || !lines?.length) return 0;
	let hit = -1;
	lines.forEach((line, i) => {
		if (line.start <= charIndex) hit = i;
	});
	const line = lines[hit < 0 ? 0 : hit];
	return Math.max(0, textTopPx + line.topPx);
}

export function readingCharAt(sentences, viewportTop) {
	if (!sentences?.length) return 0;
	let hit = null;
	for (const row of sentences) {
		if (row.top <= viewportTop + 8) hit = row;
	}
	return (hit || sentences[0]).start || 0;
}

export function readingMoved(restoredScrollPx, scrollPx, slopPx = 24) {
	return Math.abs(scrollPx - restoredScrollPx) > slopPx;
}

export function shouldSaveReading(lastSavedAt, now, lastSavedPositionMs, positionMs, userMoved, force, intervalMs = 10_000) {
	if (!userMoved || positionMs === lastSavedPositionMs) return false;
	if (force) return true;
	if (positionMs === lastSavedPositionMs) return false;
	if (now - lastSavedAt >= intervalMs) return true;
	return Math.abs(positionMs - lastSavedPositionMs) >= intervalMs;
}

export function readsOf(doc) {
	const bag = doc?.reads || {};
	return {
		articles: bag.articles || [],
		progress: bag.progress || [],
		deletedIds: bag.deletedIds || [],
		deletedAt: bag.deletedAt && typeof bag.deletedAt === 'object' ? bag.deletedAt : {},
	};
}

export function progressFor(progress, id) {
	return (progress || []).find((row) => row.articleId === id) || null;
}

export function upsertReadProgress(progress, row) {
	const rest = (progress || []).filter((item) => item.articleId !== row.articleId);
	return [...rest, row];
}

export function deletedIdsAfterAdd(deletedIds, articleId, droppedIds = []) {
	const id = String(articleId || '');
	const out = new Set([...(deletedIds || []), ...(droppedIds || [])].map(String));
	if (id) out.delete(id);
	return [...out];
}

export function deletedAtAfterAdd(deletedAt, articleId, droppedIds = [], now = Date.now()) {
	const out = { ...(deletedAt && typeof deletedAt === 'object' ? deletedAt : {}) };
	const id = String(articleId || '');
	if (id) delete out[id];
	for (const drop of droppedIds || []) {
		const key = String(drop || '');
		if (key) out[key] = Math.max(out[key] || 0, now);
	}
	return out;
}

function mergeStampMap(a, b) {
	const out = {};
	for (const src of [a, b]) {
		if (!src || typeof src !== 'object') continue;
		for (const [rawKey, rawVal] of Object.entries(src)) {
			const key = String(rawKey || '');
			const val = Number(rawVal || 0);
			if (!key || !Number.isFinite(val) || val <= 0) continue;
			out[key] = Math.max(out[key] || 0, val);
		}
	}
	return out;
}

export function mergeReads(a, b, opts = {}) {
	const left = a || {};
	const right = b || {};
	const restored = new Set((opts.restoredIds || []).map(String));
	const deletedAt = mergeStampMap(left.deletedAt, right.deletedAt);
	const rawLegacy = new Set([...(left.deletedIds || []), ...(right.deletedIds || [])].map(String));

	const candidates = new Map();
	for (const item of [...(left.articles || []), ...(right.articles || [])]) {
		if (!item?.id) continue;
		const id = String(item.id);
		candidates.set(id, mergeArticle(candidates.get(id), item));
	}

	const articles = new Map();
	const drop = new Set();
	for (const [id, item] of candidates) {
		const delAt = deletedAt[id] || 0;
		if (delAt > 0) {
			if ((item.addedAt || 0) > delAt) {
				delete deletedAt[id];
				rawLegacy.delete(id);
				articles.set(id, item);
			} else {
				drop.add(id);
			}
			continue;
		}
		if (rawLegacy.has(id) && !restored.has(id)) {
			drop.add(id);
			continue;
		}
		rawLegacy.delete(id);
		articles.set(id, item);
	}

	const deletedSet = new Set();
	for (const id of Object.keys(deletedAt)) deletedSet.add(id);
	for (const id of rawLegacy) {
		if (!articles.has(id) && !restored.has(id)) deletedSet.add(id);
	}
	const deletedIds = [...deletedSet];
	for (const id of deletedIds) drop.add(id);

	const progress = new Map();
	for (const row of [...(left.progress || []), ...(right.progress || [])]) {
		const id = String(row?.articleId || '');
		if (!id || drop.has(id) || !articles.has(id)) continue;
		progress.set(id, mergeReadProgress(progress.get(id), row));
	}
	const preferA = opts.preferA !== false;
	const newer = preferA ? left : right;
	const older = preferA ? right : left;
	const out = {
		articles: sorted([...articles.values()]),
		progress: [...progress.values()],
		deletedIds,
		deletedAt,
	};
	const speed = newer.speed ?? older.speed;
	const voice = newer.voice ?? older.voice;
	if (speed != null) out.speed = speed;
	if (voice != null) out.voice = voice;
	return out;
}

function mergeArticle(prev, item) {
	if (!prev) return item;
	const newer = (item.addedAt || 0) >= (prev.addedAt || 0) ? item : prev;
	const older = newer === item ? prev : item;
	const text = (item.text || '').length >= (prev.text || '').length ? item.text || '' : prev.text || '';
	return {
		...newer,
		title: newer.title || older.title || '',
		publication: newer.publication || older.publication || '',
		text: text || older.text || '',
	};
}

function mergeReadProgress(prev, row) {
	if (!prev) return row;
	const nextAt = row.updatedAt || 0;
	const prevAt = prev.updatedAt || 0;
	if (nextAt > prevAt) return row;
	if (nextAt < prevAt) return prev;
	return (row.positionMs || 0) >= (prev.positionMs || 0) ? row : prev;
}

// Substack serves non-browser clients a JavaScript shell whose only visible
// text is the footer. The whole post sits in a JSON island instead.
const SUBSTACK_PRELOADS = /<script[^>]*id=["']preloads-json["'][^>]*>([\s\S]*?)<\/script>/i;

function clean(raw) {
	return decode(String(raw || '')).replace(/\s+/g, ' ').trim();
}

export function substackPost(html) {
	const match = SUBSTACK_PRELOADS.exec(String(html || ''));
	if (!match) return null;
	let data;
	try {
		data = JSON.parse(match[1]);
	} catch {
		return null;
	}
	const post = data && data.post;
	if (!post || typeof post.body_html !== 'string' || !post.body_html.trim()) return null;
	const pub = data.pub || {};
	return {
		title: clean(post.title || ''),
		publication: clean(pub.name || ''),
		bodyHtml: post.body_html,
		paywalled: Boolean(post.audience && post.audience !== 'everyone'),
	};
}

function stripMarkupNoise(html) {
	return String(html || '')
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/<(style|script|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
}

export function extractArticle(html, pageUrl) {
	const source = String(html || '');
	const title = meta(source, 'og:title') || meta(source, 'twitter:title') || elementText(source, 'title') || '';
	const publication = meta(source, 'og:site_name') || meta(source, 'application-name') || meta(source, 'publisher') || publicationFromUrl(pageUrl);
	const substack = substackPost(source);
	if (substack) {
		const bodyText = plain(substack.bodyHtml, pageUrl).slice(0, MAX_TEXT);
		if (plainArticleText(bodyText).length >= 40) {
			return {
				title: (substack.title || title || plainArticleText(bodyText).split('\n')[0] || '').trim().slice(0, 180),
				publication: substack.publication || publication || publicationFromUrl(pageUrl),
				text: bodyText,
				paywalled: substack.paywalled,
			};
		}
	}
	const layout = stripMarkupNoise(source);
	const region = elementInner(layout, 'article') || elementInner(layout, 'main') || elementInner(layout, 'body') || layout;
	let text = plain(region, pageUrl).slice(0, MAX_TEXT);
	let ldHeadline = '';
	let ldPublisher = '';
	const ld = jsonLdArticle(source);
	if (ld) {
		const ldText = plain(ld.body).slice(0, MAX_TEXT);
		if (ldText.length > plainArticleText(text).length) {
			text = ldText;
			ldHeadline = ld.headline;
			ldPublisher = ld.publisher;
		}
	}
	const visible = plainArticleText(text);
	if (visible.length < 40) return null;
	return {
		title: (title || ldHeadline || visible.split('\n')[0] || '').trim().slice(0, 180),
		publication: publication || ldPublisher || publicationFromUrl(pageUrl),
		text,
	};
}

// Some sites block datacenter readers but serve the full page to social
// crawlers, and the Wayback Machine keeps public copies of paywalled pages.
export const SOCIAL_CRAWLER_UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';

// Site strategies adapted from Bypass Paywalls Clean (gitlab.com/magnolia1234).
// Crawler UAs and social referers unlock full pages on many sites; from
// datacenter egress some hosts challenge bot UAs, so these attempts sit
// between the direct fetch and the archive fallbacks and never replace a
// page that already reads clean.
export const GOOGLEBOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
export const BINGBOT_UA = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';
export const SITE_STRATEGIES = [
	{ referer: 'https://www.facebook.com/', hosts: [
		'fd.nl', 'intrafish.com', 'law.com', 'rechargenews.com', 'sloanreview.mit.edu', 'tradewindsnews.com',
		'upstreamonline.com'
	] },
	{ referer: 'https://www.google.com/', hosts: [
		'investorschronicle.co.uk', 'lecho.be', 'statista.com', 'the-tls.co.uk', 'tijd.be'
	] },
	{ referer: 'https://t.co/', hosts: [
		'law360.com'
	] },
	{ ua: BINGBOT_UA, hosts: [
		'haaretz.co.il', 'haaretz.com', 'nzherald.co.nz', 'stratfor.com', 'themarker.com'
	] },
	{ ua: GOOGLEBOT_UA, hosts: [
		'aamulehti.fi', 'abc.es', 'abendblatt.de', 'adelaidenow.com.au', 'aftonbladet.se', 'aisnenouvelle.fr',
		'ara.cat', 'arabalears.cat', 'arvopaperi.fi', 'azcentral.com', 'barrons.com', 'berlingske.dk',
		'blogfolha.uol.com.br', 'bnn.de', 'bonappetit.com', 'braunschweiger-zeitung.de', 'cairnspost.com.au',
		'cincinnati.com', 'codesports.com.au', 'courier-journal.com', 'couriermail.com.au', 'courrier-picard.fr',
		'dailytelegraph.com.au', 'dallasnews.com', 'detroitnews.com', 'deutsche-wirtschafts-nachrichten.de',
		'df.cl', 'di.se', 'dn.se', 'economictimes.com', 'economictimes.indiatimes.com', 'editorialedomani.it',
		'elmercurio.com', 'euobserver.com', 'eurekareport.com.au', 'fnlondon.com', 'folha.uol.com.br', 'freep.com',
		'ft.com', 'geelongadvertiser.com.au', 'goldcoastbulletin.com.au', 'gq.com', 'handelsblatt.com',
		'heraldsun.com.au', 'hilltimes.com', 'hs.fi', 'iltalehti.fi', 'indystar.com', 'intelligentinvestor.com.au',
		'jsonline.com', 'kauppalehti.fi', 'lalibre.be', 'lardennais.fr', 'lavoixdunord.fr',
		'lenouveleconomiste.fr', 'leparisien.fr', 'lesoir.be', 'lest-eclair.fr', 'liberation-champagne.fr',
		'lunion.fr', 'mainichi.jp', 'marmai.fi', 'mediuutiset.fi', 'mikrobitti.fi', 'morgenpost.de',
		'nationalreview.com', 'newleftreview.org', 'newyorker.com', 'nordeclair.fr', 'nordlittoral.fr',
		'northjersey.com', 'nouvelobs.com', 'nrz.de', 'ntnews.com.au', 'nzz.ch', 'otz.de', 'paris-normandie.fr',
		'piqd.de', 'quora.com', 'rhein-zeitung.de', 'rheinpfalz.de', 'statesman.com', 'sudinfo.be',
		'talouselama.fi', 'tekniikkatalous.fi', 'telerama.fr', 'tennessean.com', 'theaustralian.com.au',
		'thechronicle.com.au', 'thelawyersdaily.ca', 'themarket.ch', 'themercury.com.au', 'thetimes.co.uk',
		'thueringer-allgemeine.de', 'timesofindia.com', 'timesofindia.indiatimes.com', 'tivi.fi', 'tlz.de',
		'townsvillebulletin.com.au', 'usatoday.com', 'usinenouvelle.com', 'uusisuomi.fi', 'vanityfair.com',
		'vogue.com', 'voguebusiness.com', 'waz.de', 'weeklytimesnow.com.au', 'westfalen-blatt.de', 'wired.com',
		'wn.de', 'worldpoliticsreview.com', 'wp.de', 'wr.de', 'wsj.com', 'wz.de', 'zeit.de'
	] },
];

export function siteStrategies(pageUrl) {
	let host;
	try {
		host = new URL(pageUrl).hostname.toLowerCase();
	} catch {
		return [];
	}
	const out = [];
	for (const row of SITE_STRATEGIES) {
		if (row.hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
			out.push({ ua: row.ua || '', referer: row.referer || '' });
		}
	}
	return out;
}

// Many sites embed the full article in a schema.org JSON-LD island even when
// the visible DOM is a teaser. Pick the longest articleBody across blocks.
export function jsonLdArticle(html) {
	const blocks = String(html || '').match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || [];
	let best = null;
	const visit = (node) => {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) {
			node.forEach(visit);
			return;
		}
		const type = String(node['@type'] || '');
		const body = node.articleBody;
		if (/Article|BlogPosting/.test(type) && typeof body === 'string' && body.trim()) {
			if (!best || body.length > best.body.length) {
				best = {
					body,
					headline: typeof node.headline === 'string' ? node.headline : '',
					publisher: node.publisher && typeof node.publisher === 'object' && typeof node.publisher.name === 'string' ? node.publisher.name : '',
				};
			}
		}
		if (node['@graph']) visit(node['@graph']);
	};
	for (const block of blocks) {
		const raw = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
		try {
			visit(JSON.parse(raw));
		} catch {
			// A malformed island never blocks the DOM extraction.
		}
	}
	return best;
}

// Some publishers keep a free AMP copy; the page advertises it itself.
export function ampUrl(html, pageUrl) {
	const m = /<link[^>]*rel=["']amphtml["'][^>]*>/i.exec(String(html || ''));
	if (!m) return null;
	const href = /href=["']([^"']+)["']/i.exec(m[0]);
	if (!href) return null;
	try {
		const url = new URL(href[1], pageUrl);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		return url.toString();
	} catch {
		return null;
	}
}

export function waybackLookupUrl(pageUrl) {
	const url = fetchUrl(pageUrl);
	return url ? `https://web.archive.org/web/2/${url}` : null;
}

// The newest snapshot is sometimes a captured bot-challenge or paywall page,
// so ask the CDX index for the newest captures that answered 200 as HTML.
export function waybackCdxUrl(pageUrl) {
	const url = publicUrl(pageUrl);
	if (!url) return null;
	const key = `${url.hostname}${url.pathname}${url.search}`;
	return `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(key)}&output=json&filter=statuscode:200&filter=mimetype:text/html&limit=-3`;
}

export function waybackSnapshotsFromCdx(raw) {
	let rows;
	try {
		rows = JSON.parse(String(raw || ''));
	} catch {
		return [];
	}
	if (!Array.isArray(rows) || rows.length < 2 || !Array.isArray(rows[0])) return [];
	const tsCol = rows[0].indexOf('timestamp');
	const origCol = rows[0].indexOf('original');
	if (tsCol < 0 || origCol < 0) return [];
	const out = [];
	for (const row of rows.slice(1)) {
		if (!Array.isArray(row)) continue;
		const ts = String(row[tsCol] || '');
		const original = String(row[origCol] || '');
		if (!/^\d{14}$/.test(ts) || !/^https?:\/\//.test(original)) continue;
		out.push(`https://web.archive.org/web/${ts}/${original}`);
	}
	return out.reverse();
}

export function isWaybackSnapshotUrl(raw) {
	let url;
	try {
		url = new URL(String(raw || ''));
	} catch {
		return false;
	}
	return url.hostname === 'web.archive.org' && /^\/web\/\d{6,14}\//.test(url.pathname);
}

const BLOCK_TITLE_START = /^(?:404|403|error|not found|access denied|attention required|just a moment|please hold a moment|wayback machine|client challenge|security verification)\b/i;
const BLOCK_TITLE_ANY = /\b(?:not found|page not found|access denied|access has been blocked)\b/i;
const BLOCK_HEAD = /cf-chl|challenge-platform|px-captcha|please enable js/i;
const BLOCK_PHRASES = [
	'please enable js',
	'enable javascript',
	'access denied',
	'access has been blocked',
	'just a moment',
	'please hold a moment',
	'attention required',
	'verify you are human',
	'are you a robot',
	'checking your browser',
	'confirming your site connection',
	'checking if the site connection is secure',
	'captcha',
	'page not found',
	'404 not found',
	'a required part of this site',
	'disable any ad blockers',
];

export function looksBlocked(html, text, title = '') {
	const name = String(title || '');
	if (BLOCK_TITLE_START.test(name) || BLOCK_TITLE_ANY.test(name)) return true;
	const body = plainArticleText(text).toLowerCase();
	if (body.length < 400 && BLOCK_PHRASES.some((phrase) => body.includes(phrase))) return true;
	return BLOCK_HEAD.test(String(html || '').slice(0, 4000));
}

const PAYWALL_PHRASES = [
	'subscribe to continue',
	'subscribe to read',
	'subscribe to keep reading',
	'subscribe to unlock',
	'already a subscriber',
	'sign in to continue reading',
	'sign in to read this',
	'this article is for subscribers',
	'this content is for subscribers',
	'for subscribers only',
	'exclusive to subscribers',
	'subscription required',
	'continue reading with a subscription',
	'to continue reading, subscribe',
	'reached your article limit',
	'reached your limit of',
	'create an account to continue reading',
];

export function looksPaywalled(html, text) {
	const rawText = plainArticleText(text);
	// A paywall sales pitch can run past 250 words; phrases in the opening
	// lines are a teaser signal at any length.
	const opening = rawText.slice(0, 600).toLowerCase();
	if (PAYWALL_PHRASES.some((phrase) => opening.includes(phrase))) return true;
	if (wordCount(rawText) >= 250) return false;
	const body = rawText.toLowerCase();
	if (PAYWALL_PHRASES.some((phrase) => body.includes(phrase))) return true;
	const page = String(html || '').toLowerCase();
	return PAYWALL_PHRASES.some((phrase) => page.includes(phrase));
}

export function stripArchiveChrome(html) {
	return String(html || '')
		.replace(/<!--\s*BEGIN WAYBACK TOOLBAR INSERT\s*-->[\s\S]*?<!--\s*END WAYBACK TOOLBAR INSERT\s*-->/gi, ' ')
		.replace(/<div\b[^>]*\bid=["']wm-ipp-base["'][^>]*>[\s\S]*?<\/div>/gi, ' ');
}

function meta(html, key) {
	const tags = html.match(/<meta\b[^>]*>/gi) || [];
	for (const tag of tags) {
		const name = attr(tag, 'property') || attr(tag, 'name');
		if (!name || name.toLowerCase() !== key.toLowerCase()) continue;
		const content = decode(attr(tag, 'content') || '').trim();
		if (content) return content;
	}
	return '';
}

function elementText(html, tag) {
	const inner = elementInner(html, tag);
	return inner ? plain(inner) : '';
}

function elementInner(html, tag) {
	const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
	const match = html.match(re);
	return match ? match[1] : '';
}

function attr(tag, name) {
	const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
	const match = tag.match(re);
	if (!match) return '';
	return match[1] || match[2] || '';
}

const NOISE_TAGS = new Set(['script', 'style', 'nav', 'header', 'footer', 'aside', 'form', 'noscript', 'svg', 'iframe', 'button']);

function isLowerAsciiAlnum(c) {
	return (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
}

function isTagNameBoundary(c) {
	return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11 || c === 47 || c === 62;
}

function stripNoiseBlocks(html) {
	const src = String(html || '');
	const lower = src.toLowerCase();
	const len = src.length;
	let parts = null;
	let copyFrom = 0;
	let pos = 0;
	while (pos < len) {
		const open = lower.indexOf('<', pos);
		if (open < 0) break;
		const nameStart = open + 1;
		let nameEnd = nameStart;
		while (nameEnd < len && isLowerAsciiAlnum(lower.charCodeAt(nameEnd))) nameEnd += 1;
		if (nameEnd > nameStart) {
			const tag = lower.slice(nameStart, nameEnd);
			if (NOISE_TAGS.has(tag) && (nameEnd >= len || isTagNameBoundary(lower.charCodeAt(nameEnd)))) {
				if (!parts) parts = [];
				if (open > copyFrom) parts.push(src.slice(copyFrom, open));
				const openEnd = lower.indexOf('>', nameEnd);
				if (openEnd < 0) {
					copyFrom = len;
					break;
				}
				if (lower.charCodeAt(openEnd - 1) === 47) {
					parts.push(' ');
					pos = openEnd + 1;
					copyFrom = pos;
					continue;
				}
				const closeMarker = `</${tag}`;
				const closeIdx = lower.indexOf(closeMarker, openEnd + 1);
				if (closeIdx < 0) {
					parts.push(' ');
					copyFrom = len;
					break;
				}
				const closeEnd = lower.indexOf('>', closeIdx + closeMarker.length);
				parts.push(' ');
				pos = closeEnd < 0 ? len : closeEnd + 1;
				copyFrom = pos;
				continue;
			}
		}
		pos = open + 1;
	}
	if (!parts) return src;
	if (copyFrom < len) parts.push(src.slice(copyFrom));
	return parts.join('');
}

function unwrapWaybackHref(raw) {
	const m = /^https?:\/\/web\.archive\.org\/web\/\d{4,14}(?:[a-z_]+)?\/(https?:\/\/.+)$/i.exec(raw);
	return m ? m[1] : raw;
}

export function resolveArticleLink(rawHref, baseUrl) {
	const decoded = decode(String(rawHref || '')).trim();
	if (!decoded || decoded.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(decoded)) return null;
	let candidate = decoded;
	if (baseUrl) {
		try {
			candidate = new URL(decoded, baseUrl).toString();
		} catch {
			return null;
		}
	}
	candidate = unwrapWaybackHref(candidate);
	const resolved = fetchUrl(candidate);
	if (!resolved) return null;
	return resolved.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s+/g, '%20');
}

function preserveLinks(html, baseUrl) {
	if (!baseUrl) return html;
	const src = String(html || '');
	const lower = src.toLowerCase();
	let out = '';
	let pos = 0;
	while (pos < src.length) {
		const open = lower.indexOf('<a', pos);
		if (open < 0) {
			out += src.slice(pos);
			break;
		}
		const after = open + 2;
		if (after < src.length && !isTagNameBoundary(lower.charCodeAt(after))) {
			out += src.slice(pos, after);
			pos = after;
			continue;
		}
		const gt = src.indexOf('>', after);
		if (gt < 0) {
			out += src.slice(pos);
			break;
		}
		out += src.slice(pos, open);
		if (src.charCodeAt(gt - 1) === 47) {
			pos = gt + 1;
			continue;
		}
		const close = lower.indexOf('</a>', gt + 1);
		if (close < 0) {
			out += src.slice(open, gt + 1);
			pos = gt + 1;
			continue;
		}
		const tag = src.slice(open, gt + 1);
		const inner = src.slice(gt + 1, close);
		const url = resolveArticleLink(attr(tag, 'href'), baseUrl);
		const label = decode(inner.replace(/<[^>]+>/g, ' '))
			.replace(/\s+/g, ' ')
			.replace(/\[/g, '(')
			.replace(/\]/g, ')')
			.trim();
		if (url && label && /[0-9A-Za-z]/.test(label)) {
			out += `[${label}](${url})`;
		} else {
			out += inner;
		}
		pos = close + 4;
	}
	return out;
}

function pickSrcsetUrl(raw) {
	const items = decode(String(raw || ''))
		.split(',')
		.map((part) => part.trim())
		.filter(Boolean);
	let bestUrl = '';
	let bestW = -1;
	for (const item of items) {
		const parts = item.split(/\s+/);
		const url = parts[0];
		if (!url) continue;
		const desc = parts[1] || '';
		const w = desc.endsWith('w') ? Number.parseInt(desc, 10) : 0;
		if (!bestUrl || (Number.isFinite(w) && w > bestW && w <= 1600)) {
			bestUrl = url;
			bestW = Number.isFinite(w) ? w : 0;
		}
	}
	return bestUrl;
}

function isTinyOrIconImage(tag, url) {
	const w = Number.parseInt(attr(tag, 'width'), 10);
	const h = Number.parseInt(attr(tag, 'height'), 10);
	if ((Number.isFinite(w) && w > 0 && w <= 24) || (Number.isFinite(h) && h > 0 && h <= 24)) return true;
	const lower = url.toLowerCase();
	if (/\.svg(?:[?#]|$)|\/(?:pixel|spacer|blank|1x1)\b/i.test(lower)) return true;
	return false;
}

function preserveImages(html, baseUrl) {
	if (!baseUrl) return html;
	const src = String(html || '');
	const lower = src.toLowerCase();
	let out = '';
	let pos = 0;
	let lastUrl = '';
	let count = 0;
	while (pos < src.length) {
		const open = lower.indexOf('<img', pos);
		if (open < 0) {
			out += src.slice(pos);
			break;
		}
		const after = open + 4;
		if (after < src.length && !isTagNameBoundary(lower.charCodeAt(after))) {
			out += src.slice(pos, after);
			pos = after;
			continue;
		}
		const gt = src.indexOf('>', after);
		if (gt < 0) {
			out += src.slice(pos);
			break;
		}
		out += src.slice(pos, open);
		const tag = src.slice(open, gt + 1);
		if (count < 40) {
			const rawSrc =
				attr(tag, 'src') ||
				attr(tag, 'data-src') ||
				attr(tag, 'data-lazy-src') ||
				attr(tag, 'data-original') ||
				pickSrcsetUrl(attr(tag, 'srcset') || attr(tag, 'data-srcset'));
			const url = resolveArticleLink(rawSrc, baseUrl);
			if (url && url !== lastUrl && !isTinyOrIconImage(tag, url)) {
				const alt = decode(attr(tag, 'alt') || '')
					.replace(/\s+/g, ' ')
					.replace(/\[/g, '(')
					.replace(/\]/g, ')')
					.trim()
					.slice(0, 160);
				out += `\n![${alt}](${url})\n`;
				lastUrl = url;
				count += 1;
			}
		}
		pos = gt + 1;
	}
	return out;
}

function plain(html, baseUrl = '') {
	let body = stripNoiseBlocks(html);
	if (baseUrl) body = preserveLinks(body, baseUrl);
	if (baseUrl) body = preserveImages(body, baseUrl);
	body = body.replace(/<br\s*\/?>/gi, '\n');
	body = body.replace(/<\/(p|div|h[1-6]|li|blockquote|tr|section|article|figcaption)>/gi, '\n');
	body = body.replace(/<[^>]+>/g, ' ');
	return decode(body)
		.split('\n')
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.filter(Boolean)
		.join('\n');
}

function decode(raw) {
	return String(raw || '')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&apos;/g, "'")
		.replace(/&#(x?[0-9a-fA-F]+);/g, (all, token) => {
			const code = token[0] === 'x' || token[0] === 'X' ? Number.parseInt(token.slice(1), 16) : Number(token);
			if (!Number.isFinite(code) || code < 1 || code > 0x10ffff) return all;
			return String.fromCodePoint(code);
		});
}

function sentenceSpans(text) {
	const spans = [];
	let start = 0;
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		const boundary = c === '\n' || ((c === '.' || c === '!' || c === '?') && (i + 1 >= text.length || /\s/.test(text[i + 1])));
		if (boundary) {
			const end = c === '\n' ? i : i + 1;
			if (/[0-9A-Za-z]/.test(text.slice(start, end))) spans.push({ start, end });
			let next = end;
			while (next < text.length && /\s/.test(text[next])) next += 1;
			start = next;
			i = next;
			continue;
		}
		i += 1;
	}
	if (start < text.length && /[0-9A-Za-z]/.test(text.slice(start))) spans.push({ start, end: text.length });
	return spans.flatMap((span) => splitLong(text, span.start, span.end));
}

function splitLong(text, start, end) {
	if (end - start <= 240) return [{ start, end }];
	const window = text.slice(start, end);
	const space = window.lastIndexOf(' ', 240);
	const cut = space > 40 ? space : 240;
	const mid = start + cut;
	return [...splitLong(text, start, mid), ...splitLong(text, mid, end)];
}
