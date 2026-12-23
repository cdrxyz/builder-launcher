import { currentUser, rateLimit, rateLimits } from './auth.ts';
import { jsonError, readBoundedBytes, readBoundedJson, readBoundedText } from './safe.ts';
import { SpeechHttpError, scrubSecrets, xaiSpeechBytes } from './ai.ts';
import { XAI_OAUTH, parseRefresh, speakPieces, voiceId } from '../../website/public/web/ai.js';
import { audioByteRange, audioContentRange, audioIsFullRead, acceptSpeechScript, speechBearer, speechHash, storedPieces, stripSpeechNoise } from '../../website/public/web/article-audio.js';
import { MAX_TEXT } from '../../website/public/web/reads.js';

export type SpeechEnv = { VAULT?: R2Bucket; XAI_API_KEY?: string; XAI_REFRESH_TOKEN?: string };
export type AudioEnv = SpeechEnv & { DB: D1Database };

const ARTICLE_ID = /^r[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{16}$/;
const SPEECH_UA = 'BuilderLauncher/0.1 (+https://cdr.xyz)';

const OAUTH_KEY = 'speech-oauth/token.json';
const ACCESS_REFRESH_MARGIN_MS = 30 * 60 * 1000;
let inflightSpeechRefresh: Promise<string> | null = null;

async function refreshViaSingleFlight(env: SpeechEnv, refresh: string): Promise<string> {
	if (!refresh) return '';
	if (!inflightSpeechRefresh) {
		inflightSpeechRefresh = refreshSpeechOauth(env, refresh).finally(() => {
			inflightSpeechRefresh = null;
		});
	}
	return inflightSpeechRefresh;
}

export async function speechAccess(env: SpeechEnv, opts: { forceRefresh?: boolean } = {}): Promise<string> {
	const stored = await readSpeechOauth(env.VAULT);
	const usable =
		stored && stored.accessToken && stored.expiresAtEpochMs > Date.now() + 60_000 ? stored : null;
	if (!opts.forceRefresh && usable && usable.expiresAtEpochMs > Date.now() + ACCESS_REFRESH_MARGIN_MS) {
		return usable.accessToken;
	}
	const storedRefresh = String(stored?.refreshToken || '').trim();
	const envRefresh = String(env.XAI_REFRESH_TOKEN || '').trim();
	const seenRefresh = new Set<string>();
	for (const candidate of [storedRefresh, envRefresh]) {
		if (!candidate || seenRefresh.has(candidate)) continue;
		seenRefresh.add(candidate);
		const token = await refreshViaSingleFlight(env, candidate);
		if (token) return token;
	}
	// A proactive refresh can fail while the cached access token is still valid.
	if (!opts.forceRefresh && usable) return usable.accessToken;
	return String(env.XAI_API_KEY || '').trim();
}

export async function refreshSpeechSession(env: SpeechEnv): Promise<boolean> {
	await speechAccess(env, { forceRefresh: true });
	const stored = await readSpeechOauth(env.VAULT);
	return Boolean(stored?.accessToken && stored.expiresAtEpochMs > Date.now() + 60_000);
}

async function refreshSpeechOauth(env: SpeechEnv, refresh: string): Promise<string> {
	const form = new URLSearchParams({
		grant_type: 'refresh_token',
		refresh_token: refresh,
		client_id: XAI_OAUTH.clientId,
	});
	try {
		const res = await fetch(XAI_OAUTH.tokenUrl, {
			method: 'POST',
			headers: {
				'content-type': 'application/x-www-form-urlencoded',
				accept: 'application/json',
				'user-agent': SPEECH_UA,
			},
			body: form,
			signal: AbortSignal.timeout(20_000),
		});
		const raw = (await readBoundedText(res, 64_000)) || '';
		if (res.ok) {
			const tokens = parseRefresh(raw, Date.now(), refresh) as {
				accessToken?: string;
				refreshToken?: string;
				expiresAtEpochMs?: number;
			} | null;
			if (tokens?.accessToken) {
				await writeSpeechOauth(env.VAULT, {
					accessToken: tokens.accessToken,
					refreshToken: tokens.refreshToken || refresh,
					expiresAtEpochMs: tokens.expiresAtEpochMs || Date.now() + 3_600_000,
				});
				return tokens.accessToken;
			}
		} else {
			console.log(`speech OAuth refresh failed: HTTP ${res.status}`);
		}
	} catch (err) {
		console.log('speech OAuth refresh threw', err instanceof Error ? err.message : String(err));
		// Fall back to API key.
	}
	return '';
}

type SpeechOauthRecord = { accessToken: string; refreshToken: string; expiresAtEpochMs: number };
const OAUTH_CACHE_TTL_MS = 60_000;
const oauthCache = new WeakMap<R2Bucket, { value: SpeechOauthRecord | null; expiresAt: number }>();

async function readSpeechOauth(vault?: R2Bucket): Promise<SpeechOauthRecord | null> {
	if (!vault) return null;
	const now = Date.now();
	const cached = oauthCache.get(vault);
	if (cached && cached.expiresAt > now) return cached.value;
	const obj = await vault.get(OAUTH_KEY);
	let value: SpeechOauthRecord | null = null;
	if (obj) {
		try {
			value = JSON.parse(await obj.text());
		} catch {
			value = null;
		}
	}
	oauthCache.set(vault, { value, expiresAt: now + OAUTH_CACHE_TTL_MS });
	return value;
}

async function writeSpeechOauth(vault: R2Bucket | undefined, tokens: SpeechOauthRecord) {
	if (!vault) return;
	oauthCache.delete(vault);
	await vault.put(OAUTH_KEY, JSON.stringify(tokens), { httpMetadata: { contentType: 'application/json' } });
	oauthCache.set(vault, { value: tokens, expiresAt: Date.now() + OAUTH_CACHE_TTL_MS });
}

export function speechObjectKey(userId: string, articleId: string, voice: string, hash: string, index: number): string {
	return `speech/${userId}/${articleId}/${voice}/${hash}/${index}.mp3`;
}

export async function handleArticleAudio(request: Request, url: URL, env: AudioEnv): Promise<Response | null> {
	if (url.pathname !== '/api/articles/audio') return null;
	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);
	if (!env.VAULT) return jsonError('Audio storage is not configured', 503);
	if (request.method === 'GET') {
		const limited = await rateLimit(env.DB, `speech-get:${user.id}`, 300, 60 * 60);
		if (limited) return limited;
		return getAudio(request, url, env.VAULT, user.id);
	}
	if (request.method === 'POST') {
		const type = request.headers.get('content-type') || '';
		if (type.includes('audio/') || type.includes('octet-stream')) {
			const limited = await rateLimits(env.DB, [
				{ key: `speech-store:${user.id}`, max: 60, windowSec: 60 * 60 },
				{ key: `speech-store-day:${user.id}`, max: 150, windowSec: 24 * 60 * 60 },
			]);
			if (limited) return limited;
			return storeAudio(request, url, env.VAULT, user.id);
		}
		const limited = await rateLimits(env.DB, [
			{ key: `speech-gen:${user.id}`, max: 20, windowSec: 60 * 60 },
			{ key: `speech-gen-day:${user.id}`, max: 60, windowSec: 24 * 60 * 60 },
		]);
		if (limited) return limited;
		return putAudio(request, env, user.id);
	}
	return jsonError('Method not allowed', 405);
}

