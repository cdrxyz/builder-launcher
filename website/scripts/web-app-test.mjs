import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { decrypt, encodeUtf8, encrypt, MAGIC } from '../public/web/crypto.js';
import { alignOpenOrder, displayDoneTodos, displayOpenTodos, doneTodos, moveOpenItems, newId, noteRank, noteTitle, notesByEdited, openTodos, seedNote, taskRank, TASK_COMPLETE_FADE_MS, TASK_COMPLETE_HOLD_MS } from '../public/web/items.js';
import { renderMarkdown } from '../public/web/markdown.js';
import { credentialsReady, objectUrl, regionFor, sign } from '../public/web/s3.js';
import {
	addTicker,
	finished,
	formatPercent,
	formatPosition,
	formatPrice,
	formatSpeed,
	formatYield,
	homeRows,
	podcastIndexShowsArticle,
	sessionPlayStartsArticle,
	indexAt,
	parseItunes,
	parseOpml,
	parseRss,
	parseTimeseries,
	parseYahooChart,
	parseYahooSearch,
	performance,
	podcastsOf,
	progressAfterSkip,
	quoteStats,
	cagr,
	cagrStats,
	clampSkipSeconds,
	compactEpisode,
	decode,
	feedKey,
	mergeFeed,
	parseDuration,
	timestamps,
	unsubscribe,
	watchlist,
} from '../public/web/media.js';
import {
	builtinPage,
	homePreview,
	pagePrompt,
	slashMatches,
	slashResolve,
	typeMode,
	webPrefixes,
} from '../public/web/commands.js';
import { homePodcastMark } from '../public/web/media.js';
import {
	aqiLabel,
	compass,
	daySummary,
	displayTemperature,
	FORECAST_CURRENT,
	FORECAST_DAILY,
	FORECAST_HOURLY,
	homeTemperature,
	hourLabel,
	kindOfCode,
	parseAqi,
	parseForecast,
	parseGeocode,
	precipAmount,
	pressure,
	uvLabel,
	wind,
} from '../public/web/weather.js';

test('regionFor matches Kotlin', () => {
	assert.equal(regionFor('https://abc.r2.cloudflarestorage.com'), 'auto');
	assert.equal(regionFor('https://s3.us-west-2.amazonaws.com'), 'us-west-2');
	assert.equal(regionFor('https://s3.amazonaws.com'), 'us-east-1');
});

test('objectUrl is path-style', () => {
	assert.equal(
		objectUrl('https://abc.r2.cloudflarestorage.com/', 'my-bucket'),
		'https://abc.r2.cloudflarestorage.com/my-bucket/builder-launcher/backup.enc',
	);
});

test('credentialsReady does not need encryption key', () => {
	assert.equal(credentialsReady('https://x', 'b', 'a', 's'), true);
	assert.equal(credentialsReady('https://x', 'b', 'a', ''), false);
});

test('sign is stable for fixed AWS example inputs', async () => {
	const payload = encodeUtf8('hello');
	const headers = await sign({
		method: 'PUT',
		url: 'https://s3.us-east-1.amazonaws.com/bucket/builder-launcher/backup.enc',
		accessKey: 'AKIAIOSFODNN7EXAMPLE',
		secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
		region: 'us-east-1',
		payload,
		amzDate: '20130524T000000Z',
		extraHeaders: { 'content-type': 'application/octet-stream' },
	});
	const auth = headers.authorization;
	assert.match(
		auth,
		/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request/,
	);
	assert.equal(auth.split('Signature=')[1].length, 64);
	const again = await sign({
		method: 'PUT',
		url: 'https://s3.us-east-1.amazonaws.com/bucket/builder-launcher/backup.enc',
		accessKey: 'AKIAIOSFODNN7EXAMPLE',
		secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
		region: 'us-east-1',
		payload,
		amzDate: '20130524T000000Z',
		extraHeaders: { 'content-type': 'application/octet-stream' },
	});
	assert.equal(auth, again.authorization);
});

test('crypto roundTrip', async () => {
	const plain = encodeUtf8('hello builder');
	const blob = await encrypt(plain, 'passphrase');
	assert.equal(new TextDecoder().decode(blob.subarray(0, 4)), MAGIC);
	assert.deepEqual(await decrypt(blob, 'passphrase'), plain);
});

test('wrong key fails', async () => {
	const blob = await encrypt(encodeUtf8('secret'), 'one');
	await assert.rejects(() => decrypt(blob, 'two'), /Wrong encryption key/);
});

test('notes and todos split like the phone', () => {
	const items = [
		{ id: '1', kind: 'todo', text: 'buy milk', createdAt: 1, completedAt: null, updatedAt: 0 },
		{ id: '2', kind: 'todo', text: 'done', createdAt: 1, completedAt: 9, updatedAt: 0 },
		{ id: '3', kind: 'note', text: '# Hello\nbody', createdAt: 1, updatedAt: 8 },
		{ id: '4', kind: 'note', text: 'older', createdAt: 2, updatedAt: 0 },
	];
	assert.deepEqual(
		openTodos(items).map((item) => item.text),
		['buy milk'],
	);
	assert.deepEqual(
		doneTodos(items).map((item) => item.text),
		['done'],
	);
	assert.deepEqual(
		notesByEdited(items).map((item) => noteTitle(item.text)),
		['Hello', 'older'],
	);
	assert.equal(noteRank(items[2]), 8);
	assert.equal(noteRank(items[3]), 2);
	assert.equal(seedNote('idea'), '# idea');
});

test('a dragged note keeps its order above a later edit', () => {
	const items = [
		{ id: 'a', kind: 'note', text: 'older', createdAt: 5000, updatedAt: 7000, order: 7998, orderedAt: 8000 },
		{ id: 'b', kind: 'note', text: '# newer', createdAt: 6000, updatedAt: 6000, order: 7999, orderedAt: 8000 },
		{ id: 'c', kind: 'note', text: 'fresh', createdAt: 9000, updatedAt: 0 },
		{ id: 'd', kind: 'todo', text: 'not a note', createdAt: 99999, order: 1 },
	];
	assert.equal(noteRank(items[0]), 7998);
	assert.equal(noteRank(items[1]), 7999);
	assert.equal(noteRank(items[2]), 9000);
	assert.deepEqual(
		notesByEdited(items).map((item) => noteTitle(item.text)),
		['fresh', 'newer', 'older'],
	);
});

test('markdown escapes html', () => {
	const html = renderMarkdown('# Hi\n<script>x</script>\n- a');
	assert.match(html, /<h1>Hi<\/h1>/);
	assert.match(html, /&lt;script&gt;/);
	assert.doesNotMatch(html, /<script>/);
});

test('markdown renders fenced code, tables, ordered lists, blockquotes, hr, h1-h6, safe links, and protects inline code', async () => {
	// Fenced code blocks with strict HTML escaping and no bold/italic mangling
	const code = renderMarkdown('```js\nconst a = "**bold** <script>alert(1)</script>";\n```');
	assert.equal(code, '<pre><code>const a = "**bold** &lt;script&gt;alert(1)&lt;/script&gt;";</code></pre>');

	// GFM pipe tables
	const table = renderMarkdown('| a | b |\n|---|---:|\n| 1 | **2** |\n| <img src=x> | `x*y` |');
	assert.match(table, /<table><thead><tr><th>a<\/th><th style="text-align:right">b<\/th><\/tr><\/thead><tbody>/);
	assert.match(table, /<tr><td>1<\/td><td style="text-align:right"><strong>2<\/strong><\/td><\/tr>/);
	assert.match(table, /<tr><td>&lt;img src=x&gt;<\/td><td style="text-align:right"><code>x\*y<\/code><\/td><\/tr><\/tbody><\/table>/);

	// Ordered and unordered lists
	const lists = renderMarkdown('1. first\n2. second\n- bullet\n* star');
	assert.match(lists, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
	assert.match(lists, /<ul><li>bullet<\/li><li>star<\/li><\/ul>/);

	// Blockquotes
	const quote = renderMarkdown('> hello **world**\n> second line');
	assert.match(quote, /<blockquote><p>hello <strong>world<\/strong><\/p>\n<p>second line<\/p><\/blockquote>/);

	// Horizontal rules
	assert.equal(renderMarkdown('---'), '<hr>');
	assert.equal(renderMarkdown('***'), '<hr>');
	assert.equal(renderMarkdown('___'), '<hr>');

	// Headings H1-H6
	const headings = renderMarkdown('# H1\n## H2\n### H3\n#### H4\n##### H5\n###### H6');
	for (let n = 1; n <= 6; n += 1) {
		assert.match(headings, new RegExp(`<h${n}>H${n}</h${n}>`));
	}

	// Safe links (http and https) preserve asterisks and escape query ampersands & labels
	const safe = renderMarkdown('[Docs](https://example.com/a*b*c?x=1&y=2) and [Plain](http://example.org) and [<img src=x>](https://example.com)');
	assert.match(safe, /<a href="https:\/\/example\.com\/a\*b\*c\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">Docs<\/a>/);
	assert.match(safe, /<a href="http:\/\/example\.org" target="_blank" rel="noopener noreferrer">Plain<\/a>/);
	assert.match(safe, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">&lt;img src=x&gt;<\/a>/);

	// Unsafe link schemes must NOT render <a> tags
	for (const bad of [
		'[x](javascript:alert(1))',
		'[x](JaVaScRiPt:void0)',
		'[x](data:text/html,<script>alert(1)</script>)',
		'[x](vbscript:msgbox(1))',
		'[x](https://evil.com" onclick="alert(1))',
	]) {
		const rendered = renderMarkdown(bad);
		assert.doesNotMatch(rendered, /<a\b/i, `unsafe link must not produce <a>: ${bad}`);
		assert.doesNotMatch(rendered, /<script>/i, `unsafe link must escape script tags: ${bad}`);
	}

	// Inline code spans protected before bold/italic/link replacements
	const inlineCode = renderMarkdown('Use `**not bold** and *not italic* and [not](https://x.com)` plus **`code*inside*bold`**');
	assert.match(inlineCode, /<code>\*\*not bold\*\* and \*not italic\* and \[not\]\(https:\/\/x\.com\)<\/code>/);
	assert.match(inlineCode, /<strong><code>code\*inside\*bold<\/code><\/strong>/);

	// Styling exists in app.css
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(css, /\.note-preview pre[\s\S]*\.chat-assistant pre/);
	assert.match(css, /\.note-preview table[\s\S]*\.chat-assistant table/);
	assert.match(css, /\.note-preview blockquote[\s\S]*\.chat-assistant blockquote/);
	assert.match(css, /\.note-preview hr[\s\S]*\.chat-assistant hr/);
	assert.match(css, /\.note-preview a[\s\S]*\.chat-assistant a/);
});

test('web shell files exist', async () => {
	for (const name of ['index.html', 'app.js', 'sw.js', 'manifest.webmanifest', 'app.css', 'media.js', 'commands.js']) {
		const text = await readFile(new URL(`../public/web/${name}`, import.meta.url), 'utf8');
		assert.ok(text.length > 20, name);
	}
});

test('watchlist add and format match the phone', () => {
	const next = addTicker([], { symbol: 'aapl', name: 'Apple Inc.' });
	assert.equal(next[0].symbol, 'AAPL');
	assert.deepEqual(addTicker(next, { symbol: 'AAPL', name: 'dup' }), next);
	assert.equal(formatPrice(12.3), '$12.30');
	assert.equal(formatPercent(-1.5), '-1.50%');
	assert.deepEqual(watchlist({ watchlist: next }), next);
});

test('yahoo search and chart parse', () => {
	const hits = parseYahooSearch(
		JSON.stringify({ quotes: [{ symbol: 'aapl', shortname: 'Apple Inc.', exchDisp: 'NMS' }] }),
	);
	assert.equal(hits[0].symbol, 'AAPL');
	const quote = parseYahooChart(
		JSON.stringify({
			chart: {
				result: [
					{
						meta: {
							symbol: 'AAPL',
							regularMarketPrice: 110,
							chartPreviousClose: 100,
							shortName: 'Apple',
							currency: 'USD',
						},
						timestamp: [1],
						indicators: { quote: [{ close: [110] }] },
					},
				],
			},
		}),
	);
	assert.equal(quote.changePercent, 10);
	assert.equal(quote.points[0].close, 110);
	assert.equal(indexAt(50, 100, 5), 2);
	assert.equal(formatPosition(0, 62_000), '0:00 of 1:02');
	assert.equal(timestamps('intro 1:02 later')[0].positionMs, 62_000);
	assert.equal(formatSpeed(1.2), '1.2×');
});

test('stock detail stats match the phone', () => {
	assert.equal(Number(cagr(100, 121, 2).toFixed(4)), 0.1);
	const year = 365.25 * 86_400;
	const now = 1_800_000_000;
	const points = [
		{ time: now - 10 * year, close: 46.65 },
		{ time: now - 5 * year, close: 75.13 },
		{ time: now - 3 * year, close: 90.96 },
		{ time: now - year, close: 110 },
		{ time: now, close: 121 },
	];
	const row = performance(points, 121, now);
	assert.ok(Math.abs(row.y1 - 10) < 0.2);
	assert.ok(Math.abs(row.y10 - 10) < 0.2);
	const stats = quoteStats({
		open: 100,
		high: 110,
		low: 90,
		volume: 1_000_000,
		pe: 36.61,
		marketCap: 4.67e12,
		eps: 8.74,
		dividendYield: 0.0034,
		beta: 1.09,
		avgVolume: 53_800_000,
		week52High: 260,
		week52Low: 164,
	});
	assert.equal(stats[2].leftLabel, 'P/E');
	assert.equal(stats[2].leftValue, '36.61');
	assert.equal(stats[2].rightValue, '$4.7T');
	assert.equal(stats[3].rightValue, '0.34%');
	assert.equal(stats[4].leftLabel, 'Beta');
	assert.equal(cagrStats(row)[0].leftLabel, '1Y');
	const funds = parseTimeseries(
		JSON.stringify({
			timeseries: {
				result: [
					{ meta: { type: ['trailingPeRatio'] }, trailingPeRatio: [{ reportedValue: { raw: 36.61 } }] },
					{ meta: { type: ['trailingMarketCap'] }, trailingMarketCap: [{ reportedValue: { raw: 4.67e12 } }] },
				],
			},
		}),
	);
	assert.equal(funds.pe, 36.61);
	assert.equal(funds.marketCap, 4.67e12);
	assert.equal(formatYield(0.0034), '0.34%');
});

test('podcast home rows match phone sections', () => {
	const shows = [{ feedUrl: 'https://x/rss', title: 'Show' }];
	const episodes = [
		{ id: 'old', showId: 'https://x/rss', title: 'Old', pubDate: 1 },
		{ id: 'new', showId: 'https://x/rss', title: 'New', pubDate: 9 },
		{ id: 'mid', showId: 'https://x/rss', title: 'Mid', pubDate: 5 },
	];
	const progress = [
		{ episodeId: 'mid', positionMs: 10, durationMs: 600000, lastPlayedAt: 50, finished: false, skipped: false },
	];
	const rows = homeRows(shows, episodes, progress);
	assert.deepEqual(
		rows.map((row) => row.kind + (row.episode?.id || row.show?.title || row.title || row.label || '')),
		[
			'headerrecent',
			'continuemid',
			'more… all recent episodes >',
			'headernext 5 episodes',
			'freshnew',
			'freshold',
			'more… all next episodes >',
			'headerpodcasts',
			'subscriptionShow',
		],
	);
	assert.equal(finished({ finished: true }), true);
	const skipped = progressAfterSkip({ episodeId: 'new', positionMs: 4, savedAt: 9 }, 'new', 1000, 50, true);
	assert.equal(skipped.skipped, true);
	assert.equal(skipped.lastPlayedAt, 50);
	assert.equal(skipped.savedAt, 9);
	assert.equal(podcastsOf({}).shows.length, 0);
});

test('all recent episode rows offer a download', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const podsUi = await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8');
	const start = podsUi.indexOf('export function buildPodcastCatalogScreen');
	const end = podsUi.indexOf('export function buildShowScreen');
	const body = podsUi.slice(start, end);
	assert.match(body, /download: kind === 'recent'/);
	assert.match(body, /dismiss: true/);
	assert.match(js, /function dismissEpisode/);
	assert.match(js, /function downloadEpisode/);
});

test('article rows do not offer a download that replaces the page', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const readsUi = await readFile(new URL('../public/web/reads-ui.js', import.meta.url), 'utf8');
	const list = js.slice(js.indexOf('function readScreen'), js.indexOf('function articleScreen'));
	const playerStart = js.indexOf('function articleScreen');
	const player = js.slice(playerStart);
	assert.match(list, /renderDownloadControl: articleDownloadControl/);
	assert.match(player, /renderDownloadControl: articleDownloadControl/);
	assert.match(readsUi, /renderDownloadControl\(article\)/);
	assert.doesNotMatch(js + readsUi, /iconButton\('download', DOWNLOAD_ICON/);
	assert.match(js, /playbackKind/);
	assert.doesNotMatch(js, /liveAudioPath/);
	assert.doesNotMatch(js, /isTypeSupported\('audio\/mpeg'\)/);
});

test('rss itunes and opml parse', () => {
	const rss = parseRss(
		`<rss><channel><title>Show</title><itunes:author>Ada</itunes:author>
      <item><title>Ep</title><guid>g1</guid><enclosure url="https://cdn/a.mp3"/><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></item>
    </channel></rss>`,
		'https://x/rss',
	);
	assert.equal(rss.show.title, 'Show');
	assert.equal(rss.episodes[0].id, 'g1');
	assert.equal(rss.episodes[0].enclosureUrl, 'https://cdn/a.mp3');
	const itunes = parseItunes(
		JSON.stringify({ results: [{ collectionName: 'Show', artistName: 'Ada', feedUrl: 'https://x/rss' }] }),
	);
	assert.equal(itunes[0].feedUrl, 'https://x/rss');
	const opml = parseOpml(`<opml><body><outline text="Show" xmlUrl="https://x/rss"/></body></opml>`);
	assert.equal(opml[0].feedUrl, 'https://x/rss');
});

test('prefix typeMode and slash match the phone', () => {
	assert.deepEqual(typeMode('>', '-milk'), { prompt: '-', input: 'milk' });
	assert.deepEqual(typeMode('-', 'milk'), { prompt: '-', input: 'milk' });
	assert.equal(pagePrompt('home'), '-');
	assert.equal(pagePrompt('tasks'), '-');
	assert.equal(pagePrompt('habits'), '-');
	assert.equal(pagePrompt('settings'), '-');
	assert.equal(pagePrompt('help'), '-');
	assert.equal(pagePrompt('weather'), '-');
	assert.equal(pagePrompt('pods'), '>');
	assert.equal(pagePrompt('articles'), '>');
	assert.equal(pagePrompt('article'), '>');
	assert.equal(pagePrompt('chat'), '?');
	assert.equal(pagePrompt('chats'), '?');
	assert.equal(slashResolve('set').name, 'settings');
	assert.equal(slashResolve('cl').name, 'clock');
	assert.equal(slashResolve('ai').name, 'ai');
	assert.deepEqual(
		slashMatches('').map((row) => row.name),
		['ai', 'articles', 'clock', 'habits', 'help', 'home', 'notes', 'podcasts', 'pull', 'push', 'settings', 'stocks', 'tasks', 'videos', 'weather'],
	);
	assert.equal(builtinPage('ai'), 'chat');
	assert.equal(builtinPage('clock'), 'clock');
	assert.equal(builtinPage('notes'), 'notes');
	assert.equal(builtinPage('weather'), 'weather');
	assert.equal(builtinPage('articles'), 'read');
	assert.deepEqual(webPrefixes().map((row) => row.glyph), ['-', '+', '$', '?', '/']);
	assert.equal(webPrefixes().some((row) => row.glyph === '*'), false);
	assert.equal(homePreview([{ kind: 'todo', text: 'a' }, { kind: 'todo', text: 'b', completedAt: 1 }, { kind: 'note', text: 'n' }, { kind: 'todo', text: 'c' }]).map((i) => i.text).join(','), 'a,c');
});

test('ai chat plan uses the synced key and refuses a LAN host', async () => {
	const { chatPlan, chatTitle, questionFromInput, threadsOf, bearerOf } = await import('../public/web/ai.js');
	assert.equal(questionFromInput('?  what time'), 'what time');
	assert.equal(chatTitle([{ role: 'user', content: 'first line\nsecond' }]), 'first line');
	assert.deepEqual(
		threadsOf([{ id: 'a', updatedAt: 1, messages: [{ role: 'user', content: 'old' }] }, { id: 'b', updatedAt: 2, messages: [] }]).map((row) => row.id),
		['a'],
	);
	const plan = chatPlan(
		{ provider: 'XAI', apiKey: 'sk-test' },
		[{ role: 'user', content: 'hi' }],
		1_000,
	);
	assert.equal(plan.base, 'https://api.x.ai/v1');
	assert.equal(plan.bearer, 'sk-test');
	assert.equal(plan.oauth, false);
	const signed = chatPlan(
		{ provider: 'XAI', oauthAccess: 'oauth-tok', oauthExpiresAtEpochMs: 400_000 },
		[{ role: 'user', content: 'hi' }],
		1_000,
	);
	assert.equal(bearerOf({ oauthAccess: 'oauth-tok', oauthExpiresAtEpochMs: 400_000 }, 1_000), 'oauth-tok');
	assert.equal(signed.oauth, true);
	assert.match(chatPlan({ provider: 'HERMES', hermesWebUrl: 'http://192.168.1.10:9119' }, [{ role: 'user', content: 'hi' }]).error, /LAN/);
	assert.match(chatPlan({ provider: 'OPENAI' }, [{ role: 'user', content: 'hi' }]).error, /API key/);
});

test('mergeDocs unions items and honors deletedIds', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const a = { exportedAt: 2, items: [{ id: '1', text: 'new', updatedAt: 5 }], deletedIds: ['9'] };
	const b = { exportedAt: 1, items: [{ id: '1', text: 'old', updatedAt: 1 }, { id: '2', text: 'keep' }, { id: '9', text: 'gone' }] };
	const merged = mergeDocs(a, b);
	assert.equal(merged.items.find((i) => i.id === '1').text, 'new');
	assert.equal(merged.items.some((i) => i.id === '2'), true);
	assert.equal(merged.items.some((i) => i.id === '9'), false);
});

