import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import worker, { safeYahooSymbol, weatherCoords, withPwaHeaders } from '../src/index.ts';

async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function d1(db: DatabaseSync): D1Database {
	return {
		prepare(sql: string) {
			return {
				bind(...args: unknown[]) {
					return {
						async first() {
							return db.prepare(sql).get(...(args as never[])) ?? null;
						},
						async run() {
							const info = db.prepare(sql).run(...(args as never[]));
							return { success: true, meta: { changes: Number(info.changes ?? 0) } };
						},
					};
				},
			};
		},
	} as unknown as D1Database;
}

function makeCtx() {
	const pending: Promise<unknown>[] = [];
	const ctx = {
		waitUntil(p: Promise<unknown>) {
			pending.push(p);
		},
		passThroughOnException() {},
	} as unknown as ExecutionContext;
	return { ctx, pending };
}

const dummyAssets = {
	fetch: async () => new Response('<html><body>ok</body></html>', { headers: { 'content-type': 'text/html' } }),
};

test('weatherCoords rejects empty strings and weather endpoints return 400 when lat/lon are omitted', async () => {
	assert.equal(weatherCoords('', ''), null);
	assert.equal(weatherCoords('   ', '10'), null);
	assert.equal(weatherCoords('10', ''), null);
	assert.deepEqual(weatherCoords('0', '0'), { lat: 0, lon: 0 });
	assert.deepEqual(weatherCoords('43.45', '-80.49'), { lat: 43.45, lon: -80.49 });

	const { ctx } = makeCtx();
	const env = { ASSETS: dummyAssets };
	const fRes = await worker.fetch(new Request('https://builder.cdr.xyz/api/weather/forecast'), env, ctx);
	assert.equal(fRes.status, 400);
	const aRes = await worker.fetch(new Request('https://builder.cdr.xyz/api/weather/air?lat=&lon='), env, ctx);
	assert.equal(aRes.status, 400);
});

test('Yahoo symbol validation rejects path traversal and slashes while keeping valid tickers', async () => {
	assert.equal(safeYahooSymbol('AAPL'), 'AAPL');
	assert.equal(safeYahooSymbol('brk-b'), 'BRK-B');
	assert.equal(safeYahooSymbol('SHOP.TO'), 'SHOP.TO');
	assert.equal(safeYahooSymbol('^GSPC'), '^GSPC');
	assert.equal(safeYahooSymbol('CL=F'), 'CL=F');
	assert.equal(safeYahooSymbol('../secret'), '');
	assert.equal(safeYahooSymbol('AA/BB'), '');
	assert.equal(safeYahooSymbol('AA\\BB'), '');
	assert.equal(safeYahooSymbol('AA..BB'), '');

	const { ctx } = makeCtx();
	const env = { ASSETS: dummyAssets };
	for (const bad of ['../etc', 'A/B', 'A\\B', 'A..B']) {
		const cRes = await worker.fetch(
			new Request(`https://builder.cdr.xyz/api/yahoo/chart?symbol=${encodeURIComponent(bad)}`),
			env,
			ctx,
		);
		assert.equal(cRes.status, 400, `chart should reject ${bad}`);
		const tRes = await worker.fetch(
			new Request(`https://builder.cdr.xyz/api/yahoo/timeseries?symbol=${encodeURIComponent(bad)}`),
			env,
			ctx,
		);
		assert.equal(tRes.status, 400, `timeseries should reject ${bad}`);
	}
});

test('requireUserAndLimit fails closed with 503 when DB is missing', async () => {
	const { ctx } = makeCtx();
	const env = { ASSETS: dummyAssets };
	for (const [method, path] of [
		['POST', '/api/ai/chat'],
		['POST', '/api/s3/get'],
		['POST', '/api/s3/put'],
		['GET', '/api/articles?url=https%3A%2F%2Fexample.com%2Fpost'],
		['GET', '/api/read?url=https%3A%2F%2Fexample.com%2Fpost'],
		['GET', '/api/feed?url=https%3A%2F%2Ffeeds.example%2Frss.xml'],
	] as const) {
		const res = await worker.fetch(
			new Request(`https://builder.cdr.xyz${path}`, {
				method,
				headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
				body: method === 'POST' ? '{}' : undefined,
			}),
			env,
			ctx,
		);
		assert.equal(res.status, 503, `${path} should fail closed with 503 without DB`);
	}
});

