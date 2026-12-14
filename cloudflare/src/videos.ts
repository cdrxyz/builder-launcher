import {
	checkRateLimitCooldown,
	clientIp,
	currentUser,
	currentUserStmt,
	evalRateLimitRow,
	rateLimit,
	rateLimitStmt,
	runBatch,
	sessionToken,
	type BatchOp,
	type RateLimitRow,
	type RateLimitSpec,
} from './auth.ts';
import { sha256Hex } from './crypto.ts';
import { isSafeHttpsUrl, jsonError, readBoundedBytes, readBoundedText, safeFetch } from './safe.ts';
import {
	PLAYER_UA,
	WEB_UA,
	captionHostAllowed,
	channelFeedUrl,
	pageStreamUrl,
	parsePipedSearch,
	parsePipedStreams,
	parseSearchResults,
	parseSponsorBlockSegments,
	parseYouTubeChannelFeed,
	pickStreams,
	playerAttempts,
	publicVideoError,
	searchRequest,
	streamHostAllowed,
	streamUserAgentForUrl,
	timedTextToVtt,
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

type CaptionTrack = {
	languageCode: string;
	name: string;
	url: string;
	isAuto: boolean;
};

type PickedOk = {
	ok: true;
	id: string;
	title: string;
	author: string;
	channelId?: string;
	durationMs: number;
	description?: string;
	thumbnailUrl?: string;
	chapters?: Array<{ title: string; startMs: number }>;
	captionTracks?: CaptionTrack[];
	audioUrl: string;
	audioType: string;
	videoUrl: string;
	videoType: string;
	muxed: boolean;
	qualities?: QualityStream[];
};

const STREAM_TTL_SEC = 2 * 60 * 60;
const STREAM_SECRET_KEY = 'stream-auth/secret.txt';
const MAX_INNERTUBE_JSON_BYTES = 4_000_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
let cachedSecret: string | null = null;
let cachedHmacSecret = '';
let cachedHmacKey: Promise<CryptoKey> | null = null;

function videosCache(): Cache | null {
	try {
		return typeof caches !== 'undefined' && caches?.default ? caches.default : null;
	} catch {
		return null;
	}
}

function cachePut(cache: Cache, key: Request, res: Response, ctx?: ExecutionContext): void {
	const p = cache.put(key, res).catch(() => {});
	if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
	const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	let out = '';
	for (let i = 0; i < bytes.length; i++) out += HEX[bytes[i]];
	return out;
}

function hmacKey(secret: string): Promise<CryptoKey> {
	if (secret === cachedHmacSecret && cachedHmacKey) return cachedHmacKey;
	cachedHmacSecret = secret;
	cachedHmacKey = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return cachedHmacKey;
}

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
	return toHex(buf);
}

