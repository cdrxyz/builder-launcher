export const SAVED_FEED = 'saved-videos';
export const MAX_VIDEOS = 100;
export const PLAYER_KEY = 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w';
export const ANDROID_VR_UA = 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
export const PLAYER_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';
export const IOS_UA = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)';
export const TV_EMBEDDED_UA = 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version';
export const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ID = /^[A-Za-z0-9_-]{11}$/;

export function youtubeId(raw) {
	const text = String(raw || '').trim();
	if (!text) return '';
	if (ID.test(text)) return text;
	let url;
	try {
		url = new URL(text.includes('://') ? text : `https://${text}`);
	} catch {
		return '';
	}
	const host = url.hostname.replace(/^www\./, '').toLowerCase();
	if (host === 'youtu.be') {
		const id = url.pathname.split('/').filter(Boolean)[0] || '';
		return ID.test(id) ? id : '';
	}
	if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'music.youtube.com') return '';
	const fromQuery = url.searchParams.get('v') || '';
	if (ID.test(fromQuery)) return fromQuery;
	const parts = url.pathname.split('/').filter(Boolean);
	const marker = parts.findIndex((part) => part === 'shorts' || part === 'embed' || part === 'live' || part === 'v');
	const id = marker >= 0 ? parts[marker + 1] || '' : '';
	return ID.test(id) ? id : '';
}

export function canonicalUrl(id) {
	return ID.test(id) ? `https://www.youtube.com/watch?v=${id}` : '';
}

export function playerRequest(id, client = 'ANDROID_VR') {
	const kind = String(client || 'ANDROID_VR').toUpperCase();
	let userAgent = ANDROID_VR_UA;
	let context;
	if (kind === 'ANDROID_VR') {
		userAgent = ANDROID_VR_UA;
		context = {
			client: {
				clientName: 'ANDROID_VR',
				clientVersion: '1.60.19',
				deviceMake: 'Oculus',
				deviceModel: 'Quest 3',
				osName: 'Android',
				osVersion: '12L',
				androidSdkVersion: 32,
				hl: 'en',
				gl: 'US',
			},
		};
	} else if (kind === 'IOS') {
		userAgent = IOS_UA;
		context = {
			client: {
				clientName: 'IOS',
				clientVersion: '20.10.4',
				hl: 'en',
				gl: 'US',
			},
		};
	} else if (kind === 'TV_EMBEDDED') {
		userAgent = TV_EMBEDDED_UA;
		context = {
			client: {
				clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
				clientVersion: '2.0',
				hl: 'en',
				gl: 'US',
			},
			thirdParty: {
				embedUrl: 'https://www.youtube.com/',
			},
		};
	} else {
		userAgent = PLAYER_UA;
		context = {
			client: {
				clientName: 'ANDROID',
				clientVersion: '20.10.38',
				hl: 'en',
				gl: 'US',
				androidSdkVersion: 34,
			},
		};
	}
	return {
		client: kind,
		url: `https://www.youtube.com/youtubei/v1/player?key=${PLAYER_KEY}&prettyPrint=false`,
		headers: {
			'content-type': 'application/json',
			'user-agent': userAgent,
		},
		body: JSON.stringify({
			context,
			videoId: id,
			contentCheckOk: true,
			racyCheckOk: true,
		}),
	};
}

export function playerAttempts(id) {
	return [
		playerRequest(id, 'ANDROID_VR'),
		playerRequest(id, 'ANDROID'),
		playerRequest(id, 'IOS'),
		playerRequest(id, 'TV_EMBEDDED'),
	];
}

export function searchRequest(query) {
	return {
		url: `https://www.youtube.com/youtubei/v1/search?key=${PLAYER_KEY}&prettyPrint=false`,
		headers: {
			'content-type': 'application/json',
			'user-agent': WEB_UA,
		},
		body: JSON.stringify({
			context: {
				client: {
					clientName: 'WEB',
					clientVersion: '2.20250301.00.00',
					hl: 'en',
					gl: 'US',
				},
			},
			query: String(query || '').trim(),
			params: 'EgIQAQ==',
		}),
	};
}

