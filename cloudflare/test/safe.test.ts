import assert from 'node:assert/strict';
import test from 'node:test';
import {
	isSafeHttpsUrl,
	isSafePublicUrl,
	isYahooHost,
	isOpenMeteoHost,
	s3EndpointOk,
	safeFetch,
} from '../src/safe.ts';
import { isPublicHttps } from '../../website/public/web/ai.js';
import { publicUrl } from '../../website/public/web/reads.js';

test('rejects private, reserved, trailing-dot, and IPv6 hosts consistently across safe.ts, ai.js, and reads.js', () => {
	assert.equal(isSafeHttpsUrl('http://example.com/rss'), null);
	assert.ok(isSafePublicUrl('http://example.com/rss'));
	assert.ok(isSafeHttpsUrl('https://feeds.example.com/rss.xml'));
	assert.equal(isPublicHttps('https://feeds.example.com/rss.xml'), true);
	assert.ok(publicUrl('https://feeds.example.com/rss.xml'));
	assert.ok(isSafeHttpsUrl('https://1.1.1.1/feed.xml'));

	const blocked = [
		'https://localhost/rss',
		'https://localhost./rss',
		'https://sub.localhost/rss',
		'https://sub.localhost./rss',
		'https://printer.local/rss',
		'https://printer.local./rss',
		'https://metadata.google.internal/computeMetadata/v1/',
		'https://metadata.google.internal./computeMetadata/v1/',
		'https://service.internal/secret',
		'https://127.0.0.1/rss',
		'https://127.0.0.1./rss',
		'https://127.0.0.2/rss',
		'https://0.1.2.3/rss',
		'https://10.0.0.3/rss',
		'https://100.64.0.1/rss',
		'https://100.127.255.254/rss',
		'https://172.16.0.1/rss',
		'https://172.31.255.254/rss',
		'https://192.0.0.1/rss',
		'https://192.168.1.8/rss',
		'https://198.18.0.1/rss',
		'https://198.19.255.254/rss',
		'https://169.254.169.254/latest/meta-data',
		'https://224.0.0.1/rss',
		'https://240.0.0.1/rss',
		'https://255.255.255.255/rss',
		'https://[::1]/rss',
		'https://[::ffff:127.0.0.1]/rss',
		'https://[fe80::1]/rss',
		'https://[fc00::1]/rss',
		'https://0177.0.0.1./rss',
		'https://2130706433./rss',
	];

	for (const url of blocked) {
		assert.equal(isSafeHttpsUrl(url), null, `safe.ts should reject ${url}`);
		assert.equal(isSafePublicUrl(url), null, `safe.ts public should reject ${url}`);
		assert.equal(isPublicHttps(url), false, `ai.js should reject ${url}`);
		assert.equal(publicUrl(url), null, `reads.js should reject ${url}`);
	}
});

test('safeFetch strips authorization, cookie, and x-api-key on cross-origin redirects and cancels redirect bodies', async () => {
	const origFetch = globalThis.fetch;
	const seen: Array<{ url: string; auth: string | null; cookie: string | null; apiKey: string | null }> = [];
	let cancelled = false;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		seen.push({
			url,
			auth: headers.get('authorization'),
			cookie: headers.get('cookie'),
			apiKey: headers.get('x-api-key'),
		});
		if (url === 'https://origin-a.example/start') {
			const body = new ReadableStream({
				cancel() {
					cancelled = true;
				},
			});
			return new Response(body, { status: 302, headers: { location: 'https://origin-a.example/same' } });
		}
		if (url === 'https://origin-a.example/same') {
			return new Response(null, { status: 302, headers: { location: 'https://origin-b.example/final' } });
		}
		return new Response('ok', { status: 200 });
	}) as typeof fetch;

	try {
		const { response, url } = await safeFetch(
			'https://origin-a.example/start',
			{
				headers: {
					authorization: 'Bearer secret-token',
					cookie: 'sid=abc',
					'x-api-key': 'sk-secret',
					accept: 'application/json',
				},
			},
			isSafeHttpsUrl,
			3,
		);
		assert.equal(response.status, 200);
		assert.equal(url, 'https://origin-b.example/final');
		assert.equal(cancelled, true);
		assert.equal(seen.length, 3);
		assert.equal(seen[0].auth, 'Bearer secret-token');
		assert.equal(seen[1].auth, 'Bearer secret-token');
		assert.equal(seen[1].cookie, 'sid=abc');
		assert.equal(seen[1].apiKey, 'sk-secret');
		assert.equal(seen[2].auth, null);
		assert.equal(seen[2].cookie, null);
		assert.equal(seen[2].apiKey, null);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('safeFetch blocks redirects to private hosts and trailing-dot localhost', async () => {
	const origFetch = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.includes('to-localhost')) {
			return new Response(null, { status: 302, headers: { location: 'https://localhost./admin' } });
		}
		return new Response(null, { status: 302, headers: { location: 'https://100.64.0.10/secret' } });
	}) as typeof fetch;

	try {
		await assert.rejects(() => safeFetch('https://public.example/to-localhost', {}, isSafeHttpsUrl, 3), /Redirect left the public web/);
		await assert.rejects(() => safeFetch('https://public.example/to-cgnat', {}, isSafeHttpsUrl, 3), /Redirect left the public web/);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('yahoo host allowlist', () => {
	assert.equal(isYahooHost('query1.finance.yahoo.com'), true);
	assert.equal(isYahooHost('evil.example'), false);
});

test('s3 endpoint must be public https', () => {
	assert.equal(s3EndpointOk('https://abc.r2.cloudflarestorage.com'), true);
	assert.equal(s3EndpointOk('http://abc.r2.cloudflarestorage.com'), false);
	assert.equal(s3EndpointOk('https://127.0.0.1:9000'), false);
	assert.equal(s3EndpointOk('https://sub.localhost:9000'), false);
});

test('open-meteo host allowlist', () => {
	assert.equal(isOpenMeteoHost('api.open-meteo.com'), true);
	assert.equal(isOpenMeteoHost('geocoding-api.open-meteo.com'), true);
	assert.equal(isOpenMeteoHost('air-quality-api.open-meteo.com'), true);
	assert.equal(isOpenMeteoHost('evil.example'), false);
});

test('upstream fetch timeout is short enough that a hung RSS host cannot stall pull', async () => {
	const { UPSTREAM_TIMEOUT_MS, readBoundedPrefix } = await import('../src/safe.ts');
	assert.equal(UPSTREAM_TIMEOUT_MS, 12_000);
	assert.ok(UPSTREAM_TIMEOUT_MS < 30_000);

	const small = new Response('hello world');
	const resSmall = await readBoundedPrefix(small, 64);
	assert.equal(resSmall.truncated, false);
	assert.equal(new TextDecoder().decode(resSmall.bytes), 'hello world');

	let cancelled = false;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode('abcdef'));
			controller.enqueue(new TextEncoder().encode('ghijkl'));
			controller.enqueue(new TextEncoder().encode('mnopqr'));
		},
		cancel() {
			cancelled = true;
		},
	});
	const big = new Response(stream, { headers: { 'content-length': '99999999' } });
	const resBig = await readBoundedPrefix(big, 10);
	assert.equal(resBig.truncated, true);
	assert.equal(cancelled, true);
	assert.equal(resBig.bytes.byteLength, 10);
	assert.equal(new TextDecoder().decode(resBig.bytes), 'abcdefghij');
});
