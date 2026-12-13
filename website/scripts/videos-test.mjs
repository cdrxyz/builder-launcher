import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
	addVideo,
	captionHostAllowed,
	captionsEnabled,
	channelFeedUrl,
	deleteChannel,
	deleteVideo,
	mergeVideoProgress,
	mergeVideos,
	parsePipedSearch,
	parsePipedStreams,
	parseSearchResults,
	parseSponsorBlockSegments,
	parseVideoChapters,
	parseYouTubeChannelFeed,
	pickStreams,
	playerAttempts,
	playerRequest,
	publicVideoError,
	searchRequest,
	sponsorBlockEnabled,
	streamHostAllowed,
	timedTextToVtt,
	upsertChannel,
	upsertVideoProgress,
	videoPlaybackPlan,
	videoProgressFor,
	videosOf,
	youtubeId,
} from '../public/web/videos.js';
import {
	VIDEO_SPEED_STEPS,
	activeChapterIndex,
	buildVideoCaptionsUrl,
	buildVideoChannelUrl,
	buildVideoResolveUrl,
	buildVideoSearchUrl,
	buildVideoSponsorBlockUrl,
	canUseBrowserPip,
	captionTrackKey,
	clampFloatingPosition,
	findSponsorBlockSegment,
	formatVideoSpeed,
	isChannelSubscribed,
	isVideoUrlInput,
	isYouTubeChannelInput,
	mergeChannelFeedVideos,
	pickCaptionTrack,
	selectVideoQualityPlan,
	shouldCheckpointVideo,
	shouldShowFloatingVideo,
	sponsorSkipLabel,
	videoQualityOptions,
	videoResolverQuery,
	videoResumeSeconds,
	videoTimeLabel,
} from '../public/web/video-ui.js';
import { mergeDocs, mergeVideoProgress as mergeVideoProgressFromMerge, slimDoc } from '../public/web/merge.js';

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

test('playerAttempts uses ANDROID_VR, ANDROID, IOS, and TV_EMBEDDED in order and sanitizes bot errors', () => {
	const attempts = playerAttempts('dQw4w9WgXcQ');
	assert.equal(attempts.length, 4);
	assert.equal(attempts[0].client, 'ANDROID_VR');
	assert.match(attempts[0].headers['user-agent'], /com\.google\.android\.apps\.youtube\.vr\.oculus\/1\.60\.19/);
	const vrBody = JSON.parse(attempts[0].body);
	assert.equal(vrBody.context.client.clientName, 'ANDROID_VR');
	assert.equal(vrBody.context.client.deviceMake, 'Oculus');
	assert.equal(vrBody.context.client.deviceModel, 'Quest 3');
	assert.equal(vrBody.context.client.androidSdkVersion, 32);

	const androidBody = JSON.parse(attempts[1].body);
	assert.equal(androidBody.context.client.clientName, 'ANDROID');
	assert.equal(androidBody.context.client.clientVersion, '20.10.38');

	const iosBody = JSON.parse(attempts[2].body);
	assert.equal(iosBody.context.client.clientName, 'IOS');
	assert.equal(iosBody.context.client.clientVersion, '20.10.4');

	const tvBody = JSON.parse(attempts[3].body);
	assert.equal(tvBody.context.client.clientName, 'TVHTML5_SIMPLY_EMBEDDED_PLAYER');
	assert.equal(tvBody.context.thirdParty.embedUrl, 'https://www.youtube.com/');

	assert.equal(playerRequest('dQw4w9WgXcQ').client, 'ANDROID_VR');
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
	const app = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const ctrl = await readFile(new URL('../public/web/video-controller.js', import.meta.url), 'utf8');
	const ui = await readFile(new URL('../public/web/video-ui.js', import.meta.url), 'utf8');
	assert.match(ctrl, /const videoEl = document\.createElement\('video'\);/);
	const videoScreenBody = ctrl.slice(ctrl.indexOf('function videoScreen('));
	assert.doesNotMatch(videoScreenBody, /document\.createElement\('video'\)/);
	assert.doesNotMatch(ui, /document\.createElement\('video'\)/);
	assert.match(ui, /stage\.append\(videoEl\)/);
	assert.match(ui, /audio only/);
	assert.match(videoScreenBody, /onRemove: \(id\) => removeVideo\(id\)/);
	const videosScreenBody = ctrl.slice(ctrl.indexOf('function videosScreen('), ctrl.indexOf('function videoScreen('));
	assert.match(videosScreenBody, /onRemoveVideo: \(id\) => removeVideo\(id\)/);
	assert.match(ctrl, /if \(state\.tab === 'video'\) updateVideoPlayButton\(\);/);
	assert.match(ctrl, /await playSavedVideo\(videosOf\(state\.doc\)\.videos\.find\(\(item\) => item\.id === id\), Boolean\(videoSpeak\.audioOnly\), picked\)/);
	assert.match(app, /if \(tab !== 'video'\) state\.videoId = tab === 'videos' \? state\.videoId : null;/);
});