async function getAudio(request: Request, url: URL, vault: R2Bucket, userId: string): Promise<Response> {
	const articleId = url.searchParams.get('id') || '';
	const hash = url.searchParams.get('hash') || '';
	const voice = voiceId(url.searchParams.get('voice') || '');
	if (!ARTICLE_ID.test(articleId) || !HASH.test(hash)) return jsonError('Article not found', 404);
	const index = url.searchParams.get('index');
	if (index == null || index === '') {
		const ready = await readyIndexes(vault, userId, articleId, voice, hash);
		return Response.json({ hash, voice, ready: [...ready].sort((a, b) => a - b) }, { headers: { 'cache-control': 'no-store' } });
	}
	const n = Number(index);
	if (!Number.isInteger(n) || n < 0 || n > 80) return jsonError('Article not found', 404);
	const rawRange = (request.headers.get('Range') || '').trim();
	const hasRangeHeader = Boolean(rawRange);
	const parsedRange = hasRangeHeader ? audioByteRange(rawRange) : null;
	const invalidRange = hasRangeHeader && !parsedRange;
	const range = parsedRange && !audioIsFullRead(rawRange) ? parsedRange : null;
	const obj = await vault.get(speechObjectKey(userId, articleId, voice, hash, n), range ? { range } : undefined);
	if (!obj) return jsonError('Not ready', 404);
	const size = Number(obj.size || 0);
	const unsatisfiable =
		invalidRange ||
		(hasRangeHeader && size <= 0) ||
		(range != null && typeof range.offset === 'number' && range.offset >= size);
	if (unsatisfiable) {
		try { await obj.body?.cancel(); } catch { /* ignore */ }
		return new Response(null, {
			status: 416,
			headers: {
				'content-range': `bytes */${size}`,
				'cache-control': 'no-store',
			},
		});
	}
	const headers = new Headers({
		'content-type': 'audio/mpeg',
		'accept-ranges': 'bytes',
		'cache-control': 'private, max-age=86400',
	});
	const part = audioContentRange(obj.range ?? range, size);
	if (part) {
		headers.set('content-range', `bytes ${part.start}-${part.end}/${part.size}`);
		headers.set('content-length', String(part.end - part.start + 1));
		return new Response(obj.body, { status: 206, headers });
	}
	if (size) headers.set('content-length', String(size));
	return new Response(obj.body, { status: 200, headers });
}