test('cost and arbitrary-proxy endpoints require authentication while weather/stocks remain public with rate limits', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = { ASSETS: dummyAssets, DB: d1(db) };
	const { ctx } = makeCtx();

	for (const [method, path] of [
		['GET', '/api/articles?url=https%3A%2F%2Fexample.com%2Fpost'],
		['GET', '/api/read?url=https%3A%2F%2Fexample.com%2Fpost'],
		['GET', '/api/feed?url=https%3A%2F%2Ffeeds.example%2Frss.xml'],
		['POST', '/api/ai/chat'],
		['POST', '/api/ai/speech'],
		['POST', '/api/ai/refresh'],
		['POST', '/api/ai/hermes/probe'],
		['POST', '/api/s3/get'],
		['POST', '/api/s3/put'],
		['GET', '/api/articles/audio?id=r0123456789abcdef&hash=0123456789abcdef&voice=leo'],
		['POST', '/api/articles/audio'],
		['GET', '/api/videos/resolve?id=dQw4w9WgXcQ'],
		['GET', '/api/videos/search?q=test'],
	] as const) {
		const res = await worker.fetch(
			new Request(`https://builder.cdr.xyz${path}`, {
				method,
				headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
				body: method === 'POST' ? '{}' : undefined,
			}),
			env,
			ctx,
		);
		assert.equal(res.status, 401, `${method} ${path} should return 401 when signed out`);
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(res.headers.get('x-frame-options'), 'DENY');
	}

	// Cross-site browser requests to /api/* are rejected.
	const crossSite = await worker.fetch(
		new Request('https://builder.cdr.xyz/api/weather/search?q=waterloo', {
			headers: { 'sec-fetch-site': 'cross-site' },
		}),
		env,
		ctx,
	);
	assert.equal(crossSite.status, 403);

	// Weather proxy remains public and enforces per-minute IP rate limit (30/min).
	const origFetch = globalThis.fetch;
	globalThis.fetch = (async () =>
		new Response(JSON.stringify({ results: [] }), {
			status: 200,
			headers: { 'content-type': 'application/json' },
		})) as typeof fetch;
	try {
		for (let i = 0; i < 30; i++) {
			const ok = await worker.fetch(
				new Request('https://builder.cdr.xyz/api/weather/search?q=waterloo', {
					headers: { 'cf-connecting-ip': '198.51.100.42' },
				}),
				env,
				ctx,
			);
			assert.equal(ok.status, 200);
		}
		const limited = await worker.fetch(
			new Request('https://builder.cdr.xyz/api/weather/search?q=waterloo', {
				headers: { 'cf-connecting-ip': '198.51.100.42' },
			}),
			env,
			ctx,
		);
		assert.equal(limited.status, 429);
		assert.ok(Number(limited.headers.get('retry-after')) >= 1);

		// Signed-in users get higher per-user limits on Yahoo & weather endpoints even from the same IP.
		const token = 'signed-in-token-123';
		const tokenHash = await sha256Hex(token);
		db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-rate', 'u@b.co', 'h')").run();
		db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, 'u-rate', datetime('now', '+1 day'))").run(tokenHash);
		for (let i = 0; i < 75; i++) {
			const res = await worker.fetch(
				new Request('https://builder.cdr.xyz/api/yahoo/chart?symbol=AAPL&range=1d&interval=1d', {
					headers: {
						'cf-connecting-ip': '198.51.100.42',
						authorization: `Bearer ${token}`,
					},
				}),
				env,
				ctx,
			);
			assert.equal(res.status, 200, `signed-in yahoo call #${i + 1} should not hit anonymous 60/min cap`);
		}
		const weatherAuthed = await worker.fetch(
			new Request('https://builder.cdr.xyz/api/weather/search?q=waterloo', {
				headers: {
					'cf-connecting-ip': '198.51.100.42',
					authorization: `Bearer ${token}`,
				},
			}),
			env,
			ctx,
		);
		assert.equal(weatherAuthed.status, 200);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('withPwaHeaders adds required security headers and CSP', async () => {
	const res = withPwaHeaders(new Response('ok'));
	assert.equal(res.headers.get('cache-control'), 'no-cache');
	assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
	assert.equal(res.headers.get('x-frame-options'), 'DENY');
	assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
	assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
	const csp = res.headers.get('content-security-policy') || '';
	assert.match(csp, /default-src 'self'/);
	assert.match(csp, /script-src 'self'/);
	assert.match(csp, /frame-ancestors 'none'/);
	assert.match(csp, /object-src 'none'/);

	const { ctx } = makeCtx();
	const page = await worker.fetch(new Request('https://builder.cdr.xyz/'), { ASSETS: dummyAssets }, ctx);
	assert.equal(page.headers.get('x-frame-options'), 'DENY');
	assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
});

test('s3Get and s3Put return explicit 400 and 413 instead of throwing 502', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const token = 's3-tok';
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 's3@b.co', 'x');
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
		await sha256Hex(token),
		'u1',
	);
	const env = { ASSETS: dummyAssets, DB: d1(db) };
	const { ctx } = makeCtx();

	const missingCreds = await worker.fetch(
		new Request('https://builder.cdr.xyz/api/s3/get', {
			method: 'POST',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify({ endpoint: 'https://s3.example.com' }),
		}),
		env,
		ctx,
	);
	assert.equal(missingCreds.status, 400);

	const oversizedPut = await worker.fetch(
		new Request('https://builder.cdr.xyz/api/s3/put', {
			method: 'POST',
			headers: {
				authorization: `Bearer ${token}`,
				'content-type': 'application/json',
				'content-length': String(10_000_000),
			},
			body: JSON.stringify({
				endpoint: 'https://s3.example.com',
				bucket: 'b',
				accessKey: 'a',
				secretKey: 's',
				bodyB64: 'AA==',
			}),
		}),
		env,
		ctx,
	);
	assert.equal(oversizedPut.status, 413);
});