async function signStream(secret: string, uid: string, kind: string, id: string, src: string, exp: number): Promise<string> {
	const key = await hmacKey(secret);
	const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${uid}\n${kind}\n${id}\n${src}\n${exp}`));
	return toHex(mac);
}

function timingSafeEqualHex(a: string, b: string): boolean {
	if (a.length !== b.length || !a.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

async function signPickedStreams(env: VideosEnv, uid: string, id: string, picked: PickedOk): Promise<PickedOk> {
	const exp = Math.floor(Date.now() / 1000) + STREAM_TTL_SEC;
	const secretPromise = streamSecret(env);
	const uidEncoded = encodeURIComponent(uid);
	const urlCache = new Map<string, Promise<string>>();
	const format = (kind: string, upstream: string): Promise<string> => {
		if (!upstream) return Promise.resolve('');
		const cacheKey = `${kind}\n${upstream}`;
		let hit = urlCache.get(cacheKey);
		if (!hit) {
			if (streamHostAllowed(upstream)) {
				const base = pageStreamUrl(kind, id, upstream);
				hit = secretPromise
					.then((secret) => signStream(secret, uid, kind, id, upstream, exp))
					.then((sig) => `${base}&uid=${uidEncoded}&exp=${exp}&sig=${sig}`);
			} else {
				hit = Promise.resolve(isSafeHttpsUrl(upstream) ? upstream : '');
			}
			urlCache.set(cacheKey, hit);
		}
		return hit;
	};
	const rawQualities = Array.isArray(picked.qualities) ? picked.qualities : [];
	const [audioUrl, videoUrl, signedQualities] = await Promise.all([
		format('audio', picked.audioUrl),
		format('video', picked.videoUrl),
		Promise.all(
			rawQualities.map(async (q) => {
				const [qv, qa] = await Promise.all([format('video', q.videoUrl), format('audio', q.audioUrl)]);
				return { ...q, videoUrl: qv, audioUrl: qa };
			}),
		),
	]);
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

async function gateVideosUser(
	request: Request,
	env: VideosEnv,
	bucket = 'videos',
	max = 60,
): Promise<{ userId: string } | { error: Response }> {
	if (!env.DB) return { error: jsonError('Account sync is not configured on this Worker', 503) };
	const user = await currentUser(request, { DB: env.DB });
	if (!user) return { error: jsonError('Not signed in', 401) };
	const limited = await rateLimit(env.DB, `${bucket}:${user.id}`, max, 60 * 60);
	if (limited) return { error: limited };
	return { userId: user.id };
}

export async function handleVideos(
	request: Request,
	url: URL,
	env: VideosEnv = {},
	ctx?: ExecutionContext,
): Promise<Response | null> {
	if (url.pathname === '/api/videos/stream' && (request.method === 'GET' || request.method === 'HEAD')) {
		return streamVideo(request, url, env);
	}
	if (url.pathname === '/api/videos/resolve' && request.method === 'GET') return resolveVideo(request, url, env, ctx);
	if (url.pathname === '/api/videos/search' && request.method === 'GET') return searchVideos(request, url, env, ctx);
	if (url.pathname === '/api/videos/captions' && request.method === 'GET') return fetchCaptions(request, url, env, ctx);
	if (url.pathname === '/api/videos/sponsorblock' && request.method === 'GET') return fetchSponsorBlock(request, url, env, ctx);
	if (url.pathname === '/api/videos/channel' && request.method === 'GET') return fetchChannel(request, url, env, ctx);
	return null;
}

async function probeStreamPlayable(rawUrl: string, ua: string): Promise<boolean> {
	if (!rawUrl || !streamHostAllowed(rawUrl)) return true;
	let current = rawUrl;
	try {
		for (let hop = 0; hop < 3; hop++) {
			const res = await fetch(current, {
				method: 'GET',
				headers: {
					'user-agent': ua || streamUserAgentForUrl(current),
					range: 'bytes=0-0',
				},
				redirect: 'manual',
				signal: AbortSignal.timeout(8_000),
			});
			try { await res.body?.cancel(); } catch { /* ignore */ }
			if (res.status >= 300 && res.status < 400) {
				const loc = res.headers.get('location');
				if (!loc) return false;
				const next = new URL(loc, current).toString();
				if (!streamHostAllowed(next)) return false;
				current = next;
				continue;
			}
			return res.status !== 403 && res.status !== 410;
		}
	} catch {
		return true;
	}
	return true;
}

function safeStreamContentType(upstreamType: string | null, src: string, kind: string): string {
	const clean = String(upstreamType || '').trim();
	const lower = clean.split(';')[0].trim().toLowerCase();
	if (lower && lower !== 'application/octet-stream' && (lower.startsWith('video/') || lower.startsWith('audio/'))) {
		return clean;
	}
	try {
		const fromParam = (new URL(src).searchParams.get('mime') || '').trim().toLowerCase();
		if (/^(?:video|audio)\/[a-z0-9.+-]+$/.test(fromParam)) return fromParam;
	} catch {
		/* ignore */
	}
	return kind === 'audio' ? 'audio/mp4' : 'video/mp4';
}

async function resolveVideo(request: Request, url: URL, env: VideosEnv, ctx?: ExecutionContext): Promise<Response> {
	const gated = await gateVideosUser(request, env);
	if ('error' in gated) return gated.error;
	const uid = gated.userId;
	const id = youtubeId(url.searchParams.get('url') || url.searchParams.get('id') || '');
	if (!id) return jsonError('Paste a YouTube URL.');
	const rawResolver = (url.searchParams.get('resolver') || '').trim();
	let resolverBase = '';
	if (rawResolver) {
		resolverBase = safeResolverBase(rawResolver);
		if (!resolverBase) return jsonError('Resolver URL must be https on a public host', 400);
	}
	const cache = videosCache();
	const cacheKey = cache
		? new Request(
				`https://cache.builder.internal/videos-resolve/${encodeURIComponent(id)}?r=${encodeURIComponent(resolverBase)}`,
				{ method: 'GET' },
			)
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			try {
				const cachedPicked = (await hit.json()) as PickedOk;
				if (cachedPicked && cachedPicked.ok) {
					return Response.json(await signPickedStreams(env, uid, id, cachedPicked), {
						headers: { 'cache-control': 'no-store' },
					});
				}
			} catch {
				// Fall through to live resolve.
			}
		}
	}
	const cacheAndSign = async (picked: PickedOk): Promise<Response> => {
		if (cache && cacheKey) {
			cachePut(
				cache,
				cacheKey,
				new Response(JSON.stringify(picked), {
					status: 200,
					headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' },
				}),
				ctx,
			);
		}
		return Response.json(await signPickedStreams(env, uid, id, picked), {
			headers: { 'cache-control': 'no-store' },
		});
	};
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
			if (!res.ok) {
				try { await res.body?.cancel(); } catch { /* ignore */ }
				continue;
			}
			const raw = await readBoundedText(res, MAX_INNERTUBE_JSON_BYTES);
			if (!raw) continue;
			player = JSON.parse(raw);
		} catch {
			last = 'Could not reach YouTube.';
			continue;
		}
		const picked = pickStreams(player);
		if (!picked.ok) {
			last = publicVideoError(picked.reason);
			continue;
		}
		const probeTarget = picked.videoUrl || picked.audioUrl || '';
		const attemptUa = String((call.headers as Record<string, string>)['user-agent'] || PLAYER_UA);
		if (probeTarget && !(await probeStreamPlayable(probeTarget, attemptUa))) {
			last = 'Stream blocked by YouTube.';
			continue;
		}
		return cacheAndSign(picked as PickedOk);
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
				const raw = await readBoundedText(res, 2_000_000);
				if (raw) {
					const data = JSON.parse(raw);
					const picked = parsePipedStreams(id, data);
					if (picked.ok) {
						return cacheAndSign(picked as PickedOk);
					}
					if (picked.reason) last = publicVideoError(picked.reason);
				}
			} else {
				try { await res.body?.cancel(); } catch { /* ignore */ }
			}
		} catch {
			// Fall through to returning last error.
		}
	}
	return jsonError(last, last === 'Could not reach YouTube.' ? 502 : 422);
}