const SPEECH_MAX_BYTES = 32_000_000;

async function storeAudio(request: Request, url: URL, vault: R2Bucket, userId: string): Promise<Response> {
	const articleId = url.searchParams.get('id') || '';
	const hash = url.searchParams.get('hash') || '';
	const voice = voiceId(url.searchParams.get('voice') || '');
	const rawIndex = (url.searchParams.get('index') || '').trim();
	if (!ARTICLE_ID.test(articleId) || !HASH.test(hash)) return jsonError('Article not found', 404);
	if (!rawIndex || !/^\d+$/.test(rawIndex)) return jsonError('index is required', 400);
	const index = Number(rawIndex);
	if (!Number.isInteger(index) || index < 0 || index > 80) return jsonError('Invalid index', 400);
	const audio = await readBoundedBytes(request, SPEECH_MAX_BYTES);
	if (!audio) return jsonError('Audio too large', 413);
	if (audio.byteLength < 64) return jsonError('Speech reply was empty');
	await vault.put(speechObjectKey(userId, articleId, voice, hash, index), audio, {
		httpMetadata: { contentType: 'audio/mpeg' },
	});
	return Response.json({ ready: true, hash, voice, index }, { headers: { 'cache-control': 'no-store' } });
}

const LLM_CLEAN_MAX_CHARS = 12_000;
const TTS_SEGMENT_CHARS = 14_000;
const TTS_CONCURRENCY = 4;

function stripId3v2Prefix(bytes: Uint8Array): Uint8Array {
	if (bytes.byteLength >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
		const size =
			((bytes[6] & 0x7f) << 21) |
			((bytes[7] & 0x7f) << 14) |
			((bytes[8] & 0x7f) << 7) |
			(bytes[9] & 0x7f);
		const offset = 10 + size;
		if (offset > 0 && offset < bytes.byteLength) return bytes.subarray(offset);
	}
	return bytes;
}

export function concatMp3Buffers(buffers: ArrayBuffer[]): ArrayBuffer {
	if (buffers.length === 1) return buffers[0];
	const parts = buffers.map((buf, idx) => {
		const view = new Uint8Array(buf);
		return idx === 0 ? view : stripId3v2Prefix(view);
	});
	const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out.buffer;
}

async function synthesizeSegments(spoken: string, voice: string, token: string): Promise<ArrayBuffer> {
	if (spoken.length <= TTS_SEGMENT_CHARS) {
		return xaiSpeechBytes(spoken, voice, token, 1);
	}
	const segments = speakPieces(spoken, TTS_SEGMENT_CHARS);
	if (segments.length <= 1) {
		return xaiSpeechBytes(segments[0] || spoken, voice, token, 1);
	}
	const results = new Array<ArrayBuffer>(segments.length);
	let next = 0;
	const worker = async () => {
		while (next < segments.length) {
			const idx = next;
			next += 1;
			results[idx] = await xaiSpeechBytes(segments[idx], voice, token, 1);
		}
	};
	await Promise.all(Array.from({ length: Math.min(TTS_CONCURRENCY, segments.length) }, () => worker()));
	return concatMp3Buffers(results);
}

