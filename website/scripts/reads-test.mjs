import assert from 'node:assert/strict';
import test from 'node:test';
import {
	addArticle,
	articleId,
	chunks,
	durationMs,
	extractArticle,
	fnv1a64,
	indexFromInput,
	mergeReads,
	normalizeUrl,
	fetchUrl,
	nextFetchUrl,
	positionLabel,
	positionMsAtChar,
	charIndexAtPosition,
	charAtReadingScroll,
	scrollForReadingChar,
	shouldSaveReading,
	readingMoved,
	readingCharAt,
	publicationFromUrl,
	waybackLookupUrl,
	waybackCdxUrl,
	waybackSnapshotsFromCdx,
	isWaybackSnapshotUrl,
	looksBlocked,
	looksPaywalled,
	stripArchiveChrome,
	substackPost,
	refreshArticle,
	SOCIAL_CRAWLER_UA,
	MAX_TEXT,
} from '../public/web/reads.js';

test('read articles extract, order, and match the phone hash', () => {
	assert.equal(fnv1a64('https://example.com/a'), '046a4934057f51cf');
	assert.equal(articleId('https://example.com/a'), 'r046a4934057f51cf');
	assert.equal(articleId('HTTPS://Example.com/a/'), 'r046a4934057f51cf');
	assert.equal(normalizeUrl('nytimes.com/story'), 'https://nytimes.com/story');
	assert.equal(fetchUrl('https://solidstarts.com/articles/paced-bottle-feeding/'), 'https://solidstarts.com/articles/paced-bottle-feeding/');
	assert.equal(normalizeUrl('https://solidstarts.com/articles/paced-bottle-feeding/'), 'https://solidstarts.com/articles/paced-bottle-feeding');
	assert.equal(
		nextFetchUrl('https://solidstarts.com/articles/paced-bottle-feeding', '/articles/paced-bottle-feeding/'),
		'https://solidstarts.com/articles/paced-bottle-feeding/',
	);
	assert.equal(normalizeUrl('1'), null);
	assert.equal(normalizeUrl('https://10.1.2.3/a'), null);
	assert.equal(publicationFromUrl('https://www.nytimes.com/story'), 'nytimes.com');
	const html = `<!doctype html><html><head><title>Browser title</title>
		<meta property="og:title" content="The Real Title">
		<meta property="og:site_name" content="The Atlantic"></head><body>
		<nav>Home About</nav><article><p>First paragraph of the piece.</p>
		<p>Second paragraph continues the argument.</p>
		<script>var secret = "do not read";</script></article>
		<footer>Copyright 2026</footer></body></html>`;
	const article = extractArticle(html, 'https://www.theatlantic.com/story');
	assert.equal(article.title, 'The Real Title');
	assert.equal(article.publication, 'The Atlantic');
	assert.match(article.text, /First paragraph of the piece/);
	assert.doesNotMatch(article.text, /Home About|do not read|Copyright/);
	assert.equal(durationMs(Array.from({ length: 160 }, () => 'word').join(' ')), 60_000);
	assert.equal(positionLabel(0, 60_000), '0:00 of 1:00');
	assert.equal(indexFromInput('1', 3), 0);
	assert.equal(indexFromInput('4', 3), null);
	const added = addArticle(
		[{ id: 'old', addedAt: 1, title: 'old', publication: 'E', text: 'body', url: 'https://e/old' }],
		{ id: 'new', title: 'new', publication: 'E', text: 'body', url: 'https://e/new' },
		9,
	);
	assert.deepEqual(
		added.articles.map((item) => item.id),
		['new', 'old'],
	);
	const merged = mergeReads(
		{
			articles: [{ id: 'r1', title: 'Old', text: 'short text that is still long enough to keep', addedAt: 1, url: 'https://e/r1', publication: 'E' }],
			progress: [{ articleId: 'r1', positionMs: 1000, updatedAt: 5 }],
		},
		{
			articles: [{ id: 'r1', title: 'New', text: 'a much longer body that should win because it was added later and has more words', addedAt: 8, url: 'https://e/r1', publication: 'E' }],
			progress: [{ articleId: 'r1', positionMs: 200, updatedAt: 4 }],
			deletedIds: ['gone'],
		},
	);
	assert.equal(merged.articles[0].title, 'New');
	assert.match(merged.articles[0].text, /^a much longer/);
	assert.equal(merged.progress[0].positionMs, 1000);
	const text = 'First sentence here. Second sentence follows.';
	const rows = chunks(text);
	assert.equal(text.slice(rows[0].start, rows[0].end), 'First sentence here.');
	assert.equal(rows.length, 2);
});

