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
	for (const path of ['/api/ai/chat', '/api/s3/get', '/api/s3/put']) {
		const res = await worker.fetch(
			new Request(`https://builder.cdr.xyz${path}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{}',
			}),
			env,
			ctx,
		);
		assert.equal(res.status, 503, `${path} should fail closed with 503 without DB`);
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
