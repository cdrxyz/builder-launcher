import { formatPosition } from './media.js';

export const MAX_ARTICLES = 100;
export const MAX_TEXT = 200_000;
export const WPM = 160;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const FNV_MASK = 0xffffffffffffffffn;
function isPrivateHost(rawHost) {
	const host = String(rawHost || '').toLowerCase().replace(/\.+$/, '');
	if (
		!host ||
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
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
	let hash = FNV_OFFSET;
	for (const b of new TextEncoder().encode(text)) {
		hash ^= BigInt(b);
		hash = (hash * FNV_PRIME) & FNV_MASK;
	}
	return hash.toString(16).padStart(16, '0');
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

export function wordCount(text) {
	return String(text || '')
		.split(/\s+/)
		.filter((word) => /[0-9A-Za-z]/.test(word)).length;
}

export function durationMs(text) {
	const words = wordCount(text);
	if (words <= 0) return 0;
	return Math.floor((words * 60_000) / WPM);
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
	const spans = sentenceSpans(text);
	if (!spans.length) return [];
	const words = spans.map((span) => Math.max(1, wordCount(text.slice(span.start, span.end))));
	const total = words.reduce((sum, n) => sum + n, 0) || 1;
	const dur = Math.max(1, durationMs(text));
	let cursor = 0;
	return spans.map((span, index) => {
		const slice = index === spans.length - 1 ? dur - cursor : Math.floor((dur * words[index]) / total);
		const chunk = { start: span.start, end: span.end, startMs: cursor, endMs: cursor + slice };
		cursor += slice;
		return chunk;
	});
}

export function chunkIndexAt(rows, positionMs) {
	if (!rows.length) return 0;
	const pos = Math.max(0, positionMs || 0);
	const hit = rows.findIndex((row) => pos < row.endMs);
	return hit < 0 ? rows.length - 1 : hit;
}

export function positionMsAtChar(text, charIndex) {
	const body = String(text || '');
	if (!body) return 0;
	const rows = chunks(body);
	if (!rows.length) return 0;
	const index = Math.min(Math.max(0, charIndex || 0), body.length);
	let hit = -1;
	rows.forEach((row, i) => {
		if (index >= row.start) hit = i;
	});
	const row = rows[hit < 0 ? 0 : hit];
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

export function extractArticle(html, pageUrl) {
	const source = String(html || '');
	const title = meta(source, 'og:title') || meta(source, 'twitter:title') || elementText(source, 'title') || '';
	const publication = meta(source, 'og:site_name') || meta(source, 'application-name') || meta(source, 'publisher') || publicationFromUrl(pageUrl);
	const substack = substackPost(source);
	if (substack) {
		const bodyText = plain(substack.bodyHtml).slice(0, MAX_TEXT);
		if (bodyText.length >= 40) {
			return {
				title: (substack.title || title || bodyText.split('\n')[0] || '').trim().slice(0, 180),
				publication: substack.publication || publication || publicationFromUrl(pageUrl),
				text: bodyText,
				paywalled: substack.paywalled,
			};
		}
	}
	const region = elementInner(source, 'article') || elementInner(source, 'main') || elementInner(source, 'body') || source;
	const text = plain(region).slice(0, MAX_TEXT);
	if (text.length < 40) return null;
	return {
		title: (title || text.split('\n')[0] || '').trim().slice(0, 180),
		publication: publication || publicationFromUrl(pageUrl),
		text,
	};
}

// Some sites block datacenter readers but serve the full page to social
// crawlers, and the Wayback Machine keeps public copies of paywalled pages.
export const SOCIAL_CRAWLER_UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';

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

const BLOCK_TITLE_START = /^(?:404|403|error|not found|access denied|attention required|just a moment|please hold a moment|wayback machine)\b/i;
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
];

export function looksBlocked(html, text, title = '') {
	const name = String(title || '');
	if (BLOCK_TITLE_START.test(name) || BLOCK_TITLE_ANY.test(name)) return true;
	const body = String(text || '').toLowerCase();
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
	if (wordCount(text) >= 250) return false;
	const body = String(text || '').toLowerCase();
	const page = String(html || '').toLowerCase();
	return PAYWALL_PHRASES.some((phrase) => body.includes(phrase) || page.includes(phrase));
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

function plain(html) {
	let body = String(html || '').replace(
		/<(script|style|nav|header|footer|aside|form|noscript|svg|iframe|button)\b[^>]*>[\s\S]*?<\/\1>/gi,
		' ',
	);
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
