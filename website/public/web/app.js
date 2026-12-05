import { decrypt, encrypt, decodeUtf8, encodeUtf8 } from './crypto.js';
import { credentialsReady, ready, s3Get, s3Put } from './s3.js';
import {
	accountRecord,
	apiFetch,
	apiJson,
	applyPasswordManagerAttrs,
	confirmOverwriteLocal,
	fillAccountForm,
	requestAccountCredential,
	setAccountRefresher,
	shouldWipeLocalSnapshot,
	storeAccountCredential,
	signupCodeOpens,
	syncStatusFromError,
	VAULT_TIMEOUT_MS,
} from './account.js';
import { emptyDoc, joinDocs, keepFreshArticles, mergeDocs, slimDoc, stripAiCredentials, isQuotaError, writeSnapshot } from './merge.js';
import { PLAY_SAVE_MS, WRITE_QUIET_MS, autoSyncDelay, settlePushedDoc, syncReadyAt } from './sync-quiet.js';
import {
	TASK_COMPLETE_FADE_MS,
	TASK_COMPLETE_HOLD_MS,
	displayDoneTodos,
	displayOpenTodos,
	newId,
	noteTitle,
	notesByEdited,
	openTodos,
	seedNote,
	toggledTodo,
	moveOpenItems,
} from './items.js';
import { renderMarkdown } from './markdown.js';
import { articleAudioSeekSec, articleDownloadLabel, articleDownloadVisible, articleFileName, articleGenerationLabel, articleResumeMs, attachTruncatedSpeech, audioProgressLabel, expectedSpeechBytes, liveAudioPath, mediaErrorStopsPlayback, nextSpeechIndex, playbackKind, playedWordMs, shouldCheckpointArticle, speechHash, staleMediaError, storedPieces, storedRows } from './article-audio.js';
import {
	AI_TIMEOUT_MS,
	accessLabel,
	applyRefresh,
	chatPlan,
	chatTitle,
	chatDisplay,
	dropThread,
	editedLabel,
	needsRefresh,
	providerLabel,
	questionFromInput,
	refreshPlan,
	speechPlan,
	ttsSpeed,
	voiceId,
	xaiSpeechPayload,
	SPEECH_WAIT_MS,
	XAI_VOICES,
	DEFAULT_VOICE,
	threadsOf,
	upsertThread,
} from './ai.js';
import {
	HINT as HABIT_HINT,
	dayLabel,
	dueReminder,
	graph as habitGraph,
	habitRemindersOn,
	habitSoundName,
	HABIT_SOUNDS,
	isDone,
	nextReminderAt,
	openSlot,
	pageAfterSwipe,
	parseHabit,
	phrase as habitPhrase,
	applyEdit as applyHabitEdit,
	recentDayStarts,
	scheduleLabel,
	toggleMark,
} from './habits.js';
import {
	DEFAULT_PROMPT,
	webPrefixes,
	builtinPage,
	isModePrompt,
	pagePrompt,
	slashMatches,
	slashResolve,
	typeMode,
} from './commands.js';
import {
	addTicker,
	avgVolume,
	beta,
	cagrStats,
	clampSkipSeconds,
	decode as decodeHtml,
	feedKey,
	finished,
	catalogEpisodes,
	inRecent,
	recentEpisodes,
	savedProgress,
	formatDuration,
	formatPercent,
	formatPosition,
	formatPrice,
	formatSpeed,
	formatChange,
	formatChartTime,
	formatExtended,
	homeRows,
	podcastIndexShowsArticle,
	sessionPlayStartsArticle,
	applyCheckedFeeds,
	homePodcastMark,
	HOME_MARK_IDLE_MS,
	indexAt,
	looksLikeFeedUrl,
	looksLikeSymbol,
	MARKET_SYMBOL,
	mergeFeed,
	parseItunes,
	parseOpml,
	parseRss,
	parseTimeseries,
	parseYahooChart,
	parseYahooSearch,
	performance,
	FETCH_TIMEOUT_MS,
	FEED_HYDRATE_LIMIT,
	FEED_STALE_MS,
	podcastsOf,
	progressMap,
	restoreCatalog,
	compactCatalog,
	showsInFeedOrder,
	showsNeedingFeed,
	quoteStats,
	removeTicker,
	scrubBaseline,
	skipped,
	progressAfterSkip,
	SPEED_STEPS,
	STOCK_RANGES,
	timestamps,
	unsubscribe,
	upsertProgress,
	watchlist,
} from './media.js';
import {
	addArticle,
	articleId,
	deletedAtAfterAdd,
	deletedIdsAfterAdd,
	chunks as readChunks,
	chunkIndexAt,
	durationMs as readDurationMs,
	fetchUrl,
	indexFromInput,
	positionLabel,
	positionMsAtChar,
	progressFor,
	readingCharAt,
	readingMoved,
	readsOf,
	scrollForReadingChar,
	shouldSaveReading,
	upsertReadProgress,
} from './reads.js';
import {
	addVideo,
	deleteVideo,
	deletedAtAfterAdd as deletedVideoAtAfterAdd,
	deletedIdsAfterAdd as deletedVideoIdsAfterAdd,
	videoPlaybackPlan,
	videosOf,
} from './videos.js';
import {
	GEOCODE,
	airUrl,
	aqiLabel,
	cloud,
	daySummary,
	forecastUrl,
	homeTemperature,
	hourLabel,
	humidity,
	kindOfCode,
	parseAqi,
	parseForecast,
	parseGeocode,
	playPauseSvg,
	podcastMarkSvg,
	precipChance,
	pressure,
	temp,
	todayIso,
	uvLabel,
	visibility,
	weatherGlyphSvg,
	weatherLabel,
	weekday,
	wind,
} from './weather.js';

const CREDS_KEY = 'builder-launcher-web-creds';
const SNAP_KEY = 'builder-launcher-web-snapshot';
const LOCAL_OWNER_KEY = 'builder-launcher-web-local-owner';
const ACCOUNT_KEY = 'builder-launcher-web-account';
const INCLUDE_AI_KEY = 'builder-launcher-web-include-ai';
const LOCAL_AI_KEY = 'builder-launcher-web-ai-key';
const AUTOSYNC_KEY = 'builder-launcher-web-autosync';
const AUTOSYNC = [
	{ id: 'off', label: 'off' },
	{ id: 'save', label: 'on save' },
	{ id: '30s', label: '30s', ms: 30_000 },
	{ id: '5m', label: '5 min', ms: 5 * 60_000 },
];
const DOCS = 'https://cdrxyz.github.io/builder-launcher/configure/web/';
const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_SEARCH = 'https://query1.finance.yahoo.com/v1/finance/search';
const YAHOO_TIMESERIES = 'https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries';
const ITUNES = 'https://itunes.apple.com/search';

const audio = new Audio();
audio.preload = 'metadata';
let playbackOwner = null;
let articleAudibleWhenHidden = false;
let lastSavedAt = 0;
let lastSavedPos = 0;
let listTab = null;
let listScroll = 0;
let feedInFlight = false;
let feedQueued = false;
let catalogTimer = 0;
const feedFetching = new Set();
const feedFailed = new Set();
const pendingComplete = new Map();
const leavingComplete = new Set();
const enteringComplete = new Set();
const completeTimers = new Map();

const state = {
	tab: 'home',
	prompt: DEFAULT_PROMPT,
	draft: '',
	menu: null,
	tickerAt: 0,
	noteId: null,
	noteMode: 'edit',
	showId: null,
	episodeId: null,
	stockSymbol: null,
	stockRange: '1D',
	stockChart: null,
	stockDetails: null,
	stockScrub: null,
	marketPoints: null,
	speed: loadSpeed(),
	speedMenu: false,
	voice: loadVoice(),
	voiceMenu: false,
	articleId: null,
	videoId: null,
	autoSync: loadAutoSync(),
	editTodoId: null,
	editHabitId: null,
	homePane: 0,
	status: '',
	busy: false,
	dirty: false,
	api: false,
	hits: [],
	quotes: {},
	weather: null,
	weatherHits: [],
	weatherQuery: '',
	pausedAt: 0,
	creds: loadCreds(),
	account: loadAccount(),
	cookieAuthed: false,
	accountCredPrompted: false,
	includeAi: loadIncludeAi(),
	chatId: null,
	asking: false,
	revision: 0,
	doc: loadSnapshot(),
};

const app = document.getElementById('app');

const liveAudio = { id: null, token: 0, open: false, pending: [], finished: false };

if ('serviceWorker' in navigator) {
	navigator.serviceWorker.register('./sw.js').catch(() => {});
	navigator.serviceWorker.addEventListener('message', (event) => {
		const data = event.data || {};
		if (data.type !== 'live-open') return;
		if (data.id !== liveAudio.id || String(data.token) !== String(liveAudio.token)) return;
		liveAudio.open = true;
		const sw = navigator.serviceWorker.controller;
		if (!sw) return;
		for (const chunk of liveAudio.pending) {
			sw.postMessage({ type: 'live-audio', id: data.id, token: liveAudio.token, chunk }, [chunk.buffer]);
		}
		liveAudio.pending = [];
		if (liveAudio.finished) sw.postMessage({ type: 'live-audio', id: data.id, token: liveAudio.token, done: true });
	});
}

audio.playbackRate = loadSpeed();
audio.addEventListener('loadedmetadata', () => {
	audio.playbackRate = state.speed;
	updatePlayerChrome();
});
audio.addEventListener('timeupdate', () => {
	checkpoint(false);
	updatePlayerChrome();
});
audio.addEventListener('pause', () => {
	state.pausedAt = Date.now();
	checkpoint(true);
	if (playbackOwner === 'podcast' && navigator.mediaSession) navigator.mediaSession.playbackState = 'paused';
	if (state.tab === 'home') render();
});
audio.addEventListener('play', () => {
	state.pausedAt = 0;
	audio.playbackRate = state.speed;
	if (playbackOwner === 'podcast' && navigator.mediaSession) navigator.mediaSession.playbackState = 'playing';
	if (state.tab === 'home') render();
});
audio.addEventListener('ended', () => {
	checkpoint(true, true);
	render();
});

document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'hidden') {
		articleAudibleWhenHidden = playbackOwner === 'article' && audibleClip();
		return;
	}
	if (!articleAudibleWhenHidden && playbackOwner === 'article' && audibleClip()) readStop(true);
});

setAccountRefresher(refreshAccount);
boot();

async function boot() {
	pinVisualViewport();
	state.doc = restoreCatalog(state.doc, await loadCatalog());
	state.api = await probeApi();
	globalThis.__BL_PROXY = state.api;
	if (state.api) {
		try {
			const me = await apiJson('/api/auth/me', { token: state.account?.token });
			if (shouldWipeLocalSnapshot(loadLocalOwner(), me.email)) clearLocalSnapshot();
			state.cookieAuthed = true;
			state.account = accountRecord({ ...state.account, email: me.email });
			saveAccount(state.account);
			saveLocalOwner(me.email);
		} catch (err) {
			state.cookieAuthed = false;
			if (err?.message === 'Not signed in' && !state.account?.refreshToken) {
				state.account = accountRecord({ email: state.account?.email || '' });
				saveAccount(state.account);
			}
		}
	}
	if (!hasSync() && !state.doc) {
		state.tab = 'settings';
		state.prompt = DEFAULT_PROMPT;
	}
	setInterval(() => {
		state.tickerAt += 1;
		if (state.tab === 'home' && !document.activeElement?.classList?.contains('command-input')) render();
	}, 5000);
	armAutoSync();
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') saveReadingPlace(true);
	});
	window.addEventListener('pagehide', () => saveReadingPlace(true));
	render();
	// Fill shows before the account round trip so Podcasts can open from the catalog.
	refreshPodcastFeeds().catch(() => {});
	(async () => {
		if (hasSync() && (!state.doc || signedIn())) await pull({ quiet: true, skipHydrate: true });
		state.doc = restoreCatalog(state.doc, await loadCatalog());
		await hydrateMedia();
	})().catch(() => {});
}

