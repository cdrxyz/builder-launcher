import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { SpeechHttpError, speechErrorDetail, xaiSpeechBytes } from '../src/ai.ts';
import { handleArticleAudio, refreshSpeechSession, speechAccess, synthesizeWithFallback } from '../src/article-audio.ts';
import { audioByteRange, audioIsFullRead } from '../../website/public/web/article-audio.js';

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

async function setupAuthedDb(token = 'audio-session') {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'a@b.co', 'x');
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
		await sha256Hex(token),
		'u1',
	);
	return { db: d1(db), token };
}

function fakeVault(initial: Record<string, string> = {}) {
	const store = new Map<string, Uint8Array>();
	for (const [k, v] of Object.entries(initial)) store.set(k, new TextEncoder().encode(v));
	return {
		store,
		async get(key: string, opts?: { range?: { offset?: number; length?: number; suffix?: number } }) {
			const bytes = store.get(key);
			if (!bytes) return null;
			let slice = bytes;
			let returnedRange: { offset?: number; length?: number; suffix?: number } | undefined;
			if (opts?.range) {
				if (typeof opts.range.suffix === 'number') {
					const len = Math.min(opts.range.suffix, bytes.byteLength);
					const start = bytes.byteLength - len;
					slice = bytes.subarray(start);
					returnedRange = { suffix: opts.range.suffix };
				} else if (typeof opts.range.offset === 'number') {
					const start = opts.range.offset;
					const end = typeof opts.range.length === 'number' ? Math.min(bytes.byteLength, start + opts.range.length) : bytes.byteLength;
					slice = start < bytes.byteLength ? bytes.subarray(start, end) : new Uint8Array(0);
					returnedRange = { offset: start, length: slice.byteLength };
				}
			}
			return {
				size: bytes.byteLength,
				range: returnedRange,
				body: new ReadableStream({
					start(c) {
						c.enqueue(slice);
						c.close();
					},
				}),
				async text() {
					return new TextDecoder().decode(bytes);
				},
			};
		},
		async put(key: string, val: string | ArrayBuffer | Uint8Array) {
			const bytes =
				typeof val === 'string'
					? new TextEncoder().encode(val)
					: val instanceof Uint8Array
						? val
						: new Uint8Array(val);
			store.set(key, bytes);
		},
		async list({ prefix }: { prefix: string }) {
			return {
				objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
				truncated: false,
			};
		},
	} as unknown as R2Bucket & { store: Map<string, Uint8Array> };
}

test('speechErrorDetail extracts concise JSON errors, scrubs API keys, and ignores HTML WAF pages', () => {
	assert.equal(
		speechErrorDetail(JSON.stringify({ error: 'Your team has used all available credits.' })),
		'Your team has used all available credits.',
	);
	assert.equal(
		speechErrorDetail(JSON.stringify({ error: { message: 'Missing TTS permission' } })),
		'Missing TTS permission',
	);
	assert.equal(speechErrorDetail('<!DOCTYPE html><html><body>403 Forbidden</body></html>'), '');
	assert.equal(
		speechErrorDetail(JSON.stringify({ code: 'Client specified an invalid argument', error: 'Incorrect API key provided: sk-test12345' })),
		'Incorrect API key provided: [redacted]',
	);
	assert.equal(
		speechErrorDetail(JSON.stringify({ error: 'Invalid key xai-abcDEF123456 in Authorization: Bearer tok_secret_999' })),
		'Invalid key [redacted] in Authorization: Bearer [redacted]',
	);
});

