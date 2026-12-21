import { apiFetch } from './account.js';
import { bindScrub, button, empty, setScrub, title } from './dom-ui.js';
import { shouldSyncPlayback } from './sync-quiet.js';
import {
	VIDEO_SPEED_STEPS,
	activeChapterIndex,
	buildVideoChannelUrl,
	buildVideoResolveUrl,
	buildVideoScreen,
	buildVideoSearchUrl,
	buildVideoSponsorBlockUrl,
	buildVideosScreen,
	canUseBrowserPip,
	createFloatingVideoController,
	findSponsorBlockSegment,
	isChannelSubscribed,
	isVideoUrlInput,
	isYouTubeChannelInput,
	mergeChannelFeedVideos,
	selectVideoQualityPlan,
	shouldCheckpointVideo,
	sponsorSkipLabel,
	syncVideoCaptionTracks,
	videoResolverQuery,
	videoResumeSeconds,
	videoTimeLabel,
} from './video-ui.js';
import {
	addVideo,
	captionsEnabled,
	deleteChannel,
	deleteVideo,
	deletedAtAfterAdd as deletedVideoAtAfterAdd,
	deletedIdsAfterAdd as deletedVideoIdsAfterAdd,
	safeVideoUrl,
	sponsorBlockEnabled,
	upsertChannel,
	upsertVideoProgress,
	videoProgressFor,
	videosOf,
	youtubeId,
} from './videos.js';

export const VIDEO_SPEED_KEY = 'builder-launcher-web-video-speed';
export const VIDEO_CAPTION_LANG_KEY = 'builder-launcher-web-video-caption-lang';
const CHANNEL_FEED_STALE_MS = 15 * 60_000;
const VIDEO_AUDIO_HOLD = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

function loadVideoSpeed() {
	try {
		const n = Number(localStorage.getItem(VIDEO_SPEED_KEY));
		return VIDEO_SPEED_STEPS.includes(n) ? n : 1;
	} catch {
		return 1;
	}
}

function loadVideoCaptionLang() {
	try {
		return String(localStorage.getItem(VIDEO_CAPTION_LANG_KEY) || '').trim();
	} catch {
		return '';
	}
}

