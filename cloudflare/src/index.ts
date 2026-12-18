import { objectUrl, regionFor, sign } from '../../website/public/web/s3.js';
import { cleanupDatabase, clientIp, currentUser, handleAuth, rateLimits } from './auth.ts';
import {
	FEED_TIMEOUT_MS,
	isFyydHost,
	isOpenMeteoHost,
	isSafeHttpsUrl,
	isSafePublicUrl,
	isYahooHost,
	jsonError,
	MAX_FEED_BYTES,
	MAX_S3_BYTES,
	readBoundedBytes,
	readBoundedPrefix,
	readBoundedText,
	safeFetch,
	UPSTREAM_TIMEOUT_MS,
	s3EndpointOk,
	textError,
	USER_AGENT,
	withApiSecurityHeaders,
} from './safe.ts';
import { FEED_CACHE_CONTROL } from '../../website/public/web/media.js';
import { fyydToItunes, trimOversizedFeed } from './podcasts.ts';
import {
	ampUrl,
	extractArticle,
	fetchUrl,
	nextFetchUrl,
	siteStrategies,
	SOCIAL_CRAWLER_UA,
	waybackLookupUrl,
	waybackCdxUrl,
	waybackSnapshotsFromCdx,
	isWaybackSnapshotUrl,
	looksBlocked,
	looksPaywalled,
	stripArchiveChrome,
} from '../../website/public/web/reads.js';
import { handleAi } from './ai.ts';
import { handleArticleAudio, refreshSpeechSession } from './article-audio.ts';
import { handleVideos } from './videos.ts';
import { handleVault } from './vault.ts';

export interface Env {
	ASSETS: { fetch: (request: Request) => Promise<Response> };
	DB?: D1Database;
	VAULT?: R2Bucket;
	XAI_API_KEY?: string;
	XAI_REFRESH_TOKEN?: string;
	SIGNUP_CODE?: string;
	STREAM_SECRET?: string;
}

const STATIC = /\.(css|js|mjs|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|webmanifest)$/i;

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === '/api/up') {
			return withApiSecurityHeaders(Response.json({ ok: true, service: 'builder-launcher' }));
		}
		if (url.pathname.startsWith('/api/')) {
			if (!apiAllowed(request)) return withApiSecurityHeaders(jsonError('Origin not allowed', 403));
			return withApiSecurityHeaders(await handleApi(request, url, env, ctx));
		}
		if (STATIC.test(url.pathname) || url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest') {
			const asset = await env.ASSETS.fetch(request);
			if (asset.status !== 404) return withPwaHeaders(asset);
		}
		if (url.pathname === '/' || url.pathname === '/index.html') {
			const index = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
			return withPwaHeaders(index);
		}
		const asset = await env.ASSETS.fetch(request);
		if (asset.status !== 404) return withPwaHeaders(asset);
		const index = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
		return withPwaHeaders(index);
	},
	async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		ctx.waitUntil(
			refreshSpeechSession({
				VAULT: env.VAULT,
				XAI_API_KEY: env.XAI_API_KEY,
				XAI_REFRESH_TOKEN: env.XAI_REFRESH_TOKEN,
			}),
		);
		if (env.DB) {
			ctx.waitUntil(cleanupDatabase(env.DB));
		}
	},
};