function pinVisualViewport() {
	const root = document.documentElement;
	const apply = () => {
		const vv = window.visualViewport;
		const height = vv ? vv.height : window.innerHeight;
		const top = vv ? vv.offsetTop : 0;
		const nextHeight = `${Math.round(height)}px`;
		const nextTop = `${Math.round(top)}px`;
		if (root.style.getPropertyValue('--vv-height') !== nextHeight) root.style.setProperty('--vv-height', nextHeight);
		if (root.style.getPropertyValue('--vv-top') !== nextTop) root.style.setProperty('--vv-top', nextTop);
		if (!composing() && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
		if (state.speedMenu) placeSpeedMenu(document.querySelector('.speed-menu'), document.querySelector('.speed-trigger'));
	};
	apply();
	window.visualViewport?.addEventListener('resize', apply);
	window.visualViewport?.addEventListener('scroll', apply);
	window.addEventListener('focusin', (event) => {
		apply();
		const tag = event.target?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA') window.scrollTo(0, 0);
	});
}

async function probeApi() {
	try {
		const res = await fetch('/api/up', { cache: 'no-store' });
		if (!res.ok) return false;
		const body = await res.json();
		return body?.ok === true;
	} catch {
		return false;
	}
}

async function fetchText(url) {
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.text();
}

function loadCreds() {
	try {
		return {
			endpoint: '',
			bucket: '',
			accessKey: '',
			secretKey: '',
			encryptionKey: '',
			...JSON.parse(localStorage.getItem(CREDS_KEY) || '{}'),
		};
	} catch {
		return { endpoint: '', bucket: '', accessKey: '', secretKey: '', encryptionKey: '' };
	}
}

function loadAccount() {
	try {
		return { email: '', token: '', ...JSON.parse(localStorage.getItem(ACCOUNT_KEY) || '{}') };
	} catch {
		return { email: '', token: '' };
	}
}

function saveAccount(account) {
	localStorage.setItem(ACCOUNT_KEY, JSON.stringify(accountRecord(account)));
}

let refreshPromise = null;

async function refreshAccount() {
	if (refreshPromise) return refreshPromise;
	refreshPromise = (async () => {
		const refreshToken = state.account?.refreshToken;
		if (!refreshToken) {
			state.cookieAuthed = false;
			return '';
		}
		try {
			const res = await apiJson('/api/auth/refresh', {
				method: 'POST',
				body: { refreshToken },
				allowRefresh: false,
			});
			state.account = accountRecord({
				email: res.email || state.account.email,
				token: res.token,
				refreshToken: res.refreshToken || refreshToken,
			});
			state.cookieAuthed = true;
			saveAccount(state.account);
			return state.account.token;
		} catch (err) {
			// A 401 from the refresh endpoint is definitive: the stored session is
			// gone server-side and no auto sync can ever succeed again. Drop the
			// dead tokens (keep the email for the sign-in form) instead of letting
			// every sync paint "Not signed in" forever. Timeouts and rate limits
			// are not definitive and keep the session.
			if (err?.message === 'Not signed in') {
				state.cookieAuthed = false;
				state.account = accountRecord({ email: state.account.email });
				saveAccount(state.account);
			}
			return '';
		}
	})().finally(() => {
		refreshPromise = null;
	});
	return refreshPromise;
}

function loadIncludeAi() {
	try {
		return localStorage.getItem(INCLUDE_AI_KEY) === 'true';
	} catch {
		return false;
	}
}

function saveIncludeAi(on) {
	state.includeAi = Boolean(on);
	localStorage.setItem(INCLUDE_AI_KEY, state.includeAi ? 'true' : 'false');
}

function loadAutoSync() {
	try {
		const raw = localStorage.getItem(AUTOSYNC_KEY) || 'save';
		return AUTOSYNC.some((item) => item.id === raw) ? raw : 'save';
	} catch {
		return 'save';
	}
}

function saveAutoSync(id) {
	state.autoSync = AUTOSYNC.some((item) => item.id === id) ? id : 'save';
	localStorage.setItem(AUTOSYNC_KEY, state.autoSync);
	armAutoSync();
}

let syncTimer = 0;
let saveTimer = 0;
let editGen = 0;
const syncHolds = [];

function armAutoSync() {
	if (syncTimer) {
		clearInterval(syncTimer);
		syncTimer = 0;
	}
	const spec = AUTOSYNC.find((item) => item.id === state.autoSync);
	const ms = spec?.ms || (state.autoSync === 'save' ? 5 * 60_000 : 0);
	if (!ms) return;
	syncTimer = setInterval(() => tickAutoSync(), ms);
}

function holdSync(kind) {
	editGen += 1;
	syncHolds.push({ kind, at: Date.now() });
	if (syncHolds.length > 12) syncHolds.shift();
}

function syncWaitMs(now = Date.now()) {
	return Math.max(0, syncReadyAt(now, syncHolds) - now);
}

function composing() {
	const el = document.activeElement;
	if (!el) return false;
	const tag = el.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable === true;
}

function tickAutoSync() {
	if (!hasSync() || autoSyncDelay(syncWaitMs(), state.busy, composing()) > 0) return;
	if (state.dirty) push({ quiet: true, skipHydrate: true, skipConfirm: true }).catch(() => {});
	else if (hasSync()) pull({ quiet: true, skipHydrate: true }).catch(() => {});
}

function maybeSyncSave() {
	if (state.autoSync !== 'save' || !hasSync() || !state.dirty) return;
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(flushAutoSync, Math.max(WRITE_QUIET_MS, syncWaitMs()));
}

function flushAutoSync() {
	saveTimer = 0;
	const wait = autoSyncDelay(syncWaitMs(), state.busy, composing());
	if (wait > 0) {
		saveTimer = setTimeout(flushAutoSync, wait);
		return;
	}
	if (state.autoSync === 'save' && hasSync() && state.dirty) {
		push({ quiet: true, skipHydrate: true, skipConfirm: true }).catch(() => {});
	}
}

function finishSyncPaint() {
	if (!composing()) {
		render();
		return;
	}
	const line = document.querySelector('p.status');
	if (line) line.textContent = state.status || '';
}

function applyPushed(snapshot, remote, startedAt, gen) {
	const settled = settlePushedDoc(
		snapshot,
		state.doc,
		remote,
		editGen !== gen,
		joinDocs,
		keepFreshArticles,
		startedAt,
	);
	state.doc = settled.doc;
	state.dirty = settled.dirty;
	saveSnapshot(state.doc);
	if (settled.dirty) maybeSyncSave();
}

function saveCreds(creds) {
	localStorage.setItem(CREDS_KEY, JSON.stringify(creds));
}

function signedIn() {
	return Boolean(state.account?.token || state.account?.refreshToken || state.cookieAuthed);
}

function loadLocalOwner() {
	try {
		return localStorage.getItem(LOCAL_OWNER_KEY) || '';
	} catch {
		return '';
	}
}

function saveLocalOwner(email) {
	const clean = String(email || '').trim().toLowerCase();
	if (!clean) return;
	try {
		localStorage.setItem(LOCAL_OWNER_KEY, clean);
	} catch {
		/* private mode */
	}
}

function clearLocalSnapshot() {
	audio.pause();
	try {
		readStop(true);
		pauseSavedVideo();
		videoSpeak.id = null;
		videoSpeak.title = '';
		videoSpeak.picture = '';
		videoSpeak.audioUrl = '';
		videoSpeak.muxed = false;
		videoSpeak.picked = null;
	} catch {
		/* module media players not initialized yet */
	}
	state.doc = null;
	state.dirty = false;
	state.revision = 0;
	state.hits = [];
	state.quotes = {};
	state.weather = null;
	state.chatId = null;
	state.noteId = null;
	state.showId = null;
	state.episodeId = null;
	state.articleId = null;
	state.videoId = null;
	try {
		localStorage.removeItem(SNAP_KEY);
		localStorage.removeItem(LOCAL_OWNER_KEY);
	} catch {
		/* private mode */
	}
	writeCatalog([]).catch(() => {});
}

function outgoingDoc(doc) {
	const slim = slimDoc(doc);
	return state.includeAi ? slim : stripAiCredentials(slim);
}

function hasSync() {
	return signedIn() || readyCreds(state.creds);
}

function loadSnapshot() {
	try {
		return JSON.parse(localStorage.getItem(SNAP_KEY) || 'null');
	} catch {
		return null;
	}
}

function saveSnapshot(doc) {
	return writeSnapshot(localStorage, SNAP_KEY, doc);
}

const CATALOG_DB = 'builder-launcher-web';
const CATALOG_STORE = 'podcast-catalog';

function openCatalogDb() {
	return new Promise((resolve, reject) => {
		if (typeof indexedDB === 'undefined') {
			reject(new Error('no indexedDB'));
			return;
		}
		const req = indexedDB.open(CATALOG_DB, 1);
		req.onupgradeneeded = () => {
			if (!req.result.objectStoreNames.contains(CATALOG_STORE)) req.result.createObjectStore(CATALOG_STORE);
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

async function loadCatalog() {
	try {
		const db = await openCatalogDb();
		const episodes = await new Promise((resolve, reject) => {
			const tx = db.transaction(CATALOG_STORE, 'readonly');
			const req = tx.objectStore(CATALOG_STORE).get('episodes');
			req.onsuccess = () => resolve(req.result || []);
			req.onerror = () => reject(req.error);
		});
		db.close();
		return Array.isArray(episodes) ? episodes : [];
	} catch {
		return [];
	}
}

function rememberCatalog(doc) {
	const episodes = compactCatalog(podcastsOf(doc).episodes);
	clearTimeout(catalogTimer);
	catalogTimer = setTimeout(() => {
		writeCatalog(episodes).catch(() => {});
	}, 300);
}

async function writeCatalog(episodes) {
	const db = await openCatalogDb();
	try {
		await new Promise((resolve, reject) => {
			const tx = db.transaction(CATALOG_STORE, 'readwrite');
			tx.objectStore(CATALOG_STORE).put(episodes, 'episodes');
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

function statusFromError(err) {
	if (isQuotaError(err)) return 'This browser is out of storage for the snapshot. Hard-refresh, then sync again.';
	return syncStatusFromError(err);
}

function readyCreds(creds) {
	return ready(creds.endpoint, creds.bucket, creds.accessKey, creds.secretKey, creds.encryptionKey);
}

function items() {
	return state.doc?.items || [];
}

function ensureDoc() {
	if (!state.doc) state.doc = emptyDoc();
}

function mutate(next, kind = 'write') {
	holdSync(kind);
	ensureDoc();
	const prevEpisodes = state.doc?.podcasts?.episodes;
	state.doc = { ...state.doc, ...next };
	state.dirty = true;
	saveSnapshot(state.doc);
	if (next.podcasts && next.podcasts.episodes !== prevEpisodes) rememberCatalog(state.doc);
	render();
	maybeSyncSave();
	armHabitReminders();
}

function setItems(next) {
	mutate({ items: next });
}

function setStatus(message) {
	state.status = message;
	render();
}

function noteStatus(message) {
	state.status = message;
	document.querySelectorAll('p.status').forEach((el) => {
		el.textContent = message;
	});
}

async function pull(opts = {}) {
	if (signedIn()) return pullAccount(opts);
	if (!readyCreds(state.creds)) {
		if (!opts.quiet) setStatus('Create a builder.cdr.xyz account, or set S3 fields.');
		return;
	}
	state.busy = true;
	if (!opts.quiet) setStatus('Pulling…');
	try {
		const blob = await s3Get({ ...state.creds, authToken: state.account?.token || '' });
		const plain = await decrypt(blob, state.creds.encryptionKey);
		const remote = JSON.parse(decodeUtf8(plain));
		state.doc = opts.overwrite ? remote : joinDocs(state.doc, remote);
		state.doc = restoreCatalog(state.doc, await loadCatalog());
		state.dirty = false;
		state.hits = [];
		const saved = saveSnapshot(state.doc);
		state.status = saved === false ? statusFromError({ name: 'QuotaExceededError' }) : pulledLabel(state.doc);
		if (!opts.skipHydrate) hydrateMedia().catch(() => {});
	} catch (err) {
		if (!opts.quiet) state.status = statusFromError(err);
	} finally {
		state.busy = false;
		finishSyncPaint();
	}
}

async function pullAccount(opts = {}) {
	const startedAt = Date.now();
	state.busy = true;
	if (!opts.quiet) setStatus('Syncing…');
	try {
		const remote = await apiJson('/api/vault', { token: state.account?.token || '', timeout: VAULT_TIMEOUT_MS });
		state.revision = remote.revision || 0;
		if (!remote.document && remote.revision > 0) {
			throw new Error('Could not read the account snapshot. Nothing was uploaded.');
		}
		if (state.account?.email) saveLocalOwner(state.account.email);
		state.doc = keepFreshArticles(joinDocs(state.doc, remote.document), state.doc, startedAt);
		state.doc = restoreCatalog(state.doc, await loadCatalog());
		const saved = saveSnapshot(state.doc);
		const gen = editGen;
		const needsPush = state.dirty || !remote.document;
		if (needsPush) {
			state.dirty = true;
			const pushed = await pushAccount({
				quiet: true,
				skipConfirm: true,
				skipHydrate: true,
				nested: true,
				rethrow: true,
			});
			if (!pushed) throw new Error('Could not upload merged snapshot.');
		}
		if (editGen === gen) state.dirty = false;
		else maybeSyncSave();
		state.hits = [];
		state.status = saved === false ? statusFromError({ name: 'QuotaExceededError' }) : pulledLabel(state.doc);
		if (!opts.skipHydrate) hydrateMedia().catch(() => {});
	} catch (err) {
		if (!opts.quiet) state.status = statusFromError(err);
	} finally {
		state.busy = false;
		finishSyncPaint();
	}
}

async function push(opts = {}) {
	if (signedIn()) return pushAccount(opts);
	if (!readyCreds(state.creds) || !state.doc) {
		if (!opts.quiet) setStatus('Create an account or pull a backup before pushing.');
		return;
	}
	if (
		!opts.skipConfirm &&
		!opts.quiet &&
		!window.confirm(
			'Upload this snapshot? The last successful upload wins. The phone will see these tasks, notes, stocks, podcasts, and articles on restore.',
		)
	) {
		return;
	}
	const gen = editGen;
	const startedAt = Date.now();
	const next = { ...state.doc, exportedAt: startedAt };
	state.busy = true;
	if (!opts.quiet) setStatus('Pushing…');
	try {
		const blob = await encrypt(encodeUtf8(JSON.stringify(outgoingDoc(next))), state.creds.encryptionKey);
		await s3Put({ ...state.creds, authToken: state.account?.token || '' }, blob);
		applyPushed(next, next, startedAt, gen);
		state.status = `Pushed ${new Date(state.doc.exportedAt).toLocaleString()}`;
	} catch (err) {
		if (!opts.quiet) state.status = statusFromError(err);
	} finally {
		state.busy = false;
		finishSyncPaint();
	}
}

async function pushAccount(opts = {}) {
	ensureDoc();
	const nested = Boolean(opts.nested);
	const gen = editGen;
	const startedAt = Date.now();
	const next = { ...state.doc, exportedAt: startedAt };
	if (!nested) {
		state.busy = true;
		if (!opts.quiet) setStatus('Syncing…');
	}
	try {
		const remote = await apiJson('/api/vault', {
			method: 'PUT',
			token: state.account?.token || '',
			body: { document: outgoingDoc(next) },
			timeout: VAULT_TIMEOUT_MS,
		});
		applyPushed(next, remote.document || next, startedAt, gen);
		state.revision = remote.revision || state.revision;
		if (state.account?.email) saveLocalOwner(state.account.email);
		if (!nested) state.status = `Synced ${new Date(state.doc.exportedAt).toLocaleString()}`;
		if (!opts.skipHydrate) hydrateMedia().catch(() => {});
		return true;
	} catch (err) {
		if (opts.rethrow) throw err;
		if (!opts.quiet) state.status = statusFromError(err);
		return false;
	} finally {
		if (!nested) {
			state.busy = false;
			finishSyncPaint();
		}
	}
}

function pulledLabel(doc) {
	const when = doc?.exportedAt ? new Date(doc.exportedAt).toLocaleString() : 'unknown time';
	const todos = openTodos(doc.items).length;
	const notes = notesByEdited(doc.items).length;
	const stocks = watchlist(doc).length;
	const shows = podcastsOf(doc).shows.length;
	const articles = (doc?.reads?.articles || []).length;
	return `Pulled ${when} · ${todos} tasks · ${notes} notes · ${stocks} stocks · ${shows} shows · ${articles} articles`;
}

function render() {
	const focus = document.activeElement?.classList?.contains('command-input');
	const draft = state.draft;
	const editingNote = document.activeElement?.tagName === 'TEXTAREA' ? document.activeElement : null;
	const caret = editingNote ? { start: editingNote.selectionStart, end: editingNote.selectionEnd } : null;
	const list = app.querySelector('main');
	const restore = list && listTab === state.tab ? list.scrollTop : 0;
	listScroll = restore;
	app.replaceChildren();
	if (state.tab === 'home') app.append(main(), commandDock());
	else app.append(header(), statusLine(), main(), commandDock());
	const next = app.querySelector('main');
	if (next) next.scrollTop = restore;
	listTab = state.tab;
	if (focus && !state.speedMenu) {
		const input = app.querySelector('.command-input');
		if (input) {
			input.focus({ preventScroll: true });
			input.value = draft;
		}
	}
	if (caret && state.tab === 'note' && state.noteMode === 'edit') {
		const area = app.querySelector('.note-editor textarea');
		if (area) {
			area.focus({ preventScroll: true });
			const end = area.value.length;
			area.setSelectionRange(Math.min(caret.start, end), Math.min(caret.end, end));
		}
	}
	mountSpeedMenu();
	restoreReadingPlace();
	bindReadingPlace();
}

function header() {
	const el = document.createElement('header');
	el.className = 'app-bar';
	if (state.tab === 'note' || state.tab === 'chat') el.classList.add('wide-end');
	if (state.tab === 'note') {
		el.append(button('<', () => go('notes'), 'ghost'));
		el.append(title('note'));
		el.append(
			button(state.noteMode === 'edit' ? 'view' : 'edit', () => {
				state.noteMode = state.noteMode === 'edit' ? 'view' : 'edit';
				render();
			}, 'ghost'),
		);
		return el;
	}
	if (state.tab === 'settings') {
		el.append(button('<', () => go('home'), 'ghost'));
		el.append(title('settings'));
		el.append(headerSlot());
		return el;
	}
	if (state.tab === 'chat' || state.tab === 'chats') {
		const back = state.tab === 'chats' ? () => (state.chatId ? openChat(state.chatId) : go('home')) : () => go('home');
		el.append(button('<', back, 'ghost'));
		el.append(title(state.tab === 'chats' ? 'chats' : 'chat'));
		if (state.tab === 'chat') {
			const tools = document.createElement('span');
			tools.className = 'app-bar-slot chat-tools';
			const provider = button(providerLabel(aiView().provider), () => {}, 'ghost');
			provider.title = accessLabel(aiView());
			provider.setAttribute('aria-label', 'provider');
			tools.append(provider, button('hist', () => go('chats'), 'ghost'));
			el.append(tools);
		} else {
			el.append(headerSlot());
		}
		return el;
	}
	const back = state.tab === 'show' || state.tab === 'recent' || state.tab === 'next'
		? () => go('pods')
		: state.tab === 'article'
			? () => go('read')
			: state.tab === 'video'
				? () => go('videos')
		: state.tab === 'stock'
			? () => go('stocks')
			: state.tab === 'episode'
				? () => (state.showId ? go('show') : go('pods'))
				: () => go('home');
	el.append(button('<', back, 'ghost'));
	const heading = state.tab === 'pods'
		? 'podcasts'
		: state.tab === 'read' || state.tab === 'article'
			? 'articles'
		: state.tab === 'videos' || state.tab === 'video'
			? 'videos'
		: state.tab === 'tasks'
			? 'tasks'
			: state.tab === 'stock'
				? (state.stockSymbol || 'stock')
				: state.tab === 'recent'
					? 'recent'
					: state.tab === 'next'
						? 'next'
						: state.tab;
	el.append(title(heading));
	el.append(gearButton());
	return el;
}

function headerSlot() {
	const el = document.createElement('span');
	el.className = 'app-bar-slot';
	return el;
}

function gearButton() {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'ghost gear';
	el.setAttribute('aria-label', 'settings');
	el.innerHTML = '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M7.2 1.6h3.6l.55 2.05 1.85-.5 1.8 1.8-.5 1.85 2.05.55v3.6l-2.05.55.5 1.85-1.8 1.8-1.85-.5-.55 2.05H7.2l-.55-2.05-1.85.5-1.8-1.8.5-1.85L1.6 10.8V7.2l2.05-.55-.5-1.85 1.8-1.8 1.85.5.55-2.05z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="9" cy="9" r="2.15" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
	el.addEventListener('click', () => go('settings'));
	return el;
}

function title(text) {
	const h = document.createElement('h1');
	h.className = 'screen-title';
	h.textContent = text;
	return h;
}

function statusLine(className = 'status') {
	const p = document.createElement('p');
	p.className = className;
	p.textContent = state.status;
	return p;
}

function main() {
	const el = document.createElement('main');
	if (state.tab === 'home') el.classList.add('home-main');
	if (state.tab === 'settings') el.append(settingsScreen());
	else if (state.tab === 'notes') el.append(notesScreen());
	else if (state.tab === 'note') el.append(noteScreen());
	else if (state.tab === 'stocks') el.append(stocksScreen());
	else if (state.tab === 'stock') el.append(stockDetailScreen());
	else if (state.tab === 'pods') el.append(podsScreen());
	else if (state.tab === 'recent') el.append(podcastCatalogScreen('recent'));
	else if (state.tab === 'next') el.append(podcastCatalogScreen('next'));
	else if (state.tab === 'show') el.append(showScreen());
	else if (state.tab === 'episode') el.append(episodeScreen());
	else if (state.tab === 'read') el.append(readScreen());
	else if (state.tab === 'article') el.append(articleScreen());
	else if (state.tab === 'videos') el.append(videosScreen());
	else if (state.tab === 'video') el.append(videoScreen());
	else if (state.tab === 'tasks') el.append(tasksScreen());
	else if (state.tab === 'habits') el.append(habitsScreen());
	else if (state.tab === 'help') el.append(helpScreen());
	else if (state.tab === 'weather') el.append(weatherScreen());
	else if (state.tab === 'chat') el.append(chatScreen());
	else if (state.tab === 'chats') el.append(chatHistoryScreen());
	else el.append(homeScreen());
	return el;
}

function go(tab, prompt) {
	if (state.tab === 'article' && tab !== 'article') saveReadingPlace(true);
	const changingPage = tab !== state.tab;
	state.tab = tab;
	state.hits = [];
	state.menu = null;
	state.draft = '';
	state.editTodoId = null;
	state.editHabitId = null;
	state.prompt = prompt || pagePrompt(tab);
	if (tab !== 'note') state.noteId = null;
	if (tab !== 'show' && tab !== 'episode') state.showId = tab === 'pods' ? null : state.showId;
	if (tab !== 'episode') state.episodeId = tab === 'show' ? state.episodeId : null;
	if (tab !== 'stock') {
		state.stockSymbol = tab === 'stocks' ? state.stockSymbol : null;
		state.stockScrub = null;
	}
	if (changingPage) state.speedMenu = false;
	if (tab !== 'article') state.articleId = tab === 'read' ? state.articleId : null;
	if (tab !== 'video') state.videoId = tab === 'videos' ? state.videoId : null;
	if (changingPage && (tab === 'pods' || tab === 'show')) {
		refreshPodcastFeeds({ rerender: true }).catch(() => {});
	}
	render();
}

function homeScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'home';
	const hero = document.createElement('div');
	hero.className = 'home-hero';
	const left = document.createElement('div');
	left.className = 'home-side';
	left.append(podcastMark(), weatherMark());
	const cluster = document.createElement('div');
	cluster.className = 'home-clock';
	cluster.append(analogClock(), statusLine('clock-status'));
	const right = document.createElement('div');
	right.className = 'home-side right';
	const ticker = tickerMark();
	if (ticker) right.append(ticker);
	right.append(gearButton());
	hero.append(left, cluster, right);
	wrap.append(hero);
	if (!state.menu) {
		const swipe = document.createElement('div');
		swipe.className = 'home-swipe';
		let startX = 0;
		swipe.addEventListener('pointerdown', (event) => {
			startX = event.clientX;
		});
		swipe.addEventListener('pointerup', (event) => {
			const next = pageAfterSwipe(state.homePane || 0, event.clientX - startX, 48);
			if (next === state.homePane) return;
			state.homePane = next;
			render();
		});
		const todos = document.createElement('div');
		todos.className = 'home-todos';
		if (state.homePane === 1) {
			const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
			const now = Date.now();
			const rows = (state.doc?.habits || [])
				.map((habit) => ({ habit, slot: openSlot(habit, now, zone) }))
				.filter((row) => row.slot != null)
				.sort((a, b) => Number(isDone(state.doc.habitMarks, a.habit.id, a.slot)) - Number(isDone(state.doc.habitMarks, b.habit.id, b.slot)))
				.slice(0, 3);
			if (!rows.length) todos.append(empty('No habits yet.'));
			for (const row of rows) todos.append(habitRow(row.habit, row.slot, false));
		} else {
			for (const item of displayOpenTodos(items(), pendingComplete).slice(0, 3)) {
				todos.append(todoRow(item, item.completedAt != null, false));
			}
		}
		swipe.append(todos);
		wrap.append(swipe);
		const more = button(state.homePane === 1 ? '… more habits >' : '… more tasks >', () => go(state.homePane === 1 ? 'habits' : 'tasks'), 'more-link');
		wrap.append(more);
	}
	return wrap;
}

function podcastMark() {
	const article = readSpeak.playing && readSpeak.article ? readSpeak.article : null;
	const playing = article ? true : Boolean(audio.src) && !audio.paused;
	const loaded = article ? true : Boolean(state.episodeId && audio.src);
	const pausedFor = article ? null : (state.pausedAt ? Date.now() - state.pausedAt : null);
	const mark = homePodcastMark(playing, loaded, pausedFor, HOME_MARK_IDLE_MS);
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'home-mark podcast-mark';
	btn.title = mark === 'PAUSE' ? 'pause' : mark === 'PLAY' ? 'play' : 'podcasts';
	btn.setAttribute('aria-label', btn.title);
	btn.innerHTML = podcastMarkSvg(mark);
	btn.addEventListener('click', () => {
		if (article && mark !== 'HEADPHONES') {
			readToggle(article);
			return;
		}
		if (mark === 'HEADPHONES') go('pods');
		else if (state.episodeId) {
			const ep = podcastsOf(state.doc).episodes.find((row) => row.id === state.episodeId);
			if (ep) togglePlay(ep);
			else go('pods');
		} else go('pods');
	});
	return btn;
}

function weatherMark() {
	const snap = state.weather?.current;
	if (!snap) return document.createElement('div');
	const units = weatherUnits();
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'home-mark weather-mark';
	const kind = kindOfCode(snap.code);
	const icon = document.createElement('span');
	icon.className = 'weather-glyph';
	icon.innerHTML = weatherGlyphSvg(kind, snap.isDay);
	const temp = document.createElement('div');
	temp.textContent = homeTemperature(snap.temperatureC, units);
	btn.append(icon, temp);
	btn.title = `${homeTemperature(snap.temperatureC, units)} ${weatherLabel(snap.code)}`;
	btn.setAttribute('aria-label', btn.title);
	btn.addEventListener('click', () => go('weather'));
	return btn;
}

function tickerMark() {
	const list = watchlist(state.doc);
	if (!list.length) return null;
	const item = list[state.tickerAt % list.length];
	const live = state.quotes[String(item.symbol).toUpperCase()];
	const pct = live?.changePercent ?? item.changePercent;
	const wrap = document.createElement('button');
	wrap.type = 'button';
	wrap.className = 'home-mark ticker-mark';
	const name = document.createElement('div');
	name.textContent = item.symbol;
	const change = document.createElement('div');
	change.className = `pct${pct == null ? '' : pct >= 0 ? ' up' : ' down'}`;
	change.textContent = formatPercent(pct) || '—';
	wrap.append(name, change);
	wrap.addEventListener('click', () => go('stocks'));
	return wrap;
}

function analogClock() {
	const now = new Date();
	const wrap = document.createElement('div');
	wrap.className = 'clock';
	wrap.addEventListener('click', () => go('help'));
	const h = now.getHours() % 12;
	const m = now.getMinutes();
	const s = now.getSeconds();
	const hour = (h + m / 60) * 30;
	const minute = (m + s / 60) * 6;
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('class', 'clock-face');
	svg.setAttribute('viewBox', '0 0 100 100');
	svg.innerHTML = `
		<circle cx="50" cy="50" r="46" fill="none" stroke="#2a2a2a" stroke-width="2"/>
		<circle cx="50" cy="50" r="2.5" fill="#b7c9a8"/>
		<line x1="50" y1="50" x2="50" y2="28" stroke="#e8e4d9" stroke-width="3" stroke-linecap="round" transform="rotate(${hour} 50 50)"/>
		<line x1="50" y1="50" x2="50" y2="18" stroke="#b7c9a8" stroke-width="2" stroke-linecap="round" transform="rotate(${minute} 50 50)"/>
	`;
	const time = document.createElement('div');
	time.className = 'clock-time';
	time.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	const date = document.createElement('div');
	date.className = 'clock-date';
	date.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
	wrap.append(svg, time, date);
	return wrap;
}

function helpScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'help';
	const pre = document.createElement('pre');
	pre.textContent = [
		'-  todo',
		'+  note',
		'$  stock',
		'?  ask AI',
		'/  slash (notes stocks podcasts articles videos weather settings tasks pull push)',
		'',
		'Tap the prompt glyph for the prefix menu.',
		'Back on home resets to -.',
		'On podcasts, > searches shows.',
		'On articles, > takes a URL. 1 opens the first article.',
	].join('\n');
	wrap.append(pre);
	return wrap;
}

function commandDock() {
	const dock = document.createElement('div');
	dock.className = 'command-dock';
	if (state.menu === 'prefix') dock.append(prefixMenu());
	else if (state.menu === 'slash') dock.append(slashMenu());
	dock.append(commandBar());
	return dock;
}

function prefixMenu() {
	const list = document.createElement('div');
	list.className = 'command-list';
	for (const row of webPrefixes()) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'row';
		const mark = document.createElement('span');
		mark.className = 'mark';
		mark.textContent = row.glyph;
		const body = document.createElement('span');
		body.className = 'body';
		body.textContent = row.label;
		btn.append(mark, body);
		btn.addEventListener('click', () => pickPrefix(row.glyph));
		list.append(btn);
	}
	return list;
}

function slashMenu() {
	const list = document.createElement('div');
	list.className = 'command-list';
	for (const row of slashMatches(state.draft)) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'row';
		const mark = document.createElement('span');
		mark.className = 'mark';
		mark.textContent = '/';
		const body = document.createElement('span');
		body.className = 'body';
		body.textContent = `${row.name}  ${row.label}`;
		btn.append(mark, body);
		btn.addEventListener('click', () => runSlash(row.name));
		list.append(btn);
	}
	return list;
}

function commandBar() {
	const form = document.createElement('form');
	form.className = 'command-bar';
	const glyph = document.createElement('button');
	glyph.type = 'button';
	glyph.className = 'prompt-glyph';
	glyph.textContent = state.prompt;
	glyph.addEventListener('click', () => {
		if (state.tab === 'home' && isModePrompt(state.prompt) && state.prompt !== DEFAULT_PROMPT && !state.draft) {
			state.prompt = DEFAULT_PROMPT;
			state.menu = null;
			render();
			return;
		}
		state.menu = state.menu === 'prefix' ? null : 'prefix';
		render();
	});
	const input = document.createElement('input');
	input.className = 'command-input';
	input.value = state.draft;
	input.autocomplete = 'off';
	input.autocapitalize = state.prompt === '$' ? 'off' : 'sentences';
	input.spellcheck = state.prompt === '-' || state.prompt === '+';
	input.enterKeyHint = promptEnterHint();
	input.addEventListener('input', () => {
		const next = typeMode(state.prompt, input.value);
		const promptChanged = next.prompt !== state.prompt;
		state.prompt = next.prompt;
		state.draft = next.input;
		if (next.prompt === '/') state.menu = 'slash';
		else if (state.menu === 'slash') state.menu = null;
		if (promptChanged || next.prompt === '/') render();
	});
	input.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter' || event.isComposing) return;
		event.preventDefault();
		submitCommand();
	});
	const submit = document.createElement('button');
	submit.type = 'submit';
	submit.className = 'command-submit';
	submit.setAttribute('aria-label', commandSubmitKind(state.prompt) === 'check' ? 'save task' : 'run command');
	submit.append(commandSubmitIcon(commandSubmitKind(state.prompt)));
	form.append(glyph, input, submit);
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		submitCommand();
	});
	return form;
}

function pickPrefix(glyph) {
	state.prompt = glyph;
	state.draft = '';
	state.menu = glyph === '/' ? 'slash' : null;
	render();
}

function submitCommand() {
	const live = app.querySelector('.command-input');
	if (live) {
		const next = typeMode(state.prompt, live.value);
		state.prompt = next.prompt;
		state.draft = next.input;
	}
	const text = state.draft.trim();
	const prompt = state.prompt;
	if (prompt === '-') {
		if (!text) return;
		if (state.tab === 'habits') {
			const draft = parseHabit(text);
			if (!draft) {
				setStatus(HABIT_HINT);
				return;
			}
			const editing = state.editHabitId;
			state.draft = '';
			state.editHabitId = null;
			if (editing) updateHabit(editing, draft);
			else addHabit(draft);
			return;
		}
		const editing = state.editTodoId;
		state.draft = '';
		state.editTodoId = null;
		if (editing) updateTodoText(editing, text);
		else addItem('todo', text);
		return;
	}
	if (prompt === '+') {
		if (!text) {
			go('notes', '+');
			return;
		}
		state.draft = '';
		addNote(text);
		return;
	}
	if (prompt === '$') {
		if (!text) {
			go('stocks', '$');
			return;
		}
		searchOrAddStock(text);
		state.draft = '';
		return;
	}
	if (prompt === '/') {
		runSlash(text);
		return;
	}
	if (prompt === '?') {
		const question = questionFromInput(text);
		if (!question) return;
		if (state.tab !== 'chat') state.chatId = null;
		askAi(question);
		return;
	}
	if (prompt === '@' || prompt === '#') {
		setStatus('Use the Android app for text and calls.');
		return;
	}
	if (!text) return;
	const page = builtinPage(text);
	if (page === 'pull') {
		state.draft = '';
		pull();
		return;
	}
	if (page === 'push') {
		state.draft = '';
		push();
		return;
	}
	if (page === 'help') {
		go('help');
		return;
	}
	if (page) {
		go(page);
		return;
	}
	if (state.tab === 'pods') {
		searchOrSubscribe(text);
		state.draft = '';
		return;
	}
	if (state.tab === 'read' || state.tab === 'article') {
		submitRead(text);
		return;
	}
	if (state.tab === 'videos' || state.tab === 'video') {
		submitVideo(text);
		return;
	}
	setStatus('Unknown command. Type /help.');
}

function runSlash(name) {
	const hit = slashResolve(name) || builtinPage(name);
	const key = hit?.name || hit;
	state.draft = '';
	state.menu = null;
	if (key === 'pull') {
		state.prompt = DEFAULT_PROMPT;
		pull();
		return;
	}
	if (key === 'push') {
		state.prompt = DEFAULT_PROMPT;
		push();
		return;
	}
	if (key === 'help') {
		go('help');
		return;
	}
	if (key === 'home') {
		go('home');
		return;
	}
	if (key === 'notes') {
		go('notes');
		return;
	}
	if (key === 'podcasts') {
		go('pods');
		return;
	}
	if (key === 'articles') {
		go('read');
		return;
	}
	if (key === 'videos' || key === 'video') {
		go('videos');
		return;
	}
	if (key === 'settings') {
		go('settings');
		return;
	}
	if (key === 'stocks') {
		go('stocks');
		return;
	}
	if (key === 'tasks') {
		go('tasks');
		return;
	}
	if (key === 'habits') {
		go('habits');
		return;
	}
	if (key === 'weather') {
		go('weather');
		return;
	}
	setStatus('Unknown slash command.');
}

function habitsScreen() {
	const wrap = document.createElement('div');
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const now = Date.now();
	const habits = state.doc?.habits || [];
	const marks = state.doc?.habitMarks || [];
	const stats = habitGraph(habits, marks, recentDayStarts(now, 14, zone), zone);
	const today = stats[stats.length - 1];
	const chart = document.createElement('div');
	chart.className = 'habit-chart';
	chart.setAttribute('aria-label', today ? `habits chart ${dayLabel(today)}` : 'habits chart');
	const max = Math.max(1, ...stats.map((stat) => stat.completed));
	for (const stat of stats) {
		const bar = document.createElement('span');
		bar.style.height = `${(stat.completed / max) * 100}%`;
		chart.append(bar);
	}
	wrap.append(chart);
	if (today) wrap.append(section(dayLabel(today)));
	wrap.append(habitReminderControls());
	if (!habits.length) {
		wrap.append(empty('No habits yet.'));
		wrap.append(empty(HABIT_HINT));
		return wrap;
	}
	for (const habit of habits) wrap.append(habitRow(habit, openSlot(habit, now, zone), true));
	return wrap;
}

function habitRow(habit, slot, details) {
	const done = slot != null && isDone(state.doc?.habitMarks, habit.id, slot);
	const row = document.createElement('div');
	row.className = `row${done ? ' done' : ''}`;
	const body = document.createElement('button');
	body.type = 'button';
	body.className = 'body todo-text';
	body.textContent = habit.name;
	const sub = document.createElement('span');
	sub.className = 'sub';
	sub.textContent = scheduleLabel(habit);
	body.append(document.createElement('br'), sub);
	const check = () => {
		if (slot == null) return;
		mutate({ habitMarks: toggleMark(state.doc.habitMarks, habit.id, slot, Date.now()) });
	};
	row.append(taskCheckButton(done, check));
	if (details) {
		body.addEventListener('click', () => beginHabitEdit(habit));
	} else {
		body.addEventListener('click', check);
	}
	row.append(body);
	if (details) row.append(button('×', () => removeHabit(habit.id), 'ghost'));
	return row;
}

function habitReminderControls() {
	const settings = state.doc?.settings || {};
	const on = habitRemindersOn(settings);
	const sound = habitSoundName(settings);
	const wrap = document.createElement('div');
	const reminders = document.createElement('div');
	reminders.className = 'actions';
	reminders.append(section('alarms'));
	reminders.append(button('on', () => setHabitSettings({ habitReminders: true }), on ? 'primary' : 'ghost'));
	reminders.append(button('off', () => setHabitSettings({ habitReminders: false }), on ? 'ghost' : 'primary'));
	const tones = document.createElement('div');
	tones.className = 'actions';
	tones.append(section('tone'));
	for (const name of HABIT_SOUNDS) {
		tones.append(
			button(name.toLowerCase(), () => {
				setHabitSettings({ habitSound: name });
				previewHabitSound(name);
			}, sound === name ? 'primary' : 'ghost'),
		);
	}
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = on
		? `A reminder plays ${sound.toLowerCase()} when a slot is due.`
		: 'Habits stay on the list. No reminder.';
	wrap.append(reminders, tones, hint);
	return wrap;
}

function setHabitSettings(next) {
	ensureDoc();
	mutate({ settings: { ...(state.doc.settings || {}), ...next } });
}

function previewHabitSound(name) {
	const freq = { PULSE: 440, CHIME: 880, BELL: 660, ORTHODOX: 330, HUM: 220 }[name];
	if (!freq || typeof AudioContext === 'undefined') return;
	const audio = new AudioContext();
	const osc = audio.createOscillator();
	const gain = audio.createGain();
	osc.frequency.value = freq;
	osc.type = name === 'HUM' ? 'sine' : name === 'BELL' ? 'triangle' : 'square';
	gain.gain.setValueAtTime(0.04, audio.currentTime);
	osc.connect(gain).connect(audio.destination);
	osc.start();
	osc.stop(audio.currentTime + 0.22);
	osc.onended = () => audio.close();
}

function beginHabitEdit(habit) {
	state.editHabitId = habit.id;
	state.tab = 'habits';
	state.prompt = '-';
	state.draft = habitPhrase(habit);
	state.menu = null;
	render();
	app.querySelector('.command-input')?.focus({ preventScroll: true });
}

function updateHabit(id, draft) {
	const now = Date.now();
	mutate({
		habits: (state.doc.habits || []).map((habit) => (habit.id === id ? applyHabitEdit(habit, draft, now) : habit)),
	});
}

function addHabit(draft) {
	const now = Date.now();
	const habit = { id: newId(now), ...draft, createdAt: now, updatedAt: now, enabled: true };
	mutate({
		habits: [habit, ...(state.doc.habits || [])],
		deletedHabitIds: (state.doc.deletedHabitIds || []).filter((id) => id !== habit.id),
	});
	if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
		Notification.requestPermission().catch(() => {});
	}
}