export function createVideoController({
	state,
	audio,
	getPlaybackOwner,
	setPlaybackOwner,
	readStop,
	ensureDoc,
	mutate,
	saveSnapshot,
	maybeSyncSave,
	go,
	render,
	setStatus,
	noteStatus,
	sameMediaSrc,
	publishVideoSession,
}) {
	const videoAudio = new Audio();
	videoAudio.preload = 'none';
	const videoEl = document.createElement('video');
	videoEl.className = 'video-frame';
	videoEl.controls = true;
	videoEl.playsInline = true;
	videoEl.preload = 'none';

	const videoSpeak = {
		id: null,
		playing: false,
		title: '',
		audioOnly: false,
		picture: '',
		audioUrl: '',
		muxed: false,
		picked: null,
		quality: 'auto',
		speed: loadVideoSpeed(),
		captionLang: loadVideoCaptionLang(),
		sponsorSegments: [],
		sponsorSkipped: new Set(),
		sponsorVideoId: null,
		floatingHidden: false,
		returnTab: 'videos',
		pendingSeekSec: 0,
		lastSavedAt: 0,
		lastSavedPos: -1,
		lastSyncedAt: 0,
	};
	let syncingVideo = false;
	let videoBuffering = false;
	let ignoreVideoPause = 0;
	let ignoreAudioPause = 0;
	let floatingVideoCtrl = null;

	function isAudioHoldSrc() {
		return Boolean(videoAudio.src && sameMediaSrc(videoAudio, VIDEO_AUDIO_HOLD));
	}

	function pauseQuietly(el, kind) {
		if (!el || el.paused) return;
		if (kind === 'video') ignoreVideoPause += 1;
		else ignoreAudioPause += 1;
		el.pause();
	}

	function unlockVideoAudioGesture() {
		if (!videoAudio.paused && videoAudio.src && !isAudioHoldSrc()) return;
		try {
			videoAudio.loop = true;
			videoAudio.volume = 0;
			if (!sameMediaSrc(videoAudio, VIDEO_AUDIO_HOLD)) videoAudio.src = VIDEO_AUDIO_HOLD;
			const pending = videoAudio.play();
			if (pending && typeof pending.catch === 'function') pending.catch(() => {});
		} catch {
			/* ignore autoplay unlock errors */
		}
		if (videoEl.paused && !videoEl.src) {
			try {
				videoEl.muted = true;
				videoEl.src = VIDEO_AUDIO_HOLD;
				const vPending = videoEl.play();
				if (vPending && typeof vPending.catch === 'function') vPending.catch(() => {});
			} catch {
				/* ignore video autoplay unlock errors */
			}
		}
	}

	function setMediaSrc(el, url) {
		if (!el || !url) return;
		const hadError = Boolean(el.error);
		if (!sameMediaSrc(el, url) || hadError) {
			el.src = url;
			if (hadError && typeof el.load === 'function') {
				try { el.load(); } catch { /* ignore */ }
			}
		}
	}

	function openVideoInBrowser(video) {
		const url = safeVideoUrl(video);
		if (!url) {
			setStatus('No video link available.');
			return;
		}
		window.open(url, '_blank', 'noopener,noreferrer');
	}

	async function copyVideoLink(video) {
		const url = safeVideoUrl(video);
		if (!url) {
			setStatus('No video link available.');
			return;
		}
		try {
			if (navigator?.clipboard?.writeText) {
				await navigator.clipboard.writeText(url);
				noteStatus('Copied video link.');
				return;
			}
		} catch {
			/* fall through to textarea fallback */
		}
		try {
			if (typeof document !== 'undefined' && document.body) {
				const area = document.createElement('textarea');
				area.value = url;
				area.setAttribute('readonly', 'true');
				area.style.position = 'fixed';
				area.style.opacity = '0';
				document.body.append(area);
				area.select();
				const ok = document.execCommand?.('copy');
				area.remove();
				if (ok) {
					noteStatus('Copied video link.');
					return;
				}
			}
		} catch {
			/* ignore */
		}
		setStatus('Could not copy video link.');
	}

	function getFloatingVideo() {
		if (!floatingVideoCtrl) {
			floatingVideoCtrl = createFloatingVideoController({
				videoEl,
				onTogglePlay: () => {
					if (videoSpeak.playing) pauseSavedVideo();
					else resumeSavedVideo().catch((err) => setStatus(err.message || 'Could not play that video.'));
				},
				onExpand: () => {
					if (!videoSpeak.id) return;
					state.videoId = videoSpeak.id;
					go('video');
				},
				onTogglePip: () => {
					toggleVideoPip().catch((err) => setStatus(err.message || 'Could not toggle Picture-in-Picture.'));
				},
				onClose: () => {
					videoSpeak.floatingHidden = true;
					pauseSavedVideo();
					syncFloatingVideo();
				},
			});
		}
		return floatingVideoCtrl;
	}

	function isVideoPipActive() {
		return typeof document !== 'undefined' && document.pictureInPictureElement === videoEl;
	}

	function syncFloatingVideo() {
		if (typeof document === 'undefined' || !document.body) return;
		getFloatingVideo().sync({
			tab: state.tab,
			videoSpeak,
			pipSupported: canUseBrowserPip(document, videoEl),
			pipActive: isVideoPipActive(),
		});
	}

	function videoUsesMuxed() {
		return Boolean(videoSpeak.muxed && !videoSpeak.audioOnly && videoSpeak.picture);
	}

	function videoUsesSplit() {
		return Boolean(!videoSpeak.muxed && !videoSpeak.audioOnly && videoSpeak.picture && videoSpeak.audioUrl);
	}

	function videoCurrentTimeSec() {
		const el = videoUsesMuxed() || videoUsesSplit() ? videoEl : videoAudio;
		const t = Number(el?.currentTime);
		return Number.isFinite(t) && t > 0 ? t : 0;
	}

	function videoDurationSec(video = null) {
		const el = videoUsesMuxed() || videoUsesSplit() ? videoEl : videoAudio;
		if (Number.isFinite(el?.duration) && el.duration > 0) return el.duration;
		const ms = Number(videoSpeak.picked?.durationMs || video?.durationMs || 0);
		return ms > 0 ? ms / 1000 : 0;
	}

	function videoResolverUrl() {
		return videoResolverQuery(state.doc?.settings?.videoResolverUrl || '');
	}

	function applyVideoCaptions() {
		const tracks = Array.isArray(videoSpeak.picked?.captionTracks) ? videoSpeak.picked.captionTracks : [];
		syncVideoCaptionTracks(videoEl, {
			tracks,
			enabled: captionsEnabled(state.doc?.settings),
			preferredLang: videoSpeak.captionLang,
			resolver: videoResolverUrl(),
		});
	}

	function setVideoCaptionsEnabled(on) {
		ensureDoc();
		mutate({ settings: { ...(state.doc.settings || {}), captionsEnabled: Boolean(on) } });
		applyVideoCaptions();
	}

	function setVideoCaptionLang(langKey) {
		videoSpeak.captionLang = String(langKey || '').trim();
		try {
			if (videoSpeak.captionLang) localStorage.setItem(VIDEO_CAPTION_LANG_KEY, videoSpeak.captionLang);
			else localStorage.removeItem(VIDEO_CAPTION_LANG_KEY);
		} catch {
			/* private mode */
		}
		if (!captionsEnabled(state.doc?.settings)) {
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), captionsEnabled: true } });
		}
		applyVideoCaptions();
	}

	async function loadSponsorBlockSegments(ytId) {
		const cleanId = youtubeId(ytId) || '';
		videoSpeak.sponsorSegments = [];
		videoSpeak.sponsorSkipped = new Set();
		videoSpeak.sponsorVideoId = cleanId || null;
		if (!cleanId || !sponsorBlockEnabled(state.doc?.settings)) return;
		const url = buildVideoSponsorBlockUrl(cleanId);
		if (!url) return;
		try {
			const res = await apiFetch(url, { token: state.account?.token || '' });
			if (!res.ok) return;
			const data = await res.json().catch(() => ({}));
			if (videoSpeak.sponsorVideoId !== cleanId) return;
			videoSpeak.sponsorSegments = Array.isArray(data.segments) ? data.segments : [];
		} catch {
			/* SponsorBlock is best-effort */
		}
	}

	function checkSponsorBlockSkip() {
		if (!videoSpeak.id || syncingVideo || !sponsorBlockEnabled(state.doc?.settings)) return;
		if (!videoSpeak.sponsorSegments.length) return;
		const sec = videoCurrentTimeSec();
		const seg = findSponsorBlockSegment(videoSpeak.sponsorSegments, sec, videoSpeak.sponsorSkipped);
		if (!seg) return;
		videoSpeak.sponsorSkipped.add(seg.key);
		syncingVideo = true;
		try {
			if (videoUsesMuxed() || videoUsesSplit()) {
				try { videoEl.currentTime = seg.endSec; } catch { /* ignore */ }
			}
			if (videoUsesSplit() || videoSpeak.audioOnly || !videoSpeak.picture) {
				try { videoAudio.currentTime = seg.endSec; } catch { /* ignore */ }
			}
		} finally {
			syncingVideo = false;
		}
		noteStatus(sponsorSkipLabel(seg.category));
		updateVideoChrome();
	}

	function updateVideoPlayButton() {
		const btn = document.getElementById('video-play-btn');
		if (!btn) return;
		const playing = videoSpeak.playing && videoSpeak.id === state.videoId;
		btn.textContent = playing ? 'pause' : 'play';
	}

	function updateVideoChrome() {
		updateVideoPlayButton();
		getFloatingVideo().updateState({
			playing: videoSpeak.playing,
			pipActive: isVideoPipActive(),
		});
		const pipBtn = document.getElementById('video-pip-btn');
		if (pipBtn) {
			const active = isVideoPipActive();
			pipBtn.textContent = active ? 'exit PiP' : 'PiP';
			pipBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
			pipBtn.className = active ? 'primary' : 'ghost';
		}
		if (state.tab !== 'video') return;
		const video = videosOf(state.doc).videos.find((item) => item.id === state.videoId);
		if (!video) return;
		const active = videoSpeak.id === video.id;
		const saved = videoProgressFor(videosOf(state.doc).progress, video.id);
		const durMs = active
			? Math.round(videoDurationSec(video) * 1000)
			: Math.max(0, Number(video.durationMs || saved?.durationMs || 0));
		const posMs = active
			? (videoSpeak.pendingSeekSec > 0 && videoCurrentTimeSec() < 0.5
				? Math.round(videoSpeak.pendingSeekSec * 1000)
				: Math.round(videoCurrentTimeSec() * 1000))
			: Math.max(0, Number(saved?.positionMs || 0));
		const timeEl = document.getElementById('video-time');
		if (timeEl) timeEl.textContent = videoTimeLabel(posMs, durMs);
		setScrub(durMs > 0 ? posMs / durMs : 0, document.getElementById('video-scrub-fill'), document.getElementById('video-scrub-knob'));
		const chapters = active && Array.isArray(videoSpeak.picked?.chapters) ? videoSpeak.picked.chapters : [];
		if (chapters.length) {
			const idx = activeChapterIndex(chapters, posMs);
			document.querySelectorAll('.video-chapter').forEach((node) => {
				node.classList.toggle('active', Number(node.dataset.chapterIndex) === idx);
			});
		}
	}

	function checkpointVideo(force = false, ended = false) {
		if (!videoSpeak.id || !state.doc) return;
		const el = videoUsesMuxed() || videoUsesSplit() ? videoEl : videoAudio;
		const posSec = videoCurrentTimeSec();
		const posMs = Math.round(posSec * 1000);
		const bag = videosOf(state.doc);
		const prev = videoProgressFor(bag.progress, videoSpeak.id);
		if (videoSpeak.pendingSeekSec > 0) {
			if (Math.abs(posSec - videoSpeak.pendingSeekSec) < 1.5) videoSpeak.pendingSeekSec = 0;
			else if (!ended) return;
		}
		if ((el?.readyState || 0) < 1 && posMs === 0 && (prev?.positionMs || 0) > 0 && !ended) return;
		const now = Date.now();
		if (
			!shouldCheckpointVideo({
				activeId: videoSpeak.id,
				positionMs: posMs,
				lastSavedAt: videoSpeak.lastSavedAt,
				lastSavedPos: videoSpeak.lastSavedPos,
				now,
				force: force || ended,
			})
		) {
			return;
		}
		const savedVideo = bag.videos.find((item) => item.id === videoSpeak.id);
		const durMs = Math.round(videoDurationSec(savedVideo) * 1000) || prev?.durationMs || 0;
		videoSpeak.lastSavedAt = now;
		videoSpeak.lastSavedPos = posMs;
		state.doc = {
			...state.doc,
			videos: {
				...bag,
				progress: upsertVideoProgress(bag.progress, {
					videoId: videoSpeak.id,
					positionMs: ended && durMs > 0 ? durMs : posMs,
					durationMs: durMs,
					lastPlayedAt: now,
				}),
			},
		};
		state.dirty = true;
		saveSnapshot(state.doc);
		if (shouldSyncPlayback(videoSpeak.lastSyncedAt, now, force || ended)) {
			videoSpeak.lastSyncedAt = now;
			maybeSyncSave();
		}
	}

	function setVideoSpeed(rate) {
		const next = VIDEO_SPEED_STEPS.includes(Number(rate)) ? Number(rate) : 1;
		videoSpeak.speed = next;
		videoEl.playbackRate = next;
		videoAudio.playbackRate = next;
		try {
			localStorage.setItem(VIDEO_SPEED_KEY, String(next));
		} catch {
			/* private mode */
		}
		const select = document.getElementById('video-speed');
		if (select && Number(select.value) !== next) select.value = String(next);
	}

	function seekSavedVideoMs(video, ms) {
		if (!video) return;
		const durMs = videoSpeak.id === video.id
			? Math.round(videoDurationSec(video) * 1000)
			: Math.max(0, Number(video.durationMs || 0));
		const clampedMs = Math.max(0, durMs > 0 ? Math.min(durMs, Math.round(ms)) : Math.round(ms));
		const sec = clampedMs / 1000;
		if (videoSpeak.id === video.id) {
			syncingVideo = true;
			try {
				videoSpeak.pendingSeekSec = 0;
				if (videoUsesMuxed() || videoUsesSplit()) {
					try { videoEl.currentTime = sec; } catch { /* ignore */ }
				}
				if (videoUsesSplit() || videoSpeak.audioOnly || !videoSpeak.picture) {
					try { videoAudio.currentTime = sec; } catch { /* ignore */ }
				}
			} finally {
				syncingVideo = false;
			}
			checkpointVideo(true);
			updateVideoChrome();
			return;
		}
		ensureDoc();
		const bag = videosOf(state.doc);
		const now = Date.now();
		state.doc = {
			...state.doc,
			videos: {
				...bag,
				progress: upsertVideoProgress(bag.progress, {
					videoId: video.id,
					positionMs: clampedMs,
					durationMs: durMs,
					lastPlayedAt: now,
				}),
			},
		};
		state.dirty = true;
		saveSnapshot(state.doc);
		maybeSyncSave();
		updateVideoChrome();
	}

	function skipSavedVideoMs(video, deltaMs) {
		if (!video) return;
		const active = videoSpeak.id === video.id;
		const saved = videoProgressFor(videosOf(state.doc).progress, video.id);
		const baseMs = active ? Math.round(videoCurrentTimeSec() * 1000) : Math.max(0, Number(saved?.positionMs || 0));
		seekSavedVideoMs(video, baseMs + deltaMs);
	}

	async function toggleVideoPip() {
		if (!canUseBrowserPip(document, videoEl)) return;
		if (isVideoPipActive()) {
			await document.exitPictureInPicture();
		} else {
			await videoEl.requestPictureInPicture();
		}
		updateVideoChrome();
	}

	function requestVideoFullscreen() {
		if (typeof videoEl.requestFullscreen === 'function') {
			videoEl.requestFullscreen().catch(() => {});
		} else if (typeof videoEl.webkitEnterFullscreen === 'function') {
			try { videoEl.webkitEnterFullscreen(); } catch { /* ignore */ }
		}
	}

	function floatCurrentVideo() {
		videoSpeak.floatingHidden = false;
		const target = videoSpeak.returnTab && videoSpeak.returnTab !== 'video' ? videoSpeak.returnTab : 'videos';
		go(target);
	}

	function notifyVideoState(playing) {
		videoSpeak.playing = playing;
		if (getPlaybackOwner() === 'video' && navigator.mediaSession) {
			navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
		}
		if (state.tab === 'video') updateVideoPlayButton();
		else {
			getFloatingVideo().updateState({ playing, pipActive: isVideoPipActive() });
			if (state.tab === 'home' || state.tab === 'pods') render();
		}
	}

	function pauseSavedVideo() {
		videoBuffering = false;
		syncingVideo = true;
		try {
			pauseQuietly(videoEl, 'video');
			pauseQuietly(videoAudio, 'audio');
		} finally {
			syncingVideo = false;
		}
		checkpointVideo(true);
		notifyVideoState(false);
	}

	function resumeSavedVideo() {
		if (!videoSpeak.id) return Promise.resolve();
		setPlaybackOwner('video');
		readStop(true);
		audio.pause();
		videoBuffering = false;
		videoEl.playbackRate = videoSpeak.speed;
		videoAudio.playbackRate = videoSpeak.speed;
		if (videoUsesMuxed()) {
			pauseQuietly(videoAudio, 'audio');
			return videoEl.play();
		}
		if (videoUsesSplit()) {
			videoEl.muted = true;
			videoAudio.loop = false;
			videoAudio.volume = 1;
			if (Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.3) {
				try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
			}
			return Promise.all([videoEl.play().catch(() => {}), videoAudio.play()]);
		}
		videoAudio.loop = false;
		videoAudio.volume = 1;
		return videoAudio.play();
	}

	function seekVideoWhenReady(el, seconds) {
		if (!(seconds > 0)) return;
		const apply = () => {
			try { el.currentTime = seconds; } catch { /* ignore */ }
		};
		if (el.readyState >= 1) apply();
		else el.addEventListener('loadedmetadata', apply, { once: true });
	}

	videoEl.addEventListener('loadedmetadata', () => {
		videoEl.playbackRate = videoSpeak.speed;
		applyVideoCaptions();
		updateVideoChrome();
	});
	videoEl.addEventListener('timeupdate', () => {
		checkSponsorBlockSkip();
		if (videoUsesSplit() && !syncingVideo && !videoEl.paused && Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.6) {
			try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
		}
		if (videoUsesMuxed() || videoUsesSplit()) {
			checkpointVideo(false);
			updateVideoChrome();
		}
	});
	videoEl.addEventListener('play', () => {
		videoBuffering = false;
		videoEl.playbackRate = videoSpeak.speed;
		if (videoUsesSplit() && !syncingVideo) {
			syncingVideo = true;
			try {
				videoAudio.loop = false;
				videoAudio.volume = 1;
				videoAudio.playbackRate = videoSpeak.speed;
				if (Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.3) {
					try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
				}
				if (videoAudio.paused) videoAudio.play().catch(() => {});
			} finally {
				syncingVideo = false;
			}
		}
		if (videoUsesMuxed() || videoUsesSplit()) notifyVideoState(true);
	});
	videoEl.addEventListener('pause', () => {
		if (ignoreVideoPause > 0) {
			ignoreVideoPause -= 1;
			return;
		}
		videoBuffering = false;
		if (videoUsesSplit() && !syncingVideo) {
			syncingVideo = true;
			try {
				pauseQuietly(videoAudio, 'audio');
			} finally {
				syncingVideo = false;
			}
		}
		if (videoUsesMuxed() || videoUsesSplit()) {
			checkpointVideo(true);
			notifyVideoState(false);
		}
	});
	videoEl.addEventListener('seeking', () => {
		if (videoUsesSplit() && !syncingVideo) {
			try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
		}
	});
	videoEl.addEventListener('seeked', () => {
		if (videoUsesSplit() && !syncingVideo) {
			try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
		}
		if (videoUsesMuxed() || videoUsesSplit()) {
			checkpointVideo(true);
			updateVideoChrome();
		}
	});
	videoEl.addEventListener('ended', () => {
		videoBuffering = false;
		if (videoUsesSplit() && !syncingVideo && !videoAudio.paused) {
			syncingVideo = true;
			try { pauseQuietly(videoAudio, 'audio'); } finally { syncingVideo = false; }
		}
		if (videoUsesMuxed() || videoUsesSplit()) {
			checkpointVideo(true, true);
			notifyVideoState(false);
			updateVideoChrome();
		}
	});
	videoEl.addEventListener('waiting', () => {
		if (videoUsesSplit() && !syncingVideo && !videoAudio.paused) {
			videoBuffering = true;
			syncingVideo = true;
			try { pauseQuietly(videoAudio, 'audio'); } finally { syncingVideo = false; }
		}
	});
	videoEl.addEventListener('playing', () => {
		videoBuffering = false;
		if (videoUsesSplit() && !syncingVideo) {
			syncingVideo = true;
			try {
				videoAudio.loop = false;
				videoAudio.volume = 1;
				videoAudio.playbackRate = videoSpeak.speed;
				if (Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.3) {
					try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
				}
				if (videoAudio.paused && !videoEl.paused) videoAudio.play().catch(() => {});
			} finally {
				syncingVideo = false;
			}
		}
	});
	videoEl.addEventListener('error', () => {
		if (!videoSpeak.id || (!videoUsesMuxed() && !videoUsesSplit())) return;
		videoBuffering = false;
		videoSpeak.picked = null;
		notifyVideoState(false);
		setStatus('Could not play video — try Audio only, Re-process, or Open in browser.');
	});
	videoEl.addEventListener('ratechange', () => {
		if (videoUsesSplit()) videoAudio.playbackRate = videoEl.playbackRate;
	});
	videoEl.addEventListener('enterpictureinpicture', () => {
		if (videoUsesSplit() && !syncingVideo) {
			syncingVideo = true;
			try {
				videoAudio.playbackRate = videoEl.playbackRate;
				if (Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.3) {
					try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
				}
				if (!videoEl.paused && videoAudio.paused) videoAudio.play().catch(() => {});
			} finally {
				syncingVideo = false;
			}
		}
		updateVideoChrome();
	});
	videoEl.addEventListener('leavepictureinpicture', () => {
		updateVideoChrome();
	});

	videoAudio.addEventListener('loadedmetadata', () => {
		if (isAudioHoldSrc()) return;
		videoAudio.playbackRate = videoSpeak.speed;
		updateVideoChrome();
	});
	videoAudio.addEventListener('timeupdate', () => {
		if (isAudioHoldSrc()) return;
		if (!videoUsesMuxed() && !videoUsesSplit()) {
			checkSponsorBlockSkip();
			checkpointVideo(false);
			updateVideoChrome();
		}
	});
	videoAudio.addEventListener('play', () => {
		if (isAudioHoldSrc()) return;
		videoAudio.playbackRate = videoSpeak.speed;
		if (videoUsesSplit() && !syncingVideo && videoEl.paused) {
			syncingVideo = true;
			try {
				if (Math.abs(videoEl.currentTime - videoAudio.currentTime) > 0.3) {
					try { videoEl.currentTime = videoAudio.currentTime; } catch { /* ignore */ }
				}
				videoEl.play().catch(() => {});
			} finally {
				syncingVideo = false;
			}
		}
		if (!videoUsesMuxed()) notifyVideoState(true);
	});
	videoAudio.addEventListener('pause', () => {
		if (ignoreAudioPause > 0) {
			ignoreAudioPause -= 1;
			return;
		}
		if (isAudioHoldSrc()) return;
		if (videoBuffering) return;
		if (videoUsesSplit() && !syncingVideo && !videoEl.paused) {
			syncingVideo = true;
			try { pauseQuietly(videoEl, 'video'); } finally { syncingVideo = false; }
		}
		if (!videoUsesMuxed()) {
			checkpointVideo(true);
			notifyVideoState(false);
		}
	});
	videoAudio.addEventListener('seeked', () => {
		if (isAudioHoldSrc()) return;
		if (!videoUsesMuxed() && !videoUsesSplit()) {
			checkpointVideo(true);
			updateVideoChrome();
		}
	});
	videoAudio.addEventListener('ended', () => {
		if (isAudioHoldSrc()) return;
		if (!videoUsesMuxed() && !videoUsesSplit()) {
			checkpointVideo(true, true);
			notifyVideoState(false);
			updateVideoChrome();
		}
	});
	videoAudio.addEventListener('error', () => {
		if (isAudioHoldSrc() || !videoSpeak.id || videoUsesMuxed()) return;
		videoSpeak.picked = null;
		notifyVideoState(false);
		setStatus('Could not play audio stream — try Re-process or Open in browser.');
	});

	async function resolveVideo(raw) {
		const res = await apiFetch(buildVideoResolveUrl(raw, videoResolverUrl()), {
			token: state.account?.token || '',
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(data.error || 'Could not play that video.');
		return data;
	}

	async function searchYouTubeVideos(query) {
		const q = String(query || '').trim();
		if (!q) return;
		state.videoSearchQuery = q;
		state.videoSearching = true;
		state.videoSearchHits = [];
		state.draft = '';
		if (state.tab !== 'videos') go('videos');
		setStatus(`Searching “${q}”…`);
		try {
			const res = await apiFetch(buildVideoSearchUrl(q, videoResolverUrl()), {
				token: state.account?.token || '',
			});
			const data = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(data.error || 'Could not search videos.');
			state.videoSearchHits = Array.isArray(data.results) ? data.results : [];
			state.status = state.videoSearchHits.length
				? `Found ${state.videoSearchHits.length} videos.`
				: 'No videos found.';
		} catch (err) {
			state.videoSearchHits = [];
			state.status = err.message || 'Could not search videos.';
		} finally {
			state.videoSearching = false;
			render();
		}
	}

	async function fetchOneChannelFeed(channelId) {
		const url = buildVideoChannelUrl({ id: channelId });
		if (!url) return null;
		const res = await apiFetch(url, { token: state.account?.token || '' });
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(data.error || 'Could not load channel feed.');
		const entry = {
			channelId: data.channelId || channelId,
			title: data.title || '',
			feedUrl: data.feedUrl || '',
			videos: Array.isArray(data.videos) ? data.videos : [],
			fetchedAt: Date.now(),
		};
		state.channelFeeds = { ...state.channelFeeds, [entry.channelId]: entry };
		return entry;
	}

	async function refreshChannelFeeds(force = false) {
		const channels = videosOf(state.doc).channels || [];
		if (!channels.length) {
			state.channelFeeds = {};
			return;
		}
		const now = Date.now();
		const stale = force
			? channels
			: channels.filter((ch) => {
				const cached = state.channelFeeds?.[ch.channelId];
				return !cached || (now - (cached.fetchedAt || 0) > CHANNEL_FEED_STALE_MS);
			});
		if (!stale.length) return;
		state.channelFeedLoading = true;
		if (state.tab === 'videos') render();
		try {
			await Promise.allSettled(stale.map((ch) => fetchOneChannelFeed(ch.channelId)));
		} finally {
			state.channelFeedLoading = false;
			if (state.tab === 'videos') render();
		}
	}

	async function subscribeChannelUrl(raw) {
		const url = buildVideoChannelUrl({ url: raw });
		if (!url) return;
		state.channelFeedLoading = true;
		setStatus('Subscribing to channel…');
		try {
			const res = await apiFetch(url, { token: state.account?.token || '' });
			const data = await res.json().catch(() => ({}));
			if (!res.ok || !data.channelId) throw new Error(data.error || 'Could not load channel.');
			ensureDoc();
			const bag = videosOf(state.doc);
			const now = Date.now();
			mutate({
				videos: upsertChannel(bag, {
					channelId: data.channelId,
					title: data.title || data.channelId,
					feedUrl: data.feedUrl || '',
					subscribedAt: now,
					lastCheckedAt: now,
				}, now),
			});
			state.channelFeeds = {
				...state.channelFeeds,
				[data.channelId]: {
					channelId: data.channelId,
					title: data.title || data.channelId,
					feedUrl: data.feedUrl || '',
					videos: Array.isArray(data.videos) ? data.videos : [],
					fetchedAt: now,
				},
			};
			state.draft = '';
			state.status = `Subscribed to ${data.title || data.channelId}.`;
			if (state.tab !== 'videos') go('videos');
			else render();
		} catch (err) {
			setStatus(err.message || 'Could not subscribe to channel.');
		} finally {
			state.channelFeedLoading = false;
			if (state.tab === 'videos') render();
		}
	}

	function toggleChannelSubscription({ channelId, title: channelTitle }) {
		const id = String(channelId || '').trim();
		if (!id) return;
		ensureDoc();
		const bag = videosOf(state.doc);
		if (isChannelSubscribed(bag.channels, id)) {
			const nextFeeds = { ...(state.channelFeeds || {}) };
			delete nextFeeds[id];
			state.channelFeeds = nextFeeds;
			mutate({ videos: deleteChannel(bag, id, Date.now()) });
			noteStatus('Unsubscribed from channel.');
			return;
		}
		const now = Date.now();
		mutate({
			videos: upsertChannel(bag, { channelId: id, title: channelTitle || id, subscribedAt: now }, now),
		});
		noteStatus(`Subscribed to ${channelTitle || id}.`);
		fetchOneChannelFeed(id)
			.then(() => {
				if (state.tab === 'videos') render();
			})
			.catch(() => {});
	}

	function unsubscribeChannel(channelId) {
		const id = String(channelId || '').trim();
		if (!id) return;
		ensureDoc();
		const nextFeeds = { ...(state.channelFeeds || {}) };
		delete nextFeeds[id];
		state.channelFeeds = nextFeeds;
		mutate({ videos: deleteChannel(videosOf(state.doc), id, Date.now()) });
		noteStatus('Unsubscribed from channel.');
	}

	async function submitVideo(text) {
		const raw = String(text || '').trim();
		if (!raw) return;
		if (isYouTubeChannelInput(raw)) {
			await subscribeChannelUrl(raw);
			return;
		}
		if (!isVideoUrlInput(raw)) {
			await searchYouTubeVideos(raw);
			return;
		}
		state.busy = true;
		setStatus('Opening video…');
		try {
			const picked = await resolveVideo(raw);
			const id = `v${picked.id}`;
			const bag = videosOf(state.doc);
			mutate({
				videos: {
					...bag,
					videos: addVideo(bag.videos, {
						id,
						url: `https://www.youtube.com/watch?v=${picked.id}`,
						title: picked.title,
						author: picked.author,
						durationMs: picked.durationMs,
					}),
					progress: bag.progress,
					deletedIds: deletedVideoIdsAfterAdd(bag.deletedIds, id),
					deletedAt: deletedVideoAtAfterAdd(bag.deletedAt, id),
				},
			});
			state.videoId = id;
			state.draft = '';
			videoSpeak.floatingHidden = false;
			go('video');
			await playSavedVideo(videosOf(state.doc).videos.find((item) => item.id === id), Boolean(videoSpeak.audioOnly), picked);
		} catch (err) {
			setStatus(err.message || 'Could not play that video.');
		} finally {
			state.busy = false;
		}
	}

	// Re-process forces a fresh resolve: the cached pick is dropped so a
	// failed or stale stream is retried through the current resolver chain.
	async function reprocessVideo(video) {
		if (!video) return;
		if (videoSpeak.id === video.id) {
			pauseSavedVideo();
			videoSpeak.picked = null;
		}
		state.videoId = video.id;
		go('video');
		setStatus('Re-processing…');
		try {
			await playSavedVideo(video, Boolean(videoSpeak.audioOnly));
			setStatus('');
		} catch (err) {
			setStatus(err.message || 'Could not play that video.');
		}
	}

	async function playSavedVideo(video, audioOnly = false, resolved = null, allowRetry = true) {
		if (!video) return;
		setPlaybackOwner('video');
		readStop(true);
		audio.pause();
		const freshVideo = videoSpeak.id !== video.id;
		let picked = resolved || (videoSpeak.id === video.id ? videoSpeak.picked : null);
		const resolvedFresh = Boolean(!picked);
		if (!picked) {
			unlockVideoAudioGesture();
			try {
				picked = await resolveVideo(video.url);
			} catch (err) {
				pauseQuietly(videoAudio, 'audio');
				if (getPlaybackOwner() !== 'video') return;
				throw err;
			}
		}
		if (getPlaybackOwner() !== 'video') {
			pauseQuietly(videoAudio, 'audio');
			return;
		}
		if (freshVideo) {
			syncVideoCaptionTracks(videoEl, { tracks: [], enabled: false });
			loadSponsorBlockSegments(picked.id || youtubeId(video.url)).catch(() => {});
		}
		const desiredQuality = freshVideo ? (audioOnly ? 'audio' : 'auto') : (audioOnly ? 'audio' : videoSpeak.quality);
		const plan = selectVideoQualityPlan(picked, desiredQuality, audioOnly);
		videoBuffering = false;
		videoSpeak.id = video.id;
		videoSpeak.title = video.title;
		videoSpeak.audioOnly = Boolean(plan.audioOnly);
		videoSpeak.quality = plan.quality;
		videoSpeak.picture = plan.videoUrl;
		videoSpeak.audioUrl = plan.audioUrl;
		videoSpeak.muxed = Boolean(plan.muxed);
		videoSpeak.picked = picked;
		videoSpeak.floatingHidden = false;
		const savedRow = videoProgressFor(videosOf(state.doc).progress, video.id);
		const resumeSec = freshVideo ? videoResumeSeconds(savedRow, picked.durationMs || video.durationMs) : 0;
		videoSpeak.pendingSeekSec = resumeSec > 0 ? resumeSec : 0;
		if (plan.useVideo) {
			videoEl.muted = plan.muteVideo;
			videoEl.playbackRate = videoSpeak.speed;
			setMediaSrc(videoEl, plan.videoUrl);
			if (resumeSec > 0) seekVideoWhenReady(videoEl, resumeSec);
		} else {
			pauseQuietly(videoEl, 'video');
		}
		if (plan.useAudio) {
			videoAudio.loop = false;
			videoAudio.volume = 1;
			videoAudio.playbackRate = videoSpeak.speed;
			setMediaSrc(videoAudio, plan.audioUrl);
			if (resumeSec > 0) seekVideoWhenReady(videoAudio, resumeSec);
		} else {
			pauseQuietly(videoAudio, 'audio');
		}
		applyVideoCaptions();
		render();
		try {
			if (plan.useVideo && !plan.useAudio) {
				await videoEl.play();
			} else if (plan.useVideo && plan.useAudio) {
				await Promise.all([videoEl.play().catch(() => {}), videoAudio.play()]);
			} else if (plan.useAudio) {
				await videoAudio.play();
			} else {
				throw new Error('No playable stream.');
			}
		} catch (err) {
			const name = String(err?.name || '');
			if (name !== 'AbortError' && name !== 'NotAllowedError') {
				videoSpeak.picked = null;
				if (allowRetry && !resolvedFresh) {
					return playSavedVideo(video, audioOnly, null, false);
				}
			}
			notifyVideoState(false);
			throw err;
		}
		if (getPlaybackOwner() !== 'video') {
			pauseSavedVideo();
			return;
		}
		publishVideoSession(video);
		updateVideoChrome();
	}

	async function selectVideoQuality(video, qualityId, { autoPlay = false } = {}) {
		if (!video) return;
		const wantAudio = qualityId === 'audio';
		const active = videoSpeak.id === video.id && videoSpeak.picked;
		if (!active) {
			videoSpeak.audioOnly = wantAudio;
			videoSpeak.quality = qualityId || 'auto';
			render();
			if (autoPlay) {
				await playSavedVideo(video, wantAudio);
			}
			return;
		}
		const pos = videoCurrentTimeSec();
		const wasPlaying = videoSpeak.playing;
		pauseSavedVideo();
		const plan = selectVideoQualityPlan(videoSpeak.picked, qualityId, wantAudio);
		videoSpeak.audioOnly = Boolean(plan.audioOnly);
		videoSpeak.quality = plan.quality;
		videoSpeak.picture = plan.videoUrl;
		videoSpeak.audioUrl = plan.audioUrl;
		videoSpeak.muxed = Boolean(plan.muxed);
		videoSpeak.pendingSeekSec = pos > 0 ? pos : 0;
		if (plan.useVideo) {
			videoEl.muted = plan.muteVideo;
			videoEl.playbackRate = videoSpeak.speed;
			setMediaSrc(videoEl, plan.videoUrl);
			seekVideoWhenReady(videoEl, pos);
		} else {
			pauseQuietly(videoEl, 'video');
		}
		if (plan.useAudio) {
			videoAudio.loop = false;
			videoAudio.volume = 1;
			videoAudio.playbackRate = videoSpeak.speed;
			setMediaSrc(videoAudio, plan.audioUrl);
			seekVideoWhenReady(videoAudio, pos);
		} else {
			pauseQuietly(videoAudio, 'audio');
		}
		applyVideoCaptions();
		render();
		if (wasPlaying || autoPlay) {
			try {
				await resumeSavedVideo();
			} catch (err) {
				const name = String(err?.name || '');
				if (name !== 'AbortError' && name !== 'NotAllowedError') {
					videoSpeak.picked = null;
					await playSavedVideo(video, wantAudio, null, false).catch((retryErr) => {
						setStatus(retryErr.message || 'Could not play that video.');
					});
				} else {
					setStatus(err.message || 'Could not play that video.');
				}
			}
		}
		updateVideoChrome();
	}

	async function toggleVideoAudioOnly(video) {
		const nextQuality = videoSpeak.audioOnly ? 'auto' : 'audio';
		await selectVideoQuality(video, nextQuality, { autoPlay: true });
	}

	function removeVideo(id) {
		if (videoSpeak.id === id) {
			pauseSavedVideo();
			syncVideoCaptionTracks(videoEl, { tracks: [], enabled: false });
			videoSpeak.id = null;
			videoSpeak.title = '';
			videoSpeak.picture = '';
			videoSpeak.audioUrl = '';
			videoSpeak.muxed = false;
			videoSpeak.picked = null;
			videoSpeak.quality = 'auto';
			videoSpeak.sponsorSegments = [];
			videoSpeak.sponsorSkipped = new Set();
			videoSpeak.sponsorVideoId = null;
			videoSpeak.floatingHidden = false;
			videoSpeak.pendingSeekSec = 0;
			videoSpeak.lastSavedAt = 0;
			videoSpeak.lastSavedPos = -1;
			videoSpeak.lastSyncedAt = 0;
			syncFloatingVideo();
		}
		if (state.videoId === id) state.videoId = null;
		const current = videosOf(state.doc);
		mutate({ videos: deleteVideo(current, id, Date.now()) });
		if (state.tab === 'video') go('videos');
	}

	function videosScreen() {
		const bag = videosOf(state.doc);
		const activeIds = new Set((bag.channels || []).map((ch) => ch.channelId));
		const activeFeeds = {};
		for (const id of activeIds) {
			if (state.channelFeeds?.[id]) activeFeeds[id] = state.channelFeeds[id];
		}
		return buildVideosScreen({
			videos: bag.videos,
			progress: bag.progress,
			channels: bag.channels || [],
			channelFeed: mergeChannelFeedVideos(activeFeeds),
			channelFeedLoading: Boolean(state.channelFeedLoading),
			searchQuery: state.videoSearchQuery,
			searchHits: state.videoSearchHits,
			searching: state.videoSearching,
			onClearSearch: () => {
				state.videoSearchQuery = '';
				state.videoSearchHits = [];
				state.videoSearching = false;
				render();
			},
			onPickSearchHit: (hit) => {
				if (hit?.url) submitVideo(hit.url);
			},
			onOpenVideo: (video) => {
				state.videoId = video.id;
				go('video');
			},
			onRemoveVideo: (id) => removeVideo(id),
			onReprocessVideo: (video) => {
				void reprocessVideo(video);
			},
			onUnsubscribeChannel: (channelId) => unsubscribeChannel(channelId),
			onRefreshChannels: () => {
				refreshChannelFeeds(true).catch(() => {});
			},
			onPickFeedVideo: (item) => {
				if (item?.url) submitVideo(item.url);
			},
			empty,
			button,
		});
	}

	function videoScreen() {
		const bag = videosOf(state.doc);
		const video = bag.videos.find((item) => item.id === state.videoId);
		const active = Boolean(video && videoSpeak.id === video.id);
		const saved = video ? videoProgressFor(bag.progress, video.id) : null;
		const posMs = active
			? (videoSpeak.pendingSeekSec > 0 && videoCurrentTimeSec() < 0.5
				? Math.round(videoSpeak.pendingSeekSec * 1000)
				: Math.round(videoCurrentTimeSec() * 1000))
			: Math.max(0, Number(saved?.positionMs || 0));
		const durMs = active
			? Math.round(videoDurationSec(video) * 1000)
			: Math.max(0, Number(video?.durationMs || saved?.durationMs || 0));
		const pickedChannelId = active ? String(videoSpeak.picked?.channelId || '').trim() : '';
		return buildVideoScreen({
			video,
			videoEl,
			videoSpeak,
			positionMs: posMs,
			durationMs: durMs,
			speed: videoSpeak.speed,
			captionsOn: captionsEnabled(state.doc?.settings),
			captionLang: videoSpeak.captionLang,
			subscribed: isChannelSubscribed(bag.channels, pickedChannelId),
			pipSupported: typeof document !== 'undefined' && canUseBrowserPip(document, videoEl),
			pipActive: isVideoPipActive(),
			onTogglePlay: () => {
				if (!video) return;
				if (videoSpeak.playing && videoSpeak.id === video.id) pauseSavedVideo();
				else playSavedVideo(video, Boolean(videoSpeak.audioOnly)).catch((err) => setStatus(err.message || 'Could not play that video.'));
			},
			onSkipMs: (deltaMs) => skipSavedVideoMs(video, deltaMs),
			onSeekMs: (ms) => seekSavedVideoMs(video, ms),
			onSelectSpeed: (rate) => setVideoSpeed(rate),
			onSelectQuality: (qualityId) => {
				selectVideoQuality(video, qualityId).catch((err) => setStatus(err.message || 'Could not switch quality.'));
			},
			onToggleCaptions: (on) => setVideoCaptionsEnabled(on),
			onSelectCaptionLang: (langKey) => setVideoCaptionLang(langKey),
			onToggleSubscribe: (chan) => toggleChannelSubscription(chan),
			onToggleAudioOnly: () => {
				toggleVideoAudioOnly(video).catch((err) => setStatus(err.message || 'Could not play that video.'));
			},
			onFloat: () => floatCurrentVideo(),
			onTogglePip: () => {
				toggleVideoPip().catch((err) => setStatus(err.message || 'Could not toggle Picture-in-Picture.'));
			},
			onFullscreen: () => requestVideoFullscreen(),
			onOpenInBrowser: (item) => openVideoInBrowser(item),
			onCopyLink: (item) => {
				void copyVideoLink(item);
			},
			onRemove: (id) => removeVideo(id),
			onReprocess: (video) => {
				void reprocessVideo(video);
			},
			bindScrub,
			setScrub,
			sameMediaSrc,
			title,
			empty,
			button,
		});
	}

	return {
		videoEl,
		videoAudio,
		videoSpeak,
		syncFloatingVideo,
		checkpointVideo,
		pauseSavedVideo,
		resumeSavedVideo,
		playSavedVideo,
		submitVideo,
		removeVideo,
		refreshChannelFeeds,
		applyVideoCaptions,
		videosScreen,
		videoScreen,
		videoCurrentTimeSec,
	};
}