async function handleApi(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
	try {
		if (url.pathname.startsWith('/api/auth/') || url.pathname === '/api/vault' || url.pathname === '/api/waitlist') {
			if (!env.DB) return jsonError('Account sync is not configured on this Worker', 503);
			const auth = await handleAuth(request, url, { DB: env.DB, SIGNUP_CODE: env.SIGNUP_CODE });
			if (auth) return auth;
			const vault = await handleVault(request, url, { DB: env.DB, VAULT: env.VAULT });
			if (vault) return vault;
		}
		if ((url.pathname === '/api/s3/get' || url.pathname === '/api/s3/put') && request.method === 'POST') {
			const gated = await requireUserAndLimit(request, env, 's3', 60, 60 * 60);
			if (gated) return gated;
			return url.pathname === '/api/s3/get' ? s3Get(request) : s3Put(request);
		}
		if (url.pathname === '/api/yahoo/search' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'yahoo-m', max: 60, windowSec: 60 },
					{ bucket: 'yahoo-h', max: 600, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'yahoo-m', max: 600, windowSec: 60 },
					{ bucket: 'yahoo-h', max: 10_000, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return yahooSearch(url.searchParams.get('q') || '', ctx);
		}
		if (url.pathname === '/api/yahoo/chart' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'yahoo-m', max: 60, windowSec: 60 },
					{ bucket: 'yahoo-h', max: 600, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'yahoo-m', max: 600, windowSec: 60 },
					{ bucket: 'yahoo-h', max: 10_000, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return yahooChart(
				url.searchParams.get('symbol') || '',
				url.searchParams.get('range') || '1d',
				url.searchParams.get('interval') || '1d',
				ctx,
			);
		}
		if (url.pathname === '/api/yahoo/timeseries' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'yahoo-m', max: 60, windowSec: 60 },
					{ bucket: 'yahoo-h', max: 600, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'yahoo-m', max: 600, windowSec: 60 },
					{ bucket: 'yahoo-h', max: 10_000, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return yahooTimeseries(url.searchParams.get('symbol') || '', ctx);
		}
		if (url.pathname === '/api/podcasts/search' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'podcasts-m', max: 20, windowSec: 60 },
					{ bucket: 'podcasts-h', max: 120, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'podcasts-m', max: 120, windowSec: 60 },
					{ bucket: 'podcasts-h', max: 1_200, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return itunesSearch(url.searchParams.get('q') || '', ctx);
		}
		if (url.pathname === '/api/feed' && request.method === 'GET') {
			const gated = await requireUserAndLimit(request, env, 'feed', 180, 60 * 60);
			if (gated) return gated;
			return fetchFeed(url.searchParams.get('url') || '', request, ctx);
		}
		if ((url.pathname === '/api/articles' || url.pathname === '/api/read') && request.method === 'GET') {
			const gated = await requireUserAndLimit(request, env, 'articles', 60, 60 * 60);
			if (gated) return gated;
			return fetchArticle(url.searchParams.get('url') || '', ctx);
		}
		if (url.pathname === '/api/articles/extract' && request.method === 'POST') {
			const gated = await requireUserAndLimit(request, env, 'articles-extract', 240, 60 * 60);
			if (gated) return gated;
			return extractClientArticle(request);
		}
		const videos = await handleVideos(request, url, { DB: env.DB, VAULT: env.VAULT, STREAM_SECRET: env.STREAM_SECRET }, ctx);
		if (videos) return videos;
		if (url.pathname === '/api/articles/audio') {
			if (!env.DB) return jsonError('Account sync is not configured on this Worker', 503);
			const audio = await handleArticleAudio(request, url, {
				DB: env.DB,
				VAULT: env.VAULT,
				XAI_API_KEY: env.XAI_API_KEY,
				XAI_REFRESH_TOKEN: env.XAI_REFRESH_TOKEN,
			});
			if (audio) return audio;
		}
		if (url.pathname === '/api/weather/search' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'weather-m', max: 30, windowSec: 60 },
					{ bucket: 'weather-h', max: 240, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'weather-m', max: 180, windowSec: 60 },
					{ bucket: 'weather-h', max: 2_400, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return weatherSearch(url.searchParams.get('q') || '', ctx);
		}
		if (url.pathname === '/api/weather/forecast' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'weather-m', max: 30, windowSec: 60 },
					{ bucket: 'weather-h', max: 240, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'weather-m', max: 180, windowSec: 60 },
					{ bucket: 'weather-h', max: 2_400, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return weatherForecast(url.searchParams.get('lat') || '', url.searchParams.get('lon') || '', ctx);
		}
		if (url.pathname === '/api/weather/air' && request.method === 'GET') {
			const limited = await publicOrUserLimits(
				request,
				env,
				[
					{ bucket: 'weather-m', max: 30, windowSec: 60 },
					{ bucket: 'weather-h', max: 240, windowSec: 60 * 60 },
				],
				[
					{ bucket: 'weather-m', max: 180, windowSec: 60 },
					{ bucket: 'weather-h', max: 2_400, windowSec: 60 * 60 },
				],
			);
			if (limited) return limited;
			return weatherAir(url.searchParams.get('lat') || '', url.searchParams.get('lon') || '', ctx);
		}
		if (url.pathname === '/api/ai/hermes/probe') {
			const gated = await requireUserAndLimit(request, env, 'ai-probe', 30, 60 * 60);
			if (gated) return gated;
		} else if (url.pathname.startsWith('/api/ai/')) {
			const gated = await requireUserAndLimits(request, env, [
				{ bucket: 'ai', max: 60, windowSec: 60 * 60 },
				{ bucket: 'ai-day', max: 300, windowSec: 24 * 60 * 60 },
			]);
			if (gated) return gated;
		}
		const ai = await handleAi(request, url);
		if (ai) return ai;
		return jsonError('Not found', 404);
	} catch (err) {
		console.error('api error', err);
		return jsonError('Upstream request failed', 502);
	}
}