async function searchVideos(request: Request, url: URL, env: VideosEnv, ctx?: ExecutionContext): Promise<Response> {
	const gated = await gateVideosUser(request, env);
	if ('error' in gated) return gated.error;
	const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
	if (!q) return jsonError('q is required', 400);
	const rawResolver = (url.searchParams.get('resolver') || '').trim();
	let resolverBase = '';
	if (rawResolver) {
		resolverBase = safeResolverBase(rawResolver);
		if (!resolverBase) return jsonError('Resolver URL must be https on a public host', 400);
	}
	const cache = videosCache();
	const cacheKey = cache
		? new Request(
				`https://cache.builder.internal/videos-search/${encodeURIComponent(q.toLowerCase())}?r=${encodeURIComponent(resolverBase)}`,
				{ method: 'GET' },
			)
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			const headers = new Headers(hit.headers);
			headers.set('cache-control', 'no-store');
			return new Response(hit.body, { status: 200, headers });
		}
	}
	const respondAndCache = (results: unknown[]): Response => {
		const body = JSON.stringify({ results });
		if (cache && cacheKey) {
			cachePut(
				cache,
				cacheKey,
				new Response(body, {
					status: 200,
					headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' },
				}),
				ctx,
			);
		}
		return new Response(body, {
			status: 200,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
		});
	};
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
			const raw = await readBoundedText(res, MAX_INNERTUBE_JSON_BYTES);
			if (raw) {
				const data = JSON.parse(raw);
				const results = parseSearchResults(data);
				innerTubeOk = true;
				if (results.length > 0 || !resolverBase) {
					return respondAndCache(results);
				}
			}
		} else {
			try { await res.body?.cancel(); } catch { /* ignore */ }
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
				const raw = await readBoundedText(res, 2_000_000);
				if (raw) {
					const data = JSON.parse(raw);
					const results = parsePipedSearch(data);
					return respondAndCache(results);
				}
			} else {
				try { await res.body?.cancel(); } catch { /* ignore */ }
			}
		} catch {
			// Fall through.
		}
	}
	if (innerTubeOk) return respondAndCache([]);
	return jsonError('Could not search videos.', 502);
}

