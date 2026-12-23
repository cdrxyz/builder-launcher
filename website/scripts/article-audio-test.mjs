import assert from 'node:assert/strict';
import test from 'node:test';
import { articleAudioJobFromResponse, articleAudioSeekSec, articleDownloadLabel, articleDownloadVisible, articleFileName, articleGenerationLabel, articleResumeMs, attachTruncatedSpeech, audioByteRange, audioContentRange, audioIsFullRead, audioMsFromWord, audioProgressLabel, expectedSpeechBytes, liveAudioPath, mediaErrorStopsPlayback, nextSpeechIndex, playbackKind, playedWordMs, shouldCheckpointArticle, showArticleDownload, speechBearer, speechHash, speechObjectKey, speechStartReady, speechUsesMediaSource, staleMediaError, storedPieces, stripSpeechNoise, acceptSpeechScript } from '../public/web/article-audio.js';

test('saved article audio is keyed per account, article, and voice', () => {
	const text = 'Paced bottle feeding lets the baby set the pace. '.repeat(40);
	const hash = speechHash(text);
	assert.equal(hash.length, 16);
	assert.notEqual(hash, speechHash(`${text} more`));
	assert.equal(
		speechObjectKey('user', 'r046a4934057f51cf', 'Leo', hash, 0),
		`speech/user/r046a4934057f51cf/leo/${hash}/0.mp3`,
	);
	assert.equal(speechObjectKey('user', 'nope', 'leo', hash, 0), '');
	assert.equal(storedPieces(text).length, 1);
	assert.equal(storedPieces(`${text} `.repeat(40)).every((piece) => piece.length <= 60_000), true);
});

test('article speech is generated on the account host, not in the browser', async () => {
	assert.equal(speechBearer('server-key', ''), 'server-key');
	assert.equal(speechBearer('', 'user-token'), 'user-token');
	assert.equal(stripSpeechNoise('Read this https://example.com/ad now.'), 'Read this now.');
	assert.equal(stripSpeechNoise('Read [the follow-up](https://example.com/next) now.'), 'Read the follow-up now.');
	assert.equal(acceptSpeechScript('a'.repeat(80), 'a'.repeat(80)), true);
	assert.equal(acceptSpeechScript('a'.repeat(80), 'short'), false);
	const app = await import('node:fs').then((fs) => fs.readFileSync(new URL('../public/web/app.js', import.meta.url), 'utf8'));
	assert.doesNotMatch(app, /https:\/\/api\.x\.ai\/v1\/tts/);
	assert.match(app, /function requestBackendSpeech/);
	assert.doesNotMatch(app, /plan = await ensureSpeech\(\)/);
});

test('article audio progress says how far, when ready, and when it failed', () => {
	assert.equal(audioProgressLabel(null), '');
	assert.equal(audioProgressLabel({ status: 'preparing', done: 0, total: 1 }), 'preparing audio');
	assert.equal(audioProgressLabel({ status: 'preparing', done: 0, total: 17 }), 'preparing audio 0 of 17');
	assert.equal(audioProgressLabel({ status: 'preparing', done: 3, total: 17 }), 'ready to play · 3 of 17');
	assert.equal(audioProgressLabel({ status: 'partial', done: 3, total: 17 }), 'ready to play · 3 of 17');
	assert.equal(audioProgressLabel({ status: 'ready', done: 17, total: 17 }), 'audio ready');
	assert.equal(audioProgressLabel({ status: 'failed', done: 3, total: 17, error: 'Speech HTTP 429' }), 'audio failed · Speech HTTP 429');
	assert.equal(audioProgressLabel({ status: 'failed' }), 'audio failed');
});

