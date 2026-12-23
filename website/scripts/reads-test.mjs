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
	parseArticleLinks,
	plainArticleText,
	resolveArticleLink,
	wordCount,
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
	siteStrategies,
	jsonLdArticle,
	ampUrl,
	GOOGLEBOT_UA,
	BINGBOT_UA,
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

test('BPC-style site strategies resolve by host and subdomain', () => {
	const ft = siteStrategies('https://www.ft.com/content/abc');
	assert.equal(ft.length, 1);
	assert.equal(ft[0].ua, GOOGLEBOT_UA);
	assert.equal(ft[0].referer, '');
	assert.equal(siteStrategies('https://wsj.com/articles/x')[0].ua, GOOGLEBOT_UA);
	assert.equal(siteStrategies('https://www.haaretz.com/news/x')[0].ua, BINGBOT_UA);
	const fd = siteStrategies('https://fd.nl/ondernemen/x');
	assert.equal(fd[0].referer, 'https://www.facebook.com/');
	assert.equal(fd[0].ua, '');
	assert.equal(siteStrategies('https://statista.com/x')[0].referer, 'https://www.google.com/');
	assert.equal(siteStrategies('https://law360.com/x')[0].referer, 'https://t.co/');
	assert.deepEqual(siteStrategies('https://example.com/story'), []);
	assert.deepEqual(siteStrategies('not a url'), []);
	// A lookalike host never inherits a strategy.
	assert.deepEqual(siteStrategies('https://notft.com/x'), []);
	assert.deepEqual(siteStrategies('https://ft.com.evil.net/x'), []);
});

test('JSON-LD articleBody islands recover full text from teaser pages', () => {
	const body = 'The complete article body. '.repeat(120);
	const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;
	const html = `<html><head><title>Teaser</title>${ld({ '@type': 'NewsArticle', headline: 'Real Headline', articleBody: body, publisher: { name: 'Example News' } })}</head><body><article><p>A short teaser paragraph.</p><div>Subscribe to continue reading.</div></article></body></html>`;
	const found = jsonLdArticle(html);
	assert.equal(found.headline, 'Real Headline');
	assert.equal(found.publisher, 'Example News');
	assert.equal(found.body, body);
	const article = extractArticle(html, 'https://example.com/story');
	assert.equal(article.text, body.trim());
	assert.equal(article.title, 'Teaser');
	assert.equal(looksPaywalled(html, article.text), false);

	// @graph and arrays are walked; the longest articleBody wins.
	const graph = ld({ '@graph': [
		{ '@type': 'WebSite', name: 'x' },
		{ '@type': 'NewsArticle', articleBody: 'short body that is still long enough to matter here.' },
		{ '@type': ['BlogPosting'], articleBody: body, headline: 'Graph Headline' },
	] });
	assert.equal(jsonLdArticle(`<html><head>${graph}</head><body></body></html>`).body, body);

	// Malformed islands and missing bodies never block DOM extraction.
	assert.equal(jsonLdArticle('<html><head><script type="application/ld+json">{broken</script></head></html>'), null);
	assert.equal(jsonLdArticle(ld({ '@type': 'NewsArticle', headline: 'no body' })), null);
	const domOnly = extractArticle(`<html><head>${ld({ '@type': 'NewsArticle', articleBody: 'tiny' })}</head><body><article><p>${'Real DOM text. '.repeat(20)}</p></article></body></html>`, 'https://example.com/x');
	assert.match(domOnly.text, /Real DOM text/);

	// Without og:title the JSON-LD headline names the article.
	const noOg = extractArticle(`<html><head>${ld({ '@type': 'NewsArticle', headline: 'Island Headline', articleBody: body })}</head><body><article><p>teaser</p></article></body></html>`, 'https://example.com/x');
	assert.equal(noOg.title, 'Island Headline');
});