export function publicVideoError(reason) {
	const text = String(reason || '').trim();
	if (!text || /sign in|not a bot/i.test(text)) return 'Could not play that video.';
	return text;
}

function mime(format) {
	return String(format?.mimeType || '').split(';')[0].trim().toLowerCase();
}

function playable(formats) {
	return (formats || []).filter((format) => format?.url && !format.signatureCipher && !format.cipher);
}

function best(formats, test) {
	return playable(formats).filter(test).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] || null;
}

function bestThumbnail(thumbnails) {
	if (!Array.isArray(thumbnails) || !thumbnails.length) return '';
	let bestUrl = '';
	let bestArea = -1;
	for (const thumb of thumbnails) {
		const url = String(thumb?.url || '').trim();
		if (!url) continue;
		const area = (Number(thumb.width || 0) || 0) * (Number(thumb.height || 0) || 0);
		if (area >= bestArea) {
			bestArea = area;
			bestUrl = url;
		}
	}
	return bestUrl;
}

function parseTimestampMs(raw) {
	const parts = String(raw || '').trim().split(':').map((part) => Number(part));
	if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) return -1;
	if (parts.length === 2) {
		const [m, s] = parts;
		if (s >= 60) return -1;
		return (m * 60 + s) * 1000;
	}
	const [h, m, s] = parts;
	if (m >= 60 || s >= 60) return -1;
	return (h * 3600 + m * 60 + s) * 1000;
}

export function parseVideoChapters(description, durationMs = 0) {
	const text = String(description || '');
	if (!text) return [];
	const maxMs = Number.isFinite(Number(durationMs)) && Number(durationMs) > 0 ? Number(durationMs) : 0;
	const leading = /^\s*(?:[-–—•*]|\d+[.)])?\s*[\[(]?(\d{1,2}:\d{2}(?::\d{2})?)[\])]?\s*(?:[-–—:|]\s*)?(.+?)\s*$/;
	const trailingSep = /^\s*(?:[-–—•*]|\d+[.)])?\s*(.+?)\s*(?:[-–—:|]\s*[\[(]?(\d{1,2}:\d{2}(?::\d{2})?)[\])]?|[\[(](\d{1,2}:\d{2}(?::\d{2})?)[\])])\s*$/;
	const byStart = new Map();
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let ts = '';
		let title = '';
		const mLead = trimmed.match(leading);
		if (mLead) {
			ts = mLead[1];
			title = mLead[2];
		} else {
			const mTrail = trimmed.match(trailingSep);
			if (mTrail) {
				title = mTrail[1];
				ts = mTrail[2] || mTrail[3] || '';
			}
		}
		if (!ts) continue;
		const startMs = parseTimestampMs(ts);
		if (startMs < 0) continue;
		if (maxMs > 0 && startMs > 0 && startMs >= maxMs) continue;
		const cleanTitle = title.replace(/^[-–—:|•*\s]+/, '').replace(/[-–—:|\s]+$/, '').trim();
		if (!cleanTitle) continue;
		if (!byStart.has(startMs)) byStart.set(startMs, { title: cleanTitle, startMs });
	}
	return [...byStart.values()].sort((a, b) => a.startMs - b.startMs);
}

function formatHeight(format) {
	const direct = Number(format?.height || 0);
	if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
	const label = String(format?.qualityLabel || format?.quality || '');
	const match = label.match(/(\d{3,4})p/i);
	return match ? Number(match[1]) : 0;
}

function videoCodecRank(format) {
	const raw = `${format?.mimeType || ''} ${format?.codec || ''}`.toLowerCase();
	const type = mime(format);
	if (/av01|av1/.test(raw)) return 1;
	if (type === 'video/mp4' && /avc1|h264/.test(raw)) return 4;
	if (type === 'video/mp4') return 3;
	if (type === 'video/webm' && /vp9|vp8/.test(raw)) return 2;
	return 1;
}