type LimitWindow = { bucket: string; max: number; windowSec: number };

async function requireUserAndLimit(
	request: Request,
	env: Env,
	bucket: string,
	max: number,
	windowSec: number,
): Promise<Response | null> {
	return requireUserAndLimits(request, env, [{ bucket, max, windowSec }]);
}

async function requireUserAndLimits(
	request: Request,
	env: Env,
	windows: LimitWindow[],
): Promise<Response | null> {
	if (!env.DB) return jsonError('Account sync is not configured on this Worker', 503);
	const user = await currentUser(request, { DB: env.DB });
	if (!user) return jsonError('Not signed in', 401);
	return rateLimits(
		env.DB,
		windows.map((w) => ({ key: `${w.bucket}:${user.id}`, max: w.max, windowSec: w.windowSec })),
	);
}

async function publicIpLimits(
	request: Request,
	env: Env,
	windows: LimitWindow[],
): Promise<Response | null> {
	if (!env.DB) return null;
	const ip = clientIp(request) || 'anon';
	return rateLimits(
		env.DB,
		windows.map((w) => ({ key: `pub:${w.bucket}:${ip}`, max: w.max, windowSec: w.windowSec })),
	);
}

async function publicOrUserLimits(
	request: Request,
	env: Env,
	anonWindows: LimitWindow[],
	authedWindows: LimitWindow[],
): Promise<Response | null> {
	if (!env.DB) return null;
	if (request.headers.has('authorization')) {
		const user = await currentUser(request, { DB: env.DB });
		if (user) {
			return rateLimits(
				env.DB,
				authedWindows.map((w) => ({ key: `user:${w.bucket}:${user.id}`, max: w.max, windowSec: w.windowSec })),
			);
		}
	}
	return publicIpLimits(request, env, anonWindows);
}

type Creds = { endpoint: string; bucket: string; accessKey: string; secretKey: string };
const MAX_S3_PUT_JSON_BYTES = Math.ceil((MAX_S3_BYTES * 4) / 3) + 65_536;
const MAX_PROXY_JSON_BYTES = 2_000_000;
const YAHOO_SYMBOL = /^[A-Z0-9^][A-Z0-9.\-^=]{0,11}$/;

function parseCreds(body: Record<string, unknown>): { creds: Creds } | { error: Response } {
	const creds = {
		endpoint: String(body.endpoint || '').trim(),
		bucket: String(body.bucket || '').trim(),
		accessKey: String(body.accessKey || '').trim(),
		secretKey: String(body.secretKey || '').trim(),
	};
	if (!creds.endpoint || !creds.bucket || !creds.accessKey || !creds.secretKey) {
		return { error: jsonError('endpoint, bucket, access key, and secret key are required', 400) };
	}
	if (!s3EndpointOk(creds.endpoint)) return { error: jsonError('S3 endpoint must be https on a public host', 400) };
	return { creds };
}

async function s3Get(request: Request): Promise<Response> {
	const rawBytes = await readBoundedBytes(request, 65_536);
	if (!rawBytes) return jsonError('Request too large', 413);
	let body: Record<string, unknown>;
	try {
		body = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required', 400);
	}
	const parsed = parseCreds(body);
	if ('error' in parsed) return parsed.error;
	const result = await s3Fetch('GET', parsed.creds, new Uint8Array(0));
	if ('error' in result) return result.error;
	return new Response(result.bytes, {
		headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
	});
}

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeBase64(b64: string): Uint8Array | null {
	const clean = /\s/.test(b64) ? b64.replace(/\s+/g, '') : b64;
	if (!clean || clean.length % 4 === 1 || !BASE64_RE.test(clean)) return null;
	const bufCtor = (globalThis as unknown as { Buffer?: { from(input: string, encoding: string): Uint8Array } }).Buffer;
	if (bufCtor && typeof bufCtor.from === 'function') {
		const buf = bufCtor.from(clean, 'base64');
		return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
	}
	try {
		const bin = atob(clean);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	} catch {
		return null;
	}
}

