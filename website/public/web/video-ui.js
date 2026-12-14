import { formatDuration } from './media.js';
import { videoPlaybackPlan, videoProgressFor, youtubeId } from './videos.js';

export const VIDEO_SPEED_STEPS = [0.8, 1, 1.2, 1.5, 1.8, 2];
export const VIDEO_CHECKPOINT_MS = 5000;

const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{10,64}$/;

export function formatVideoSpeed(rate) {
	const num = Number(rate);
	if (!Number.isFinite(num) || num <= 0) return '1×';
	const text = Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
	return `${text}×`;
}

export function videoResolverQuery(rawResolver) {
	const text = String(rawResolver || '').trim();
	if (!text) return '';
	try {
		const url = new URL(text);
		if (url.protocol !== 'https:') return '';
		url.hash = '';
		url.search = '';
		return url.toString().replace(/\/+$/, '');
	} catch {
		return '';
	}
}

export function buildVideoResolveUrl(raw, resolver = '') {
	const params = new URLSearchParams({ url: String(raw || '').trim() });
	const clean = videoResolverQuery(resolver);
	if (clean) params.set('resolver', clean);
	return `/api/videos/resolve?${params}`;
}

export function buildVideoSearchUrl(query, resolver = '') {
	const params = new URLSearchParams({ q: String(query || '').trim() });
	const clean = videoResolverQuery(resolver);
	if (clean) params.set('resolver', clean);
	return `/api/videos/search?${params}`;
}

export function buildVideoCaptionsUrl(captionUrl, resolver = '') {
	const target = String(captionUrl || '').trim();
	if (!target) return '';
	const params = new URLSearchParams({ url: target });
	const clean = videoResolverQuery(resolver);
	if (clean) params.set('resolver', clean);
	return `/api/videos/captions?${params}`;
}

export function buildVideoSponsorBlockUrl(ytId) {
	const id = youtubeId(ytId) || String(ytId || '').trim();
	if (!id) return '';
	return `/api/videos/sponsorblock?id=${encodeURIComponent(id)}`;
}

export function buildVideoChannelUrl({ id = '', url = '' } = {}) {
	const cleanId = String(id || '').trim();
	if (cleanId) return `/api/videos/channel?id=${encodeURIComponent(cleanId)}`;
	const cleanUrl = String(url || '').trim();
	if (cleanUrl) return `/api/videos/channel?url=${encodeURIComponent(cleanUrl)}`;
	return '';
}

export function isVideoUrlInput(text) {
	return Boolean(youtubeId(text));
}