function buildQualities(videoFormats, audio, isMuxedFn) {
	const byHeight = new Map();
	for (const format of videoFormats) {
		const height = formatHeight(format);
		if (height <= 0) continue;
		const isMuxed = Boolean(isMuxedFn(format));
		const rank = videoCodecRank(format);
		const bitrate = Number(format?.bitrate || 0) || 0;
		const prev = byHeight.get(height);
		const better =
			!prev
			|| rank > prev.rank
			|| (rank === prev.rank && isMuxed && !prev.muxed)
			|| (rank === prev.rank && isMuxed === prev.muxed && bitrate > prev.bitrate);
		if (better) {
			byHeight.set(height, {
				rank,
				bitrate,
				entry: {
					label: `${height}p`,
					height,
					videoUrl: format.url,
					audioUrl: audio?.url || (isMuxed ? format.url : ''),
					muxed: isMuxed,
					videoType: mime(format),
					audioType: audio ? mime(audio) : (isMuxed ? mime(format) : ''),
				},
			});
		}
	}
	return [...byHeight.values()]
		.sort((a, b) => b.entry.height - a.entry.height)
		.map((item) => item.entry);
}

export function pickStreams(player) {
	const status = player?.playabilityStatus?.status || '';
	if (status !== 'OK') {
		return {
			ok: false,
			reason: String(player?.playabilityStatus?.reason || 'Could not play that video.'),
		};
	}
	const details = player.videoDetails || {};
	const streaming = player.streamingData || {};
	const formats = [...(streaming.formats || []), ...(streaming.adaptiveFormats || [])];
	const audio = best(formats, (format) => mime(format) === 'audio/mp4')
		|| best(formats, (format) => mime(format).startsWith('audio/'));
	const isMuxedFormat = (format) => mime(format).startsWith('video/') && /mp4a|opus/.test(String(format.mimeType || ''));
	const muxed = best(formats, isMuxedFormat);
	const picture = muxed || best(formats, (format) => mime(format) === 'video/mp4')
		|| best(formats, (format) => mime(format).startsWith('video/'));
	if (!audio && !picture) return { ok: false, reason: 'No playable stream.' };
	const seconds = Number(details.lengthSeconds || 0);
	const durationMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
	const description = String(details.shortDescription || '');
	const thumbnailUrl = bestThumbnail(details.thumbnail?.thumbnails);
	const chapters = parseVideoChapters(description, durationMs);
	const videoFormats = playable(formats).filter((format) => mime(format).startsWith('video/'));
	const qualities = buildQualities(videoFormats, audio, isMuxedFormat);
	return {
		ok: true,
		id: String(details.videoId || ''),
		title: String(details.title || 'Video'),
		author: String(details.author || ''),
		durationMs,
		description,
		thumbnailUrl,
		chapters,
		audioUrl: audio?.url || picture?.url || '',
		audioType: audio ? mime(audio) : mime(picture),
		videoUrl: picture?.url || '',
		videoType: picture ? mime(picture) : '',
		muxed: Boolean(muxed),
		qualities,
	};
}

function textOf(node) {
	if (!node) return '';
	if (typeof node === 'string') return node.trim();
	if (typeof node.simpleText === 'string') return node.simpleText.trim();
	if (Array.isArray(node.runs)) {
		return node.runs.map((run) => String(run?.text || '')).join('').trim();
	}
	return '';
}

const SKIP_SEARCH_KEYS = /^(adSlot|promoted|displayAd|searchPyv|reelShelf|reelItem|shortsLockup|inFeedAd|merchandiseShelf)/i;