async function s3Put(request: Request): Promise<Response> {
	const rawBytes = await readBoundedBytes(request, MAX_S3_PUT_JSON_BYTES);
	if (!rawBytes) return jsonError('Backup too large', 413);
	let body: Record<string, unknown>;
	try {
		body = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required', 400);
	}
	const parsed = parseCreds(body);
	if ('error' in parsed) return parsed.error;
	const b64 = String(body.bodyB64 || '');
	if (!b64) return jsonError('bodyB64 is required', 400);
	if (Math.floor((b64.length * 3) / 4) > MAX_S3_BYTES + 4) return jsonError('Backup too large', 413);
	const raw = decodeBase64(b64);
	if (!raw) return jsonError('Invalid base64 payload', 400);
	if (raw.length > MAX_S3_BYTES) return jsonError('Backup too large', 413);
	const result = await s3Fetch('PUT', parsed.creds, raw, { 'content-type': 'application/octet-stream' });
	if ('error' in result) return result.error;
	return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}

async function s3Fetch(
	method: string,
	creds: Creds,
	payload: Uint8Array,
	extraHeaders: Record<string, string> = {},
): Promise<{ bytes: Uint8Array } | { error: Response }> {
	const url = objectUrl(creds.endpoint, creds.bucket);
	const now = new Date();
	const p = (n: number) => String(n).padStart(2, '0');
	const amzDate = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}T${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}Z`;
	const signed = await sign({
		method,
		url,
		accessKey: creds.accessKey,
		secretKey: creds.secretKey,
		region: regionFor(creds.endpoint),
		payload,
		amzDate,
		extraHeaders,
	});
	const headers: Record<string, string> = {};
	for (const [k, v] of Object.entries(signed)) {
		if (k === 'host') continue;
		headers[k === 'authorization' ? 'Authorization' : k === 'content-type' ? 'Content-Type' : k] = v;
	}
	let res: Response;
	try {
		({ response: res } = await safeFetch(
			url,
			{
				method,
				headers,
				body: method === 'GET' ? undefined : payload,
				signal: AbortSignal.timeout(20_000),
			},
			isSafeHttpsUrl,
			3,
		));
	} catch (err) {
		const msg = err instanceof Error ? err.message : '';
		if (/redirect|host/i.test(msg)) return { error: jsonError('S3 endpoint must be https on a public host', 400) };
		return { error: jsonError('Upstream request failed', 502) };
	}
	const bytes = await readBoundedBytes(res, MAX_S3_BYTES);
	if (!bytes) return { error: jsonError('Backup too large', 413) };
	if (!res.ok) {
		const snippet = new TextDecoder().decode(bytes).replace(/\s+/g, ' ').slice(0, 180);
		if (res.status === 403) return { error: jsonError('S3 access denied', 502) };
		if (res.status === 404) {
			return { error: jsonError(method === 'PUT' ? 'S3 bucket not found' : 'No backup in that bucket', 502) };
		}
		return { error: jsonError(`S3 HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`, 502) };
	}
	return { bytes };
}

export function safeYahooSymbol(raw: string): string {
	const s = String(raw || '').trim().toUpperCase();
	if (!s || s.length > 12 || s.includes('..') || !YAHOO_SYMBOL.test(s)) return '';
	return s;
}

async function yahooSearch(q: string, ctx: ExecutionContext): Promise<Response> {
	const query = q.trim().slice(0, 80);
	if (!query) return jsonError('q is required');
	const target = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=8&newsCount=0&listsCount=0`;
	return cachedPublicJson(`yahoo-search:${query.toLowerCase()}`, 300, ctx, () => proxyJson(target, 'query1.finance.yahoo.com'));
}