test('pickStreams extracts description, best thumbnail, chapters, and deduplicated h264-preferred qualities', () => {
	const picked = pickStreams({
		playabilityStatus: { status: 'OK' },
		videoDetails: {
			videoId: 'dQw4w9WgXcQ',
			title: 'Workshop Build',
			author: 'Builder',
			lengthSeconds: '6000',
			shortDescription: 'Intro notes\n0:00 Intro\n- 02:15 Topic\n01:23:45 Outro\n02:00:00 Beyond End',
			thumbnail: {
				thumbnails: [
					{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg', width: 120, height: 90 },
					{ url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg', width: 1280, height: 720 },
				],
			},
		},
		streamingData: {
			formats: [
				{
					mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
					height: 360,
					bitrate: 400000,
					url: 'https://rr1.googlevideo.com/360-muxed',
				},
			],
			adaptiveFormats: [
				{ mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000, url: 'https://rr1.googlevideo.com/audio-m4a' },
				{ mimeType: 'video/webm; codecs="vp9"', height: 1080, bitrate: 3000000, url: 'https://rr1.googlevideo.com/1080-vp9' },
				{ mimeType: 'video/mp4; codecs="av01.0.08M.08"', height: 1080, bitrate: 3500000, url: 'https://rr1.googlevideo.com/1080-av1' },
				{ mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080, bitrate: 2200000, url: 'https://rr1.googlevideo.com/1080-h264' },
				{ mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 720, bitrate: 1500000, url: 'https://rr1.googlevideo.com/720-h264' },
				{ mimeType: 'video/mp4; codecs="avc1.42001E"', height: 360, bitrate: 500000, url: 'https://rr1.googlevideo.com/360-adapt' },
			],
		},
	});
	assert.equal(picked.ok, true);
	assert.equal(picked.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg');
	assert.match(picked.description, /0:00 Intro/);
	assert.deepEqual(picked.chapters, [
		{ title: 'Intro', startMs: 0 },
		{ title: 'Topic', startMs: 135000 },
		{ title: 'Outro', startMs: 5025000 },
	]);
	assert.deepEqual(
		picked.qualities.map((q) => [q.label, q.height, q.videoUrl, q.muxed]),
		[
			['1080p', 1080, 'https://rr1.googlevideo.com/1080-h264', false],
			['720p', 720, 'https://rr1.googlevideo.com/720-h264', false],
			['360p', 360, 'https://rr1.googlevideo.com/360-muxed', true],
		],
	);
	assert.equal(picked.qualities[0].audioUrl, 'https://rr1.googlevideo.com/audio-m4a');
	assert.equal(picked.qualities[0].audioType, 'audio/mp4');
});

test('parseVideoChapters handles bullets, hours, trailing timestamps, and ignores prose', () => {
	const desc = [
		'Visit at 2:15 for coffee with friends',
		'0:00 Opening',
		'• 01:30 - Middle',
		'Outro (01:02:03)',
		'02:00:00 Past duration',
	].join('\n');
	assert.deepEqual(parseVideoChapters(desc, 4_000_000), [
		{ title: 'Opening', startMs: 0 },
		{ title: 'Middle', startMs: 90_000 },
		{ title: 'Outro', startMs: 3_723_000 },
	]);
});

test('searchRequest and parseSearchResults extract up to 15 ad-free hits and skip ads/shorts', () => {
	const req = searchRequest('woodworking joinery');
	assert.match(req.url, /youtubei\/v1\/search/);
	assert.equal(JSON.parse(req.body).context.client.clientName, 'WEB');
	assert.equal(JSON.parse(req.body).query, 'woodworking joinery');

	const items = [];
	for (let i = 0; i < 20; i++) {
		const id = `vid${String(i).padStart(8, '0')}`;
		items.push({
			videoRenderer: {
				videoId: id,
				title: { runs: [{ text: `Video ${i}` }] },
				ownerText: { runs: [{ text: `Channel ${i}` }] },
				lengthText: { simpleText: '12:34' },
				thumbnail: { thumbnails: [{ url: `https://i.ytimg.com/vi/${id}/hq.jpg`, width: 480, height: 360 }] },
			},
		});
	}
	const body = {
		contents: {
			twoColumnSearchResultsRenderer: {
				primaryContents: {
					sectionListRenderer: {
						contents: [
							{
								adSlotRenderer: {
									videoRenderer: { videoId: 'adVideo1234', title: { simpleText: 'Buy Now' } },
								},
							},
							{
								reelShelfRenderer: {
									items: [{ videoRenderer: { videoId: 'shortVid123', title: { simpleText: 'Short' } } }],
								},
							},
							{ itemSectionRenderer: { contents: items } },
						],
					},
				},
			},
		},
	};
	const hits = parseSearchResults(body);
	assert.equal(hits.length, 15);
	assert.equal(hits[0].id, 'vid00000000');
	assert.equal(hits[0].url, 'https://www.youtube.com/watch?v=vid00000000');
	assert.equal(hits[0].title, 'Video 0');
	assert.equal(hits[0].author, 'Channel 0');
	assert.equal(hits[0].durationMs, 754_000);
	assert.equal(hits[0].thumbnailUrl, 'https://i.ytimg.com/vi/vid00000000/hq.jpg');
	assert.equal(hits.some((h) => h.id === 'adVideo1234' || h.id === 'shortVid123'), false);
});

test('parsePipedStreams and parsePipedSearch match InnerTube shapes and streamHostAllowed supports extraOrigin', () => {
	const piped = parsePipedStreams('dQw4w9WgXcQ', {
		title: 'Piped Song',
		uploader: 'Piped Artist',
		description: 'Notes',
		duration: 180,
		thumbnailUrl: 'https://pipedproxy.example.com/thumb.jpg',
		chapters: [
			{ title: 'Start', start: 0 },
			{ title: 'Chorus', start: 45 },
		],
		audioStreams: [
			{ url: 'https://pipedproxy.example.com/audio.m4a', mimeType: 'audio/mp4', bitrate: 128000, videoOnly: false },
		],
		videoStreams: [
			{ url: 'https://pipedproxy.example.com/1080.mp4', mimeType: 'video/mp4', codec: 'avc1.640028', height: 1080, bitrate: 2000000, videoOnly: true },
			{ url: 'https://pipedproxy.example.com/360.mp4', mimeType: 'video/mp4', codec: 'avc1.42001E', height: 360, bitrate: 400000, videoOnly: false },
		],
	});
	assert.equal(piped.ok, true);
	assert.equal(piped.id, 'dQw4w9WgXcQ');
	assert.equal(piped.title, 'Piped Song');
	assert.equal(piped.author, 'Piped Artist');
	assert.equal(piped.durationMs, 180_000);
	assert.equal(piped.muxed, true);
	assert.equal(piped.videoUrl, 'https://pipedproxy.example.com/360.mp4');
	assert.equal(piped.audioUrl, 'https://pipedproxy.example.com/audio.m4a');
	assert.deepEqual(piped.chapters, [
		{ title: 'Start', startMs: 0 },
		{ title: 'Chorus', startMs: 45_000 },
	]);
	assert.deepEqual(piped.qualities.map((q) => q.label), ['1080p', '360p']);

	const search = parsePipedSearch({
		items: [
			{ type: 'channel', url: '/channel/abc', title: 'Chan' },
			{ type: 'stream', url: '/watch?v=dQw4w9WgXcQ', title: 'Hit', uploaderName: 'Artist', duration: 213, thumbnail: 'https://img.example/1.jpg' },
			{ type: 'stream', url: '/watch?v=aaaaaaaaaaa', title: 'Short', isShort: true, duration: 15 },
		],
	});
	assert.deepEqual(search, [
		{
			id: 'dQw4w9WgXcQ',
			url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			title: 'Hit',
			author: 'Artist',
			durationMs: 213_000,
			thumbnailUrl: 'https://img.example/1.jpg',
		},
	]);

	assert.equal(streamHostAllowed('https://pipedproxy.example.com/v', 'https://pipedproxy.example.com'), true);
	assert.equal(streamHostAllowed('https://other.example.com/v', 'https://pipedproxy.example.com'), false);
});

test('video progress upserts, merges with tie-breaks, survives slimDoc, and drops deleted videos', () => {
	assert.equal(mergeVideoProgressFromMerge, mergeVideoProgress);
	let list = upsertVideoProgress([], { videoId: 'v1', positionMs: 12000, durationMs: 60000, lastPlayedAt: 100 });
	list = upsertVideoProgress(list, { videoId: 'v1', positionMs: 24000, durationMs: 60000, lastPlayedAt: 200 });
	assert.equal(list.length, 1);
	assert.deepEqual(videoProgressFor(list, 'v1'), { videoId: 'v1', positionMs: 24000, durationMs: 60000, lastPlayedAt: 200 });
	assert.equal(videoProgressFor(list, 'missing'), null);
	assert.deepEqual(videosOf({ videos: { videos: [], progress: list } }).progress, list);

	const a = {
		exportedAt: 200,
		videos: {
			videos: [
				{ id: 'v1', title: 'One', addedAt: 10 },
				{ id: 'vTie', title: 'Tie', addedAt: 10 },
			],
			progress: [
				{ videoId: 'v1', positionMs: 30000, durationMs: 60000, lastPlayedAt: 150 },
				{ videoId: 'vTie', positionMs: 10000, durationMs: 60000, lastPlayedAt: 100 },
			],
			deletedIds: ['vDel'],
			deletedAt: { vDel: 120 },
		},
	};
	const b = {
		exportedAt: 100,
		videos: {
			videos: [
				{ id: 'v1', title: 'One', addedAt: 10 },
				{ id: 'vTie', title: 'Tie', addedAt: 10 },
				{ id: 'vDel', title: 'Del', addedAt: 10 },
			],
			progress: [
				{ videoId: 'v1', positionMs: 40000, durationMs: 60000, lastPlayedAt: 120 },
				{ videoId: 'vTie', positionMs: 10000, durationMs: 90000, lastPlayedAt: 100 },
				{ videoId: 'vDel', positionMs: 5000, durationMs: 30000, lastPlayedAt: 110 },
			],
		},
	};
	const merged = mergeDocs(a, b);
	assert.equal(merged.videos.progress.length, 2);
	assert.equal(videoProgressFor(merged.videos.progress, 'v1').positionMs, 30000);
	// Tie on lastPlayedAt & positionMs keeps a's entry (durationMs 60000).
	assert.equal(videoProgressFor(merged.videos.progress, 'vTie').durationMs, 60000);
	assert.equal(videoProgressFor(merged.videos.progress, 'vDel'), null);

	const slim = slimDoc(merged);
	assert.deepEqual(slim.videos.progress, merged.videos.progress);
});

test('video-ui helpers cover search/resolve URLs, qualities, speed, chapters, floating visibility, PiP, and progress checkpoint/resume', () => {
	assert.deepEqual(VIDEO_SPEED_STEPS, [0.8, 1, 1.2, 1.5, 1.8, 2]);
	assert.equal(formatVideoSpeed(1), '1×');
	assert.equal(formatVideoSpeed(1.5), '1.5×');
	assert.equal(formatVideoSpeed(0.8), '0.8×');

	assert.equal(videoResolverQuery('https://pipedapi.kavin.rocks///'), 'https://pipedapi.kavin.rocks');
	assert.equal(videoResolverQuery('http://insecure.example'), '');
	assert.equal(videoResolverQuery('not a url'), '');
	assert.equal(
		buildVideoResolveUrl('https://youtu.be/dQw4w9WgXcQ', 'https://pipedapi.kavin.rocks/'),
		'/api/videos/resolve?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ&resolver=https%3A%2F%2Fpipedapi.kavin.rocks',
	);
	assert.equal(
		buildVideoSearchUrl('joinery tips', 'https://pipedapi.kavin.rocks'),
		'/api/videos/search?q=joinery+tips&resolver=https%3A%2F%2Fpipedapi.kavin.rocks',
	);
	assert.equal(buildVideoSearchUrl('joinery tips', ''), '/api/videos/search?q=joinery+tips');
	assert.equal(isVideoUrlInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
	assert.equal(isVideoUrlInput('dQw4w9WgXcQ'), true);
	assert.equal(isVideoUrlInput('woodworking joinery'), false);

	const picked = {
		id: 'dQw4w9WgXcQ',
		videoUrl: 'https://v.test/360.mp4',
		audioUrl: 'https://v.test/audio.m4a',
		muxed: true,
		qualities: [
			{ label: '1080p', height: 1080, videoUrl: 'https://v.test/1080.mp4', audioUrl: 'https://v.test/audio.m4a', muxed: false },
			{ label: '720p', height: 720, videoUrl: 'https://v.test/720.mp4', audioUrl: 'https://v.test/audio.m4a', muxed: false },
			{ label: '360p', height: 360, videoUrl: 'https://v.test/360.mp4', audioUrl: 'https://v.test/audio.m4a', muxed: true },
		],
	};
	assert.deepEqual(
		videoQualityOptions(picked).map((o) => o.id),
		['auto', '1080p', '720p', '360p', 'audio'],
	);
	const p1080 = selectVideoQualityPlan(picked, '1080p', false);
	assert.equal(p1080.videoUrl, 'https://v.test/1080.mp4');
	assert.equal(p1080.audioUrl, 'https://v.test/audio.m4a');
	assert.equal(p1080.useVideo, true);
	assert.equal(p1080.useAudio, true);
	assert.equal(p1080.muteVideo, true);
	assert.equal(p1080.muxed, false);
	assert.equal(p1080.quality, '1080p');

	const pAudio = selectVideoQualityPlan(picked, 'audio', false);
	assert.equal(pAudio.useVideo, false);
	assert.equal(pAudio.useAudio, true);
	assert.equal(pAudio.audioOnly, true);
	assert.equal(pAudio.quality, 'audio');

	assert.equal(
		shouldShowFloatingVideo({ tab: 'home', activeId: 'vdQw4w9WgXcQ', audioOnly: false, picture: 'https://v.test/360.mp4', floatingHidden: false }),
		true,
	);
	assert.equal(
		shouldShowFloatingVideo({ tab: 'video', activeId: 'vdQw4w9WgXcQ', audioOnly: false, picture: 'https://v.test/360.mp4', floatingHidden: false }),
		false,
	);
	assert.equal(
		shouldShowFloatingVideo({ tab: 'tasks', activeId: 'vdQw4w9WgXcQ', audioOnly: true, picture: 'https://v.test/360.mp4', floatingHidden: false }),
		false,
	);
	assert.equal(
		shouldShowFloatingVideo({ tab: 'tasks', activeId: 'vdQw4w9WgXcQ', audioOnly: false, picture: 'https://v.test/360.mp4', floatingHidden: true }),
		false,
	);

	assert.deepEqual(
		clampFloatingPosition({ left: -40, top: 900, width: 240, height: 180, viewportWidth: 400, viewportHeight: 700, margin: 8 }),
		{ left: 8, top: 512 },
	);

	const chapters = [
		{ title: 'Intro', startMs: 0 },
		{ title: 'Build', startMs: 60_000 },
		{ title: 'Outro', startMs: 180_000 },
	];
	assert.equal(activeChapterIndex(chapters, 0), 0);
	assert.equal(activeChapterIndex(chapters, 65_000), 1);
	assert.equal(activeChapterIndex(chapters, 200_000), 2);
	assert.equal(activeChapterIndex([], 10_000), -1);

	assert.equal(canUseBrowserPip({ pictureInPictureEnabled: true }, { disablePictureInPicture: false, requestPictureInPicture() {} }), true);
	assert.equal(canUseBrowserPip({ pictureInPictureEnabled: false }, { disablePictureInPicture: false, requestPictureInPicture() {} }), false);
	assert.equal(canUseBrowserPip({ pictureInPictureEnabled: true }, { disablePictureInPicture: true, requestPictureInPicture() {} }), false);

	assert.equal(shouldCheckpointVideo({ activeId: 'v1', positionMs: 6000, lastSavedAt: 0, lastSavedPos: 0, now: 5000, force: false }), true);
	assert.equal(shouldCheckpointVideo({ activeId: 'v1', positionMs: 500, lastSavedAt: 0, lastSavedPos: 0, now: 5000, force: false }), false);
	assert.equal(shouldCheckpointVideo({ activeId: 'v1', positionMs: 500, lastSavedAt: 4000, lastSavedPos: 0, now: 5000, force: true }), true);
	assert.equal(videoResumeSeconds({ positionMs: 42_000, durationMs: 120_000 }), 42);
	assert.equal(videoResumeSeconds({ positionMs: 118_000, durationMs: 120_000 }), 0);
	assert.equal(videoTimeLabel(65_000, 125_000), '1:05 / 2:05');
});

test('PWA wires YouTube search, NewPipe player controls, floating mini-player outside #app, browser PiP, progress sync, and resolver setting', async () => {
	const app = await readFile(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const ctrl = await readFile(new URL('../public/web/video-controller.js', import.meta.url), 'utf8');
	const settingsUi = await readFile(new URL('../public/web/settings-ui.js', import.meta.url), 'utf8');
	const ui = await readFile(new URL('../public/web/video-ui.js', import.meta.url), 'utf8');
	const css = await readFile(new URL('../public/web/app.css', import.meta.url), 'utf8');

	// Search vs URL vs Channel handling
	assert.match(ctrl, /if \(isYouTubeChannelInput\(raw\)\) \{\s*await subscribeChannelUrl\(raw\);/);
	assert.match(ctrl, /if \(!isVideoUrlInput\(raw\)\) \{\s*await searchYouTubeVideos\(raw\);/);
	assert.match(ctrl, /buildVideoSearchUrl\(q, videoResolverUrl\(\)\)/);
	assert.match(ctrl, /buildVideoResolveUrl\(raw, videoResolverUrl\(\)\)/);
	assert.match(ui, /video-search-results/);
	assert.match(ui, /onPickSearchHit\?\.\(hit\)/);

	// Floating mini-player persists outside #app on document.body and moves videoEl before app.replaceChildren()
	assert.match(ui, /root\.id = 'floating-video'/);
	assert.match(ui, /doc\.body\.append\(root\)/);
	assert.match(ui, /setPointerCapture\?\.\(event\.pointerId\)/);
	assert.match(ui, /clampFloatingPosition\(/);
	assert.match(app, /if \(state\.tab !== 'video'\) syncFloatingVideo\(\);\s*app\.replaceChildren\(\);/);

	// Browser PiP + split audio sync + Fullscreen + Float
	assert.match(ctrl, /videoEl\.requestPictureInPicture\(\)/);
	assert.match(ctrl, /document\.exitPictureInPicture\(\)/);
	assert.match(ctrl, /videoEl\.addEventListener\('enterpictureinpicture'/);
	assert.match(ctrl, /videoEl\.addEventListener\('leavepictureinpicture'/);
	assert.match(ctrl, /videoEl\.requestFullscreen/);
	assert.match(ctrl, /webkitEnterFullscreen/);
	assert.match(ctrl, /function floatCurrentVideo\(/);

	// NewPipe controls: scrub, -15s/+15s, speed, quality, CC, SponsorBlock, Subscribe, chapters, description, progress checkpoint & resume
	assert.match(ui, /id = 'video-scrub'/);
	assert.match(ui, /id = 'video-speed'/);
	assert.match(ui, /id = 'video-quality'/);
	assert.match(ui, /id = 'video-cc-btn'/);
	assert.match(ui, /id = 'video-caption-lang'/);
	assert.match(ui, /id = 'video-subscribe-btn'/);
	assert.match(ui, /id = 'video-channels'/);
	assert.match(ui, /id = 'video-channel-feed'/);
	assert.match(ui, /button\('-15s'/);
	assert.match(ui, /button\('\+15s'/);
	assert.match(ui, /className = 'video-chapters'/);
	assert.match(ui, /className = 'video-description'/);
	assert.match(ctrl, /upsertVideoProgress\(/);
	assert.match(ctrl, /videoResumeSeconds\(/);
	assert.match(ctrl, /progress: bag\.progress/);
	assert.match(ctrl, /syncVideoCaptionTracks\(/);
	assert.match(ctrl, /loadSponsorBlockSegments\(/);
	assert.match(ctrl, /checkSponsorBlockSkip\(\)/);
	assert.match(ctrl, /upsertChannel\(/);
	assert.match(ctrl, /deleteChannel\(/);

	// Settings custom video resolver URL & SponsorBlock toggle
	assert.match(settingsUi, /export function buildVideoSettingsCard\(/);
	assert.match(settingsUi, /'videoResolverUrl'/);
	assert.match(settingsUi, /sponsorBlockEnabled/);
	assert.match(settingsUi, /Skip sponsors \(SponsorBlock\)/);
	assert.match(css, /\.floating-video \{/);
	assert.match(css, /\.video-frame::cue \{/);
});

test('timedTextToVtt converts srv1/srv3 XML with entities to WEBVTT and passes WEBVTT through', () => {
	const vttIn = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n';
	assert.equal(timedTextToVtt(vttIn), vttIn);

	const srv1 = '<transcript><text start="1.2" dur="3.3">Hello &amp; &lt;b&gt;world&lt;/b&gt; &#39;ok&#39; &quot;yes&quot; &#x21;</text><text start="65.5">Tail cue</text></transcript>';
	const out1 = timedTextToVtt(srv1);
	assert.match(out1, /^WEBVTT\n\n/);
	assert.match(out1, /00:00:01\.200 --> 00:00:04\.500\nHello & <b>world<\/b> 'ok' "yes" !/);
	assert.match(out1, /00:01:05\.500 --> 00:01:07\.500\nTail cue/);

	const srv3 = '<timedtext><body><p t="1200" d="3300"><s>One </s><s>two &amp; three</s></p></body></timedtext>';
	const out3 = timedTextToVtt(srv3);
	assert.match(out3, /00:00:01\.200 --> 00:00:04\.500\nOne two & three/);

	assert.equal(captionHostAllowed('https://www.youtube.com/api/timedtext?v=abc'), true);
	assert.equal(captionHostAllowed('https://rr1.googlevideo.com/timedtext'), true);
	assert.equal(captionHostAllowed('https://piped.example.com/sub.vtt', 'https://piped.example.com'), true);
	assert.equal(captionHostAllowed('https://evil.example.com/sub.vtt'), false);
});

test('parseSponsorBlockSegments filters invalid ranges and sorts by startSec', () => {
	const raw = JSON.stringify([
		{ segment: [120.5, 150.0], category: 'sponsor' },
		{ segment: [5, 5], category: 'intro' },
		{ segment: [20, 10], category: 'outro' },
		{ segment: [-1, 4], category: 'intro' },
		{ segment: [0, 8.2], category: 'intro' },
	]);
	assert.deepEqual(parseSponsorBlockSegments(raw), [
		{ startSec: 0, endSec: 8.2, category: 'intro' },
		{ startSec: 120.5, endSec: 150, category: 'sponsor' },
	]);
	assert.deepEqual(parseSponsorBlockSegments('not json'), []);
});

test('parseYouTubeChannelFeed parses Atom XML and channelFeedUrl builds RSS URL', () => {
	assert.equal(channelFeedUrl('UC_x5XG1OV2P6uZZ5FSM9Ttw'), 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw');
	assert.equal(channelFeedUrl(''), '');
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>UC_x5XG1OV2P6uZZ5FSM9Ttw</yt:channelId>
  <title>Wood &amp; Wire</title>
  <entry>
    <yt:videoId>dQw4w9WgXcQ</yt:videoId>
    <title>Episode &quot;1&quot;</title>
    <author><name>Wood &amp; Wire</name></author>
    <published>2026-01-15T12:00:00+00:00</published>
    <media:group><media:thumbnail url="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"/></media:group>
  </entry>
</feed>`;
	const feed = parseYouTubeChannelFeed(xml);
	assert.equal(feed.channelId, 'UC_x5XG1OV2P6uZZ5FSM9Ttw');
	assert.equal(feed.title, 'Wood & Wire');
	assert.equal(feed.feedUrl, 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw');
	assert.equal(feed.videos.length, 1);
	assert.equal(feed.videos[0].id, 'dQw4w9WgXcQ');
	assert.equal(feed.videos[0].title, 'Episode "1"');
	assert.equal(feed.videos[0].publishedAt, Date.parse('2026-01-15T12:00:00+00:00'));
});

test('video channels upsert, delete tombstone, merge, revive, preserve in slimDoc, and settings flags default cleanly', () => {
	assert.equal(sponsorBlockEnabled({}), true);
	assert.equal(sponsorBlockEnabled({ sponsorBlockEnabled: false }), false);
	assert.equal(captionsEnabled({}), false);
	assert.equal(captionsEnabled({ captionsEnabled: true }), true);

	let bag = upsertChannel({}, { channelId: 'UC_B', title: 'Beta', lastCheckedAt: 120 }, 100);
	bag = upsertChannel(bag, { channelId: 'UC_A', title: 'Alpha' }, 100);
	assert.deepEqual(bag.channels.map((c) => c.channelId), ['UC_A', 'UC_B']);

	const removed = deleteChannel(bag, 'UC_A', 200);
	assert.deepEqual(removed.channels.map((c) => c.channelId), ['UC_B']);
	assert.deepEqual(removed.deletedChannelIds, ['UC_A']);
	assert.equal(removed.deletedChannelsAt.UC_A, 200);

	const mergedDrop = mergeVideos(removed, bag);
	assert.deepEqual(mergedDrop.channels.map((c) => c.channelId), ['UC_B']);
	assert.deepEqual(mergedDrop.deletedChannelIds, ['UC_A']);

	const revived = upsertChannel(removed, { channelId: 'UC_A', title: 'Alpha Back' }, 300);
	const mergedRevive = mergeVideos(removed, revived);
	assert.deepEqual(mergedRevive.channels.map((c) => c.channelId), ['UC_A', 'UC_B']);
	assert.deepEqual(mergedRevive.deletedChannelIds, []);

	const slim = slimDoc({ exportedAt: 300, videos: mergedRevive });
	assert.deepEqual(slim.videos.channels, mergedRevive.channels);
	assert.deepEqual(slim.videos.deletedChannelIds, []);
	assert.deepEqual(slim.videos.deletedChannelsAt, {});
});

test('video-ui power helpers cover captions, SponsorBlock auto-skip, and YouTube channels', () => {
	assert.equal(
		buildVideoCaptionsUrl('https://www.youtube.com/api/timedtext?v=abc', 'https://pipedapi.kavin.rocks/'),
		'/api/videos/captions?url=https%3A%2F%2Fwww.youtube.com%2Fapi%2Ftimedtext%3Fv%3Dabc&resolver=https%3A%2F%2Fpipedapi.kavin.rocks',
	);
	assert.equal(buildVideoSponsorBlockUrl('dQw4w9WgXcQ'), '/api/videos/sponsorblock?id=dQw4w9WgXcQ');
	assert.equal(buildVideoChannelUrl({ id: 'UC_abc12345678' }), '/api/videos/channel?id=UC_abc12345678');
	assert.equal(
		buildVideoChannelUrl({ url: 'https://www.youtube.com/@builder' }),
		'/api/videos/channel?url=https%3A%2F%2Fwww.youtube.com%2F%40builder',
	);

	assert.equal(isYouTubeChannelInput('https://www.youtube.com/@woodshop'), true);
	assert.equal(isYouTubeChannelInput('youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw'), true);
	assert.equal(isYouTubeChannelInput('UC_x5XG1OV2P6uZZ5FSM9Ttw'), true);
	assert.equal(isYouTubeChannelInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), false);
	assert.equal(isYouTubeChannelInput('joinery tips'), false);

	const tracks = [
		{ languageCode: 'en', name: 'English (auto)', url: 'https://youtube.com/t1', isAuto: true },
		{ languageCode: 'en', name: 'English', url: 'https://youtube.com/t2', isAuto: false },
		{ languageCode: 'es', name: 'Spanish', url: 'https://youtube.com/t3', isAuto: false },
	];
	assert.equal(pickCaptionTrack(tracks, '')?.url, 'https://youtube.com/t2');
	assert.equal(pickCaptionTrack(tracks, 'es')?.url, 'https://youtube.com/t3');
	assert.equal(pickCaptionTrack(tracks, captionTrackKey(tracks[0]))?.url, 'https://youtube.com/t1');

	const segments = [
		{ startSec: 10, endSec: 25, category: 'sponsor' },
		{ startSec: 0, endSec: 5, category: 'intro' },
	];
	const skipped = new Set();
	const hit1 = findSponsorBlockSegment(segments, 12, skipped);
	assert.equal(hit1?.endSec, 25);
	assert.equal(sponsorSkipLabel(hit1?.category), 'Skipped sponsor');
	assert.equal(sponsorSkipLabel('intro'), 'Skipped intro');
	skipped.add(hit1.key);
	assert.equal(findSponsorBlockSegment(segments, 12, skipped), null);

	assert.equal(isChannelSubscribed([{ channelId: 'UC_1' }], 'UC_1'), true);
	assert.equal(isChannelSubscribed([{ channelId: 'UC_1' }], 'UC_2'), false);
	const merged = mergeChannelFeedVideos({
		UC_1: { videos: [{ id: 'a', publishedAt: 100 }, { id: 'b', publishedAt: 300 }] },
		UC_2: { videos: [{ id: 'b', publishedAt: 200 }, { id: 'c', publishedAt: 400 }] },
	});
	assert.deepEqual(merged.map((v) => v.id), ['c', 'b', 'a']);
});

test('video re-process drops the cached pick and forces a fresh resolve', async () => {
	const ctrl = await readFile(new URL('../public/web/video-controller.js', import.meta.url), 'utf8');
	const ui = await readFile(new URL('../public/web/video-ui.js', import.meta.url), 'utf8');
	assert.match(ctrl, /async function reprocessVideo\(/);
	const body = ctrl.slice(ctrl.indexOf('async function reprocessVideo('), ctrl.indexOf('async function playSavedVideo('));
	assert.match(body, /pauseSavedVideo\(\)/);
	assert.match(body, /videoSpeak\.picked = null/);
	assert.match(body, /state\.videoId = video\.id/);
	assert.match(body, /go\('video'\)/);
	assert.match(body, /await playSavedVideo\(video, Boolean\(videoSpeak\.audioOnly\)\)/);
	assert.doesNotMatch(body, /playSavedVideo\(video,[^)]*,/);
	assert.match(ctrl, /onReprocessVideo: \(video\) => \{\s*void reprocessVideo\(video\);\s*\}/);
	assert.match(ctrl, /onReprocess: \(video\) => \{\s*void reprocessVideo\(video\);\s*\}/);
	assert.match(ui, /button\('↻', \(\) => onReprocessVideo\?\.\(video\), 'ghost video-reprocess'\)/);
	assert.match(ui, /reprocess\.setAttribute\('aria-label', 're-process video'\)/);
	assert.match(ui, /line\.append\(open, reprocess, del\)/);
	assert.match(ui, /button\('open in browser', \(\) => onOpenInBrowser\?\.\(video\), 'ghost video-open-browser'\)/);
	assert.match(ui, /button\('copy link', \(\) => onCopyLink\?\.\(video\), 'ghost video-copy-link'\)/);
	assert.match(ui, /button\('re-process', \(\) => onReprocess\?\.\(video\), 'ghost video-reprocess'\)/);
});

test('pickStreams prefers browser-playable AAC audio over Dolby ec-3 and H.264 1080p over 4K AV1', async () => {
	const v = await import('../public/web/videos.js');
	const picked = v.pickStreams({
		playabilityStatus: { status: 'OK' },
		videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Test', author: 'Author', lengthSeconds: '120' },
		streamingData: {
			adaptiveFormats: [
				{
					mimeType: 'audio/mp4; codecs="ec-3"',
					bitrate: 384_000,
					url: 'https://rr1.googlevideo.com/videoplayback?id=ec3',
				},
				{
					mimeType: 'audio/mp4; codecs="mp4a.40.2"',
					bitrate: 128_000,
					url: 'https://rr1.googlevideo.com/videoplayback?id=aac',
				},
				{
					mimeType: 'video/mp4; codecs="av01.0.12M.08"',
					height: 2160,
					bitrate: 17_400_000,
					url: 'https://rr1.googlevideo.com/videoplayback?id=av1',
				},
				{
					mimeType: 'video/mp4; codecs="avc1.640028"',
					height: 1080,
					bitrate: 2_500_000,
					url: 'https://rr1.googlevideo.com/videoplayback?id=h264',
				},
			],
		},
	});
	assert.equal(picked.ok, true);
	assert.equal(picked.audioUrl, 'https://rr1.googlevideo.com/videoplayback?id=aac');
	assert.equal(picked.videoUrl, 'https://rr1.googlevideo.com/videoplayback?id=h264');
});

test('safeVideoUrl validates http(s) URLs and falls back to canonical YouTube URL; streamUserAgentForUrl matches client param', async () => {
	const v = await import('../public/web/videos.js');
	assert.equal(
		v.safeVideoUrl({ id: 'vdQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
		'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
	);
	assert.equal(
		v.safeVideoUrl({ id: 'vdQw4w9WgXcQ', url: 'javascript:alert(1)' }),
		'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
	);
	assert.equal(v.safeVideoUrl({ id: 'bad', url: 'javascript:alert(1)' }), '');

	assert.equal(v.streamUserAgentForUrl('https://rr1.googlevideo.com/videoplayback?c=ANDROID_VR'), v.ANDROID_VR_UA);
	assert.equal(v.streamUserAgentForUrl('https://rr1.googlevideo.com/videoplayback?c=IOS'), v.IOS_UA);
	assert.equal(v.streamUserAgentForUrl('https://rr1.googlevideo.com/videoplayback?c=ANDROID'), v.PLAYER_UA);
	assert.equal(v.streamUserAgentForUrl('https://rr1.googlevideo.com/videoplayback?id=1'), v.PLAYER_UA);
});