async function streamAuthorized(request: Request, url: URL, env: VideosEnv): Promise<Response | null> {
	if (!env.DB) return jsonError('Account sync is not configured on this Worker', 503);
	const uid = url.searchParams.get('uid') || '';
	const kind = url.searchParams.get('kind') || '';
	const id = url.searchParams.get('id') || '';
	const src = url.searchParams.get('src') || '';
	const exp = Number(url.searchParams.get('exp') || 0);
	const sig = url.searchParams.get('sig') || '';
	if (!uid || !kind || !id || !src || !sig || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
		return jsonError('Not signed in', 401);
	}
	const expected = await signStream(await streamSecret(env), uid, kind, id, src, exp);
	if (!timingSafeEqualHex(sig, expected)) return jsonError('Not signed in', 401);

	const token = sessionToken(request);
	const uidSpec: RateLimitSpec = { key: `videos-stream:${uid}`, max: 300, windowSec: 60 * 60 };
	const ipSpec: RateLimitSpec = { key: `videos-stream-ip:${clientIp(request) || 'anon'}`, max: 300, windowSec: 60 * 60 };
	const now = Date.now();
	if (!token) {
		const c1 = checkRateLimitCooldown(env.DB, uidSpec, now);
		if (c1) return c1;
		const c2 = checkRateLimitCooldown(env.DB, ipSpec, now);
		if (c2) return c2;
	}
	const ops: BatchOp[] = [];
	const hasSession = Boolean(token);
	if (hasSession) {
		const hash = await sha256Hex(token);
		ops.push({ stmt: currentUserStmt(env.DB, hash), kind: 'first' });
	}
	ops.push({ stmt: rateLimitStmt(env.DB, uidSpec), kind: 'first' });
	ops.push({ stmt: rateLimitStmt(env.DB, ipSpec), kind: 'first' });
	const results = await runBatch(env.DB, ops);
	let offset = 0;
	if (hasSession) {
		const user = results[0]?.first as { id: string; email: string } | null;
		if (user && user.id !== uid) return jsonError('Not signed in', 401);
		offset = 1;
	}
	return (
		evalRateLimitRow(env.DB, uidSpec, results[offset]?.first as RateLimitRow | null, now) ||
		evalRateLimitRow(env.DB, ipSpec, results[offset + 1]?.first as RateLimitRow | null, now)
	);
}

