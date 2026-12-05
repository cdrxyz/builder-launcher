import assert from 'node:assert/strict';
import test from 'node:test';
import { SpeechHttpError, speechErrorDetail, xaiSpeechBytes } from '../src/ai.ts';
import { speechAccess, synthesizeWithFallback } from '../src/article-audio.ts';

function fakeVault(initial: Record<string, string> = {}) {
	const store = new Map<string, Uint8Array>();
	for (const [k, v] of Object.entries(initial)) store.set(k, new TextEncoder().encode(v));
	return {
		store,
		async get(key: string) {
			const bytes = store.get(key);
			if (!bytes) return null;
			return {
				size: bytes.byteLength,
				body: new ReadableStream({
					start(c) {
						c.enqueue(bytes);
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

test('speechErrorDetail extracts concise JSON errors and ignores HTML WAF pages', () => {
	assert.equal(
		speechErrorDetail(JSON.stringify({ error: 'Your team has used all available credits.' })),
		'Your team has used all available credits.',
	);
	assert.equal(
		speechErrorDetail(JSON.stringify({ error: { message: 'Missing TTS permission' } })),
		'Missing TTS permission',
	);
	assert.equal(speechErrorDetail('<!DOCTYPE html><html><body>403 Forbidden</body></html>'), '');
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