async function spokenText(text: string, bearer: string): Promise<{ text: string; cleaned: boolean }> {
	const plain = stripSpeechNoise(text);
	// Long cover stories cannot be echoed verbatim by an LLM within 60s and would push
	// the request past Cloudflare's 100s response timeout; stripSpeechNoise already cleans URLs/markup.
	if (plain.length > LLM_CLEAN_MAX_CHARS) return { text: plain, cleaned: true };
	try {
		const res = await fetch('https://api.x.ai/v1/chat/completions', {
			method: 'POST',
			headers: {
				authorization: `Bearer ${bearer}`,
				'content-type': 'application/json',
				accept: 'application/json',
				'user-agent': SPEECH_UA,
			},
			body: JSON.stringify({
				model: 'grok-4.6',
				temperature: 0,
				messages: [
					{
						role: 'system',
						content: 'Prepare article text for speech. Remove advertisements, sponsorships, newsletter plugs, and URLs. Keep the article wording and order. Do not summarize. Return only the spoken text.',
					},
					{ role: 'user', content: plain.slice(0, 60_000) },
				],
			}),
			signal: AbortSignal.timeout(60_000),
		});
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return { text: plain, cleaned: false };
		}
		const raw = await readBoundedText(res, 500_000);
		if (!raw) return { text: plain, cleaned: false };
		const data = JSON.parse(raw) as { choices?: { message?: { content?: string } }[] };
		const cleaned = String(data.choices?.[0]?.message?.content || '');
		return acceptSpeechScript(plain, cleaned)
			? { text: cleaned.trim(), cleaned: true }
			: { text: plain, cleaned: true };
	} catch {
		return { text: plain, cleaned: false };
	}
}

// xAI reports a bad or expired API key as HTTP 400 with an auth-like body, not 401/403.
const AUTH_ERROR_DETAIL =
	/\b(?:(?:incorrect|invalid|expired|revoked|missing)\s+(?:api[\s_-]?key|bearer(?:\s+token)?|access[\s_-]?token|oauth(?:\s+token)?|credentials?)|(?:api[\s_-]?key|access[\s_-]?token|bearer(?:\s+token)?|token)\s+(?:(?:is|has)\s+)?(?:invalid|incorrect|expired|revoked|disabled)|invalid_api_key|unauthenticated|unauthorized|authentication\s+failed)\b/i;

function isAuthError(err: unknown): boolean {
	if (!(err instanceof SpeechHttpError)) return false;
	if (err.status === 401 || err.status === 403) return true;
	return err.status === 400 && Boolean(err.detail) && AUTH_ERROR_DETAIL.test(err.detail);
}

async function clearRejectedOauth(vault: R2Bucket | undefined, rejected: string[]): Promise<void> {
	const bad = new Set(rejected.map((token) => String(token || '').trim()).filter(Boolean));
	if (!vault || !bad.size) return;
	const stale = await readSpeechOauth(vault);
	if (stale && bad.has(String(stale.accessToken || '').trim()) && stale.expiresAtEpochMs > Date.now()) {
		await writeSpeechOauth(vault, { ...stale, accessToken: '', expiresAtEpochMs: 0 }).catch(() => {});
	}
}

export async function synthesizeWithFallback(piece: string, voice: string, env: AudioEnv, suppliedBearer: string): Promise<ArrayBuffer> {
	const tried = new Set<string>();
	const rejected: string[] = [];
	let lastErr: unknown = null;
	let spoken: string | null = null;
	let spokenCleaned = false;

	const attempt = async (bearer: string): Promise<ArrayBuffer | null> => {
		const token = String(bearer || '').trim();
		if (!token || tried.has(token)) return null;
		tried.add(token);
		if (spoken === null || !spokenCleaned) {
			const prepared = await spokenText(piece, token);
			spoken = prepared.text;
			spokenCleaned = prepared.cleaned;
		}
		try {
			return await synthesizeSegments(spoken, voice, token);
		} catch (err) {
			if (!isAuthError(err)) throw err;
			rejected.push(token);
			lastErr = err;
			return null;
		}
	};

	const primary = await speechAccess(env);
	const first = await attempt(primary);
	if (first) return first;

	// Drop the cached OAuth access token that just failed auth so the next request does not retry it.
	await clearRejectedOauth(env.VAULT, rejected);

	// Force-refresh OAuth (trying stored then env refresh token).
	const refreshed = await speechAccess(env, { forceRefresh: true });
	const second = await attempt(refreshed);
	if (second) return second;

	// A refreshed token can also be rejected; clear it before trying the Worker key.
	await clearRejectedOauth(env.VAULT, rejected);

	// Fall back to Worker API key, then caller-supplied xAI bearer if provided.
	const third = await attempt(String(env.XAI_API_KEY || '').trim());
	if (third) return third;

	const fourth = await attempt(speechBearer('', suppliedBearer));
	if (fourth) return fourth;

	if (lastErr) throw lastErr;
	throw new Error('Speech is not configured');
}