test('account and S3 slim copies keep the article and its position', async () => {
	const { slimDoc, mergeDocs } = await import('../public/web/merge.js');
	const body = 'The full article body that must survive sync. '.repeat(8);
	const phone = {
		exportedAt: 20,
		reads: {
			articles: [{ id: 'r1', url: 'https://example.com/a', title: 'Title', publication: 'Example', text: body, addedAt: 9 }],
			progress: [{ articleId: 'r1', positionMs: 90_000, updatedAt: 12 }],
			deletedIds: [],
		},
	};
	const slim = slimDoc(phone);
	assert.equal(slim.reads.articles[0].text, body);
	assert.equal(slim.reads.progress[0].positionMs, 90_000);
	const cloud = {
		exportedAt: 10,
		reads: {
			articles: [{ id: 'r1', url: 'https://example.com/a', title: 'Old', publication: 'Example', text: 'short', addedAt: 1 }],
			progress: [{ articleId: 'r1', positionMs: 1000, updatedAt: 4 }],
		},
	};
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.equal(merged.reads.articles[0].text, body);
		assert.equal(merged.reads.progress[0].positionMs, 90_000);
	}
	const slimmed = slimDoc(mergeDocs(phone, cloud));
	assert.equal(slimmed.reads.articles[0].text, body);
	assert.equal(slimmed.reads.progress[0].positionMs, 90_000);
});

test('a re-added article survives an older delete, and a newer delete still wins', async () => {
	const { mergeDocs, keepFreshArticles } = await import('../public/web/merge.js');
	const { deletedIdsAfterAdd } = await import('../public/web/reads.js');
	const article = {
		id: 'r1',
		url: 'https://example.com/a',
		title: 'Title',
		publication: 'Example',
		text: 'The article body.',
		addedAt: 50,
	};
	assert.deepEqual(deletedIdsAfterAdd(['r1', 'other'], 'r1', ['old']), ['other', 'old']);
	const restored = { exportedAt: 50, reads: { articles: [article], progress: [], deletedIds: [] } };
	const deleted = { exportedAt: 10, reads: { articles: [], progress: [], deletedIds: ['r1'] } };
	for (const merged of [mergeDocs(restored, deleted), mergeDocs(deleted, restored)]) {
		assert.equal(merged.reads.articles.some((item) => item.id === 'r1'), true);
		assert.equal(merged.reads.deletedIds.includes('r1'), false);
	}
	const newerDelete = { exportedAt: 60, reads: { articles: [], deletedIds: ['r1'] } };
	const stale = { exportedAt: 40, reads: { articles: [article], deletedIds: [] } };
	for (const merged of [mergeDocs(newerDelete, stale), mergeDocs(stale, newerDelete)]) {
		assert.equal(merged.reads.articles.some((item) => item.id === 'r1'), false);
		assert.equal(merged.reads.deletedIds.includes('r1'), true);
	}
	const during = keepFreshArticles(
		{ exportedAt: 80, reads: { articles: [], deletedIds: ['r1'] } },
		{ exportedAt: 10, reads: { articles: [{ ...article, addedAt: 90 }], deletedIds: [] } },
		80,
	);
	assert.equal(during.reads.articles.some((item) => item.id === 'r1'), true);
	assert.equal(during.reads.deletedIds.includes('r1'), false);
});

test('reading place uses the same clock as audio and restores from scroll', () => {
	const text = 'Alpha sentence one. Beta sentence two is longer than the first. Gamma ends the piece.';
	const rows = chunks(text);
	assert.equal(positionMsAtChar(text, rows[1].start), rows[1].startMs);
	assert.equal(charIndexAtPosition(text, rows[1].startMs), rows[1].start);
	const mid = rows[1].start + Math.floor((rows[1].end - rows[1].start) / 2);
	const ms = positionMsAtChar(text, mid);
	assert.ok(ms >= rows[1].startMs && ms <= rows[1].endMs);
	const lines = [
		{ topPx: 0, start: 0 },
		{ topPx: 40, start: 22 },
		{ topPx: 80, start: 60 },
	];
	assert.equal(charAtReadingScroll(140, 100, lines), 22);
	assert.equal(scrollForReadingChar(100, lines, 61), 180);
	assert.equal(scrollForReadingChar(100, lines, 0), 0);
	assert.equal(readingCharAt([
		{ start: 0, top: 100 },
		{ start: 22, top: 180 },
		{ start: 60, top: 260 },
	], 190), 22);
	assert.equal(shouldSaveReading(0, 1000, 0, 5000, false, false), false);
	assert.equal(shouldSaveReading(0, 1000, 5000, 5000, true, true), false);
	assert.equal(shouldSaveReading(0, 1000, 0, 5000, true, true), true);
	assert.equal(shouldSaveReading(1000, 2000, 0, 5000, true, false), false);
	assert.equal(shouldSaveReading(1000, 12000, 0, 5000, true, false), true);
	assert.equal(readingMoved(100, 140), true);
	assert.equal(readingMoved(100, 110), false);
});