async function streamVideo(request: Request, url: URL, env: VideosEnv): Promise<Response> {
	const gated = await streamAuthorized(request, url, env);
	if (gated) return gated;
	const src = url.searchParams.get('src') || '';
	if (!streamHostAllowed(src)) return jsonError('Stream host refused.', 403);
	const headers = new Headers();
	const range = request.headers.get('range');
	if (range) headers.set('range', range);
	headers.set('user-agent', streamUserAgentForUrl(src));
	const isHead = request.method === 'HEAD';
	let current = src;
	let upstream: Response | null = null;
	try {
		for (let hop = 0; hop < 4; hop++) {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), 20_000);
			let res: Response;
			try {
				res = await fetch(current, {
					method: isHead ? 'HEAD' : 'GET',
					headers,
					redirect: 'manual',
					signal: controller.signal,
				});
			} finally {
				clearTimeout(timer);
			}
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
	if (upstream.status >= 200 && upstream.status < 300) {
		const kind = url.searchParams.get('kind') || '';
		out.set('content-type', safeStreamContentType(upstream.headers.get('content-type'), src, kind));
		if (!out.has('accept-ranges')) out.set('accept-ranges', 'bytes');
	}
	out.set('cache-control', 'no-store');
	if (isHead) {
		try { await upstream.body?.cancel(); } catch { /* ignore */ }
		return new Response(null, { status: upstream.status, headers: out });
	}
	return new Response(upstream.body, { status: upstream.status, headers: out });
}

const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{1,64}$/;
const MAX_CAPTION_BYTES = 2_000_000;
const MAX_CHANNEL_HTML_BYTES = 2_500_000;
const MAX_CHANNEL_FEED_BYTES = 2_000_000;

async function fetchCaptions(request: Request, url: URL, env: VideosEnv, ctx?: ExecutionContext): Promise<Response> {
	const gated = await gateVideosUser(request, env, 'videos-aux', 240);
	if ('error' in gated) return gated.error;
	const rawUrl = (url.searchParams.get('url') || '').trim();
	if (!rawUrl) return jsonError('Caption url is required', 400);
	const rawResolver = (url.searchParams.get('resolver') || '').trim();
	let resolverOrigin = '';
	if (rawResolver) {
		const resolverBase = safeResolverBase(rawResolver);
		if (!resolverBase) return jsonError('Resolver URL must be https on a public host', 400);
		resolverOrigin = new URL(resolverBase).origin;
	}
	const validateCaptionUrl = (candidate: string): URL | null => {
		if (!captionHostAllowed(candidate, resolverOrigin)) return null;
		return isSafeHttpsUrl(candidate);
	};
	if (!validateCaptionUrl(rawUrl)) return jsonError('Caption URL host refused.', 403);
	const cache = videosCache();
	const cacheKey = cache
		? new Request(`https://cache.builder.internal/videos-captions/${encodeURIComponent(rawUrl)}`, { method: 'GET' })
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			return new Response(hit.body, {
				status: 200,
				headers: { 'content-type': 'text/vtt; charset=utf-8', 'cache-control': 'private, max-age=3600' },
			});
		}
	}
	try {
		const { response: res } = await safeFetch(
			rawUrl,
			{
				headers: {
					'user-agent': WEB_UA,
					accept: 'text/vtt, application/xml, text/xml, */*',
				},
				signal: AbortSignal.timeout(12_000),
			},
			validateCaptionUrl,
			3,
		);
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return jsonError('Could not load captions.', 502);
		}
		const buf = await readBoundedBytes(res, MAX_CAPTION_BYTES);
		if (!buf) return jsonError('Captions too large.', 413);
		const raw = decoder.decode(buf);
		const vtt = timedTextToVtt(raw);
		if (cache && cacheKey) {
			cachePut(
				cache,
				cacheKey,
				new Response(vtt, {
					status: 200,
					headers: { 'content-type': 'text/vtt; charset=utf-8', 'cache-control': 'public, max-age=3600' },
				}),
				ctx,
			);
		}
		return new Response(vtt, {
			status: 200,
			headers: {
				'content-type': 'text/vtt; charset=utf-8',
				'cache-control': 'private, max-age=3600',
			},
		});
	} catch {
		return jsonError('Could not load captions.', 502);
	}
}