export function parseSearchResults(body) {
	let data = body;
	if (typeof data === 'string') {
		try {
			data = JSON.parse(data);
		} catch {
			return [];
		}
	}
	if (!data || typeof data !== 'object') return [];
	const results = [];
	const seen = new Set();
	function walk(node) {
		if (!node || typeof node !== 'object' || results.length >= 15) return;
		if (Array.isArray(node)) {
			for (const item of node) {
				walk(item);
				if (results.length >= 15) return;
			}
			return;
		}
		if (node.videoRenderer && typeof node.videoRenderer === 'object') {
			const v = node.videoRenderer;
			const id = String(v.videoId || '');
			const isAd = Boolean(v.isAd)
				|| (Array.isArray(v.badges) && v.badges.some((b) => /ad|sponsored/i.test(textOf(b?.metadataBadgeRenderer?.label))));
			if (!isAd && ID.test(id) && !seen.has(id)) {
				const title = textOf(v.title);
				if (title) {
					seen.add(id);
					const lengthText = textOf(v.lengthText);
					const parsedMs = lengthText ? parseTimestampMs(lengthText) : 0;
					results.push({
						id,
						url: canonicalUrl(id),
						title,
						author: textOf(v.ownerText) || textOf(v.longBylineText) || textOf(v.shortBylineText),
						durationMs: parsedMs > 0 ? parsedMs : 0,
						thumbnailUrl: bestThumbnail(v.thumbnail?.thumbnails),
					});
				}
			}
		}
		for (const [key, val] of Object.entries(node)) {
			if (key === 'videoRenderer' || SKIP_SEARCH_KEYS.test(key)) continue;
			if (val && typeof val === 'object') walk(val);
			if (results.length >= 15) return;
		}
	}
	walk(data);
	return results;
}

export function parsePipedStreams(id, body) {
	let data = body;
	if (typeof data === 'string') {
		try {
			data = JSON.parse(data);
		} catch {
			return { ok: false, reason: 'Could not play that video.' };
		}
	}
	if (!data || typeof data !== 'object') {
		return { ok: false, reason: 'Could not play that video.' };
	}
	if (data.error || (!Array.isArray(data.audioStreams) && !Array.isArray(data.videoStreams))) {
		return { ok: false, reason: publicVideoError(data.message || data.error || 'Could not play that video.') };
	}
	const audioFormats = (Array.isArray(data.audioStreams) ? data.audioStreams : []).filter((s) => s?.url);
	const videoFormats = (Array.isArray(data.videoStreams) ? data.videoStreams : []).filter((s) => s?.url);
	const audio = best(audioFormats, (format) => mime(format) === 'audio/mp4')
		|| best(audioFormats, (format) => mime(format).startsWith('audio/'))
		|| best(audioFormats, () => true);
	const isMuxedPiped = (format) => format?.videoOnly === false;
	const muxed = best(videoFormats, (format) => isMuxedPiped(format) && mime(format) === 'video/mp4')
		|| best(videoFormats, isMuxedPiped);
	const picture = muxed
		|| best(videoFormats, (format) => mime(format) === 'video/mp4')
		|| best(videoFormats, () => true);
	if (!audio && !picture) return { ok: false, reason: 'No playable stream.' };
	const seconds = Number(data.duration || 0);
	const durationMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
	const description = String(data.description || '');
	const thumbnailUrl = String(data.thumbnailUrl || '');
	let chapters = [];
	if (Array.isArray(data.chapters) && data.chapters.length) {
		chapters = data.chapters
			.map((ch) => ({
				title: String(ch?.title || '').trim(),
				startMs: Math.max(0, Math.round(Number(ch?.start || 0) * 1000)),
			}))
			.filter((ch) => ch.title && Number.isFinite(ch.startMs))
			.sort((a, b) => a.startMs - b.startMs);
	} else {
		chapters = parseVideoChapters(description, durationMs);
	}
	const qualities = buildQualities(videoFormats, audio, isMuxedPiped);
	return {
		ok: true,
		id: String(id || ''),
		title: String(data.title || 'Video'),
		author: String(data.uploader || data.author || ''),
		durationMs,
		description,
		thumbnailUrl,
		chapters,
		audioUrl: audio?.url || picture?.url || '',
		audioType: audio ? mime(audio) : mime(picture),
		videoUrl: picture?.url || '',
		videoType: picture ? mime(picture) : '',
		muxed: Boolean(muxed),
		qualities,
	};
}

