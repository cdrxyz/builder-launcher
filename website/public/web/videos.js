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

export function safeVideoUrl(video) {
	const raw = String(video?.url || '').trim();
	if (raw) {
		try {
			const parsed = new URL(raw);
			if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
		} catch {
			/* fall back to canonical YouTube URL */
		}
	}
	const rawId = String(video?.id || '').replace(/^v(?=[A-Za-z0-9_-]{11}$)/, '');
	return canonicalUrl(youtubeId(raw) || youtubeId(rawId));
}

export function streamUserAgentForUrl(rawUrl) {
	try {
		const client = (new URL(String(rawUrl || '')).searchParams.get('c') || '').trim().toUpperCase();
		if (client === 'ANDROID_VR') return ANDROID_VR_UA;
		if (client === 'IOS') return IOS_UA;
		if (client === 'TVHTML5_SIMPLY_EMBEDDED_PLAYER' || client === 'TV_EMBEDDED') return TV_EMBEDDED_UA;
		if (client === 'WEB' || client === 'MWEB') return WEB_UA;
	} catch {
		/* fall back to default Android player UA */
	}
	return PLAYER_UA;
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

function audioCodecRank(format) {
	const raw = `${format?.mimeType || ''} ${format?.codec || ''}`.toLowerCase();
	const type = mime(format);
	// Prefer browser-universal stereo AAC in MP4 (mp4a), then WebM Opus.
	// Demote surround Dolby codecs (ec-3 / ac-3 / dtse) that fail in browser <audio>.
	if (/ec-3|ac-3|dtse|flac/.test(raw)) return 0;
	if (type === 'audio/mp4' && /mp4a/.test(raw)) return 4;
	if (type === 'audio/mp4') return 3;
	if (type === 'audio/webm' && /opus/.test(raw)) return 2;
	if (type.startsWith('audio/')) return 1;
	return 0;
}

function bestAudio(formats) {
	const list = playable(formats).filter((format) => mime(format).startsWith('audio/') || format?.audioOnly || (!mime(format) && format?.url));
	if (!list.length) return null;
	return list.sort((a, b) => {
		const rankDiff = audioCodecRank(b) - audioCodecRank(a);
		if (rankDiff !== 0) return rankDiff;
		return (Number(b.bitrate || 0) || 0) - (Number(a.bitrate || 0) || 0);
	})[0] || null;
}

function bestAutoVideo(formats) {
	const list = playable(formats).filter((format) => mime(format).startsWith('video/') || (!mime(format) && format?.url));
	if (!list.length) return null;
	return list.sort((a, b) => {
		const rankDiff = videoCodecRank(b) - videoCodecRank(a);
		if (rankDiff !== 0) return rankDiff;
		const ah = formatHeight(a);
		const bh = formatHeight(b);
		const aCap = ah > 0 && ah <= 1080 ? 1 : 0;
		const bCap = bh > 0 && bh <= 1080 ? 1 : 0;
		if (aCap !== bCap) return bCap - aCap;
		if (bh !== ah) return bh - ah;
		return (Number(b.bitrate || 0) || 0) - (Number(a.bitrate || 0) || 0);
	})[0] || null;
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

function extractChannelIdFromUrl(raw) {
	const text = String(raw || '').trim();
	if (!text) return '';
	if (/^UC[A-Za-z0-9_-]{1,64}$/.test(text)) return text;
	const m = text.match(/\/channel\/(UC[A-Za-z0-9_-]{1,64})/);
	return m ? m[1] : '';
}

function extractCaptionTracks(player) {
	const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
	if (!Array.isArray(tracks)) return [];
	const out = [];
	for (const track of tracks) {
		const url = String(track?.baseUrl || track?.url || '').trim();
		if (!url) continue;
		const languageCode = String(track?.languageCode || '').trim();
		const name = textOf(track?.name) || languageCode || 'Captions';
		const isAuto = String(track?.kind || '').toLowerCase() === 'asr';
		out.push({ languageCode, name, url, isAuto });
	}
	return out;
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
	const audio = bestAudio(formats.filter((format) => mime(format).startsWith('audio/')));
	const isMuxedFormat = (format) => mime(format).startsWith('video/') && /mp4a|opus/.test(String(format.mimeType || ''));
	const muxed = best(formats, isMuxedFormat);
	const picture = muxed || bestAutoVideo(formats.filter((format) => mime(format).startsWith('video/')));
	if (!audio && !picture) return { ok: false, reason: 'No playable stream.' };
	const seconds = Number(details.lengthSeconds || 0);
	const durationMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
	const description = String(details.shortDescription || '');
	const thumbnailUrl = bestThumbnail(details.thumbnail?.thumbnails);
	const chapters = parseVideoChapters(description, durationMs);
	const videoFormats = playable(formats).filter((format) => mime(format).startsWith('video/'));
	const qualities = buildQualities(videoFormats, audio, isMuxedFormat);
	const channelId = String(details.channelId || '').trim();
	const captionTracks = extractCaptionTracks(player);
	return {
		ok: true,
		id: String(details.videoId || ''),
		title: String(details.title || 'Video'),
		author: String(details.author || ''),
		channelId,
		durationMs,
		description,
		thumbnailUrl,
		chapters,
		captionTracks,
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
	const audio = bestAudio(audioFormats);
	const isMuxedPiped = (format) => format?.videoOnly === false;
	const muxed = best(videoFormats, (format) => isMuxedPiped(format) && mime(format) === 'video/mp4')
		|| best(videoFormats, isMuxedPiped);
	const picture = muxed || bestAutoVideo(videoFormats);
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
	const channelId = extractChannelIdFromUrl(data.channelId || data.uploaderUrl || '');
	const captionTracks = (Array.isArray(data.subtitles) ? data.subtitles : [])
		.map((sub) => {
			const url = String(sub?.url || '').trim();
			if (!url) return null;
			const languageCode = String(sub?.code || sub?.languageCode || '').trim();
			const name = String(sub?.name || languageCode || 'Captions').trim();
			const isAuto = Boolean(sub?.autoGenerated);
			return { languageCode, name, url, isAuto };
		})
		.filter(Boolean);
	return {
		ok: true,
		id: String(id || ''),
		title: String(data.title || 'Video'),
		author: String(data.uploader || data.author || ''),
		channelId,
		durationMs,
		description,
		thumbnailUrl,
		chapters,
		captionTracks,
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

export function captionHostAllowed(raw, extraOrigin = '') {
	try {
		const url = new URL(raw);
		if (url.protocol !== 'https:') return false;
		if (url.username || url.password) return false;
		const host = url.hostname.toLowerCase();
		if (host === 'youtube.com' || host.endsWith('.youtube.com')) return true;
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

function decodeXmlEntities(text) {
	return String(text || '').replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, ent) => {
		if (ent === 'amp') return '&';
		if (ent === 'lt') return '<';
		if (ent === 'gt') return '>';
		if (ent === 'quot') return '"';
		if (ent === 'apos') return "'";
		if (ent.startsWith('#x') || ent.startsWith('#X')) {
			const code = parseInt(ent.slice(2), 16);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
		}
		if (ent.startsWith('#')) {
			const code = parseInt(ent.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
		}
		return full;
	});
}

function vttTimestamp(ms) {
	const clamped = Math.max(0, Math.round(ms));
	const hours = Math.floor(clamped / 3_600_000);
	const mins = Math.floor((clamped % 3_600_000) / 60_000);
	const secs = Math.floor((clamped % 60_000) / 1000);
	const millis = clamped % 1000;
	return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function attrValue(attrs, name) {
	const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
	const match = String(attrs || '').match(re);
	return match ? (match[1] ?? match[2] ?? '') : '';
}

export function timedTextToVtt(raw) {
	const text = String(raw || '').replace(/^\uFEFF/, '');
	const trimmed = text.trim();
	if (!trimmed) return 'WEBVTT\n\n';
	if (/^WEBVTT(?:\s|$)/.test(trimmed)) return text;

	const cues = [];
	// Format 1: YouTube srv1 XML <text start="1.2" dur="3.3">...</text>
	const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
	let match;
	while ((match = textRe.exec(text)) !== null) {
		const attrs = match[1];
		const startSec = Number(attrValue(attrs, 'start'));
		if (!Number.isFinite(startSec) || startSec < 0) continue;
		const rawDur = attrValue(attrs, 'dur');
		const durSec = rawDur !== '' ? Number(rawDur) : NaN;
		const body = decodeXmlEntities(match[2].replace(/<[^>]+>/g, ''))
			.replace(/\r\n?/g, '\n')
			.trim();
		if (!body) continue;
		const startMs = Math.round(startSec * 1000);
		const durMs = Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : 0;
		cues.push({ startMs, durMs, body });
	}

	// Format 2: YouTube srv3 XML <p t="1200" d="3300">...</p>
	if (!cues.length) {
		const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
		while ((match = pRe.exec(text)) !== null) {
			const attrs = match[1];
			const rawStart = attrValue(attrs, 't');
			if (rawStart === '') continue;
			const startMs = Number(rawStart);
			if (!Number.isFinite(startMs) || startMs < 0) continue;
			const rawDur = attrValue(attrs, 'd');
			const durMs = rawDur !== '' && Number.isFinite(Number(rawDur)) && Number(rawDur) > 0 ? Math.round(Number(rawDur)) : 0;
			const body = decodeXmlEntities(match[2].replace(/<[^>]+>/g, ''))
				.replace(/\r\n?/g, '\n')
				.trim();
			if (!body) continue;
			cues.push({ startMs: Math.round(startMs), durMs, body });
		}
	}

	if (!cues.length) return 'WEBVTT\n\n';
	cues.sort((a, b) => a.startMs - b.startMs);
	const blocks = cues.map((cue, index) => {
		const nextStart = index + 1 < cues.length ? cues[index + 1].startMs : 0;
		const fallbackEnd = nextStart > cue.startMs ? Math.min(nextStart, cue.startMs + 4000) : cue.startMs + 2000;
		const endMs = cue.durMs > 0 ? cue.startMs + cue.durMs : fallbackEnd;
		return `${vttTimestamp(cue.startMs)} --> ${vttTimestamp(Math.max(cue.startMs + 1, endMs))}\n${cue.body}`;
	});
	return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
}

export function parseSponsorBlockSegments(raw) {
	let data = raw;
	if (typeof data === 'string') {
		try {
			data = JSON.parse(data);
		} catch {
			return [];
		}
	}
	if (!Array.isArray(data)) return [];
	const segments = [];
	for (const item of data) {
		const seg = item?.segment;
		if (!Array.isArray(seg) || seg.length < 2) continue;
		const startSec = Number(seg[0]);
		const endSec = Number(seg[1]);
		if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) continue;
		const category = String(item?.category || 'sponsor').trim() || 'sponsor';
		segments.push({ startSec, endSec, category });
	}
	segments.sort((a, b) => (a.startSec - b.startSec) || (a.endSec - b.endSec));
	return segments;
}

export function channelFeedUrl(channelId) {
	const id = String(channelId || '').trim();
	if (!id) return '';
	return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`;
}

function xmlTagText(xml, tag) {
	const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
	const m = String(xml || '').match(re);
	return m ? decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')).trim() : '';
}

export function parseYouTubeChannelFeed(xml) {
	const raw = String(xml || '');
	if (!raw.trim()) return { channelId: '', title: '', feedUrl: '', videos: [] };
	const firstEntryIdx = raw.search(/<entry\b/i);
	const header = firstEntryIdx >= 0 ? raw.slice(0, firstEntryIdx) : raw;
	let channelId = xmlTagText(header, 'yt:channelId');
	const title = xmlTagText(header, 'title');
	const videos = [];
	const seen = new Set();
	const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
	let match;
	while ((match = entryRe.exec(raw)) !== null) {
		const chunk = match[1];
		if (!channelId) channelId = xmlTagText(chunk, 'yt:channelId');
		let id = youtubeId(xmlTagText(chunk, 'yt:videoId'));
		if (!id) {
			const linkMatch = chunk.match(/<link\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
			const href = linkMatch ? decodeXmlEntities(linkMatch[1] ?? linkMatch[2] ?? '') : '';
			id = youtubeId(href);
		}
		if (!id) {
			const entryId = xmlTagText(chunk, 'id');
			if (entryId.startsWith('yt:video:')) id = youtubeId(entryId.slice('yt:video:'.length));
		}
		if (!id || seen.has(id)) continue;
		const videoTitle = xmlTagText(chunk, 'title');
		if (!videoTitle) continue;
		seen.add(id);
		const authorBlock = chunk.match(/<author\b[^>]*>([\s\S]*?)<\/author>/i)?.[1] || '';
		const author = xmlTagText(authorBlock, 'name') || title;
		const publishedRaw = xmlTagText(chunk, 'published');
		const publishedParsed = publishedRaw ? Date.parse(publishedRaw) : NaN;
		const publishedAt = Number.isFinite(publishedParsed) && publishedParsed > 0 ? Math.round(publishedParsed) : 0;
		const thumbMatch = chunk.match(/<media:thumbnail\b[^>]*\burl\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
		const thumbnailUrl = thumbMatch
			? decodeXmlEntities(thumbMatch[1] ?? thumbMatch[2] ?? '').trim()
			: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
		videos.push({
			id,
			url: canonicalUrl(id),
			title: videoTitle,
			author,
			publishedAt,
			thumbnailUrl,
		});
	}
	return {
		channelId,
		title,
		feedUrl: channelFeedUrl(channelId),
		videos,
	};
}

export function videosOf(doc) {
	const bag = doc?.videos || {};
	return {
		videos: Array.isArray(bag.videos) ? bag.videos : [],
		progress: Array.isArray(bag.progress) ? bag.progress : [],
		deletedIds: Array.isArray(bag.deletedIds) ? bag.deletedIds : [],
		deletedAt: bag.deletedAt && typeof bag.deletedAt === 'object' ? bag.deletedAt : {},
		channels: Array.isArray(bag.channels) ? bag.channels : [],
		deletedChannelIds: Array.isArray(bag.deletedChannelIds) ? bag.deletedChannelIds : [],
		deletedChannelsAt: bag.deletedChannelsAt && typeof bag.deletedChannelsAt === 'object' ? bag.deletedChannelsAt : {},
	};
}

export function sortedChannels(channels) {
	return [...(channels || [])].sort((a, b) => {
		const diff = (b?.subscribedAt || 0) - (a?.subscribedAt || 0);
		if (diff !== 0) return diff;
		const ax = String(a?.channelId || '');
		const bx = String(b?.channelId || '');
		return ax < bx ? -1 : ax > bx ? 1 : 0;
	});
}

export function upsertChannel(bag, channel, now = Date.now()) {
	const current = bag || {};
	const id = String(channel?.channelId || '').trim();
	const prevChannels = Array.isArray(current.channels) ? current.channels : [];
	if (!id) {
		return {
			...current,
			channels: sortedChannels(prevChannels),
			deletedChannelIds: [...new Set((current.deletedChannelIds || []).map(String).filter(Boolean))].sort(),
			deletedChannelsAt: { ...(current.deletedChannelsAt && typeof current.deletedChannelsAt === 'object' ? current.deletedChannelsAt : {}) },
		};
	}
	const existing = prevChannels.find((item) => String(item?.channelId || '') === id) || null;
	const subRaw = Number(channel?.subscribedAt || 0);
	const subscribedAt = Number.isFinite(subRaw) && subRaw > 0 ? Math.round(subRaw) : Math.round(Number(now) || 0);
	const lastCheckedAt = Math.max(
		Number(existing?.lastCheckedAt || 0) || 0,
		Number(channel?.lastCheckedAt || 0) || 0,
	);
	const next = {
		channelId: id,
		title: String(channel?.title || existing?.title || id).trim(),
		feedUrl: String(channel?.feedUrl || existing?.feedUrl || channelFeedUrl(id)).trim(),
		subscribedAt,
	};
	if (lastCheckedAt > 0) next.lastCheckedAt = Math.round(lastCheckedAt);
	const kept = prevChannels.filter((item) => String(item?.channelId || '') !== id);
	const deletedChannelIds = [...new Set((current.deletedChannelIds || []).map(String).filter((x) => x && x !== id))].sort();
	const deletedChannelsAt = { ...(current.deletedChannelsAt && typeof current.deletedChannelsAt === 'object' ? current.deletedChannelsAt : {}) };
	delete deletedChannelsAt[id];
	return {
		...current,
		channels: sortedChannels([next, ...kept]),
		deletedChannelIds,
		deletedChannelsAt,
	};
}

export function deleteChannel(bag, channelId, now = Date.now()) {
	const current = bag || {};
	const key = String(channelId || '').trim();
	const channels = sortedChannels((current.channels || []).filter((item) => String(item?.channelId || '') !== key));
	const deletedChannelIds = key
		? [...new Set([...(current.deletedChannelIds || []).map(String).filter(Boolean), key])].sort()
		: [...new Set((current.deletedChannelIds || []).map(String).filter(Boolean))].sort();
	const deletedChannelsAt = {
		...(current.deletedChannelsAt && typeof current.deletedChannelsAt === 'object' ? current.deletedChannelsAt : {}),
		...(key ? { [key]: Math.round(Number(now) || 0) } : {}),
	};
	return {
		...current,
		channels,
		deletedChannelIds,
		deletedChannelsAt,
	};
}

export function sponsorBlockEnabled(settings) {
	return settings?.sponsorBlockEnabled !== false;
}

export function captionsEnabled(settings) {
	return settings?.captionsEnabled === true;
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

function mergeChannel(prev, item) {
	if (!prev) return item;
	const prevSub = Number(prev.subscribedAt || 0) || 0;
	const itemSub = Number(item.subscribedAt || 0) || 0;
	const prevChk = Number(prev.lastCheckedAt || 0) || 0;
	const itemChk = Number(item.lastCheckedAt || 0) || 0;
	const pickItem = itemSub > prevSub || (itemSub === prevSub && itemChk >= prevChk);
	const chosen = pickItem ? item : prev;
	const other = pickItem ? prev : item;
	const maxChecked = Math.max(prevChk, itemChk);
	const id = String(chosen.channelId || other.channelId || '');
	const out = {
		...other,
		...chosen,
		channelId: id,
		title: String(chosen.title || other.title || ''),
		feedUrl: String(chosen.feedUrl || other.feedUrl || channelFeedUrl(id)),
		subscribedAt: Math.max(prevSub, itemSub),
	};
	if (maxChecked > 0) out.lastCheckedAt = maxChecked;
	else delete out.lastCheckedAt;
	return out;
}

export function mergeVideos(a, b, restoredIds = [], restoredChannelIds = []) {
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

	const restoredChannels = new Set((restoredChannelIds || []).map(String).filter(Boolean));
	const deletedChannelsAt = mergeStampMap(a?.deletedChannelsAt, b?.deletedChannelsAt);
	const rawLegacyChannels = new Set([...(a?.deletedChannelIds || []), ...(b?.deletedChannelIds || [])].map(String).filter(Boolean));

	const channelCandidates = new Map();
	for (const item of [...(a?.channels || []), ...(b?.channels || [])]) {
		const id = String(item?.channelId || '').trim();
		if (!id) continue;
		channelCandidates.set(id, mergeChannel(channelCandidates.get(id), item));
	}

	const channels = new Map();
	for (const [id, item] of channelCandidates) {
		const delAt = deletedChannelsAt[id] || 0;
		if (delAt > 0) {
			if ((item.subscribedAt || 0) > delAt) {
				delete deletedChannelsAt[id];
				rawLegacyChannels.delete(id);
				channels.set(id, item);
			}
			continue;
		}
		if (rawLegacyChannels.has(id) && !restoredChannels.has(id)) continue;
		rawLegacyChannels.delete(id);
		channels.set(id, item);
	}

	const deletedChannelSet = new Set();
	for (const id of Object.keys(deletedChannelsAt)) deletedChannelSet.add(id);
	for (const id of rawLegacyChannels) {
		if (!channels.has(id) && !restoredChannels.has(id)) deletedChannelSet.add(id);
	}

	return {
		videos: sortedVideos([...videos.values()]),
		progress: mergeVideoProgress(a?.progress, b?.progress, new Set(videos.keys())),
		deletedIds: [...deletedSet],
		deletedAt,
		channels: sortedChannels([...channels.values()]),
		deletedChannelIds: [...deletedChannelSet].sort(),
		deletedChannelsAt,
	};
}
