import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleVideos } from '../src/videos.ts';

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

async function setupAuthed(secret = 'test-secret') {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const token = 'video-session-token';
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'a@b.co', 'x');
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
		await sha256Hex(token),
		'u1',
	);
	const env = { DB: d1(db), STREAM_SECRET: secret };
	const req = (url: URL) => new Request(url, { headers: { authorization: `Bearer ${token}` } });
	return { env, req, token, db };
}

test('resolve tries ANDROID_VR first, signs googlevideo audio/video/qualities, and returns chapters/meta', async () => {
	const origFetch = globalThis.fetch;
	const seenClients: string[] = [];
	const seenUserAgents: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const target = String(input);
		if (target.startsWith('https://rr1.googlevideo.com/')) {
			return new Response(new Uint8Array([0]), { status: 206, headers: { 'content-type': 'video/mp4' } });
		}
		const headers = new Headers(init?.headers);
		seenUserAgents.push(headers.get('user-agent') || '');
		const parsed = JSON.parse(String(init?.body || '{}')) as { context?: { client?: { clientName?: string } } };
		seenClients.push(parsed.context?.client?.clientName || '');
		return Response.json({
			playabilityStatus: { status: 'OK' },
			videoDetails: {
				videoId: 'dQw4w9WgXcQ',
				title: 'Workshop',
				author: 'Cedar',
				channelId: 'UC_cedar_12345',
				lengthSeconds: '600',
				shortDescription: '0:00 Intro\n02:30 Cut',
				thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', width: 480, height: 360 }] },
			},
			captions: {
				playerCaptionsTracklistRenderer: {
					captionTracks: [
						{
							baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en',
							name: { simpleText: 'English' },
							languageCode: 'en',
						},
						{
							baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&kind=asr',
							name: { runs: [{ text: 'English (auto-generated)' }] },
							languageCode: 'en',
							kind: 'asr',
						},
					],
				},
			},
			streamingData: {
				formats: [
					{
						mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
						height: 360,
						bitrate: 400_000,
						url: 'https://rr1.googlevideo.com/videoplayback?id=360',
					},
				],
				adaptiveFormats: [
					{
						mimeType: 'audio/mp4; codecs="mp4a.40.2"',
						bitrate: 128_000,
						url: 'https://rr1.googlevideo.com/videoplayback?id=audio',
					},
					{
						mimeType: 'video/mp4; codecs="avc1.640028"',
						height: 1080,
						bitrate: 2_500_000,
						url: 'https://rr1.googlevideo.com/videoplayback?id=1080',
					},
				],
			},
		});
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed('test-secret');
		const url = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ');
		const res = await handleVideos(req(url), url, env);
		assert.ok(res);
		assert.equal(res.status, 200);
		assert.deepEqual(seenClients, ['ANDROID_VR']);
		assert.match(seenUserAgents[0], /vr\.oculus\/1\.60\.19/);

		const body = (await res.json()) as {
			ok: boolean;
			title: string;
			channelId: string;
			thumbnailUrl: string;
			chapters: Array<{ title: string; startMs: number }>;
			captionTracks: Array<{ languageCode: string; name: string; url: string; isAuto: boolean }>;
			audioUrl: string;
			videoUrl: string;
			qualities: Array<{ label: string; height: number; videoUrl: string; audioUrl: string; muxed: boolean }>;
		};
		assert.equal(body.ok, true);
		assert.equal(body.title, 'Workshop');
		assert.equal(body.channelId, 'UC_cedar_12345');
		assert.equal(body.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
		assert.deepEqual(body.captionTracks, [
			{
				languageCode: 'en',
				name: 'English',
				url: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en',
				isAuto: false,
			},
			{
				languageCode: 'en',
				name: 'English (auto-generated)',
				url: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&kind=asr',
				isAuto: true,
			},
		]);
		assert.deepEqual(body.chapters, [
			{ title: 'Intro', startMs: 0 },
			{ title: 'Cut', startMs: 150_000 },
		]);
		assert.match(body.audioUrl, /^\/api\/videos\/stream\?.*&uid=u1&exp=\d+&sig=[0-9a-f]{64}$/);
		assert.match(body.videoUrl, /^\/api\/videos\/stream\?.*&uid=u1&exp=\d+&sig=[0-9a-f]{64}$/);
		assert.equal(body.qualities.length, 2);
		assert.equal(body.qualities[0].label, '1080p');
		assert.match(body.qualities[0].videoUrl, /^\/api\/videos\/stream\?.*&uid=u1&exp=\d+&sig=[0-9a-f]{64}$/);
		assert.match(body.qualities[0].audioUrl, /^\/api\/videos\/stream\?.*&uid=u1&exp=\d+&sig=[0-9a-f]{64}$/);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('resolve falls back across InnerTube clients to Piped resolver and preserves public HTTPS Piped streams', async () => {
	const origFetch = globalThis.fetch;
	const calls: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const target = String(input);
		calls.push(target);
		if (target.includes('youtubei/v1/player')) {
			return Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you are not a bot' } });
		}
		if (target === 'https://pipedapi.example.com/streams/dQw4w9WgXcQ') {
			return Response.json({
				title: 'Piped Fallback',
				uploader: 'Fallback Author',
				uploaderUrl: '/channel/UC_piped_999',
				duration: 120,
				description: '0:00 Start\n01:00 Half',
				thumbnailUrl: 'https://pipedproxy.example.com/thumb.jpg',
				subtitles: [
					{
						url: 'https://pipedproxy.example.com/subs/en.vtt',
						code: 'en',
						name: 'English',
						autoGenerated: false,
					},
				],
				audioStreams: [
					{ url: 'https://pipedproxy.example.com/audio', mimeType: 'audio/mp4', bitrate: 128_000, videoOnly: false },
				],
				videoStreams: [
					{ url: 'https://pipedproxy.example.com/720', mimeType: 'video/mp4', codec: 'avc1', height: 720, bitrate: 1_500_000, videoOnly: true },
					{ url: 'https://pipedproxy.example.com/360', mimeType: 'video/mp4', codec: 'avc1', height: 360, bitrate: 400_000, videoOnly: false },
				],
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed('test-secret');
		const url = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ&resolver=https%3A%2F%2Fpipedapi.example.com%2F');
		const res = await handleVideos(req(url), url, env);
		assert.ok(res);
		assert.equal(res.status, 200);
		// 3 InnerTube attempts + 1 Piped call.
		assert.equal(calls.length, 4);
		assert.equal(calls[3], 'https://pipedapi.example.com/streams/dQw4w9WgXcQ');

		const body = (await res.json()) as {
			ok: boolean;
			title: string;
			channelId: string;
			captionTracks: Array<{ languageCode: string; name: string; url: string; isAuto: boolean }>;
			audioUrl: string;
			videoUrl: string;
			qualities: Array<{ label: string; videoUrl: string }>;
		};
		assert.equal(body.ok, true);
		assert.equal(body.title, 'Piped Fallback');
		assert.equal(body.channelId, 'UC_piped_999');
		assert.deepEqual(body.captionTracks, [
			{
				languageCode: 'en',
				name: 'English',
				url: 'https://pipedproxy.example.com/subs/en.vtt',
				isAuto: false,
			},
		]);
		assert.equal(body.audioUrl, 'https://pipedproxy.example.com/audio');
		assert.equal(body.videoUrl, 'https://pipedproxy.example.com/360');
		assert.deepEqual(
			body.qualities.map((q) => [q.label, q.videoUrl]),
			[
				['720p', 'https://pipedproxy.example.com/720'],
				['360p', 'https://pipedproxy.example.com/360'],
			],
		);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('resolve and search reject private or non-HTTPS resolver URLs (SSRF defense)', async () => {
	const origFetch = globalThis.fetch;
	let fetched = false;
	globalThis.fetch = (async () => {
		fetched = true;
		return new Response('should not be called', { status: 500 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed();
		for (const bad of [
			'http://127.0.0.1:8080',
			'https://192.168.1.5',
			'https://localhost:3000',
			'https://169.254.169.254',
			'http://pipedapi.example.com',
		]) {
			const rUrl = new URL(`https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ&resolver=${encodeURIComponent(bad)}`);
			const rRes = await handleVideos(req(rUrl), rUrl, env);
			assert.equal(rRes?.status, 400, `resolve should reject ${bad}`);

			const sUrl = new URL(`https://builder.cdr.xyz/api/videos/search?q=cats&resolver=${encodeURIComponent(bad)}`);
			const sRes = await handleVideos(req(sUrl), sUrl, env);
			assert.equal(sRes?.status, 400, `search should reject ${bad}`);
		}
		assert.equal(fetched, false);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('search returns InnerTube results and falls back to Piped search when InnerTube fails', async () => {
	const origFetch = globalThis.fetch;
	let failInnerTube = false;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const target = String(input);
		if (target.includes('youtubei/v1/search')) {
			if (failInnerTube) return new Response('blocked', { status: 403 });
			return Response.json({
				contents: {
					itemSectionRenderer: {
						contents: [
							{
								videoRenderer: {
									videoId: 'dQw4w9WgXcQ',
									title: { simpleText: 'InnerTube Hit' },
									ownerText: { simpleText: 'Artist' },
									lengthText: { simpleText: '3:33' },
									thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq.jpg', width: 480, height: 360 }] },
								},
							},
						],
					},
				},
			});
		}
		if (target.startsWith('https://pipedapi.example.com/search?')) {
			return Response.json({
				items: [
					{
						type: 'stream',
						url: '/watch?v=aaaaaaaaaaa',
						title: 'Piped Hit',
						uploaderName: 'Piped Creator',
						duration: 95,
						thumbnail: 'https://pipedproxy.example.com/t.jpg',
					},
				],
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed();
		const url1 = new URL('https://builder.cdr.xyz/api/videos/search?q=test');
		const res1 = await handleVideos(req(url1), url1, env);
		assert.equal(res1?.status, 200);
		const body1 = (await res1!.json()) as { results: Array<{ id: string; title: string; durationMs: number }> };
		assert.equal(body1.results.length, 1);
		assert.equal(body1.results[0].id, 'dQw4w9WgXcQ');
		assert.equal(body1.results[0].title, 'InnerTube Hit');
		assert.equal(body1.results[0].durationMs, 213_000);

		failInnerTube = true;
		const url2 = new URL('https://builder.cdr.xyz/api/videos/search?q=test&resolver=https%3A%2F%2Fpipedapi.example.com');
		const res2 = await handleVideos(req(url2), url2, env);
		assert.equal(res2?.status, 200);
		const body2 = (await res2!.json()) as { results: Array<{ id: string; title: string; durationMs: number }> };
		assert.equal(body2.results.length, 1);
		assert.equal(body2.results[0].id, 'aaaaaaaaaaa');
		assert.equal(body2.results[0].title, 'Piped Hit');
		assert.equal(body2.results[0].durationMs, 95_000);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('captions endpoint converts YouTube XML timedtext to WEBVTT, passes WEBVTT through, and blocks SSRF hosts', async () => {
	const origFetch = globalThis.fetch;
	let called = 0;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		called += 1;
		const target = String(input);
		if (target.includes('youtube.com/api/timedtext?v=xml')) {
			return new Response(
				'<?xml version="1.0" encoding="utf-8"?><transcript><text start="1.2" dur="3.3">Hello &amp; welcome &#39;builders&#39;</text><text start="5" dur="2">&lt;wood&gt; &quot;shop&quot;</text></transcript>',
				{ status: 200, headers: { 'content-type': 'application/xml' } },
			);
		}
		if (target.includes('pipedproxy.example.com/subs/en.vtt')) {
			return new Response('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nAlready VTT\n', {
				status: 200,
				headers: { 'content-type': 'text/vtt' },
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed();
		const xmlUrl = new URL(
			`https://builder.cdr.xyz/api/videos/captions?url=${encodeURIComponent('https://www.youtube.com/api/timedtext?v=xml')}`,
		);
		const xmlRes = await handleVideos(req(xmlUrl), xmlUrl, env);
		assert.equal(xmlRes?.status, 200);
		assert.equal(xmlRes?.headers.get('content-type'), 'text/vtt; charset=utf-8');
		assert.equal(xmlRes?.headers.get('cache-control'), 'private, max-age=3600');
		const vtt = await xmlRes!.text();
		assert.match(vtt, /^WEBVTT\n\n/);
		assert.match(vtt, /00:00:01\.200 --> 00:00:04\.500\nHello & welcome 'builders'/);
		assert.match(vtt, /00:00:05\.000 --> 00:00:07\.000\n<wood> "shop"/);

		const pipedUrl = new URL(
			`https://builder.cdr.xyz/api/videos/captions?url=${encodeURIComponent('https://pipedproxy.example.com/subs/en.vtt')}&resolver=${encodeURIComponent('https://pipedproxy.example.com')}`,
		);
		const pipedRes = await handleVideos(req(pipedUrl), pipedUrl, env);
		assert.equal(pipedRes?.status, 200);
		assert.match(await pipedRes!.text(), /Already VTT/);

		const beforeEvil = called;
		for (const bad of [
			'https://evil.example.com/captions.xml',
			'http://127.0.0.1/secret',
			'https://169.254.169.254/latest/meta-data/',
			'https://pipedproxy.example.com/subs/en.vtt',
		]) {
			const badUrl = new URL(`https://builder.cdr.xyz/api/videos/captions?url=${encodeURIComponent(bad)}`);
			const badRes = await handleVideos(req(badUrl), badUrl, env);
			assert.equal(badRes?.status, 403, `captions should reject ${bad}`);
		}
		assert.equal(called, beforeEvil);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('sponsorblock endpoint parses sorted segments and falls back to empty segments on 404 or error', async () => {
	const origFetch = globalThis.fetch;
	let mode: 'ok' | '404' | 'throw' = 'ok';
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const target = String(input);
		assert.match(target, /^https:\/\/sponsor\.ajay\.app\/api\/skipSegments\?videoID=dQw4w9WgXcQ/);
		if (mode === '404') return new Response('Not Found', { status: 404 });
		if (mode === 'throw') throw new Error('timeout');
		return Response.json([
			{ segment: [120.5, 165.0], category: 'sponsor' },
			{ segment: [10, 10], category: 'intro' },
			{ segment: [0, 12.25], category: 'intro' },
		]);
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed();
		const url = new URL('https://builder.cdr.xyz/api/videos/sponsorblock?id=dQw4w9WgXcQ');
		const okRes = await handleVideos(req(url), url, env);
		assert.equal(okRes?.status, 200);
		assert.equal(okRes?.headers.get('cache-control'), 'private, max-age=300');
		assert.deepEqual(await okRes!.json(), {
			ok: true,
			segments: [
				{ startSec: 0, endSec: 12.25, category: 'intro' },
				{ startSec: 120.5, endSec: 165.0, category: 'sponsor' },
			],
		});

		mode = '404';
		const notFoundRes = await handleVideos(req(url), url, env);
		assert.equal(notFoundRes?.status, 200);
		assert.equal(notFoundRes?.headers.get('cache-control'), 'private, max-age=300');
		assert.deepEqual(await notFoundRes!.json(), { ok: true, segments: [] });

		mode = 'throw';
		const errRes = await handleVideos(req(url), url, env);
		assert.equal(errRes?.status, 200);
		assert.equal(errRes?.headers.get('cache-control'), 'private, max-age=60');
		assert.deepEqual(await errRes!.json(), { ok: true, segments: [] });

		const invalidUrl = new URL('https://builder.cdr.xyz/api/videos/sponsorblock?id=bad');
		const invalidRes = await handleVideos(req(invalidUrl), invalidUrl, env);
		assert.equal(invalidRes?.status, 400);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('channel endpoint resolves @handle HTML and parses YouTube Atom RSS feed while blocking non-YouTube URLs', async () => {
	const origFetch = globalThis.fetch;
	const feedXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>UC_x5XG1OV2P6uZZ5FSM9Ttw</yt:channelId>
  <title>Cedar Shop</title>
  <entry>
    <id>yt:video:dQw4w9WgXcQ</id>
    <yt:videoId>dQw4w9WgXcQ</yt:videoId>
    <title>Table Saw Tuneup &amp; Jig</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"/>
    <author><name>Cedar Shop</name></author>
    <published>2026-01-15T12:00:00+00:00</published>
    <media:group>
      <media:thumbnail url="https://i4.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" width="480" height="360"/>
    </media:group>
  </entry>
</feed>`;
	const seen: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const target = String(input);
		seen.push(target);
		if (target === 'https://www.youtube.com/@cedarshop') {
			return new Response('<html><script>var ytInitialData = {"metadata":{"channelMetadataRenderer":{"externalId":"UC_x5XG1OV2P6uZZ5FSM9Ttw"}}};</script></html>', {
				status: 200,
				headers: { 'content-type': 'text/html' },
			});
		}
		if (target === 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw') {
			return new Response(feedXml, { status: 200, headers: { 'content-type': 'application/xml' } });
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed();
		const byHandle = new URL(
			`https://builder.cdr.xyz/api/videos/channel?url=${encodeURIComponent('https://www.youtube.com/@cedarshop')}`,
		);
		const res = await handleVideos(req(byHandle), byHandle, env);
		assert.equal(res?.status, 200);
		assert.equal(res?.headers.get('cache-control'), 'private, max-age=300');
		assert.deepEqual(await res!.json(), {
			ok: true,
			channelId: 'UC_x5XG1OV2P6uZZ5FSM9Ttw',
			title: 'Cedar Shop',
			feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw',
			videos: [
				{
					id: 'dQw4w9WgXcQ',
					url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
					title: 'Table Saw Tuneup & Jig',
					author: 'Cedar Shop',
					publishedAt: Date.parse('2026-01-15T12:00:00+00:00'),
					thumbnailUrl: 'https://i4.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
				},
			],
		});

		const byId = new URL('https://builder.cdr.xyz/api/videos/channel?id=UC_x5XG1OV2P6uZZ5FSM9Ttw');
		const idRes = await handleVideos(req(byId), byId, env);
		assert.equal(idRes?.status, 200);

		const beforeBad = seen.length;
		const badUrl = new URL(`https://builder.cdr.xyz/api/videos/channel?url=${encodeURIComponent('https://evil.example.com/@cedar')}`);
		const badRes = await handleVideos(req(badUrl), badUrl, env);
		assert.equal(badRes?.status, 400);
		assert.equal(seen.length, beforeBad);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('videos endpoints fail closed with 503 when DB is missing', async () => {
	const resolveUrl = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ');
	const resolveRes = await handleVideos(new Request(resolveUrl), resolveUrl, {});
	assert.equal(resolveRes?.status, 503);

	const streamUrl = new URL(
		`https://builder.cdr.xyz/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=${encodeURIComponent('https://rr1.googlevideo.com/v')}`,
	);
	const streamRes = await handleVideos(new Request(streamUrl), streamUrl, {});
	assert.equal(streamRes?.status, 503);
});

test('streamVideo enforces HMAC signature even for logged-in users and clears header timeout after response headers', async () => {
	const origFetch = globalThis.fetch;
	let capturedSignal: AbortSignal | undefined;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const target = String(input);
		if (target.includes('youtubei/v1/player')) {
			return Response.json({
				playabilityStatus: { status: 'OK' },
				videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Clip', author: 'A', lengthSeconds: '60' },
				streamingData: {
					formats: [
						{
							mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
							height: 360,
							bitrate: 400_000,
							url: 'https://rr1.googlevideo.com/videoplayback?id=360',
						},
					],
				},
			});
		}
		if (target.startsWith('https://rr1.googlevideo.com/')) {
			capturedSignal = init?.signal ?? undefined;
			const body = new ReadableStream({
				start(controller) {
					controller.enqueue(new Uint8Array([1, 2, 3, 4]));
					controller.close();
				},
			});
			return new Response(body, {
				status: 200,
				headers: { 'content-type': 'video/mp4', 'content-length': '4' },
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed('stream-hmac-secret');

		// Logged-in user WITHOUT valid HMAC signature must be rejected (401).
		const unsignedUrl = new URL(
			`https://builder.cdr.xyz/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=${encodeURIComponent('https://rr1.googlevideo.com/videoplayback?id=360')}`,
		);
		const unsignedRes = await handleVideos(req(unsignedUrl), unsignedUrl, env);
		assert.equal(unsignedRes?.status, 401);

		// Resolve produces a signed stream URL, which succeeds.
		const resolveUrl = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ');
		const resolveRes = await handleVideos(req(resolveUrl), resolveUrl, env);
		assert.equal(resolveRes?.status, 200);
		const resolved = (await resolveRes!.json()) as { videoUrl: string };
		const signedUrl = new URL(`https://builder.cdr.xyz${resolved.videoUrl}`);
		const streamRes = await handleVideos(req(signedUrl), signedUrl, env);
		assert.equal(streamRes?.status, 200);
		assert.ok(capturedSignal);
		assert.equal(capturedSignal.aborted, false);
		const bytes = new Uint8Array(await streamRes!.arrayBuffer());
		assert.deepEqual([...bytes], [1, 2, 3, 4]);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('resolve falls back when a client googlevideo stream returns 403, and streamVideo matches client UA, HEAD, and content-type', async () => {
	const origFetch = globalThis.fetch;
	const streamUas: string[] = [];
	const streamMethods: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const target = String(input);
		const headers = new Headers(init?.headers);
		if (target.includes('youtubei/v1/player')) {
			const parsed = JSON.parse(String(init?.body || '{}')) as { context?: { client?: { clientName?: string } } };
			const client = parsed.context?.client?.clientName || '';
			if (client === 'ANDROID_VR') {
				return Response.json({
					playabilityStatus: { status: 'OK' },
					videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Blocked VR', author: 'A', lengthSeconds: '60' },
					streamingData: {
						adaptiveFormats: [
							{
								mimeType: 'audio/mp4; codecs="mp4a.40.2"',
								bitrate: 128_000,
								url: 'https://rr1.googlevideo.com/videoplayback?c=ANDROID_VR&mime=audio%2Fmp4',
							},
						],
					},
				});
			}
			return Response.json({
				playabilityStatus: { status: 'OK' },
				videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Working iOS', author: 'A', lengthSeconds: '60' },
				streamingData: {
					adaptiveFormats: [
						{
							mimeType: 'audio/mp4; codecs="mp4a.40.2"',
							bitrate: 128_000,
							url: 'https://rr1.googlevideo.com/videoplayback?c=IOS&mime=audio%2Fmp4',
						},
					],
				},
			});
		}
		if (target.includes('c=ANDROID_VR')) {
			return new Response('forbidden', { status: 403 });
		}
		if (target.includes('c=IOS')) {
			streamUas.push(headers.get('user-agent') || '');
			streamMethods.push(init?.method || 'GET');
			return new Response(init?.method === 'HEAD' ? null : new Uint8Array([9, 8]), {
				status: 206,
				headers: { 'content-type': 'application/octet-stream', 'content-length': '2' },
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const { env, req } = await setupAuthed('ua-fallback-secret');
		const resolveUrl = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ');
		const resolveRes = await handleVideos(req(resolveUrl), resolveUrl, env);
		assert.equal(resolveRes?.status, 200);
		const resolved = (await resolveRes!.json()) as { title: string; audioUrl: string };
		assert.equal(resolved.title, 'Working iOS');

		const signedAudio = new URL(`https://builder.cdr.xyz${resolved.audioUrl}`);
		const headRes = await handleVideos(new Request(signedAudio, { method: 'HEAD' }), signedAudio, env);
		assert.equal(headRes?.status, 206);
		assert.equal(headRes?.headers.get('content-type'), 'audio/mp4');
		assert.equal(headRes?.headers.get('accept-ranges'), 'bytes');

		const getRes = await handleVideos(new Request(signedAudio, { method: 'GET' }), signedAudio, env);
		assert.equal(getRes?.status, 206);
		assert.equal(getRes?.headers.get('content-type'), 'audio/mp4');
		assert.match(streamUas[streamUas.length - 1], /com\.google\.ios\.youtube/);
		assert.ok(streamMethods.includes('HEAD'));
	} finally {
		globalThis.fetch = origFetch;
	}
});