function removeHabit(id) {
	if (state.editHabitId === id) state.editHabitId = null;
	mutate({
		habits: (state.doc.habits || []).filter((habit) => habit.id !== id),
		habitMarks: (state.doc.habitMarks || []).filter((mark) => mark.habitId !== id),
		deletedHabitIds: [...new Set([...(state.doc.deletedHabitIds || []), id])],
	});
}

const remindedHabits = new Set();
let habitTimer = 0;
function armHabitReminders() {
	clearTimeout(habitTimer);
	if (!state.doc || !habitRemindersOn(state.doc.settings)) return;
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const now = Date.now();
	const due = dueReminder(state.doc.habits, state.doc.habitMarks, now, remindedHabits, zone);
	if (due && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
		remindedHabits.add(`${due.habitId}:${due.slotAt}`);
		const habit = (state.doc.habits || []).find((item) => item.id === due.habitId);
		new Notification(due.name, { body: habit ? scheduleLabel(habit) : 'due' });
		previewHabitSound(habitSoundName(state.doc.settings));
	}
	const next = nextReminderAt(state.doc.habits, state.doc.habitMarks, now, zone);
	if (next == null) return;
	habitTimer = setTimeout(armHabitReminders, Math.max(1000, Math.min(next - now, 60_000)));
}

function tasksScreen() {
	const wrap = document.createElement('div');
	const open = displayOpenTodos(items(), pendingComplete);
	const done = displayDoneTodos(items(), pendingComplete);
	const movable = open.filter((item) => item.completedAt == null);
	if (!open.length && !done.length) wrap.append(empty('No tasks yet. Pull from S3 or type -buy milk.'));
	for (const item of open) {
		const row = todoRow(item, item.completedAt != null, true, { settled: false });
		if (item.completedAt == null && movable.length > 1) {
			const index = movable.findIndex((rowItem) => rowItem.id === item.id);
			row.append(taskMoveButtons(item.id, index, movable.length));
			attachTaskDrag(row, item.id);
		}
		wrap.append(row);
	}
	if (done.length) {
		wrap.append(section('done'));
		for (const item of done) wrap.append(todoRow(item, true, true, { settled: true }));
	}
	return wrap;
}

function todoRow(item, done, details, opts = {}) {
	const row = document.createElement('div');
	row.className = `row${done ? ' done' : ''}`;
	row.dataset.todoId = item.id;
	if (leavingComplete.has(item.id)) row.classList.add('task-leaving');
	if (enteringComplete.has(item.id)) row.classList.add('task-enter');
	const body = document.createElement('button');
	body.type = 'button';
	body.className = 'body todo-text';
	body.textContent = item.text;
	noFocusScroll(body);
	const settled = Boolean(opts.settled);
	if (details) {
		row.append(taskCheckButton(done, () => toggleTodo(item.id)));
		if (done) {
			body.addEventListener('click', () => toggleTodo(item.id));
		} else {
			body.addEventListener('click', (event) => {
				if (suppressTodoEdit) {
					suppressTodoEdit = false;
					event.preventDefault();
					event.stopPropagation();
					return;
				}
				state.editTodoId = item.id;
				state.tab = 'tasks';
				state.prompt = '-';
				state.draft = item.text;
				state.menu = null;
				render();
				app.querySelector('.command-input')?.focus({ preventScroll: true });
			});
		}
	} else {
		body.addEventListener('click', () => toggleTodo(item.id));
	}
	row.append(body);
	if (details && settled && done) {
		row.append(iconButton('delete task', 'M5 5l8 8M13 5L5 13', () => removeItem(item.id)));
	}
	return row;
}

let suppressTodoEdit = false;

function moveTodo(id, delta) {
	const open = openTodos(items());
	const from = open.findIndex((item) => item.id === id);
	if (from < 0) return;
	const to = from + delta;
	if (to < 0 || to >= open.length) return;
	holdSync('order');
	setItems(moveOpenItems(items(), from, to));
}

function taskMoveButtons(id, index, count) {
	const box = document.createElement('div');
	box.className = 'task-move';
	box.append(
		iconButton('move task up', 'M5 11.5L9 6.5l4 5', () => moveTodo(id, -1), index === 0),
		iconButton('move task down', 'M5 6.5L9 11.5l4-5', () => moveTodo(id, 1), index === count - 1),
	);
	return box;
}

function attachTaskDrag(row, id) {
	let timer = 0;
	let pointerId = null;
	let startY = 0;
	let startX = 0;
	let dragging = false;
	let origin = 0;
	let lastTo = 0;
	let rowH = 0;
	const clear = () => window.clearTimeout(timer);
	row.addEventListener('pointerdown', (event) => {
		if (event.button != null && event.button !== 0) return;
		if (event.target.closest('.task-check, .task-move')) return;
		pointerId = event.pointerId;
		startY = event.clientY;
		startX = event.clientX;
		origin = openTodos(items()).findIndex((item) => item.id === id);
		lastTo = origin;
		dragging = false;
		clear();
		timer = window.setTimeout(() => {
			if (origin < 0) return;
			dragging = true;
			suppressTodoEdit = true;
			row.classList.add('task-dragging');
			row.setPointerCapture(pointerId);
			const box = row.getBoundingClientRect();
			rowH = box.height + 6;
			const scroller = row.closest('main');
			if (scroller) scroller.style.overflow = 'hidden';
		}, 320);
	});
	row.addEventListener(
		'pointermove',
		(event) => {
			if (event.pointerId !== pointerId) return;
			const dy = event.clientY - startY;
			const dx = event.clientX - startX;
			if (!dragging) {
				if (Math.hypot(dx, dy) > 8) clear();
				return;
			}
			event.preventDefault();
			row.style.transform = `translateY(${dy}px)`;
			const count = openTodos(items()).length;
			const shift = rowH > 1 ? Math.round(dy / rowH) : 0;
			lastTo = Math.max(0, Math.min(count - 1, origin + shift));
		},
		{ passive: false },
	);
	const finish = (event) => {
		if (event.pointerId !== pointerId) return;
		clear();
		pointerId = null;
		const scroller = row.closest('main');
		if (scroller) scroller.style.overflow = '';
		if (!dragging) return;
		dragging = false;
		row.classList.remove('task-dragging');
		row.style.transform = '';
		suppressTodoEdit = true;
		window.setTimeout(() => {
			suppressTodoEdit = false;
		}, 0);
		if (lastTo !== origin) moveTodo(id, lastTo - origin);
	};
	row.addEventListener('pointerup', finish);
	row.addEventListener('pointercancel', finish);
}

function taskCheckButton(done, onClick) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'ghost row-icon task-check';
	el.setAttribute('aria-label', done ? 'reopen task' : 'complete task');
	const mark = done
		? '<path d="M6 9.2l2 2.2 4.2-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
		: '';
	el.innerHTML = `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d="M4 4h10v10H4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>${mark}</svg>`;
	noFocusScroll(el);
	el.addEventListener('click', (event) => {
		event.stopPropagation();
		onClick();
	});
	return el;
}

function noFocusScroll(el) {
	el.addEventListener('pointerdown', (event) => event.preventDefault());
}

function notesScreen() {
	const wrap = document.createElement('div');
	const notes = notesByEdited(items());
	if (!notes.length) wrap.append(empty('No notes yet. Pull from S3 or type +.'));
	for (const item of notes) {
		const when = item.updatedAt || item.createdAt;
		wrap.append(
			listRow({
				title: noteTitle(item.text),
				subtitle: when ? new Date(when).toLocaleDateString() : '',
				onClick: () => {
					state.tab = 'note';
					state.noteId = item.id;
					state.noteMode = 'view';
					render();
				},
			}),
		);
	}
	return wrap;
}

function noteScreen() {
	const item = items().find((entry) => entry.id === state.noteId);
	const wrap = document.createElement('div');
	wrap.className = 'note-editor';
	if (!item) {
		wrap.append(empty('Note missing.'));
		return wrap;
	}
	if (state.noteMode === 'view') {
		const preview = document.createElement('div');
		preview.className = 'note-preview';
		preview.innerHTML = renderMarkdown(item.text);
		wrap.append(preview);
		return wrap;
	}
	const area = document.createElement('textarea');
	area.value = item.text;
	area.addEventListener('input', () => updateNote(item.id, area.value));
	wrap.append(area);
	return wrap;
}

function stocksScreen() {
	const wrap = document.createElement('div');
	const list = watchlist(state.doc);
	if (!list.length && !state.hits.length) wrap.append(empty('No tickers yet. Pull from S3 or type $AAPL.'));
	for (const item of list) {
		const live = state.quotes[String(item.symbol).toUpperCase()];
		const price = live?.price ?? item.price;
		const pct = live?.changePercent ?? item.changePercent;
		wrap.append(
			listRow({
				title: item.symbol,
				subtitle: item.name || '',
				trail: stockTrail(
					formatPrice(price, live?.currency || item.currency),
					formatPercent(pct),
					pct == null ? 'meta' : pct >= 0 ? 'meta up' : 'meta down',
				),
				onClick: () => openStock(item.symbol),
				onContextMenu: () => {
					const sym = String(item.symbol || '').toUpperCase();
					const deletedWatchAt = { ...(state.doc?.deletedWatchAt || {}), [sym]: Date.now() };
					mutate({ watchlist: removeTicker(watchlist(state.doc), item.symbol), deletedWatchAt });
				},
			}),
		);
	}
	for (const hit of state.hits) {
		wrap.append(
			listRow({
				title: hit.symbol,
				subtitle: hit.name,
				meta: hit.exchange || 'add',
				onClick: () => addStock(hit),
			}),
		);
	}
	return wrap;
}

function podsScreen() {
	const wrap = document.createElement('div');
	const now = nowPlayingBar();
	if (now) wrap.append(now);
	const bag = podcastsOf(state.doc);
	if (state.hits.length) {
		wrap.append(section('search'));
		for (const hit of state.hits) wrap.append(podcastHitRow(hit));
	}
	const articles = readsOf(state.doc).articles;
	if (articles.length && !state.hits.length) {
		wrap.append(showRow({ feedUrl: 'saved-articles', title: 'Saved Articles', author: `${articles.length} saved` }));
	}
	const videos = videosOf(state.doc).videos;
	if (videos.length && !state.hits.length) {
		wrap.append(showRow({ feedUrl: 'saved-videos', title: 'Saved Videos', author: `${videos.length} saved` }));
	}
	const rows = homeRows(bag.shows, bag.episodes, bag.progress, playingId());
	if (!rows.length && !state.hits.length && !articles.length && !videos.length) {
		wrap.append(empty('No shows yet. Pull from S3, search a name, or paste an RSS / OPML URL.'));
	}
	for (const row of rows) {
		if (row.kind === 'header') {
			wrap.append(section(row.title));
			continue;
		}
		if (row.kind === 'more') {
			wrap.append(button(row.label, () => go(row.label.includes('recent') ? 'recent' : 'next'), 'more-link'));
			continue;
		}
		if (row.kind === 'subscription') {
			wrap.append(showRow(row.show));
			continue;
		}
		wrap.append(episodeRow(row.episode, row.show, row.progress, { download: true, dismiss: true }));
	}
	return wrap;
}

function podcastCatalogScreen(kind) {
	const wrap = document.createElement('div');
	const bag = podcastsOf(state.doc);
	const byId = progressMap(bag.progress);
	const episodes = kind === 'recent'
		? recentEpisodes(bag.shows, bag.episodes, bag.progress)
		: catalogEpisodes(bag.shows, bag.episodes);
	const shows = new Map((bag.shows || []).map((show) => [feedKey(show.feedUrl), show]));
	if (!episodes.length) wrap.append(empty(kind === 'recent' ? 'No recent episodes.' : 'No episodes yet.'));
	appendWindow(wrap, episodes, (episode) => {
		const progress = byId.get(episode.id);
		const plus = kind === 'next' && !inRecent(progress)
			? button('+', () => saveEpisodeToRecent(episode), 'ghost')
			: null;
		if (plus) {
			plus.setAttribute('aria-label', 'add to recent');
			plus.addEventListener('click', (event) => event.stopPropagation());
		}
		return listRow({
			title: episode.title,
			subtitle: shows.get(feedKey(episode.showId))?.title || '',
			trail: episodeActions(episode, progress, {
				download: kind === 'recent',
				plus,
				dismiss: true,
			}),
			dim: finished(progress) || skipped(progress),
			onClick: () => {
				state.tab = 'episode';
				state.showId = episode.showId;
				state.episodeId = episode.id;
				render();
			},
		});
	});
	return wrap;
}

function appendWindow(wrap, rows, renderRow) {
	if (!rows.length) return;
	const page = 40;
	const need = Math.max(page, Math.ceil((listScroll + 1400) / 72));
	let shown = 0;
	const sentinel = document.createElement('div');
	sentinel.className = 'list-sentinel';
	const fill = (count) => {
		const batch = rows.slice(shown, shown + count);
		for (const row of batch) wrap.insertBefore(renderRow(row), sentinel);
		shown += batch.length;
		if (shown >= rows.length) sentinel.remove();
	};
	wrap.append(sentinel);
	fill(need);
	if (shown >= rows.length || typeof IntersectionObserver !== 'function') return;
	const io = new IntersectionObserver((entries) => {
		if (entries.some((entry) => entry.isIntersecting)) fill(page);
	}, { root: wrap.closest('main'), rootMargin: '640px' });
	io.observe(sentinel);
}

function dismissEpisode(episode, restore = false) {
	const bag = podcastsOf(state.doc);
	const prev = progressMap(bag.progress).get(episode.id);
	const next = progressAfterSkip(prev, episode.id, episode.durationMs || 0, Date.now(), !restore);
	if (!restore && state.episodeId === episode.id) {
		audio.pause();
		state.episodeId = null;
		if (playbackOwner === 'podcast' && navigator.mediaSession) navigator.mediaSession.playbackState = 'paused';
	}
	mutate({ podcasts: { ...bag, progress: upsertProgress(bag.progress, next) } });
}

function episodeActions(episode, progress, { download = false, plus = null, dismiss = false } = {}) {
	const trail = document.createElement('span');
	trail.className = 'trail episode-actions';
	const icons = document.createElement('span');
	icons.className = 'episode-icons';
	if (download && episode.enclosureUrl) {
		icons.append(iconButton('download', 'M9 3v7M6.2 7.2 9 10l2.8-2.8M4 12.2V15h10v-2.8', () => downloadEpisode(episode)));
	}
	if (plus) icons.append(plus);
	if (dismiss) {
		const gone = skipped(progress);
		icons.append(iconButton(
			gone ? 'restore episode' : 'dismiss episode',
			'M5 5l8 8M13 5L5 13',
			() => dismissEpisode(episode, gone),
		));
	}
	if (!icons.childElementCount) return null;
	trail.append(icons);
	return trail;
}

function saveEpisodeToRecent(episode) {
	const bag = podcastsOf(state.doc);
	const prev = progressMap(bag.progress).get(episode.id);
	const next = savedProgress(prev, episode.id, episode.durationMs || 0, Date.now());
	mutate({ podcasts: { ...bag, progress: upsertProgress(bag.progress, next) } });
}

function downloadEpisode(episode) {
	const url = episode.enclosureUrl;
	if (!url) return;
	const link = document.createElement('a');
	link.href = url;
	link.download = '';
	link.rel = 'noopener';
	link.target = '_blank';
	document.body.append(link);
	link.click();
	link.remove();
}

function showScreen() {
	const wrap = document.createElement('div');
	const bag = podcastsOf(state.doc);
	const show = bag.shows.find((item) => feedKey(item.feedUrl) === feedKey(state.showId));
	if (!show) {
		wrap.append(empty('Show missing.'));
		return wrap;
	}
	wrap.append(section(show.title));
	const byId = progressMap(bag.progress);
	const newest = show.episodeOrder !== 'OLDEST';
	const targetKey = feedKey(show.feedUrl);
	const list = bag.episodes
		.filter((item) => feedKey(item.showId) === targetKey)
		.sort((a, b) => (newest ? (b.pubDate || 0) - (a.pubDate || 0) : (a.pubDate || 0) - (b.pubDate || 0)));
	if (!list.length) {
		const failed = feedFailed.has(targetKey);
		wrap.append(empty(
			!feedInFlight && failed
				? 'Could not refresh this feed. Leave and reopen the show to retry.'
				: 'No episodes yet.',
		));
	}
	appendWindow(wrap, list, (episode) => episodeRow(episode, show, byId.get(episode.id), { download: true, dismiss: true }));
	return wrap;
}

function episodeScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'player';
	const bag = podcastsOf(state.doc);
	const episode = bag.episodes.find((item) => item.id === state.episodeId);
	if (!episode) {
		wrap.append(empty('Episode missing.'));
		return wrap;
	}
	const show = bag.shows.find((item) => feedKey(item.feedUrl) === feedKey(episode.showId));
	const showLine = document.createElement('p');
	showLine.className = 'hint';
	showLine.textContent = show?.title || '';
	const h = document.createElement('h2');
	h.textContent = episode.title;
	wrap.append(showLine, h);
	if (episode.enclosureUrl) {
		loadPodcastEpisode(episode, bag);
		const durMs = playerDurationMs(episode);
		const savedPos = progressMap(bag.progress).get(episode.id)?.positionMs || 0;
		const posMs = audio.readyState >= 1 ? audio.currentTime * 1000 : savedPos;
		const posRow = document.createElement('div');
		posRow.className = 'player-meta';
		const pos = document.createElement('p');
		pos.className = 'hint';
		pos.id = 'play-pos';
		pos.textContent = formatPosition(posMs, durMs);
		const speedWrap = document.createElement('div');
		speedWrap.className = 'speed-wrap';
		const speedTrigger = button(formatSpeed(state.speed), () => {
			state.speedMenu = !state.speedMenu;
			render();
		}, 'ghost speed-trigger');
		speedTrigger.setAttribute('aria-label', `playback speed ${formatSpeed(state.speed)}`);
		speedTrigger.setAttribute('aria-haspopup', 'listbox');
		speedTrigger.setAttribute('aria-expanded', state.speedMenu ? 'true' : 'false');
		speedTrigger.setAttribute('aria-controls', 'speed-menu');
		speedWrap.append(speedTrigger);
		posRow.append(pos, speedWrap);
		const scrub = document.createElement('div');
		scrub.className = 'scrub';
		scrub.id = 'play-scrub';
		const fill = document.createElement('div');
		fill.className = 'scrub-fill';
		fill.id = 'play-scrub-fill';
		const knob = document.createElement('div');
		knob.className = 'scrub-knob';
		knob.id = 'play-scrub-knob';
		scrub.append(fill, knob);
		bindScrub(scrub, (t) => seekTo(t * durMs));
		setScrub(durMs ? posMs / durMs : 0, fill, knob);
		const controls = document.createElement('div');
		controls.className = 'player-controls';
		controls.append(
			button('−15', () => skipBy(-15_000), 'ghost'),
			playPauseButton(audio.paused, () => togglePlay(episode)),
			button('+15', () => skipBy(15_000), 'ghost'),
		);
		wrap.append(posRow, scrub, controls);
	} else {
		wrap.append(empty('No audio URL in this episode.'));
	}
	if (episode.description) {
		const notes = document.createElement('div');
		notes.className = 'note-preview';
		const plain = decodeHtml(episode.description.replace(/<[^>]+>/g, ''));
		notes.append(notesWithTimestamps(plain));
		wrap.append(section('Show notes'), notes);
	}
	return wrap;
}

function settingsScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	wrap.append(accountCard(), autoSyncCard(), weatherCard(), includeAiCard(), aiAccessCard(), s3Card());
	const note = document.createElement('p');
	note.className = 'footer-note';
	note.innerHTML = `Preferred: a <strong>builder.cdr.xyz</strong> account. Sign-in merges local data when anonymous or signing back into the same account, and wipes local data when signing out or switching accounts. Opt in below so the phone includes the API key and OAuth tokens for ?. S3 is optional. <a href="${DOCS}">Manual</a>. Built by <a href="https://cdr.xyz">Cedar Labs</a>.`;
	wrap.append(note);
	return wrap;
}

function accountCard() {
	const form = document.createElement('form');
	form.className = 'settings';
	form.id = 'builder-account-form';
	form.method = 'post';
	form.action = '/api/auth/login';
	form.autocomplete = 'on';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = signedIn() ? `Signed in as ${state.account.email}` : 'Builder account (recommended)';
	form.append(heading);
	// The sign-in form stays reachable even while a session looks live: a
	// saved email is not proof the token works, and hiding these fields is
	// how a dead session blocked its own replacement.
	form.append(
		field('Email', 'email', state.account.email, 'you@example.com', 'email'),
		field('Password', 'password', '', '8+ characters', 'password'),
		field('Code', 'code', '', 'invite code', 'text'),
	);
	promptAccountPassword(form);
	const actions = document.createElement('div');
	actions.className = 'actions';
	if (signedIn()) {
		actions.append(
			button('sync now', () => pull(), 'primary'),
			button('sign out', () => signOut(), 'ghost'),
		);
	}
	{
		const gate = document.createElement('button');
		gate.className = 'ghost';
		gate.type = 'button';
		const codeInput = form.querySelector('[name="code"]');
		const paintGate = () => {
			const open = signupCodeOpens(codeInput?.value);
			gate.textContent = open ? 'create account' : 'join waitlist';
			gate.onclick = () => {
				if (signupCodeOpens(codeInput?.value)) {
					const passwordInput = form.querySelector('[name="password"]');
					if (passwordInput) applyPasswordManagerAttrs(passwordInput, 'password', 'password', 'signup');
					submitAccount(form, 'signup');
				} else {
					joinWaitlist(form);
				}
			};
		};
		codeInput?.addEventListener('input', paintGate);
		paintGate();
		const signIn = document.createElement('button');
		signIn.className = 'primary';
		signIn.type = 'submit';
		signIn.name = 'intent';
		signIn.value = 'login';
		signIn.textContent = 'sign in';
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			const passwordInput = form.querySelector('[name="password"]');
			if (passwordInput) applyPasswordManagerAttrs(passwordInput, 'password', 'password', 'login');
			submitAccount(form, 'login');
		});
		actions.append(signIn, gate);
	}
	form.append(actions);
	return form;
}

function promptAccountPassword(form) {
	if (state.accountCredPrompted) return;
	state.accountCredPrompted = true;
	requestAccountCredential().then((cred) => {
		fillAccountForm(document.getElementById('builder-account-form') || form, cred);
	});
}

function autoSyncCard() {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Auto-sync';
	const actions = document.createElement('div');
	actions.className = 'actions';
	for (const item of AUTOSYNC) {
		actions.append(
			button(item.label, () => {
				saveAutoSync(item.id);
				render();
			}, state.autoSync === item.id ? 'primary' : 'ghost'),
		);
	}
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = state.autoSync === 'off'
		? 'Off. Use sync now in the account card, or /pull and /push.'
		: state.autoSync === 'save'
			? 'Pushes a few hundred milliseconds after you edit. Pulls when you open the app, every 5 minutes while it is open, or when you tap sync now.'
			: `Pushes when dirty, otherwise pulls, every ${state.autoSync === '5m' ? '5 minutes' : '30 seconds'}.`;
	wrap.append(heading, actions, hint);
	return wrap;
}

function includeAiCard() {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const row = document.createElement('button');
	row.type = 'button';
	row.className = 'row';
	const body = document.createElement('span');
	body.className = 'body';
	body.textContent = state.includeAi ? '[x] Include AI credentials' : '[ ] Include AI credentials';
	row.append(body);
	row.addEventListener('click', () => {
		const next = !state.includeAi;
		saveIncludeAi(next);
		if (next) {
			let local = '';
			try {
				local = String(localStorage.getItem(LOCAL_AI_KEY) || '').trim();
			} catch {
				local = '';
			}
			if (local) {
				ensureDoc();
				mutate({ settings: { ...(state.doc.settings || {}), apiKey: local } });
				return;
			}
		}
		render();
	});
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = state.includeAi
		? 'On. The phone includes the current provider API key and OAuth tokens in Builder account sync, S3, and JSON share so this web app can use ?. A key saved below is included on the next sync.'
		: 'Off. API keys and OAuth tokens stay out of uploads from a device with this off. Credentials already in the snapshot are kept so a phone that opted in is not wiped.';
	wrap.append(row, hint);
	return wrap;
}

function aiView() {
	const settings = { ...(state.doc?.settings || {}) };
	let local = '';
	try {
		local = localStorage.getItem(LOCAL_AI_KEY) || '';
	} catch {
		local = '';
	}
	if (!String(settings.apiKey || '').trim() && local) settings.apiKey = local;
	return settings;
}

function writeAiSettings(next) {
	ensureDoc();
	const current = state.doc.settings || {};
	mutate({
		settings: {
			...current,
			oauthAccess: next.oauthAccess || '',
			oauthRefresh: next.oauthRefresh || current.oauthRefresh || '',
			oauthExpiresAtEpochMs: next.oauthExpiresAtEpochMs || 0,
			oauthAccount: next.oauthAccount || current.oauthAccount || '',
		},
	});
}

function aiAccessCard() {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'AI';
	const status = document.createElement('p');
	status.className = 'hint';
	status.textContent = accessLabel(aiView());
	const form = document.createElement('form');
	form.className = 'settings';
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		const key = String(new FormData(form).get('apiKey') || '').trim();
		try {
			if (key) localStorage.setItem(LOCAL_AI_KEY, key);
			else localStorage.removeItem(LOCAL_AI_KEY);
		} catch {
			/* private mode */
		}
		if (key) {
			if (state.includeAi) {
				ensureDoc();
				mutate({ settings: { ...(state.doc.settings || {}), apiKey: key } });
			}
		} else if (state.doc?.settings?.apiKey) {
			mutate({ settings: { ...(state.doc.settings || {}), apiKey: '' } });
		}
		setStatus(key ? 'Saved an API key on this browser.' : 'Cleared the browser API key.');
	});
	form.append(field('API key', 'apiKey', '', 'optional, stays here unless Include AI credentials is on', 'password'));
	const save = document.createElement('button');
	save.type = 'submit';
	save.className = 'ghost';
	save.textContent = 'save key';
	form.append(save);
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = 'Type ? and a question. The Worker forwards the key or OAuth token to the provider and does not store it. A home Hermes box on the LAN stays on the phone.';
	wrap.append(heading, status, form, hint);
	return wrap;
}

function openChat(id) {
	state.chatId = id;
	state.tab = 'chat';
	state.prompt = '?';
	state.draft = '';
	state.menu = null;
	render();
}

function chatScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'chat-log';
	const thread = (state.doc?.chats || []).find((row) => row.id === state.chatId);
	const messages = thread?.messages || [];
	if (!messages.length && !state.asking) wrap.append(empty('Ask a question.'));
	for (const msg of messages) {
		if (String(msg.role).toLowerCase() === 'user') {
			const p = document.createElement('p');
			p.className = 'chat-user';
			p.textContent = msg.content;
			p.title = 'tap to copy';
			p.addEventListener('click', () => copyText(msg.content));
			wrap.append(p);
		} else if (String(msg.role).toLowerCase() !== 'notice') {
			const body = document.createElement('div');
			body.className = 'chat-assistant';
			body.innerHTML = renderMarkdown(chatDisplay(msg.content));
			body.title = 'tap to copy';
			body.addEventListener('click', () => copyText(msg.content));
			wrap.append(body);
		}
	}
	if (state.asking) {
		if (state.searchLines?.length) wrap.append(searchActivity(state.searchLines));
		else wrap.append(empty('…'));
	}
	return wrap;
}

function searchActivity(lines) {
	const box = document.createElement('div');
	box.className = 'chat-search';
	for (const line of lines) {
		const row = document.createElement('p');
		row.textContent = line;
		box.append(row);
	}
	return box;
}

function chatHistoryScreen() {
	const wrap = document.createElement('div');
	const rows = threadsOf(state.doc?.chats);
	if (!rows.length) {
		wrap.append(empty('No conversations yet.'));
		return wrap;
	}
	for (const row of rows) {
		const line = document.createElement('div');
		line.className = 'row';
		const body = document.createElement('button');
		body.type = 'button';
		body.className = 'body chat-open';
		const title = document.createElement('span');
		title.textContent = chatTitle(row.messages);
		const when = document.createElement('span');
		when.className = 'sub';
		when.textContent = editedLabel(row.updatedAt || row.createdAt);
		body.append(title, when);
		body.addEventListener('click', () => openChat(row.id));
		const del = button('×', () => {
			ensureDoc();
			if (state.chatId === row.id) state.chatId = null;
			const deletedChatIds = [...new Set([...(state.doc.deletedChatIds || []), row.id])];
			mutate({ chats: dropThread(state.doc.chats, row.id), deletedChatIds });
		}, 'ghost danger');
		del.setAttribute('aria-label', 'delete chat');
		line.append(body, del);
		wrap.append(line);
	}
	return wrap;
}

async function copyText(text) {
	try {
		await navigator.clipboard.writeText(text);
		setStatus('Copied.');
	} catch {
		setStatus('Could not copy.');
	}
}

async function askAi(question) {
	ensureDoc();
	const now = Date.now();
	const user = { role: 'user', content: question, createdAt: now };
	const existing = (state.doc.chats || []).find((row) => row.id === state.chatId);
	const thread = existing
		? { ...existing, updatedAt: now, messages: [...(existing.messages || []), user] }
		: { id: now.toString(36), createdAt: now, updatedAt: now, messages: [user] };
	state.chatId = thread.id;
	state.tab = 'chat';
	state.prompt = '?';
	state.draft = '';
	state.asking = true;
	state.searchLines = [];
	state.menu = null;
	mutate({ chats: upsertThread(state.doc.chats, thread) });
	try {
		let settings = aiView();
		if (needsRefresh(settings, now)) {
			const plan = refreshPlan(settings);
			if (plan) {
				try {
					const tokens = await apiJson('/api/ai/refresh', { method: 'POST', body: plan, timeout: 20_000 });
					settings = applyRefresh(settings, tokens);
					writeAiSettings(settings);
				} catch (err) {
					if (!String(settings.apiKey || '').trim()) throw err;
				}
			}
		}
		const plan = chatPlan(settings, thread.messages, Date.now());
		if (plan.error) {
			finishAsk(thread, plan.error);
			return;
		}
		const data = await readChat(plan);
		finishAsk(thread, chatDisplay(data?.text || 'Empty reply from the model.'));
	} catch (err) {
		finishAsk(thread, chatDisplay(err?.message || 'Could not reach the model.'));
	}
}

async function readChat(plan) {
	const headers = { accept: 'text/event-stream, application/json', 'content-type': 'application/json' };
	if (state.account?.token) headers.authorization = `Bearer ${state.account.token}`;
	const res = await fetch('/api/ai/chat', {
		method: 'POST',
		headers,
		body: JSON.stringify(plan),
		credentials: 'include',
		cache: 'no-store',
		signal: AbortSignal.timeout(AI_TIMEOUT_MS * 2 + 10_000),
	});
	const type = res.headers.get('content-type') || '';
	if (!type.includes('text/event-stream')) {
		const text = await res.text();
		let data = null;
		try {
			data = text ? JSON.parse(text) : null;
		} catch {
			throw new Error(chatDisplay(text));
		}
		if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
		return data;
	}
	if (!res.ok || !res.body) throw new Error('Could not reach the model.');
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buf = '';
	let finalText = '';
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		buf += decoder.decode(value, { stream: true });
		const frames = buf.split('\n\n');
		buf = frames.pop() || '';
		for (const frame of frames) {
			if (!frame.trim()) continue;
			const event = frame.split('\n').find((line) => line.startsWith('event:'))?.slice(6).trim() || 'message';
			const data = frame
				.split('\n')
				.filter((line) => line.startsWith('data:'))
				.map((line) => line.slice(5).trim())
				.join('\n');
			let parsed = null;
			try {
				parsed = JSON.parse(data);
			} catch {
				parsed = null;
			}
			if (event === 'search' && Array.isArray(parsed?.lines)) {
				state.searchLines = parsed.lines;
				render();
			} else if (event === 'done') {
				finalText = String(parsed?.text || '');
			}
		}
	}
	return { text: finalText };
}

function finishAsk(thread, text) {
	const now = Date.now();
	const next = {
		...thread,
		updatedAt: now,
		messages: [...thread.messages, { role: 'assistant', content: text, createdAt: now }],
	};
	state.asking = false;
	state.searchLines = [];
	state.chatId = next.id;
	state.tab = 'chat';
	state.prompt = '?';
	mutate({ chats: upsertThread(state.doc?.chats, next) });
}

function s3Card() {
	const details = document.createElement('details');
	details.className = 's3-secondary';
	if (readyCreds(state.creds) && !signedIn()) details.open = true;
	const summary = document.createElement('summary');
	summary.textContent = 'S3 backup (optional)';
	const form = document.createElement('form');
	form.className = 'settings';
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		if (!confirmOverwriteLocal()) return;
		const data = new FormData(form);
		state.creds = {
			endpoint: String(data.get('endpoint') || '').trim(),
			bucket: String(data.get('bucket') || '').trim(),
			accessKey: String(data.get('accessKey') || '').trim(),
			secretKey: String(data.get('secretKey') || '').trim(),
			encryptionKey: String(data.get('encryptionKey') || ''),
		};
		saveCreds(state.creds);
		setStatus(
			credentialsReady(state.creds.endpoint, state.creds.bucket, state.creds.accessKey, state.creds.secretKey)
				? 'Saved S3 on this device. Pull to load the snapshot.'
				: 'Need endpoint, bucket, access key, and secret key.',
		);
		if (readyCreds(state.creds) && !signedIn()) pull({ overwrite: true });
	});
	form.append(
		field('Endpoint', 'endpoint', state.creds.endpoint, 'https://….r2.cloudflarestorage.com'),
		field('Bucket', 'bucket', state.creds.bucket, 'my-bucket'),
		field('Access key', 'accessKey', state.creds.accessKey, ''),
		field('Secret key', 'secretKey', state.creds.secretKey, '', 'password'),
		field('Encryption key', 'encryptionKey', state.creds.encryptionKey, '', 'password'),
	);
	const actions = document.createElement('div');
	actions.className = 'actions';
	const save = document.createElement('button');
	save.className = 'primary';
	save.type = 'submit';
	save.textContent = 'save & pull';
	const fileBtn = button('open file', () => fileInput(), 'ghost');
	const forget = button('forget S3', () => {
		localStorage.removeItem(CREDS_KEY);
		state.creds = loadCreds();
		setStatus('Cleared S3 credentials on this device.');
	}, 'ghost danger');
	actions.append(save, fileBtn, forget);
	form.append(actions);
	details.append(summary, form);
	return details;
}

// iOS enterkeyhint=done is a check that dismisses the keyboard without adding the task.
function promptEnterHint() {
	return 'go';
}

function commandSubmitKind(prompt) {
	return prompt === '-' ? 'check' : 'send';
}

function commandSubmitIcon(kind) {
	const mark = document.createElement('span');
	mark.textContent = kind === 'check' ? '✓' : '→';
	return mark;
}

function weatherSettings() {
	return state.doc?.settings || {};
}

function weatherUnits() {
	return String(weatherSettings().weatherUnits || 'METRIC').toUpperCase() === 'IMPERIAL' ? 'IMPERIAL' : 'METRIC';
}

function setWeatherSettings(next) {
	ensureDoc();
	mutate({ settings: { ...weatherSettings(), ...next } });
	refreshWeather(true);
}

function weatherCard() {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Weather';
	const loc = field('Weather location', 'weatherPlace', state.weatherQuery || weatherSettings().weatherPlace || '', 'Kitchener');
	const input = loc.querySelector('input');
	input.addEventListener('input', () => {
		const q = input.value.trim();
		state.weatherQuery = input.value;
		if (!q) {
			state.weatherHits = [];
			setWeatherSettings({ weatherPlace: '', weatherLat: null, weatherLon: null });
			return;
		}
		searchWeatherPlaces(q);
	});
	const hits = document.createElement('div');
	for (const place of state.weatherHits) {
		hits.append(
			button(place.label, () => {
				state.weatherHits = [];
				state.weatherQuery = place.label;
				setWeatherSettings({
					weatherPlace: place.label,
					weatherLat: place.latitude,
					weatherLon: place.longitude,
				});
			}, 'row'),
		);
	}
	const units = document.createElement('div');
	units.className = 'actions';
	for (const item of ['METRIC', 'IMPERIAL']) {
		units.append(
			button(item.toLowerCase(), () => setWeatherSettings({ weatherUnits: item }), weatherUnits() === item ? 'primary' : 'ghost'),
		);
	}
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = weatherSettings().weatherLat
		? `${weatherSettings().weatherPlace}. Tap the home mark for the forecast. Units ${weatherUnits().toLowerCase()}.`
		: 'Type a city and pick a match. No GPS. Open-Meteo.';
	wrap.append(heading, loc, hits, units, hint);
	return wrap;
}

function weatherScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'weather';
	const snap = state.weather;
	const place = String(weatherSettings().weatherPlace || '').trim();
	if (!weatherSettings().weatherLat) {
		wrap.append(empty('Set a city in settings.'));
		wrap.append(button('settings', () => go('settings'), 'linkish'));
		return wrap;
	}
	if (!snap?.current) {
		wrap.append(empty('Waiting on forecast…'));
		refreshWeather();
		return wrap;
	}
	const units = weatherUnits();
	const now = snap.current;
	const today = (snap.daily || [])[0];
	const placeEl = document.createElement('p');
	placeEl.className = 'weather-place';
	placeEl.textContent = place || 'Here';
	const hero = document.createElement('div');
	hero.className = 'weather-hero';
	const tempEl = document.createElement('div');
	tempEl.className = 'weather-temp';
	tempEl.textContent = String(temp(now.temperatureC, units)).replace(/°$/, '');
	const glyph = document.createElement('span');
	glyph.className = 'weather-glyph hero';
	glyph.innerHTML = weatherGlyphSvg(kindOfCode(now.code), now.isDay);
	glyph.setAttribute('aria-label', weatherLabel(now.code));
	hero.append(tempEl, glyph);
	const cond = document.createElement('p');
	cond.className = 'weather-cond';
	cond.textContent = weatherLabel(now.code);
	wrap.append(placeEl, hero, cond);
	if (today) {
		const hl = document.createElement('p');
		hl.className = 'weather-hl';
		hl.textContent = `H ${temp(today.highC, units)}  L ${temp(today.lowC, units)}`;
		wrap.append(hl);
	}
	const stats = document.createElement('div');
	stats.className = 'weather-stats';
	stats.append(
		weatherStat('Feels', temp(now.feelsC, units)),
		weatherStat('Precip', precipChance(now.precipProb)),
		weatherStat('Wind', wind(now.windKmh, now.windDir, units)),
	);
	wrap.append(stats);
	const hours = document.createElement('div');
	hours.className = 'weather-hours';
	for (const hour of snap.hourly || []) {
		const col = document.createElement('div');
		col.className = 'weather-hour';
		const when = document.createElement('span');
		when.className = 'weather-hour-label';
		when.textContent = hourLabel(hour.epochMs, snap.timezone);
		const icon = document.createElement('span');
		icon.className = 'weather-glyph sm';
		icon.innerHTML = weatherGlyphSvg(kindOfCode(hour.code), hour.isDay);
		const deg = document.createElement('span');
		deg.className = 'weather-hour-temp';
		deg.textContent = temp(hour.temperatureC, units);
		const pop = document.createElement('span');
		pop.className = 'weather-hour-pop';
		pop.textContent = precipChance(hour.precipProb);
		col.append(when, icon, deg, pop);
		hours.append(col);
	}
	wrap.append(hours);
	const days = document.createElement('div');
	days.className = 'weather-days';
	const todayKey = todayIso();
	for (const day of (snap.daily || []).slice(0, 7)) {
		const row = document.createElement('div');
		row.className = 'weather-day';
		const name = document.createElement('span');
		name.className = 'weather-day-name';
		name.textContent = weekday(day.date, todayKey);
		const icon = document.createElement('span');
		icon.className = 'weather-glyph sm';
		icon.innerHTML = weatherGlyphSvg(kindOfCode(day.code), true);
		const note = document.createElement('span');
		note.className = 'weather-day-note';
		note.textContent = daySummary(day, units);
		const hi = document.createElement('span');
		hi.className = 'weather-day-hi';
		hi.textContent = `${temp(day.highC, units)}  ${temp(day.lowC, units)}`;
		row.append(name, icon, note, hi);
		days.append(row);
	}
	wrap.append(days);
	const details = document.createElement('div');
	details.className = 'weather-details';
	const rows = [
		['Humidity', humidity(now.humidity)],
		['Dew point', now.dewC == null ? '—' : temp(now.dewC, units)],
		['UV index', uvLabel(now.uv ?? today?.uv)],
		['Pressure', pressure(now.pressureHpa, units)],
		['Visibility', visibility(now.visibilityM, units)],
		['Cloud cover', cloud(now.cloud)],
		['Sunrise', today?.sunrise || '—'],
		['Sunset', today?.sunset || '—'],
		['Wind', wind(now.windKmh, now.windDir, units)],
		['Gusts', now.gustKmh == null ? '—' : wind(now.gustKmh, null, units)],
		['Air quality', aqiLabel(snap.aqi)],
	];
	for (const [label, value] of rows) {
		const row = document.createElement('div');
		row.className = 'stat-row weather-detail';
		const left = document.createElement('span');
		left.className = 'hint';
		left.textContent = label;
		const right = document.createElement('span');
		right.textContent = value;
		row.append(left, right);
		details.append(row);
	}
	wrap.append(details);
	return wrap;
}

function weatherStat(label, value) {
	const col = document.createElement('div');
	col.className = 'weather-stat';
	const name = document.createElement('span');
	name.className = 'weather-stat-label';
	name.textContent = label.toUpperCase();
	const val = document.createElement('span');
	val.className = 'weather-stat-value';
	val.textContent = value;
	col.append(name, val);
	return col;
}

let weatherSearchAt = 0;

async function searchWeatherPlaces(query) {
	const token = ++weatherSearchAt;
	try {
		const url = state.api
			? `/api/weather/search?q=${encodeURIComponent(query)}`
			: `${GEOCODE}?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
		const hits = parseGeocode(await fetchText(url));
		if (token !== weatherSearchAt) return;
		state.weatherHits = hits;
		if (state.tab === 'settings') {
			const focus = document.activeElement?.name === 'weatherPlace';
			const draft = state.weatherQuery;
			render();
			if (focus) {
				const input = app.querySelector('input[name="weatherPlace"]');
				if (input) {
					input.focus({ preventScroll: true });
					input.value = draft;
				}
			}
		}
	} catch {
		if (token !== weatherSearchAt) return;
		state.weatherHits = [];
	}
}

async function refreshWeather(force = false) {
	const s = weatherSettings();
	const lat = Number(s.weatherLat);
	const lon = Number(s.weatherLon);
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
		state.weather = null;
		return;
	}
	if (!force && state.weather?.fetchedAt && Date.now() - state.weather.fetchedAt < 15 * 60_000) return;
	try {
		const qs = `lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
		const url = state.api ? `/api/weather/forecast?${qs}` : forecastUrl(lat, lon);
		const air = state.api ? `/api/weather/air?${qs}` : airUrl(lat, lon);
		const [raw, aqiRaw] = await Promise.all([
			fetchText(url),
			fetchText(air).catch(() => ''),
		]);
		const next = parseForecast(raw, Date.now(), parseAqi(aqiRaw));
		if (!next) return;
		state.weather = next;
		if (state.tab === 'home' || state.tab === 'weather') render();
	} catch {
		/* keep last snapshot */
	}
}