test('mergeDocs drops a pin unpinned on either side', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const phone = {
		exportedAt: 20,
		pins: ['keep'],
		pinChanges: [{ packageName: 'gone', pinned: false, at: 20 }],
	};
	const cloud = { exportedAt: 10, pins: ['keep', 'gone'] };
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.deepEqual(merged.pins, ['keep']);
		const change = merged.pinChanges.find((row) => row.packageName === 'gone');
		assert.equal(change.pinned, false);
		assert.equal(change.at, 20);
	}
});

test('mergeDocs prefers an unpin when the stamp matches', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const pinned = {
		exportedAt: 10,
		pins: ['app'],
		pinChanges: [{ packageName: 'app', pinned: true, at: 5 }],
	};
	const unpinned = {
		exportedAt: 10,
		pins: [],
		pinChanges: [{ packageName: 'app', pinned: false, at: 5 }],
	};
	for (const merged of [mergeDocs(pinned, unpinned), mergeDocs(unpinned, pinned)]) {
		assert.equal(merged.pins.includes('app'), false);
		assert.equal(merged.pinChanges.find((row) => row.packageName === 'app').pinned, false);
	}
});

test('mergeDocs drops an alarm deleted on either side', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const gone = { id: 'a-gone', hour: 7, minute: 30 };
	const keep = { id: 'a-keep', hour: 8, minute: 0 };
	const phone = { exportedAt: 20, alarms: [keep], deletedAlarmIds: ['a-gone'] };
	const cloud = { exportedAt: 10, alarms: [gone, keep] };
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.equal(merged.alarms.some((alarm) => alarm.id === 'a-gone'), false);
		assert.equal(merged.alarms.some((alarm) => alarm.id === 'a-keep'), true);
		assert.equal(merged.deletedAlarmIds.includes('a-gone'), true);
	}
});

test('mergeDocs keeps a dismissed alarm from ringing again', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const fired = { id: 'a1', hour: 7, minute: 30, lastFiredAt: 2000 };
	const stale = { id: 'a1', hour: 7, minute: 30, snoozeUntil: 500 };
	const phone = { exportedAt: 20, alarms: [fired] };
	const cloud = { exportedAt: 30, alarms: [stale] };
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.equal(merged.alarms[0].lastFiredAt, 2000);
		assert.equal(merged.alarms[0].snoozeUntil ?? null, null);
	}
});

test('mergeDocs keeps a disabled alarm off when the other copy is still on', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const off = { id: 'a1', hour: 7, minute: 30, enabled: false, lastFiredAt: 2000 };
	const on = { id: 'a1', hour: 7, minute: 30, enabled: true, snoozeUntil: 9000 };
	const phone = { exportedAt: 20, alarms: [off] };
	const cloud = { exportedAt: 40, alarms: [on] };
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		const alarm = merged.alarms[0];
		assert.equal(alarm.enabled, false);
		assert.equal(alarm.lastFiredAt, 2000);
		assert.equal(alarm.snoozeUntil ?? null, null);
	}
});

test('mergeDocs turns an alarm back on when that edit is newer', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const off = { id: 'a1', hour: 7, minute: 30, enabled: false, updatedAt: 100 };
	const on = { id: 'a1', hour: 7, minute: 30, enabled: true, updatedAt: 200, snoozeUntil: 9000 };
	for (const merged of [mergeDocs({ alarms: [off] }, { alarms: [on] }), mergeDocs({ alarms: [on] }, { alarms: [off] })]) {
		const alarm = merged.alarms[0];
		assert.equal(alarm.enabled, true);
		assert.equal(alarm.updatedAt, 200);
		assert.equal(alarm.snoozeUntil, 9000);
	}
});

test('mergeDocs keeps a newer disable over an older enable', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const off = { id: 'a1', hour: 7, minute: 30, enabled: false, updatedAt: 500 };
	const on = { id: 'a1', hour: 7, minute: 30, enabled: true, updatedAt: 100 };
	for (const merged of [mergeDocs({ alarms: [off] }, { alarms: [on] }), mergeDocs({ alarms: [on] }, { alarms: [off] })]) {
		assert.equal(merged.alarms[0].enabled, false);
		assert.equal(merged.alarms[0].updatedAt, 500);
	}
});

test('first join keeps local-only data when remote is empty', async () => {
	const { joinDocs, emptyDoc } = await import('../public/web/merge.js');
	const local = {
		exportedAt: 10,
		items: [
			{ id: 'todo-1', kind: 'todo', text: 'buy milk', createdAt: 1, updatedAt: 1 },
			{ id: 'note-1', kind: 'note', text: 'secret', createdAt: 2, updatedAt: 2 },
		],
		watchlist: [{ symbol: 'AAPL', name: 'Apple' }],
		podcasts: { shows: [{ id: 'https://feeds.example/show', feedUrl: 'https://feeds.example/show', title: 'Show' }], episodes: [], progress: [] },
	};
	for (const joined of [joinDocs(local, null), joinDocs(local, emptyDoc(1))]) {
		assert.equal(joined.items.find((i) => i.id === 'todo-1').text, 'buy milk');
		assert.equal(joined.items.find((i) => i.id === 'note-1').text, 'secret');
		assert.equal(joined.watchlist[0].symbol, 'AAPL');
		assert.equal(joined.podcasts.shows[0].title, 'Show');
	}
});

test('first join unions local with existing account or S3 snapshot', async () => {
	const { joinDocs } = await import('../public/web/merge.js');
	const local = {
		exportedAt: 5,
		items: [{ id: 'phone', text: 'on phone', createdAt: 1, updatedAt: 1 }],
		watchlist: [{ symbol: 'TSLA', name: 'Tesla' }],
	};
	const remote = {
		exportedAt: 8,
		items: [{ id: 'cloud', text: 'in cloud', createdAt: 2, updatedAt: 2 }],
		watchlist: [{ symbol: 'AAPL', name: 'Apple' }],
	};
	const joined = joinDocs(local, remote);
	assert.equal(joined.items.some((i) => i.id === 'phone' && i.text === 'on phone'), true);
	assert.equal(joined.items.some((i) => i.id === 'cloud' && i.text === 'in cloud'), true);
	assert.deepEqual(joined.watchlist.map((w) => w.symbol).sort(), ['AAPL', 'TSLA']);
});

test('slimDoc keeps subscriptions and played progress, not catalogs or quotes', async () => {
	const { slimDoc } = await import('../public/web/merge.js');
	const html = 'd'.repeat(100_000);
	const fat = {
		exportedAt: 1,
		watchlist: [{ symbol: 'AAPL', name: 'Apple', addedAt: 1, price: 190, changePercent: 1.2, previousClose: 188 }],
		podcasts: {
			shows: [{ feedUrl: 'https://feeds.example/show', title: 'Show' }],
			episodes: Array.from({ length: 50 }, (_, i) => ({
				id: `ep-${i}`,
				showId: 'https://feeds.example/show',
				title: `Ep ${i}`,
				enclosureUrl: `https://cdn.example/${i}.mp3`,
				description: html,
			})),
			progress: [
				{ episodeId: 'ep-1', positionMs: 12000, lastPlayedAt: 9 },
				{ episodeId: 'ep-2', positionMs: 0, lastPlayedAt: 0 },
			],
		},
	};
	const full = JSON.stringify(fat);
	const slim = slimDoc(fat);
	assert.equal(full.length > 4_000_000, true);
	assert.equal(JSON.stringify(slim).length < 2_000, true);
	assert.deepEqual(slim.podcasts.episodes, []);
	assert.deepEqual(slim.podcasts.progress.map((row) => row.episodeId), ['ep-1']);
	assert.equal(slim.podcasts.shows[0].title, 'Show');
	assert.equal(slim.watchlist[0].symbol, 'AAPL');
	assert.equal(slim.watchlist[0].price, undefined);
});

test('slimDoc keeps a dismiss that was never played', async () => {
	const { slimDoc } = await import('../public/web/merge.js');
	const slim = slimDoc({
		podcasts: {
			progress: [
				{ episodeId: 'played', lastPlayedAt: 9 },
				{ episodeId: 'fresh', lastPlayedAt: 0 },
				{ episodeId: 'gone', lastPlayedAt: 0, skipped: true },
			],
		},
	});
	assert.deepEqual(slim.podcasts.progress.map((row) => row.episodeId).sort(), ['gone', 'played']);
});

test('a dismissed episode stays out of next after either merge order', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const { homeRows } = await import('../public/web/media.js');
	const show = { feedUrl: 'https://feeds.example/show', title: 'Show' };
	const episode = { id: 'ep', showId: show.feedUrl, title: 'Nope', pubDate: 9 };
	const phone = {
		exportedAt: 50,
		podcasts: {
			shows: [show],
			episodes: [episode],
			progress: [{ episodeId: 'ep', positionMs: 12000, lastPlayedAt: 40, skipped: true }],
		},
	};
	const cloud = {
		exportedAt: 40,
		podcasts: {
			shows: [show],
			episodes: [episode],
			progress: [{ episodeId: 'ep', positionMs: 12000, lastPlayedAt: 40, skipped: false }],
		},
	};
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		const row = merged.podcasts.progress.find((item) => item.episodeId === 'ep');
		assert.equal(row.skipped, true);
		const fresh = homeRows(merged.podcasts.shows, merged.podcasts.episodes, merged.podcasts.progress)
			.filter((item) => item.kind === 'fresh')
			.map((item) => item.episode.id);
		assert.equal(fresh.includes('ep'), false);
	}
});

test('writeSnapshot stores a slim copy and recovers from Safari quota', async () => {
	const { writeSnapshot, isQuotaError } = await import('../public/web/merge.js');
	assert.equal(isQuotaError({ name: 'QuotaExceededError', message: 'The quota has been exceeded.' }), true);
	const fat = {
		podcasts: {
			shows: [{ feedUrl: 'https://feeds.example/show', title: 'Show' }],
			episodes: [{ id: 'ep-1', showId: 'https://feeds.example/show', title: 'Ep', description: 'd'.repeat(1000) }],
			progress: [{ episodeId: 'ep-1', lastPlayedAt: 9 }],
		},
	};
	const store = new Map();
	let throws = 1;
	const storage = {
		setItem(key, value) {
			if (throws > 0) {
				throws -= 1;
				const err = new Error('The quota has been exceeded.');
				err.name = 'QuotaExceededError';
				err.code = 22;
				throw err;
			}
			store.set(key, value);
		},
		removeItem(key) {
			store.delete(key);
		},
	};
	assert.equal(writeSnapshot(storage, 'snap', fat), true);
	const saved = JSON.parse(store.get('snap'));
	assert.deepEqual(saved.podcasts.episodes, []);
	assert.equal(saved.podcasts.shows[0].title, 'Show');
	assert.equal(saved.podcasts.progress[0].episodeId, 'ep-1');
});

test('slim account snapshots need RSS hydrate for every subscribed show', async () => {
	const { slimDoc } = await import('../public/web/merge.js');
	const { showsNeedingFeed, podcastsOf } = await import('../public/web/media.js');
	const fat = {
		podcasts: {
			shows: [
				{ feedUrl: 'https://feeds.example/a', title: 'A' },
				{ feedUrl: 'https://feeds.example/b', title: 'B' },
			],
			episodes: [
				{ id: 'ep-a', showId: 'https://feeds.example/a', title: 'Ep A' },
				{ id: 'ep-b', showId: 'https://feeds.example/b', title: 'Ep B' },
			],
			progress: [],
		},
	};
	const slim = slimDoc(fat);
	assert.deepEqual(
		showsNeedingFeed(podcastsOf(slim)).map((show) => show.feedUrl),
		['https://feeds.example/a', 'https://feeds.example/b'],
	);
});

test('shows with cached episodes stay stale after the refresh window', async () => {
	const { showsNeedingFeed, podcastsOf, FEED_STALE_MS } = await import('../public/web/media.js');
	const now = Date.now();
	const doc = {
		podcasts: {
			shows: [
				{ feedUrl: 'https://feeds.example/fresh', title: 'F', lastCheckedAt: now - 60_000 },
				{ feedUrl: 'https://feeds.example/stale', title: 'S', lastCheckedAt: now - FEED_STALE_MS - 1 },
				{ feedUrl: 'https://feeds.example/never', title: 'N' },
			],
			episodes: [
				{ id: 'ep-f', showId: 'https://feeds.example/fresh', title: 'Ep F' },
				{ id: 'ep-s', showId: 'https://feeds.example/stale', title: 'Ep S' },
			],
			progress: [],
		},
	};
	assert.deepEqual(
		showsNeedingFeed(podcastsOf(doc), now).map((show) => show.feedUrl),
		['https://feeds.example/stale', 'https://feeds.example/never'],
	);
	// exportedAt is not a feed check. A just-exported snapshot still refreshes
	// a show that has episodes but has never been checked.
	const bag = podcastsOf({ ...doc, exportedAt: now });
	delete bag.shows[0].lastCheckedAt;
	assert.equal(bag.exportedAt, undefined);
	assert.deepEqual(
		showsNeedingFeed(bag, now).map((show) => show.feedUrl),
		['https://feeds.example/fresh', 'https://feeds.example/stale', 'https://feeds.example/never'],
	);
});

test('a failed feed does not discard shows that parsed', async () => {
	const { applyCheckedFeeds } = await import('../public/web/media.js');
	const shows = [
		{ feedUrl: 'https://feeds.example/ok', title: 'Ok', lastCheckedAt: 1 },
		{ feedUrl: 'https://feeds.example/bad', title: 'Bad', lastCheckedAt: 1 },
	];
	const episodes = [
		{ id: 'old-ok', showId: 'https://feeds.example/ok', title: 'Old' },
		{ id: 'old-bad', showId: 'https://feeds.example/bad', title: 'Keep' },
	];
	const applied = applyCheckedFeeds(shows, episodes, [
		{
			feedUrl: 'https://feeds.example/ok',
			feed: {
				show: { feedUrl: 'https://feeds.example/ok', title: 'Ok' },
				episodes: [{ id: 'new-ok', showId: 'https://feeds.example/ok', title: 'New' }],
			},
		},
		{ feedUrl: 'https://feeds.example/bad', feed: null },
	], 50);
	assert.deepEqual(applied.failed, ['https://feeds.example/bad']);
	assert.equal(applied.shows[0].lastCheckedAt, 50);
	assert.equal(applied.shows[1].lastCheckedAt, 1);
	assert.equal(applied.shows[1], shows[1]);
	assert.deepEqual(applied.episodes.map((episode) => episode.id), ['old-bad', 'new-ok']);
});

