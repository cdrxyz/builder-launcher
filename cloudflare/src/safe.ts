const PRIVATE_HOST =
	/^(localhost|127\.\d+\.\d+\.\d+|0\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|.*\.local|metadata\.google\.internal)$/i;

export const MAX_S3_BYTES = 4_000_000;
export const MAX_FEED_BYTES = 24_000_000;
export const UPSTREAM_TIMEOUT_MS = 12_000;
export const USER_AGENT = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 BuilderLauncher';

export function isSafePublicUrl(raw: string): URL | null {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	if (url.username || url.password) return null;
	const host = url.hostname.toLowerCase();
	if (PRIVATE_HOST.test(host)) return null;
	if (host.includes(':')) return null;
	return url;
}

export function isSafeHttpsUrl(raw: string): URL | null {
	const url = isSafePublicUrl(raw);
	if (!url || url.protocol !== 'https:') return null;
	return url;
}

export async function safeFetch(
	startUrl: string,
	init: RequestInit,
	validate: (raw: string) => URL | null = isSafeHttpsUrl,
	maxHops = 5,
): Promise<{ response: Response; url: string }> {
	let current = validate(startUrl)?.toString() || '';
	if (!current) throw new Error('Host not allowed');
	const seen = new Set<string>();
	for (let hop = 0; hop <= maxHops; hop++) {
		if (seen.has(current)) throw new Error('Too many redirects');
		seen.add(current);
		const res = await fetch(current, { ...init, redirect: 'manual' });
		if (res.status >= 300 && res.status < 400) {
			const loc = res.headers.get('location');
			try { await res.body?.cancel(); } catch { /* ignore */ }
			if (!loc) throw new Error('Redirect had no location');
			let resolved: string;
			try {
				resolved = new URL(loc, current).toString();
			} catch {
				throw new Error('Bad redirect URL');
			}
			const next = validate(resolved)?.toString() || '';
			if (!next) throw new Error('Redirect left the public web');
			current = next;
			continue;
		}
		return { response: res, url: current };
	}
	throw new Error('Too many redirects');
}

export async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array | null> {
	const declared = Number(res.headers.get('content-length') || 0);
	if (Number.isFinite(declared) && declared > maxBytes) {
		try { await res.body?.cancel(); } catch { /* ignore */ }
		return null;
	}
	if (!res.body) return new Uint8Array(0);
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > maxBytes) {
				try { await reader.cancel(); } catch { /* ignore */ }
				return null;
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

export function isYahooHost(host: string): boolean {
	return host === 'query1.finance.yahoo.com' || host === 'query2.finance.yahoo.com';
}

export function isItunesHost(host: string): boolean {
	return host === 'itunes.apple.com';
}

export function isFyydHost(host: string): boolean {
	return host === 'api.fyyd.de';
}

export function isOpenMeteoHost(host: string): boolean {
	return (
		host === 'api.open-meteo.com' ||
		host === 'geocoding-api.open-meteo.com' ||
		host === 'air-quality-api.open-meteo.com'
	);
}

export function s3EndpointOk(endpoint: string): boolean {
	const url = isSafeHttpsUrl(endpoint);
	return Boolean(url);
}

export function jsonError(message: string, status = 400): Response {
	return new Response(JSON.stringify({ error: message }), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}

export function textError(message: string, status = 400): Response {
	return new Response(message, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
	});
}