async function joinWaitlist(form) {
	const email = String(new FormData(form).get('email') || '').trim();
	if (!email) {
		setStatus('Enter an email address.');
		return;
	}
	state.busy = true;
	setStatus('Joining the waitlist…');
	try {
		await apiJson('/api/waitlist', { method: 'POST', body: { email } });
		state.status = 'You are on the waitlist.';
	} catch (err) {
		state.status = err.message || String(err);
	}
	state.busy = false;
	render();
}

async function submitAccount(form, mode) {
	if (!confirmOverwriteLocal()) return;
	const data = new FormData(form);
	const email = String(data.get('email') || '').trim();
	const password = String(data.get('password') || '');
	const prevOwner = loadLocalOwner() || state.account?.email || '';
	state.busy = true;
	setStatus(mode === 'signup' ? 'Creating account…' : 'Signing in…');
	try {
		const path = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
		const code = String(data.get('code') || '');
		const body = mode === 'signup' ? { email, password, code } : { email, password };
		const res = await apiJson(path, { method: 'POST', body });
		await storeAccountCredential(email, password);
		if (shouldWipeLocalSnapshot(prevOwner, res.email)) clearLocalSnapshot();
		state.account = accountRecord(res);
		state.cookieAuthed = true;
		saveAccount(state.account);
		saveLocalOwner(res.email);
		state.status = `Signed in as ${res.email}`;
		await pull();
	} catch (err) {
		state.status = err.message || String(err);
		state.busy = false;
		render();
	}
}

async function signOut() {
	try {
		await apiJson('/api/auth/logout', {
			method: 'POST',
			token: state.account.token,
			body: { refreshToken: state.account.refreshToken || '' },
			allowRefresh: false,
		});
	} catch {
		/* cookie may already be gone */
	}
	localStorage.removeItem(ACCOUNT_KEY);
	state.account = accountRecord({});
	state.cookieAuthed = false;
	clearLocalSnapshot();
	setStatus('Signed out. Local snapshot cleared from this device.');
}

function showRow(show) {
	return listRow({
		title: show.title,
		subtitle: show.author || '',
		onClick: () => {
			if (show.feedUrl === 'saved-articles') {
				go('read');
				return;
			}
			if (show.feedUrl === 'saved-videos') {
				go('videos');
				return;
			}
			state.showId = show.feedUrl;
			go('show');
		},
		onContextMenu: () => {
			if (show.feedUrl === 'saved-articles' || show.feedUrl === 'saved-videos') return;
			const bag = podcastsOf(state.doc);
			const key = feedKey(show.feedUrl);
			const deletedShowAt = { ...(bag.deletedShowAt || {}), [key]: Date.now() };
			mutate({ podcasts: { ...bag, ...unsubscribe(bag.shows, bag.episodes, bag.progress, show.feedUrl), deletedShowAt } });
		},
	});
}

function episodeRow(episode, show, progress, actions = {}) {
	return listRow({
		title: episode.title,
		subtitle: show?.title || '',
		meta: formatDuration(progress?.positionMs || episode.durationMs),
		dim: finished(progress) || skipped(progress),
		trail: episodeActions(episode, progress, actions),
		onClick: () => {
			state.tab = 'episode';
			state.showId = episode.showId;
			state.episodeId = episode.id;
			render();
		},
	});
}

function podcastHitRow(hit) {
	return listRow({
		title: hit.title,
		subtitle: hit.author || 'subscribe',
		onClick: () => subscribeHit(hit),
	});
}

function listRow({ title, subtitle = '', meta = '', dim = false, trail = null, onClick, onContextMenu }) {
	const row = document.createElement('button');
	row.type = 'button';
	row.className = `row${dim ? ' done' : ''}`;
	const copy = document.createElement('span');
	copy.className = 'copy';
	const body = document.createElement('span');
	body.className = 'body';
	body.textContent = title;
	copy.append(body);
	if (subtitle) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = subtitle;
		copy.append(sub);
	}
	row.append(copy);
	if (meta) {
		const side = document.createElement('span');
		side.className = 'meta';
		side.textContent = meta;
		row.append(side);
	}
	if (trail) row.append(trail);
	if (onClick) row.addEventListener('click', onClick);
	if (onContextMenu) {
		row.addEventListener('contextmenu', (event) => {
			event.preventDefault();
			onContextMenu(event);
		});
	}
	return row;
}

function stockTrail(priceText, pctText, pctClass) {
	const trail = document.createElement('span');
	trail.className = 'trail';
	if (priceText) {
		const price = document.createElement('span');
		price.className = 'price';
		price.textContent = priceText;
		trail.append(price);
	}
	if (pctText) {
		const pct = document.createElement('span');
		pct.className = pctClass;
		pct.textContent = pctText;
		trail.append(pct);
	}
	return trail;
}

function field(labelText, name, value, placeholder, type = 'text') {
	const label = document.createElement('label');
	const span = document.createElement('span');
	span.textContent = labelText;
	const input = document.createElement('input');
	input.name = name;
	input.type = type;
	input.value = value || '';
	input.placeholder = placeholder || '';
	applyPasswordManagerAttrs(input, name, type);
	input.autocapitalize = 'off';
	input.spellcheck = false;
	label.append(span, input);
	return label;
}

function button(label, onClick, className) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = className;
	el.textContent = label;
	el.addEventListener('click', onClick);
	return el;
}

function iconButton(label, path, onClick, disabled = false) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'ghost row-icon';
	el.setAttribute('aria-label', label);
	el.innerHTML = `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
	if (disabled) {
		el.disabled = true;
		return el;
	}
	el.addEventListener('click', (event) => {
		event.stopPropagation();
		onClick();
	});
	return el;
}

function nowPlayingBar() {
	const podcastPlaying = Boolean(audio.src) && !audio.paused;
	if (videoSpeak.playing) {
		const video = videosOf(state.doc).videos.find((item) => item.id === videoSpeak.id);
		if (video) {
			return mediaNowPlaying(video.title || 'Video', 'Saved Videos', true, () => {
				state.videoId = video.id;
				go('video');
			}, () => pauseSavedVideo());
		}
	}
	if (podcastIndexShowsArticle(readSpeak.playing, Boolean(readSpeak.id), podcastPlaying)) {
		const article = readSpeak.article || readsOf(state.doc).articles.find((item) => item.id === readSpeak.id);
		if (article) {
			return mediaNowPlaying(article.title || 'Article', 'Saved Articles', readSpeak.playing, () => {
				state.articleId = article.id;
				go('article');
			}, () => readToggle(article));
		}
	}
	if (!state.episodeId) return null;
	const bag = podcastsOf(state.doc);
	const episode = bag.episodes.find((item) => item.id === state.episodeId);
	if (!episode) return null;
	const progress = progressMap(bag.progress).get(episode.id);
	if (finished(progress) && audio.paused) return null;
	const show = bag.shows.find((item) => feedKey(item.feedUrl) === feedKey(episode.showId));
	return mediaNowPlaying(episode.title, show?.title || '', !audio.paused, () => {
		state.tab = 'episode';
		state.showId = episode.showId;
		state.episodeId = episode.id;
		render();
	}, () => togglePlay(episode));
}

function mediaNowPlaying(title, show, playing, onOpen, onToggle) {
	const wrap = document.createElement('div');
	wrap.className = 'now-playing';
	const copy = document.createElement('button');
	copy.type = 'button';
	copy.className = 'copy';
	const label = document.createElement('span');
	label.className = 'label';
	label.textContent = 'now playing';
	const titleEl = document.createElement('span');
	titleEl.className = 'title';
	titleEl.textContent = title;
	copy.append(label, titleEl);
	if (show) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = show;
		copy.append(sub);
	}
	copy.addEventListener('click', onOpen);
	const play = document.createElement('button');
	play.type = 'button';
	play.className = 'ghost play';
	play.setAttribute('aria-label', playing ? 'pause' : 'play');
	play.innerHTML = playPauseSvg(playing);
	play.addEventListener('click', onToggle);
	wrap.append(copy, play);
	return wrap;
}

function empty(text) {
	const p = document.createElement('p');
	p.className = 'empty';
	p.textContent = text;
	return p;
}

function section(text) {
	const h = document.createElement('p');
	h.className = 'hint';
	h.style.marginTop = '1.25rem';
	h.textContent = text;
	return h;
}

function addItem(kind, text) {
	const item = {
		id: newId(),
		kind,
		text,
		createdAt: Date.now(),
		completedAt: null,
		updatedAt: 0,
	};
	setItems([item, ...items()]);
}

function addNote(text) {
	addItem('note', seedNote(text));
	const created = items()[0];
	state.tab = 'note';
	state.noteId = created.id;
	state.noteMode = 'edit';
	render();
}

function updateNote(id, text) {
	const now = Date.now();
	if (!state.doc) return;
	state.doc = {
		...state.doc,
		items: items().map((item) => (item.id === id ? { ...item, text, updatedAt: now } : item)),
	};
	state.dirty = true;
	saveSnapshot(state.doc);
	holdSync('text');
	maybeSyncSave();
}

function updateTodoText(id, text) {
	setItems(items().map((item) => (item.id === id ? { ...item, text, updatedAt: Date.now() } : item)));
}

function clearCompleteTimer(id) {
	const timers = completeTimers.get(id);
	if (!timers) return;
	clearTimeout(timers.hold);
	clearTimeout(timers.fade);
	completeTimers.delete(id);
}

function beginCompleteAnim(id, index) {
	pendingComplete.set(id, index);
	leavingComplete.delete(id);
	enteringComplete.delete(id);
	clearCompleteTimer(id);
	const timers = {};
	timers.hold = setTimeout(() => {
		leavingComplete.add(id);
		const row = app.querySelector(`[data-todo-id="${id}"]`);
		if (row) row.classList.add('task-leaving');
		else render();
		timers.fade = setTimeout(() => {
			pendingComplete.delete(id);
			leavingComplete.delete(id);
			enteringComplete.add(id);
			completeTimers.delete(id);
			render();
			setTimeout(() => enteringComplete.delete(id), TASK_COMPLETE_FADE_MS);
		}, TASK_COMPLETE_FADE_MS);
	}, TASK_COMPLETE_HOLD_MS);
	completeTimers.set(id, timers);
}

function cancelCompleteAnim(id) {
	clearCompleteTimer(id);
	pendingComplete.delete(id);
	leavingComplete.delete(id);
	enteringComplete.delete(id);
}

function toggleTodo(id) {
	const list = items();
	const item = list.find((entry) => entry.id === id);
	if (!item) return;
	const markingDone = item.completedAt == null;
	if (markingDone) {
		const shown = displayOpenTodos(list, pendingComplete);
		const index = shown.findIndex((entry) => entry.id === id);
		beginCompleteAnim(id, index < 0 ? shown.length : index);
	} else {
		cancelCompleteAnim(id);
	}
	const now = Date.now();
	setItems(list.map((entry) => (entry.id === id ? toggledTodo(entry, now) : entry)));
}

function removeItem(id) {
	ensureDoc();
	const deletedIds = [...new Set([...(state.doc.deletedIds || []), id])];
	mutate({ items: items().filter((item) => item.id !== id), deletedIds });
}

function addStock(hit) {
	const sym = String(hit.symbol || '').toUpperCase();
	const deletedWatchAt = { ...(state.doc?.deletedWatchAt || {}) };
	delete deletedWatchAt[sym];
	mutate({
		watchlist: addTicker(watchlist(state.doc), {
			symbol: hit.symbol,
			name: hit.name,
			exchange: hit.exchange || '',
			currency: 'USD',
		}),
		deletedWatchAt,
	});
	state.hits = [];
	refreshQuotes();
}

async function searchOrAddStock(query) {
	const q = query.trim();
	if (!q) return;
	try {
		const url = state.api
			? `/api/yahoo/search?q=${encodeURIComponent(q)}`
			: `${YAHOO_SEARCH}?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&listsCount=0`;
		const raw = await fetchText(url);
		const hits = parseYahooSearch(raw);
		if (hits.length === 1 || hits.some((hit) => hit.symbol === q.toUpperCase())) {
			addStock(hits.find((hit) => hit.symbol === q.toUpperCase()) || hits[0]);
			return;
		}
		if (hits.length) {
			state.hits = hits;
			render();
			return;
		}
	} catch {
		/* Yahoo often blocks browser CORS; still allow a typed symbol. */
	}
	if (looksLikeSymbol(q)) {
		addStock({ symbol: q.toUpperCase(), name: q.toUpperCase(), exchange: '' });
		return;
	}
	setStatus('Yahoo search blocked in this browser. Type a ticker like AAPL.');
}

async function hydrateMedia() {
	await Promise.all([refreshQuotes(), refreshPodcastFeeds(), refreshWeather()]);
}

function feedSource(feedUrl) {
	// Most feeds omit Access-Control-Allow-Origin, so a direct browser fetch
	// fails even from localhost. Use the Worker when it is up, and always on
	// a deployed origin. Direct fetch is only the fallback for a local static
	// preview with no Worker.
	if (state.api || !isLocalOrigin()) return `/api/feed?url=${encodeURIComponent(feedUrl)}`;
	return feedUrl;
}

function isLocalOrigin() {
	const host = location.hostname;
	return host === 'localhost' || host === '127.0.0.1' || host === '::1' || /\.local$/.test(host);
}

async function refreshPodcastFeeds(opts = {}) {
	// A navigation during a pass must not be dropped. The open show is fetched
	// immediately so its screen does not wait for the rest of the library.
	const open = openShow();
	if (open && showsNeedingFeed({ shows: [open], episodes: podcastsOf(state.doc).episodes }).length) {
		fetchOneShow(open).catch(() => {});
	}
	if (feedInFlight) {
		feedQueued = true;
		return;
	}
	feedInFlight = true;
	let retryArmed = false;
	try {
		let pass = 0;
		do {
			feedQueued = false;
			const bag = podcastsOf(state.doc);
			const stale = showsInFeedOrder(showsNeedingFeed(bag, Date.now(), FEED_STALE_MS), state.showId);
			if (!stale.length) break;
			const failed = await runFeedPass(stale);
			pass += 1;
			if (failed && !opts.retry && !retryArmed) {
				retryArmed = true;
				setTimeout(() => refreshPodcastFeeds({ retry: true }).catch(() => {}), 60_000);
			}
		} while (feedQueued && pass < 3);
	} finally {
		feedInFlight = false;
		if (onPodcastScreen()) render();
	}
}

function openShow() {
	const id = feedKey(state.showId);
	if (!id) return null;
	return podcastsOf(state.doc).shows.find((show) => feedKey(show.feedUrl) === id) || null;
}

function onPodcastScreen() {
	return state.tab === 'pods' || state.tab === 'show' || state.tab === 'recent' || state.tab === 'next' || state.tab === 'episode';
}

let feedPaintQueued = false;
function paintPodcastScreens() {
	if (!onPodcastScreen() || feedPaintQueued) return;
	feedPaintQueued = true;
	const paint = () => {
		feedPaintQueued = false;
		if (onPodcastScreen()) render();
	};
	if (typeof requestAnimationFrame === 'function') requestAnimationFrame(paint);
	else setTimeout(paint, 0);
}

function applyOneFeed(feedUrl, feed) {
	const bag = podcastsOf(state.doc);
	const key = feedKey(feedUrl);
	if (key) {
		if (feed) feedFailed.delete(key);
		else feedFailed.add(key);
	}
	const applied = applyCheckedFeeds(bag.shows, bag.episodes, [{ feedUrl, feed: feed || null }], Date.now());
	const prev = bag.shows || [];
	const changed = applied.episodes !== bag.episodes
		|| applied.shows.length !== prev.length
		|| applied.shows.some((show, i) => show !== prev[i]);
	if (changed) {
		state.doc = { ...state.doc, podcasts: { ...bag, shows: applied.shows, episodes: applied.episodes } };
		saveSnapshot(state.doc);
		rememberCatalog(state.doc);
		paintPodcastScreens();
	}
	return applied.failed.length === 0;
}

async function fetchOneShow(show) {
	const key = feedKey(show?.feedUrl);
	if (!key || feedFetching.has(key)) return null;
	feedFetching.add(key);
	try {
		const xml = await fetchText(feedSource(show.feedUrl));
		await new Promise((resolve) => setTimeout(resolve, 0));
		return applyOneFeed(show.feedUrl, parseRss(xml, show.feedUrl));
	} catch {
		applyOneFeed(show.feedUrl, null);
		return false;
	} finally {
		feedFetching.delete(key);
	}
}

async function runFeedPass(stale) {
	let cursor = 0;
	let failed = false;
	const worker = async () => {
		while (cursor < stale.length) {
			const show = stale[cursor];
			cursor += 1;
			const ok = await fetchOneShow(show);
			if (ok === false) failed = true;
		}
	};
	await Promise.all(Array.from({ length: Math.min(FEED_HYDRATE_LIMIT, stale.length) }, worker));
	return failed;
}

async function refreshQuotes() {
	const list = watchlist(state.doc);
	if (!list.length) return;
	const next = { ...state.quotes };
	await Promise.all(
		list.slice(0, 40).map(async (item) => {
			try {
				const url = state.api
					? `/api/yahoo/chart?symbol=${encodeURIComponent(item.symbol)}`
					: `${YAHOO_CHART}/${encodeURIComponent(item.symbol)}?interval=1d&range=1d`;
				const quote = parseYahooChart(await fetchText(url));
				if (quote) next[quote.symbol] = quote;
			} catch {
				/* keep backup price */
			}
		}),
	);
	state.quotes = next;
	if (state.tab === 'stocks') render();
}

async function searchOrSubscribe(query) {
	const q = query.trim();
	if (!q) return;
	if (q.includes('<opml') || q.includes('<outline')) {
		const hits = parseOpml(q);
		for (const hit of hits) await subscribeHit(hit, false);
		render();
		return;
	}
	if (looksLikeFeedUrl(q)) {
		await subscribeHit({ feedUrl: q, title: q, author: '', artworkUrl: '' });
		return;
	}
	try {
		const hits = await searchPodcastCatalog(q);
		if (!hits.length) {
			setStatus('No podcast matches.');
			return;
		}
		state.hits = hits;
		render();
	} catch {
		setStatus('Podcast search failed. Paste an RSS URL instead.');
	}
}

async function searchPodcastCatalog(q) {
	const itunes = `${ITUNES}?term=${encodeURIComponent(q)}&media=podcast&entity=podcast&limit=8`;
	try {
		const hits = parseItunes(await fetchText(itunes));
		if (hits.length) return hits;
	} catch {
		/* Cloudflare cannot fetch itunes.apple.com; browsers can (CORS *). */
	}
	if (!state.api) return [];
	return parseItunes(await fetchText(`/api/podcasts/search?q=${encodeURIComponent(q)}`));
}

async function subscribeHit(hit, rerender = true) {
	ensureDoc();
	const bag = podcastsOf(state.doc);
	let feed;
	try {
		const xml = await fetchText(feedSource(hit.feedUrl));
		feed = parseRss(xml, hit.feedUrl);
	} catch {
		feed = null;
	}
	if (!feed) {
		feed = {
			show: {
				feedUrl: hit.feedUrl,
				title: hit.title,
				author: hit.author || '',
				artworkUrl: hit.artworkUrl || '',
				subscribedAt: Date.now(),
				episodeOrder: 'NEWEST',
			},
			episodes: [],
		};
	}
	const merged = mergeFeed(bag.shows, bag.episodes, feed);
	const deletedShowAt = { ...(bag.deletedShowAt || {}) };
	delete deletedShowAt[feedKey(hit.feedUrl)];
	mutate({ podcasts: { ...bag, shows: merged.shows, episodes: merged.episodes, deletedShowAt } });
	state.hits = [];
	state.tab = 'show';
	state.showId = hit.feedUrl;
	if (rerender) render();
}

let podcastSeekAbort = null;

function seekAudioWhenReady(el, seconds) {
	podcastSeekAbort?.abort();
	podcastSeekAbort = null;
	if (!(seconds > 0)) return;
	const apply = () => {
		try {
			el.currentTime = seconds;
		} catch {
			/* media not seekable yet */
		}
		updatePlayerChrome();
	};
	if (el.readyState >= 1) {
		apply();
	} else {
		const ac = new AbortController();
		podcastSeekAbort = ac;
		el.addEventListener('loadedmetadata', apply, { once: true, signal: ac.signal });
	}
}

function loadPodcastEpisode(episode, bag = podcastsOf(state.doc)) {
	if (!episode?.enclosureUrl) return;
	if (sameMediaSrc(audio, episode.enclosureUrl)) return;
	const p = progressMap(bag.progress).get(episode.id);
	audio.src = episode.enclosureUrl;
	audio.playbackRate = state.speed;
	if (p?.positionMs > 0) seekAudioWhenReady(audio, p.positionMs / 1000);
	else {
		podcastSeekAbort?.abort();
		podcastSeekAbort = null;
	}
}

function playingId() {
	if (!audio.src || audio.paused) return null;
	return state.episodeId;
}

function togglePlay(episode) {
	playbackOwner = 'podcast';
	readStop(true);
	pauseSavedVideo();
	publishPodcastSession(episode);
	loadPodcastEpisode(episode);
	audio.playbackRate = state.speed;
	if (audio.paused) audio.play().catch((err) => setStatus(err.message || 'Playback failed'));
	else audio.pause();
	render();
}

function checkpoint(force, ended = false) {
	if (!state.episodeId || !state.doc) return;
	const bag = podcastsOf(state.doc);
	const prev = progressMap(bag.progress).get(state.episodeId);
	const pos = Math.floor(audio.currentTime * 1000);
	if (audio.readyState < 1 && pos === 0 && (prev?.positionMs || 0) > 0 && !ended) return;
	const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.floor(audio.duration * 1000) : 0;
	const now = Date.now();
	if (!force && now - lastSavedAt < PLAY_SAVE_MS && Math.abs(pos - lastSavedPos) < PLAY_SAVE_MS) return;
	lastSavedAt = now;
	lastSavedPos = pos;
	const next = {
		episodeId: state.episodeId,
		positionMs: pos,
		durationMs: dur || prev?.durationMs || 0,
		lastPlayedAt: now,
		finished: ended || finished({ ...prev, positionMs: pos, durationMs: dur || prev?.durationMs || 0 }),
		skipped: false,
		savedAt: prev?.savedAt || 0,
	};
	state.doc = { ...state.doc, podcasts: { ...bag, progress: upsertProgress(bag.progress, next) } };
	state.dirty = true;
	saveSnapshot(state.doc);
	maybeSyncSave();
	const el = document.getElementById('play-pos');
	if (el) el.textContent = formatPosition(pos, next.durationMs);
	updatePlayerChrome();
}

function loadVoice() {
	try {
		return voiceId(localStorage.getItem('builder-launcher-web-voice'));
	} catch {
		return DEFAULT_VOICE;
	}
}

function setVoice(id) {
	state.voice = voiceId(id);
	state.voiceMenu = false;
	try {
		localStorage.setItem('builder-launcher-web-voice', state.voice);
	} catch {
		/* private mode */
	}
	render();
	const open = readsOf(state.doc).articles.find((item) => item.id === state.articleId);
	if (open) prepareArticleAudio(open);
}

function loadSpeed() {
	try {
		const n = Number(localStorage.getItem('builder-launcher-web-speed'));
		return SPEED_STEPS.includes(n) ? n : 1;
	} catch {
		return 1;
	}
}

function playPauseButton(paused, onClick) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'play-toggle';
	el.setAttribute('aria-label', paused ? 'play' : 'pause');
	el.innerHTML = playPauseSvg(!paused);
	el.addEventListener('click', onClick);
	return el;
}

function clearSpeedMenu() {
	document.querySelectorAll('.speed-menu').forEach((el) => el.remove());
}

function mountChoiceMenu(anchorSelector, labels, selectedId, onPick) {
	const anchor = document.querySelector(anchorSelector);
	if (!anchor) {
		state.voiceMenu = false;
		return;
	}
	const menu = document.createElement('div');
	menu.className = 'speed-menu';
	menu.setAttribute('role', 'listbox');
	menu.setAttribute('aria-label', 'voice');
	for (const label of labels) {
		const row = XAI_VOICES.find((item) => item.label === label);
		const selected = row?.id === selectedId;
		const item = button(label, () => onPick(label), selected ? 'primary' : 'ghost');
		item.setAttribute('role', 'option');
		item.setAttribute('aria-selected', selected ? 'true' : 'false');
		menu.append(item);
	}
	document.body.append(menu);
	placeSpeedMenu(menu, anchor, { focus: true });
}

function mountSpeedMenu() {
	clearSpeedMenu();
	if (state.voiceMenu) mountChoiceMenu('.voice-trigger', XAI_VOICES.map((row) => row.label), voiceId(state.voice), (label) => {
		const row = XAI_VOICES.find((item) => item.label === label);
		if (row) setVoice(row.id);
	});
	if (!state.speedMenu) return;
	const anchor = document.querySelector('.speed-trigger');
	if (!anchor) {
		state.speedMenu = false;
		return;
	}
	const menu = document.createElement('div');
	menu.id = 'speed-menu';
	menu.className = 'speed-menu';
	menu.setAttribute('role', 'listbox');
	menu.setAttribute('aria-label', 'playback speed');
	for (const step of SPEED_STEPS) {
		const selected = step === state.speed;
		const item = button(formatSpeed(step), () => setSpeed(step), selected ? 'primary' : 'ghost');
		item.setAttribute('role', 'option');
		item.setAttribute('aria-selected', selected ? 'true' : 'false');
		menu.append(item);
	}
	document.body.append(menu);
	placeSpeedMenu(menu, anchor, { focus: true });
}

function placeSpeedMenu(menu, anchor, opts = {}) {
	if (!menu || !anchor) return;
	const rect = anchor.getBoundingClientRect();
	const vv = window.visualViewport;
	const vh = vv ? vv.height : window.innerHeight;
	const vw = vv ? vv.width : window.innerWidth;
	const originTop = vv ? vv.offsetTop : 0;
	const originLeft = vv ? vv.offsetLeft : 0;
	const margin = 8;
	const dock = document.querySelector('.command-dock');
	const dockTop = dock ? dock.getBoundingClientRect().top : originTop + vh;
	const spaceAbove = Math.max(0, rect.top - originTop - margin);
	const spaceBelow = Math.max(0, Math.min(dockTop, originTop + vh) - rect.bottom - margin);
	const openDown = spaceBelow >= spaceAbove;
	const available = Math.max(44, Math.floor(openDown ? spaceBelow : spaceAbove));
	menu.style.maxHeight = `${available}px`;
	menu.style.minWidth = `${Math.max(88, Math.ceil(rect.width))}px`;
	menu.style.right = `${Math.round(Math.max(margin, originLeft + vw - rect.right))}px`;
	menu.style.left = 'auto';
	if (openDown) {
		menu.style.top = `${Math.round(rect.bottom + 4)}px`;
		menu.style.bottom = 'auto';
	} else {
		menu.style.top = 'auto';
		menu.style.bottom = `${Math.round(originTop + vh - rect.top + 4)}px`;
	}
	const selected = menu.querySelector('[aria-selected="true"]');
	if (selected) {
		const top = selected.offsetTop - (menu.clientHeight - selected.offsetHeight) / 2;
		menu.scrollTop = Math.max(0, top);
		if (opts.focus) selected.focus({ preventScroll: true });
	}
}

function onSpeedMenuKey(event) {
	if (!state.speedMenu) return;
	const menu = document.querySelector('.speed-menu');
	if (!menu) return;
	if (event.key === 'Escape') {
		event.preventDefault();
		state.speedMenu = false;
		render();
		document.querySelector('.speed-trigger')?.focus({ preventScroll: true });
		return;
	}
	if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
	const items = [...menu.querySelectorAll('[role="option"]')];
	if (!items.length) return;
	event.preventDefault();
	const index = items.indexOf(document.activeElement);
	let next = 0;
	if (event.key === 'ArrowDown') next = index < 0 ? 0 : Math.min(items.length - 1, index + 1);
	else if (event.key === 'ArrowUp') next = index < 0 ? items.length - 1 : Math.max(0, index - 1);
	else if (event.key === 'End') next = items.length - 1;
	items[next].focus({ preventScroll: true });
	const top = items[next].offsetTop - (menu.clientHeight - items[next].offsetHeight) / 2;
	menu.scrollTop = Math.max(0, top);
}

function onSpeedMenuPointer(event) {
	if (!state.speedMenu) return;
	const target = event.target;
	if (target?.closest?.('.speed-menu') || target?.closest?.('.speed-trigger')) return;
	state.speedMenu = false;
	render();
}

document.addEventListener('keydown', onSpeedMenuKey);
document.addEventListener('pointerdown', onSpeedMenuPointer);

function setSpeed(speed) {
	state.speed = snapOr(speed);
	state.speedMenu = false;
	audio.playbackRate = state.speed;
	try {
		localStorage.setItem('builder-launcher-web-speed', String(state.speed));
	} catch {
		/* ignore */
	}
	render();
}

function snapOr(speed) {
	return SPEED_STEPS.reduce((best, step) => (Math.abs(step - speed) < Math.abs(best - speed) ? step : best), 1);
}

function playerDurationMs(episode) {
	if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration * 1000;
	return episode?.durationMs || 0;
}

function skipBy(deltaMs) {
	audio.currentTime = clampSkipSeconds(audio.currentTime, deltaMs, audio.duration);
	checkpoint(true);
	updatePlayerChrome();
}

function seekTo(ms) {
	audio.currentTime = Math.max(0, ms / 1000);
	checkpoint(true);
	updatePlayerChrome();
}

function setScrub(t, fill, knob) {
	const pct = `${Math.min(1, Math.max(0, t)) * 100}%`;
	if (fill) fill.style.width = pct;
	if (knob) knob.style.left = pct;
}

function updatePlayerChrome() {
	const bag = podcastsOf(state.doc);
	const episode = bag.episodes.find((item) => item.id === state.episodeId);
	const durMs = playerDurationMs(episode);
	const posMs = audio.currentTime * 1000;
	const el = document.getElementById('play-pos');
	if (el) el.textContent = formatPosition(posMs, durMs);
	setScrub(durMs ? posMs / durMs : 0, document.getElementById('play-scrub-fill'), document.getElementById('play-scrub-knob'));
}

function bindScrub(el, onFraction) {
	const read = (event) => {
		const rect = el.getBoundingClientRect();
		const x = (event.touches ? event.touches[0].clientX : event.clientX) - rect.left;
		onFraction(Math.min(1, Math.max(0, x / rect.width)));
	};
	el.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		el.setPointerCapture?.(event.pointerId);
		read(event);
		const move = (ev) => read(ev);
		const up = () => {
			el.removeEventListener('pointermove', move);
			el.removeEventListener('pointerup', up);
		};
		el.addEventListener('pointermove', move);
		el.addEventListener('pointerup', up);
	});
}

function notesWithTimestamps(plain) {
	const wrap = document.createElement('p');
	const hits = timestamps(plain);
	let i = 0;
	for (const hit of hits) {
		if (hit.start > i) wrap.append(plain.slice(i, hit.start));
		const link = document.createElement('button');
		link.type = 'button';
		link.className = 'stamp';
		link.textContent = hit.raw;
		link.addEventListener('click', () => seekTo(hit.positionMs));
		wrap.append(link);
		i = hit.end;
	}
	if (i < plain.length) wrap.append(plain.slice(i));
	return wrap;
}

function openStock(symbol) {
	state.tab = 'stock';
	state.stockSymbol = String(symbol || '').toUpperCase();
	state.stockRange = '1D';
	state.stockChart = null;
	state.stockDetails = null;
	state.stockScrub = null;
	state.hits = [];
	state.prompt = '$';
	render();
	loadStockChart();
	loadStockDetails();
}

async function loadStockChart() {
	const symbol = state.stockSymbol;
	if (!symbol) return;
	const range = STOCK_RANGES.find((row) => row.label === state.stockRange) || STOCK_RANGES[0];
	try {
		const chart = await fetchYahooChart(symbol, range.range, range.interval);
		if (state.stockSymbol !== symbol) return;
		state.stockChart = chart;
		if (chart) state.quotes = { ...state.quotes, [chart.symbol]: chart };
		if (state.tab === 'stock') render();
	} catch (err) {
		if (state.tab === 'stock') setStatus(err.message || 'Chart failed');
	}
}

async function loadStockDetails() {
	const symbol = state.stockSymbol;
	if (!symbol) return;
	try {
		const [long, vol, funds, market] = await Promise.all([
			fetchYahooChart(symbol, '10y', '1wk').catch(() => null),
			fetchYahooChart(symbol, '3mo', '1d').catch(() => null),
			fetchYahooTimeseries(symbol).catch(() => ({})),
			state.marketPoints
				? Promise.resolve({ points: state.marketPoints })
				: fetchYahooChart(MARKET_SYMBOL, '10y', '1wk').catch(() => null),
		]);
		if (state.stockSymbol !== symbol) return;
		if (market?.points?.length >= 30) state.marketPoints = market.points;
		const extra = funds || {};
		const quote = {
			...(long || vol || {}),
			pe: extra.pe,
			marketCap: extra.marketCap,
			dividendYield: extra.dividendYield,
			eps: extra.eps,
			beta: beta(long?.points || [], state.marketPoints || market?.points || []),
			avgVolume: avgVolume(vol?.volumes || []),
		};
		state.stockDetails = {
			quote,
			cagr: performance(long?.points || [], quote.price),
		};
		if (state.tab === 'stock') render();
	} catch {
		/* keep chart-only stats */
	}
}

async function fetchYahooChart(symbol, range, interval) {
	const url = state.api
		? `/api/yahoo/chart?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=${interval}`
		: `${YAHOO_CHART}/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=true`;
	return parseYahooChart(await fetchText(url));
}

async function fetchYahooTimeseries(symbol) {
	const now = Math.floor(Date.now() / 1000);
	const start = now - 400 * 86_400;
	const types = 'trailingPeRatio,trailingMarketCap,trailingDividendYield,trailingDilutedEPS';
	const url = state.api
		? `/api/yahoo/timeseries?symbol=${encodeURIComponent(symbol)}`
		: `${YAHOO_TIMESERIES}/${encodeURIComponent(symbol)}?symbol=${encodeURIComponent(symbol)}&type=${types}&period1=${start}&period2=${now}`;
	return parseTimeseries(await fetchText(url));
}

function stockQuote() {
	const extra = state.stockDetails?.quote || {};
	const day = state.stockChart || state.quotes[state.stockSymbol] || {};
	return {
		...day,
		pe: extra.pe,
		marketCap: extra.marketCap,
		dividendYield: extra.dividendYield,
		eps: extra.eps,
		beta: extra.beta,
		avgVolume: extra.avgVolume,
		extendedLabel: day.extendedLabel || extra.extendedLabel,
		extendedPrice: day.extendedPrice ?? extra.extendedPrice,
		extendedChange: day.extendedChange ?? extra.extendedChange,
		extendedPercent: day.extendedPercent ?? extra.extendedPercent,
	};
}

function stockDetailScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'stock-detail';
	const list = watchlist(state.doc);
	const item = list.find((row) => String(row.symbol).toUpperCase() === state.stockSymbol) || { symbol: state.stockSymbol, name: '' };
	const live = stockQuote();
	const points = state.stockChart?.points || [];
	const mark = state.stockScrub != null ? points[state.stockScrub] : null;
	const price = mark?.close ?? live.price ?? item.price;
	const base = scrubBaseline(points, state.stockRange, live.previousClose);
	const change = mark && base ? mark.close - base : live.change;
	const pct = mark && base ? ((mark.close - base) / base) * 100 : live.changePercent ?? item.changePercent;
	const up = (pct ?? 0) >= 0;
	const symbol = document.createElement('h2');
	symbol.textContent = live.symbol || state.stockSymbol;
	const name = document.createElement('p');
	name.className = 'hint';
	name.textContent = live.name || item.name || '';
	const priceEl = document.createElement('h2');
	priceEl.id = 'stock-price';
	priceEl.textContent = formatPrice(price, live.currency || item.currency);
	const changeEl = document.createElement('p');
	changeEl.id = 'stock-change';
	changeEl.className = `hint ${up ? 'up' : 'down'}`;
	changeEl.textContent = [formatChange(change), formatPercent(pct)].filter(Boolean).join('  ');
	wrap.append(symbol, name, priceEl, changeEl);
	const date = document.createElement('p');
	date.className = 'hint';
	date.id = 'stock-date';
	date.textContent = mark ? formatChartTime(mark.time, state.stockRange) : '';
	wrap.append(date);
	const extended = document.createElement('p');
	extended.id = 'stock-extended';
	const extLine = mark ? '' : formatExtended(live);
	extended.className = `hint ${(live.extendedChange ?? 0) >= 0 ? 'up' : 'down'}`;
	extended.textContent = extLine;
	if (!extLine) extended.classList.add('hidden');
	wrap.append(extended);
	wrap.append(stockChartEl(points, up, state.stockScrub));
	const ranges = document.createElement('div');
	ranges.className = 'ranges';
	for (const row of STOCK_RANGES) {
		const btn = button(row.label, () => {
			state.stockRange = row.label;
			state.stockScrub = null;
			state.stockChart = null;
			render();
			loadStockChart();
		}, row.label === state.stockRange ? 'primary' : 'ghost');
		ranges.append(btn);
	}
	wrap.append(ranges);
	for (const row of quoteStats(live)) wrap.append(statRow(row));
	const cagrHead = document.createElement('p');
	cagrHead.className = 'hint cagr-label';
	cagrHead.textContent = 'CAGR';
	wrap.append(cagrHead);
	for (const row of cagrStats(state.stockDetails?.cagr)) wrap.append(statRow(row));
	return wrap;
}

function statRow(row) {
	const line = document.createElement('div');
	line.className = 'stat-row';
	const left = document.createElement('div');
	left.innerHTML = `<span class="hint">${row.leftLabel}</span><div>${row.leftValue}</div>`;
	const right = document.createElement('div');
	right.className = 'stat-right';
	right.innerHTML = `<span class="hint">${row.rightLabel}</span><div>${row.rightValue}</div>`;
	line.append(left, right);
	return line;
}

function stockChartEl(points, up, selectedIndex) {
	const box = document.createElement('div');
	box.className = `stock-chart${up ? ' up' : ' down'}`;
	if (!points.length) {
		box.append(empty('Loading chart…'));
		return box;
	}
	const w = 320;
	const h = 140;
	const ys = points.map((p) => p.close);
	const min = Math.min(...ys);
	const max = Math.max(...ys);
	const span = max - min || 1;
	const dx = points.length > 1 ? w / (points.length - 1) : w;
	const coords = points.map((p, i) => {
		const x = i * dx;
		const y = h - ((p.close - min) / span) * h;
		return [x, y];
	});
	const line = coords.map((c, i) => `${i ? 'L' : 'M'}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ');
	const fill = `${line} L${w},${h} L0,${h} Z`;
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
	svg.setAttribute('preserveAspectRatio', 'none');
	svg.innerHTML = `<path class="fill" d="${fill}"></path><path class="line" d="${line}"></path>`;
	if (selectedIndex != null && coords[selectedIndex]) {
		const [x, y] = coords[selectedIndex];
		svg.innerHTML += `<line class="mark" x1="${x}" x2="${x}" y1="0" y2="${h}"></line><circle class="mark" cx="${x}" cy="${y}" r="3.5"></circle>`;
	}
	bindScrub(box, (t) => {
		state.stockScrub = indexAt(t * 100, 100, points.length);
		paintStockScrub(points);
	});
	box.addEventListener('pointerup', () => {
		state.stockScrub = null;
		paintStockScrub(points);
	});
	box.append(svg);
	return box;
}