test('a saved catalog opens podcast screens without waiting on RSS', async () => {
	const { compactCatalog, restoreCatalog, showsInFeedOrder, showsNeedingFeed, podcastsOf, FEED_CACHE_CONTROL } = await import('../public/web/media.js');
	const html = '<p>Hello <b>notes</b></p>';
	const episodes = Array.from({ length: 70 }, (_, i) => ({
		id: `ep-${i}`,
		showId: 'https://feeds.example/show',
		title: `Ep ${i}`,
		pubDate: i,
		durationMs: 1000,
		enclosureUrl: 'https://cdn.example/a.mp3',
		description: html,
	}));
	episodes.push({ id: 'other', showId: 'https://feeds.example/gone', title: 'Gone', pubDate: 9, description: 'x' });
	const compact = compactCatalog(episodes, 60);
	assert.equal(compact.filter((row) => row.showId === 'https://feeds.example/show').length, 60);
	assert.equal(compact[0].id, 'ep-69');
	assert.equal(compact[0].description, 'Hello notes');
	assert.equal(compact.some((row) => row.id === 'other'), true);
	const slim = {
		podcasts: {
			shows: [{ feedUrl: 'https://feeds.example/show', title: 'Show', lastCheckedAt: Date.now() }],
			episodes: [],
			progress: [],
		},
	};
	const restored = restoreCatalog(slim, compact);
	assert.equal(restored.podcasts.episodes.length, 60);
	assert.equal(showsNeedingFeed(podcastsOf(restored)).length, 0);
	const ordered = showsInFeedOrder(
		[
			{ feedUrl: 'https://feeds.example/a' },
			{ feedUrl: 'https://feeds.example/open' },
		],
		'https://feeds.example/open',
	);
	assert.equal(ordered[0].feedUrl, 'https://feeds.example/open');
	assert.equal(FEED_CACHE_CONTROL, 'public, max-age=900');
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const podsUi = await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8');
	assert.match(js, /loadCatalog\(\)[\s\S]*?state\.doc = restoreCatalog\(state\.doc, cat\);/);
	assert.match(js, /function readCheckpoint\(force\)/);
	assert.match(js, /function paintReadPos\(\)/);
	assert.match(js, /fetchOneShow\(open\)/);
	assert.match(podsUi, /appendWindow\(wrap, list/);
});

test('opening a show refreshes through go and paints the show screen', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const podsUi = await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8');
	assert.match(js, /state\.showId = feedUrl;\s*go\('show'\)/);
	assert.match(js, /state\.tab === 'pods' \|\| state\.tab === 'show'/);
	assert.match(podsUi, /Could not refresh this feed/);
	assert.doesNotMatch(js + podsUi, /Pull to refresh the feeds/);
});

test('mergeDocs keeps local show notes when the cloud copy omitted them', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const html = '<p>show notes</p>';
	const merged = mergeDocs(
		{
			exportedAt: 10,
			podcasts: { episodes: [{ id: 'ep-1', title: 'Ep', pubDate: 5, description: html }] },
		},
		{
			exportedAt: 11,
			podcasts: { episodes: [{ id: 'ep-1', title: 'Ep', pubDate: 5, description: '' }] },
		},
	);
	assert.equal(merged.podcasts.episodes[0].description, html);
});

test('overwrite warning is confirmed before login or S3 pull', async () => {
	const { OVERWRITE_WARNING, confirmOverwriteLocal } = await import('../public/web/account.js');
	assert.match(OVERWRITE_WARNING, /overwrite any local data/);
	assert.equal(confirmOverwriteLocal(() => true), true);
	assert.equal(confirmOverwriteLocal(() => false), false);
});

test('weather parse and home temperature match the phone', () => {
	const places = parseGeocode(JSON.stringify({
		results: [{ name: 'Kitchener', latitude: 43.45, longitude: -80.49, admin1: 'Ontario', country: 'Canada' }],
	}));
	assert.equal(places[0].label, 'Kitchener, Ontario, Canada');
	const fetched = Date.parse('2026-09-08T16:00:00Z');
	const forecast = parseForecast(JSON.stringify({
		latitude: 43.45,
		longitude: -80.49,
		timezone: 'America/Toronto',
		current: {
			temperature_2m: 18.2,
			apparent_temperature: 16.4,
			weather_code: 3,
			relative_humidity_2m: 64,
			precipitation: 0.0,
			wind_speed_10m: 12.4,
			wind_direction_10m: 270,
			wind_gusts_10m: 22.0,
			surface_pressure: 1013.2,
			visibility: 24100,
			cloud_cover: 80,
			is_day: 1,
			dew_point_2m: 11.1,
		},
		hourly: {
			time: ['2026-09-08T12:00', '2026-09-08T13:00', '2026-09-08T22:00'],
			temperature_2m: [18.2, 19.0, 12.0],
			weather_code: [3, 61, 0],
			precipitation_probability: [40, 70, 5],
			uv_index: [4.2, 5.1, 0.0],
			is_day: [1, 1, 0],
		},
		daily: {
			time: ['2026-09-08', '2026-09-09'],
			weather_code: [3, 61],
			temperature_2m_max: [22.1, 18.0],
			temperature_2m_min: [11.0, 10.0],
			precipitation_probability_max: [40, 80],
			precipitation_sum: [1.2, 8.4],
			sunrise: ['2026-09-08T06:42', '2026-09-09T06:43'],
			sunset: ['2026-09-08T19:51', '2026-09-09T19:49'],
			uv_index_max: [5.4, 3.1],
		},
	}), fetched, 42);
	assert.equal(forecast.current.temperatureC, 18);
	assert.equal(forecast.current.feelsC, 16);
	assert.equal(forecast.current.humidity, 64);
	assert.equal(forecast.current.precipProb, 40);
	assert.equal(forecast.current.windDir, 270);
	assert.equal(forecast.hourly.length, 3);
	assert.equal(forecast.hourly[0].isDay, true);
	assert.equal(forecast.hourly[2].isDay, false);
	assert.equal(forecast.daily[0].precipMm, 1.2);
	assert.equal(forecast.daily[0].sunrise, '06:42');
	assert.equal(forecast.aqi, 42);
	assert.equal(kindOfCode(3), 'CLOUDY');
	assert.equal(homeTemperature(12, 'METRIC'), '12°');
	assert.equal(displayTemperature(12, 'IMPERIAL'), 54);
	assert.equal(hourLabel(fetched, 'America/Toronto'), '12');
	assert.equal(compass(270), 'W');
	assert.equal(uvLabel(4.2), '4 mod');
	assert.equal(aqiLabel(42), '42 good');
	assert.equal(wind(12.4, 270, 'METRIC'), '12 km/h W');
	assert.match(pressure(1013.2, 'METRIC'), /hPa/);
	assert.equal(precipAmount(1.2, 'METRIC'), '1.2 mm');
	assert.equal(precipAmount(8.4, 'IMPERIAL'), '0.33 in');
	assert.equal(daySummary({ date: '2026-09-08', code: 3, highC: 22, lowC: 11, precipProb: 40, precipMm: 1.2 }, 'METRIC'), '40% · 1.2 mm');
	assert.equal(daySummary({ date: '2026-09-09', code: 61, highC: 18, lowC: 10, precipProb: 80, precipMm: 8.4 }, 'METRIC'), '80% · 8.4 mm');
	assert.equal(daySummary({ date: '2026-09-10', code: 0, highC: 24, lowC: 12, precipProb: 10, uv: 8.2, precipMm: 0 }, 'METRIC'), 'clear · UV 8');
	assert.equal(daySummary({ date: '2026-09-13', code: 95, highC: 17, lowC: 11, precipProb: 70, precipMm: 12 }, 'METRIC'), 'storms · 12 mm');
	assert.equal(daySummary({ date: '2026-09-12', code: 45, highC: 19, lowC: 12, precipProb: 10, precipMm: 0 }, 'METRIC'), 'fog');
	assert.equal(parseAqi(JSON.stringify({ current: { us_aqi: 42, european_aqi: 18 } })), 42);
});

