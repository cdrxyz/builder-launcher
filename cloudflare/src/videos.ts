import { currentUser, rateLimit } from './auth.ts';
import { isSafeHttpsUrl, jsonError, safeFetch } from './safe.ts';
import {
	PLAYER_UA,
	pageStreamUrl,
	parsePipedSearch,
	parsePipedStreams,
	parseSearchResults,
	pickStreams,
	playerAttempts,
	publicVideoError,
	searchRequest,
	streamHostAllowed,
	youtubeId,
} from '../../website/public/web/videos.js';

export type VideosEnv = { DB?: D1Database; VAULT?: R2Bucket; STREAM_SECRET?: string };

type QualityStream = {
	label: string;
	height: number;
	videoUrl: string;
	audioUrl: string;
	muxed: boolean;
	videoType: string;
	audioType: string;
};

type PickedOk = {
	ok: true;
	id: string;
	title: string;
	author: string;
	durationMs: number;
	description?: string;
	thumbnailUrl?: string;
	chapters?: Array<{ title: string; startMs: number }>;
	audioUrl: string;
	audioType: string;
	videoUrl: string;
	videoType: string;
	muxed: boolean;
	qualities?: QualityStream[];
};

const STREAM_TTL_SEC = 6 * 60 * 60;
const STREAM_SECRET_KEY = 'stream-auth/secret.txt';
let cachedSecret: string | null = null;

async function streamSecret(env: VideosEnv): Promise<string> {
	if (env.STREAM_SECRET) return env.STREAM_SECRET;
	if (cachedSecret) return cachedSecret;
	if (env.VAULT) {
		try {
			const existing = await env.VAULT.get(STREAM_SECRET_KEY);
			if (existing) {
				const value = (await existing.text()).trim();
				if (value) {
					cachedSecret = value;
					return value;
				}
			}
			const fresh = randomHex(32);
			await env.VAULT.put(STREAM_SECRET_KEY, fresh, {
				httpMetadata: { contentType: 'text/plain; charset=utf-8' },
				onlyIf: { etagDoesNotMatch: '*' },
			}).catch(() => {});
			const reread = await env.VAULT.get(STREAM_SECRET_KEY);
			const chosen = reread ? (await reread.text()).trim() : fresh;
			cachedSecret = chosen || fresh;
			return cachedSecret;
		} catch {
			// Fall through to isolate secret.
		}
	}
	cachedSecret = randomHex(32);
	return cachedSecret;
}