test('xaiSpeechBytes sends User-Agent and throws SpeechHttpError with parsed detail on 403', async () => {
	const origFetch = globalThis.fetch;
	let seenUa = '';
	globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		seenUa = headers.get('user-agent') || '';
		return new Response(JSON.stringify({ error: 'Credits exhausted' }), {
			status: 403,
			headers: { 'content-type': 'application/json' },
		});
	}) as typeof fetch;
	try {
		await assert.rejects(
			() => xaiSpeechBytes('Hello world', 'leo', 'bad-token'),
			(err: unknown) => {
				assert.ok(err instanceof SpeechHttpError);
				assert.equal(err.status, 403);
				assert.equal(err.message, 'Speech HTTP 403: Credits exhausted');
				return true;
			},
		);
		assert.match(seenUa, /BuilderLauncher\//);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('speechAccess falls back from dead R2 refresh token to env.XAI_REFRESH_TOKEN and then XAI_API_KEY', async () => {
	const origFetch = globalThis.fetch;
	const seenRefresh: string[] = [];
	globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
		const body = String(init?.body || '');
		const params = new URLSearchParams(body);
		const rt = params.get('refresh_token') || '';
		seenRefresh.push(rt);
		if (rt === 'dead-r2-refresh') {
			return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
		}
		if (rt === 'fresh-env-refresh') {
			return new Response(
				JSON.stringify({ access_token: 'new-access-tok', refresh_token: 'rotated-rt', expires_in: 3600 }),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			);
		}
		return new Response('unauthorized', { status: 401 });
	}) as typeof fetch;

	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'expired-access',
				refreshToken: 'dead-r2-refresh',
				expiresAtEpochMs: Date.now() - 10_000,
			}),
		});
		const tok = await speechAccess({
			DB: {} as D1Database,
			VAULT: vault,
			XAI_REFRESH_TOKEN: 'fresh-env-refresh',
			XAI_API_KEY: 'fallback-api-key',
		});
		assert.equal(tok, 'new-access-tok');
		assert.deepEqual(seenRefresh, ['dead-r2-refresh', 'fresh-env-refresh']);
		const saved = JSON.parse(new TextDecoder().decode(vault.store.get('speech-oauth/token.json')));
		assert.equal(saved.accessToken, 'new-access-tok');
		assert.equal(saved.refreshToken, 'rotated-rt');

		// When all refresh tokens fail, falls back to XAI_API_KEY.
		const tok2 = await speechAccess(
			{
				DB: {} as D1Database,
				VAULT: fakeVault({
					'speech-oauth/token.json': JSON.stringify({
						accessToken: 'cached-403-tok',
						refreshToken: 'dead-r2-refresh',
						expiresAtEpochMs: Date.now() + 3_600_000,
					}),
				}),
				XAI_API_KEY: 'fallback-api-key',
			},
			{ forceRefresh: true },
		);
		assert.equal(tok2, 'fallback-api-key');
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('synthesizeWithFallback recovers from 403 on cached OAuth via refresh, XAI_API_KEY, or caller bearer', async () => {
	const origFetch = globalThis.fetch;
	const ttsAuths: string[] = [];
	const mp3 = new Uint8Array(128).fill(0x49);

	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		if (url.includes('/oauth2/token')) {
			return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
		}
		if (url.includes('/v1/chat/completions')) {
			return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 403 });
		}
		if (url.includes('/v1/tts')) {
			const auth = headers.get('authorization') || '';
			ttsAuths.push(auth);
			if (auth === 'Bearer user-xai-key') {
				return new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
			}
			return new Response(JSON.stringify({ error: 'Forbidden for this key' }), {
				status: 403,
				headers: { 'content-type': 'application/json' },
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'stale-oauth-403',
				refreshToken: 'dead-refresh',
				expiresAtEpochMs: Date.now() + 3_600_000,
			}),
		});
		const audio = await synthesizeWithFallback(
			'A saved article paragraph for speech.',
			'leo',
			{ DB: {} as D1Database, VAULT: vault, XAI_API_KEY: 'worker-api-403' },
			'user-xai-key',
		);
		assert.equal(audio.byteLength, 128);
		assert.deepEqual(ttsAuths, ['Bearer stale-oauth-403', 'Bearer worker-api-403', 'Bearer user-xai-key']);
		// Stale R2 accessToken should be cleared so subsequent calls skip it.
		const updated = JSON.parse(new TextDecoder().decode(vault.store.get('speech-oauth/token.json')));
		assert.equal(updated.accessToken, '');
		assert.equal(updated.expiresAtEpochMs, 0);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('synthesizeWithFallback treats an xAI 400 incorrect-API-key reply as an auth failure', async () => {
	const origFetch = globalThis.fetch;
	const ttsAuths: string[] = [];
	const chatAuths: string[] = [];
	const mp3 = new Uint8Array(128).fill(0x49);

	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		if (url.includes('/oauth2/token')) {
			return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
		}
		if (url.includes('/v1/chat/completions')) {
			const auth = headers.get('authorization') || '';
			chatAuths.push(auth);
			if (auth === 'Bearer worker-api-key') {
				return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 });
			}
			return new Response(JSON.stringify({ error: 'Incorrect API key provided' }), { status: 400 });
		}
		if (url.includes('/v1/tts')) {
			const auth = headers.get('authorization') || '';
			ttsAuths.push(auth);
			if (auth === 'Bearer worker-api-key') {
				return new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
			}
			return new Response(
				JSON.stringify({
					code: 'Client specified an invalid argument',
					error: 'Incorrect API key provided: bad-key. You can obtain an API key from https://console.x.ai.',
				}),
				{ status: 400, headers: { 'content-type': 'application/json' } },
			);
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'stale-oauth-400',
				refreshToken: 'dead-refresh',
				expiresAtEpochMs: Date.now() + 3_600_000,
			}),
		});
		const audio = await synthesizeWithFallback(
			'A saved article paragraph for speech.',
			'leo',
			{ DB: {} as D1Database, VAULT: vault, XAI_API_KEY: 'worker-api-key' },
			'user-xai-key',
		);
		assert.equal(audio.byteLength, 128);
		assert.deepEqual(ttsAuths, ['Bearer stale-oauth-400', 'Bearer worker-api-key']);
		// The failed bearer must not leave uncleaned text cached for the working bearer.
		assert.deepEqual(chatAuths, ['Bearer stale-oauth-400', 'Bearer worker-api-key']);
		const updated = JSON.parse(new TextDecoder().decode(vault.store.get('speech-oauth/token.json')));
		assert.equal(updated.accessToken, '');
		assert.equal(updated.expiresAtEpochMs, 0);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('synthesizeWithFallback clears a refreshed OAuth token that xAI rejects', async () => {
	const origFetch = globalThis.fetch;
	const ttsAuths: string[] = [];
	let refreshCalls = 0;
	const mp3 = new Uint8Array(128).fill(0x49);

	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		if (url.includes('/oauth2/token')) {
			refreshCalls += 1;
			return new Response(
				JSON.stringify({ access_token: 'fresh-bad-oauth', refresh_token: 'rotated-refresh', expires_in: 3600 }),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			);
		}
		if (url.includes('/v1/chat/completions')) {
			return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 });
		}
		if (url.includes('/v1/tts')) {
			const auth = headers.get('authorization') || '';
			ttsAuths.push(auth);
			if (auth === 'Bearer worker-api-key') {
				return new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
			}
			return new Response(JSON.stringify({ error: 'Incorrect API key provided' }), {
				status: 400,
				headers: { 'content-type': 'application/json' },
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'stale-oauth',
				refreshToken: 'good-refresh',
				expiresAtEpochMs: Date.now() + 3_600_000,
			}),
		});
		const audio = await synthesizeWithFallback(
			'A saved article paragraph for speech.',
			'leo',
			{ DB: {} as D1Database, VAULT: vault, XAI_API_KEY: 'worker-api-key' },
			'user-xai-key',
		);
		assert.equal(audio.byteLength, 128);
		assert.deepEqual(ttsAuths, ['Bearer stale-oauth', 'Bearer fresh-bad-oauth', 'Bearer worker-api-key']);
		assert.equal(refreshCalls, 1);
		const updated = JSON.parse(new TextDecoder().decode(vault.store.get('speech-oauth/token.json')));
		assert.equal(updated.accessToken, '');
		assert.equal(updated.expiresAtEpochMs, 0);
		assert.equal(updated.refreshToken, 'rotated-refresh');
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('synthesizeWithFallback does not retry a non-auth 400', async () => {
	const origFetch = globalThis.fetch;
	const ttsAuths: string[] = [];

	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		if (url.includes('/v1/chat/completions')) {
			return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 });
		}
		if (url.includes('/v1/tts')) {
			ttsAuths.push(headers.get('authorization') || '');
			return new Response(JSON.stringify({ error: 'Text is too long for this voice' }), {
				status: 400,
				headers: { 'content-type': 'application/json' },
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'cached-oauth',
				refreshToken: 'refresh',
				expiresAtEpochMs: Date.now() + 3_600_000,
			}),
		});
		await assert.rejects(
			() =>
				synthesizeWithFallback(
					'A saved article paragraph for speech.',
					'leo',
					{ DB: {} as D1Database, VAULT: vault, XAI_API_KEY: 'worker-api-key' },
					'user-xai-key',
				),
			(err: unknown) => {
				assert.ok(err instanceof SpeechHttpError);
				assert.equal(err.status, 400);
				assert.match(err.message, /Text is too long/);
				return true;
			},
		);
		assert.deepEqual(ttsAuths, ['Bearer cached-oauth']);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('speechAccess tries a refresh token even when R2 and env match', async () => {
	const origFetch = globalThis.fetch;
	let refreshCalls = 0;
	globalThis.fetch = (async () => {
		refreshCalls += 1;
		return new Response(
			JSON.stringify({ access_token: 'deduped-access', refresh_token: 'deduped-refresh', expires_in: 21600 }),
			{ status: 200, headers: { 'content-type': 'application/json' } },
		);
	}) as typeof fetch;
	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'expired',
				refreshToken: 'same-refresh',
				expiresAtEpochMs: Date.now() - 60_000,
			}),
		});
		const token = await speechAccess({ VAULT: vault, XAI_REFRESH_TOKEN: 'same-refresh' });
		assert.equal(token, 'deduped-access');
		assert.equal(refreshCalls, 1);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('speechAccess refreshes a token inside the proactive margin', async () => {
	const origFetch = globalThis.fetch;
	let refreshCalls = 0;
	globalThis.fetch = (async () => {
		refreshCalls += 1;
		return new Response(
			JSON.stringify({ access_token: 'fresh-access', refresh_token: 'fresh-refresh', expires_in: 21600 }),
			{ status: 200, headers: { 'content-type': 'application/json' } },
		);
	}) as typeof fetch;
	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'nearly-expired',
				refreshToken: 'refresh',
				expiresAtEpochMs: Date.now() + 5 * 60_000,
			}),
		});
		const token = await speechAccess({ VAULT: vault });
		assert.equal(token, 'fresh-access');
		assert.equal(refreshCalls, 1);
		const stored = JSON.parse(new TextDecoder().decode(vault.store.get('speech-oauth/token.json')));
		assert.equal(stored.accessToken, 'fresh-access');
		assert.equal(stored.refreshToken, 'fresh-refresh');
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('speechAccess falls back to a still-valid access token when proactive refresh fails', async () => {
	const origFetch = globalThis.fetch;
	globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as typeof fetch;
	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'still-valid',
				refreshToken: 'dead-refresh',
				expiresAtEpochMs: Date.now() + 5 * 60_000,
			}),
		});
		assert.equal(await speechAccess({ VAULT: vault }), 'still-valid');
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('refreshSpeechSession stores a fresh OAuth pair for the cron', async () => {
	const origFetch = globalThis.fetch;
	let refreshCalls = 0;
	globalThis.fetch = (async () => {
		refreshCalls += 1;
		return new Response(
			JSON.stringify({ access_token: 'cron-access', refresh_token: 'cron-refresh', expires_in: 21600 }),
			{ status: 200, headers: { 'content-type': 'application/json' } },
		);
	}) as typeof fetch;
	try {
		const vault = fakeVault({
			'speech-oauth/token.json': JSON.stringify({
				accessToken: 'expired',
				refreshToken: 'old-refresh',
				expiresAtEpochMs: Date.now() - 60_000,
			}),
		});
		assert.equal(await refreshSpeechSession({ VAULT: vault }), true);
		assert.equal(refreshCalls, 1);
		const stored = JSON.parse(new TextDecoder().decode(vault.store.get('speech-oauth/token.json')));
		assert.equal(stored.accessToken, 'cron-access');
		assert.equal(stored.refreshToken, 'cron-refresh');
		assert.ok(stored.expiresAtEpochMs > Date.now() + 60_000);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('storeAudio rejects missing/empty index with 400 and oversized Content-Length with 413', async () => {
	const { db, token } = await setupAuthedDb();
	const vault = fakeVault();
	const mp3 = new Uint8Array(128).fill(0x49);
	const base = 'https://builder.cdr.xyz/api/articles/audio?id=r0123456789abcdef&hash=0123456789abcdef&voice=leo';

	for (const suffix of ['', '&index=', '&index=abc']) {
		const req = new Request(`${base}${suffix}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'audio/mpeg' },
			body: mp3,
		});
		const res = await handleArticleAudio(req, new URL(req.url), { DB: db, VAULT: vault });
		assert.equal(res?.status, 400, `expected 400 for suffix ${suffix}`);
	}

	const oversized = new Request(`${base}&index=0`, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${token}`,
			'content-type': 'audio/mpeg',
			'content-length': String(40_000_000),
		},
		body: mp3,
	});
	const res413 = await handleArticleAudio(oversized, new URL(oversized.url), { DB: db, VAULT: vault });
	assert.equal(res413?.status, 413);
	assert.equal(vault.store.size, 0);
});

test('audioByteRange supports suffix ranges and getAudio returns 206 for suffix and 416 for unsatisfiable ranges', async () => {
	assert.deepEqual(audioByteRange('bytes=-500'), { suffix: 500 });
	assert.equal(audioByteRange('bytes=-0'), null);
	assert.equal(audioIsFullRead('bytes=-500'), false);

	const { db, token } = await setupAuthedDb();
	const vault = fakeVault();
	const mp3 = new Uint8Array(1000).fill(0x55);
	await vault.put('speech/u1/r0123456789abcdef/leo/0123456789abcdef/0.mp3', mp3);
	const urlStr = 'https://builder.cdr.xyz/api/articles/audio?id=r0123456789abcdef&hash=0123456789abcdef&voice=leo&index=0';

	const suffixReq = new Request(urlStr, {
		headers: { authorization: `Bearer ${token}`, Range: 'bytes=-200' },
	});
	const suffixRes = await handleArticleAudio(suffixReq, new URL(urlStr), { DB: db, VAULT: vault });
	assert.equal(suffixRes?.status, 206);
	assert.equal(suffixRes?.headers.get('content-range'), 'bytes 800-999/1000');
	assert.equal((await suffixRes!.arrayBuffer()).byteLength, 200);

	const oobReq = new Request(urlStr, {
		headers: { authorization: `Bearer ${token}`, Range: 'bytes=5000-' },
	});
	const oobRes = await handleArticleAudio(oobReq, new URL(urlStr), { DB: db, VAULT: vault });
	assert.equal(oobRes?.status, 416);
	assert.equal(oobRes?.headers.get('content-range'), 'bytes */1000');
	assert.equal(oobRes?.headers.get('cache-control'), 'no-store');

	const badSyntaxReq = new Request(urlStr, {
		headers: { authorization: `Bearer ${token}`, Range: 'bytes=900-100' },
	});
	const badSyntaxRes = await handleArticleAudio(badSyntaxReq, new URL(urlStr), { DB: db, VAULT: vault });
	assert.equal(badSyntaxRes?.status, 416);
	assert.equal(badSyntaxRes?.headers.get('content-range'), 'bytes */1000');
});

test('putAudio returns cache-control: no-store even when already ready', async () => {
	const { db, token } = await setupAuthedDb();
	const vault = fakeVault();
	const text = 'Short spoken text.';
	const req = new Request('https://builder.cdr.xyz/api/articles/audio', {
		method: 'POST',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify({ id: 'r0123456789abcdef', text: '   ', voice: 'leo' }),
	});
	const res = await handleArticleAudio(req, new URL(req.url), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
	assert.equal(res?.status, 200);
	assert.equal(res?.headers.get('cache-control'), 'no-store');
	assert.ok(text.length > 0);
});

test('putAudio chains long article text up to the 200k ceiling and rejects beyond it', async () => {
	const { db, token } = await setupAuthedDb();
	const vault = fakeVault();
	const origFetch = globalThis.fetch;
	const longText = 'The quick brown fox jumps over the lazy dog. '.repeat(4500).slice(0, 114_000);
	globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
		const body = String(init?.body || '');
		if (body.includes('Prepare article text')) {
			return new Response(longText, { status: 200, headers: { 'content-type': 'text/plain' } });
		}
		return new Response(new Uint8Array(128), {
			status: 200,
			headers: { 'content-type': 'audio/mpeg' },
		});
	}) as typeof fetch;
	try {
		const post = (text: string, index?: number) =>
			new Request('https://builder.cdr.xyz/api/articles/audio', {
				method: 'POST',
				headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
				body: JSON.stringify({ id: 'r0123456789abcdef', text, voice: 'leo', ...(index == null ? {} : { index }) }),
			});
		const okReq = post(longText, 0);
		const okRes = await handleArticleAudio(okReq, new URL(okReq.url), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
		assert.equal(okRes?.status, 200);
		const okBody = (await okRes?.json()) as { ready: boolean; total: number; hash: string; index: number };
		assert.equal(okBody.total, 2);
		assert.equal(okBody.index, 0);
		assert.equal(okBody.ready, false);
		assert.match(okBody.hash, /^[0-9a-f]{16}$/);
		// The second piece synthesizes under the same full-text hash.
		const nextReq = post(longText, 1);
		const nextRes = await handleArticleAudio(nextReq, new URL(nextReq.url), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
		assert.equal(nextRes?.status, 200);
		const nextBody = (await nextRes?.json()) as { ready: boolean; total: number; hash: string; index: number };
		assert.equal(nextBody.hash, okBody.hash);
		assert.equal(nextBody.index, 1);
		assert.equal(nextBody.ready, true);
		const tooLongReq = post(longText + 'x'.repeat(200_001 - longText.length));
		const tooLongRes = await handleArticleAudio(tooLongReq, new URL(tooLongReq.url), {
			DB: db,
			VAULT: vault,
			XAI_API_KEY: 'xai-key',
		});
		assert.equal(tooLongRes?.status, 400);
		assert.deepEqual(await tooLongRes?.json(), { error: 'Nothing to speak' });
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('putAudio skips LLM rewrite and splits long pieces into parallel TTS segments stripped of extra ID3 headers', async () => {
	const { db, token } = await setupAuthedDb();
	const vault = fakeVault();
	const origFetch = globalThis.fetch;
	const longArticle = 'A detailed paragraph about American social life and community habits. '.repeat(750);
	let llmCalls = 0;
	const ttsLengths: number[] = [];
	const makeMp3WithId3 = (tagByte: number) => {
		// 10-byte ID3v2 header (size = 4) + 4-byte ID3 body + 70-byte audio payload
		const buf = new Uint8Array(84);
		buf[0] = 0x49;
		buf[1] = 0x44;
		buf[2] = 0x33;
		buf[9] = 4;
		buf.fill(tagByte, 14);
		return buf;
	};
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('/chat/completions')) {
			llmCalls += 1;
			return new Response('{}', { status: 500 });
		}
		const payload = JSON.parse(String(init?.body || '{}')) as { text?: string };
		ttsLengths.push(String(payload.text || '').length);
		return new Response(makeMp3WithId3(0xaa + ttsLengths.length), {
			status: 200,
			headers: { 'content-type': 'audio/mpeg' },
		});
	}) as typeof fetch;
	try {
		const req = new Request('https://builder.cdr.xyz/api/articles/audio', {
			method: 'POST',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify({ id: 'r0123456789abcdef', text: longArticle, voice: 'leo', index: 0 }),
		});
		const res = await handleArticleAudio(req, new URL(req.url), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
		assert.equal(res?.status, 200);
		assert.equal(llmCalls, 0);
		assert.ok(ttsLengths.length >= 3, `expected >=3 parallel segments, got ${ttsLengths.length}`);
		assert.ok(ttsLengths.every((n) => n <= 14_000));
		const body = (await res?.json()) as { ready: boolean; hash: string };
		assert.equal(body.ready, true);
		const stored = await vault.get(`speech/u1/r0123456789abcdef/leo/${body.hash}/0.mp3`);
		assert.ok(stored);
		// Segment 0 keeps its 14-byte ID3 header (84 bytes); subsequent segments strip ID3 (70 bytes each).
		const expectedBytes = 84 + (ttsLengths.length - 1) * 70;
		assert.equal(stored.size, expectedBytes);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('putAudio force=true re-synthesizes and overwrites an already-ready clip', async () => {
	const { db, token } = await setupAuthedDb();
	const vault = fakeVault();
	const origFetch = globalThis.fetch;
	const text = 'Short essay about personal knowledge graphs and local storage.';
	let ttsCalls = 0;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.includes('/chat/completions')) {
			return Response.json({ choices: [{ message: { content: text } }] });
		}
		ttsCalls += 1;
		const bytes = new Uint8Array(128).fill(ttsCalls);
		return new Response(bytes, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
	}) as typeof fetch;
	try {
		const post = (force = false) =>
			new Request('https://builder.cdr.xyz/api/articles/audio', {
				method: 'POST',
				headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
				body: JSON.stringify({ id: 'r0123456789abcdef', text, voice: 'leo', index: 0, ...(force ? { force: true } : {}) }),
			});
		const first = await handleArticleAudio(post(false), new URL('https://builder.cdr.xyz/api/articles/audio'), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
		assert.equal(first?.status, 200);
		assert.equal(ttsCalls, 1);
		// Without force, second call skips synthesis.
		const cached = await handleArticleAudio(post(false), new URL('https://builder.cdr.xyz/api/articles/audio'), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
		assert.equal(cached?.status, 200);
		assert.equal(ttsCalls, 1);
		// With force=true, re-synthesizes and overwrites R2 object.
		const forced = await handleArticleAudio(post(true), new URL('https://builder.cdr.xyz/api/articles/audio'), { DB: db, VAULT: vault, XAI_API_KEY: 'xai-key' });
		assert.equal(forced?.status, 200);
		assert.equal(ttsCalls, 2);
		const body = (await forced?.json()) as { hash: string };
		const stored = await vault.get(`speech/u1/r0123456789abcdef/leo/${body.hash}/0.mp3`);
		assert.ok(stored);
		const arr = new Uint8Array(await new Response(stored.body).arrayBuffer());
		assert.equal(arr[0], 2);
	} finally {
		globalThis.fetch = origFetch;
	}
});