async function yahooChart(symbol: string, rangeRaw: string, intervalRaw: string, ctx: ExecutionContext): Promise<Response> {
	if (!symbol.trim()) return jsonError('symbol is required');
	const s = safeYahooSymbol(symbol);
	if (!s) return jsonError('Invalid symbol', 400);
	const range = ['1d', '5d', '1mo', '3mo', '1y', '5y', '10y'].includes(rangeRaw) ? rangeRaw : '1d';
	const interval = ['5m', '15m', '1d', '1wk'].includes(intervalRaw) ? intervalRaw : '1d';
	const target = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=${interval}&range=${range}&includePrePost=true`;
	return cachedPublicJson(`yahoo-chart:${s}:${range}:${interval}`, 30, ctx, () => proxyJson(target, 'query1.finance.yahoo.com'));
}

async function yahooTimeseries(symbol: string, ctx: ExecutionContext): Promise<Response> {
	if (!symbol.trim()) return jsonError('symbol is required');
	const s = safeYahooSymbol(symbol);
	if (!s) return jsonError('Invalid symbol', 400);
	const now = Math.floor(Date.now() / 1000);
	const start = now - 400 * 86_400;
	const types = 'trailingPeRatio,trailingMarketCap,trailingDividendYield,trailingDilutedEPS';
	const target = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(s)}?symbol=${encodeURIComponent(s)}&type=${types}&period1=${start}&period2=${now}`;
	return cachedPublicJson(`yahoo-ts:${s}`, 600, ctx, () => proxyJson(target, 'query1.finance.yahoo.com'));
}

async function itunesSearch(q: string, ctx: ExecutionContext): Promise<Response> {
	const query = q.trim().slice(0, 80);
	if (!query) return jsonError('q is required');
	return cachedPublicJson(`podcasts-search:${query.toLowerCase()}`, 300, ctx, async () => {
		// Cloudflare rate-limits Worker subrequests to itunes.apple.com (429
		// "itunes-apple-com|general|<cf-ip>"). The PWA hits Apple from the
		// browser (CORS *). This endpoint uses fyyd so search still works
		// when Apple is blocked or the client cannot call itunes directly.
		const target = `https://api.fyyd.de/0.2/search/podcast?term=${encodeURIComponent(query)}&count=8`;
		const url = isSafeHttpsUrl(target);
		if (!url || !isFyydHost(url.hostname)) return jsonError('Host not allowed');
		const res = await fetch(url.toString(), {
			headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
		});
		const text = await readBoundedText(res, MAX_PROXY_JSON_BYTES);
		if (!res.ok || text === null) return jsonError('Podcast search failed', 502);
		return new Response(fyydToItunes(text), {
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
		});
	});
}

async function cachedPublicJson(
	cacheKeyToken: string,
	ttlSec: number,
	ctx: ExecutionContext,
	produce: () => Promise<Response>,
): Promise<Response> {
	const cache = workerCache();
	const key = new Request(`https://cache.builder.internal/${encodeURIComponent(cacheKeyToken)}`, { method: 'GET' });
	if (cache) {
		const hit = await cache.match(key);
		if (hit) {
			const headers = new Headers(hit.headers);
			headers.set('cache-control', 'no-store');
			return new Response(hit.body, { status: hit.status, headers });
		}
	}
	const res = await produce();
	if (cache && res.status === 200) {
		const storedHeaders = new Headers(res.headers);
		storedHeaders.set('cache-control', `public, max-age=${ttlSec}`);
		const toStore = new Response(res.clone().body, { status: 200, headers: storedHeaders });
		ctx.waitUntil(cache.put(key, toStore).catch(() => {}));
	}
	return res;
}