export function isYouTubeChannelInput(text) {
	const raw = String(text || '').trim();
	if (!raw || youtubeId(raw)) return false;
	if (CHANNEL_ID_RE.test(raw)) return true;
	const withScheme = raw.includes('://') ? raw : (/(?:^|\.)youtube\.com\//i.test(raw) ? `https://${raw}` : '');
	if (!withScheme) return false;
	try {
		const url = new URL(withScheme);
		const host = url.hostname.toLowerCase();
		if (host !== 'youtube.com' && host !== 'www.youtube.com' && host !== 'm.youtube.com') return false;
		const path = url.pathname || '';
		return /^\/(?:@[^/?#]+|channel\/UC[A-Za-z0-9_-]{1,64}|c\/[^/?#]+|user\/[^/?#]+)/i.test(path);
	} catch {
		return false;
	}
}

export function isChannelSubscribed(channels, channelId) {
	const key = String(channelId || '').trim();
	if (!key) return false;
	return (channels || []).some((ch) => String(ch?.channelId || '').trim() === key);
}

export function mergeChannelFeedVideos(feedsByChannel) {
	const byId = new Map();
	const source = feedsByChannel instanceof Map ? [...feedsByChannel.values()] : Object.values(feedsByChannel || {});
	for (const feed of source) {
		const list = Array.isArray(feed?.videos) ? feed.videos : Array.isArray(feed) ? feed : [];
		for (const item of list) {
			const id = String(item?.id || '').trim();
			if (!id) continue;
			const prev = byId.get(id);
			if (!prev || (Number(item.publishedAt || 0) > Number(prev.publishedAt || 0))) {
				byId.set(id, item);
			}
		}
	}
	return [...byId.values()].sort((a, b) => (Number(b.publishedAt || 0) - Number(a.publishedAt || 0)));
}

export function captionTrackKey(track) {
	if (!track) return '';
	return `${String(track.languageCode || '').toLowerCase()}|${track.isAuto ? 'auto' : 'manual'}`;
}

export function pickCaptionTrack(tracks, preferredLang = '') {
	const list = Array.isArray(tracks) ? tracks.filter((t) => t && t.url) : [];
	if (!list.length) return null;
	const pref = String(preferredLang || '').trim().toLowerCase();
	if (pref) {
		const exactKey = list.find((t) => captionTrackKey(t) === pref);
		if (exactKey) return exactKey;
		const exactManual = list.find((t) => String(t.languageCode || '').toLowerCase() === pref && !t.isAuto);
		if (exactManual) return exactManual;
		const exactAny = list.find((t) => String(t.languageCode || '').toLowerCase() === pref);
		if (exactAny) return exactAny;
		const base = pref.split('-')[0];
		const baseMatch = list.find((t) => String(t.languageCode || '').toLowerCase().split('-')[0] === base && !t.isAuto)
			|| list.find((t) => String(t.languageCode || '').toLowerCase().split('-')[0] === base);
		if (baseMatch) return baseMatch;
	}
	const enManual = list.find((t) => String(t.languageCode || '').toLowerCase().startsWith('en') && !t.isAuto);
	if (enManual) return enManual;
	const enAny = list.find((t) => String(t.languageCode || '').toLowerCase().startsWith('en'));
	if (enAny) return enAny;
	return list[0];
}

export function syncVideoCaptionTracks(videoEl, { tracks = [], enabled = false, preferredLang = '', resolver = '' } = {}) {
	if (!videoEl) return null;
	const existing = videoEl.querySelectorAll ? [...videoEl.querySelectorAll('track[data-bl-caption="true"]')] : [];
	const chosen = enabled ? pickCaptionTrack(tracks, preferredLang) : null;
	const targetSrc = chosen ? buildVideoCaptionsUrl(chosen.url, resolver) : '';

	if (!chosen || !targetSrc) {
		for (const node of existing) node.remove();
		if (videoEl.textTracks) {
			for (let i = 0; i < videoEl.textTracks.length; i += 1) {
				try {
					videoEl.textTracks[i].mode = 'disabled';
				} catch {
					/* ignore */
				}
			}
		}
		return null;
	}

	if (existing.length === 1 && existing[0].getAttribute('src') === targetSrc) {
		if (videoEl.textTracks) {
			for (let i = 0; i < videoEl.textTracks.length; i += 1) {
				try {
					videoEl.textTracks[i].mode = i === 0 ? 'showing' : 'disabled';
				} catch {
					/* ignore */
				}
			}
		}
		return chosen;
	}

	for (const node of existing) node.remove();
	const doc = videoEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
	if (!doc) return chosen;
	const trackEl = doc.createElement('track');
	trackEl.setAttribute('data-bl-caption', 'true');
	trackEl.kind = 'subtitles';
	trackEl.src = targetSrc;
	trackEl.srclang = String(chosen.languageCode || 'en');
	trackEl.label = chosen.isAuto ? `${chosen.name || chosen.languageCode || 'Captions'} (auto)` : (chosen.name || chosen.languageCode || 'Captions');
	trackEl.default = true;
	videoEl.append(trackEl);
	if (trackEl.track) {
		try {
			trackEl.track.mode = 'showing';
		} catch {
			/* ignore */
		}
	}
	if (videoEl.textTracks) {
		for (let i = 0; i < videoEl.textTracks.length; i += 1) {
			try {
				videoEl.textTracks[i].mode = videoEl.textTracks[i] === trackEl.track ? 'showing' : 'disabled';
			} catch {
				/* ignore */
			}
		}
	}
	return chosen;
}

export function sponsorSegmentKey(seg) {
	if (!seg) return '';
	return `${Number(seg.startSec || 0).toFixed(2)}:${Number(seg.endSec || 0).toFixed(2)}:${String(seg.category || 'sponsor')}`;
}

export function findSponsorBlockSegment(segments, currentSec, skippedSet = null) {
	const pos = Number(currentSec);
	if (!Array.isArray(segments) || !segments.length || !Number.isFinite(pos) || pos < 0) return null;
	for (const seg of segments) {
		const start = Number(seg?.startSec);
		const end = Number(seg?.endSec);
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
		if (pos >= start && pos < end - 0.35) {
			const key = sponsorSegmentKey(seg);
			if (skippedSet && skippedSet.has(key)) continue;
			return { ...seg, key };
		}
	}
	return null;
}

export function sponsorSkipLabel(category) {
	const cat = String(category || 'sponsor').trim().toLowerCase();
	const labels = {
		sponsor: 'Skipped sponsor',
		selfpromo: 'Skipped self-promo',
		interaction: 'Skipped interaction',
		intro: 'Skipped intro',
		outro: 'Skipped outro',
	};
	return labels[cat] || `Skipped ${cat || 'segment'}`;
}

export function videoQualityOptions(picked) {
	const opts = [{ id: 'auto', label: 'Auto' }];
	const seen = new Set(['auto', 'audio']);
	const list = Array.isArray(picked?.qualities) ? picked.qualities : [];
	for (const entry of list) {
		const label = String(entry?.label || (entry?.height ? `${entry.height}p` : '')).trim();
		if (!label || !entry?.videoUrl || seen.has(label)) continue;
		seen.add(label);
		opts.push({ id: label, label, stream: entry });
	}
	opts.push({ id: 'audio', label: 'Audio only' });
	return opts;
}

export function selectVideoQualityPlan(picked, qualityId = 'auto', audioOnly = false) {
	if (!picked) {
		return {
			useVideo: false,
			useAudio: false,
			muteVideo: false,
			videoUrl: '',
			audioUrl: '',
			muxed: false,
			audioOnly: Boolean(audioOnly || qualityId === 'audio'),
			quality: audioOnly || qualityId === 'audio' ? 'audio' : 'auto',
		};
	}
	const wantAudio = Boolean(audioOnly || qualityId === 'audio');
	if (wantAudio) {
		return {
			...videoPlaybackPlan(picked, true),
			muxed: false,
			audioOnly: true,
			quality: 'audio',
		};
	}
	const list = Array.isArray(picked.qualities) ? picked.qualities : [];
	const wanted = String(qualityId || 'auto').trim();
	const chosen = wanted && wanted !== 'auto'
		? list.find((item) => item?.label === wanted || String(item?.height || '') === wanted)
		: null;
	if (chosen && chosen.videoUrl) {
		const effective = {
			...picked,
			videoUrl: chosen.videoUrl,
			audioUrl: chosen.audioUrl || picked.audioUrl || '',
			muxed: Boolean(chosen.muxed),
		};
		return {
			...videoPlaybackPlan(effective, false),
			muxed: Boolean(chosen.muxed),
			audioOnly: false,
			quality: chosen.label || `${chosen.height}p`,
		};
	}
	return {
		...videoPlaybackPlan(picked, false),
		muxed: Boolean(picked.muxed),
		audioOnly: false,
		quality: 'auto',
	};
}

export function shouldShowFloatingVideo({ tab, activeId, audioOnly, picture, floatingHidden } = {}) {
	return Boolean(tab !== 'video' && activeId && !audioOnly && picture && !floatingHidden);
}

export function clampFloatingPosition({
	left = 0,
	top = 0,
	width = 240,
	height = 180,
	viewportWidth = 1024,
	viewportHeight = 768,
	margin = 8,
} = {}) {
	const maxLeft = Math.max(margin, viewportWidth - width - margin);
	const maxTop = Math.max(margin, viewportHeight - height - margin);
	return {
		left: Math.round(Math.min(maxLeft, Math.max(margin, Number(left) || 0))),
		top: Math.round(Math.min(maxTop, Math.max(margin, Number(top) || 0))),
	};
}

export function activeChapterIndex(chapters, positionMs) {
	if (!Array.isArray(chapters) || !chapters.length) return -1;
	const pos = Math.max(0, Number(positionMs) || 0);
	let active = -1;
	for (let i = 0; i < chapters.length; i += 1) {
		const start = Number(chapters[i]?.startMs);
		if (Number.isFinite(start) && start <= pos) active = i;
	}
	return active;
}

export function canUseBrowserPip(doc, videoEl) {
	return Boolean(
		doc?.pictureInPictureEnabled
		&& videoEl
		&& !videoEl.disablePictureInPicture
		&& typeof videoEl.requestPictureInPicture === 'function',
	);
}

export function shouldCheckpointVideo({ activeId, positionMs = 0, lastSavedAt = 0, lastSavedPos = -1, now = Date.now(), force = false } = {}) {
	if (!activeId) return false;
	if (force) return true;
	if (now - lastSavedAt < VIDEO_CHECKPOINT_MS) return false;
	return Math.abs(positionMs - lastSavedPos) >= 1000;
}

export function videoResumeSeconds(progressRow, durationMs = 0) {
	const posMs = Math.max(0, Number(progressRow?.positionMs || 0));
	if (!(posMs > 0)) return 0;
	const dur = Math.max(0, Number(durationMs || progressRow?.durationMs || 0));
	if (dur > 15_000 && posMs >= dur - 5_000) return 0;
	return posMs / 1000;
}

export function videoTimeLabel(positionMs, durationMs) {
	const pos = formatDuration(Math.max(0, Number(positionMs) || 0));
	const dur = Math.max(0, Number(durationMs) || 0);
	if (!(dur > 0)) return pos;
	return `${pos} / ${formatDuration(dur)}`;
}

export function buildVideosScreen({
	videos = [],
	progress = [],
	channels = [],
	channelFeed = [],
	channelFeedLoading = false,
	searchQuery = '',
	searchHits = [],
	searching = false,
	onClearSearch,
	onPickSearchHit,
	onOpenVideo,
	onRemoveVideo,
	onReprocessVideo,
	onUnsubscribeChannel,
	onRefreshChannels,
	onPickFeedVideo,
	empty,
	button,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'videos-screen';

	if (searching || searchQuery || searchHits.length) {
		const section = document.createElement('div');
		section.className = 'video-search-results';
		const head = document.createElement('div');
		head.className = 'video-search-header';
		const label = document.createElement('span');
		label.className = 'hint';
		label.textContent = searching
			? `Searching “${searchQuery}”…`
			: `Search results · ${searchQuery}`;
		head.append(label);
		if (typeof onClearSearch === 'function') {
			head.append(button('clear', () => onClearSearch(), 'ghost'));
		}
		section.append(head);
		if (!searching && !searchHits.length) {
			section.append(empty('No videos found.'));
		}
		for (const hit of searchHits) {
			const row = document.createElement('button');
			row.type = 'button';
			row.className = 'row video-search-row';
			const copy = document.createElement('span');
			copy.className = 'copy';
			const titleEl = document.createElement('span');
			titleEl.className = 'body';
			titleEl.textContent = hit.title || 'Video';
			copy.append(titleEl);
			if (hit.author) {
				const sub = document.createElement('span');
				sub.className = 'sub';
				sub.textContent = hit.author;
				copy.append(sub);
			}
			row.append(copy);
			if (hit.durationMs > 0) {
				const meta = document.createElement('span');
				meta.className = 'meta';
				meta.textContent = formatDuration(hit.durationMs);
				row.append(meta);
			}
			row.addEventListener('click', () => onPickSearchHit?.(hit));
			section.append(row);
		}
		wrap.append(section);
	}

	if (channels.length || channelFeedLoading) {
		const chanSec = document.createElement('div');
		chanSec.className = 'video-channels';
		chanSec.id = 'video-channels';
		const head = document.createElement('div');
		head.className = 'video-search-header';
		const label = document.createElement('span');
		label.className = 'hint';
		label.textContent = channelFeedLoading ? 'Channels · refreshing…' : 'Channels';
		head.append(label);
		if (typeof onRefreshChannels === 'function') {
			const refreshBtn = button('Refresh', () => onRefreshChannels(), 'ghost');
			refreshBtn.id = 'video-channels-refresh';
			refreshBtn.disabled = Boolean(channelFeedLoading);
			head.append(refreshBtn);
		}
		chanSec.append(head);
		for (const ch of channels) {
			const row = document.createElement('div');
			row.className = 'row video-channel-row';
			row.dataset.channelId = ch.channelId;
			const copy = document.createElement('span');
			copy.className = 'copy';
			const titleEl = document.createElement('span');
			titleEl.className = 'body';
			titleEl.textContent = ch.title || ch.channelId;
			copy.append(titleEl);
			const unsub = button('×', () => onUnsubscribeChannel?.(ch.channelId), 'ghost danger');
			unsub.setAttribute('aria-label', 'unsubscribe channel');
			row.append(copy, unsub);
			chanSec.append(row);
		}
		wrap.append(chanSec);

		const feedSec = document.createElement('div');
		feedSec.className = 'video-channel-feed';
		feedSec.id = 'video-channel-feed';
		const feedHead = document.createElement('p');
		feedHead.className = 'hint video-section-label';
		feedHead.textContent = 'Channel Feed';
		feedSec.append(feedHead);
		if (!channelFeed.length) {
			feedSec.append(empty(channelFeedLoading ? 'Loading channel feed…' : 'No recent channel videos.'));
		} else {
			for (const item of channelFeed) {
				const row = document.createElement('button');
				row.type = 'button';
				row.className = 'row video-feed-row';
				const copy = document.createElement('span');
				copy.className = 'copy';
				const titleEl = document.createElement('span');
				titleEl.className = 'body';
				titleEl.textContent = item.title || 'Video';
				copy.append(titleEl);
				const subParts = [];
				if (item.author) subParts.push(item.author);
				if (item.publishedAt > 0) {
					const dt = new Date(item.publishedAt);
					if (!Number.isNaN(dt.getTime())) subParts.push(dt.toLocaleDateString());
				}
				if (subParts.length) {
					const sub = document.createElement('span');
					sub.className = 'sub';
					sub.textContent = subParts.join(' · ');
					copy.append(sub);
				}
				row.append(copy);
				row.addEventListener('click', () => onPickFeedVideo?.(item));
				feedSec.append(row);
			}
		}
		wrap.append(feedSec);
	}

	if (!videos.length && !channels.length && !searching && !searchHits.length && !channelFeedLoading) {
		wrap.append(empty('Paste a YouTube video or channel URL, or search YouTube.'));
		return wrap;
	}

	if (videos.length && (searchHits.length || searching || searchQuery || channels.length || channelFeedLoading)) {
		const savedHeading = document.createElement('p');
		savedHeading.className = 'hint video-section-label';
		savedHeading.textContent = 'Saved videos';
		wrap.append(savedHeading);
	}

	const progressById = new Map();
	for (const row of progress || []) {
		if (row?.videoId && !progressById.has(row.videoId)) progressById.set(row.videoId, row);
	}
	for (const video of videos) {
		const line = document.createElement('div');
		line.className = 'row';
		const open = document.createElement('button');
		open.type = 'button';
		open.className = 'row-open copy';
		const titleEl = document.createElement('span');
		titleEl.className = 'body';
		titleEl.textContent = video.title || 'Video';
		open.append(titleEl);
		const saved = progressById.get(video.id) || null;
		const durMs = Math.max(0, Number(video.durationMs || saved?.durationMs || 0));
		const posMs = Math.max(0, Number(saved?.positionMs || 0));
		const subParts = [];
		if (video.author) subParts.push(video.author);
		if (posMs > 0 && durMs > 0) subParts.push(`${formatDuration(posMs)} / ${formatDuration(durMs)}`);
		else if (durMs > 0) subParts.push(formatDuration(durMs));
		if (subParts.length) {
			const sub = document.createElement('span');
			sub.className = 'sub';
			sub.textContent = subParts.join(' · ');
			open.append(sub);
		}
		open.addEventListener('click', () => onOpenVideo?.(video));
		const reprocess = button('↻', () => onReprocessVideo?.(video), 'ghost video-reprocess');
		reprocess.setAttribute('aria-label', 're-process video');
		const del = button('×', () => onRemoveVideo?.(video.id), 'ghost danger');
		del.setAttribute('aria-label', 'delete video');
		line.append(open, reprocess, del);
		wrap.append(line);
	}

	return wrap;
}

export function buildVideoScreen({
	video,
	videoEl,
	videoSpeak,
	positionMs = 0,
	durationMs = 0,
	speed = 1,
	captionsOn = false,
	captionLang = '',
	subscribed = false,
	pipSupported = false,
	pipActive = false,
	onTogglePlay,
	onSkipMs,
	onSeekMs,
	onSelectSpeed,
	onSelectQuality,
	onToggleCaptions,
	onSelectCaptionLang,
	onToggleSubscribe,
	onToggleAudioOnly,
	onFloat,
	onTogglePip,
	onFullscreen,
	onOpenInBrowser,
	onCopyLink,
	onReprocess,
	onRemove,
	bindScrub,
	setScrub,
	sameMediaSrc,
	title,
	empty,
	button,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'player video-player';
	if (!video) {
		wrap.append(empty('Paste a YouTube video or channel URL, or search YouTube.'));
		return wrap;
	}

	const active = videoSpeak.id === video.id;
	const picked = active ? videoSpeak.picked : null;
	const hasPicture = Boolean(active && !videoSpeak.audioOnly && videoSpeak.picture);
	const captionTracks = Array.isArray(picked?.captionTracks) ? picked.captionTracks.filter((t) => t && t.url) : [];
	const channelId = String(picked?.channelId || '').trim();

	wrap.append(title(video.title || 'Video'));
	if (video.author || channelId) {
		const authorRow = document.createElement('div');
		authorRow.className = 'video-author-row';
		if (video.author) {
			const author = document.createElement('p');
			author.className = 'hint video-author';
			author.textContent = video.author;
			authorRow.append(author);
		}
		if (channelId) {
			const subBtn = button(
				subscribed ? 'Subscribed' : 'Subscribe',
				() => onToggleSubscribe?.({ channelId, title: picked?.author || video.author || channelId }),
				subscribed ? 'primary' : 'ghost',
			);
			subBtn.id = 'video-subscribe-btn';
			subBtn.setAttribute('aria-pressed', subscribed ? 'true' : 'false');
			authorRow.append(subBtn);
		}
		wrap.append(authorRow);
	}

	if (hasPicture && videoEl) {
		if (!sameMediaSrc(videoEl, videoSpeak.picture)) videoEl.src = videoSpeak.picture;
		videoEl.muted = !videoSpeak.muxed;
		videoEl.controls = true;
		const stage = document.createElement('div');
		stage.className = 'video-stage';
		stage.append(videoEl);
		wrap.append(stage);
	}

	const dur = Math.max(0, Number(durationMs || picked?.durationMs || video.durationMs || 0));
	const pos = Math.max(0, Number(positionMs) || 0);

	const metaRow = document.createElement('div');
	metaRow.className = 'player-meta video-meta';
	const timeEl = document.createElement('p');
	timeEl.className = 'hint';
	timeEl.id = 'video-time';
	timeEl.textContent = videoTimeLabel(pos, dur);

	const selectors = document.createElement('div');
	selectors.className = 'player-tools video-selectors';

	const speedSelect = document.createElement('select');
	speedSelect.id = 'video-speed';
	speedSelect.className = 'video-select';
	speedSelect.setAttribute('aria-label', 'video playback speed');
	for (const step of VIDEO_SPEED_STEPS) {
		const opt = document.createElement('option');
		opt.value = String(step);
		opt.textContent = formatVideoSpeed(step);
		if (Math.abs(step - Number(speed || 1)) < 0.01) opt.selected = true;
		speedSelect.append(opt);
	}
	speedSelect.addEventListener('change', () => onSelectSpeed?.(Number(speedSelect.value)));
	selectors.append(speedSelect);

	const qualitySelect = document.createElement('select');
	qualitySelect.id = 'video-quality';
	qualitySelect.className = 'video-select';
	qualitySelect.setAttribute('aria-label', 'video quality');
	const qualityOptions = videoQualityOptions(picked);
	const currentQuality = videoSpeak.audioOnly ? 'audio' : (videoSpeak.quality || 'auto');
	for (const optDef of qualityOptions) {
		const opt = document.createElement('option');
		opt.value = optDef.id;
		opt.textContent = optDef.label;
		if (optDef.id === currentQuality) opt.selected = true;
		qualitySelect.append(opt);
	}
	qualitySelect.addEventListener('change', () => onSelectQuality?.(qualitySelect.value));
	selectors.append(qualitySelect);

	if (captionTracks.length) {
		const activeTrack = pickCaptionTrack(captionTracks, captionLang);
		const activeKey = captionTrackKey(activeTrack);
		const langSelect = document.createElement('select');
		langSelect.id = 'video-caption-lang';
		langSelect.className = 'video-select';
		langSelect.setAttribute('aria-label', 'caption language');
		for (const track of captionTracks) {
			const opt = document.createElement('option');
			const key = captionTrackKey(track);
			opt.value = key;
			opt.textContent = track.isAuto
				? `${track.name || track.languageCode} (auto)`
				: (track.name || track.languageCode);
			if (key === activeKey) opt.selected = true;
			langSelect.append(opt);
		}
		langSelect.addEventListener('change', () => onSelectCaptionLang?.(langSelect.value));
		selectors.append(langSelect);
	}

	metaRow.append(timeEl, selectors);

	const scrub = document.createElement('div');
	scrub.className = 'scrub';
	scrub.id = 'video-scrub';
	scrub.setAttribute('role', 'slider');
	scrub.tabIndex = 0;
	scrub.setAttribute('aria-label', 'Video playback position');
	scrub.setAttribute('aria-valuemin', '0');
	scrub.setAttribute('aria-valuemax', String(Math.max(0, Math.round(dur / 1000))));
	scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(pos / 1000))));
	const fill = document.createElement('div');
	fill.className = 'scrub-fill';
	fill.id = 'video-scrub-fill';
	const knob = document.createElement('div');
	knob.className = 'scrub-knob';
	knob.id = 'video-scrub-knob';
	scrub.append(fill, knob);
	if (typeof bindScrub === 'function') {
		bindScrub(scrub, (fraction) => {
			if (dur > 0) {
				const nextMs = Math.floor(fraction * dur);
				scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(nextMs / 1000))));
				onSeekMs?.(nextMs);
			}
		});
	}
	scrub.addEventListener('keydown', (event) => {
		if (event.key === 'ArrowLeft') {
			event.preventDefault();
			onSkipMs?.(-10_000);
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			onSkipMs?.(10_000);
		}
	});
	if (typeof setScrub === 'function') setScrub(dur > 0 ? pos / dur : 0, fill, knob);

	const transport = document.createElement('div');
	transport.className = 'player-controls video-transport';
	const back15 = button('-15s', () => onSkipMs?.(-15_000), 'ghost');
	back15.setAttribute('aria-label', 'back 15 seconds');
	const play = document.createElement('button');
	play.id = 'video-play-btn';
	play.type = 'button';
	play.className = 'primary video-play-btn';
	play.textContent = videoSpeak.playing && active ? 'pause' : 'play';
	play.addEventListener('click', () => onTogglePlay?.());
	const fwd15 = button('+15s', () => onSkipMs?.(15_000), 'ghost');
	fwd15.setAttribute('aria-label', 'forward 15 seconds');
	transport.append(back15, play, fwd15);

	const actions = document.createElement('div');
	actions.className = 'actions video-actions';

	if (captionTracks.length) {
		const ccBtn = button('CC', () => onToggleCaptions?.(!captionsOn), captionsOn ? 'primary' : 'ghost');
		ccBtn.id = 'video-cc-btn';
		ccBtn.setAttribute('aria-label', captionsOn ? 'disable captions' : 'enable captions');
		ccBtn.setAttribute('aria-pressed', captionsOn ? 'true' : 'false');
		actions.append(ccBtn);
	}

	const audioToggle = button(
		videoSpeak.audioOnly ? 'with video' : 'audio only',
		() => onToggleAudioOnly?.(),
		videoSpeak.audioOnly ? 'primary' : 'ghost',
	);
	audioToggle.setAttribute('aria-pressed', videoSpeak.audioOnly ? 'true' : 'false');
	actions.append(audioToggle);

	if (hasPicture) {
		const floatBtn = button('float', () => onFloat?.(), 'ghost');
		floatBtn.id = 'video-float-btn';
		floatBtn.setAttribute('aria-label', 'float mini-player');
		actions.append(floatBtn);

		if (pipSupported) {
			const pipBtn = button(pipActive ? 'exit PiP' : 'PiP', () => onTogglePip?.(), pipActive ? 'primary' : 'ghost');
			pipBtn.id = 'video-pip-btn';
			pipBtn.setAttribute('aria-pressed', pipActive ? 'true' : 'false');
			actions.append(pipBtn);
		}

		const fsBtn = button('fullscreen', () => onFullscreen?.(), 'ghost');
		fsBtn.id = 'video-fs-btn';
		actions.append(fsBtn);
	}

	const openBrowser = button('open in browser', () => onOpenInBrowser?.(video), 'ghost video-open-browser');
	openBrowser.id = 'video-open-btn';
	actions.append(openBrowser);

	const copyLink = button('copy link', () => onCopyLink?.(video), 'ghost video-copy-link');
	copyLink.id = 'video-copy-link-btn';
	actions.append(copyLink);

	const reprocess = button('re-process', () => onReprocess?.(video), 'ghost video-reprocess');
	actions.append(reprocess);

	const remove = button('remove', () => onRemove?.(video.id), 'ghost danger');
	actions.append(remove);

	wrap.append(metaRow, scrub, transport, actions);

	const chapters = Array.isArray(picked?.chapters) ? picked.chapters : [];
	if (chapters.length) {
		const chapWrap = document.createElement('div');
		chapWrap.className = 'video-chapters';
		const chapHead = document.createElement('p');
		chapHead.className = 'hint video-section-label';
		chapHead.textContent = 'Chapters';
		chapWrap.append(chapHead);
		const currentIdx = activeChapterIndex(chapters, pos);
		chapters.forEach((chapter, idx) => {
			const row = document.createElement('button');
			row.type = 'button';
			row.className = idx === currentIdx ? 'row video-chapter active' : 'row video-chapter';
			row.dataset.chapterIndex = String(idx);
			const ts = document.createElement('span');
			ts.className = 'meta video-chapter-ts';
			ts.textContent = formatDuration(chapter.startMs);
			const body = document.createElement('span');
			body.className = 'body';
			body.textContent = chapter.title;
			row.append(ts, body);
			row.addEventListener('click', () => onSeekMs?.(chapter.startMs));
			chapWrap.append(row);
		});
		wrap.append(chapWrap);
	}

	if (picked?.description) {
		const desc = document.createElement('details');
		desc.className = 'video-description';
		const summary = document.createElement('summary');
		summary.textContent = 'Description';
		const body = document.createElement('p');
		body.className = 'video-description-body';
		body.textContent = picked.description;
		desc.append(summary, body);
		wrap.append(desc);
	}

	return wrap;
}