async function fetchSponsorBlock(request: Request, url: URL, env: VideosEnv, ctx?: ExecutionContext): Promise<Response> {
	const gated = await gateVideosUser(request, env, 'videos-aux', 240);
	if ('error' in gated) return gated.error;
	const id = youtubeId(url.searchParams.get('id') || url.searchParams.get('url') || '');
	if (!id) return jsonError('Valid YouTube video id is required', 400);
	const cache = videosCache();
	const cacheKey = cache
		? new Request(`https://cache.builder.internal/videos-sb/${encodeURIComponent(id)}`, { method: 'GET' })
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			return new Response(hit.body, {
				status: 200,
				headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' },
			});
		}
	}
	const categories = '%5B%22sponsor%22%2C%22selfpromo%22%2C%22interaction%22%2C%22intro%22%2C%22outro%22%5D';
	const target = `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(id)}&categories=${categories}`;
	try {
		const res = await fetch(target, {
			headers: { accept: 'application/json' },
			signal: AbortSignal.timeout(4_000),
		});
		const segments = res.ok ? parseSponsorBlockSegments((await readBoundedText(res, 1_000_000)) || '') : [];
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
		}
		const body = JSON.stringify({ ok: true, segments });
		if (cache && cacheKey) {
			cachePut(
				cache,
				cacheKey,
				new Response(body, {
					status: 200,
					headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' },
				}),
				ctx,
			);
		}
		return new Response(body, {
			status: 200,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' },
		});
	} catch {
		return Response.json({ ok: true, segments: [] }, { headers: { 'cache-control': 'private, max-age=60' } });
	}
}

function isAllowedYouTubeChannelHost(raw: string): URL | null {
	const parsed = isSafeHttpsUrl(raw);
	if (!parsed) return null;
	const host = parsed.hostname.toLowerCase();
	if (host === 'www.youtube.com' || host === 'm.youtube.com') return parsed;
	return null;
}

function extractChannelIdFromHtml(html: string): string {
	const patterns = [
		/"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{1,64})"/,
		/channel_id=(UC[A-Za-z0-9_-]{1,64})/,
		/"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{1,64})"/,
		/<link[^>]+rel=["']canonical["'][^>]+href=["']https?:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{1,64})["']/i,
	];
	for (const re of patterns) {
		const m = html.match(re);
		if (m && CHANNEL_ID_RE.test(m[1])) return m[1];
	}
	return '';
}

async function resolveChannelIdFromUrl(
	rawUrl: string,
	ctx?: ExecutionContext,
): Promise<{ channelId?: string; error?: string; status?: number }> {
	const text = rawUrl.trim();
	if (CHANNEL_ID_RE.test(text)) return { channelId: text };
	const withScheme = text.includes('://') ? text : `https://${text}`;
	let parsed: URL;
	try {
		parsed = new URL(withScheme);
	} catch {
		return { error: 'Invalid channel URL.', status: 400 };
	}
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		return { error: 'Channel URL must be on youtube.com.', status: 400 };
	}
	const host = parsed.hostname.toLowerCase();
	if (host === 'youtu.be') {
		const vid = youtubeId(parsed.toString());
		if (!vid) return { error: 'Invalid YouTube URL.', status: 400 };
		parsed = new URL(`https://www.youtube.com/watch?v=${vid}`);
	} else if (host === 'youtube.com') {
		parsed.hostname = 'www.youtube.com';
		parsed.protocol = 'https:';
	} else if (host === 'www.youtube.com' || host === 'm.youtube.com') {
		parsed.protocol = 'https:';
	} else {
		return { error: 'Channel URL must be on youtube.com.', status: 400 };
	}

	const pathMatch = parsed.pathname.match(/\/channel\/(UC[A-Za-z0-9_-]{1,64})/);
	if (pathMatch) return { channelId: pathMatch[1] };
	const queryChan = parsed.searchParams.get('channel_id') || '';
	if (CHANNEL_ID_RE.test(queryChan)) return { channelId: queryChan };

	const pageUrl = parsed.toString();
	if (!isAllowedYouTubeChannelHost(pageUrl)) {
		return { error: 'Channel URL must be on youtube.com.', status: 400 };
	}
	const cache = videosCache();
	const cacheKey = cache
		? new Request(`https://cache.builder.internal/videos-chan-id/${encodeURIComponent(pageUrl)}`, { method: 'GET' })
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			const cachedId = (await hit.text()).trim();
			if (CHANNEL_ID_RE.test(cachedId)) return { channelId: cachedId };
		}
	}
	try {
		const { response: res } = await safeFetch(
			pageUrl,
			{
				headers: {
					'user-agent': WEB_UA,
					accept: 'text/html,application/xhtml+xml',
					'accept-language': 'en-US,en;q=0.9',
				},
				signal: AbortSignal.timeout(12_000),
			},
			isAllowedYouTubeChannelHost,
			3,
		);
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return { error: 'Could not load YouTube channel page.', status: res.status === 404 ? 404 : 502 };
		}
		const buf = await readBoundedBytes(res, MAX_CHANNEL_HTML_BYTES);
		if (!buf) return { error: 'Channel page too large.', status: 413 };
		const html = decoder.decode(buf);
		const found = extractChannelIdFromHtml(html);
		if (!found) return { error: 'Could not find channel ID.', status: 404 };
		if (cache && cacheKey) {
			cachePut(
				cache,
				cacheKey,
				new Response(found, {
					status: 200,
					headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' },
				}),
				ctx,
			);
		}
		return { channelId: found };
	} catch {
		return { error: 'Could not reach YouTube.', status: 502 };
	}
}