async function putAudio(request: Request, env: AudioEnv, userId: string): Promise<Response> {
	const parsed = await readBoundedJson<Record<string, unknown>>(request, 524_288);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'Invalid JSON', parsed.status);
	const body = parsed.value;
	const articleId = String(body.id || '');
	const text = String(body.text || '');
	const supplied = speechBearer('', body.bearer);
	const voice = voiceId(body.voice);
	if (!ARTICLE_ID.test(articleId)) return jsonError('Article not found', 404);
	if (!text || text.length > MAX_TEXT) return jsonError('Nothing to speak');
	const vault = env.VAULT;
	if (!vault) return jsonError('Audio storage is not configured', 503);
	const hasStaticCred =
		Boolean(String(env.XAI_API_KEY || '').trim()) ||
		Boolean(String(env.XAI_REFRESH_TOKEN || '').trim()) ||
		Boolean(supplied);
	const pieces = storedPieces(text);
	const hash = speechHash(text);
	const [oauthToken, ready] = await Promise.all([
		hasStaticCred ? Promise.resolve(null) : readSpeechOauth(vault),
		pieces.length ? readyIndexes(vault, userId, articleId, voice, hash) : Promise.resolve(new Set<number>()),
	]);
	if (!hasStaticCred && !oauthToken) return jsonError('Speech is not configured', 503);
	if (!pieces.length) return Response.json({ ready: true, total: 0, hash, voice }, { headers: { 'cache-control': 'no-store' } });
	const force = Boolean(body.force);
	let index = Number(body.index);
	if (!Number.isInteger(index) || index < 0 || index >= pieces.length) {
		index = 0;
		if (!force) {
			while (index < pieces.length && ready.has(index)) index += 1;
		}
	}
	if (index >= pieces.length) {
		return Response.json(
			{ ready: true, total: pieces.length, hash, voice, index: pieces.length - 1 },
			{ headers: { 'cache-control': 'no-store' } },
		);
	}
	if (force || !ready.has(index)) {
		try {
			const audio = await synthesizeWithFallback(pieces[index], voice, env, supplied);
			await vault.put(speechObjectKey(userId, articleId, voice, hash, index), audio, {
				httpMetadata: { contentType: 'audio/mpeg' },
			});
			ready.add(index);
		} catch (err) {
			if (err instanceof SpeechHttpError) {
				return jsonError(scrubSecrets(err.message), err.status === 429 ? 429 : 502);
			}
			const msg = scrubSecrets(err instanceof Error ? err.message : 'Speech failed');
			return jsonError(msg, msg === 'Speech is not configured' ? 503 : 502);
		}
	}
	const done = ready.size >= pieces.length && [...Array(pieces.length).keys()].every((n) => ready.has(n));
	return Response.json(
		{ ready: done, total: pieces.length, hash, voice, index },
		{ headers: { 'cache-control': 'no-store' } },
	);
}

async function readyIndexes(vault: R2Bucket, userId: string, articleId: string, voice: string, hash: string): Promise<Set<number>> {
	const prefix = `speech/${userId}/${articleId}/${voice}/${hash}/`;
	const ready = new Set<number>();
	let cursor: string | undefined;
	do {
		const page = await vault.list({ prefix, cursor });
		for (const obj of page.objects) {
			const match = obj.key.match(/(\d+)\.mp3$/);
			if (match) ready.add(Number(match[1]));
		}
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return ready;
}