export function createFloatingVideoController({
	doc = typeof document !== 'undefined' ? document : null,
	win = typeof window !== 'undefined' ? window : null,
	videoEl,
	onTogglePlay,
	onExpand,
	onTogglePip,
	onClose,
} = {}) {
	let root = null;
	let stage = null;
	let titleEl = null;
	let playBtn = null;
	let pipBtn = null;
	let pos = null;

	function ensureRoot() {
		if (root || !doc?.body) return root;
		root = doc.getElementById('floating-video');
		if (root) {
			stage = root.querySelector('.floating-video-stage');
			titleEl = root.querySelector('.floating-video-title');
			playBtn = root.querySelector('#floating-video-play');
			pipBtn = root.querySelector('#floating-video-pip');
			return root;
		}
		root = doc.createElement('div');
		root.id = 'floating-video';
		root.className = 'floating-video hidden';
		root.hidden = true;

		const bar = doc.createElement('div');
		bar.className = 'floating-video-bar';
		titleEl = doc.createElement('span');
		titleEl.className = 'floating-video-title';
		bar.append(titleEl);

		bar.addEventListener('pointerdown', (event) => {
			if (event.button && event.button !== 0) return;
			event.preventDefault();
			try {
				bar.setPointerCapture?.(event.pointerId);
			} catch {
				/* ignore capture errors */
			}
			const rect = root.getBoundingClientRect();
			const startX = event.clientX;
			const startY = event.clientY;
			const baseLeft = rect.left;
			const baseTop = rect.top;
			const move = (ev) => {
				const clamped = clampFloatingPosition({
					left: baseLeft + (ev.clientX - startX),
					top: baseTop + (ev.clientY - startY),
					width: rect.width || 240,
					height: rect.height || 180,
					viewportWidth: win?.innerWidth || 1024,
					viewportHeight: win?.innerHeight || 768,
				});
				pos = clamped;
				root.style.left = `${clamped.left}px`;
				root.style.top = `${clamped.top}px`;
				root.style.right = 'auto';
				root.style.bottom = 'auto';
			};
			const up = () => {
				bar.removeEventListener('pointermove', move);
				bar.removeEventListener('pointerup', up);
				bar.removeEventListener('pointercancel', up);
			};
			bar.addEventListener('pointermove', move);
			bar.addEventListener('pointerup', up);
			bar.addEventListener('pointercancel', up);
		});

		stage = doc.createElement('div');
		stage.className = 'floating-video-stage';

		const controls = doc.createElement('div');
		controls.className = 'floating-video-controls';

		playBtn = doc.createElement('button');
		playBtn.id = 'floating-video-play';
		playBtn.type = 'button';
		playBtn.className = 'ghost';
		playBtn.textContent = 'play';
		playBtn.addEventListener('click', () => onTogglePlay?.());

		const expandBtn = doc.createElement('button');
		expandBtn.id = 'floating-video-expand';
		expandBtn.type = 'button';
		expandBtn.className = 'ghost';
		expandBtn.textContent = 'expand';
		expandBtn.addEventListener('click', () => onExpand?.());

		pipBtn = doc.createElement('button');
		pipBtn.id = 'floating-video-pip';
		pipBtn.type = 'button';
		pipBtn.className = 'ghost';
		pipBtn.textContent = 'PiP';
		pipBtn.addEventListener('click', () => onTogglePip?.());

		const closeBtn = doc.createElement('button');
		closeBtn.id = 'floating-video-close';
		closeBtn.type = 'button';
		closeBtn.className = 'ghost danger';
		closeBtn.textContent = '×';
		closeBtn.setAttribute('aria-label', 'close floating video');
		closeBtn.addEventListener('click', () => onClose?.());

		controls.append(playBtn, expandBtn, pipBtn, closeBtn);
		root.append(bar, stage, controls);
		doc.body.append(root);
		return root;
	}

	function sync({ tab, videoSpeak, pipSupported = false, pipActive = false }) {
		const visible = shouldShowFloatingVideo({
			tab,
			activeId: videoSpeak?.id,
			audioOnly: videoSpeak?.audioOnly,
			picture: videoSpeak?.picture,
			floatingHidden: videoSpeak?.floatingHidden,
		});
		if (!visible) {
			if (root) {
				root.classList.add('hidden');
				root.hidden = true;
			}
			return false;
		}
		ensureRoot();
		if (!root || !stage) return false;
		if (videoEl && videoEl.parentElement !== stage) {
			videoEl.controls = false;
			stage.append(videoEl);
		}
		if (titleEl) titleEl.textContent = videoSpeak.title || 'Video';
		if (playBtn) playBtn.textContent = videoSpeak.playing ? 'pause' : 'play';
		if (pipBtn) {
			pipBtn.hidden = !pipSupported;
			pipBtn.classList.toggle('hidden', !pipSupported);
			pipBtn.textContent = pipActive ? 'exit PiP' : 'PiP';
		}
		if (pos) {
			const rect = root.getBoundingClientRect();
			const clamped = clampFloatingPosition({
				left: pos.left,
				top: pos.top,
				width: rect.width || 240,
				height: rect.height || 180,
				viewportWidth: win?.innerWidth || 1024,
				viewportHeight: win?.innerHeight || 768,
			});
			pos = clamped;
			root.style.left = `${clamped.left}px`;
			root.style.top = `${clamped.top}px`;
			root.style.right = 'auto';
			root.style.bottom = 'auto';
		}
		root.classList.remove('hidden');
		root.hidden = false;
		return true;
	}

	function updateState({ playing, pipActive = false }) {
		if (playBtn) playBtn.textContent = playing ? 'pause' : 'play';
		if (pipBtn) pipBtn.textContent = pipActive ? 'exit PiP' : 'PiP';
	}

	return { sync, updateState, getRoot: () => root };
}