test('the clip being played is generated before the rest', () => {
	assert.equal(nextSpeechIndex(17, [], 0), 0);
	assert.equal(nextSpeechIndex(17, [0], null), 1);
	assert.equal(nextSpeechIndex(17, [0, 1, 2], 5), 5);
	assert.equal(nextSpeechIndex(17, [0, 1, 2, 5], 5), 3);
	assert.equal(nextSpeechIndex(17, [0, 1, 2], 2), 3);
	assert.equal(nextSpeechIndex(3, [0, 1, 2], null), -1);
});

test('a stored article can be streamed from a byte range, and a source switch is not a failure', () => {
	assert.equal(audioByteRange(''), null);
	assert.deepEqual(audioByteRange('bytes=0-1'), { offset: 0, length: 2 });
	assert.deepEqual(audioByteRange('bytes=100-'), { offset: 100 });
	assert.equal(audioByteRange('bytes=9-1'), null);
	assert.equal(mediaErrorStopsPlayback(1), false);
	assert.equal(mediaErrorStopsPlayback(4), true);
	assert.equal(mediaErrorStopsPlayback(null), false);
	assert.equal(audioContentRange({ suffix: undefined, offset: undefined }, 16748), null);
	assert.equal(audioContentRange({ offset: NaN }, 16748), null);
	assert.deepEqual(audioContentRange({ offset: 0, length: 1024 }, 16748), { start: 0, end: 1023, size: 16748 });
	assert.equal(audioContentRange({ offset: 0, length: 16748 }, 16748), null);
	assert.deepEqual(audioContentRange({ suffix: 100 }, 1000), { start: 900, end: 999, size: 1000 });
});

test('an article download says generating until the file exists, never 0%', () => {
	assert.equal(articleDownloadLabel(''), 'generating…');
	assert.equal(articleDownloadLabel('preparing'), 'generating…');
	assert.equal(articleDownloadLabel('preparing', { received: 0, total: 0 }), 'generating…');
	assert.equal(articleDownloadLabel('ready'), '');
	assert.equal(articleDownloadLabel('ready', { received: 0, total: 0 }), 'downloading…');
	assert.equal(articleDownloadLabel('ready', { received: 10, total: 0 }), 'downloading…');
	assert.equal(articleDownloadLabel('ready', { received: 37, total: 100 }), '37%');
	assert.equal(articleDownloadLabel('failed'), '');
	assert.equal(articleFileName('The Real Title'), 'The Real Title.mp3');
	assert.equal(articleFileName('a/b?'), 'ab.mp3');
	assert.equal(articleFileName(''), 'article.mp3');
	assert.equal(articleDownloadVisible('preparing'), false);
	assert.equal(articleDownloadVisible(''), false);
	assert.equal(articleDownloadVisible('failed'), false);
	assert.equal(articleDownloadVisible('ready'), true);
	assert.equal(showArticleDownload(), false);
	assert.equal(speechUsesMediaSource(false), false);
	assert.equal(speechUsesMediaSource(true), true);
	assert.equal(speechStartReady(16_001, false), true);
	assert.equal(speechStartReady(16_000, false), false);
	assert.equal(speechStartReady(20_000, true), false);
	assert.equal(mediaErrorStopsPlayback(3, true), false);
	assert.equal(mediaErrorStopsPlayback(3, false), true);
	assert.equal(expectedSpeechBytes(1000), 8000);
	assert.equal(articleGenerationLabel('ready', 8000, 8000), '');
	assert.equal(articleGenerationLabel('failed', 10, 8000), '');
	assert.equal(articleGenerationLabel('preparing', 0, 8000), 'generating…');
	assert.equal(articleGenerationLabel('preparing', 2960, 8000), 'generating… 37%');
	assert.equal(articleGenerationLabel('preparing', 9000, 8000), 'generating… 99%');
});