async function proxyJson(target: string, expectedHost: string): Promise<Response> {
	const url = isSafeHttpsUrl(target);
	if (!url) return jsonError('Bad URL');
	if (url.hostname !== expectedHost) return jsonError('Host not allowed');
	if (!isYahooHost(url.hostname)) return jsonError('Host not allowed');
	const res = await fetch(url.toString(), {
		headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
		signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
	});
	const text = await readBoundedText(res, MAX_PROXY_JSON_BYTES);
	if (text === null) return jsonError('Upstream response too large', 502);
	return new Response(text, {
		status: res.ok ? 200 : res.status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}

type ArticleHtml = { html: string; url: string } | { error: string; status: number };

async function fetchArticleHtml(start: string, ua: string, referer = ''): Promise<ArticleHtml> {
	if (!isSafePublicUrl(start)) return { error: 'Article URL must be http or https on a public host', status: 400 };
	let current = start;
	const seen = new Set<string>();
	for (let hop = 0; hop < 8; hop++) {
		if (seen.has(current)) return { error: 'Too many redirects', status: 502 };
		seen.add(current);
		const res = await fetch(current, {
			headers: {
				'user-agent': ua,
				accept: 'text/html,application/xhtml+xml',
				...(referer ? { referer } : {}),
			},
			redirect: 'manual',
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
		});
		if (res.status >= 300 && res.status < 400) {
			const loc = res.headers.get('location');
			try { await res.body?.cancel(); } catch { /* ignore */ }
			if (!loc) return { error: 'Article redirect had no location', status: 502 };
			const next = nextFetchUrl(current, loc);
			if (!next || !isSafePublicUrl(next)) return { error: 'Article redirect left the public web', status: 502 };
			current = next;
			continue;
		}
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return { error: `Article HTTP ${res.status}`, status: 502 };
		}
		const type = res.headers.get('content-type') || '';
		if (/pdf|image\//i.test(type)) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return { error: 'That link is not an article', status: 400 };
		}
		const buf = await readBoundedBytes(res, 1_500_000);
		if (!buf) return { error: 'Article too large', status: 413 };
		return { html: new TextDecoder().decode(buf), url: current };
	}
	return { error: 'Too many redirects', status: 502 };
}

type ArticleAttempt = { url: string; ua: string; referer?: string; archive: boolean };

async function waybackAttempts(start: string): Promise<ArticleAttempt[]> {
	const out: ArticleAttempt[] = [];
	const cdx = waybackCdxUrl(start);
	if (cdx) {
		try {
			const res = await fetch(cdx, {
				headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
				signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
			});
			if (res.ok) {
				const buf = await readBoundedBytes(res, 200_000);
				if (buf) {
					for (const url of waybackSnapshotsFromCdx(new TextDecoder().decode(buf))) {
						out.push({ url, ua: USER_AGENT, archive: true });
					}
				}
			} else {
				try { await res.body?.cancel(); } catch { /* ignore */ }
			}
		} catch { /* CDX is best-effort; fall back to the newest-snapshot lookup */ }
	}
	const lookup = waybackLookupUrl(start);
	if (lookup) out.push({ url: lookup, ua: USER_AGENT, archive: true });
	return out.slice(0, 4);
}

// Native clients (iOS, Omarchy desk) fetch article HTML from their own
// residential IP using the BPC-style strategy ladder, then POST it here for
// extraction. This reuses the one shared extractor and returns the same
// block/paywall classification the server ladder uses, so the client can
// decide whether to try the next strategy. Archives stay server-side.
async function extractClientArticle(request: Request): Promise<Response> {
	const rawBytes = await readBoundedBytes(request, MAX_PROXY_JSON_BYTES);
	if (!rawBytes) return jsonError('Request too large', 413);
	let body: Record<string, unknown>;
	try {
		body = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
	} catch {
		return jsonError('Expected JSON body', 400);
	}
	const pageUrl = fetchUrl(String(body.url || ''));
	if (!pageUrl || !isSafePublicUrl(pageUrl)) return jsonError('Article URL must be http or https on a public host');
	const html = String(body.html || '');
	if (!html) return jsonError('Missing html', 400);
	const rawAmp = ampUrl(html, pageUrl);
	const amp = rawAmp && isSafePublicUrl(rawAmp) ? rawAmp : null;
	const article = extractArticle(html, pageUrl);
	if (!article) {
		return Response.json(
			{ url: pageUrl, title: '', publication: '', text: '', blocked: false, paywalled: false, ampUrl: amp },
			{ headers: { 'cache-control': 'no-store' } },
		);
	}
	const blocked = looksBlocked(html, article.text, article.title);
	const paywalled = Boolean(article.paywalled) || looksPaywalled(html, article.text);
	return Response.json(
		{
			url: pageUrl,
			title: article.title,
			publication: article.publication,
			text: article.text,
			blocked,
			paywalled,
			ampUrl: amp,
		},
		{ headers: { 'cache-control': 'no-store' } },
	);
}

async function fetchArticle(raw: string, ctx: ExecutionContext): Promise<Response> {
	const start = fetchUrl(raw);
	if (!start || !isSafePublicUrl(start)) return jsonError('Article URL must be http or https on a public host');
	const cache = workerCache();
	const cacheKey = cache
		? new Request(`https://cache.builder.internal/article/${encodeURIComponent(start)}`, { method: 'GET' })
		: null;
	if (cache && cacheKey) {
		const hit = await cache.match(cacheKey);
		if (hit) {
			const headers = new Headers(hit.headers);
			headers.set('cache-control', 'no-store');
			return new Response(hit.body, { status: hit.status, headers });
		}
	}
	let firstError: { error: string; status: number } | null = null;
	let teaser: { url: string; title: string; publication: string; text: string } | null = null;
	let canonical = start;
	// Live attempts: the page as itself, then any BPC-style site strategy
	// (crawler UA or social referer), then the social crawler. AMP copies
	// advertised by a fetched page join the queue. Archives come last.
	const live: ArticleAttempt[] = [{ url: start, ua: USER_AGENT, archive: false }];
	for (const strategy of siteStrategies(start)) {
		live.push({ url: start, ua: strategy.ua || USER_AGENT, referer: strategy.referer, archive: false });
	}
	live.push({ url: start, ua: SOCIAL_CRAWLER_UA, archive: false });
	const noteError = (res: { error: string; status: number }): Response | null => {
		if (res.error === 'That link is not an article' || res.error === 'Article too large') {
			return jsonError(res.error, res.status);
		}
		if (!firstError) firstError = res;
		return null;
	};
	const consider = (attempt: ArticleAttempt, res: { html: string; url: string }): Response | null => {
		if (!attempt.archive) canonical = res.url;
		if (attempt.archive && !isWaybackSnapshotUrl(res.url)) return null;
		const html = attempt.archive ? stripArchiveChrome(res.html) : res.html;
		const article = extractArticle(html, attempt.archive ? start : res.url);
		if (!article) return null;
		if (looksBlocked(html, article.text, article.title)) return null;
		const url = attempt.archive ? canonical : res.url;
		if (article.paywalled || looksPaywalled(html, article.text)) {
			if (!teaser) teaser = { url, ...article };
			return null;
		}
		const payload = JSON.stringify({ url, title: article.title, publication: article.publication, text: article.text });
		if (cache && cacheKey) {
			ctx.waitUntil(
				cache
					.put(
						cacheKey,
						new Response(payload, {
							status: 200,
							headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=1800' },
						}),
					)
					.catch(() => {}),
			);
		}
		return new Response(payload, {
			status: 200,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
		});
	};
	try {
		const tried = new Set<string>();
		for (let i = 0; i < live.length && i < 8; i++) {
			const attempt = live[i];
			const key = `${attempt.url}|${attempt.ua}|${attempt.referer || ''}`;
			if (tried.has(key)) continue;
			tried.add(key);
			const res = await fetchArticleHtml(attempt.url, attempt.ua, attempt.referer || '');
			if ('error' in res) {
				const fatal = noteError(res);
				if (fatal) return fatal;
				continue;
			}
			const amp = ampUrl(res.html, res.url);
			if (amp && isSafePublicUrl(amp) && !live.some((a) => a.url === amp)) {
				live.push({ url: amp, ua: USER_AGENT, archive: false });
			}
			const out = consider(attempt, res);
			if (out) return out;
		}
		for (const attempt of await waybackAttempts(start)) {
			const res = await fetchArticleHtml(attempt.url, attempt.ua);
			if ('error' in res) {
				const fatal = noteError(res);
				if (fatal) return fatal;
				continue;
			}
			const out = consider(attempt, res);
			if (out) return out;
		}
		if (teaser) {
			return Response.json(teaser, { headers: { 'cache-control': 'no-store' } });
		}
		const err = firstError as { error: string; status: number } | null;
		if (err) return jsonError(err.error, err.status);
		return jsonError('Could not read that page', 422);
	} catch {
		return jsonError('Article timed out', 504);
	}
}

async function fetchFeed(raw: string, request: Request, ctx: ExecutionContext): Promise<Response> {
	const url = isSafePublicUrl(raw);
	if (!url) return textError('Feed URL must be http or https on a public host');
	const cache = workerCache();
	const cacheKey = new Request(request.url, { method: 'GET' });
	if (cache) {
		const hit = await cache.match(cacheKey);
		if (hit) return hit;
	}
	try {
		const { response: res } = await safeFetch(
			url.toString(),
			{
				headers: { 'user-agent': USER_AGENT, accept: 'application/rss+xml, application/xml, text/xml, */*' },
				signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
			},
			isSafePublicUrl,
			5,
		);
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return textError(`Feed HTTP ${res.status}`, 502);
		}
		const { bytes, truncated } = await readBoundedPrefix(res, MAX_FEED_BYTES);
		let body: Uint8Array = bytes;
		const headers: Record<string, string> = {
			'content-type': 'application/xml; charset=utf-8',
			'cache-control': FEED_CACHE_CONTROL,
		};
		if (truncated) {
			const trimmed = trimOversizedFeed(bytes);
			if (!trimmed) return textError('Feed too large', 413);
			body = trimmed;
			headers['x-feed-truncated'] = '1';
		}
		const response = new Response(body, { headers });
		if (cache) ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
		return response;
	} catch (err) {
		const msg = err instanceof Error ? err.message : '';
		if (/redirect|host/i.test(msg)) return textError('Feed URL must be http or https on a public host', 400);
		return textError('Feed timed out', 504);
	}
}