export function parsePipedSearch(body) {
	let data = body;
	if (typeof data === 'string') {
		try {
			data = JSON.parse(data);
		} catch {
			return [];
		}
	}
	const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
	const results = [];
	const seen = new Set();
	for (const item of items) {
		if (!item || typeof item !== 'object') continue;
		if (item.type && item.type !== 'stream') continue;
		if (item.isShort === true) continue;
		const rawUrl = String(item.url || '');
		const id = youtubeId(rawUrl.startsWith('/') ? `https://www.youtube.com${rawUrl}` : rawUrl);
		if (!id || seen.has(id)) continue;
		const title = String(item.title || '').trim();
		if (!title) continue;
		seen.add(id);
		const seconds = Number(item.duration || 0);
		results.push({
			id,
			url: canonicalUrl(id),
			title,
			author: String(item.uploaderName || item.author || '').trim(),
			durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0,
			thumbnailUrl: String(item.thumbnail || item.thumbnailUrl || '').trim(),
		});
		if (results.length >= 15) break;
	}
	return results;
}

export function streamHostAllowed(raw, extraOrigin = '') {
	try {
		const url = new URL(raw);
		if (url.protocol !== 'https:') return false;
		const host = url.hostname.toLowerCase();
		if (host === 'googlevideo.com' || host.endsWith('.googlevideo.com')) return true;
		if (extraOrigin) {
			const extra = new URL(extraOrigin);
			if (extra.protocol === 'https:' && url.origin.toLowerCase() === extra.origin.toLowerCase()) return true;
		}
		return false;
	} catch {
		return false;
	}
}

export function pageStreamUrl(kind, id, upstream) {
	return `/api/videos/stream?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}&src=${encodeURIComponent(upstream)}`;
}

export function videosOf(doc) {
	const bag = doc?.videos || {};
	return {
		videos: Array.isArray(bag.videos) ? bag.videos : [],
		progress: Array.isArray(bag.progress) ? bag.progress : [],
		deletedIds: Array.isArray(bag.deletedIds) ? bag.deletedIds : [],
		deletedAt: bag.deletedAt && typeof bag.deletedAt === 'object' ? bag.deletedAt : {},
	};
}

export function sortedVideos(videos) {
	return [...(videos || [])].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}

export function addVideo(videos, video, now = Date.now()) {
	const next = {
		id: video.id,
		url: video.url,
		title: video.title || 'Video',
		author: video.author || '',
		durationMs: video.durationMs || 0,
		addedAt: now,
	};
	const kept = (videos || []).filter((item) => item.id !== next.id);
	return sortedVideos([next, ...kept]).slice(0, MAX_VIDEOS);
}

export function videoPlaybackPlan(picked, audioOnly = false) {
	if (!picked) {
		return { useVideo: false, useAudio: false, muteVideo: false, videoUrl: '', audioUrl: '' };
	}
	if (audioOnly || !picked.videoUrl) {
		return {
			useVideo: false,
			useAudio: Boolean(picked.audioUrl),
			muteVideo: false,
			videoUrl: '',
			audioUrl: picked.audioUrl || '',
		};
	}
	if (picked.muxed) {
		return {
			useVideo: true,
			useAudio: false,
			muteVideo: false,
			videoUrl: picked.videoUrl,
			audioUrl: '',
		};
	}
	return {
		useVideo: true,
		useAudio: Boolean(picked.audioUrl),
		muteVideo: true,
		videoUrl: picked.videoUrl,
		audioUrl: picked.audioUrl || '',
	};
}

export function videoProgressFor(list, videoId) {
	const id = String(videoId || '');
	if (!id) return null;
	return (list || []).find((row) => String(row?.videoId || '') === id) || null;
}

export function upsertVideoProgress(list, entry) {
	const id = String(entry?.videoId || '');
	if (!id) return [...(list || [])];
	const next = {
		videoId: id,
		positionMs: Math.max(0, Math.round(Number(entry.positionMs || 0))),
		durationMs: Math.max(0, Math.round(Number(entry.durationMs || 0))),
		lastPlayedAt: Math.max(0, Math.round(Number(entry.lastPlayedAt || 0))),
	};
	const rest = (list || []).filter((item) => String(item?.videoId || '') !== id);
	return [...rest, next];
}