test('a saved article streams from the account url, and a truncated mp3 is not a stream', () => {
	assert.equal(playbackKind({ ready: true, canLive: true }), 'stored');
	assert.equal(playbackKind({ ready: false, canLive: true }), 'live');
	assert.equal(playbackKind({ ready: false, canLive: false }), 'hold');
	assert.equal(attachTruncatedSpeech(), false);
	assert.equal(liveAudioPath('r046a4934057f51cf', 7), '/api/articles/live?id=r046a4934057f51cf&t=7');
	assert.equal(audioIsFullRead(''), true);
	assert.equal(audioIsFullRead('bytes=0-'), true);
	assert.equal(audioIsFullRead('bytes=0-1'), false);
	assert.equal(audioIsFullRead('bytes=100-'), false);
	assert.equal(staleMediaError(2, 1), true);
	assert.equal(staleMediaError(2, 2), false);
	assert.equal(playedWordMs(15000, 30000, 60000), 30000);
	assert.equal(playedWordMs(1000, Infinity, 60000), 1000);
});

test('a saved article resumes and seeks inside the file, and does not save 0 before that seek lands', () => {
	assert.equal(audioMsFromWord(30_000, 30_000, 60_000), 15_000);
	assert.equal(audioMsFromWord(1_000, Infinity, 60_000), 1_000);
	assert.equal(articleResumeMs(120_000, 0, 600_000), 120_000);
	assert.equal(articleResumeMs(0, 0, 600_000), 0);
	assert.equal(articleResumeMs(700_000, 0, 600_000), 600_000);
	assert.equal(articleAudioSeekSec(120_000, 0, 240_000, 120), 60);
	assert.equal(articleAudioSeekSec(90_000, 60_000, 180_000, 60), 15);
	assert.equal(articleAudioSeekSec(60_000, 60_000, 180_000, 60), 0);
	assert.equal(shouldCheckpointArticle(0, 120_000), false);
	assert.equal(shouldCheckpointArticle(119_000, 120_000), true);
	assert.equal(shouldCheckpointArticle(0, 0), true);
});