test('weather screen layout matches the phone', async () => {
	const js = [
		await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/stocks-weather-ui.js', import.meta.url), 'utf8'),
	].join('\n');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	const worker = await readFile(new URL('../../cloudflare/src/index.ts', import.meta.url), 'utf8');
	assert.match(js, /weather-hero/);
	assert.match(js, /H \$\{temp\(today\.highC, units\)\}  L \$\{temp\(today\.lowC, units\)\}/);
	assert.match(js, /buildWeatherStat\('Feels'/);
	assert.match(js, /buildWeatherStat\('Precip'/);
	assert.match(js, /buildWeatherStat\('Wind'/);
	assert.match(js, /weather-hours/);
	assert.match(js, /\['Humidity'/);
	assert.match(js, /\['Dew point'/);
	assert.match(js, /\['UV index'/);
	assert.match(js, /\['Pressure'/);
	assert.match(js, /\['Visibility'/);
	assert.match(js, /\['Cloud cover'/);
	assert.match(js, /\['Sunrise'/);
	assert.match(js, /\['Sunset'/);
	assert.match(js, /\['Gusts'/);
	assert.match(js, /\['Air quality'/);
	assert.match(js, /\/api\/weather\/air\?/);
	assert.match(css, /\.weather-hero/);
	assert.match(css, /\.weather-hours/);
	assert.match(css, /\.weather-details/);
	assert.match(worker, /\/api\/weather\/air/);
	assert.match(worker, new RegExp(FORECAST_CURRENT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
	assert.match(worker, new RegExp(FORECAST_HOURLY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
	assert.match(worker, new RegExp(FORECAST_DAILY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
	assert.match(worker, /air-quality-api\.open-meteo\.com/);
});

test('home podcast mark matches the phone', () => {
	assert.equal(homePodcastMark(false, false, null), 'HEADPHONES');
	assert.equal(homePodcastMark(true, true, null), 'PAUSE');
	assert.equal(homePodcastMark(false, true, 1000), 'PLAY');
	assert.equal(homePodcastMark(false, true, 8000), 'HEADPHONES');
	assert.equal(podcastIndexShowsArticle(true, true, true), true);
	assert.equal(podcastIndexShowsArticle(false, true, true), false);
	assert.equal(podcastIndexShowsArticle(false, true, false, 'podcast'), false);
	assert.equal(podcastIndexShowsArticle(false, true, false, 'article'), true);
	assert.equal(sessionPlayStartsArticle({ owner: 'article', pageVisible: true }), false);
	assert.equal(sessionPlayStartsArticle({ owner: 'article', pageVisible: false }), true);
	assert.equal(sessionPlayStartsArticle({ owner: 'podcast', pageVisible: false }), false);
});

test('command bar enter key is go so iOS Return submits a todo', async () => {
	const text = await readFile(new URL('../public/web/home-ui.js', import.meta.url), 'utf8');
	assert.match(text, /input\.enterKeyHint = promptEnterHint\(\)/);
	assert.match(text, /function promptEnterHint\(\) \{\s*return 'go';\s*\}/);
	assert.doesNotMatch(text, /return 'done'/);
});

test('command bar shows a tappable check or send on the right', async () => {
	const js = await readFile(new URL('../public/web/home-ui.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(js, /function commandSubmitKind\(prompt\) \{\s*return prompt === '-' \? 'check' : 'send';\s*\}/);
	assert.match(js, /submit\.className = 'command-submit'/);
	assert.match(js, /commandSubmitIcon\(commandSubmitKind\(prompt\)\)/);
	assert.match(js, /save task/);
	assert.match(js, /'✓'/);
	assert.match(css, /\.command-submit \{[^}]*min-width:\s*2\.6rem/s);
	assert.match(css, /\.command-bar \{[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\) auto/s);
	assert.doesNotMatch(css, /\.command-submit \{[^}]*clip-path:\s*inset\(50%\)/s);
});

test('command dock keeps extra bottom space on iPhone standalone PWA', async () => {
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	const sw = await readFile(new URL('../public/web/sw.js', import.meta.url), 'utf8');
	assert.match(
		css,
		/@media \(max-width: 48rem\) \{[\s\S]*?padding-bottom:\s*max\(3rem, calc\(1\.85rem \+ env\(safe-area-inset-bottom, 0px\)\)\)/,
	);
	assert.match(
		css,
		/@media \(display-mode: standalone\) \{\s*\.command-dock \{\s*padding-bottom:\s*max\(3\.5rem, calc\(2\.25rem \+ env\(safe-area-inset-bottom, 0px\)\)\)/s,
	);
	assert.match(sw, /builder-launcher-web-v95/);
	assert.doesNotMatch(sw, /\/api\/articles\/live/);
	assert.doesNotMatch(sw, /liveStreams/);
});

test('chat imports chatDisplay and never wedges the composer', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	// chatDisplay is called in askAi/readChat. app.js is an ES module, so it must
	// be imported — a missing binding throws ReferenceError and wedges state.asking.
	const aiImport = js.match(/import \{([\s\S]*?)\} from '\.\/ai\.js';/);
	assert.ok(aiImport, 'app.js imports from ./ai.js');
	assert.match(aiImport[1], /\bchatDisplay\b/);
	// askAi clears asking in a finally so a later throw cannot wedge the composer.
	const askAi = js.slice(js.indexOf('async function askAi('), js.indexOf('async function readChat('));
	assert.match(askAi, /finally \{[\s\S]*?state\.asking = false;/);
});

test('the web app fetches an article from /api/articles with auth', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(js, /apiFetch\(`\/api\/articles\?url=/);
	assert.doesNotMatch(js, /\/api\/read/);
	assert.match(js, /\/api\/articles\/audio/);
	assert.doesNotMatch(js, /function ensureSpeech/);
	assert.doesNotMatch(js, /function fetchSpeech/);
});

test('list rows stack title over subtitle so long show names cannot crush the title', async () => {
	const domUi = await readFile(new URL('../public/web/dom-ui.js', import.meta.url), 'utf8');
	const podsUi = await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(domUi, /export function listRow\(/);
	assert.match(domUi, /copy\.className = 'copy'/);
	assert.match(podsUi, /subtitle: show\?\.title \|\| ''/);
	assert.doesNotMatch(domUi, /join\(' · '\)/);
	assert.match(css, /\.row \.copy \{[^}]*min-width:\s*0/s);
	assert.match(css, /\.row \.copy \.body \{[^}]*-webkit-line-clamp:\s*3/s);
	assert.match(css, /\.show-screen \.row \.copy \.body \{[^}]*-webkit-line-clamp:\s*unset/s);
	assert.match(podsUi, /export function buildShowScreen\([\s\S]*?wrap\.className = 'show-screen';/);
	assert.match(css, /\.row \.body \{[^}]*word-break:\s*normal/s);
	assert.doesNotMatch(css, /word-break:\s*break-word/);
});

test('PWA chrome uses a gear, auto-sync, now playing, and Android-style tasks', async () => {
	const js = (await Promise.all([
		'app.js',
		'dom-ui.js',
		'home-ui.js',
		'tasks-ui.js',
		'settings-ui.js',
		'video-controller.js',
	].map((f) => readFile(new URL(`../public/web/${f}`, import.meta.url), 'utf8')))).join('\n');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(js, /function buildGearButton\(/);
	assert.match(js, /aria-label', 'settings'/);
	assert.doesNotMatch(js, /push\*' : 'push'/);
	assert.match(js, /function autoSyncCard\(/);
	assert.match(js, /id: 'save', label: 'on save'/);
	assert.match(js, /function maybeSyncSave\(/);
	assert.match(js, /function finishSyncPaint\(/);
	assert.match(js, /autoSyncDelay\(syncWaitMs\(\), state\.busy, composing\(\)\)/);
	assert.match(js, /holdSync\('text'\)/);
	assert.match(js, /holdSync\('order'\)/);
	assert.match(js, /function nowPlayingBar\(/);
	assert.match(js, /podcastIndexShowsArticle\(readSpeak\.playing/);
	assert.match(js, /sessionPlayStartsArticle\(\{ owner: playbackOwner, pageVisible: document\.visibilityState === 'visible' \}\)/);
	assert.match(js, /playbackOwner = 'podcast'/);
	assert.match(js, /setPlaybackOwner\('video'\)/);
	assert.match(js, /'Saved Articles'/);
	assert.match(js, /label\.textContent = 'now playing'/);
	assert.match(js, /className = 'body todo-text'/);
	assert.match(js, /function taskCheckButton\(/);
	assert.match(js, /aria-label', done \? 'reopen task' : 'complete task'/);
	assert.doesNotMatch(js, /iconButton\('edit task'/);
	assert.match(js, /iconButton\('delete task'/);
	assert.match(js, /iconButton\('move task up'/);
	assert.match(js, /function attachTaskDrag\(/);
	assert.match(css, /\.task-move \{/);
	assert.match(css, /\.row \.task-check \{/);
	assert.match(js, /function updateTodoText\(/);
	assert.doesNotMatch(js, /mark\.textContent = done \? '×' : '·'/);
	assert.match(css, /\.now-playing \{/);
	assert.match(css, /\.ghost\.gear/);
	assert.doesNotMatch(js, /M9 1\.5v2\.1/);
	assert.match(js, /if \(state\.tab === 'home'\) app\.append\(main\(\), commandDock\(\)\)/);
	assert.doesNotMatch(js, /el\.append\(title\(''\)\);/);
	assert.match(js, /cluster\.append\(buildAnalogClock\(/);
	assert.match(js, /right\.append\(buildGearButton\(/);
	assert.match(css, /\.clock-status \{/);
	assert.match(css, /\.podcast-mark svg[\s\S]{0,80}width:\s*var\(--chrome-icon\)/);
	assert.match(css, /--chrome-icon:\s*1\.5rem/);
	assert.match(css, /--chrome-bar:\s*3\.5rem/);
	assert.match(css, /header\.app-bar \{[^}]*height:\s*var\(--chrome-bar\)/s);
	assert.match(css, /main\.home-main \{[^}]*padding-top:\s*calc\(\(var\(--chrome-bar\) - var\(--chrome-icon\)\) \/ 2\)/s);
	assert.match(css, /--screen-pad-top:\s*1\.5rem/);
	assert.match(css, /--tap:\s*3\.25rem/);
	assert.match(css, /header\.app-bar > \.ghost:first-child::before/);
	assert.match(css, /\.podcast-mark::before \{[^}]*position:\s*absolute/s);
	assert.doesNotMatch(css, /\.podcast-mark::before \{[^}]*position:\s*fixed/s);
	assert.doesNotMatch(css, /header\.app-bar > \.ghost:first-child::before[\s\S]{0,160}position:\s*fixed/);
	assert.match(css, /--screen-pad-bottom:\s*2\.5rem/);
	assert.match(css, /padding:\s*var\(--screen-pad-top\) var\(--chrome-inset\) var\(--screen-pad-bottom\)/);
	assert.match(css, /\.speed-menu \{[^}]*position:\s*fixed/s);
	assert.match(css, /\.speed-menu \{[^}]*overflow-y:\s*auto/s);
	assert.match(css, /main\.home-main \{/);
	assert.match(js, /innerHTML = '<svg[^>]*><path d="M7\.2 1\.6/);
});

test('mobile shell pins home to the top and follows the visual viewport', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	const html = await readFile(new URL('../public/web/index.html', import.meta.url), 'utf8');
	assert.match(js, /function pinVisualViewport\(/);
	assert.match(js, /pinVisualViewport\(\)/);
	assert.match(js, /input\.focus\(\{ preventScroll: true \}\)/);
	assert.match(css, /\.home \{[^}]*justify-content:\s*flex-start/s);
	assert.match(css, /#app \{[^}]*height:\s*var\(--vv-height/s);
	assert.match(css, /html,\s*body \{[^}]*overflow:\s*hidden/s);
	assert.match(html, /interactive-widget=resizes-content/);
});

test('checking a task keeps list scroll instead of jumping to the top', async () => {
	const js = [
		await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/dom-ui.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/tasks-ui.js', import.meta.url), 'utf8'),
	].join('\n');
	assert.match(js, /listTab === state\.tab \? list\.scrollTop : 0/);
	assert.match(js, /next\.scrollTop = restore/);
	assert.match(js, /function noFocusScroll\(el\) \{/);
	assert.match(js, /pointerdown', \(event\) => event\.preventDefault\(\)/);
	assert.match(js, /noFocusScroll\(el\)/);
	assert.match(js, /noFocusScroll\(body\)/);
	assert.match(js, /tag === 'INPUT' \|\| tag === 'TEXTAREA'/);
	assert.doesNotMatch(js, /addEventListener\('focusin', \(\) => \{\s*apply\(\);\s*window\.scrollTo\(0, 0\);/s);
});

test('completing a task holds strikethrough then fades into done', async () => {
	const items = [
		{ id: 'a', kind: 'todo', text: 'a', completedAt: null },
		{ id: 'b', kind: 'todo', text: 'b', completedAt: 2 },
		{ id: 'c', kind: 'todo', text: 'c', completedAt: null },
		{ id: 'd', kind: 'todo', text: 'd', completedAt: 3 },
	];
	const pending = new Map([['b', 1]]);
	assert.deepEqual(displayOpenTodos(items, pending).map((row) => row.text), ['a', 'b', 'c']);
	assert.deepEqual(displayDoneTodos(items, pending).map((row) => row.text), ['d']);
	assert.equal(TASK_COMPLETE_HOLD_MS, 1000);
	assert.equal(TASK_COMPLETE_FADE_MS, 280);
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(js, /function beginCompleteAnim\(/);
	assert.match(js, /row\.classList\.add\('task-leaving'\)/);
	assert.match(js, /enteringComplete\.add\(id\)/);
	assert.match(css, /\.row\.task-leaving \{/);
	assert.match(css, /@keyframes task-leave/);
	assert.match(css, /@keyframes task-enter/);
});

test('settings and help do not open the slash list by themselves', async () => {
	const js = [
		await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/home-ui.js', import.meta.url), 'utf8'),
	].join('\n');
	assert.match(js, /else if \(menu === 'slash'\) dock\.append\(buildSlashMenu\(/);
	assert.doesNotMatch(js, /state\.prompt === '\/' \|\| state\.menu === 'slash'/);
	assert.match(js, /state\.prompt = DEFAULT_PROMPT/);
	assert.doesNotMatch(js, /state\.tab = 'settings';\s*state\.prompt = '\/'/s);
	assert.match(js, /await pull\(\);/);
	assert.doesNotMatch(js, /overwrite: mode === 'login'/);
});

test('account API calls abort after 20s', async () => {
	const { API_TIMEOUT_MS, isAbortError } = await import('../public/web/account.js');
	const js = await readFile(new URL('../public/web/account.js', import.meta.url), 'utf8');
	assert.equal(API_TIMEOUT_MS, 20_000);
	assert.equal(isAbortError({ name: 'TimeoutError' }), true);
	assert.equal(isAbortError({ name: 'AbortError' }), true);
	assert.equal(isAbortError({ name: 'TypeError' }), false);
	assert.match(js, /timeout = API_TIMEOUT_MS/);
	assert.match(js, /AbortSignal\.timeout\(timeout\)/);
	assert.match(js, /Request timed out\. Try again\./);
});

test('vault calls ride the longer budget and an abort reads as interrupted', async () => {
	const { VAULT_TIMEOUT_MS, syncStatusFromError } = await import('../public/web/account.js');
	assert.equal(VAULT_TIMEOUT_MS, 60_000);
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const vaultCalls = js.match(/apiJson\('\/api\/vault'[\s\S]*?\}\)/g) || [];
	assert.equal(vaultCalls.length, 2);
	for (const call of vaultCalls) assert.match(call, /VAULT_TIMEOUT_MS/);
	const safariAbort = { name: 'AbortError', message: 'The operation was aborted.' };
	const timedOut = { name: 'TimeoutError', message: 'signal timed out' };
	for (const err of [safariAbort, timedOut]) {
		assert.equal(syncStatusFromError(err), 'Interrupted. It will retry on its own.');
	}
	assert.equal(syncStatusFromError(new Error('HTTP 503')), 'HTTP 503');
	assert.equal(syncStatusFromError(new Error('Too many attempts. Try again later.')), 'Sync is busy. It will retry.');
	assert.equal(syncStatusFromError('Too many attempts. Try again later.'), 'Sync is busy. It will retry.');
	assert.equal(syncStatusFromError({ status: 429 }), 'Sync is busy. It will retry.');
	assert.equal(syncStatusFromError({ status: 429, message: 'HTTP 429' }), 'Sync is busy. It will retry.');
	assert.equal(syncStatusFromError(new Error('Sync is busy. It will retry.')), 'Sync is busy. It will retry.');
});

test('apiJson preserves status and retryAfterSec, backoff gates auto sync, and playback saves respect PLAY_SAVE_MS', async () => {
	const { apiJson } = await import('../public/web/account.js');
	const realFetch = globalThis.fetch;
	try {
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ error: 'Sync is busy. It will retry.' }), {
				status: 429,
				headers: { 'content-type': 'application/json', 'retry-after': '120' },
			});
		await assert.rejects(
			() => apiJson('/api/vault', { token: 'tok' }),
			(err) => {
				assert.equal(err.message, 'Sync is busy. It will retry.');
				assert.equal(err.status, 429);
				assert.equal(err.retryAfterSec, 120);
				return true;
			},
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ error: 'Too many attempts. Try again later.' }), {
				status: 429,
				headers: { 'content-type': 'application/json' },
			});
		await assert.rejects(
			() => apiJson('/api/vault', { token: 'tok' }),
			(err) => {
				assert.equal(err.message, 'Too many attempts. Try again later.');
				assert.equal(err.status, 429);
				assert.equal(err.retryAfterSec, undefined);
				return true;
			},
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ error: 'Sync is busy. It will retry.' }), {
				status: 429,
				headers: { 'content-type': 'application/json', 'retry-after': 'not-a-number' },
			});
		await assert.rejects(
			() => apiJson('/api/vault', { token: 'tok' }),
			(err) => {
				assert.equal(err.status, 429);
				assert.equal(err.retryAfterSec, undefined);
				return true;
			},
		);
	} finally {
		globalThis.fetch = realFetch;
	}

	const app = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const ctrl = await readFile(new URL('../public/web/video-controller.js', import.meta.url), 'utf8');
	assert.match(app, /syncReadyAt\(now, syncHolds, syncBackoffUntil\)/);
	assert.match(app, /rateLimitBackoffUntil\(Date\.now\(\), err\)/);
	assert.match(app, /if \(next\.opts\?\.quiet && syncBackoffUntil > Date\.now\(\)\)/);
	const pullAccountBody = app.slice(app.indexOf('async function pullAccount('), app.indexOf('async function push('));
	const pushAccountBody = app.slice(app.indexOf('async function pushAccount('), app.indexOf('function pulledLabel('));
	assert.match(pullAccountBody, /clearSyncBackoff\(\)/);
	assert.match(pullAccountBody, /noteSyncBackoff\(err\)/);
	assert.match(pushAccountBody, /clearSyncBackoff\(\)/);
	assert.match(pushAccountBody, /noteSyncBackoff\(err\)/);

	// Playback checkpoints must not start a vault request faster than PLAY_SAVE_MS without a user edit.
	const podcastCheckpoint = app.slice(app.indexOf('function checkpoint('), app.indexOf('function loadVoice('));
	assert.match(podcastCheckpoint, /shouldSyncPlayback\(lastSavedAt, now, force \|\| ended\)/);
	const readCheckpointBody = app.slice(app.indexOf('function readCheckpoint('), app.indexOf('function paintReadPos('));
	assert.match(readCheckpointBody, /shouldSyncPlayback\(readSpeak\.savedAt, now, force\)/);
	assert.doesNotMatch(readCheckpointBody, /< 5000/);
	const videoCheckpoint = ctrl.slice(ctrl.indexOf('function checkpointVideo('), ctrl.indexOf('function setVideoSpeed('));
	assert.match(videoCheckpoint, /shouldSyncPlayback\(videoSpeak\.lastSyncedAt, now, force \|\| ended\)/);
});

test('a dead session reads as expired and the page drops it once', async () => {
	const { syncStatusFromError } = await import('../public/web/account.js');
	assert.equal(syncStatusFromError({ message: 'Not signed in' }), 'Session expired. Sign in again.');
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const refresh = js.slice(
		js.indexOf('async function refreshAccount'),
		js.indexOf('function loadIncludeAi'),
	);
	// Only the refresh endpoint's definitive 401 clears the stored tokens;
	// timeouts and rate limits keep the session.
	assert.match(refresh, /err\?\.message === 'Not signed in'/);
	assert.match(refresh, /accountRecord\(\{ email: state\.account\.email \}\)/);
	assert.doesNotMatch(refresh, /catch \(err\) \{\s*\n\s*return ''/);
});

test('the account sign-in form stays reachable while a session looks live', async () => {
	const settingsUi = await readFile(new URL('../public/web/settings-ui.js', import.meta.url), 'utf8');
	const form = settingsUi.slice(
		settingsUi.indexOf("form.id = 'builder-account-form'"),
		settingsUi.indexOf('export function buildAutoSyncCard'),
	);
	assert.doesNotMatch(form, /if \(!signedIn\)/);
	assert.match(form, /field\('Password', 'password'/);
	assert.match(form, /button\('sync now', \(\) => onPull\?\.\(\), 'primary'\)/);
	assert.match(form, /textContent = 'sign in';/);
});

test('mergeDocs keeps different tasks from both sides', async () => {
	const { mergeDocs } = await import('../public/web/merge.js');
	const merged = mergeDocs(
		{ exportedAt: 20, items: [{ id: 'phone', text: 'from phone', updatedAt: 20 }] },
		{ exportedAt: 10, items: [{ id: 'web', text: 'from web', updatedAt: 10 }] },
	);
	assert.equal(merged.items.length, 2);
	assert.equal(merged.items.find((i) => i.id === 'phone').text, 'from phone');
	assert.equal(merged.items.find((i) => i.id === 'web').text, 'from web');
	const clash = mergeDocs(
		{ exportedAt: 1, items: [{ id: 'same', text: 'older edit', updatedAt: 5 }] },
		{ exportedAt: 2, items: [{ id: 'same', text: 'newer edit', updatedAt: 9 }] },
	);
	assert.equal(clash.items.length, 1);
	assert.equal(clash.items[0].text, 'newer edit');
	const newerEmpty = mergeDocs(
		{
			exportedAt: 100,
			items: [{ id: 'server-task', text: 'keep me', updatedAt: 10 }],
			chats: [{ id: 'server-chat', updatedAt: 10 }],
			reads: { articles: [{ id: 'server-article', title: 'Solid', text: 'body', addedAt: 10 }], progress: [], deletedIds: [] },
			podcasts: { shows: [{ feedUrl: 'https://example.com/feed', title: 'Show' }], episodes: [], progress: [] },
			settings: { apiKey: 'stored-key', oauthRefresh: 'stored-refresh', provider: 'XAI' },
		},
		{ exportedAt: 200, items: [], chats: [], reads: { articles: [], deletedIds: [] }, podcasts: { shows: [], episodes: [], progress: [] }, settings: { provider: 'XAI' } },
	);
	assert.equal(newerEmpty.items.find((item) => item.id === 'server-task').text, 'keep me');
	assert.equal(newerEmpty.chats.length, 1);
	assert.equal(newerEmpty.reads.articles.length, 1);
	assert.equal(newerEmpty.podcasts.shows.length, 1);
	assert.equal(newerEmpty.settings.apiKey, 'stored-key');
	assert.equal(newerEmpty.settings.oauthRefresh, 'stored-refresh');
	assert.deepEqual(
		mergeDocs(
			{
				exportedAt: 20,
				items: [
					{ id: 'a', kind: 'todo', text: 'alpha', createdAt: 100, order: 599, orderedAt: 600 },
					{ id: 'b', kind: 'todo', text: 'beta', createdAt: 200, order: 598, orderedAt: 600 },
				],
			},
			{
				exportedAt: 10,
				items: [
					{ id: 'a', kind: 'todo', text: 'alpha edited', createdAt: 100, updatedAt: 700 },
					{ id: 'b', kind: 'todo', text: 'beta', createdAt: 200 },
					{ id: 'c', kind: 'todo', text: 'from web', createdAt: 400 },
				],
			},
		).items.map((item) => item.text),
		['from web', 'alpha edited', 'beta'],
	);
});

test('open todos sort newest first unless manually moved lower', () => {
	const appended = [
		{ id: 'old', kind: 'todo', text: 'older', createdAt: 10 },
		{ id: 'new', kind: 'todo', text: 'newer', createdAt: 40 },
	];
	assert.deepEqual(openTodos(appended).map((item) => item.text), ['newer', 'older']);
	const moved = moveOpenItems(
		[
			{ id: 'top', kind: 'todo', text: 'top', createdAt: 30 },
			{ id: 'mid', kind: 'todo', text: 'mid', createdAt: 20 },
			{ id: 'low', kind: 'todo', text: 'low', createdAt: 10 },
		],
		0,
		2,
		100,
	);
	assert.deepEqual(openTodos(moved).map((item) => item.text), ['mid', 'low', 'top']);
	assert.ok(moved.filter((item) => !item.completedAt).every((item) => item.orderedAt === 100 && item.order < 100));
	const added = [...moved, { id: 'fresh', kind: 'todo', text: 'fresh', createdAt: 100 }];
	assert.deepEqual(openTodos(added).map((item) => item.text), ['fresh', 'mid', 'low', 'top']);
	assert.equal(taskRank({ createdAt: 5, order: 9 }), 9);
	assert.deepEqual(
		alignOpenOrder(
			[
				{ id: 'a', kind: 'todo', createdAt: 10, order: 50, orderedAt: 60 },
				{ id: 'b', kind: 'todo', createdAt: 5, order: 49, orderedAt: 60 },
			],
			[
				{ id: 'a', kind: 'todo', createdAt: 10 },
				{ id: 'web', kind: 'todo', text: 'web', createdAt: 20 },
			],
			[
				{ id: 'a', kind: 'todo', createdAt: 10, order: 50, orderedAt: 60 },
				{ id: 'b', kind: 'todo', createdAt: 5, order: 49, orderedAt: 60 },
				{ id: 'web', kind: 'todo', text: 'web', createdAt: 20 },
			],
		).map((item) => item.id),
		['web', 'a', 'b'],
	);
});

test('reopening a task stamps updatedAt so sync keeps it open', async () => {
	const { toggledTodo } = await import('../public/web/items.js');
	const { mergeDocs } = await import('../public/web/merge.js');
	const completed = { id: 't1', kind: 'todo', text: 'buy screws', createdAt: 1000, updatedAt: 1000, completedAt: 5000 };
	const reopened = toggledTodo(completed, 9000);
	assert.equal(reopened.completedAt, null);
	assert.equal(reopened.updatedAt, 9000);
	for (const merged of [
		mergeDocs({ exportedAt: 5000, items: [completed] }, { exportedAt: 9000, items: [reopened] }),
		mergeDocs({ exportedAt: 9000, items: [reopened] }, { exportedAt: 5000, items: [completed] }),
	]) {
		const item = merged.items.find((row) => row.id === 't1');
		assert.equal(item.completedAt, null);
		assert.equal(item.updatedAt, 9000);
	}
	const marked = toggledTodo({ ...completed, completedAt: null }, 5000);
	assert.equal(marked.completedAt, 5000);
	assert.equal(marked.updatedAt, 5000);
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(js, /toggledTodo\(entry, now\)/);
});

test('episode player uses a scrollable speed list and Android play/pause marks', async () => {
	const js = [
		await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/dom-ui.js', import.meta.url), 'utf8'),
	].join('\n');
	const weather = await readFile(new URL('../public/web/weather.js', import.meta.url), 'utf8');
	assert.match(js, /function mountSpeedMenu\(/);
	assert.match(js, /function placeSpeedMenu\(/);
	assert.match(js, /role', 'listbox'/);
	assert.match(js, /aria-label', `playback speed/);
	assert.match(js, /playPauseButton\(audio \? audio\.paused : true/);
	assert.doesNotMatch(js, /button\(audio\.paused \? 'play' : 'pause'/);
	assert.match(weather, /export function playPauseSvg\(/);
	assert.match(weather, /M4\.32 4\.32L19\.68 12 4\.32 19\.68Z/);
	assert.match(weather, /x="4\.8" y="3\.84" width="5\.28" height="16\.32"/);
	assert.match(weather, /mark === 'PLAY'\) return playPauseSvg\(false\)/);
	assert.match(weather, /mark === 'PAUSE'\) return playPauseSvg\(true\)/);
});

test('a saved article restores the reading place and uploads it like a podcast', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(js, /function saveReadingPlace\(force\)/);
	assert.match(js, /function restoreReadingPlace\(\)/);
	assert.match(js, /if \(state\.tab === 'article' && tab !== 'article'\) saveReadingPlace\(true\)/);
	assert.match(js, /visibilitychange/);
	assert.match(js, /pagehide/);
	assert.match(js, /dataset\.start/);
	const service = await readFile(new URL('../../app/src/main/java/xyz/cdr/builderlauncher/read/ArticlePlaybackService.kt', import.meta.url), 'utf8');
	const mediaSession = await readFile(new URL('../../app/src/main/java/xyz/cdr/builderlauncher/media/BuilderMediaSessionService.kt', import.meta.url), 'utf8');
	assert.match(service, /BuilderMediaSessionService/);
	assert.match(`${service}\n${mediaSession}`, /AccountSync\.pulse\(\)/);
	assert.match(`${service}\n${mediaSession}`, /shouldUploadPlayback/);
});

test('service worker caches every imported web module and handles offline navigation', async () => {
	const webDir = new URL('../public/web/', import.meta.url);
	const files = (await readdir(webDir)).filter((name) => name.endsWith('.js'));
	const imported = new Set();
	for (const name of files) {
		const src = await readFile(new URL(name, webDir), 'utf8');
		for (const match of src.matchAll(/(?:import|export)[\s\S]*?from\s*['"](\.\/[^'"]+\.js)['"]/g)) {
			imported.add(match[1]);
		}
		for (const match of src.matchAll(/import\s*['"](\.\/[^'"]+\.js)['"]/g)) {
			imported.add(match[1]);
		}
	}
	assert.ok(imported.has('./sync-quiet.js'));
	const sw = await readFile(new URL('sw.js', webDir), 'utf8');
	const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
	assert.ok(shellMatch, 'SHELL array exists in sw.js');
	const shellEntries = new Set([...shellMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]));
	for (const mod of imported) {
		assert.ok(shellEntries.has(mod), `sw.js SHELL is missing imported module ${mod}`);
	}
	assert.match(sw, /req\.mode === 'navigate'/);
	assert.match(sw, /ignoreSearch:\s*true/);
	assert.match(sw, /caches\.match\('\.\/index\.html'\)/);
});

test('newId appends random base36 chars so same-ms creations do not collide', () => {
	const now = 1_700_000_000_000;
	const prefix = now.toString(36);
	const seen = new Set();
	for (let i = 0; i < 64; i += 1) {
		const id = newId(now);
		assert.ok(id.startsWith(prefix), id);
		assert.equal(id.length, prefix.length + 4);
		assert.match(id.slice(prefix.length), /^[0-9a-z]{4}$/);
		seen.add(id);
	}
	assert.equal(seen.size, 64);
});

test('pullAccount propagates nested push failures and S3 push slims payloads', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const pullBody = js.slice(js.indexOf('async function pullAccount('), js.indexOf('async function push('));
	const pushBody = js.slice(js.indexOf('async function push('), js.indexOf('async function pushAccount('));
	const pushAccountBody = js.slice(js.indexOf('async function pushAccount('), js.indexOf('function pulledLabel('));
	assert.match(pullBody, /nested:\s*true/);
	assert.match(pullBody, /rethrow:\s*true/);
	assert.match(pushAccountBody, /if \(!nested\) \{\s*state\.busy = true;/);
	assert.match(pushAccountBody, /if \(opts\.rethrow\) throw err;/);
	assert.match(pushAccountBody, /return true;/);
	assert.match(pushAccountBody, /return false;/);
	assert.match(pushAccountBody, /if \(!nested\) \{\s*state\.busy = false;/);
	assert.match(pushBody, /JSON\.stringify\(outgoingDoc\(next\)\)/);
	assert.doesNotMatch(pushBody, /JSON\.stringify\(next, null, 2\)/);
});

test('auth session, owner isolation, AI credential stripping, and audio bearer retry', async () => {
	const { apiFetch, setAccountRefresher, shouldWipeLocalSnapshot } = await import('../public/web/account.js');
	const { stripAiCredentials } = await import('../public/web/merge.js');

	// User Decision A3: merge anonymous or same-account; wipe on different account
	assert.equal(shouldWipeLocalSnapshot('', 'alice@example.com'), false);
	assert.equal(shouldWipeLocalSnapshot('alice@example.com', 'ALICE@example.com '), false);
	assert.equal(shouldWipeLocalSnapshot('alice@example.com', 'bob@example.com'), true);

	// stripAiCredentials removes apiKey and oauth* without mutating original doc
	const original = {
		exportedAt: 10,
		settings: {
			provider: 'XAI',
			weatherPlace: 'Kitchener',
			apiKey: 'sk-secret',
			oauthAccess: 'acc',
			oauthRefresh: 'ref',
			oauthAccount: 'acct',
			oauthExpiresAtEpochMs: 999,
		},
	};
	const stripped = stripAiCredentials(original);
	assert.equal(stripped.settings.provider, 'XAI');
	assert.equal(stripped.settings.weatherPlace, 'Kitchener');
	assert.equal(stripped.settings.apiKey, undefined);
	assert.equal(stripped.settings.oauthAccess, undefined);
	assert.equal(stripped.settings.oauthRefresh, undefined);
	assert.equal(stripped.settings.oauthAccount, undefined);
	assert.equal(stripped.settings.oauthExpiresAtEpochMs, undefined);
	assert.equal(original.settings.apiKey, 'sk-secret');

	// apiFetch sends Authorization Bearer and retries once on 401 via accountRefresher
	const realFetch = globalThis.fetch;
	const seenAuth = [];
	let refreshCalls = 0;
	try {
		globalThis.fetch = async (url, init) => {
			seenAuth.push(init?.headers?.authorization || '');
			if (seenAuth.length === 1) return new Response('unauthorized', { status: 401 });
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};
		setAccountRefresher(async () => {
			refreshCalls += 1;
			return 'fresh-token';
		});
		const res = await apiFetch('/api/articles/audio?id=r1', { token: 'stale-token' });
		assert.equal(res.status, 200);
		assert.equal(refreshCalls, 1);
		assert.deepEqual(seenAuth, ['Bearer stale-token', 'Bearer fresh-token']);
	} finally {
		setAccountRefresher(null);
		globalThis.fetch = realFetch;
	}

	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(js, /function signedIn\(\) \{\s*return Boolean\(state\.account\?\.token \|\| state\.account\?\.refreshToken \|\| state\.cookieAuthed\);/);
	assert.match(js, /apiJson\('\/api\/auth\/me', \{ token: state\.account\?\.token \}\)/);
	assert.match(js, /let refreshPromise = null;/);
	assert.match(js, /if \(refreshPromise\) return refreshPromise;/);
	assert.match(js, /LOCAL_OWNER_KEY/);
	assert.match(js, /function clearLocalSnapshot\(\)/);
	assert.match(js, /if \(shouldWipeLocalSnapshot\(prevOwner, res\.email\)\) clearLocalSnapshot\(\);/);
	const signOutBody = js.slice(js.indexOf('async function signOut('), js.indexOf('function showRow('));
	assert.match(signOutBody, /clearLocalSnapshot\(\)/);
	assert.match(signOutBody, /state\.cookieAuthed = false/);
	assert.doesNotMatch(js, /fetch\(`\/api\/articles\/audio/);
	assert.doesNotMatch(js, /fetch\('\/api\/articles\/audio'/);
	assert.match(js, /apiFetch\(`\/api\/articles\/audio/);
	assert.match(js, /apiFetch\('\/api\/articles\/audio'/);
	assert.match(js, /state\.includeAi \? slim : stripAiCredentials\(slim\)/);
	const includeAiBody = js.slice(js.indexOf('function includeAiCard('), js.indexOf('function aiView('));
	assert.match(includeAiBody, /localStorage\.getItem\(LOCAL_AI_KEY\)/);
	assert.match(includeAiBody, /apiKey:\s*local/);
	const aiAccessBody = js.slice(js.indexOf('function aiAccessCard('), js.indexOf('function openChat('));
	assert.match(aiAccessBody, /apiKey:\s*''/);
});

test('podcast parseDuration, skip clamp, case-insensitive feeds, entity decode, and Safari resume', async () => {
	// parseDuration always multiplies plain seconds by 1000 (even > 1000s)
	assert.equal(parseDuration('600'), 600_000);
	assert.equal(parseDuration('1000'), 1_000_000);
	assert.equal(parseDuration('1001'), 1_001_000);
	assert.equal(parseDuration('3600'), 3_600_000);
	assert.equal(parseDuration('1:02:03'), 3_723_000);
	assert.equal(parseDuration('12:34'), 754_000);

	// skipBy clamp handles NaN duration safely without going negative
	assert.equal(clampSkipSeconds(5, -15_000, Number.NaN), 0);
	assert.equal(clampSkipSeconds(5, 15_000, Number.NaN), 20);
	assert.equal(clampSkipSeconds(55, 15_000, 60), 60);
	assert.equal(clampSkipSeconds(10, -5_000, 60), 5);

	// Case-insensitive feedUrl/showId normalization across media.js
	assert.equal(feedKey(' HTTPS://Example.COM/Feed.XML '), 'https://example.com/feed.xml');
	const shows = [{ feedUrl: 'https://Example.COM/rss', title: 'Mixed Case Show' }];
	const episodes = [{ id: 'ep1', showId: 'https://example.com/rss', title: 'Ep 1', pubDate: 100 }];
	const progress = [{ episodeId: 'ep1', positionMs: 5000, durationMs: 600_000, lastPlayedAt: 50 }];
	const rows = homeRows(shows, episodes, progress);
	assert.equal(rows.some((r) => r.kind === 'continue' && r.show.title === 'Mixed Case Show'), true);
	const merged = mergeFeed(shows, episodes, {
		show: { feedUrl: 'https://example.com/rss', title: 'Updated' },
		episodes: [{ id: 'ep2', showId: 'https://example.com/rss', title: 'Ep 2', pubDate: 200 }],
	});
	assert.equal(merged.shows.length, 1);
	assert.deepEqual(merged.episodes.map((e) => e.id), ['ep2']);
	const afterUnsub = unsubscribe(shows, episodes, progress, 'HTTPS://EXAMPLE.COM/RSS');
	assert.equal(afterUnsub.shows.length, 0);
	assert.equal(afterUnsub.episodes.length, 0);
	assert.equal(afterUnsub.progress.length, 0);

	// Upgraded decode() covers named and numeric entities
	assert.equal(
		decode('A&nbsp;B &apos;C&apos; &mdash; &ndash; &lsquo;x&rsquo; &ldquo;y&rdquo;&hellip; &#39; &#8217; &#x2014;'),
		"A B 'C' — – ‘x’ “y”… ' ’ —",
	);
	const rss = parseRss(
		`<rss><channel><title>Show &mdash; Live</title>
			<item><title>Ep &#8217;1&#x2026;</title><guid>g1</guid><enclosure url="https://cdn/a.mp3"/><itunes:duration>3600</itunes:duration>
			<description><![CDATA[<p>Hello&nbsp;world &mdash; it&rsquo;s great&hellip;</p>]]></description></item>
		</channel></rss>`,
		'https://x/rss',
	);
	assert.equal(rss.show.title, 'Show — Live');
	assert.equal(rss.episodes[0].title, 'Ep ’1…');
	assert.equal(rss.episodes[0].durationMs, 3_600_000);
	assert.equal(rss.episodes[0].description, 'Hello world — it’s great…');
	const compact = compactEpisode({ id: 'e1', showId: 'https://x/rss', description: '<p>Hi&nbsp;&mdash;&nbsp;&#x2019;</p>' });
	assert.equal(compact.description, 'Hi — ’');

	// app.js Safari/iOS resume, playbackRate, savedAt preservation, and show-notes decode
	const js = [
		await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8'),
	].join('\n');
	assert.match(js, /sameMediaSrc\(audio, episode\.enclosureUrl\)/);
	assert.match(js, /if \(el\.readyState >= 1\)/);
	assert.match(js, /addEventListener\('loadedmetadata', apply, \{ once: true/);
	assert.match(js, /audio\.addEventListener\('loadedmetadata', \(\) => \{\s*audio\.playbackRate = state\.speed;/);
	assert.match(js, /savedAt:\s*prev\?\.savedAt \|\| 0/);
	assert.match(js, /clampSkipSeconds\(audio\.currentTime, deltaMs, audio\.duration\)/);
	assert.match(js, /decodeHtml\(episode\.description\.replace\(\/<\[\^>\]\+>\/g, ''\)\)/);
});

test('clock module parses alarms, timers, and world zones accurately (#276)', async () => {
	const {
		parseAlarmInput,
		formatAlarmTime,
		formatAlarmDays,
		parseTimerInput,
		formatTimer,
		remainingTimerMs,
		startTimerState,
		pauseTimerState,
		resetTimerState,
		resolveZoneInput,
		formatZoneTime,
		sortAlarms,
	} = await import('../public/web/clock.js');

	// Alarm parsing & formatting
	assert.deepEqual(parseAlarmInput('7:30 weekdays gym'), { hour: 7, minute: 30, days: [1, 2, 3, 4, 5], label: 'gym' });
	assert.deepEqual(parseAlarmInput('10:15pm daily stretch'), { hour: 22, minute: 15, days: [1, 2, 3, 4, 5, 6, 7], label: 'stretch' });
	assert.deepEqual(parseAlarmInput('6:05am mon wed fri run'), { hour: 6, minute: 5, days: [1, 3, 5], label: 'run' });
	assert.equal(parseAlarmInput('not an alarm'), null);
	assert.equal(formatAlarmTime(7, 5), '07:05');
	assert.equal(formatAlarmDays([]), 'once');
	assert.equal(formatAlarmDays([1, 2, 3, 4, 5]), 'weekdays');
	assert.equal(formatAlarmDays([6, 7]), 'weekends');
	assert.equal(formatAlarmDays([1, 2, 3, 4, 5, 6, 7]), 'daily');
	assert.equal(formatAlarmDays([1, 3, 5]), 'Mon, Wed, Fri');
	assert.deepEqual(
		sortAlarms([{ id: 'b', hour: 9, minute: 0 }, { id: 'a', hour: 7, minute: 30 }]).map((a) => a.id),
		['a', 'b'],
	);

	// Timer parsing & state transitions
	assert.deepEqual(parseTimerInput('5m tea'), { durationMs: 300_000, label: 'tea' });
	assert.deepEqual(parseTimerInput('1h 30m bake'), { durationMs: 5_400_000, label: 'bake' });
	assert.deepEqual(parseTimerInput('90s'), { durationMs: 90_000, label: '' });
	assert.deepEqual(parseTimerInput('2:30 pasta'), { durationMs: 150_000, label: 'pasta' });
	assert.equal(formatTimer(65_000), '1:05');
	assert.equal(formatTimer(3_661_000), '1:01:01');
	const t0 = startTimerState({ id: 't1', durationMs: 60_000, remainingMs: 60_000, running: false, endsAt: null }, 1000);
	assert.equal(t0.running, true);
	assert.equal(t0.endsAt, 61_000);
	assert.equal(remainingTimerMs(t0, 21_000), 40_000);
	const t1 = pauseTimerState(t0, 21_000);
	assert.equal(t1.running, false);
	assert.equal(t1.remainingMs, 40_000);
	const t2 = resetTimerState(t1);
	assert.equal(t2.remainingMs, 60_000);

	// World clock zones
	assert.deepEqual(resolveZoneInput('Tokyo'), { label: 'Tokyo', zoneId: 'Asia/Tokyo' });
	assert.deepEqual(resolveZoneInput('America/New_York'), { label: 'New York', zoneId: 'America/New_York' });
	assert.equal(resolveZoneInput('Mars/Olympus'), null);
	assert.match(formatZoneTime('UTC', Date.UTC(2026, 0, 1, 14, 35)), /^14:35$/);

	// App wiring for /clock, alarms, timers, zones, and tombstones
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(js, /else if \(state\.tab === 'clock'\) el\.append\(clockScreen\(\)\)/);
	assert.match(js, /if \(key === 'clock'\) \{\s*go\('clock'\);/);
	assert.match(js, /deletedAlarmIds:\s*\[\.\.\.new Set/);
	assert.match(js, /deletedZoneIds:\s*\[\.\.\.new Set/);
});

test('AI settings support provider/model/base URL, /ai command, chat provider nav, and new chat (#276)', async () => {
	const { WEB_PROVIDERS, effectiveProvider, defaultModelOf, providerNeedsBaseUrl, chatPlan, isAuthFailureText } = await import('../public/web/ai.js');
	assert.deepEqual(WEB_PROVIDERS, ['XAI', 'OPENAI', 'ANTHROPIC', 'GEMINI', 'NOUS', 'GROQ', 'OPENROUTER', 'DEEPSEEK', 'MISTRAL', 'HERMES', 'GENERIC']);
	assert.equal(defaultModelOf('NOUS'), 'Hermes-4-70B');
	assert.equal(providerNeedsBaseUrl('NOUS'), false);
	const nousPlan = chatPlan({ provider: 'NOUS', apiKey: 'sk-nous' }, [{ role: 'user', content: 'hi' }], 1000);
	assert.equal(nousPlan.base, 'https://inference-api.nousresearch.com/v1');
	assert.equal(nousPlan.model, 'Hermes-4-70B');
	assert.equal(isAuthFailureText('LLM error 400: Incorrect API key provided: [redacted]'), true);
	assert.equal(isAuthFailureText('LLM error 400: Model not found'), false);
	// New web-only user with an API key should not break on default HERMES
	assert.equal(effectiveProvider({ apiKey: 'sk-123' }), 'XAI');
	assert.equal(effectiveProvider({ provider: 'OPENAI', apiKey: 'sk-123' }), 'OPENAI');
	assert.equal(effectiveProvider({ hermesWebUrl: 'https://hermes.example.com' }), 'HERMES');
	assert.equal(defaultModelOf('OPENAI'), 'gpt-4o');
	assert.equal(providerNeedsBaseUrl('HERMES'), true);
	assert.equal(providerNeedsBaseUrl('GENERIC'), true);
	assert.equal(providerNeedsBaseUrl('XAI'), false);
	const plan = chatPlan({ provider: 'GENERIC', hermesBaseUrl: 'https://api.example.com', model: 'my-model', apiKey: 'sk-1' }, [{ role: 'user', content: 'hi' }], 1000);
	assert.equal(plan.provider, 'GENERIC');
	assert.equal(plan.model, 'my-model');
	assert.equal(plan.base, 'https://api.example.com');

	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const homeUi = await readFile(new URL('../public/web/home-ui.js', import.meta.url), 'utf8');
	const settingsUi = await readFile(new URL('../public/web/settings-ui.js', import.meta.url), 'utf8');
	assert.match(homeUi, /const provider = button\(providerLabel\(effectiveProvider\(aiSettings\)\), \(\) => onGo\?\.\('settings'\), 'ghost'\)/);
	assert.match(homeUi, /button\('new', \(\) => onStartNewChat\?\.\(\), 'ghost'\)/);
	assert.match(js, /if \(key === 'ai'\) \{\s*go\('chat', '\?'\);/);
	const aiCard = settingsUi.slice(settingsUi.indexOf('export function buildAiAccessCard('), settingsUi.indexOf('export function buildWeatherCard('));
	assert.match(aiCard, /for \(const id of WEB_PROVIDERS\)/);
	assert.match(aiCard, /field\('Model', 'model'/);
	assert.match(aiCard, /field\(\s*'Base URL/);
	assert.match(aiCard, /field\(\s*'Hermes Web UI URL',\s*'hermesWebUrl'/);
	assert.match(aiCard, /field\(\s*'Hermes API Base URL',\s*'hermesBaseUrl'/);
	assert.match(aiCard, /Test Hermes access/);
	assert.match(aiCard, /hermesWebUrl/);
	assert.match(aiCard, /hermesBaseUrl/);
});

test('theme, light tone, accent hex, clock face, and homeTodoCount settings work (#276)', async () => {
	const {
		resolveThemeSettings,
		normalizeUiTheme,
		defaultToneForTheme,
		defaultAccentForTheme,
		dayActivityDots,
		themeMetaColor,
		normalizeAccentHex,
		clampHomeTodoCount,
	} = await import('../public/web/theme.js');
	assert.deepEqual(resolveThemeSettings({}), {
		theme: 'CYBERPUNK',
		tone: 'DARK',
		accentHex: '',
		clockFace: 'ANALOG',
		homeTodoCount: 3,
	});
	assert.deepEqual(
		resolveThemeSettings({ uiTheme: 'ios', uiTone: 'light', accentHex: '007aff', clockFace: 'digital', homeTodoCount: 5 }),
		{ theme: 'IOS', tone: 'LIGHT', accentHex: '#007AFF', clockFace: 'DIGITAL', homeTodoCount: 5 },
	);
	assert.equal(normalizeUiTheme('minimal'), 'PLAIN');
	assert.equal(normalizeUiTheme('minimal_os'), 'PLAIN');
	assert.equal(defaultToneForTheme('MATERIAL'), 'LIGHT');
	assert.equal(defaultToneForTheme('IOS'), 'LIGHT');
	assert.equal(defaultToneForTheme('PLAIN'), 'DARK');
	assert.equal(defaultAccentForTheme('PLAIN', 'DARK'), '#F05232');
	assert.equal(defaultAccentForTheme('PLAIN', 'LIGHT'), '#E04828');
	const dots = dayActivityDots(15);
	assert.equal(dots.length, 24);
	assert.equal(dots[14], 'done');
	assert.equal(dots[15], 'accent');
	assert.equal(dots[16], 'idle');
	assert.equal(defaultAccentForTheme('MATERIAL', 'LIGHT'), '#6750A4');
	assert.equal(defaultAccentForTheme('IOS', 'LIGHT'), '#007AFF');
	assert.equal(themeMetaColor('MATERIAL', 'LIGHT'), '#fef7ff');
	assert.equal(themeMetaColor('IOS', 'LIGHT'), '#f2f2f7');
	assert.equal(themeMetaColor('PLAIN', 'DARK'), '#000000');
	assert.equal(normalizeAccentHex('not-a-color'), '');
	assert.equal(clampHomeTodoCount(0), 0);
	assert.equal(clampHomeTodoCount(99), 5);
	assert.equal(clampHomeTodoCount(-3), 0);

	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	const js = [
		await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8'),
		await readFile(new URL('../public/web/home-ui.js', import.meta.url), 'utf8'),
	].join('\n');
	assert.match(css, /:root\[data-tone='light'\]/);
	assert.match(css, /:root\[data-theme='plain'\]/);
	assert.match(css, /:root\[data-theme='material'\]/);
	assert.match(css, /:root\[data-theme='ios'\]/);
	assert.match(css, /color-scheme:\s*light/);
	assert.match(js, /function applyTheme\(\)/);
	assert.match(js, /root\.dataset\.tone = resolved\.tone\.toLowerCase\(\)/);
	assert.match(js, /root\.style\.setProperty\('--accent', resolved\.accentHex\)/);
	assert.match(js, /theme\.clockFace !== 'DIGITAL'/);
	assert.match(js, /const limit = theme\.homeTodoCount/);
});

test('notes, stocks, podcasts explicit delete/reorder, settings drawers, and JSON backup export (#276)', async () => {
	const { moveNotes } = await import('../public/web/items.js');
	const { moveTicker, watchlistToCsv, parseWatchlistCsv } = await import('../public/web/media.js');

	// Note reorder preserves orderedAt/order ranks
	const notes = [
		{ id: 'n1', kind: 'note', text: '# First', createdAt: 30, updatedAt: 30 },
		{ id: 'n2', kind: 'note', text: '# Second', createdAt: 20, updatedAt: 20 },
		{ id: 't1', kind: 'todo', text: 'keep todo', createdAt: 10 },
	];
	const movedNotes = moveNotes(notes, 0, 1, 100);
	assert.deepEqual(notesByEdited(movedNotes).map((n) => n.id), ['n2', 'n1']);
	assert.equal(movedNotes.find((n) => n.id === 'n1').orderedAt, 100);
	assert.equal(movedNotes.find((n) => n.id === 't1').text, 'keep todo');

	// Stock insert TOP vs BOTTOM, reorder, and CSV helpers
	const topList = addTicker([{ symbol: 'AAPL', addedAt: 1 }], { symbol: 'MSFT', addedAt: 2 }, 'TOP');
	assert.deepEqual(topList.map((s) => s.symbol), ['MSFT', 'AAPL']);
	const botList = addTicker([{ symbol: 'AAPL', addedAt: 1 }], { symbol: 'MSFT', addedAt: 2 }, 'BOTTOM');
	assert.deepEqual(botList.map((s) => s.symbol), ['AAPL', 'MSFT']);
	assert.deepEqual(moveTicker(botList, 1, 0).map((s) => s.symbol), ['MSFT', 'AAPL']);
	assert.equal(watchlistToCsv(botList), 'AAPL, MSFT');
	assert.deepEqual(parseWatchlistCsv('aapl, msft\nnvda; invalid symbol!').map((s) => s.symbol), ['AAPL', 'MSFT', 'NVDA']);

	const js = (await Promise.all([
		'app.js',
		'notes-ui.js',
		'stocks-weather-ui.js',
		'podcasts-ui.js',
	].map((f) => readFile(new URL(`../public/web/${f}`, import.meta.url), 'utf8')))).join('\n');
	// Notes explicit delete + reorder
	assert.match(js, /function confirmDeleteNote\(/);
	assert.match(js, /iconButton\('delete note'/);
	assert.match(js, /function attachNoteDrag\(/);
	assert.match(js, /buildNoteMoveButtons\(/);
	// Stocks explicit delete + settings drawer
	assert.match(js, /iconButton\('remove ticker'/);
	assert.match(js, /function buildStockSettingsDrawer\(/);
	assert.match(js, /stockInsert:\s*opt/);
	// Podcasts explicit unsubscribe + episodeOrder toggle
	assert.match(js, /iconButton\('unsubscribe show'/);
	assert.match(js, /function setShowEpisodeOrder\(/);
	assert.match(js, /button\('unsubscribe', \(\) => onUnsubscribe\?\.\(show\)/);
	// JSON backup export
	assert.match(js, /function exportBackupJson\(\)/);
	assert.match(js, /builder-launcher-backup\.json/);
});

test('stock chart race guard, SVG scrub crosshair, pointercancel, and chunked quote batching (#277)', async () => {
	const { chunkList } = await import('../public/web/media.js');
	const items100 = Array.from({ length: 100 }, (_, i) => i);
	const chunks = chunkList(items100, 40);
	assert.deepEqual(chunks.map((c) => c.length), [40, 40, 20]);

	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const swUi = await readFile(new URL('../public/web/stocks-weather-ui.js', import.meta.url), 'utf8');
	assert.match(js, /if \(state\.stockSymbol !== symbol \|\| state\.stockRange !== range\.label\) return;/);
	assert.match(swUi, /hairline\.id = 'stock-scrub-line'/);
	assert.match(swUi, /dot\.id = 'stock-scrub-dot'/);
	const paintBody = swUi.slice(swUi.indexOf('export function paintStockScrub('), swUi.indexOf('export function buildStockChartEl('));
	assert.match(paintBody, /stock-scrub-line/);
	assert.match(paintBody, /stock-scrub-dot/);
	assert.match(paintBody, /hairline\.setAttribute\('x1'/);
	assert.match(paintBody, /dot\.setAttribute\('cx'/);
	assert.match(swUi, /box\.addEventListener\('pointercancel', endScrub\)/);
	const refreshBody = js.slice(js.indexOf('async function refreshQuotes('), js.indexOf('async function searchOrSubscribe('));
	assert.match(refreshBody, /chunkList\(list, 40\)/);
	assert.doesNotMatch(refreshBody, /list\.slice\(0, 40\)/);
});

test('render drafts/caret, edit UX, observer cleanup, drag capture, CSS.escape, weather debounce, history, shortcuts, accessibility (#277)', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const homeUi = await readFile(new URL('../public/web/home-ui.js', import.meta.url), 'utf8');
	const podsUi = await readFile(new URL('../public/web/podcasts-ui.js', import.meta.url), 'utf8');
	const tasksUi = await readFile(new URL('../public/web/tasks-ui.js', import.meta.url), 'utf8');
	const swUi = await readFile(new URL('../public/web/stocks-weather-ui.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	const html = await readFile(new URL('../public/web/index.html', import.meta.url), 'utf8');
	const manifest = JSON.parse(await readFile(new URL('../public/web/manifest.webmanifest', import.meta.url), 'utf8'));

	// Settings form draft preservation & command-input caret preservation
	assert.match(js, /function captureFormDrafts\(/);
	assert.match(js, /function restoreFormDrafts\(/);
	assert.match(js, /input\.setSelectionRange\(Math\.min\(cmdCaret\.start, len\), Math\.min\(cmdCaret\.end, len\)\)/);

	// Todo/Habit edit visual indicator, Escape cancel, clear on empty
	assert.match(homeUi, /className = 'edit-banner'/);
	assert.match(js, /function cancelEdit\(\)/);
	assert.match(js, /if \(!state\.draft\.trim\(\) && \(state\.editTodoId \|\| state\.editHabitId\)\)/);
	assert.match(css, /\.row\.editing \{/);

	// IntersectionObserver root: null + cleanup on render()
	assert.match(js, /function disconnectObservers\(\)/);
	const appendWinBody = podsUi.slice(podsUi.indexOf('export function appendWindow('), podsUi.indexOf('export function buildEpisodeActions('));
	assert.match(appendWinBody, /root:\s*null/);
	assert.match(appendWinBody, /activeObservers\.push\(io\)/);

	// setPointerCapture wrapped in try/catch + cleanup
	const dragBody = tasksUi.slice(tasksUi.indexOf('export function attachTaskDrag('), tasksUi.indexOf('export function buildTodoRow('));
	assert.match(dragBody, /try \{\s*row\.setPointerCapture\(pointerId\);\s*\} catch/);
	assert.match(dragBody, /lostpointercapture/);

	// CSS.escape in beginCompleteAnim
	assert.match(js, /\[data-todo-id="\$\{CSS\.escape\(String\(id\)\)\}"\]/);

	// Weather search debounce 300ms + min length 2
	const weatherCardBody = js.slice(js.indexOf('function weatherCard('), js.indexOf('function weatherScreen('));
	assert.match(weatherCardBody, /q\.length < 2/);
	assert.match(weatherCardBody, /setTimeout\(\(\) => searchWeatherPlaces\(q\), 300\)/);

	// Browser history & global keyboard shortcuts
	assert.match(js, /history\.pushState\(/);
	assert.match(js, /window\.addEventListener\('popstate'/);
	assert.match(js, /function onGlobalKeydown\(/);
	assert.match(js, /event\.key === 'ArrowLeft' \|\| event\.key === 'ArrowRight'/);

	// Home swipe vertical scroll guard + desktop clickable toggle
	assert.match(homeUi, /Math\.abs\(dx\) <= Math\.abs\(dy\) \* 1\.2/);
	assert.match(homeUi, /className = 'home-pane-toggle'/);

	// Viewport meta allows pinch-to-zoom
	assert.doesNotMatch(html, /maximum-scale=1/);
	assert.doesNotMatch(html, /user-scalable=no/);

	// statRow uses DOM nodes instead of innerHTML
	const statRowBody = swUi.slice(swUi.indexOf('export function buildStatRow('), swUi.indexOf('export function stockChartCoords('));
	assert.doesNotMatch(statRowBody, /innerHTML/);
	assert.match(statRowBody, /textContent/);

	// fileInput confirms overwrite and hydrates media
	const fileInputBody = js.slice(js.indexOf('function fileInput('), js.indexOf('const readSpeak ='));
	assert.match(fileInputBody, /confirmOverwriteLocal\(\)/);
	assert.match(fileInputBody, /hydrateMedia\(\)/);

	// Stale copy updated
	assert.doesNotMatch(js, /Pull from S3 or type/);
	assert.match(manifest.description, /habits/i);
	assert.match(manifest.description, /clock/i);

	// sw.js SHELL lists EVERY .js file in website/public/web except sw.js
	const webDir = new URL('../public/web/', import.meta.url);
	const allJs = (await readdir(webDir)).filter((name) => name.endsWith('.js') && name !== 'sw.js');
	const sw = await readFile(new URL('sw.js', webDir), 'utf8');
	const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
	const shellEntries = new Set([...shellMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]));
	for (const name of allJs) {
		assert.ok(shellEntries.has(`./${name}`), `sw.js SHELL must include ./${name}`);
	}
});

test('offline-sync helpers, reconnect auto-flush, offline/error banner, and article audio retry & voice switch', async () => {
	const { bindOfflineListeners, offlineBannerState, shouldFlushOnReconnect } = await import('../public/web/offline-sync.js');
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');

	// Offline banner states
	assert.deepEqual(
		offlineBannerState({ online: false, dirty: false, busy: false, lastError: '', hasSync: true }),
		{ visible: true, kind: 'offline', text: 'Offline', canRetry: false },
	);
	assert.deepEqual(
		offlineBannerState({ online: false, dirty: true, busy: false, lastError: '', hasSync: true }),
		{ visible: true, kind: 'offline', text: 'Offline · changes queued locally', canRetry: false },
	);
	assert.deepEqual(
		offlineBannerState({ online: true, dirty: true, busy: false, lastError: 'Network error', hasSync: true }),
		{ visible: true, kind: 'error', text: 'Sync paused · Network error', canRetry: true },
	);
	assert.deepEqual(
		offlineBannerState({ online: true, dirty: true, busy: true, lastError: 'Network error', hasSync: true }),
		{ visible: true, kind: 'error', text: 'Sync paused · Network error', canRetry: false },
	);
	assert.deepEqual(
		offlineBannerState({ online: true, dirty: false, busy: false, lastError: 'Old error', hasSync: true }),
		{ visible: false, kind: 'none', text: '', canRetry: false },
	);
	assert.deepEqual(
		offlineBannerState({ online: true, dirty: true, busy: false, lastError: 'Err', hasSync: false }),
		{ visible: false, kind: 'none', text: '', canRetry: false },
	);

	// Reconnect auto-flush gating
	assert.equal(shouldFlushOnReconnect({ wasOnline: false, isOnline: true, dirty: true, busy: false, hasSync: true }), true);
	assert.equal(shouldFlushOnReconnect({ wasOnline: true, isOnline: true, dirty: true, busy: false, hasSync: true }), false);
	assert.equal(shouldFlushOnReconnect({ wasOnline: false, isOnline: true, dirty: false, busy: false, hasSync: true }), false);
	assert.equal(shouldFlushOnReconnect({ wasOnline: false, isOnline: true, dirty: true, busy: true, hasSync: true }), false);
	assert.equal(shouldFlushOnReconnect({ wasOnline: false, isOnline: true, dirty: true, busy: false, hasSync: false }), false);

	// bindOfflineListeners wires online/offline and cleans up
	const listeners = new Map();
	const fakeWin = {
		addEventListener(name, fn) { listeners.set(name, fn); },
		removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
	};
	const events = [];
	const unbind = bindOfflineListeners(fakeWin, { onChange: (online) => events.push(online) });
	listeners.get('offline')();
	listeners.get('online')();
	assert.deepEqual(events, [false, true]);
	unbind();
	assert.equal(listeners.size, 0);

	// App wiring for offline banner, reconnect push, and CSS
	assert.match(js, /online:\s*typeof navigator !== 'undefined' \? navigator\.onLine !== false : true/);
	assert.match(js, /bindOfflineListeners\(window/);
	assert.match(js, /shouldFlushOnReconnect\(/);
	assert.match(js, /function mountOfflineBanner\(/);
	assert.match(css, /\.offline-banner \{/);
	assert.match(css, /\.offline-banner\.sync-error \{/);

	// Article audio retry button + clean voice switch
	assert.match(js, /function retryArticleAudio\(/);
	const fillAudioBody = js.slice(js.indexOf('function fillAudioState('), js.indexOf('function paintAudio('));
	assert.match(fillAudioBody, /job\?\.status === 'failed'/);
	assert.match(fillAudioBody, /className = 'ghost audio-retry'/);
	assert.match(fillAudioBody, /retryArticleAudio\(article\)/);
	const setVoiceBody = js.slice(js.indexOf('function setVoice('), js.indexOf('function loadSpeed('));
	assert.match(setVoiceBody, /audioProbes\.delete\(key\)/);
	assert.match(setVoiceBody, /paintAudio\(open\.id\)/);
	assert.match(setVoiceBody, /prepareArticleAudio\(open\)/);
	assert.match(css, /\.audio-retry \{/);
});

test('article re-process re-fetches the URL, heals the text, and regenerates changed speech', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const ui = await readFile(new URL('../public/web/reads-ui.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(js, /async function reprocessArticle\(/);
	const body = js.slice(js.indexOf('async function reprocessArticle('), js.indexOf('function fillAudioState('));
	assert.match(body, /apiFetch\(`\/api\/articles\?url=\$\{encodeURIComponent\(article\.url\)\}`/);
	assert.match(body, /refreshArticle\(prev,/);
	assert.match(body, /addArticle\(bag\.articles, merged, now\)/);
	assert.match(body, /deletedIdsAfterAdd\(bag\.deletedIds, article\.id, droppedIds\)/);
	assert.match(body, /const changed = merged\.text !== prev\.text/);
	assert.match(body, /resetArticleAudioState\(prev\)/);
	assert.match(body, /resetArticleAudioState\(merged\)/);
	assert.match(body, /prepareArticleAudio\(merged, \{ force: true \}\)/);
	assert.match(body, /Regenerating audio…/);
	assert.match(body, /Article already up to date\./);
	assert.match(body, /Could not re-process:/);
	// Player action row and list row both offer the control.
	assert.match(ui, /button\('re-process', \(\) => onReprocess\?\.\(article\), 'ghost read-reprocess'\)/);
	assert.match(ui, /reprocess\.setAttribute\('aria-label', 're-process article'\)/);
	assert.match(ui, /side\.append\(meta, renderDownloadControl\(article\), reprocess\)/);
	assert.match(js, /onReprocess: \(article\) => \{\s*void reprocessArticle\(article\);\s*\}/);
	assert.match(css, /\.read-reprocess/);
});

test('hermes URL helpers map ports, build prompt URLs, and resolve webUrl/apiBase matching Android', async () => {
	const { hermesApiBaseFromWeb, hermesWebUrlWithPrompt, hermesResolvedUrls } = await import('../public/web/ai.js');

	assert.equal(hermesApiBaseFromWeb('http://192.168.1.10:9119/'), 'http://192.168.1.10:8642');
	assert.equal(hermesApiBaseFromWeb('https://hermes.example.com:8787/sub/'), 'https://hermes.example.com:8642/sub');
	assert.equal(hermesApiBaseFromWeb('https://hermes.example.com/api/'), 'https://hermes.example.com/api');
	assert.equal(hermesApiBaseFromWeb('https://hermes.example.com:8443/v1'), 'https://hermes.example.com:8443/v1');
	assert.equal(hermesApiBaseFromWeb(''), '');

	assert.equal(
		hermesWebUrlWithPrompt('https://hermes.example.com', 'hello world'),
		'https://hermes.example.com/?q=hello+world',
	);
	assert.equal(
		hermesWebUrlWithPrompt('https://hermes.example.com/chat?room=1', 'check status'),
		'https://hermes.example.com/chat?room=1&q=check+status',
	);
	assert.equal(hermesWebUrlWithPrompt('https://hermes.example.com/chat', '   '), 'https://hermes.example.com/chat');
	const longUrl = new URL(hermesWebUrlWithPrompt('https://hermes.example.com', 'x'.repeat(2500)));
	assert.equal(longUrl.searchParams.get('q').length, 2000);

	assert.deepEqual(
		hermesResolvedUrls({ hermesWebUrl: 'http://192.168.1.10:9119', hermesBaseUrl: 'http://192.168.1.10:8642' }),
		{ webUrl: 'http://192.168.1.10:9119', apiBase: 'http://192.168.1.10:8642' },
	);
	assert.deepEqual(
		hermesResolvedUrls({ hermesWebUrl: 'http://10.0.0.8:9119' }),
		{ webUrl: 'http://10.0.0.8:9119', apiBase: 'http://10.0.0.8:8642' },
	);
	assert.deepEqual(
		hermesResolvedUrls({ hermesBaseUrl: 'http://192.168.1.10:9119' }),
		{ webUrl: 'http://192.168.1.10:9119', apiBase: 'http://192.168.1.10:8642' },
	);
	assert.deepEqual(
		hermesResolvedUrls({ hermesBaseUrl: 'http://192.168.1.10:8642' }),
		{ webUrl: 'http://192.168.1.10:9119', apiBase: 'http://192.168.1.10:8642' },
	);
	assert.deepEqual(
		hermesResolvedUrls({ hermesWebUrl: 'https://hermes.example.com' }),
		{ webUrl: 'https://hermes.example.com', apiBase: 'https://hermes.example.com' },
	);
	assert.deepEqual(hermesResolvedUrls({}), { webUrl: '', apiBase: '' });
});

test('Hermes probe helper and chat handoff URL helper work cleanly', async () => {
	const { probeHermesAccess } = await import('../public/web/settings-ui.js');
	const { hermesHandoffHref, hermesPromptForChat } = await import('../public/web/ai-ui.js');

	assert.equal(
		hermesPromptForChat('? deploy check', [{ role: 'user', content: 'old' }]),
		'deploy check',
	);
	assert.equal(
		hermesPromptForChat('', [{ role: 'user', content: 'last question' }, { role: 'assistant', content: 'ok' }]),
		'last question',
	);
	assert.equal(
		hermesHandoffHref({ provider: 'HERMES', hermesWebUrl: 'https://hermes.example.com' }, 'ship it', []),
		'https://hermes.example.com/?q=ship+it',
	);
	assert.equal(
		hermesHandoffHref({ provider: 'XAI', hermesWebUrl: 'https://hermes.example.com' }, 'ship it', []),
		'',
	);

	const emptyRes = await probeHermesAccess({ webUrl: '', apiBase: '' });
	assert.equal(emptyRes.ok, false);

	let seenAuth = '';
	let seenBody = null;
	const okRes = await probeHermesAccess({
		webUrl: 'https://hermes.example.com',
		apiBase: '',
		apiKey: 'secret',
		token: 'tok123',
		fetchFn: async (url, init) => {
			assert.equal(url, '/api/ai/hermes/probe');
			seenAuth = init.headers.authorization;
			seenBody = JSON.parse(init.body);
			return {
				ok: true,
				status: 200,
				json: async () => ({ ok: true, mode: 'webui', status: 200, message: 'Hermes Web UI reachable.' }),
			};
		},
	});
	assert.equal(seenAuth, 'Bearer tok123');
	assert.deepEqual(seenBody, { webUrl: 'https://hermes.example.com', apiBase: '', apiKey: 'secret' });
	assert.equal(okRes.ok, true);
	assert.equal(okRes.message, 'Hermes Web UI reachable.');

	const unauthed = await probeHermesAccess({
		webUrl: 'https://hermes.example.com',
		fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ error: 'Not signed in' }) }),
	});
	assert.equal(unauthed.ok, false);
	assert.equal(unauthed.status, 401);
	assert.match(unauthed.message, /Sign in/i);

	// Every extracted web ES module imports cleanly in Node
	const webDir = new URL('../public/web/', import.meta.url);
	const modules = (await readdir(webDir)).filter((name) => name.endsWith('.js') && name !== 'sw.js' && name !== 'app.js');
	for (const name of modules) {
		const mod = await import(new URL(name, webDir));
		assert.ok(mod && typeof mod === 'object', `${name} must export a valid ES module`);
	}
});

function createMiniDom() {
	class MiniElement {
		constructor(tag) {
			this.tagName = String(tag || 'div').toUpperCase();
			this.children = [];
			this.parentElement = null;
			this.attributes = new Map();
			this.dataset = {};
			this.style = {};
			this.listeners = new Map();
			this.className = '';
			this.id = '';
			this.type = '';
			this.value = '';
			this.title = '';
			this.tabIndex = -1;
			this.href = '';
			this.target = '';
			this.rel = '';
			this.textContent = '';
			this.innerHTML = '';
			this.classList = {
				add: (...names) => {
					const set = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
					for (const n of names) set.add(n);
					this.className = [...set].join(' ');
				},
				remove: (...names) => {
					const set = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
					for (const n of names) set.delete(n);
					this.className = [...set].join(' ');
				},
				contains: (name) => String(this.className || '').split(/\s+/).includes(name),
				toggle: (name, force) => {
					const has = this.classList.contains(name);
					const next = force === undefined ? !has : Boolean(force);
					if (next) this.classList.add(name);
					else this.classList.remove(name);
					return next;
				},
			};
		}
		append(...nodes) {
			for (const node of nodes) {
				if (node == null) continue;
				if (typeof node === 'object') node.parentElement = this;
				this.children.push(node);
			}
		}
		insertBefore(node, ref) {
			if (node && typeof node === 'object') node.parentElement = this;
			const idx = this.children.indexOf(ref);
			if (idx >= 0) this.children.splice(idx, 0, node);
			else this.children.push(node);
		}
		remove() {
			if (!this.parentElement) return;
			const idx = this.parentElement.children.indexOf(this);
			if (idx >= 0) this.parentElement.children.splice(idx, 1);
			this.parentElement = null;
		}
		get childElementCount() {
			return this.children.filter((c) => c instanceof MiniElement).length;
		}
		get lastChild() {
			return this.children[this.children.length - 1] || null;
		}
		setAttribute(name, value) {
			this.attributes.set(name, String(value));
			if (name === 'class') this.className = String(value);
			if (name === 'id') this.id = String(value);
		}
		getAttribute(name) {
			return this.attributes.has(name) ? this.attributes.get(name) : null;
		}
		addEventListener(name, fn) {
			const list = this.listeners.get(name) || [];
			list.push(fn);
			this.listeners.set(name, list);
		}
		dispatch(name, event = {}) {
			const ev = {
				target: this,
				preventDefault() {},
				stopPropagation() {},
				...event,
			};
			for (const fn of this.listeners.get(name) || []) fn(ev);
		}
		closest(selector) {
			const tags = selector.split(',').map((s) => s.trim().toUpperCase());
			let cur = this;
			while (cur) {
				if (tags.includes(cur.tagName)) return cur;
				cur = cur.parentElement;
			}
			return null;
		}
		walk(fn) {
			fn(this);
			for (const child of this.children) {
				if (child instanceof MiniElement) child.walk(fn);
			}
		}
		findAll(predicate) {
			const out = [];
			this.walk((el) => {
				if (predicate(el)) out.push(el);
			});
			return out;
		}
	}
	const doc = {
		createElement: (tag) => new MiniElement(tag),
		createElementNS: (_ns, tag) => new MiniElement(tag),
		createTextNode: (text) => String(text),
	};
	return { doc, MiniElement };
}

test('sw.js SHELL covers every index.html asset, revalidates cached assets in background, and never rejects offline', async () => {
	const webDir = new URL('../public/web/', import.meta.url);
	const html = await readFile(new URL('index.html', webDir), 'utf8');
	const sw = await readFile(new URL('sw.js', webDir), 'utf8');
	const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
	assert.ok(shellMatch, 'SHELL array exists');
	const shellEntries = new Set([...shellMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]));

	// Every asset referenced in index.html must be cached in SHELL
	const htmlRefs = [...html.matchAll(/(?:href|src)=["'](\.\/[^"']+)["']/g)].map((m) => m[1]);
	assert.ok(htmlRefs.length >= 4, 'index.html references manifest, icons, css, js');
	for (const ref of htmlRefs) {
		assert.ok(shellEntries.has(ref), `sw.js SHELL is missing index.html asset ${ref}`);
	}
	assert.ok(shellEntries.has('./index.html'));

	// Execute sw.js fetch handler against an in-memory cache to verify stale-while-revalidate & offline fallback
	const listeners = new Map();
	const cacheStore = new Map();
	const putCalls = [];
	const cacheObj = {
		async addAll(items) {
			for (const item of items) cacheStore.set(item, new Response(`cached:${item}`, { status: 200 }));
		},
		async put(req, res) {
			const key = typeof req === 'string' ? req : req.url;
			putCalls.push(key);
			cacheStore.set(key, res);
		},
	};
	const fakeCaches = {
		async open() { return cacheObj; },
		async keys() { return []; },
		async delete() { return true; },
		async match(req) {
			const key = typeof req === 'string' ? req : req.url;
			return cacheStore.get(key) || null;
		},
	};
	const fetchCalls = [];
	let failNetwork = false;
	const fakeFetch = async (req) => {
		const url = typeof req === 'string' ? req : req.url;
		fetchCalls.push(url);
		if (failNetwork) throw new Error('offline');
		return new Response(`fresh:${url}`, { status: 200 });
	};
	const fakeSelf = {
		location: { origin: 'https://builder.cdr.xyz' },
		addEventListener(name, fn) { listeners.set(name, fn); },
		skipWaiting: async () => {},
		clients: { claim: async () => {} },
	};
	const runner = new Function('self', 'caches', 'fetch', 'Response', 'URL', sw);
	runner(fakeSelf, fakeCaches, fakeFetch, Response, URL);

	const onFetch = listeners.get('fetch');
	assert.equal(typeof onFetch, 'function');

	// Seed a versioned SHELL asset and verify cache-first serves immediately with zero background fetches
	const shellAssetUrl = 'https://builder.cdr.xyz/app.js';
	cacheStore.set(shellAssetUrl, new Response('cached:app.js', { status: 200 }));
	let shellPromise = null;
	const shellWaits = [];
	onFetch({
		request: { method: 'GET', url: shellAssetUrl, mode: 'cors' },
		respondWith(p) { shellPromise = p; },
		waitUntil(p) { shellWaits.push(p); },
	});
	const shellServed = await shellPromise;
	assert.equal(await shellServed.text(), 'cached:app.js');
	await Promise.all(shellWaits);
	assert.equal(fetchCalls.includes(shellAssetUrl), false, 'versioned SHELL asset is cache-first without background fetch');

	// Seed a non-SHELL cached asset and verify stale-while-revalidate returns cached immediately + refreshes in background
	const assetUrl = 'https://builder.cdr.xyz/extra-asset.js';
	cacheStore.set(assetUrl, new Response('stale:extra-asset.js', { status: 200 }));
	let responsePromise = null;
	const waitPromises = [];
	onFetch({
		request: { method: 'GET', url: assetUrl, mode: 'cors' },
		respondWith(p) { responsePromise = p; },
		waitUntil(p) { waitPromises.push(p); },
	});
	const served = await responsePromise;
	assert.equal(await served.text(), 'stale:extra-asset.js');
	await Promise.all(waitPromises);
	assert.ok(fetchCalls.includes(assetUrl), 'background revalidation fetched non-SHELL asset');
	assert.ok(putCalls.includes(assetUrl), 'background revalidation updated cache');
	assert.equal(await cacheStore.get(assetUrl).text(), `fresh:${assetUrl}`);

	// Cache miss while offline must resolve cleanly to a 503 Response instead of rejecting
	failNetwork = true;
	let offlineResPromise = null;
	onFetch({
		request: { method: 'GET', url: 'https://builder.cdr.xyz/missing.js', mode: 'cors' },
		respondWith(p) { offlineResPromise = p; },
		waitUntil() {},
	});
	const offlineRes = await offlineResPromise;
	assert.equal(offlineRes.status, 503);
});

test('signOut clears all local secrets, single-flight sync guards races, and SSE parses CRLF and EOF', async () => {
	const { consumeSseChunk, hermesHandoffHref } = await import('../public/web/ai-ui.js');
	const { isHttpUrl } = await import('../public/web/media.js');

	// SSE CRLF + split chunk boundary + trailing EOF frame without blank line
	const step1 = consumeSseChunk('', 'event: search\r\ndata: {"lines":["query"]}\r\n\r');
	assert.equal(step1.events.length, 0);
	const step2 = consumeSseChunk(step1.rest, '\nevent: done\r\ndata: {"text":"Hello world"}');
	assert.equal(step2.events.length, 1);
	assert.equal(step2.events[0].event, 'search');
	assert.deepEqual(step2.events[0].data, { lines: ['query'] });
	const step3 = consumeSseChunk(step2.rest, '', true);
	assert.equal(step3.events.length, 1);
	assert.equal(step3.events[0].event, 'done');
	assert.deepEqual(step3.events[0].data, { text: 'Hello world' });

	// URL scheme validation in parseRss and hermesHandoffHref
	assert.equal(isHttpUrl('https://example.com/a.mp3'), true);
	assert.equal(isHttpUrl('http://example.com/a.mp3'), true);
	assert.equal(isHttpUrl('javascript:alert(1)'), false);
	assert.equal(isHttpUrl('data:text/html,hi'), false);
	assert.equal(
		hermesHandoffHref({ provider: 'HERMES', hermesWebUrl: 'javascript:alert(1)' }, 'hi', []),
		'',
	);

	const badRss = `
		<rss><channel>
			<title>Safe Show</title>
			<itunes:image href="javascript:alert(1)"/>
			<item>
				<title>Bad Ep</title>
				<enclosure url="javascript:alert(1)"/>
				<link>data:text/html,xss</link>
			</item>
			<item>
				<title>Good Ep</title>
				<enclosure url="https://cdn.example.com/ep1.mp3"/>
			</item>
		</channel></rss>
	`;
	const parsed = parseRss(badRss, 'https://example.com/feed.xml');
	assert.equal(parsed.show.artworkUrl, '');
	assert.equal(parsed.episodes.length, 1);
	assert.equal(parsed.episodes[0].title, 'Good Ep');
	assert.equal(parsed.episodes[0].enclosureUrl, 'https://cdn.example.com/ep1.mp3');

	// Verify app.js security, isolation, SW update handling, single-flight sync, and AI fixes
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const clearBody = js.slice(js.indexOf('function clearLocalSnapshot('), js.indexOf('function outgoingDoc('));
	assert.match(clearBody, /localStorage\.removeItem\(LOCAL_AI_KEY\)/);
	assert.match(clearBody, /localStorage\.removeItem\(CREDS_KEY\)/);
	assert.match(clearBody, /localStorage\.removeItem\(TIMERS_KEY\)/);

	assert.doesNotMatch(js, /restoreCatalog\(state\.doc,\s*await loadCatalog\(\)\)/);
	assert.match(js, /let syncInFlight = null;/);
	assert.match(js, /function queueFollowUpSync\(/);
	assert.match(js, /controllerchange/);
	assert.match(js, /updatefound/);

	const s3PullBody = js.slice(js.indexOf('async function pull('), js.indexOf('async function pullAccount('));
	assert.match(s3PullBody, /const gen = editGen;/);
	assert.match(s3PullBody, /if \(editGen === gen\) state\.dirty = false;/);

	const askBody = js.slice(js.indexOf('async function askAi('), js.indexOf('async function readChat('));
	assert.match(askBody, /if \(state\.asking\) return;/);
	assert.match(askBody, /token:\s*state\.account\?\.token \|\| ''/);

	const readChatBody = js.slice(js.indexOf('async function readChat('), js.indexOf('function finishAsk('));
	assert.match(readChatBody, /apiFetch\('\/api\/ai\/chat'/);
	assert.match(readChatBody, /consumeSseChunk\(/);

	const dlBody = js.slice(js.indexOf('function downloadEpisode('), js.indexOf('function setShowEpisodeOrder('));
	assert.match(dlBody, /isHttpUrl\(url\)/);
	assert.match(js, /if \(isHttpUrl\(article\?\.url\)\) window\.open/);
});

test('podcasts-ui has no nested buttons, Minimal OS renders Peek widget, and a11y + manifest polish hold', async () => {
	const { buildEpisodeRow, buildPodcastCatalogScreen, buildEpisodeScreen } = await import('../public/web/podcasts-ui.js');
	const { buildHomeScreen, buildHeader, buildCommandBar } = await import('../public/web/home-ui.js');
	const { buildChatScreen } = await import('../public/web/ai-ui.js');
	const { buildArticleScreen } = await import('../public/web/reads-ui.js');
	const { buildVideoScreen } = await import('../public/web/video-ui.js');

	const prevDoc = globalThis.document;
	const { doc: miniDoc } = createMiniDom();
	globalThis.document = miniDoc;
	try {
		// No nested <button> inside buildEpisodeRow or buildPodcastCatalogScreen
		const episode = {
			id: 'ep1',
			showId: 'https://example.com/feed.xml',
			title: 'Episode 1',
			durationMs: 600_000,
			enclosureUrl: 'https://cdn.example.com/ep1.mp3',
			pubDate: 1000,
		};
		const show = { feedUrl: 'https://example.com/feed.xml', title: 'Test Show' };
		const epRow = buildEpisodeRow(episode, show, null, { download: true, dismiss: true });
		assert.equal(epRow.tagName, 'DIV');
		const buttonsInEp = epRow.findAll((el) => el.tagName === 'BUTTON');
		assert.ok(buttonsInEp.length >= 3, 'open + download + dismiss buttons exist');
		for (const btn of buttonsInEp) {
			const nested = btn.findAll((el) => el !== btn && el.tagName === 'BUTTON');
			assert.equal(nested.length, 0, 'button must not contain nested buttons');
		}

		const catScreen = buildPodcastCatalogScreen({
			kind: 'next',
			doc: { podcasts: { shows: [show], episodes: [episode], progress: [] } },
		});
		for (const btn of catScreen.findAll((el) => el.tagName === 'BUTTON')) {
			const nested = btn.findAll((el) => el !== btn && el.tagName === 'BUTTON');
			assert.equal(nested.length, 0, 'catalog row button must not contain nested buttons');
		}

		// Minimal OS Peek widget renders on Home with 24 activity dots + weather/alarm summary
		const home = buildHomeScreen({
			doc: {
				settings: { uiTheme: 'PLAIN' },
				alarms: [{ id: 'a1', hour: 7, minute: 30, label: 'gym', enabled: true }],
			},
			weather: { current: { temperatureC: 18, code: 0, isDay: true } },
			units: 'METRIC',
			statusEl: miniDoc.createElement('p'),
			podcastMarkEl: miniDoc.createElement('button'),
			weatherMarkEl: miniDoc.createElement('div'),
			renderTodoRow: () => miniDoc.createElement('div'),
			renderHabitRow: () => miniDoc.createElement('div'),
		});
		const peek = home.findAll((el) => el.classList.contains('minimal-peek'));
		assert.equal(peek.length, 1, 'Minimal OS renders .minimal-peek widget');
		assert.equal(home.findAll((el) => el.classList.contains('minimal-dot')).length, 24);
		assert.equal(home.findAll((el) => el.classList.contains('minimal-peek-time')).length, 1);
		assert.equal(home.findAll((el) => el.classList.contains('minimal-peek-date')).length, 1);
		assert.equal(home.findAll((el) => el.classList.contains('minimal-peek-weather')).length, 1);
		assert.equal(home.findAll((el) => el.classList.contains('minimal-peek-event')).length, 1);

		// Header back button & command bar ARIA labels
		const hdr = buildHeader({ tab: 'tasks' });
		const backBtn = hdr.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '<')[0];
		assert.equal(backBtn.getAttribute('aria-label'), 'Back');

		const cmdBar = buildCommandBar({ tab: 'home', prompt: '-', draft: '', menu: null });
		const glyph = cmdBar.findAll((el) => el.classList.contains('prompt-glyph'))[0];
		const input = cmdBar.findAll((el) => el.classList.contains('command-input'))[0];
		assert.ok(glyph.getAttribute('aria-label'));
		assert.ok(input.getAttribute('aria-label'));

		// Scrubbers have role=slider, tabindex=0, and ArrowLeft/ArrowRight ±10s seek
		const skipped = [];
		const epScreen = buildEpisodeScreen({
			doc: { podcasts: { shows: [show], episodes: [episode], progress: [] } },
			episodeId: 'ep1',
			audio: { readyState: 0, paused: true, currentTime: 0 },
			speed: 1,
			onSkipMs: (delta) => skipped.push(delta),
		});
		const epScrub = epScreen.findAll((el) => el.classList.contains('scrub'))[0];
		assert.equal(epScrub.getAttribute('role'), 'slider');
		assert.equal(epScrub.tabIndex, 0);
		epScrub.dispatch('keydown', { key: 'ArrowRight' });
		epScrub.dispatch('keydown', { key: 'ArrowLeft' });
		assert.deepEqual(skipped, [10_000, -10_000]);

		const artSkipped = [];
		const openedLinks = [];
		const artScreen = buildArticleScreen({
			doc: { reads: { articles: [{ id: 'r1', title: 'Read', text: 'Hello [world](https://example.com/world). Second sentence.' }], progress: [] } },
			articleId: 'r1',
			readSpeak: { id: null, playing: false, positionMs: 0 },
			voice: 'ara',
			speed: 1,
			renderAudioState: () => miniDoc.createElement('span'),
			renderDownloadControl: () => miniDoc.createElement('span'),
			onSkip: (_a, delta) => artSkipped.push(delta),
			onOpenLink: (url) => openedLinks.push(url),
		});
		const artLinks = artScreen.findAll((el) => el.classList.contains('read-link'));
		assert.equal(artLinks.length, 1);
		assert.equal(artLinks[0].textContent, 'world');
		assert.equal(artLinks[0].href, 'https://example.com/world');
		artLinks[0].dispatch('click', { preventDefault() {}, stopPropagation() {} });
		assert.deepEqual(openedLinks, ['https://example.com/world']);

		const { buildLinkPreviewModal } = await import('../public/web/reads-ui.js');
		let previewSaved = 0;
		let previewCopied = 0;
		let previewExternal = 0;
		let previewClosed = 0;
		const previewModal = buildLinkPreviewModal({
			url: 'https://example.com/world',
			saved: false,
			saving: false,
			copied: false,
			error: '',
			onSave: () => { previewSaved += 1; },
			onCopyUrl: () => { previewCopied += 1; },
			onOpenExternal: () => { previewExternal += 1; },
			onClose: () => { previewClosed += 1; },
		});
		const iframe = previewModal.findAll((el) => el.tagName === 'IFRAME')[0];
		assert.ok(iframe);
		assert.equal(iframe.src, 'https://example.com/world');
		const modalButtons = previewModal.findAll((el) => el.tagName === 'BUTTON');
		const saveBtn = modalButtons.find((b) => b.textContent.includes('save article'));
		const copyBtnPreview = modalButtons.find((b) => b.textContent.includes('copy url'));
		const openBtn = modalButtons.find((b) => b.textContent.includes('open'));
		const closeBtn = modalButtons.find((b) => b.textContent === '×');
		assert.ok(saveBtn && copyBtnPreview && openBtn && closeBtn);
		saveBtn.dispatch('click');
		copyBtnPreview.dispatch('click');
		openBtn.dispatch('click');
		closeBtn.dispatch('click');
		assert.deepEqual([previewSaved, previewCopied, previewExternal, previewClosed], [1, 1, 1, 1]);

		const artScrub = artScreen.findAll((el) => el.classList.contains('scrub'))[0];
		assert.equal(artScrub.getAttribute('role'), 'slider');
		assert.equal(artScrub.tabIndex, 0);
		artScrub.dispatch('keydown', { key: 'ArrowRight' });
		assert.deepEqual(artSkipped, [10_000]);

		const vidSkipped = [];
		const vidScreen = buildVideoScreen({
			video: { id: 'v1', title: 'Vid', durationMs: 60_000 },
			videoSpeak: { id: 'v1', playing: false, audioOnly: false, picture: '' },
			durationMs: 60_000,
			positionMs: 10_000,
			onSkipMs: (delta) => vidSkipped.push(delta),
			title: (t) => { const h = miniDoc.createElement('h1'); h.textContent = t; return h; },
			empty: (t) => { const p = miniDoc.createElement('p'); p.textContent = t; return p; },
			button: (t, fn, cls) => { const b = miniDoc.createElement('button'); b.textContent = t; b.className = cls; b.addEventListener('click', fn); return b; },
		});
		const vidScrub = vidScreen.findAll((el) => el.classList.contains('scrub'))[0];
		assert.equal(vidScrub.getAttribute('role'), 'slider');
		assert.equal(vidScrub.tabIndex, 0);
		vidScrub.dispatch('keydown', { key: 'ArrowLeft' });
		assert.deepEqual(vidSkipped, [-10_000]);

		// Chat assistant bubble does NOT hijack clicks on <a> links, and has a keyboard Copy button
		const copied = [];
		const chat = buildChatScreen({
			chats: [{ id: 'c1', messages: [{ role: 'assistant', content: 'See [docs](https://example.com)' }] }],
			chatId: 'c1',
			onCopyText: (t) => copied.push(t),
		});
		const assistant = chat.findAll((el) => el.classList.contains('chat-assistant'))[0];
		const fakeAnchor = miniDoc.createElement('a');
		assistant.append(fakeAnchor);
		assistant.dispatch('click', { target: fakeAnchor });
		assert.equal(copied.length, 0, 'clicking a link inside assistant reply must not copy');
		const copyBtn = chat.findAll((el) => el.classList.contains('chat-copy'))[0];
		assert.ok(copyBtn, 'assistant reply has explicit copy button');
		copyBtn.dispatch('click');
		assert.deepEqual(copied, ['See [docs](https://example.com)']);
	} finally {
		globalThis.document = prevDoc;
	}

	// CSS focus-visible & prefers-reduced-motion + manifest split icons & id
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');
	assert.match(css, /\.command-bar input:focus-visible/);
	assert.match(css, /form\.settings input:focus-visible/);
	assert.match(css, /\.scrub:focus-visible/);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);

	const manifest = JSON.parse(await readFile(new URL('../public/web/manifest.webmanifest', import.meta.url), 'utf8'));
	assert.equal(manifest.id, '/');
	assert.ok(manifest.icons.every((icon) => icon.purpose === 'any' || icon.purpose === 'maskable'));
	assert.ok(manifest.icons.some((icon) => icon.purpose === 'any' && icon.sizes === '192x192'));
	assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable' && icon.sizes === '512x512'));
});

test('Hermes model catalog parsing, provider grouping, search filtering, and stream activity parsing', async () => {
	const {
		parseHermesModelValue,
		formatHermesModelValue,
		hermesModelDisplayLabel,
		parseHermesModelsCatalog,
		filterHermesModelGroups,
		parseHermesStreamEvent,
	} = await import('../public/web/ai.js');
	const { fetchHermesModels } = await import('../public/web/settings-ui.js');
	const { hermesActivitySummaryText } = await import('../public/web/ai-ui.js');

	assert.deepEqual(parseHermesModelValue('@anthropic:claude-sonnet-4-5'), {
		model: 'claude-sonnet-4-5',
		providerId: 'anthropic',
		raw: '@anthropic:claude-sonnet-4-5',
	});
	assert.deepEqual(parseHermesModelValue('default'), { model: '', providerId: '', raw: '' });
	assert.equal(formatHermesModelValue('claude-sonnet-4-5', 'anthropic'), '@anthropic:claude-sonnet-4-5');

	const webuiCatalog = parseHermesModelsCatalog({
		default_model: 'claude-sonnet-4-5',
		active_provider: 'anthropic',
		groups: [
			{
				provider_id: 'anthropic',
				name: 'Anthropic',
				models: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider_id: 'anthropic' }],
				extra_models: [{ id: 'claude-opus-4', label: 'Claude Opus 4', provider_id: 'anthropic' }],
			},
			{
				provider_id: 'openai',
				name: 'OpenAI',
				models: [{ id: 'gpt-4.1', name: 'GPT-4.1', provider_id: 'openai' }],
			},
		],
	});
	assert.equal(webuiCatalog.groups.length, 2);
	assert.equal(webuiCatalog.groups[0].models.length, 2);
	assert.equal(hermesModelDisplayLabel('@anthropic:claude-sonnet-4-5', webuiCatalog), 'Claude Sonnet 4.5 (Anthropic)');
	assert.equal(hermesModelDisplayLabel('', webuiCatalog), 'default (claude-sonnet-4-5)');

	const filtered = filterHermesModelGroups(webuiCatalog.groups, 'anthropic opus');
	assert.equal(filtered.length, 1);
	assert.equal(filtered[0].name, 'Anthropic');
	assert.equal(filtered[0].models.length, 1);
	assert.equal(filtered[0].models[0].bareId, 'claude-opus-4');

	const directCatalog = parseHermesModelsCatalog({
		providers: [
			{ slug: 'nous', name: 'Nous Portal', authenticated: true, models: ['hermes-4-70b', 'hermes-4-405b'], unavailable_models: ['hermes-4-405b'] },
			{ slug: 'secret', name: 'Unauth', authenticated: false, models: ['hidden-1'] },
		],
	});
	assert.equal(directCatalog.groups.length, 1);
	assert.equal(directCatalog.groups[0].models.length, 1);
	assert.equal(directCatalog.groups[0].models[0].bareId, 'hermes-4-70b');

	const openaiCatalog = parseHermesModelsCatalog({
		data: [
			{ id: 'anthropic/claude-sonnet-4', owned_by: 'system' },
			{ id: 'openai/gpt-4o', owned_by: 'openai' },
		],
	});
	assert.equal(openaiCatalog.groups.length, 2);

	const toolEv = parseHermesStreamEvent('tool', JSON.stringify({ tid: 't1', name: 'terminal', args: { command: 'ls -la' } }));
	assert.equal(toolEv.type, 'tool');
	assert.equal(toolEv.name, 'terminal');
	assert.equal(toolEv.summary, 'ls -la');

	const doneEv = parseHermesStreamEvent('tool_complete', JSON.stringify({ tid: 't1', name: 'terminal', duration: 0.42, preview: 'ok', is_error: false }));
	assert.equal(doneEv.type, 'tool_complete');
	assert.equal(doneEv.duration, 0.42);
	assert.equal(doneEv.preview, 'ok');

	const approvalEv = parseHermesStreamEvent('approval', JSON.stringify({ pending: { approval_id: 'a1', command: 'rm -rf dist', description: 'Clean build' }, pending_count: 1 }));
	assert.equal(approvalEv.type, 'approval');
	assert.equal(approvalEv.pending.approvalId, 'a1');
	assert.equal(approvalEv.pending.command, 'rm -rf dist');

	const clarifyEv = parseHermesStreamEvent('clarify', JSON.stringify({ pending: { clarify_id: 'c1', question: 'Run tests?', choices_offered: ['Yes', 'No'] } }));
	assert.equal(clarifyEv.type, 'clarify');
	assert.equal(clarifyEv.pending.choices.length, 2);

	assert.equal(
		hermesActivitySummaryText([{ kind: 'tool' }, { kind: 'tool' }, { kind: 'approval' }]),
		'2 tools · 1 approval',
	);

	const fetched = await fetchHermesModels({
		webUrl: 'https://hermes.example.com',
		token: 'tok-1',
		fetchFn: async () => new Response(JSON.stringify({ ok: true, defaultModel: 'gpt-4.1', groups: webuiCatalog.groups }), { status: 200 }),
	});
	assert.equal(fetched.ok, true);
	assert.equal(fetched.groups.length, 2);

	const settingsUi = await readFile(new URL('../public/web/settings-ui.js', import.meta.url), 'utf8');
	assert.match(settingsUi, /hermes-model-picker/);
	assert.match(settingsUi, /hermes-model-search/);
	assert.match(settingsUi, /hermes-model-group-label/);
	const aiUi = await readFile(new URL('../public/web/ai-ui.js', import.meta.url), 'utf8');
	assert.match(aiUi, /buildHermesActivity/);
	assert.match(aiUi, /hermes-approval-card/);
	assert.match(aiUi, /hermes-clarify-card/);
});

test('security hardening: ReDoS-safe HTML stripping, markdown placeholders, and sign-out cleanup', async () => {
	const { extractArticle } = await import('../public/web/reads.js');
	const { stripHtml } = await import('../public/web/ai.js');
	const { renderMarkdown } = await import('../public/web/markdown.js');

	// Pathological unclosed <script> tags must finish quickly in linear time (no O(N^2) ReDoS).
	const evilHtml = '<p>Start of a real article with enough words to be extracted cleanly.</p>' + '<script>'.repeat(15_000);
	const t0 = Date.now();
	const art = extractArticle(evilHtml, 'https://example.com/post');
	const stripped = stripHtml(evilHtml);
	const elapsedMs = Date.now() - t0;
	assert.ok(elapsedMs < 1_000, `HTML stripping took too long: ${elapsedMs}ms`);
	assert.ok(art && art.text.includes('Start of a real article'));
	assert.ok(stripped.includes('Start of a real article'));

	// Adjacent code spans around literal L0 must not collide with link placeholders.
	const rendered = renderMarkdown('`a`L0`b` and [site](https://example.com)');
	assert.match(rendered, /<code>a<\/code>L0<code>b<\/code>/);
	assert.match(rendered, /href="https:\/\/example\.com"/);

	// app.js imports chatDisplay & playPauseSvg and clears INCLUDE_AI_KEY on sign-out.
	const app = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(app, /\bchatDisplay,/);
	assert.match(app, /\bplayPauseSvg,/);
	assert.match(app, /localStorage\.removeItem\(INCLUDE_AI_KEY\)/);
	assert.match(app, /allowRefresh:\s*false/);
});
