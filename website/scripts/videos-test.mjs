import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { addVideo, deleteVideo, mergeVideos, pickStreams, videoPlaybackPlan, youtubeId } from '../public/web/videos.js';

test('a youtube link becomes an id', () => {
	assert.equal(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
	assert.equal(youtubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
	assert.equal(youtubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
	assert.equal(youtubeId('not a video'), '');
});

test('a player response keeps audio separate from the picture', () => {
	const picked = pickStreams({
		playabilityStatus: { status: 'OK' },
		videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Song', author: 'Artist', lengthSeconds: '213' },
		streamingData: {
			formats: [{ mimeType: 'video/mp4; codecs="avc1, mp4a.40.2"', bitrate: 400000, url: 'https://example.test/muxed' }],
			adaptiveFormats: [
				{ mimeType: 'audio/webm; codecs="opus"', bitrate: 160000, url: 'https://example.test/opus' },
				{ mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000, url: 'https://example.test/audio' },
				{ mimeType: 'video/mp4; codecs="avc1"', bitrate: 1000000, url: 'https://example.test/720' },
			],
		},
	});
	assert.equal(picked.ok, true);
	assert.equal(picked.audioUrl, 'https://example.test/audio');
	assert.equal(picked.videoUrl, 'https://example.test/muxed');
	assert.equal(picked.muxed, true);
	assert.equal(picked.durationMs, 213000);
	assert.equal(pickStreams({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in' } }).ok, false);
});

test('a bot sign-in is not something the user can complete', async () => {
	const { playerAttempts, publicVideoError } = await import('../public/web/videos.js');
	const attempts = playerAttempts('dQw4w9WgXcQ');
	assert.equal(attempts.length, 2);
	assert.match(attempts[0].body, /ANDROID/);
	assert.match(attempts[1].body, /IOS/);
	assert.equal(publicVideoError("Sign in to confirm you're not a bot"), 'Could not play that video.');
	assert.equal(publicVideoError('This video is private.'), 'This video is private.');
});

test('saving a video replaces the same id', () => {
	const first = addVideo([], { id: 'vdQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Old' }, 1);
	const next = addVideo(first, { id: 'vdQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'New' }, 2);
	assert.equal(next.length, 1);
	assert.equal(next[0].title, 'New');
});

test('only a googlevideo stream can be proxied', async () => {
	const { streamHostAllowed, pageStreamUrl } = await import('../public/web/videos.js');
	assert.equal(streamHostAllowed('https://rr5.googlevideo.com/videoplayback?id=1'), true);
	assert.equal(streamHostAllowed('https://evil.example/rr5.googlevideo.com'), false);
	assert.equal(streamHostAllowed('not a url'), false);
	assert.match(pageStreamUrl('audio', 'dQw4w9WgXcQ', 'https://rr5.googlevideo.com/a'), /^\/api\/videos\/stream\?kind=audio&id=dQw4w9WgXcQ&src=/);
});

test('video playback plan avoids double audio for muxed streams and mutes split video', () => {
	const muxed = { muxed: true, videoUrl: 'https://v.test/muxed.mp4', audioUrl: 'https://v.test/audio.m4a' };
	assert.deepEqual(videoPlaybackPlan(muxed, false), {
		useVideo: true,
		useAudio: false,
		muteVideo: false,
		videoUrl: 'https://v.test/muxed.mp4',
		audioUrl: '',
	});
	assert.deepEqual(videoPlaybackPlan(muxed, true), {
		useVideo: false,
		useAudio: true,
		muteVideo: false,
		videoUrl: '',
		audioUrl: 'https://v.test/audio.m4a',
	});

	const split = { muxed: false, videoUrl: 'https://v.test/video.mp4', audioUrl: 'https://v.test/audio.m4a' };
	assert.deepEqual(videoPlaybackPlan(split, false), {
		useVideo: true,
		useAudio: true,
		muteVideo: true,
		videoUrl: 'https://v.test/video.mp4',
		audioUrl: 'https://v.test/audio.m4a',
	});
	assert.deepEqual(videoPlaybackPlan(split, true), {
		useVideo: false,
		useAudio: true,
		muteVideo: false,
		videoUrl: '',
		audioUrl: 'https://v.test/audio.m4a',
	});
});

test('deleting a saved video records deletedIds and deletedAt and survives merge', () => {
	const initial = {
		videos: [{ id: 'vdQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Song', addedAt: 10 }],
		deletedIds: [],
		deletedAt: {},
	};
	const removed = deleteVideo(initial, 'vdQw4w9WgXcQ', 50);
	assert.equal(removed.videos.length, 0);
	assert.deepEqual(removed.deletedIds, ['vdQw4w9WgXcQ']);
	assert.equal(removed.deletedAt.vdQw4w9WgXcQ, 50);

	const merged = mergeVideos(removed, initial);
	assert.equal(merged.videos.length, 0);
	assert.ok(merged.deletedIds.includes('vdQw4w9WgXcQ'));

	const readded = {
		videos: [{ id: 'vdQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Song', addedAt: 90 }],
		deletedIds: [],
		deletedAt: {},
	};
	const restored = mergeVideos(removed, readded);
	assert.equal(restored.videos.length, 1);
	assert.equal(restored.deletedIds.includes('vdQw4w9WgXcQ'), false);
});

test('saved video UI keeps persistent video element, passes resolved streams, and offers delete and audio-only', async () => {
	const js = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(js, /const videoEl = document\.createElement\('video'\);/);
	const videoScreenBody = js.slice(js.indexOf('function videoScreen('), js.indexOf('function readScreen('));
	assert.doesNotMatch(videoScreenBody, /document\.createElement\('video'\)/);
	assert.match(videoScreenBody, /wrap\.append\(videoEl\)/);
	assert.match(videoScreenBody, /audio only/);
	assert.match(videoScreenBody, /removeVideo\(video\.id\)/);
	const videosScreenBody = js.slice(js.indexOf('function videosScreen('), js.indexOf('function videoScreen('));
	assert.match(videosScreenBody, /removeVideo\(video\.id\)/);
	assert.match(js, /if \(state\.tab === 'video'\) updateVideoPlayButton\(\);/);
	assert.match(js, /await playSavedVideo\(videosOf\(state\.doc\)\.videos\.find\(\(item\) => item\.id === id\), Boolean\(videoSpeak\.audioOnly\), picked\)/);
	assert.match(js, /if \(tab !== 'video'\) state\.videoId = tab === 'videos' \? state\.videoId : null;/);
});