test('paywall fallbacks recognize blocks, teasers, and Wayback snapshots', () => {
	assert.match(SOCIAL_CRAWLER_UA, /^facebookexternalhit\//);
	assert.equal(
		waybackLookupUrl('https://www.theatlantic.com/newsletters/archive/2025/01/choices-isolation-america/681293/'),
		'https://web.archive.org/web/2/https://www.theatlantic.com/newsletters/archive/2025/01/choices-isolation-america/681293/',
	);
	assert.equal(waybackLookupUrl('not a url'), null);
	assert.equal(isWaybackSnapshotUrl('https://web.archive.org/web/20260424040514/https://www.theatlantic.com/story'), true);
	assert.equal(isWaybackSnapshotUrl('https://web.archive.org/web/2/https://www.theatlantic.com/story'), false);
	assert.equal(isWaybackSnapshotUrl('https://example.com/web/20260424040514/https://www.theatlantic.com/story'), false);

	// Bot-block and error pages are rejected, real articles are not.
	assert.equal(looksBlocked('', 'Please enable JS and disable any ad blocker', 'nytimes.com'), true);
	assert.equal(looksBlocked('', 'Terms of service apply to this content.', 'Not Found - The New York Times'), true);
	assert.equal(looksBlocked('', 'Your access has been blocked.', 'Your access has been blocked – The Atlantic'), true);
	assert.equal(looksBlocked('<html><head><script src="/cdn-cgi/challenge-platform/x.js"></script></head></html>', 'A real paragraph.', 'Story'), true);
	const fullText = 'The full body of the story. '.repeat(60);
	assert.equal(looksBlocked('', fullText, 'The Choices That Create Isolation'), false);
	assert.equal(looksBlocked('', 'Keep the news in the Wayback Machine. Sign up.', 'Wayback Machine'), true);

	// Short subscriber teasers trigger the fallback; long articles never do.
	assert.equal(looksPaywalled('<div>Subscribe to continue reading.</div>', 'A short teaser paragraph.'), true);
	assert.equal(looksPaywalled('', 'You have reached your article limit for this month.'), true);
	assert.equal(looksPaywalled('', 'A short story with no markers at all.'), false);
	assert.equal(looksPaywalled('<div>subscribe to continue</div>', fullText), false);

	// The Wayback toolbar is stripped before extraction.
	const snapshot =
		'<!-- BEGIN WAYBACK TOOLBAR INSERT --><div id="wm-ipp-base"><div>toolbar chrome</div></div><!-- END WAYBACK TOOLBAR INSERT -->' +
		'<article><p>First paragraph of the piece, with enough words to count as an article.</p></article>';
	const stripped = stripArchiveChrome(snapshot);
	assert.doesNotMatch(stripped, /toolbar chrome|WAYBACK TOOLBAR/);
	assert.match(stripped, /First paragraph of the piece/);
	const article = extractArticle(stripped, 'https://www.theatlantic.com/story');
	assert.match(article.text, /First paragraph of the piece/);
	assert.doesNotMatch(article.text, /toolbar chrome/);
});

test('CDX snapshot selection and the 200k text ceiling', () => {
	assert.equal(MAX_TEXT, 200_000);
	assert.equal(
		waybackCdxUrl('https://www.theatlantic.com/magazine/archive/2025/02/american-loneliness-personality-politics/681091/'),
		'https://web.archive.org/cdx/search/cdx?url=www.theatlantic.com%2Fmagazine%2Farchive%2F2025%2F02%2Famerican-loneliness-personality-politics%2F681091%2F&output=json&filter=statuscode:200&filter=mimetype:text/html&limit=-3',
	);
	assert.equal(waybackCdxUrl('not a url'), null);
	const rows = JSON.stringify([
		['urlkey', 'timestamp', 'original', 'mimetype', 'statuscode', 'digest', 'length'],
		['com,theatlantic)/story', '20250108131713', 'https://www.theatlantic.com/story/', 'text/html', '200', 'A', '1'],
		['com,theatlantic)/story', '20261104152620', 'https://www.theatlantic.com/story/', 'text/html', '200', 'B', '1'],
	]);
	assert.deepEqual(waybackSnapshotsFromCdx(rows), [
		'https://web.archive.org/web/20261104152620/https://www.theatlantic.com/story/',
		'https://web.archive.org/web/20250108131713/https://www.theatlantic.com/story/',
	]);
	assert.deepEqual(waybackSnapshotsFromCdx('not json'), []);
	assert.deepEqual(waybackSnapshotsFromCdx('[]'), []);
	assert.deepEqual(waybackSnapshotsFromCdx(JSON.stringify([['timestamp', 'original'], ['bad', 'https://e/']])), []);

	// Captured challenge pages are rejected even when they answer 200.
	assert.equal(looksBlocked('', 'We are just confirming your site connection is secure.', 'Please hold a moment… – The Atlantic'), true);
	assert.equal(looksBlocked('', 'Checking if the site connection is secure. Enable cookies.', 'Example'), true);

	// Long articles keep up to 200k characters instead of cutting at 60k.
	const longHtml = `<html><head><meta property="og:title" content="Long Read"></head><body><article><p>${'word '.repeat(45_000)}</p></article></body></html>`;
	const long = extractArticle(longHtml, 'https://example.com/long');
	assert.equal(long.text.length, 200_000);
});

test('Substack JavaScript shells are read from the preloads JSON island', () => {
	const bodyHtml = '<p>First paragraph of the post, long enough to stand on its own.</p><p>Second paragraph carries the argument forward to a proper conclusion.</p>';
	const shell = (post, pub = { name: 'Eleutherius' }) =>
		`<html><head><title>Eleutherius | Substack</title></head><body><div id="app">Eleutherius Subscribe Sign in © 2026 Eleutherius · Privacy ∙ Terms</div>` +
		`<script nonce="x" id="preloads-json" type="application/json">${JSON.stringify({ post, pub })}</script>` +
		`<script>window._preloads = JSON.parse(document.querySelector('script#preloads-json').textContent)</script></body></html>`;
	const url = 'https://junkerjorgai.substack.com/p/1c2af182-a189-4695-b0dc-c51ab72885a9';

	const free = extractArticle(shell({ title: 'The Hope, Cope, and Doom', audience: 'everyone', body_html: bodyHtml }), url);
	assert.equal(free.title, 'The Hope, Cope, and Doom');
	assert.equal(free.publication, 'Eleutherius');
	assert.match(free.text, /First paragraph of the post/);
	assert.match(free.text, /proper conclusion/);
	assert.doesNotMatch(free.text, /Privacy ∙ Terms|Subscribe Sign in/);
	assert.ok(!free.paywalled);

	const paid = extractArticle(shell({ title: 'Paid Post', audience: 'only_paid', body_html: bodyHtml }), url);
	assert.equal(paid.paywalled, true);
	assert.match(paid.text, /First paragraph of the post/);

	// Malformed or post-less islands fall back to the DOM extraction.
	assert.equal(substackPost('<html><body>no island here</body></html>'), null);
	assert.equal(substackPost(shell({ title: 'x' })), null);
	const broken = `<html><body><article><p>${'Real DOM article text that is long enough to extract. '.repeat(3)}</p></article><script id="preloads-json" type="application/json">{not json</script></body></html>`;
	assert.equal(substackPost(broken), null);
	const dom = extractArticle(broken, url);
	assert.match(dom.text, /Real DOM article text/);

	// Entities in the title decode, and a missing pub name falls back to the host.
	const encoded = extractArticle(shell({ title: 'Hope &amp; Cope', audience: 'everyone', body_html: bodyHtml }, {}), url);
	assert.equal(encoded.title, 'Hope & Cope');
	assert.equal(encoded.publication, 'junkerjorgai.substack.com');
});

test('refreshArticle heals a bad copy but never degrades a good one', () => {
	const prev = { id: 'r1', url: 'https://e.com/a', title: 'Footer Junk', publication: 'e.com', text: '© 2026 Example · Privacy', addedAt: 10 };
	const fresh = { id: 'r1', url: 'https://e.com/a', title: 'Real Title', publication: 'Example', text: 'The full article body, much longer than the footer.', addedAt: 0 };
	const healed = refreshArticle(prev, fresh, 99);
	assert.equal(healed.id, 'r1');
	assert.equal(healed.title, 'Real Title');
	assert.equal(healed.publication, 'Example');
	assert.equal(healed.text, fresh.text);
	assert.equal(healed.addedAt, 99);

	// A shorter re-extraction (a new teaser) keeps the saved body.
	const good = { ...prev, title: 'Real Title', text: 'The full article body that was already saved in full.' };
	const teaser = { ...fresh, text: 'Subscribe to continue.' };
	const kept = refreshArticle(good, teaser, 100);
	assert.equal(kept.text, good.text);
	assert.equal(kept.addedAt, 100);

	// Equal length takes the fresh copy; blank fresh fields keep the old ones.
	const equal = refreshArticle(good, { ...fresh, text: 'x'.repeat(good.text.length), title: '', publication: '' }, 101);
	assert.equal(equal.text.length, good.text.length);
	assert.equal(equal.title, 'Real Title');
	assert.equal(equal.publication, good.publication);

	// No previous row: the fresh article is stamped and returned.
	const first = refreshArticle(null, fresh, 102);
	assert.equal(first.text, fresh.text);
	assert.equal(first.addedAt, 102);
});