function workerCache(): Cache | null {
	try {
		return typeof caches !== 'undefined' ? caches.default : null;
	} catch {
		return null;
	}
}

async function weatherSearch(q: string, ctx: ExecutionContext): Promise<Response> {
	const query = q.trim().slice(0, 80);
	if (query.length < 2) return jsonError('q is required');
	const target = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
	return cachedPublicJson(`weather-search:${query.toLowerCase()}`, 3600, ctx, () => proxyOpenMeteo(target));
}

async function weatherForecast(latRaw: string, lonRaw: string, ctx: ExecutionContext): Promise<Response> {
	const coords = weatherCoords(latRaw, lonRaw);
	if (!coords) return jsonError('lat and lon are required');
	const latKey = coords.lat.toFixed(2);
	const lonKey = coords.lon.toFixed(2);
	const target =
		`https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(coords.lat))}` +
		`&longitude=${encodeURIComponent(String(coords.lon))}` +
		'&current=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure,visibility,cloud_cover,is_day,dew_point_2m' +
		'&hourly=temperature_2m,weather_code,precipitation_probability,uv_index,is_day' +
		'&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max' +
		'&forecast_days=7&timezone=auto&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm';
	return cachedPublicJson(`weather-forecast:${latKey}:${lonKey}`, 600, ctx, () => proxyOpenMeteo(target));
}