test('handleApi catch-all sanitizes unexpected internal errors', async () => {
	const brokenDb = {
		prepare() {
			throw new Error('SQLITE_CORRUPT: internal table layout leaked');
		},
	} as unknown as D1Database;
	const { ctx } = makeCtx();
	const res = await worker.fetch(
		new Request('https://builder.cdr.xyz/api/auth/me', {
			headers: { authorization: 'Bearer some-token' },
		}),
		{ ASSETS: dummyAssets, DB: brokenDb },
		ctx,
	);
	assert.equal(res.status, 502);
	const body = (await res.json()) as { error: string };
	assert.equal(body.error, 'Upstream request failed');
	assert.doesNotMatch(body.error, /SQLITE/i);
});

test('scheduled cron cleans up expired sessions, refresh tokens, stale rate limits, and old audit logs', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'a@b.co', 'x');
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('old-s', 'u1', datetime('now', '-1 hour'))").run();
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('new-s', 'u1', datetime('now', '+1 day'))").run();
	db.prepare("INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES ('old-r', 'u1', datetime('now', '-1 hour'))").run();
	db.prepare("INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES ('new-r', 'u1', datetime('now', '+1 day'))").run();
	db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES ('old-k', 5, datetime('now', '-25 hours'))").run();
	db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES ('new-k', 2, datetime('now', '-1 hour'))").run();
	db.prepare("INSERT INTO audit_log (id, actor_id, action, created_at) VALUES ('old-a', 'u1', 'auth.login', datetime('now', '-91 days'))").run();
	db.prepare("INSERT INTO audit_log (id, actor_id, action, created_at) VALUES ('new-a', 'u1', 'auth.login', datetime('now', '-1 day'))").run();

	const { ctx, pending } = makeCtx();
	await worker.scheduled({} as ScheduledController, { ASSETS: dummyAssets, DB: d1(db) }, ctx);
	await Promise.all(pending);

	assert.equal((db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 1);
	assert.equal((db.prepare('SELECT COUNT(*) AS n FROM refresh_tokens').get() as { n: number }).n, 1);
	assert.equal((db.prepare('SELECT COUNT(*) AS n FROM rate_limits').get() as { n: number }).n, 1);
	assert.equal((db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n, 1);
});