function paintStockScrub(points) {
	const live = stockQuote();
	const mark = state.stockScrub != null ? points[state.stockScrub] : null;
	const price = mark?.close ?? live.price;
	const base = scrubBaseline(points, state.stockRange, live.previousClose);
	const change = mark && base ? mark.close - base : live.change;
	const pct = mark && base ? ((mark.close - base) / base) * 100 : live.changePercent;
	const up = (pct ?? 0) >= 0;
	const priceEl = document.getElementById('stock-price');
	const changeEl = document.getElementById('stock-change');
	const dateEl = document.getElementById('stock-date');
	if (priceEl) priceEl.textContent = formatPrice(price, live.currency);
	if (changeEl) {
		changeEl.className = `hint ${up ? 'up' : 'down'}`;
		changeEl.textContent = [formatChange(change), formatPercent(pct)].filter(Boolean).join('  ');
	}
	if (dateEl) dateEl.textContent = mark ? formatChartTime(mark.time, state.stockRange) : '';
	const extEl = document.getElementById('stock-extended');
	if (extEl) {
		const line = mark ? '' : formatExtended(live);
		extEl.textContent = line;
		extEl.classList.toggle('hidden', !line);
	}
}

function fileInput() {
	const input = document.createElement('input');
	input.type = 'file';
	input.accept = '.enc,.json,application/json,application/octet-stream';
	input.addEventListener('change', async () => {
		const file = input.files?.[0];
		if (!file) return;
		try {
			const buf = new Uint8Array(await file.arrayBuffer());
			if (file.name.endsWith('.json') || decodeUtf8(buf.subarray(0, 1)) === '{') {
				state.doc = JSON.parse(decodeUtf8(buf));
			} else {
				if (!state.creds.encryptionKey) throw new Error('Set encryption key first, then open the .enc file.');
				state.doc = JSON.parse(decodeUtf8(await decrypt(buf, state.creds.encryptionKey)));
			}
			state.dirty = false;
			saveSnapshot(state.doc);
			state.tab = 'home';
			setStatus(pulledLabel(state.doc));
			refreshQuotes();
		} catch (err) {
			setStatus(statusFromError(err));
		}
	});
	input.click();
}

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
};
let syncingVideo = false;

function videoUsesMuxed() {
	return Boolean(videoSpeak.muxed && !videoSpeak.audioOnly && videoSpeak.picture);
}

function videoUsesSplit() {
	return Boolean(!videoSpeak.muxed && !videoSpeak.audioOnly && videoSpeak.picture && videoSpeak.audioUrl);
}

function updateVideoPlayButton() {
	const btn = document.getElementById('video-play-btn');
	if (!btn) return;
	const playing = videoSpeak.playing && videoSpeak.id === state.videoId;
	btn.textContent = playing ? 'pause' : 'play';
}

function notifyVideoState(playing) {
	videoSpeak.playing = playing;
	if (playbackOwner === 'video' && navigator.mediaSession) {
		navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
	}
	if (state.tab === 'video') updateVideoPlayButton();
	else render();
}

function pauseSavedVideo() {
	syncingVideo = true;
	try {
		videoEl.pause();
		videoAudio.pause();
	} finally {
		syncingVideo = false;
	}
	notifyVideoState(false);
}