async function fetchChannel(request: Request, url: URL, env: VideosEnv, ctx?: ExecutionContext): Promise<Response> {
	const gated = await gateVideosUser(request, env, 'videos-aux', 240);
	if ('error' in gated) return gated.error;
	const rawId = (url.searchParams.get('id') || '').trim();
	const rawUrl = (url.searchParams.get('url') || '').trim();
	let channelId = '';
	if (rawId) {
		if (!CHANNEL_ID_RE.test(rawId)) return jsonError('Invalid channel id.', 400);
		channelId = rawId;
	} else if (rawUrl) {
		const resolved = await resolveChannelIdFromUrl(rawUrl, ctx);
		if (!resolved.channelId) return jsonError(resolved.error || 'Could not resolve channel.', resolved.status || 400);
		channelId = resolved.channelId;
	} else {
		return jsonError('Channel id or url is required.', 400);
	}

	const cache = videosCache();
	const cacheKey = cache
		? new Request(`https://cache.builder.internal/videos-chan-feed/${encodeURIComponent(channelId)}`, { method: 'GET' })
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			return new Response(hit.body, {
				status: 200,
				headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' },
			});
		}
	}

	const feedUrl = channelFeedUrl(channelId);
	try {
		const res = await fetch(feedUrl, {
			headers: {
				'user-agent': WEB_UA,
				accept: 'application/atom+xml, application/xml, text/xml',
			},
			signal: AbortSignal.timeout(12_000),
		});
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return jsonError('Could not load channel feed.', res.status === 404 ? 404 : 502);
		}
		const buf = await readBoundedBytes(res, MAX_CHANNEL_FEED_BYTES);
		if (!buf) return jsonError('Channel feed too large.', 413);
		const xml = decoder.decode(buf);
		const parsed = parseYouTubeChannelFeed(xml);
		const body = JSON.stringify({
			ok: true,
			channelId: parsed.channelId || channelId,
			title: parsed.title,
			feedUrl: parsed.feedUrl || feedUrl,
			videos: parsed.videos,
		});
		if (cache && cacheKey) {
			cachePut(
				cache,
				cacheKey,
				new Response(body, {
					status: 200,
					headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' },
				}),
				ctx,
			);
		}
		return new Response(body, {
			status: 200,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' },
		});
	} catch {
		return jsonError('Could not reach YouTube.', 502);
	}
}