test('/api/feed trims oversized RSS feeds instead of failing with 413, and still rejects oversized non-feeds', async () => {
	const { MAX_FEED_BYTES } = await import('../src/safe.ts');
	const origFetch = globalThis.fetch;
	const header = '<?xml version="1.0"?><rss version="2.0"><channel><title>Big Show</title>';
	const item =
		'<item><title>Episode</title><guid>g</guid>' +
		'<enclosure url="https://cdn.example/e.mp3" type="audio/mpeg"/>' +
		`<description>${'x'.repeat(8000)}</description></item>`;
	const count = Math.ceil((MAX_FEED_BYTES + 200_000) / item.length);
	const oversizedXml = `${header}${item.repeat(count)}</channel></rss>`;
	const oversizedJunk = '0'.repeat(MAX_FEED_BYTES + 200_000);

	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
		if (url.includes('big-rss.xml')) {
			return new Response(oversizedXml, {
				status: 200,
				headers: { 'content-length': String(oversizedXml.length), 'content-type': 'application/xml' },
			});
		}
		return new Response(oversizedJunk, {
			status: 200,
			headers: { 'content-length': String(oversizedJunk.length), 'content-type': 'application/octet-stream' },
		});
	}) as typeof fetch;

	try {
		const db = new DatabaseSync(':memory:');
		db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
		const token = 'feed-tok';
		db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'feed@b.co', 'x');
		db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
			await sha256Hex(token),
			'u1',
		);
		const env = { ASSETS: { fetch: async () => new Response('ok') }, DB: d1(db) };
		const ctx = { waitUntil() {} } as unknown as ExecutionContext;

		const okRes = await worker.fetch(
			new Request('https://builder.cdr.xyz/api/feed?url=https%3A%2F%2Ffeeds.example%2Fbig-rss.xml', {
				headers: { origin: 'https://builder.cdr.xyz', authorization: `Bearer ${token}` },
			}),
			env,
			ctx,
		);
		assert.equal(okRes.status, 200);
		assert.equal(okRes.headers.get('x-feed-truncated'), '1');
		const body = await okRes.text();
		assert.match(body, /<title>Big Show<\/title>/);
		assert.match(body, /<\/item>\n<\/channel>\n<\/rss>$/);

		const badRes = await worker.fetch(
			new Request('https://builder.cdr.xyz/api/feed?url=https%3A%2F%2Ffeeds.example%2Fbig-blob.bin', {
				headers: { origin: 'https://builder.cdr.xyz', authorization: `Bearer ${token}` },
			}),
			env,
			ctx,
		);
		assert.equal(badRes.status, 413);
	} finally {
		globalThis.fetch = origFetch;
	}
});

async function makeAuthedEnv(token = 'test-session-tok') {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'test@b.co', 'x');
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
		await sha256Hex(token),
		'u1',
	);
	return { env: { ASSETS: { fetch: async () => new Response('ok') }, DB: d1(db) }, token };
}