async function weatherAir(latRaw: string, lonRaw: string, ctx: ExecutionContext): Promise<Response> {
	const coords = weatherCoords(latRaw, lonRaw);
	if (!coords) return jsonError('lat and lon are required');
	const latKey = coords.lat.toFixed(2);
	const lonKey = coords.lon.toFixed(2);
	const target =
		`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${encodeURIComponent(String(coords.lat))}` +
		`&longitude=${encodeURIComponent(String(coords.lon))}` +
		'&current=us_aqi,european_aqi';
	return cachedPublicJson(`weather-air:${latKey}:${lonKey}`, 600, ctx, () => proxyOpenMeteo(target));
}

export function weatherCoords(latRaw: string, lonRaw: string): { lat: number; lon: number } | null {
	const latStr = String(latRaw || '').trim();
	const lonStr = String(lonRaw || '').trim();
	if (latStr === '' || lonStr === '') return null;
	const lat = Number(latStr);
	const lon = Number(lonStr);
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
	return { lat, lon };
}

async function proxyOpenMeteo(target: string): Promise<Response> {
	const url = isSafeHttpsUrl(target);
	if (!url || !isOpenMeteoHost(url.hostname)) return jsonError('Host not allowed');
	const res = await fetch(url.toString(), {
		headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
		signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
	});
	const text = await readBoundedText(res, MAX_PROXY_JSON_BYTES);
	if (text === null) return jsonError('Upstream response too large', 502);
	return new Response(text, {
		status: res.ok ? 200 : res.status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}

function apiAllowed(request: Request): boolean {
	const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').trim().toLowerCase();
	if (fetchSite === 'cross-site') return false;
	const origin = request.headers.get('Origin');
	if (!origin) return true;
	try {
		return new URL(origin).origin === new URL(request.url).origin;
	} catch {
		return false;
	}
}

const PWA_CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob: https:",
	"media-src 'self' data: blob: https:",
	"font-src 'self' data:",
	"connect-src 'self' https:",
	"worker-src 'self'",
	"manifest-src 'self'",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
].join('; ');

export function withPwaHeaders(res: Response): Response {
	const headers = new Headers(res.headers);
	headers.set('cache-control', 'no-cache');
	headers.set('x-content-type-options', 'nosniff');
	headers.set('x-frame-options', 'DENY');
	headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
	headers.set('content-security-policy', PWA_CSP);
	return new Response(res.body, { status: res.status, headers });
}