function resumeSavedVideo() {
	if (!videoSpeak.id) return Promise.resolve();
	playbackOwner = 'video';
	readStop(true);
	audio.pause();
	if (videoUsesMuxed()) {
		videoAudio.pause();
		return videoEl.play();
	}
	if (videoUsesSplit()) {
		videoEl.muted = true;
		if (Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.3) {
			try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
		}
		return Promise.all([videoEl.play().catch(() => {}), videoAudio.play()]);
	}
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

videoEl.addEventListener('play', () => {
	if (videoUsesSplit() && !syncingVideo) {
		syncingVideo = true;
		try {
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
	if (videoUsesSplit() && !syncingVideo) {
		syncingVideo = true;
		try {
			if (!videoAudio.paused) videoAudio.pause();
		} finally {
			syncingVideo = false;
		}
	}
	if (videoUsesMuxed() || videoUsesSplit()) notifyVideoState(false);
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
});
videoEl.addEventListener('waiting', () => {
	if (videoUsesSplit() && !syncingVideo && !videoAudio.paused) {
		syncingVideo = true;
		try { videoAudio.pause(); } finally { syncingVideo = false; }
	}
});
videoEl.addEventListener('playing', () => {
	if (videoUsesSplit() && !syncingVideo) {
		syncingVideo = true;
		try {
			if (Math.abs(videoAudio.currentTime - videoEl.currentTime) > 0.3) {
				try { videoAudio.currentTime = videoEl.currentTime; } catch { /* ignore */ }
			}
			if (videoAudio.paused && !videoEl.paused) videoAudio.play().catch(() => {});
		} finally {
			syncingVideo = false;
		}
	}
});
videoEl.addEventListener('ratechange', () => {
	if (videoUsesSplit()) videoAudio.playbackRate = videoEl.playbackRate;
});

videoAudio.addEventListener('play', () => {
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
	if (videoUsesSplit() && !syncingVideo && !videoEl.paused) {
		syncingVideo = true;
		try { videoEl.pause(); } finally { syncingVideo = false; }
	}
	if (!videoUsesMuxed()) notifyVideoState(false);
});

async function resolveVideo(raw) {
	const res = await apiFetch(`/api/videos/resolve?url=${encodeURIComponent(raw)}`, {
		token: state.account?.token || '',
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error || 'Could not play that video.');
	return data;
}

async function submitVideo(text) {
	const raw = String(text || '').trim();
	if (!raw) return;
	state.busy = true;
	setStatus('Opening video…');
	try {
		const picked = await resolveVideo(raw);
		const id = `v${picked.id}`;
		const bag = videosOf(state.doc);
		mutate({
			videos: {
				videos: addVideo(bag.videos, {
					id,
					url: `https://www.youtube.com/watch?v=${picked.id}`,
					title: picked.title,
					author: picked.author,
					durationMs: picked.durationMs,
				}),
				deletedIds: deletedVideoIdsAfterAdd(bag.deletedIds, id),
				deletedAt: deletedVideoAtAfterAdd(bag.deletedAt, id),
			},
		});
		state.videoId = id;
		state.draft = '';
		go('video');
		await playSavedVideo(videosOf(state.doc).videos.find((item) => item.id === id), Boolean(videoSpeak.audioOnly), picked);
	} catch (err) {
		setStatus(err.message || 'Could not play that video.');
	} finally {
		state.busy = false;
	}
}

async function playSavedVideo(video, audioOnly = false, resolved = null) {
	if (!video) return;
	playbackOwner = 'video';
	readStop(true);
	audio.pause();
	let picked = resolved || (videoSpeak.id === video.id ? videoSpeak.picked : null);
	if (!picked) {
		try {
			picked = await resolveVideo(video.url);
		} catch (err) {
			if (playbackOwner !== 'video') return;
			throw err;
		}
	}
	if (playbackOwner !== 'video') return;
	const plan = videoPlaybackPlan(picked, audioOnly);
	videoSpeak.id = video.id;
	videoSpeak.title = video.title;
	videoSpeak.audioOnly = Boolean(audioOnly);
	videoSpeak.picture = plan.videoUrl;
	videoSpeak.audioUrl = plan.audioUrl;
	videoSpeak.muxed = Boolean(picked.muxed);
	videoSpeak.picked = picked;
	if (plan.useVideo) {
		videoEl.muted = plan.muteVideo;
		if (!sameMediaSrc(videoEl, plan.videoUrl)) videoEl.src = plan.videoUrl;
	} else {
		videoEl.pause();
	}
	if (plan.useAudio) {
		if (!sameMediaSrc(videoAudio, plan.audioUrl)) videoAudio.src = plan.audioUrl;
	} else {
		videoAudio.pause();
	}
	render();
	if (plan.useVideo && !plan.useAudio) {
		await videoEl.play();
	} else if (plan.useVideo && plan.useAudio) {
		await Promise.all([videoEl.play().catch(() => {}), videoAudio.play()]);
	} else if (plan.useAudio) {
		await videoAudio.play();
	}
	if (playbackOwner !== 'video') {
		pauseSavedVideo();
		return;
	}
	publishVideoSession(video);
	updateVideoPlayButton();
}

async function toggleVideoAudioOnly(video) {
	const nextAudioOnly = !videoSpeak.audioOnly;
	const active = videoSpeak.id === video.id && videoSpeak.picked;
	if (!active) {
		videoSpeak.audioOnly = nextAudioOnly;
		render();
		return;
	}
	const pos = videoUsesMuxed() ? videoEl.currentTime : videoAudio.currentTime;
	const wasPlaying = videoSpeak.playing;
	pauseSavedVideo();
	const plan = videoPlaybackPlan(videoSpeak.picked, nextAudioOnly);
	videoSpeak.audioOnly = nextAudioOnly;
	videoSpeak.picture = plan.videoUrl;
	videoSpeak.audioUrl = plan.audioUrl;
	if (plan.useVideo) {
		videoEl.muted = plan.muteVideo;
		if (!sameMediaSrc(videoEl, plan.videoUrl)) videoEl.src = plan.videoUrl;
		seekVideoWhenReady(videoEl, pos);
	}
	if (plan.useAudio) {
		if (!sameMediaSrc(videoAudio, plan.audioUrl)) videoAudio.src = plan.audioUrl;
		seekVideoWhenReady(videoAudio, pos);
	}
	render();
	if (wasPlaying) {
		await resumeSavedVideo().catch((err) => setStatus(err.message || 'Could not play that video.'));
	}
}

function removeVideo(id) {
	if (videoSpeak.id === id) {
		pauseSavedVideo();
		videoSpeak.id = null;
		videoSpeak.title = '';
		videoSpeak.picture = '';
		videoSpeak.audioUrl = '';
		videoSpeak.muxed = false;
		videoSpeak.picked = null;
	}
	if (state.videoId === id) state.videoId = null;
	const current = videosOf(state.doc);
	mutate({ videos: deleteVideo(current, id, Date.now()) });
	if (state.tab === 'video') go('videos');
}

const readSpeak = {
	id: null,
	chunks: [],
	text: '',
	index: 0,
	positionMs: 0,
	durationMs: 0,
	playing: false,
	timer: null,
	token: 0,
	engine: null,
};

function readStop(save) {
	readSpeak.playing = false;
	if (playbackOwner === 'article' && navigator.mediaSession) navigator.mediaSession.playbackState = 'paused';
	readSpeak.token += 1;
	if (readSpeak.timer) clearInterval(readSpeak.timer);
	readSpeak.timer = null;
	if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
	if (readSpeak.audio) {
		readSpeak.audio.pause();
		readSpeak.audio = null;
	}
	if (save) readCheckpoint(true);
}

function readCheckpoint(force) {
	if (!readSpeak.id || !state.doc) return;
	const now = Date.now();
	if (!force && now - (readSpeak.savedAt || 0) < 5000) return;
	readSpeak.savedAt = now;
	const bag = readsOf(state.doc);
	const next = { articleId: readSpeak.id, positionMs: readSpeak.positionMs, updatedAt: now };
	state.doc = { ...state.doc, reads: { ...bag, progress: upsertReadProgress(bag.progress, next) } };
	state.dirty = true;
	saveSnapshot(state.doc);
	maybeSyncSave();
	paintReadPos();
}

function paintReadPos() {
	const el = document.getElementById('play-pos');
	if (el) el.textContent = positionLabel(readSpeak.positionMs, readSpeak.durationMs);
	const fill = document.getElementById('play-scrub-fill');
	const knob = document.getElementById('play-scrub-knob');
	if (fill && knob) setScrub(readSpeak.durationMs ? readSpeak.positionMs / readSpeak.durationMs : 0, fill, knob);
	document.querySelectorAll('.read-sentence').forEach((node) => {
		node.classList.toggle('read-current', Number(node.dataset.i) === readSpeak.index && readSpeak.playing);
	});
	publishArticlePosition();
}

let readingPlacedFor = null;
let readingRestoreScroll = null;
let readingUserMoved = false;
let readingSavedAt = 0;
let readingSavedPos = -1;

function saveReadingPlace(force) {
	if (state.tab !== 'article' || !state.articleId || !state.doc) return;
	if (readSpeak.playing && readSpeak.id === state.articleId) return;
	const article = readsOf(state.doc).articles.find((item) => item.id === state.articleId);
	if (!article) return;
	const pos = readingPositionMs(article);
	if (pos == null) return;
	const now = Date.now();
	if (!shouldSaveReading(readingSavedAt, now, readingSavedPos, pos, readingUserMoved, force, PLAY_SAVE_MS)) return;
	readingSavedAt = now;
	readingSavedPos = pos;
	const bag = readsOf(state.doc);
	const next = { articleId: article.id, positionMs: pos, updatedAt: now };
	state.doc = { ...state.doc, reads: { ...bag, progress: upsertReadProgress(bag.progress, next) } };
	state.dirty = true;
	saveSnapshot(state.doc);
	maybeSyncSave();
}

function readingPositionMs(article) {
	const mainEl = document.querySelector('main');
	if (!mainEl) return null;
	const nodes = [...document.querySelectorAll('.read-sentence')];
	if (!nodes.length) return 0;
	const viewportTop = mainEl.getBoundingClientRect().top;
	const sentences = nodes.map((node) => ({
		start: Number(node.dataset.start || 0),
		top: node.getBoundingClientRect().top,
	}));
	return positionMsAtChar(article.text, readingCharAt(sentences, viewportTop));
}

function restoreReadingPlace() {
	if (state.tab !== 'article') {
		readingPlacedFor = null;
		return;
	}
	if (!state.articleId || readingPlacedFor === state.articleId) return;
	const article = readsOf(state.doc).articles.find((item) => item.id === state.articleId);
	const mainEl = document.querySelector('main');
	if (!article || !mainEl) return;
	const saved = progressFor(readsOf(state.doc).progress, article.id)?.positionMs || 0;
	const rows = readChunks(article.text);
	const index = chunkIndexAt(rows, saved);
	const node = mainEl.querySelector(`.read-sentence[data-i="${index}"]`);
	readingSavedPos = saved;
	readingSavedAt = Date.now();
	readingUserMoved = false;
	if (node && saved > 0) {
		const top = node.getBoundingClientRect().top;
		const viewportTop = mainEl.getBoundingClientRect().top;
		mainEl.scrollTop = scrollForReadingChar(
			mainEl.scrollTop,
			[{ topPx: Math.round(top - viewportTop), start: 1 }],
			1,
		);
	}
	readingRestoreScroll = mainEl.scrollTop;
	readingPlacedFor = state.articleId;
}

function bindReadingPlace() {
	const mainEl = document.querySelector('main');
	if (!mainEl || state.tab !== 'article') return;
	mainEl.addEventListener('scroll', () => {
		if (readingPlacedFor !== state.articleId || readingRestoreScroll == null) return;
		if (readingMoved(readingRestoreScroll, mainEl.scrollTop)) readingUserMoved = true;
		saveReadingPlace(false);
	}, { passive: true });
}

async function ensureSpeech() {
	let settings = aiView();
	if (needsRefresh(settings)) {
		const plan = refreshPlan(settings);
		if (plan) {
			try {
				const tokens = await apiJson('/api/ai/refresh', { method: 'POST', body: plan, timeout: 20_000 });
				settings = applyRefresh(settings, tokens);
				writeAiSettings(settings);
			} catch (err) {
				if (!String(settings.apiKey || '').trim()) throw err;
			}
		}
	}
	const plan = speechPlan(settings);
	if (plan.error) throw new Error(plan.error);
	if (plan.engine === 'browser') return plan;
	const bearer = bearerForSpeech(settings, plan);
	if (!bearer) throw new Error(plan.error || 'Sign in to xAI in settings, then sync.');
	return { ...plan, bearer };
}

function bearerForSpeech(settings, plan) {
	if (plan.engine === 'groq') return String(settings.apiKey || '').trim();
	if (String(settings?.provider || '').toUpperCase() === 'XAI') return String(settings.oauthAccess || settings.apiKey || '').trim();
	return String(settings.oauthAccess || '').trim();
}

async function fetchSpeech(plan, text) {
	const headers = { accept: 'audio/mpeg, audio/wav, application/json', 'content-type': 'application/json' };
	if (state.account?.token) headers.authorization = `Bearer ${state.account.token}`;
	const res = await fetch('/api/ai/speech', {
		method: 'POST',
		headers,
		body: JSON.stringify({ provider: plan.provider, bearer: plan.bearer, text, speed: state.speed || 1, voice: voiceId(state.voice) }),
		credentials: 'include',
		cache: 'no-store',
		signal: AbortSignal.timeout(AI_TIMEOUT_MS),
	});
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new Error(body.error || 'Could not speak that paragraph.');
	}
	return URL.createObjectURL(await res.blob());
}

const clipUrls = new Map();
const audioJobs = new Map();
const audioProbes = new Set();

function audioJobKey(article, voice = state.voice) {
	return `${article.id}:${voiceId(voice)}:${speechHash(article.text)}`;
}

function audioJob(article) {
	return audioJobs.get(audioJobKey(article)) || null;
}

function setAudioJob(key, job) {
	audioJobs.set(key, job);
	paintAudio(job.articleId);
	if (job.status === 'preparing' || job.status === 'failed') noteStatus(audioProgressLabel(job));
	else if (/^(preparing audio|ready to play|audio failed)/.test(String(state.status || ''))) noteStatus('');
}

function paintAudio(articleId) {
	if (!articleId) return;
	const article = readsOf(state.doc).articles.find((item) => item.id === articleId);
	const job = article ? audioJob(article) : null;
	const label = audioProgressLabel(job);
	const selector = `[data-audio-for="${CSS.escape(articleId)}"]`;
	document.querySelectorAll(selector).forEach((el) => {
		el.textContent = label;
		el.hidden = !label;
		el.classList.toggle('down', job?.status === 'failed');
	});
	paintArticleDownload(articleId);
}

function audioState(article) {
	const el = document.createElement('span');
	el.className = 'sub audio-state';
	el.dataset.audioFor = article.id;
	const job = audioJob(article);
	const label = audioProgressLabel(job);
	el.textContent = label;
	el.hidden = !label;
	if (job?.status === 'failed') el.classList.add('down');
	return el;
}

function probeAudio(article) {
	if (!signedIn() || !article?.text) return;
	const key = audioJobKey(article);
	const current = audioJobs.get(key);
	if (audioProbes.has(key) || current?.status === 'preparing' || current?.status === 'failed' || current?.status === 'ready') return;
	audioProbes.add(key);
	const voice = voiceId(state.voice);
	const hash = speechHash(article.text);
	const total = storedPieces(article.text).length;
	apiFetch(`/api/articles/audio?${new URLSearchParams({ id: article.id, voice, hash })}`, {
		token: state.account?.token || '',
	})
		.then((res) => (res.ok ? res.json() : null))
		.then((body) => {
			if (!body || audioJobs.get(key)?.status === 'preparing' || audioJobs.get(key)?.status === 'failed') return;
			const done = Array.isArray(body.ready) ? body.ready.length : 0;
			if (total && done >= total) setAudioJob(key, { status: 'ready', done: total, total, articleId: article.id });
			else if (done > 0) setAudioJob(key, { status: 'preparing', done, total, articleId: article.id });
		})
		.catch(() => {});
}

const speechRuns = new Map();
const CLIP_HOLD = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

function clipKey(article, index) {
	return `${article.id}:${voiceId(state.voice)}:${speechHash(article.text)}:${index}`;
}

function cachedClip(article, index) {
	return clipUrls.get(clipKey(article, index)) || '';
}

function cachedIndexes(article, total) {
	const ready = [];
	for (let i = 0; i < total; i += 1) if (clipUrls.has(clipKey(article, i))) ready.push(i);
	return ready;
}

function speechRun(article, plan) {
	const key = audioJobKey(article);
	let run = speechRuns.get(key);
	if (!run) {
		run = { key, plan, prefer: null, waiters: new Map(), pumping: false };
		speechRuns.set(key, run);
	}
	if (plan) run.plan = plan;
	return run;
}

function requestClip(article, index, plan) {
	const cached = cachedClip(article, index);
	if (cached) return Promise.resolve(cached);
	const run = speechRun(article, plan);
	run.prefer = index;
	return new Promise((resolve, reject) => {
		const waiters = run.waiters.get(index) || [];
		waiters.push({ resolve, reject });
		run.waiters.set(index, waiters);
		pumpSpeech(article, run);
	});
}

function pumpSpeech(article, run) {
	if (run.pumping) return;
	run.pumping = true;
	drainSpeech(article, run);
}

async function drainSpeech(article, run) {
	const pieces = storedRows(article.text);
	try {
		while (true) {
			const ready = cachedIndexes(article, pieces.length);
			const index = nextSpeechIndex(pieces.length, ready, run.prefer);
			if (index < 0) {
				setAudioJob(run.key, { status: 'ready', done: pieces.length, total: pieces.length, articleId: article.id });
				break;
			}
			if (run.prefer === index) run.prefer = null;
			setAudioJob(run.key, { status: 'preparing', done: ready.length, total: pieces.length, articleId: article.id });
			const url = await loadStoredClip(article, index, run.plan, voiceId(state.voice), speechHash(article.text));
			const waiters = run.waiters.get(index) || [];
			run.waiters.delete(index);
			waiters.forEach((waiter) => waiter.resolve(url));
			setAudioJob(run.key, {
				status: 'preparing',
				done: cachedIndexes(article, pieces.length).length,
				total: pieces.length,
				articleId: article.id,
			});
		}
	} catch (err) {
		const message = err.message || 'Could not prepare audio.';
		const done = cachedIndexes(article, storedRows(article.text).length).length;
		setAudioJob(run.key, {
			status: 'failed',
			done,
			total: storedRows(article.text).length,
			error: message,
			articleId: article.id,
		});
		for (const waiters of run.waiters.values()) waiters.forEach((waiter) => waiter.reject(err));
		run.waiters.clear();
	} finally {
		run.pumping = false;
		const pieces = storedRows(article.text);
		if (nextSpeechIndex(pieces.length, cachedIndexes(article, pieces.length), run.prefer) >= 0 && run.waiters.size) {
			pumpSpeech(article, run);
		}
	}
}

async function storedClip(article, index, plan) {
	return requestClip(article, index, plan);
}

function canLiveStream() {
	return Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);
}

function armLive(article, token) {
	liveAudio.id = article.id;
	liveAudio.token = token;
	liveAudio.open = false;
	liveAudio.pending = [];
	liveAudio.finished = false;
}

function pushLiveChunk(id, token, bytes, done) {
	if (liveAudio.id !== id || String(liveAudio.token) !== String(token)) return;
	const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
	if (!sw) return;
	if (done) {
		liveAudio.finished = true;
		if (liveAudio.open) sw.postMessage({ type: 'live-audio', id, token, done: true });
		return;
	}
	if (!bytes || attachTruncatedSpeech()) return;
	const chunk = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
	if (!liveAudio.open) {
		liveAudio.pending.push(chunk);
		return;
	}
	sw.postMessage({ type: 'live-audio', id, token, chunk }, [chunk.buffer]);
}

function storedReady(article, index) {
	const job = audioJob(article);
	if (!job || job.status === 'failed') return false;
	return job.status === 'ready' || Number(job.done) > index;
}

async function storeArticleAudio(article, voice, hash, index, blob) {
	const query = new URLSearchParams({ id: article.id, voice, hash, index: String(index) });
	const res = await apiFetch(`/api/articles/audio?${query}`, {
		method: 'POST',
		headers: { accept: 'application/json', 'content-type': 'audio/mpeg' },
		body: blob,
		token: state.account?.token || '',
		timeout: 60_000,
	});
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new Error(body.error || 'Could not save audio.');
	}
}

async function loadStoredClip(article, index, plan, voice, hash) {
	const query = new URLSearchParams({ id: article.id, voice, hash, index: String(index) });
	let res = await apiFetch(`/api/articles/audio?${query}`, { token: state.account?.token || '' });
	if (res.status === 404) {
		await requestBackendSpeech(article);
		const url = storedFileUrl(article, index);
		clipUrls.set(`${article.id}:${voice}:${hash}:${index}`, url);
		return url;
	}
	if (!res.ok) throw new Error('Could not load saved audio.');
	await res.body?.cancel?.();
	const url = storedFileUrl(article, index);
	clipUrls.set(`${article.id}:${voice}:${hash}:${index}`, url);
	return url;
}

function requestBackendSpeech(article) {
	return apiFetch('/api/articles/audio', {
		method: 'POST',
		headers: { accept: 'application/json', 'content-type': 'application/json' },
		body: JSON.stringify({ id: article.id, text: article.text, voice: voiceId(state.voice) }),
		token: state.account?.token || '',
		timeout: SPEECH_WAIT_MS,
	}).then(async (res) => {
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.error || 'Could not prepare audio.');
		return body;
	});
}

function prepareArticleAudio(article) {
	if (!signedIn() || !article?.text) return;
	const key = audioJobKey(article);
	if (audioJobs.get(key)?.status === 'ready' || speechRuns.get(key)?.pumping) return;
	const pieces = storedRows(article.text);
	setAudioJob(key, {
		status: 'preparing',
		done: cachedIndexes(article, pieces.length).length,
		total: pieces.length,
		articleId: article.id,
	});
	requestBackendSpeech(article)
		.then(() => {
			setAudioJob(key, { status: 'ready', done: pieces.length, total: pieces.length, articleId: article.id });
		})
		.catch((err) => {
			const message = err.message || 'Could not prepare audio.';
			setAudioJob(key, {
				status: 'failed',
				done: cachedIndexes(article, pieces.length).length,
				total: pieces.length,
				error: message,
				articleId: article.id,
			});
		});
}

function speakReadChunk() {
	const row = readSpeak.chunks[readSpeak.index];
	if (!row || !readSpeak.playing) {
		readSpeak.playing = false;
		readCheckpoint(true);
		paintReadPos();
		const toggle = document.querySelector('.play-toggle');
		if (toggle) {
			toggle.setAttribute('aria-label', 'play');
			toggle.innerHTML = playPauseSvg(false);
		}
		return;
	}
	if (readSpeak.stored) speakStoredChunk(row);
	else if (readSpeak.engine === 'browser') speakBrowserChunk(row);
	else speakRemoteChunk(row);
}

function speakBrowserChunk(row) {
	if (typeof speechSynthesis === 'undefined') {
		setStatus('This browser has no speech.');
		readSpeak.playing = false;
		return;
	}
	const utter = new SpeechSynthesisUtterance(readSpeak.text.slice(row.start, row.end));
	utter.rate = state.speed || 1;
	utter.onstart = () => {
		readSpeak.positionMs = row.startMs;
		readCheckpoint(false);
		paintReadPos();
	};
	utter.onend = () => {
		if (!readSpeak.playing) return;
		advanceRead(row);
	};
	utter.onerror = () => {
		readSpeak.playing = false;
		readCheckpoint(true);
	};
	speechSynthesis.speak(utter);
}

function speakStoredChunk(row) {
	const token = readSpeak.token;
	const article = readSpeak.article;
	paintReadPos();
	const ready = storedReady(article, row.index);
	const kind = playbackKind({ ready, canLive: canLiveStream() });
	if (kind === 'stored') {
		playAccountUrl(storedFileUrl(article, row.index), row, token);
		return;
	}
	if (kind === 'live') {
		if (liveAudio.id !== article.id || String(liveAudio.token) !== String(token)) armLive(article, token);
		playAccountUrl(liveAudioPath(article.id, token), row, token);
	}
	storedClip(article, row.index, readSpeak.plan)
		.then((url) => {
			if (!readSpeak.playing || readSpeak.token !== token) return;
			if (kind === 'live' && (liveAudio.finished || liveAudio.pending.length)) return;
			playAccountUrl(url, row, token);
		})
		.catch((err) => {
			if (readSpeak.token !== token) return;
			readSpeak.playing = false;
			const message = err.message || 'Could not play saved audio.';
			failStoredPlay(article, message);
			setStatus(message);
			readCheckpoint(true);
			paintReadPos();
		});
}

function storedFileUrl(article, index) {
	const voice = voiceId(state.voice);
	const hash = speechHash(article.text);
	return `/api/articles/audio?${new URLSearchParams({ id: article.id, voice, hash, index: String(index) })}`;
}

function sameMediaSrc(clip, url) {
	try {
		return new URL(clip.src).href === new URL(url, location.href).href;
	} catch {
		return clip.src === url;
	}
}

function audibleClip() {
	const clip = readSpeak.audio;
	return Boolean(clip && !clip.paused && clip.volume > 0 && clip.src && !sameMediaSrc(clip, CLIP_HOLD));
}

function failStoredPlay(article, message) {
	const key = audioJobKey(article);
	const current = audioJobs.get(key) || {};
	setAudioJob(key, {
		status: 'failed',
		done: current.done || 0,
		total: current.total || storedPieces(article.text).length,
		error: message,
		articleId: article.id,
	});
}

let playGen = 0;

function playAccountUrl(url, row, token) {
	const clip = readSpeak.audio || new Audio();
	readSpeak.audio = clip;
	const gen = ++playGen;
	readSpeak.partial = false;
	clip.loop = false;
	clip.volume = 1;
	clip.playbackRate = ttsSpeed(state.speed);
	clip.ontimeupdate = () => {
		if (readSpeak.token !== token || staleMediaError(playGen, gen)) return;
		const clipMs = Math.max(0, (row.endMs || 0) - (row.startMs || 0));
		const audioDur = Number.isFinite(clip.duration) ? clip.duration * 1000 : 0;
		const played = (row.startMs || 0) + playedWordMs(clip.currentTime * 1000, audioDur, clipMs);
		if (!shouldCheckpointArticle(played, readSpeak.pendingWordMs)) return;
		readSpeak.pendingWordMs = 0;
		readSpeak.positionMs = played;
		paintReadPos();
		readCheckpoint(false);
	};
	clip.onended = () => {
		if (!readSpeak.playing || readSpeak.token !== token || staleMediaError(playGen, gen)) return;
		advanceRead(row);
	};
	clip.onerror = () => {
		if (!readSpeak.playing || readSpeak.token !== token || staleMediaError(playGen, gen)) return;
		if (!mediaErrorStopsPlayback(clip.error && clip.error.code, false)) return;
		if (String(url).includes('/api/articles/live')) return;
		readSpeak.playing = false;
		const message = 'Could not play saved audio.';
		failStoredPlay(readSpeak.article, message);
		setStatus(message);
		readCheckpoint(true);
		paintReadPos();
	};
	if (!sameMediaSrc(clip, url)) clip.src = url;
	const word = readSpeak.pendingWordMs > (row.startMs || 0) ? readSpeak.pendingWordMs : readSpeak.positionMs;
	const into = Math.max(0, word - (row.startMs || 0));
	const applyOffset = () => {
		if (readSpeak.token !== token || staleMediaError(playGen, gen)) return;
		if (!(readSpeak.pendingWordMs > (row.startMs || 0))) return;
		if (!Number.isFinite(clip.duration) || clip.duration <= 0) return;
		const seconds = articleAudioSeekSec(readSpeak.pendingWordMs, row.startMs, row.endMs, clip.duration);
		if (seconds > 0.25 && Math.abs(clip.currentTime - seconds) > 0.25) clip.currentTime = seconds;
	};
	readSpeak.seekAbort?.abort();
	if (into > 250) {
		readSpeak.pendingWordMs = word;
		const seekAbort = new AbortController();
		readSpeak.seekAbort = seekAbort;
		applyOffset();
		clip.addEventListener('loadedmetadata', applyOffset, { signal: seekAbort.signal });
		clip.addEventListener('durationchange', applyOffset, { signal: seekAbort.signal });
	}
	const pending = clip.play();
	if (pending && pending.catch) {
		pending.catch(() => {
			if (readSpeak.token !== token || staleMediaError(playGen, gen)) return;
			readSpeak.playing = false;
			setStatus('Press play');
			paintReadPos();
		});
	}
	if (shouldCheckpointArticle(readSpeak.positionMs, readSpeak.pendingWordMs)) readCheckpoint(false);
}

