import { durationMs, fnv1a64, plainArticleText } from './reads.js';
import { SPEAK_STORE, speakPieces, voiceId } from './ai.js';

const ARTICLE_ID = /^r[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{16}$/;

export function speechBearer(secret, supplied) {
	const own = String(secret || '').trim();
	if (own) return own;
	return String(supplied || '').trim();
}

const speechHashCache = new Map();
const SPEECH_HASH_CACHE_MAX = 256;

export function speechHash(text) {
	const key = String(text || '');
	const hit = speechHashCache.get(key);
	if (hit !== undefined) {
		speechHashCache.delete(key);
		speechHashCache.set(key, hit);
		return hit;
	}
	const hash = fnv1a64(`${SPEAK_STORE}\nclean\n${key}`);
	if (speechHashCache.size >= SPEECH_HASH_CACHE_MAX) {
		speechHashCache.delete(speechHashCache.keys().next().value);
	}
	speechHashCache.set(key, hash);
	return hash;
}

export function stripSpeechNoise(text) {
	return plainArticleText(text)
		.replace(/https?:\/\/\S+/gi, '')
		.replace(/\bwww\.\S+/gi, '')
		.replace(/[ 	]{2,}/g, ' ')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export function acceptSpeechScript(original, cleaned) {
	const source = String(original || '').trim();
	const next = String(cleaned || '').trim();
	if (next.length < 40) return false;
	if (/https?:\/\//i.test(next)) return false;
	if (next.length > source.length * 1.05 + 80) return false;
	if (source.length > 400 && next.length < source.length * 0.4) return false;
	return true;
}

export function storedPieces(text) {
	return speakPieces(text, SPEAK_STORE);
}

export function audioProgressLabel(job) {
	if (!job?.status) return '';
	const total = Math.max(0, Number(job.total) || 0);
	const done = Math.max(0, Number(job.done) || 0);
	const shown = total ? Math.min(done, total) : done;
	if (job.status === 'failed') {
		const reason = String(job.error || '').replace(/\s+/g, ' ').trim();
		const short = reason.length > 80 ? `${reason.slice(0, 77)}…` : reason;
		return short ? `audio failed · ${short}` : 'audio failed';
	}
	if (total > 0 && shown >= total) return 'audio ready';
	if ((job.status === 'preparing' || job.status === 'partial') && shown > 0) return `ready to play · ${shown} of ${total}`;
	if (job.status === 'preparing' && total <= 1) return 'preparing audio';
	if (job.status === 'preparing') return `preparing audio ${shown} of ${total}`;
	if (total && shown > 0 && shown < total) return `audio ${shown} of ${total}`;
	return '';
}

export function nextSpeechIndex(total, ready, prefer) {
	const done = new Set((ready || []).map(Number));
	const wanted = Number(prefer);
	if (Number.isInteger(wanted) && wanted >= 0 && wanted < total && !done.has(wanted)) return wanted;
	for (let i = 0; i < total; i += 1) if (!done.has(i)) return i;
	return -1;
}

export function articleDownloadLabel(status, transfer) {
	if (status === 'failed') return '';
	if (status !== 'ready') return 'generating…';
	if (!transfer) return '';
	const received = Number(transfer.received) || 0;
	const total = Number(transfer.total) || 0;
	if (total <= 0 || received <= 0) return 'downloading…';
	if (received >= total) return '';
	const pct = Math.floor((received * 100) / total);
	return pct > 0 ? `${pct}%` : 'downloading…';
}

export function articleDownloadVisible(status) {
	return status === 'ready';
}

export function expectedSpeechBytes(durationMs) {
	const ms = Number(durationMs) || 0;
	if (ms <= 0) return 0;
	return Math.round(ms * 8);
}

export function articleGenerationLabel(status, received, expected) {
	if (status !== 'preparing') return '';
	const got = Number(received) || 0;
	const total = Number(expected) || 0;
	if (total <= 0 || got <= 0) return 'generating…';
	const pct = Math.min(99, Math.floor((got * 100) / total));
	return pct > 0 ? `generating… ${pct}%` : 'generating…';
}

export function articleAudioJobFromResponse(articleId, res, fallbackTotal, prevDone = 0) {
	const total = Math.max(0, Number(res?.total) || Number(fallbackTotal) || 0);
	const ready = res?.ready;
	let done = Math.max(0, Number(prevDone) || 0);
	if (ready === true) {
		done = total;
	} else if (typeof ready === 'number' && Number.isFinite(ready)) {
		done = Math.max(0, Math.floor(ready));
	} else if (Array.isArray(ready)) {
		done = ready.length;
	} else if (ready === false) {
		const idx = Number(res?.index);
		const floor = Number.isInteger(idx) && idx >= 0 ? idx + 1 : 1;
		done = Math.max(done, floor);
		if (total > 1 && done >= total) done = total - 1;
	}
	if (total > 0) done = Math.min(done, total);
	const status = total > 0 && done >= total ? 'ready' : done > 0 ? 'partial' : 'preparing';
	return { status, done, total, articleId };
}

export function articleFileName(title) {
	const clean = String(title || '').replace(/[^\w. -]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
	return `${clean || 'article'}.mp3`;
}

export function audioByteRange(header) {
	const trimmed = String(header || '').trim();
	const suffixMatch = /^bytes=-(\d+)$/i.exec(trimmed);
	if (suffixMatch) {
		const suffix = Number(suffixMatch[1]);
		if (!Number.isInteger(suffix) || suffix <= 0) return null;
		return { suffix };
	}
	const match = /^bytes=(\d+)-(\d*)$/i.exec(trimmed);
	if (!match) return null;
	const offset = Number(match[1]);
	const end = match[2] === '' ? null : Number(match[2]);
	if (!Number.isInteger(offset) || offset < 0) return null;
	if (end != null && (!Number.isInteger(end) || end < offset)) return null;
	return end == null ? { offset } : { offset, length: end - offset + 1 };
}

export function audioContentRange(range, size) {
	if (!range || !Number.isFinite(size) || size <= 0) return null;
	if (Number.isFinite(range.suffix) && range.suffix > 0) {
		const length = Math.min(range.suffix, size);
		const start = size - length;
		if (start === 0 && length === size) return null;
		return { start, end: start + length - 1, size };
	}
	const offset = Number.isFinite(range.offset) ? range.offset : null;
	const length = Number.isFinite(range.length) ? range.length : null;
	if (offset == null && length == null) return null;
	const start = offset ?? Math.max(0, size - (length ?? 0));
	const span = length ?? size - start;
	if (!Number.isFinite(start) || !Number.isFinite(span) || span <= 0 || start < 0 || start + span > size) return null;
	if (start === 0 && span === size) return null;
	return { start, end: start + span - 1, size };
}

export function mediaErrorStopsPlayback(code, partial) {
	if (partial) return false;
	return code === 2 || code === 3 || code === 4;
}

export function showArticleDownload() {
	return false;
}

export const SPEECH_START_BYTES = 16_000;

export function speechUsesMediaSource(supported) {
	return supported === true;
}

export function speechStartReady(received, started) {
	return !started && Number(received) > SPEECH_START_BYTES;
}

export function playbackKind({ ready, canLive } = {}) {
	if (ready) return 'stored';
	if (canLive) return 'live';
	return 'hold';
}

export function attachTruncatedSpeech() {
	return false;
}

export function liveAudioPath(id, token) {
	return `/api/articles/live?id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`;
}

export function audioIsFullRead(header) {
	const range = audioByteRange(header);
	if (!range) return true;
	return range.offset === 0 && range.length == null && range.suffix == null;
}

export function staleMediaError(current, seen) {
	return current !== seen;
}

export function playedWordMs(audioMs, audioDurationMs, textDurationMs) {
	const audio = Number(audioMs) || 0;
	const audioDur = Number(audioDurationMs);
	const textDur = Number(textDurationMs) || 0;
	if (!Number.isFinite(audioDur) || audioDur <= 0 || textDur <= 0) return Math.max(0, audio);
	return Math.min(textDur, Math.round((textDur * Math.max(0, audio)) / audioDur));
}

export function audioMsFromWord(wordMs, audioDurationMs, textDurationMs) {
	const word = Number(wordMs) || 0;
	const audioDur = Number(audioDurationMs);
	const textDur = Number(textDurationMs) || 0;
	if (!Number.isFinite(audioDur) || audioDur <= 0 || textDur <= 0) return Math.max(0, word);
	const clamped = Math.min(textDur, Math.max(0, word));
	return Math.min(audioDur, Math.round((audioDur * clamped) / textDur));
}

export function articleResumeMs(requestedMs, rowStartMs, rowEndMs) {
	const start = Math.max(0, Number(rowStartMs) || 0);
	const end = Number(rowEndMs);
	const requested = Math.max(0, Number(requestedMs) || 0);
	if (!Number.isFinite(end) || end <= start) return Math.max(start, requested);
	return Math.min(end, Math.max(start, requested));
}

export function articleAudioSeekSec(wordMs, rowStartMs, rowEndMs, audioDurationSec) {
	const start = Number(rowStartMs) || 0;
	const end = Number(rowEndMs) || start;
	const span = Math.max(0, end - start);
	const into = Math.max(0, (Number(wordMs) || 0) - start);
	const audioMs = Number(audioDurationSec) * 1000;
	return audioMsFromWord(into, audioMs, span) / 1000;
}

export function shouldCheckpointArticle(positionMs, pendingWordMs) {
	const pending = Number(pendingWordMs) || 0;
	const pos = Number(positionMs) || 0;
	if (pending > 0 && pos + 1000 < pending) return false;
	return true;
}

export function storedRows(text) {
	let cursor = 0;
	return storedPieces(text).map((piece, index) => {
		const slice = Math.max(1, durationMs(piece));
		const row = { index, text: piece, startMs: cursor, endMs: cursor + slice };
		cursor += slice;
		return row;
	});
}

export function speechObjectKey(userId, articleId, voice, hash, index) {
	if (!ARTICLE_ID.test(articleId) || !HASH.test(hash)) return '';
	const id = voiceId(voice);
	const n = Number(index);
	if (!Number.isInteger(n) || n < 0 || n > 80) return '';
	return `speech/${userId}/${articleId}/${id}/${hash}/${n}.mp3`;
}
