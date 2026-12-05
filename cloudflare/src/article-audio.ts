import { currentUser, rateLimit } from './auth';
import { jsonError } from './safe';
import { xaiSpeechBytes } from './ai';
import { XAI_OAUTH, parseRefresh, voiceId } from '../../website/public/web/ai.js';
import { audioByteRange, audioContentRange, audioIsFullRead, acceptSpeechScript, speechBearer, speechHash, storedPieces, stripSpeechNoise } from '../../website/public/web/article-audio.js';

export type AudioEnv = { DB: D1Database; VAULT?: R2Bucket; XAI_API_KEY?: string; XAI_REFRESH_TOKEN?: string };

const ARTICLE_ID = /^r[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{16}$/;

const OAUTH_KEY = 'speech-oauth/token.json';
let inflightSpeechRefresh: Promise<string> | null = null;

export async function speechAccess(env: AudioEnv): Promise<string> {
	const stored = await readSpeechOauth(env.VAULT);
	if (stored && stored.expiresAtEpochMs > Date.now() + 60_000 && stored.accessToken) return stored.accessToken;
	const refresh = stored?.refreshToken || String(env.XAI_REFRESH_TOKEN || '').trim();
	if (refresh) {
		if (!inflightSpeechRefresh) {
			inflightSpeechRefresh = refreshSpeechOauth(env, refresh).finally(() => {
				inflightSpeechRefresh = null;
			});
		}
		const token = await inflightSpeechRefresh;
		if (token) return token;
	}
	return String(env.XAI_API_KEY || '').trim();
}

async function refreshSpeechOauth(env: AudioEnv, refresh: string): Promise<string> {
	const form = new URLSearchParams({
		grant_type: 'refresh_token',
		refresh_token: refresh,
		client_id: XAI_OAUTH.clientId,
	});
	try {
		const res = await fetch(XAI_OAUTH.tokenUrl, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
			body: form,
			signal: AbortSignal.timeout(20_000),
		});
		if (res.ok) {
			const tokens = parseRefresh(await res.text(), Date.now(), refresh) as {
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
		}
	} catch {
		// Fall back to API key.
	}
	return '';
}

async function readSpeechOauth(vault?: R2Bucket): Promise<{ accessToken: string; refreshToken: string; expiresAtEpochMs: number } | null> {
	if (!vault) return null;
	const obj = await vault.get(OAUTH_KEY);
	if (!obj) return null;
	try {
		return JSON.parse(await obj.text());
	} catch {
		return null;
	}
}

async function writeSpeechOauth(vault: R2Bucket | undefined, tokens: { accessToken: string; refreshToken: string; expiresAtEpochMs: number }) {
	if (!vault) return;
	await vault.put(OAUTH_KEY, JSON.stringify(tokens), { httpMetadata: { contentType: 'application/json' } });
}

export function speechObjectKey(userId: string, articleId: string, voice: string, hash: string, index: number): string {
	return `speech/${userId}/${articleId}/${voice}/${hash}/${index}.mp3`;
}

export async function handleArticleAudio(request: Request, url: URL, env: AudioEnv): Promise<Response | null> {
	if (url.pathname !== '/api/articles/audio') return null;
	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);
	if (!env.VAULT) return jsonError('Audio storage is not configured', 503);
	if (request.method === 'GET') return getAudio(request, url, env.VAULT, user.id);
	if (request.method === 'POST') {
		const type = request.headers.get('content-type') || '';
		if (type.includes('audio/') || type.includes('octet-stream')) {
			const limited = await rateLimit(env.DB, `speech-store:${user.id}`, 120, 60 * 60);
			if (limited) return limited;
			return storeAudio(request, url, env.VAULT, user.id);
		}
		const limited = await rateLimit(env.DB, `speech-gen:${user.id}`, 40, 60 * 60);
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
	const rangeHeader = request.headers.get('Range');
	const range = audioIsFullRead(rangeHeader) ? null : audioByteRange(rangeHeader);
	const obj = await vault.get(speechObjectKey(userId, articleId, voice, hash, n), range ? { range } : undefined);
	if (!obj) return jsonError('Not ready', 404);
	const headers = new Headers({
		'content-type': 'audio/mpeg',
		'accept-ranges': 'bytes',
		'cache-control': 'private, max-age=86400',
	});
	const part = audioContentRange(obj.range, obj.size);
	if (part) {
		headers.set('content-range', `bytes ${part.start}-${part.end}/${part.size}`);
		headers.set('content-length', String(part.end - part.start + 1));
		return new Response(obj.body, { status: 206, headers });
	}
	if (obj.size) headers.set('content-length', String(obj.size));
	return new Response(obj.body, { status: 200, headers });
}

const SPEECH_MAX_BYTES = 32_000_000;

async function storeAudio(request: Request, url: URL, vault: R2Bucket, userId: string): Promise<Response> {
	const articleId = url.searchParams.get('id') || '';
	const hash = url.searchParams.get('hash') || '';
	const voice = voiceId(url.searchParams.get('voice') || '');
	const index = Number(url.searchParams.get('index') || '');
	if (!ARTICLE_ID.test(articleId) || !HASH.test(hash)) return jsonError('Article not found', 404);
	if (!Number.isInteger(index) || index < 0 || index > 80) return jsonError('Article not found', 404);
	const audio = await request.arrayBuffer();
	if (audio.byteLength < 64 || audio.byteLength > SPEECH_MAX_BYTES) return jsonError('Speech reply was empty');
	await vault.put(speechObjectKey(userId, articleId, voice, hash, index), audio, {
		httpMetadata: { contentType: 'audio/mpeg' },
	});
	return Response.json({ ready: true, hash, voice, index }, { headers: { 'cache-control': 'no-store' } });
}

async function spokenText(text: string, bearer: string): Promise<string> {
	const plain = stripSpeechNoise(text);
	try {
		const res = await fetch('https://api.x.ai/v1/chat/completions', {
			method: 'POST',
			headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({
				model: 'grok-4.6',
				temperature: 0,
				messages: [
					{
						role: 'system',
						content: 'Prepare article text for speech. Remove advertisements, sponsorships, newsletter plugs, and URLs. Keep the article wording and order. Do not summarize. Return only the spoken text.',
					},
					{ role: 'user', content: plain.slice(0, 40_000) },
				],
			}),
			signal: AbortSignal.timeout(60_000),
		});
		if (!res.ok) return plain;
		const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
		const cleaned = String(data.choices?.[0]?.message?.content || '');
		return acceptSpeechScript(plain, cleaned) ? cleaned.trim() : plain;
	} catch {
		return plain;
	}
}

async function putAudio(request: Request, env: AudioEnv, userId: string): Promise<Response> {
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body) return jsonError('Invalid JSON');
	const articleId = String(body.id || '');
	const text = String(body.text || '');
	const bearer = (await speechAccess(env)) || speechBearer('', body.bearer);
	const voice = voiceId(body.voice);
	if (!ARTICLE_ID.test(articleId)) return jsonError('Article not found', 404);
	if (!text || text.length > 40_000) return jsonError('Nothing to speak');
	if (!bearer) return jsonError('Speech is not configured', 503);
	const vault = env.VAULT;
	if (!vault) return jsonError('Audio storage is not configured', 503);
	const pieces = storedPieces(text);
	const hash = speechHash(text);
	if (!pieces.length) return Response.json({ ready: true, total: 0, hash, voice });
	const ready = await readyIndexes(vault, userId, articleId, voice, hash);
	let index = Number(body.index);
	if (!Number.isInteger(index) || index < 0 || index >= pieces.length) {
		index = 0;
		while (index < pieces.length && ready.has(index)) index += 1;
	}
	if (index >= pieces.length) {
		return Response.json({ ready: true, total: pieces.length, hash, voice, index: pieces.length - 1 });
	}
	if (!ready.has(index)) {
		const spoken = await spokenText(pieces[index], bearer);
		const audio = await xaiSpeechBytes(spoken, voice, bearer, 1);
		await vault.put(speechObjectKey(userId, articleId, voice, hash, index), audio, {
			httpMetadata: { contentType: 'audio/mpeg' },
		});
		ready.add(index);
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