test('articles fall back to the social crawler and the Wayback Machine when blocked or paywalled', async () => {
	const origFetch = globalThis.fetch;
	const { env, token } = await makeAuthedEnv('art-tok-1');
	const ctx = { waitUntil() {} } as unknown as ExecutionContext;
	const page = 'https://www.example.com/story';
	const lookup = `https://web.archive.org/web/2/${page}`;
	const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent('www.example.com/story')}&output=json&filter=statuscode:200&filter=mimetype:text/html&limit=-3`;
	const snapshot = `https://web.archive.org/web/20260101000000/${page}`;
	const fullHtml =
		'<!doctype html><html><head><meta property="og:title" content="Full Story">' +
		'<meta property="og:site_name" content="Example"></head><body><article><p>' +
		'The full body of the story. '.repeat(40) +
		'</p></article></body></html>';
	const teaserHtml =
		'<!doctype html><html><head><meta property="og:title" content="Full Story"></head>' +
		'<body><article><p>A short teaser paragraph.</p><div>Subscribe to continue reading.</div></article></body></html>';
	const snapshotHtml =
		'<!doctype html><html><head><meta property="og:title" content="Full Story">' +
		'<meta property="og:site_name" content="Example"></head><body>' +
		'<!-- BEGIN WAYBACK TOOLBAR INSERT --><div id="wm-ipp-base">Wayback toolbar chrome</div><!-- END WAYBACK TOOLBAR INSERT -->' +
		'<p>' + 'The full body of the story. '.repeat(40) + '</p></body></html>';
	const htmlResponse = (html: string) => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	const ask = () =>
		worker.fetch(
			new Request(`https://builder.cdr.xyz/api/articles?url=${encodeURIComponent(page)}`, {
				headers: { authorization: `Bearer ${token}` },
			}),
			env,
			ctx,
		);

	try {
		// A clean direct fetch stays a single request.
		let calls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			calls.push(String(input));
			return htmlResponse(fullHtml);
		}) as typeof fetch;
		let res = await ask();
		assert.equal(res.status, 200);
		let body = (await res.json()) as { url: string; text: string };
		assert.equal(body.url, page);
		assert.match(body.text, /The full body of the story/);
		assert.equal(calls.length, 1);

		// A 403 bot block retries with the social crawler UA.
		calls = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const ua = String((init?.headers as Record<string, string>)?.['user-agent'] || '');
			calls.push(`${ua.includes('facebookexternalhit') ? 'social' : 'plain'} ${url}`);
			if (url === page && !ua.includes('facebookexternalhit')) return new Response('blocked', { status: 403 });
			if (url === page) return htmlResponse(fullHtml);
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		res = await ask();
		assert.equal(res.status, 200);
		body = (await res.json()) as { url: string; text: string };
		assert.equal(body.url, page);
		assert.match(body.text, /The full body of the story/);
		assert.deepEqual(calls, [`plain ${page}`, `social ${page}`]);

		// A paywall teaser falls through to a Wayback snapshot, keeping the original URL.
		calls = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			calls.push(url);
			if (url === page) return htmlResponse(teaserHtml);
			if (url === lookup) {
				return new Response(null, { status: 302, headers: { location: snapshot } });
			}
			if (url === snapshot) return htmlResponse(snapshotHtml);
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		res = await ask();
		assert.equal(res.status, 200);
		body = (await res.json()) as { url: string; text: string };
		assert.equal(body.url, page);
		assert.match(body.text, /The full body of the story/);
		assert.doesNotMatch(body.text, /Wayback toolbar chrome|Subscribe to continue/);
		assert.deepEqual(calls, [page, page, cdx, lookup, snapshot]);

		// CDX picks the newest usable capture when the latest snapshot is a challenge page.
		const olderSnapshot = `https://web.archive.org/web/20250601000000/${page}`;
		const challengeHtml =
			'<!doctype html><html><head><title>Please hold a moment… – Example</title></head>' +
			'<body><p>We are just confirming your site connection is secure.</p></body></html>';
		const cdxRows = JSON.stringify([
			['urlkey', 'timestamp', 'original', 'mimetype', 'statuscode', 'digest', 'length'],
			['com,example)/story', '20250601000000', page, 'text/html', '200', 'A', '100'],
			['com,example)/story', '20260101000000', page, 'text/html', '200', 'B', '100'],
		]);
		calls = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			calls.push(url);
			if (url === page) return new Response('blocked', { status: 403 });
			if (url === cdx) return new Response(cdxRows, { status: 200, headers: { 'content-type': 'application/json' } });
			if (url === snapshot) return htmlResponse(challengeHtml);
			if (url === olderSnapshot) return htmlResponse(snapshotHtml);
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		res = await ask();
		assert.equal(res.status, 200);
		body = (await res.json()) as { url: string; text: string };
		assert.equal(body.url, page);
		assert.match(body.text, /The full body of the story/);
		assert.deepEqual(calls, [page, page, cdx, snapshot, olderSnapshot]);

		// No snapshot anywhere keeps the original block error.
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === page) return new Response('blocked', { status: 403 });
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		res = await ask();
		assert.equal(res.status, 502);
		assert.deepEqual(await res.json(), { error: 'Article HTTP 403' });

		// A Wayback page that is not a timestamped snapshot is never accepted.
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === page) return new Response('blocked', { status: 403 });
			if (url === lookup) return htmlResponse(snapshotHtml);
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		res = await ask();
		assert.equal(res.status, 502);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('articles read Substack JavaScript shells from the preloads JSON island', async () => {
	const origFetch = globalThis.fetch;
	const { env, token } = await makeAuthedEnv('art-tok-2');
	const ctx = { waitUntil() {} } as unknown as ExecutionContext;
	const page = 'https://example.substack.com/p/some-post';
	const bodyHtml =
		'<p>First paragraph of the post, long enough to stand on its own.</p>' +
		'<p>Second paragraph carries the argument forward to a proper conclusion.</p>';
	const shell = (audience: string) =>
		'<!doctype html><html><head><title>Example | Substack</title></head>' +
		'<body><div id="app">Example Subscribe Sign in © 2026 Example · Privacy ∙ Terms</div>' +
		`<script id="preloads-json" type="application/json">${JSON.stringify({
			post: { title: 'The Post', audience, body_html: bodyHtml },
			pub: { name: 'Example' },
		})}</script></body></html>`;
	const htmlResponse = (html: string) => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	const ask = () =>
		worker.fetch(
			new Request(`https://builder.cdr.xyz/api/articles?url=${encodeURIComponent(page)}`, {
				headers: { authorization: `Bearer ${token}` },
			}),
			env,
			ctx,
		);
	try {
		let calls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			calls.push(String(input));
			if (String(input) === page) return htmlResponse(shell('everyone'));
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		let res = await ask();
		assert.equal(res.status, 200);
		let body = (await res.json()) as { url: string; title: string; publication: string; text: string };
		assert.equal(body.url, page);
		assert.equal(body.title, 'The Post');
		assert.equal(body.publication, 'Example');
		assert.match(body.text, /proper conclusion/);
		assert.doesNotMatch(body.text, /Privacy ∙ Terms/);
		assert.deepEqual(calls, [page]);

		// A paid-audience shell is a teaser: the chain keeps looking, then keeps the preview.
		calls = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			calls.push(String(input));
			if (String(input) === page) return htmlResponse(shell('only_paid'));
			return new Response('not found', { status: 404 });
		}) as typeof fetch;
		res = await ask();
		assert.equal(res.status, 200);
		body = (await res.json()) as { url: string; title: string; publication: string; text: string };
		assert.equal(body.title, 'The Post');
		assert.match(body.text, /First paragraph of the post/);
		assert.ok(calls.length > 1);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('articles try site strategies and AMP copies before archives', async () => {
	const origFetch = globalThis.fetch;
	const { env, token } = await makeAuthedEnv('art-tok-3');
	const ctx = { waitUntil() {} } as unknown as ExecutionContext;
	const fullHtml =
		'<!doctype html><html><head><meta property="og:title" content="Full Story">' +
		'<meta property="og:site_name" content="Example"></head><body><article><p>' +
		'The full body of the story. '.repeat(40) +
		'</p></article></body></html>';
	const teaserHtml =
		'<!doctype html><html><head><meta property="og:title" content="Full Story"></head>' +
		'<body><article><p>A short teaser paragraph.</p><div>Subscribe to continue reading.</div></article></body></html>';
	const htmlResponse = (html: string) => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	const ask = (page: string) =>
		worker.fetch(
			new Request(`https://builder.cdr.xyz/api/articles?url=${encodeURIComponent(page)}`, {
				headers: { authorization: `Bearer ${token}` },
			}),
			env,
			ctx,
		);
	type Call = { url: string; ua: string; referer: string };
	const recorder = (handler: (url: string, headers: Headers) => Response) => {
		const calls: Call[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const headers = new Headers(init?.headers);
			calls.push({ url: String(input), ua: headers.get('user-agent') || '', referer: headers.get('referer') || '' });
			return handler(String(input), headers);
		}) as typeof fetch;
		return calls;
	};
	try {
		// FT: direct teaser, then the Googlebot strategy attempt reads full.
		const ft = 'https://www.ft.com/content/abc';
		let calls = recorder((url, headers) => {
			if (url === ft && headers.get('user-agent')?.includes('Googlebot')) return htmlResponse(fullHtml);
			if (url === ft) return htmlResponse(teaserHtml);
			return new Response('not found', { status: 404 });
		});
		let res = await ask(ft);
		assert.equal(res.status, 200);
		assert.equal(((await res.json()) as { title: string }).title, 'Full Story');
		assert.equal(calls.length, 2);
		assert.match(calls[1].ua, /Googlebot/);

		// fd.nl: the Facebook referer strategy unlocks the page.
		const fd = 'https://fd.nl/ondernemen/x';
		calls = recorder((url, headers) => {
			if (url === fd && headers.get('referer') === 'https://www.facebook.com/') return htmlResponse(fullHtml);
			if (url === fd) return htmlResponse(teaserHtml);
			return new Response('not found', { status: 404 });
		});
		res = await ask(fd);
		assert.equal(res.status, 200);
		assert.equal(calls.length, 2);
		assert.equal(calls[1].referer, 'https://www.facebook.com/');
		assert.equal(calls[1].ua, calls[0].ua);

		// A teaser page advertising an AMP copy sends the reader there.
		const page = 'https://example.com/story';
		const amp = 'https://example.com/amp/story';
		const teaserWithAmp =
			'<!doctype html><html><head><link rel="amphtml" href="/amp/story">' +
			'<meta property="og:title" content="Full Story"></head>' +
			'<body><article><p>A short teaser paragraph.</p><div>Subscribe to continue reading.</div></article></body></html>';
		calls = recorder((url) => {
			if (url === amp) return htmlResponse(fullHtml);
			if (url === page) return htmlResponse(teaserWithAmp);
			return new Response('not found', { status: 404 });
		});
		res = await ask(page);
		assert.equal(res.status, 200);
		assert.equal(((await res.json()) as { title: string }).title, 'Full Story');
		assert.deepEqual(calls.map((c) => c.url), [page, page, amp]);

		// A long sales pitch is still a teaser: the chain keeps looking and
		// takes the Wayback copy instead of the marketing page.
		const story = 'https://example.com/long-teaser';
		const lookup = `https://web.archive.org/web/2/${story}`;
		const snapshot = `https://web.archive.org/web/20260101000000/${story}`;
		const longTeaser =
			'<!doctype html><html><head><meta property="og:title" content="Full Story"></head><body><article><p>' +
			'Subscribe to unlock this article. Then cancel anytime. '.repeat(60) +
			'</p></article></body></html>';
		calls = recorder((url) => {
			if (url === story) return htmlResponse(longTeaser);
			if (url === lookup) return new Response(null, { status: 302, headers: { location: snapshot } });
			if (url === snapshot) return htmlResponse(fullHtml);
			return new Response('not found', { status: 404 });
		});
		res = await ask(story);
		assert.equal(res.status, 200);
		const saved = (await res.json()) as { title: string; text: string };
		assert.equal(saved.title, 'Full Story');
		assert.match(saved.text, /The full body of the story/);
		assert.doesNotMatch(saved.text, /Subscribe to unlock/);
		assert.ok(calls.some((c) => c.url === snapshot));
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('POST /api/articles/extract requires auth and classifies client-fetched HTML with the shared extractor', async () => {
	const { env, token } = await makeAuthedEnv('art-extract-tok');
	const ctx = { waitUntil() {} } as unknown as ExecutionContext;
	const post = (body: unknown, authed = true) =>
		worker.fetch(
			new Request('https://builder.cdr.xyz/api/articles/extract', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					...(authed ? { authorization: `Bearer ${token}` } : {}),
				},
				body: JSON.stringify(body),
			}),
			env,
			ctx,
		);
	const full =
		'<!doctype html><html><head><meta property="og:title" content="Full Story">' +
		'<meta property="og:site_name" content="Example News">' +
		'<link rel="amphtml" href="/amp/story"></head><body><article><p>' +
		'The full body of the story. '.repeat(40) +
		'</p></article></body></html>';
	let res = await post({ url: 'https://example.com/story', html: full }, false);
	assert.equal(res.status, 401);

	res = await post({ url: 'https://example.com/story', html: full });
	assert.equal(res.status, 200);
	let body = (await res.json()) as Record<string, unknown>;
	assert.equal(body.title, 'Full Story');
	assert.equal(body.publication, 'Example News');
	assert.match(String(body.text), /The full body of the story/);
	assert.equal(body.blocked, false);
	assert.equal(body.paywalled, false);
	assert.equal(body.ampUrl, 'https://example.com/amp/story');

	// Private/loopback AMP links are filtered out so native clients are never steered to LAN hosts.
	const privateAmp =
		'<!doctype html><html><head><meta property="og:title" content="Full Story">' +
		'<link rel="amphtml" href="http://127.0.0.1/amp/story"></head><body><article><p>' +
		'The full body of the story. '.repeat(40) +
		'</p></article></body></html>';
	res = await post({ url: 'https://example.com/story', html: privateAmp });
	assert.equal(res.status, 200);
	body = (await res.json()) as Record<string, unknown>;
	assert.equal(body.ampUrl, null);

	// A long sales pitch is flagged paywalled so the client tries the next strategy.
	const teaser =
		'<!doctype html><html><head><meta property="og:title" content="Full Story"></head><body><article><p>' +
		'Subscribe to unlock this article. Then cancel anytime. '.repeat(60) +
		'</p></article></body></html>';
	res = await post({ url: 'https://example.com/story', html: teaser });
	body = (await res.json()) as Record<string, unknown>;
	assert.equal(body.paywalled, true);
	assert.equal(body.blocked, false);

	// A bot challenge is flagged blocked.
	const challenge =
		'<!doctype html><html><head><title>Client Challenge</title></head><body><article><p>' +
		'A required part of this site couldn’t load. Please check your connection, disable any ad blockers.' +
		'</p></article></body></html>';
	res = await post({ url: 'https://example.com/story', html: challenge });
	body = (await res.json()) as Record<string, unknown>;
	assert.equal(body.blocked, true);

	// JSON-LD island recovers full text from a teaser DOM.
	const ldBody = 'The complete island body. '.repeat(120);
	const ld =
		'<!doctype html><html><head><script type="application/ld+json">' +
		JSON.stringify({ '@type': 'NewsArticle', headline: 'Island', articleBody: ldBody }) +
		'</script></head><body><article><p>Subscribe to continue reading. A short teaser.</p></article></body></html>';
	res = await post({ url: 'https://example.com/story', html: ld });
	body = (await res.json()) as Record<string, unknown>;
	assert.equal(body.paywalled, false);
	assert.match(String(body.text), /The complete island body/);

	// Validation.
	res = await post({ url: 'https://example.com/story' });
	assert.equal(res.status, 400);
	res = await post({ url: 'ftp://example.com/x', html: full });
	assert.equal(res.status, 400);
	res = await post({ url: 'https://example.com/story', html: '<html><body><p>tiny</p></body></html>' });
	assert.equal(res.status, 200);
	body = (await res.json()) as Record<string, unknown>;
	assert.equal(body.text, '');
});
