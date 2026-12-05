import assert from 'node:assert/strict';
import test from 'node:test';
import { handleVideos } from '../src/videos.ts';

test('resolve tries ANDROID_VR first, signs googlevideo audio/video/qualities, and returns chapters/meta', async () => {
	const origFetch = globalThis.fetch;
	const seenClients: string[] = [];
	const seenUserAgents: string[] = [];
	globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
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
				lengthSeconds: '600',
				shortDescription: '0:00 Intro\n02:30 Cut',
				thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', width: 480, height: 360 }] },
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
		const url = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ');
		const res = await handleVideos(new Request(url), url, { STREAM_SECRET: 'test-secret' });
		assert.ok(res);
		assert.equal(res.status, 200);
		assert.deepEqual(seenClients, ['ANDROID_VR']);
		assert.match(seenUserAgents[0], /vr\.oculus\/1\.60\.19/);

		const body = (await res.json()) as {
			ok: boolean;
			title: string;
			thumbnailUrl: string;
			chapters: Array<{ title: string; startMs: number }>;
			audioUrl: string;
			videoUrl: string;
			qualities: Array<{ label: string; height: number; videoUrl: string; audioUrl: string; muxed: boolean }>;
		};
		assert.equal(body.ok, true);
		assert.equal(body.title, 'Workshop');
		assert.equal(body.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
		assert.deepEqual(body.chapters, [
			{ title: 'Intro', startMs: 0 },
			{ title: 'Cut', startMs: 150_000 },
		]);
		assert.match(body.audioUrl, /^\/api\/videos\/stream\?.*&exp=\d+&sig=[0-9a-f]{64}$/);
		assert.match(body.videoUrl, /^\/api\/videos\/stream\?.*&exp=\d+&sig=[0-9a-f]{64}$/);
		assert.equal(body.qualities.length, 2);
		assert.equal(body.qualities[0].label, '1080p');
		assert.match(body.qualities[0].videoUrl, /^\/api\/videos\/stream\?.*&exp=\d+&sig=[0-9a-f]{64}$/);
		assert.match(body.qualities[0].audioUrl, /^\/api\/videos\/stream\?.*&exp=\d+&sig=[0-9a-f]{64}$/);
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
				duration: 120,
				description: '0:00 Start\n01:00 Half',
				thumbnailUrl: 'https://pipedproxy.example.com/thumb.jpg',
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
		const url = new URL('https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ&resolver=https%3A%2F%2Fpipedapi.example.com%2F');
		const res = await handleVideos(new Request(url), url, { STREAM_SECRET: 'test-secret' });
		assert.ok(res);
		assert.equal(res.status, 200);
		// 4 InnerTube attempts + 1 Piped call.
		assert.equal(calls.length, 5);
		assert.equal(calls[4], 'https://pipedapi.example.com/streams/dQw4w9WgXcQ');

		const body = (await res.json()) as {
			ok: boolean;
			title: string;
			audioUrl: string;
			videoUrl: string;
			qualities: Array<{ label: string; videoUrl: string }>;
		};
		assert.equal(body.ok, true);
		assert.equal(body.title, 'Piped Fallback');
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
		for (const bad of [
			'http://127.0.0.1:8080',
			'https://192.168.1.5',
			'https://localhost:3000',
			'https://169.254.169.254',
			'http://pipedapi.example.com',
		]) {
			const rUrl = new URL(`https://builder.cdr.xyz/api/videos/resolve?id=dQw4w9WgXcQ&resolver=${encodeURIComponent(bad)}`);
			const rRes = await handleVideos(new Request(rUrl), rUrl, {});
			assert.equal(rRes?.status, 400, `resolve should reject ${bad}`);

			const sUrl = new URL(`https://builder.cdr.xyz/api/videos/search?q=cats&resolver=${encodeURIComponent(bad)}`);
			const sRes = await handleVideos(new Request(sUrl), sUrl, {});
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
		const url1 = new URL('https://builder.cdr.xyz/api/videos/search?q=test');
		const res1 = await handleVideos(new Request(url1), url1, {});
		assert.equal(res1?.status, 200);
		const body1 = (await res1!.json()) as { results: Array<{ id: string; title: string; durationMs: number }> };
		assert.equal(body1.results.length, 1);
		assert.equal(body1.results[0].id, 'dQw4w9WgXcQ');
		assert.equal(body1.results[0].title, 'InnerTube Hit');
		assert.equal(body1.results[0].durationMs, 213_000);

		failInnerTube = true;
		const url2 = new URL('https://builder.cdr.xyz/api/videos/search?q=test&resolver=https%3A%2F%2Fpipedapi.example.com');
		const res2 = await handleVideos(new Request(url2), url2, {});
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