function pickVideoProgress(prev, row) {
	if (!prev) return row;
	const nextAt = row.lastPlayedAt || 0;
	const prevAt = prev.lastPlayedAt || 0;
	if (nextAt > prevAt) return row;
	if (nextAt < prevAt) return prev;
	const nextPos = row.positionMs || 0;
	const prevPos = prev.positionMs || 0;
	if (nextPos > prevPos) return row;
	return prev;
}

export function mergeVideoProgress(a, b, liveIds = null) {
	const allow = liveIds instanceof Set ? liveIds : Array.isArray(liveIds) ? new Set(liveIds.map(String)) : null;
	const map = new Map();
	for (const row of [...(a || []), ...(b || [])]) {
		const id = String(row?.videoId || '');
		if (!id) continue;
		if (allow && !allow.has(id)) continue;
		map.set(id, pickVideoProgress(map.get(id), row));
	}
	return [...map.values()];
}

export function deleteVideo(bag, id, now = Date.now()) {
	const current = bag || {};
	const key = String(id || '');
	return {
		...current,
		videos: (current.videos || []).filter((item) => String(item.id) !== key),
		progress: (current.progress || []).filter((item) => String(item?.videoId || '') !== key),
		deletedIds: key ? [...new Set([...(current.deletedIds || []), key])] : [...(current.deletedIds || [])],
		deletedAt: key ? { ...(current.deletedAt || {}), [key]: now } : { ...(current.deletedAt || {}) },
	};
}

export function deletedIdsAfterAdd(deletedIds, id) {
	return (deletedIds || []).filter((item) => item !== id);
}

export function deletedAtAfterAdd(deletedAt, id) {
	const out = { ...(deletedAt && typeof deletedAt === 'object' ? deletedAt : {}) };
	if (id) delete out[String(id)];
	return out;
}

function mergeStampMap(a, b) {
	const out = {};
	for (const src of [a, b]) {
		if (!src || typeof src !== 'object') continue;
		for (const [rawKey, rawVal] of Object.entries(src)) {
			const key = String(rawKey || '');
			const val = Number(rawVal || 0);
			if (!key || !Number.isFinite(val) || val <= 0) continue;
			out[key] = Math.max(out[key] || 0, val);
		}
	}
	return out;
}

export function mergeVideos(a, b, restoredIds = []) {
	const restored = new Set(restoredIds.map(String));
	const deletedAt = mergeStampMap(a?.deletedAt, b?.deletedAt);
	const rawLegacy = new Set([...(a?.deletedIds || []), ...(b?.deletedIds || [])].map(String));

	const candidates = new Map();
	for (const item of [...(a?.videos || []), ...(b?.videos || [])]) {
		if (!item?.id) continue;
		const id = String(item.id);
		const prev = candidates.get(id);
		candidates.set(id, !prev || (item.addedAt || 0) >= (prev.addedAt || 0) ? item : prev);
	}

	const videos = new Map();
	for (const [id, item] of candidates) {
		const delAt = deletedAt[id] || 0;
		if (delAt > 0) {
			if ((item.addedAt || 0) > delAt) {
				delete deletedAt[id];
				rawLegacy.delete(id);
				videos.set(id, item);
			}
			continue;
		}
		if (rawLegacy.has(id) && !restored.has(id)) continue;
		rawLegacy.delete(id);
		videos.set(id, item);
	}

	const deletedSet = new Set();
	for (const id of Object.keys(deletedAt)) deletedSet.add(id);
	for (const id of rawLegacy) {
		if (!videos.has(id) && !restored.has(id)) deletedSet.add(id);
	}
	return {
		videos: sortedVideos([...videos.values()]),
		progress: mergeVideoProgress(a?.progress, b?.progress, new Set(videos.keys())),
		deletedIds: [...deletedSet],
		deletedAt,
	};
}