function holdPlayback() {
	const clip = readSpeak.audio || new Audio();
	readSpeak.audio = clip;
	if (!clip.paused && clip.src && clip.src !== CLIP_HOLD) return clip;
	clip.loop = true;
	clip.volume = 0;
	if (clip.src !== CLIP_HOLD) clip.src = CLIP_HOLD;
	const pending = clip.play();
	if (pending && pending.catch) pending.catch(() => {});
	return clip;
}

function speakRemoteChunk(row) {
	const token = readSpeak.token;
	const text = readSpeak.text.slice(row.start, row.end);
	readSpeak.positionMs = row.startMs;
	paintReadPos();
	fetchSpeech(readSpeak.plan, text)
		.then((url) => {
			if (!readSpeak.playing || readSpeak.token !== token) {
				URL.revokeObjectURL(url);
				return;
			}
			const clip = new Audio(url);
			readSpeak.audio = clip;
			clip.onended = () => {
				URL.revokeObjectURL(url);
				if (!readSpeak.playing || readSpeak.token !== token) return;
				advanceRead(row);
			};
			clip.onerror = () => {
				URL.revokeObjectURL(url);
				readSpeak.playing = false;
				setStatus('Could not play that paragraph.');
				readCheckpoint(true);
			};
			clip.play().catch(() => {
				readSpeak.playing = false;
				setStatus('Could not play that paragraph.');
			});
			readCheckpoint(false);
		})
		.catch((err) => {
			if (readSpeak.token !== token) return;
			readSpeak.playing = false;
			setStatus(err.message || 'Could not speak that paragraph.');
			readCheckpoint(true);
			paintReadPos();
		});
}

function advanceRead(row) {
	readSpeak.index += 1;
	const next = readSpeak.chunks[readSpeak.index];
	readSpeak.positionMs = next ? next.startMs : row.endMs;
	speakReadChunk();
}

async function readPlay(article, startMs) {
	playbackOwner = 'article';
	audio.pause();
	pauseSavedVideo();
	const held = readSpeak.audio;
	readSpeak.token += 1;
	const token = readSpeak.token;
	if (readSpeak.timer) clearInterval(readSpeak.timer);
	readSpeak.timer = null;
	if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
	readSpeak.audio = held;
	readSpeak.playing = true;
	readSpeak.id = article.id;
	readSpeak.pendingWordMs = Math.max(0, startMs || 0);
	readSpeak.positionMs = readSpeak.pendingWordMs;
	const opened = readSpeak.audio || new Audio();
	readSpeak.audio = opened;
	if (signedIn() && article?.text) {
		const preview = storedRows(article.text);
		const index = chunkIndexAt(preview, startMs || 0);
		if (storedReady(article, index)) {
			opened.src = storedFileUrl(article, index);
			opened.play().catch(() => {});
		}
	}
	let plan = { engine: 'browser' };
	const stored = signedIn() && Boolean(article?.text);
	if (stored) {
		try {
			if (!storedReady(article, chunkIndexAt(storedRows(article.text), startMs || 0))) {
				await requestBackendSpeech(article);
				const pieces = storedRows(article.text);
				setAudioJob(audioJobKey(article), { status: 'ready', done: pieces.length, total: pieces.length, articleId: article.id });
			}
			plan = { engine: 'backend' };
		} catch (err) {
			if (readSpeak.token !== token || playbackOwner !== 'article') return;
			readSpeak.playing = false;
			if (held) held.pause();
			setStatus(err.message || 'Could not speak that article.');
			return;
		}
	}
	if (readSpeak.token !== token || playbackOwner !== 'article') return;
	if (!stored && held) {
		held.pause();
		readSpeak.audio = null;
	}
	const rows = stored ? storedRows(article.text) : readChunks(article.text);
	if (!rows.length) {
		readSpeak.playing = false;
		setStatus('Nothing to read.');
		return;
	}
	readSpeak.id = article.id;
	readSpeak.article = article;
	readSpeak.stored = stored;
	readSpeak.chunks = rows;
	readSpeak.text = article.text;
	readSpeak.durationMs = stored && rows.length ? rows[rows.length - 1].endMs : readDurationMs(article.text);
	readSpeak.index = chunkIndexAt(rows, startMs || 0);
	const row = rows[readSpeak.index];
	readSpeak.positionMs = articleResumeMs(startMs || 0, row?.startMs || 0, row?.endMs);
	readSpeak.pendingWordMs = readSpeak.positionMs > (row?.startMs || 0) ? readSpeak.positionMs : 0;
	readSpeak.playing = true;
	readSpeak.engine = plan.engine;
	readSpeak.plan = plan;
	if (readSpeak.timer) clearInterval(readSpeak.timer);
	readSpeak.timer = setInterval(() => {
		if (readSpeak.playing && readSpeak.engine === 'browser' && typeof speechSynthesis !== 'undefined' && speechSynthesis.speaking && !speechSynthesis.paused) {
			speechSynthesis.pause();
			speechSynthesis.resume();
		}
	}, 10_000);
	speakReadChunk();
	publishArticleSession(article);
	render();
}

function publishArticlePosition() {
	const session = navigator.mediaSession;
	if (!session?.setPositionState) return;
	const dur = readSpeak.durationMs || 0;
	if (!(dur > 0)) return;
	const pos = Math.min(dur, Math.max(0, readSpeak.positionMs || 0));
	try {
		session.setPositionState({
			duration: dur / 1000,
			playbackRate: ttsSpeed(state.speed) || 1,
			position: pos / 1000,
		});
	} catch {
		/* a browser rejects a position it has not finished seeking */
	}
}

function setSessionAction(session, action, handler) {
	try {
		session.setActionHandler(action, handler);
	} catch {
		/* this browser does not offer that action */
	}
}

function publishArticleSession(article) {
	const session = navigator.mediaSession;
	if (!session || typeof MediaMetadata === 'undefined') return;
	session.metadata = new MediaMetadata({
		title: article.title || 'Article',
		artist: 'Saved Articles',
		album: 'Saved Articles',
	});
	session.playbackState = 'playing';
	setSessionAction(session, 'play', () => {
		if (!sessionPlayStartsArticle({ owner: playbackOwner, pageVisible: document.visibilityState === 'visible' })) return;
		if (!readSpeak.article) return;
		readPlay(readSpeak.article, readSpeak.positionMs || 0);
	});
	setSessionAction(session, 'pause', () => {
		if (playbackOwner !== 'article') return;
		readStop(true);
	});
	setSessionAction(session, 'seekbackward', (details) => {
		if (playbackOwner !== 'article' || !readSpeak.article) return;
		const delta = ((details && details.seekOffset) || 15) * 1000;
		readSeek(readSpeak.article, (readSpeak.positionMs || 0) - delta);
	});
	setSessionAction(session, 'seekforward', (details) => {
		if (playbackOwner !== 'article' || !readSpeak.article) return;
		const delta = ((details && details.seekOffset) || 15) * 1000;
		readSeek(readSpeak.article, (readSpeak.positionMs || 0) + delta);
	});
	setSessionAction(session, 'seekto', (details) => {
		if (playbackOwner !== 'article' || !readSpeak.article || details?.seekTime == null) return;
		readSeek(readSpeak.article, details.seekTime * 1000);
	});
	publishArticlePosition();
}

function publishPodcastSession(episode) {
	const session = navigator.mediaSession;
	if (!session || typeof MediaMetadata === 'undefined') return;
	const show = podcastsOf(state.doc).shows.find((item) => feedKey(item.feedUrl) === feedKey(episode.showId));
	session.metadata = new MediaMetadata({
		title: episode.title || 'Episode',
		artist: show?.title || '',
		album: show?.title || '',
	});
	session.playbackState = audio.paused ? 'paused' : 'playing';
	session.setActionHandler('play', () => {
		if (playbackOwner !== 'podcast' || !audio.paused) return;
		audio.play().catch(() => {});
		session.playbackState = 'playing';
	});
	session.setActionHandler('pause', () => {
		if (playbackOwner !== 'podcast') return;
		audio.pause();
		session.playbackState = 'paused';
	});
}

function publishVideoSession(video) {
	const session = navigator.mediaSession;
	if (!session || typeof MediaMetadata === 'undefined') return;
	session.metadata = new MediaMetadata({
		title: video.title || 'Video',
		artist: 'Saved Videos',
		album: 'Saved Videos',
	});
	session.playbackState = videoSpeak.playing ? 'playing' : 'paused';
	session.setActionHandler('play', () => {
		if (playbackOwner !== 'video' || videoSpeak.playing) return;
		resumeSavedVideo().catch(() => {});
		session.playbackState = 'playing';
	});
	session.setActionHandler('pause', () => {
		if (playbackOwner !== 'video') return;
		pauseSavedVideo();
		session.playbackState = 'paused';
	});
}

function readToggle(article) {
	if (readSpeak.playing && readSpeak.id === article.id && audibleClip()) {
		readStop(true);
		render();
		return;
	}
	const saved = progressFor(readsOf(state.doc).progress, article.id)?.positionMs || 0;
	const start = readSpeak.id === article.id ? readSpeak.positionMs : saved;
	holdPlayback();
	readPlay(article, start);
}

function articlePlayMs(article) {
	if (readSpeak.id === article.id) return readSpeak.positionMs || 0;
	return progressFor(readsOf(state.doc).progress, article.id)?.positionMs || 0;
}

function seekLoadedClip(article, wordMs) {
	const clip = readSpeak.audio;
	if (!clip || !readSpeak.stored || readSpeak.id !== article.id) return false;
	const row = readSpeak.chunks[readSpeak.index];
	if (!row || chunkIndexAt(readSpeak.chunks, wordMs) !== readSpeak.index) return false;
	if (!Number.isFinite(clip.duration) || clip.duration <= 0) return false;
	if (!clip.src || sameMediaSrc(clip, CLIP_HOLD)) return false;
	readSpeak.seekAbort?.abort();
	clip.currentTime = articleAudioSeekSec(wordMs, row.startMs, row.endMs, clip.duration);
	readSpeak.positionMs = wordMs;
	readSpeak.pendingWordMs = wordMs > 0 ? wordMs : 0;
	return true;
}

function readSeek(article, ms) {
	const dur = readDurationMs(article.text) || readSpeak.durationMs || 0;
	const word = Math.max(0, dur ? Math.min(dur, ms) : ms);
	readSpeak.id = article.id;
	readSpeak.article = article;
	readSpeak.positionMs = word;
	if (dur) readSpeak.durationMs = dur;
	const playing = readSpeak.playing && audibleClip();
	if (playing && seekLoadedClip(article, word)) {
		readCheckpoint(true);
		paintReadPos();
		return;
	}
	readSpeak.pendingWordMs = word > 0 ? word : 0;
	readCheckpoint(true);
	if (playing) {
		holdPlayback();
		readPlay(article, word);
		return;
	}
	paintReadPos();
}

async function submitRead(text) {
	const articles = readsOf(state.doc).articles;
	const index = indexFromInput(text, articles.length);
	if (index != null) {
		state.draft = '';
		openArticle(articles[index].id);
		return;
	}
	const url = fetchUrl(text);
	if (!url) {
		setStatus('Paste a URL.');
		return;
	}
	state.draft = '';
	state.busy = true;
	setStatus('Reading…');
	try {
		const res = await fetch(`/api/articles?url=${encodeURIComponent(url)}`);
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.error || 'Could not read that page.');
		const id = articleId(body.url || url);
		if (!id || !body.text) throw new Error('Could not read that page.');
		const bag = readsOf(state.doc);
		const now = Date.now();
		const added = addArticle(bag.articles, {
			id,
			url: body.url || url,
			title: body.title || url,
			publication: body.publication || '',
			text: body.text,
		}, now);
		const deletedIds = deletedIdsAfterAdd(bag.deletedIds, id, added.droppedIds);
		const deletedAt = deletedAtAfterAdd(bag.deletedAt, id, added.droppedIds, now);
		mutate({
			exportedAt: now,
			reads: {
				...bag,
				articles: added.articles,
				deletedIds,
				deletedAt,
				progress: (bag.progress || []).filter((row) => !added.droppedIds.includes(row.articleId)),
			},
		});
		if (state.tab === 'article') openArticle(id);
		else setStatus('');
		const saved = added.articles.find((item) => item.id === id);
		if (saved) void prepareArticleAudio(saved);
	} catch (err) {
		setStatus(err.message || 'Could not read that page.');
	} finally {
		state.busy = false;
		if (state.tab === 'read' || state.tab === 'article') render();
	}
}

function openArticle(id) {
	state.articleId = id;
	go('article');
	const article = readsOf(state.doc).articles.find((item) => item.id === id);
	if (article) prepareArticleAudio(article);
}

const articleTransfers = new Map();
const articleGeneration = new Map();
const DOWNLOAD_ICON = 'M9 3v7M6.2 7.2 9 10l2.8-2.8M4 12.2V15h10v-2.8';

function noteGeneration(article, received) {
	articleGeneration.set(article.id, { received, expected: expectedSpeechBytes(readDurationMs(article.text)) });
	paintArticleDownload(article.id);
}

function fillArticleDownload(trail, article) {
	const status = audioJob(article)?.status || '';
	const visible = articleDownloadVisible(status);
	const gen = articleGeneration.get(article.id);
	const text = visible
		? articleDownloadLabel(status, articleTransfers.get(article.id))
		: articleGenerationLabel(status, gen?.received, gen?.expected || expectedSpeechBytes(readDurationMs(article.text)));
	trail.replaceChildren();
	if (text) {
		const label = document.createElement('span');
		label.className = 'sub article-download-label';
		label.textContent = text;
		trail.append(label);
	}
}

function articleDownloadControl(article) {
	const trail = document.createElement('span');
	trail.className = 'trail article-download';
	trail.dataset.downloadFor = article.id;
	fillArticleDownload(trail, article);
	return trail;
}

function paintArticleDownload(articleId) {
	const article = readsOf(state.doc).articles.find((item) => item.id === articleId);
	if (!article) return;
	document.querySelectorAll(`[data-download-for="${CSS.escape(articleId)}"]`).forEach((el) => fillArticleDownload(el, article));
}

async function downloadArticle(article) {
	const job = audioJob(article);
	if (!job || job.status !== 'ready') {
		if (job?.status !== 'failed') prepareArticleAudio(article);
		paintArticleDownload(article.id);
		return;
	}
	if (articleTransfers.has(article.id)) return;
	articleTransfers.set(article.id, { received: 0, total: 0 });
	paintArticleDownload(article.id);
	try {
		const res = await apiFetch(storedFileUrl(article, 0), { token: state.account?.token || '' });
		if (!res.ok) throw new Error('Could not download audio.');
		const total = Number(res.headers.get('content-length')) || 0;
		const reader = res.body?.getReader();
		const chunks = [];
		let received = 0;
		if (!reader) {
			const blob = await res.blob();
			saveArticleFile(article, blob);
			return;
		}
		while (true) {
			const step = await reader.read();
			if (step.done) break;
			chunks.push(step.value);
			received += step.value.byteLength;
			articleTransfers.set(article.id, { received, total });
			paintArticleDownload(article.id);
		}
		saveArticleFile(article, new Blob(chunks, { type: 'audio/mpeg' }));
	} catch (err) {
		setStatus(err.message || 'Could not download audio.');
	} finally {
		articleTransfers.delete(article.id);
		paintArticleDownload(article.id);
	}
}

function saveArticleFile(article, blob) {
	const objectUrl = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = objectUrl;
	link.download = articleFileName(article.title);
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

function videosScreen() {
	const wrap = document.createElement('div');
	const bag = videosOf(state.doc);
	if (!bag.videos.length) wrap.append(empty('Paste a YouTube URL.'));
	bag.videos.forEach((video) => {
		const line = document.createElement('div');
		line.className = 'row';
		const open = document.createElement('button');
		open.type = 'button';
		open.className = 'body todo-text';
		open.textContent = video.title || 'Video';
		open.addEventListener('click', () => {
			state.videoId = video.id;
			go('video');
		});
		const del = button('×', () => removeVideo(video.id), 'ghost danger');
		del.setAttribute('aria-label', 'delete video');
		line.append(open, del);
		wrap.append(line);
	});
	return wrap;
}

function videoScreen() {
	const wrap = document.createElement('div');
	const video = videosOf(state.doc).videos.find((item) => item.id === state.videoId);
	if (!video) {
		wrap.append(empty('Paste a YouTube URL.'));
		return wrap;
	}
	wrap.append(title(video.title || 'Video'));
	if (video.author) wrap.append(empty(video.author));
	if (videoSpeak.id === video.id && !videoSpeak.audioOnly && videoSpeak.picture) {
		if (!sameMediaSrc(videoEl, videoSpeak.picture)) videoEl.src = videoSpeak.picture;
		videoEl.muted = !videoSpeak.muxed;
		wrap.append(videoEl);
	}
	const actions = document.createElement('div');
	actions.className = 'actions';
	const play = document.createElement('button');
	play.id = 'video-play-btn';
	play.type = 'button';
	play.className = 'ghost';
	play.textContent = videoSpeak.playing && videoSpeak.id === video.id ? 'pause' : 'play';
	play.addEventListener('click', () => {
		if (videoSpeak.playing && videoSpeak.id === video.id) pauseSavedVideo();
		else playSavedVideo(video, Boolean(videoSpeak.audioOnly)).catch((err) => setStatus(err.message || 'Could not play that video.'));
	});
	const audioToggle = button(
		videoSpeak.audioOnly ? 'with video' : 'audio only',
		() => toggleVideoAudioOnly(video),
		videoSpeak.audioOnly ? 'primary' : 'ghost',
	);
	audioToggle.setAttribute('aria-pressed', videoSpeak.audioOnly ? 'true' : 'false');
	const remove = button('remove', () => removeVideo(video.id), 'ghost danger');
	actions.append(play, audioToggle, remove);
	wrap.append(actions);
	return wrap;
}

function readScreen() {
	const wrap = document.createElement('div');
	const bag = readsOf(state.doc);
	if (state.busy) wrap.append(empty('Reading…'));
	if (!bag.articles.length && !state.busy) wrap.append(empty('Paste a URL.'));
	bag.articles.forEach((article, index) => {
		const row = document.createElement('button');
		row.type = 'button';
		row.className = 'row';
		const mark = document.createElement('span');
		mark.className = 'read-index';
		mark.textContent = String(index + 1);
		const copy = document.createElement('span');
		copy.className = 'copy';
		const title = document.createElement('span');
		title.className = 'body';
		title.textContent = article.title;
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = article.publication || '';
		copy.append(title, sub, audioState(article));
		const meta = document.createElement('span');
		meta.className = 'meta';
		const saved = progressFor(bag.progress, article.id)?.positionMs || 0;
		meta.textContent = positionLabel(saved, readDurationMs(article.text));
		const side = document.createElement('span');
		side.className = 'article-side';
		side.append(meta, articleDownloadControl(article));
		row.append(mark, copy, side);
		row.addEventListener('click', () => openArticle(article.id));
		wrap.append(row);
		probeAudio(article);
	});
	return wrap;
}

function articleScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'player';
	const bag = readsOf(state.doc);
	const article = bag.articles.find((item) => item.id === state.articleId);
	if (!article) {
		wrap.append(empty('Article gone.'));
		return wrap;
	}
	const pub = document.createElement('p');
	pub.className = 'hint';
	pub.textContent = article.publication || '';
	const h = document.createElement('h2');
	h.className = 'read-title';
	h.textContent = article.title;
	const downloadRow = document.createElement('div');
	downloadRow.className = 'article-download-row';
	downloadRow.append(articleDownloadControl(article));
	wrap.append(downloadRow, pub, h, audioState(article));
	const dur = readDurationMs(article.text);
	const live = readSpeak.id === article.id;
	const pos = live ? readSpeak.positionMs : (progressFor(bag.progress, article.id)?.positionMs || 0);
	const posRow = document.createElement('div');
	posRow.className = 'player-meta';
	const posEl = document.createElement('p');
	posEl.className = 'hint';
	posEl.id = 'play-pos';
	posEl.textContent = positionLabel(pos, dur);
	const voiceWrap = document.createElement('div');
	voiceWrap.className = 'speed-wrap';
	const currentVoice = XAI_VOICES.find((row) => row.id === voiceId(state.voice)) || XAI_VOICES[0];
	const voiceTrigger = button(currentVoice.label, () => {
		state.voiceMenu = !state.voiceMenu;
		state.speedMenu = false;
		render();
	}, 'ghost speed-trigger voice-trigger');
	voiceTrigger.setAttribute('aria-label', `voice ${currentVoice.label}`);
	voiceTrigger.setAttribute('aria-haspopup', 'listbox');
	voiceTrigger.setAttribute('aria-expanded', state.voiceMenu ? 'true' : 'false');
	voiceWrap.append(voiceTrigger);
	const speedWrap = document.createElement('div');
	speedWrap.className = 'speed-wrap';
	const speedTrigger = button(formatSpeed(state.speed), () => {
		state.speedMenu = !state.speedMenu;
		state.voiceMenu = false;
		render();
	}, 'ghost speed-trigger');
	speedTrigger.setAttribute('aria-label', `playback speed ${formatSpeed(state.speed)}`);
	speedTrigger.setAttribute('aria-haspopup', 'listbox');
	speedTrigger.setAttribute('aria-expanded', state.speedMenu ? 'true' : 'false');
	speedWrap.append(speedTrigger);
	const tools = document.createElement('div');
	tools.className = 'player-tools';
	tools.append(voiceWrap, speedWrap);
	posRow.append(posEl, tools);
	const scrub = document.createElement('div');
	scrub.className = 'scrub';
	scrub.id = 'play-scrub';
	const fill = document.createElement('div');
	fill.className = 'scrub-fill';
	fill.id = 'play-scrub-fill';
	const knob = document.createElement('div');
	knob.className = 'scrub-knob';
	knob.id = 'play-scrub-knob';
	scrub.append(fill, knob);
	bindScrub(scrub, (t) => readSeek(article, Math.floor(t * dur)));
	setScrub(dur ? pos / dur : 0, fill, knob);
	const controls = document.createElement('div');
	controls.className = 'player-controls';
	controls.append(
		button('−15', () => readSeek(article, Math.max(0, articlePlayMs(article) - 15_000)), 'ghost'),
		playPauseButton(!(live && readSpeak.playing), () => readToggle(article)),
		button('+15', () => readSeek(article, Math.min(dur, articlePlayMs(article) + 15_000)), 'ghost'),
	);
	const actions = document.createElement('div');
	actions.className = 'actions';
	actions.append(
		button('open in browser', () => window.open(article.url, '_blank', 'noopener'), 'ghost'),
		button('remove', () => {
			readStop(false);
			const current = readsOf(state.doc);
			const now = Date.now();
			mutate({
				reads: {
					...current,
					articles: current.articles.filter((item) => item.id !== article.id),
					progress: current.progress.filter((row) => row.articleId !== article.id),
					deletedIds: [...new Set([...(current.deletedIds || []), article.id])],
					deletedAt: { ...(current.deletedAt || {}), [article.id]: now },
				},
			});
			go('read');
		}, 'ghost'),
	);
	const text = document.createElement('div');
	text.className = 'read-text';
	const rows = readChunks(article.text);
	if (!rows.length) text.textContent = article.text;
	rows.forEach((row, index) => {
		if (index) text.append(document.createTextNode(' '));
		const span = document.createElement('span');
		span.className = 'read-sentence';
		span.dataset.i = String(index);
		span.dataset.start = String(row.start);
		if (live && readSpeak.playing && index === readSpeak.index) span.classList.add('read-current');
		span.textContent = article.text.slice(row.start, row.end);
		text.append(span);
	});
	wrap.append(posRow, scrub, controls, actions, text);
	return wrap;
}