test('ampUrl resolves the advertised AMP copy safely', () => {
	assert.equal(
		ampUrl('<html><head><link rel="amphtml" href="https://example.com/amp/story"></head></html>', 'https://example.com/story'),
		'https://example.com/amp/story',
	);
	assert.equal(
		ampUrl('<html><head><link rel="amphtml" href="/amp/story"></head></html>', 'https://example.com/news/story'),
		'https://example.com/amp/story',
	);
	assert.equal(ampUrl('<html><head><link rel="amphtml" href="javascript:alert(1)"></head></html>', 'https://example.com/'), null);
	assert.equal(ampUrl('<html><head><link rel="stylesheet" href="/x.css"></head></html>', 'https://example.com/'), null);
	assert.equal(ampUrl('', 'https://example.com/'), null);
});

test('a long paywall sales pitch is still a teaser', () => {
	// FT-style marketing pages run past the 250-word exemption.
	const pitch = 'The bull case for 2026\nSubscribe to unlock this article\nTry unlimited access\nOnly CA$1 for 4 weeks\n' + 'Then cancel anytime. '.repeat(90);
	assert.ok(pitch.split(/\s+/).length > 250);
	assert.equal(looksPaywalled('', pitch), true);
	// A real article that mentions subscribing mid-body is not a teaser.
	const real = 'A long reported piece about the economy. '.repeat(40) + ' Readers can subscribe to the newsletter for updates.';
	assert.equal(looksPaywalled('', real), false);
	// The opening window is bounded: a phrase deep in a long article does not flag it.
	const deep = 'Intro paragraph. '.repeat(100) + ' subscribe to continue reading ' + 'More reporting. '.repeat(40);
	assert.equal(looksPaywalled('', deep), false);
});

test('FT client-challenge and security-verification pages are blocks', () => {
	const challenge = 'A required part of this site couldn’t load. This may be due to a browser / extension, network issues, or browser settings. Please check your connection, disable any ad blockers, or try using a different browser.';
	assert.equal(looksBlocked('', challenge, 'Client Challenge'), true);
	assert.equal(looksBlocked('', challenge, ''), true);
	assert.equal(looksBlocked('', 'x'.repeat(500), 'Security verification | Financial Times'), true);
});

test('article extraction preserves public hyperlinks and aligns chunks and wordCount with plain text', () => {
	const html = `<!doctype html><html><head><title>Linked <a href="https://example.com/nope">Title</a></title></head><body><article>
		<p>See <a href="/other-post">the follow-up</a> and <a href="https://other.org/a(1)">this paper</a> for details.</p>
		<p>Ignore <a href="javascript:alert(1)">js</a>, <a href="#top">anchor</a>, <a href="http://127.0.0.1/secret">private</a>, and <a href="mailto:a@b.com">email</a>.</p>
		<p>Archived <a href="https://web.archive.org/web/20260424040514/https://news.example.com/story">snapshot</a> unwraps cleanly.</p>
	</article></body></html>`;
	const article = extractArticle(html, 'https://example.com/posts/main');
	assert.equal(article.title, 'Linked Title');
	assert.ok(article.text.includes('[the follow-up](https://example.com/other-post)'));
	assert.ok(article.text.includes('[this paper](https://other.org/a%281%29)'));
	assert.ok(article.text.includes('[snapshot](https://news.example.com/story)'));
	assert.ok(!article.text.includes('javascript:'));
	assert.ok(!article.text.includes('127.0.0.1'));
	assert.ok(!article.text.includes('mailto:'));
	assert.ok(!article.text.includes('#top'));

	const parsed = parseArticleLinks(article.text);
	assert.equal(parsed.links.length, 3);
	assert.equal(parsed.text.slice(parsed.links[0].start, parsed.links[0].end), 'the follow-up');
	assert.equal(parsed.links[0].url, 'https://example.com/other-post');
	assert.equal(parsed.text.slice(parsed.links[1].start, parsed.links[1].end), 'this paper');
	assert.equal(parsed.links[1].url, 'https://other.org/a%281%29');
	assert.equal(parsed.text.slice(parsed.links[2].start, parsed.links[2].end), 'snapshot');
	assert.equal(parsed.links[2].url, 'https://news.example.com/story');
	assert.equal(plainArticleText(article.text), parsed.text);
	assert.equal(wordCount(article.text), wordCount(parsed.text));

	const rows = chunks(article.text);
	assert.ok(rows.length >= 2);
	const firstSentence = parsed.text.slice(rows[0].start, rows[0].end);
	assert.equal(firstSentence, 'See the follow-up and this paper for details.');
	assert.ok(!firstSentence.includes('https://'));

	assert.equal(resolveArticleLink('/next', 'https://example.com/a/b'), 'https://example.com/next');
	assert.equal(resolveArticleLink('javascript:alert(1)', 'https://example.com/a'), null);
	assert.equal(resolveArticleLink('http://10.0.0.1/x', 'https://example.com/a'), null);

	// Substack preloads JSON preserves body links too.
	const subBody = '<p>Read <a href="/p/part-two">part two</a> and <a href="https://example.org/ref">reference</a> for the full argument.</p>';
	const subHtml = `<html><body><script id="preloads-json" type="application/json">${JSON.stringify({ post: { title: 'Substack Links', audience: 'everyone', body_html: subBody }, pub: { name: 'Pub' } })}</script></body></html>`;
	const sub = extractArticle(subHtml, 'https://pub.substack.com/p/part-one');
	assert.ok(sub.text.includes('[part two](https://pub.substack.com/p/part-two)'));
	assert.ok(sub.text.includes('[reference](https://example.org/ref)'));
});

