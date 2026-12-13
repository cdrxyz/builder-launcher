export const MAX_S3_BYTES = 4_000_000;
export const MAX_FEED_BYTES = 10_000_000;
export const UPSTREAM_TIMEOUT_MS = 12_000;
export const FEED_TIMEOUT_MS = 20_000;
export const USER_AGENT = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 BuilderLauncher';

function isBlockedHost(rawHost: string): boolean {
	const host = rawHost.toLowerCase().replace(/\.+$/, '');
	if (
		!host ||
		!host.includes('.') ||
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
		host.endsWith('.localdomain') ||
		host.endsWith('.lan') ||
		host.endsWith('.home.arpa') ||
		host.endsWith('.internal')
	) {
		return true;
	}
	if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) return true;
	const parts = host.split('.');
	if (parts.length === 4 && parts.every((part) => /^(?:0|[1-9]\d*)$/.test(part))) {
		const nums = parts.map(Number);
		if (nums.some((n) => n < 0 || n > 255)) return true;
		const [a, b, c] = nums;
		if (
			a === 0 ||
			a === 10 ||
			(a === 100 && b >= 64 && b <= 127) ||
			a === 127 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 0 && c === 0) ||
			(a === 192 && b === 168) ||
			(a === 198 && (b === 18 || b === 19)) ||
			a >= 224
		) {
			return true;
		}
		return false;
	}
	if (/^(?:0x[0-9a-f]+|\d+)$/i.test(parts[parts.length - 1])) return true;
	return false;
}

export function isSafePublicUrl(raw: string): URL | null {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	if (url.username || url.password) return null;
	if (isBlockedHost(url.hostname)) return null;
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
	let currentInit: RequestInit = { ...init, redirect: 'manual' };
	const seen = new Set<string>();
	for (let hop = 0; hop <= maxHops; hop++) {
		if (seen.has(current)) throw new Error('Too many redirects');
		seen.add(current);
		const res = await fetch(current, currentInit);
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
			if (new URL(next).origin !== new URL(current).origin) {
				const headers = new Headers(currentInit.headers);
				headers.delete('authorization');
				headers.delete('cookie');
				headers.delete('x-api-key');
				currentInit = { ...currentInit, headers };
			}
			current = next;
			continue;
		}
		return { response: res, url: current };
	}
	throw new Error('Too many redirects');
}

export async function readBoundedBytes(msg: Response | Request, maxBytes: number): Promise<Uint8Array | null> {
	const declared = Number(msg.headers.get('content-length') || 0);
	if (Number.isFinite(declared) && declared > maxBytes) {
		try { await msg.body?.cancel(); } catch { /* ignore */ }
		return null;
	}
	if (!msg.body) return new Uint8Array(0);
	const reader = msg.body.getReader();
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

export async function readBoundedPrefix(
	msg: Response | Request,
	maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
	if (!msg.body) return { bytes: new Uint8Array(0), truncated: false };
	const reader = msg.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	let truncated = false;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || !value.byteLength) continue;
			if (total + value.byteLength > maxBytes) {
				const remaining = maxBytes - total;
				if (remaining > 0) {
					chunks.push(value.subarray(0, remaining));
					total += remaining;
				}
				truncated = true;
				try { await reader.cancel(); } catch { /* ignore */ }
				break;
			}
			chunks.push(value);
			total += value.byteLength;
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
	return { bytes: out, truncated };
}

export async function readBoundedText(res: Response, maxBytes: number): Promise<string | null> {
	const bytes = await readBoundedBytes(res, maxBytes);
	if (!bytes) return null;
	return new TextDecoder().decode(bytes);
}

export async function readBoundedJson<T = Record<string, unknown>>(
	request: Request,
	maxBytes: number,
): Promise<{ ok: true; value: T } | { ok: false; status: 400 | 413 }> {
	const bytes = await readBoundedBytes(request, maxBytes);
	if (!bytes) return { ok: false, status: 413 };
	try {
		const parsed = JSON.parse(new TextDecoder().decode(bytes)) as T;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { ok: false, status: 400 };
		}
		return { ok: true, value: parsed };
	} catch {
		return { ok: false, status: 400 };
	}
}

export function withApiSecurityHeaders(res: Response): Response {
	const headers = new Headers(res.headers);
	headers.set('x-content-type-options', 'nosniff');
	headers.set('x-frame-options', 'DENY');
	headers.set('referrer-policy', 'no-referrer');
	headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function isYahooHost(host: string): boolean {
	return host === 'query1.finance.yahoo.com' || host === 'query2.finance.yahoo.com';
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

export function jsonError(message: string, status = 400, extraHeaders: Record<string, string> = {}): Response {
	return new Response(JSON.stringify({ error: message }), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			...extraHeaders,
		},
	});
}

export function textError(message: string, status = 400): Response {
	return new Response(message, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
	});
}