test('the page seeks stored article audio instead of restarting at the chunk start', async () => {
	const fs = await import('node:fs');
	const app = fs.readFileSync(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const body = (name) => {
		const start = app.indexOf(`function ${name}(`);
		const next = app.indexOf('\nfunction ', start + 1);
		return app.slice(start, next);
	};
	assert.match(body('readPlay'), /articleResumeMs\(/);
	assert.match(body('playAccountUrl'), /articleAudioSeekSec\(/);
	assert.match(body('playAccountUrl'), /shouldCheckpointArticle\(/);
	assert.doesNotMatch(body('speakStoredChunk'), /positionMs = row\.startMs/);
	assert.doesNotMatch(app, /readSpeak\.positionMs = rows\[readSpeak\.index\]\?\.startMs/);
	assert.match(body('publishArticleSession'), /seekbackward/);
	assert.match(body('publishArticleSession'), /seekto/);
});

test('article generation label only shows generating when actively preparing, and multi-piece responses honor res.ready', () => {
	assert.equal(articleGenerationLabel('', 0, 8000), '');
	assert.equal(articleGenerationLabel(null, 0, 8000), '');
	assert.equal(articleGenerationLabel('partial', 1000, 8000), '');
	assert.equal(articleGenerationLabel('preparing', 0, 8000), 'generating…');
	assert.deepEqual(
		articleAudioJobFromResponse('r1', { ready: true, total: 1, index: 0 }, 1, 0),
		{ status: 'ready', done: 1, total: 1, articleId: 'r1' },
	);
	assert.deepEqual(
		articleAudioJobFromResponse('r1', { ready: false, total: 4, index: 0 }, 4, 0),
		{ status: 'partial', done: 1, total: 4, articleId: 'r1' },
	);
	assert.deepEqual(
		articleAudioJobFromResponse('r1', { ready: 2, total: 5 }, 5, 0),
		{ status: 'partial', done: 2, total: 5, articleId: 'r1' },
	);
	assert.deepEqual(
		articleAudioJobFromResponse('r1', { ready: 5, total: 5 }, 5, 2),
		{ status: 'ready', done: 5, total: 5, articleId: 'r1' },
	);
	assert.deepEqual(
		articleAudioJobFromResponse('r1', { ready: [0, 1, 2], total: 5 }, 5, 0),
		{ status: 'partial', done: 3, total: 5, articleId: 'r1' },
	);
	assert.deepEqual(
		articleAudioJobFromResponse('r1', { ready: 0, total: 3 }, 3, 0),
		{ status: 'preparing', done: 0, total: 3, articleId: 'r1' },
	);
});

test('browser speechSynthesis is pausable, article speed updates live, TTS requests deduplicate, dead code is removed, and voiceMenu closes cleanly', async () => {
	const fs = await import('node:fs');
	const app = fs.readFileSync(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const sw = fs.readFileSync(new URL('../public/web/sw.js', import.meta.url), 'utf8');
	const body = (name) => {
		const start = app.indexOf(`function ${name}(`);
		const next = app.indexOf('\nfunction ', start + 1);
		return app.slice(start, next);
	};
	assert.match(body('isReadPlaying'), /audibleClip\(\)/);
	assert.match(body('isReadPlaying'), /readSpeak\.engine === 'browser'/);
	assert.match(body('isReadPlaying'), /speechSynthesis/);
	assert.match(body('readToggle'), /isReadPlaying\(article\.id\)/);
	assert.match(body('readSeek'), /isReadPlaying\(article\.id\)/);
	assert.match(body('setSpeed'), /readSpeak\.audio\.playbackRate = state\.speed/);
	assert.match(body('playAccountUrl'), /clip\.playbackRate = state\.speed/);
	assert.match(body('playAccountUrl'), /clip\.onloadedmetadata = applyRate/);
	assert.match(body('playAccountUrl'), /clip\.onplay = applyRate/);
	assert.match(body('speakBrowserChunk'), /utter\.rate = state\.speed \|\| 1/);
	assert.match(body('requestBackendSpeech'), /speechInFlight\.get\(key\)/);
	assert.match(body('requestBackendSpeech'), /speechInFlight\.set\(key, promise\)/);
	assert.match(body('prepareArticleAudio'), /articleAudioJobFromResponse\(/);
	assert.match(body('readPlay'), /articleAudioJobFromResponse\(/);
	for (const dead of ['ensureSpeech', 'bearerForSpeech', 'fetchSpeech', 'pushLiveChunk', 'storeArticleAudio', 'speakRemoteChunk', 'noteGeneration', 'downloadArticle', 'saveArticleFile']) {
		assert.doesNotMatch(app, new RegExp(`function ${dead}\\b`), `dead helper ${dead} should be removed`);
	}
	assert.doesNotMatch(sw, /\/api\/articles\/live/);
	assert.doesNotMatch(sw, /liveStreams/);
	assert.match(sw, /builder-launcher-web-v95/);
	assert.match(body('onSpeedMenuKey'), /state\.voiceMenu/);
	assert.match(body('onSpeedMenuPointer'), /state\.voiceMenu/);
	assert.match(body('onSpeedMenuPointer'), /\.voice-trigger/);
	assert.match(body('go'), /state\.voiceMenu = false/);
	assert.match(app, /addEventListener\('resize',[\s\S]*?state\.voiceMenu = false/);
});

test('long articles chain into ceiling-sized pieces under one full-text hash', () => {
	const longText = 'The quick brown fox jumps over the lazy dog. '.repeat(4500).slice(0, 114_000);
	const pieces = storedPieces(longText);
	assert.equal(pieces.length, 2);
	assert.ok(pieces.every((piece) => piece.length <= 60_000));
	assert.equal(pieces.join(' ').replace(/\s+/g, ' ').trim(), longText.replace(/\s+/g, ' ').trim());
	const hash = speechHash(longText);
	assert.equal(hash.length, 16);
	assert.notEqual(hash, speechHash(pieces[0]));
	assert.equal(storedPieces('A short post. '.repeat(10)).length, 1);
});