test('article extraction preserves paragraph breaks and embedded images while keeping TTS plain text clean', () => {
	const html = `<!doctype html><html><head><title>Visual Essay</title></head><body><article>
		<p>First paragraph introduces the workshop layout and why the bench sits near the window.</p>
		<figure><img src="/img/bench.jpg" alt="Oak workbench by window" width="800" height="500"></figure>
		<p>Second paragraph explains the lighting choices and tool wall.</p>
		<img src="https://cdn.example.com/pixel.gif" width="1" height="1" alt="tracker">
		<img src="/icons/logo.svg" alt="logo">
		<img data-src="https://cdn.example.com/chart.png" alt="Measurement chart">
		<p>Third paragraph wraps up the build notes.</p>
	</article></body></html>`;
	const article = extractArticle(html, 'https://example.com/posts/bench');
	assert.ok(article);
	assert.ok(article.text.includes('![Oak workbench by window](https://example.com/img/bench.jpg)'));
	assert.ok(article.text.includes('![Measurement chart](https://cdn.example.com/chart.png)'));
	assert.ok(!article.text.includes('pixel.gif'));
	assert.ok(!article.text.includes('logo.svg'));

	const parsed = parseArticleLinks(article.text);
	assert.equal(parsed.images.length, 2);
	assert.equal(parsed.images[0].url, 'https://example.com/img/bench.jpg');
	assert.equal(parsed.images[0].alt, 'Oak workbench by window');
	assert.equal(parsed.images[1].url, 'https://cdn.example.com/chart.png');
	assert.ok(!parsed.text.includes('bench.jpg'));
	assert.ok(!parsed.text.includes('chart.png'));
	// Paragraph breaks survive in plain text.
	const paragraphs = parsed.text.split('\n').filter(Boolean);
	assert.equal(paragraphs.length, 3);
	assert.equal(plainArticleText(article.text), parsed.text);
	assert.equal(wordCount(article.text), wordCount(parsed.text));
	assert.ok(parsed.images[0].offset >= paragraphs[0].length);
	assert.ok(parsed.images[1].offset > parsed.images[0].offset);
});

test('article extraction ignores <main> and <article> mentions inside <style> or HTML comments', () => {
	const html = `<!doctype html><html><head>
		<title>Personal Knowledge Graph — Eighth Rank</title>
		<style>/* the citation is the first <section> in <main> — so the article ran into the entry. */ .sec{border-top:1px solid #333}</style>
		<!-- fake <article> inside comment -->
	</head><body>
		<main id="main">
			<h1>Anatomy of the Graph</h1>
			<p>Every computer ships a pair of daemons whose job is to build a local graph of your contacts and activity.</p>
			<p>In this write-up we inspect the database schema and show how the graph stays on device.</p>
		</main>
	</body></html>`;
	const article = extractArticle(html, 'https://8rank.ai/game/example');
	assert.ok(article);
	assert.ok(article.text.includes('Every computer ships a pair of daemons'));
	assert.ok(!article.text.includes('border-top:1px'));
	assert.ok(!article.text.includes('ran into the entry'));
});