function randomHex(bytes: number): string {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function signStream(secret: string, kind: string, id: string, src: string, exp: number): Promise<string> {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${kind}\n${id}\n${src}\n${exp}`));
	return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualHex(a: string, b: string): boolean {
	if (a.length !== b.length || !a.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

async function signedPageStreamUrl(env: VideosEnv, kind: string, id: string, upstream: string): Promise<string> {
	const base = pageStreamUrl(kind, id, upstream);
	if (!upstream) return base;
	const exp = Math.floor(Date.now() / 1000) + STREAM_TTL_SEC;
	const secret = await streamSecret(env);
	const sig = await signStream(secret, kind, id, upstream, exp);
	return `${base}&exp=${exp}&sig=${sig}`;
}

async function formatStreamUrl(env: VideosEnv, kind: string, id: string, upstream: string): Promise<string> {
	if (!upstream) return '';
	if (streamHostAllowed(upstream)) return signedPageStreamUrl(env, kind, id, upstream);
	return isSafeHttpsUrl(upstream) ? upstream : '';
}

async function signPickedStreams(env: VideosEnv, id: string, picked: PickedOk): Promise<PickedOk> {
	const audioUrl = await formatStreamUrl(env, 'audio', id, picked.audioUrl);
	const videoUrl = await formatStreamUrl(env, 'video', id, picked.videoUrl);
	const rawQualities = Array.isArray(picked.qualities) ? picked.qualities : [];
	const signedQualities = await Promise.all(
		rawQualities.map(async (q) => ({
			...q,
			videoUrl: await formatStreamUrl(env, 'video', id, q.videoUrl),
			audioUrl: await formatStreamUrl(env, 'audio', id, q.audioUrl),
		})),
	);
	return {
		...picked,
		audioUrl,
		videoUrl,
		qualities: signedQualities.filter((q) => Boolean(q.videoUrl)),
	};
}

function safeResolverBase(raw: string | null): string {
	const text = String(raw || '').trim();
	if (!text) return '';
	const parsed = isSafeHttpsUrl(text);
	if (!parsed) return '';
	parsed.hash = '';
	parsed.search = '';
	return parsed.toString().replace(/\/+$/, '');
}

async function gateVideosUser(request: Request, env: VideosEnv): Promise<Response | null> {
	if (!env.DB) return null;
	const user = await currentUser(request, { DB: env.DB });
	if (!user) return jsonError('Not signed in', 401);
	return rateLimit(env.DB, `videos:${user.id}`, 60, 60 * 60);
}

export async function handleVideos(request: Request, url: URL, env: VideosEnv = {}): Promise<Response | null> {
	if (url.pathname === '/api/videos/stream' && request.method === 'GET') return streamVideo(request, url, env);
	if (url.pathname === '/api/videos/resolve' && request.method === 'GET') return resolveVideo(request, url, env);
	if (url.pathname === '/api/videos/search' && request.method === 'GET') return searchVideos(request, url, env);
	return null;
}

async function resolveVideo(request: Request, url: URL, env: VideosEnv): Promise<Response> {
	const gated = await gateVideosUser(request, env);
	if (gated) return gated;
	const id = youtubeId(url.searchParams.get('url') || url.searchParams.get('id') || '');
	if (!id) return jsonError('Paste a YouTube URL.');
	const rawResolver = (url.searchParams.get('resolver') || '').trim();
	let resolverBase = '';
	if (rawResolver) {
		resolverBase = safeResolverBase(rawResolver);
		if (!resolverBase) return jsonError('Resolver URL must be https on a public host', 400);
	}
	let last = 'Could not play that video.';
	for (const call of playerAttempts(id)) {
		let player: unknown;
		try {
			const res = await fetch(call.url, {
				method: 'POST',
				headers: call.headers,
				body: call.body,
				signal: AbortSignal.timeout(20_000),
			});
			if (!res.ok) continue;
			player = await res.json();
		} catch {
			last = 'Could not reach YouTube.';
			continue;
		}
		const picked = pickStreams(player);
		if (!picked.ok) {
			last = publicVideoError(picked.reason);
			continue;
		}
		return Response.json(await signPickedStreams(env, id, picked as PickedOk), {
			headers: { 'cache-control': 'no-store' },
		});
	}
	if (resolverBase) {
		try {
			const { response: res } = await safeFetch(
				`${resolverBase}/streams/${encodeURIComponent(id)}`,
				{
					headers: { accept: 'application/json' },
					signal: AbortSignal.timeout(15_000),
				},
				isSafeHttpsUrl,
				3,
			);
			if (res.ok) {
				const data = await res.json();
				const picked = parsePipedStreams(id, data);
				if (picked.ok) {
					return Response.json(await signPickedStreams(env, id, picked as PickedOk), {
						headers: { 'cache-control': 'no-store' },
					});
				}
				if (picked.reason) last = publicVideoError(picked.reason);
			}
		} catch {
			// Fall through to returning last error.
		}
	}
	return jsonError(last, last === 'Could not reach YouTube.' ? 502 : 422);
}

async function searchVideos(request: Request, url: URL, env: VideosEnv): Promise<Response> {
	const gated = await gateVideosUser(request, env);
	if (gated) return gated;
	const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
	if (!q) return jsonError('q is required', 400);
	const rawResolver = (url.searchParams.get('resolver') || '').trim();
	let resolverBase = '';
	if (rawResolver) {
		resolverBase = safeResolverBase(rawResolver);
		if (!resolverBase) return jsonError('Resolver URL must be https on a public host', 400);
	}
	let innerTubeOk = false;
	try {
		const call = searchRequest(q);
		const res = await fetch(call.url, {
			method: 'POST',
			headers: call.headers,
			body: call.body,
			signal: AbortSignal.timeout(15_000),
		});
		if (res.ok) {
			const data = await res.json();
			const results = parseSearchResults(data);
			innerTubeOk = true;
			if (results.length > 0 || !resolverBase) {
				return Response.json({ results }, { headers: { 'cache-control': 'no-store' } });
			}
		}
	} catch {
		// Fall through to optional Piped resolver fallback.
	}
	if (resolverBase) {
		try {
			const { response: res } = await safeFetch(
				`${resolverBase}/search?q=${encodeURIComponent(q)}&filter=videos`,
				{
					headers: { accept: 'application/json' },
					signal: AbortSignal.timeout(15_000),
				},
				isSafeHttpsUrl,
				3,
			);
			if (res.ok) {
				const data = await res.json();
				const results = parsePipedSearch(data);
				return Response.json({ results }, { headers: { 'cache-control': 'no-store' } });
			}
		} catch {
			// Fall through.
		}
	}
	if (innerTubeOk) return Response.json({ results: [] }, { headers: { 'cache-control': 'no-store' } });
	return jsonError('Could not search videos.', 502);
}

async function streamAuthorized(request: Request, url: URL, env: VideosEnv): Promise<boolean> {
	if (!env.DB) return true;
	const user = await currentUser(request, { DB: env.DB });
	if (user) return true;
	const kind = url.searchParams.get('kind') || '';
	const id = url.searchParams.get('id') || '';
	const src = url.searchParams.get('src') || '';
	const exp = Number(url.searchParams.get('exp') || 0);
	const sig = url.searchParams.get('sig') || '';
	if (!kind || !id || !src || !sig || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
	const expected = await signStream(await streamSecret(env), kind, id, src, exp);
	return timingSafeEqualHex(sig, expected);
}

async function streamVideo(request: Request, url: URL, env: VideosEnv): Promise<Response> {
	if (!(await streamAuthorized(request, url, env))) return jsonError('Not signed in', 401);
	const src = url.searchParams.get('src') || '';
	if (!streamHostAllowed(src)) return jsonError('Stream host refused.', 403);
	const headers = new Headers();
	const range = request.headers.get('range');
	if (range) headers.set('range', range);
	headers.set('user-agent', PLAYER_UA);
	let current = src;
	let upstream: Response | null = null;
	try {
		for (let hop = 0; hop < 4; hop++) {
			const res = await fetch(current, {
				headers,
				redirect: 'manual',
				signal: AbortSignal.timeout(20_000),
			});
			if (res.status >= 300 && res.status < 400) {
				const loc = res.headers.get('location');
				try { await res.body?.cancel(); } catch { /* ignore */ }
				if (!loc) return jsonError('Stream host refused.', 403);
				let next: string;
				try {
					next = new URL(loc, current).toString();
				} catch {
					return jsonError('Stream host refused.', 403);
				}
				if (!streamHostAllowed(next)) return jsonError('Stream host refused.', 403);
				current = next;
				continue;
			}
			upstream = res;
			break;
		}
	} catch {
		return jsonError('Could not reach the stream.', 502);
	}
	if (!upstream) return jsonError('Could not reach the stream.', 502);
	const out = new Headers();
	for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
		const value = upstream.headers.get(name);
		if (value) out.set(name, value);
	}
	out.set('cache-control', 'no-store');
	return new Response(upstream.body, { status: upstream.status, headers: out });
}
