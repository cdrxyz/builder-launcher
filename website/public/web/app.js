import { decrypt, encrypt, decodeUtf8, encodeUtf8 } from './crypto.js';
import {
	VAULT_KDF_ITERATIONS,
	base64ToBytes,
	bytesToBase64,
	decryptVaultJson,
	derivePasswordKeys,
	deriveRecoveryKeys,
	encryptVaultJson,
	generateRecoveryBundle,
	randomSaltHex,
	randomVaultKey,
	unwrapVaultKey,
	wrapVaultKey,
} from './vault-crypto.js';
import { ready, s3Get, s3Put } from './s3.js';
import {
	accountRecord,
	apiFetch,
	apiJson,
	confirmOverwriteLocal,
	fillAccountForm,
	requestAccountCredential,
	setAccountRefresher,
	shouldWipeLocalSnapshot,
	storeAccountCredential,
	syncStatusFromError,
	VAULT_TIMEOUT_MS,
} from './account.js';
import { emptyDoc, joinDocs, keepFreshArticles, mergeDocs, slimDoc, stripAiCredentials, isQuotaError, writeSnapshot } from './merge.js';
import {
	PLAY_SAVE_MS,
	WRITE_QUIET_MS,
	autoSyncDelay,
	rateLimitBackoffUntil,
	settlePushedDoc,
	shouldSyncPlayback,
	syncReadyAt,
} from './sync-quiet.js';
import {
	PRIORITIES_LIST_ID,
	TASK_COMPLETE_FADE_MS,
	TASK_COMPLETE_HOLD_MS,
	displayOpenTodos,
	isNote,
	isTodo,
	itemListId,
	moveNotes,
	moveOpenItems,
	moveTodoToList as moveItemToList,
	newId,
	notesByEdited,
	openTodos,
	seedNote,
	toggledTodo,
} from './items.js';
import {
	acceptShareInvite,
	allTaskLists,
	buildListShareDocument,
	buildNoteShareDocument,
	clearSharesCache,
	collaboratorNotes,
	declineShareInvite,
	deleteSharedResource,
	emptySharesState,
	fetchShares,
	inviteShare,
	invitesForKind,
	leaveSharedResource,
	loadSharesCache,
	mergeOwnedSharesIntoDoc,
	putSharedResource,
	resourceById,
	revokeShareMember,
	saveSharesCache,
} from './shares.js';
import { articleAudioJobFromResponse, articleAudioSeekSec, articleDownloadLabel, articleDownloadVisible, articleGenerationLabel, articleResumeMs, audioProgressLabel, expectedSpeechBytes, mediaErrorStopsPlayback, nextSpeechIndex, playbackKind, playedWordMs, shouldCheckpointArticle, speechHash, staleMediaError, storedPieces, storedRows } from './article-audio.js';
import {
	AI_TIMEOUT_MS,
	accessLabel,
	applyRefresh,
	chatPlan,
	dropThread,
	effectiveProvider,
	needsRefresh,
	providerLabel,
	providerNeedsBaseUrl,
	questionFromInput,
	refreshPlan,
	voiceId,
	SPEECH_WAIT_MS,
	XAI_VOICES,
	DEFAULT_VOICE,
	upsertThread,
} from './ai.js';
import {
	formatAlarmTime,
	formatTimer,
	formatZoneTime,
	parseAlarmInput,
	parseTimerInput,
	pauseTimerState,
	remainingTimerMs,
	resetTimerState,
	resolveZoneInput,
	startTimerState,
} from './clock.js';
import { resolveThemeSettings, themeMetaColor } from './theme.js';
import {
	HINT as HABIT_HINT,
	dueReminder,
	habitRemindersOn,
	habitSoundName,
	moveHabits,
	nextReminderAt,
	orderedHabits,
	parseHabit,
	phrase as habitPhrase,
	applyEdit as applyHabitEdit,
	scheduleLabel,
	toggleMark,
} from './habits.js';
import {
	DEFAULT_PROMPT,
	builtinPage,
	pagePrompt,
	slashResolve,
	typeMode,
} from './commands.js';
import {
	addTicker,
	avgVolume,
	beta,
	chunkList,
	clampSkipSeconds,
	feedKey,
	finished,
	formatPosition,
	formatSpeed,
	podcastIndexShowsArticle,
	sessionPlayStartsArticle,
	applyCheckedFeeds,
	isHttpUrl,
	looksLikeFeedUrl,
	looksLikeSymbol,
	MARKET_SYMBOL,
	mergeFeed,
	moveTicker,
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
	removeTicker,
	progressAfterSkip,
	savedProgress,
	SPEED_STEPS,
	STOCK_RANGES,
	unsubscribe,
	upsertProgress,
	watchlist,
	watchlistToCsv,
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
import { videosOf } from './videos.js';
import {
	bindOfflineListeners,
	offlineBannerState,
	renderOfflineBanner,
	shouldFlushOnReconnect,
} from './offline-sync.js';
import {
	GEOCODE,
	airUrl,
	forecastUrl,
	parseAqi,
	parseForecast,
	parseGeocode,
} from './weather.js';
import {
	button,
	empty,
	mediaNowPlaying,
	setScrub,
} from './dom-ui.js';
import {
	buildCommandDock,
	buildHeader,
	buildHelpScreen,
	buildHomeScreen,
	buildPodcastMark,
	buildTickerMark,
	buildWeatherMark,
} from './home-ui.js';
import { createVideoController } from './video-controller.js';
import { buildNoteScreen, buildNotesScreen } from './notes-ui.js';
import { buildArticleScreen, buildReadScreen } from './reads-ui.js';
import { buildChatHistoryScreen, buildChatScreen, consumeSseChunk, hermesHandoffHref } from './ai-ui.js';
import {
	buildEpisodeScreen,
	buildPodcastCatalogScreen,
	buildPodsScreen,
	buildShowScreen,
} from './podcasts-ui.js';
import {
	buildClockScreen,
	buildHabitRow,
	buildHabitsScreen,
	buildTasksScreen,
	buildTodoRow,
} from './tasks-ui.js';
import {
	buildStockDetailScreen,
	buildStocksScreen,
	buildWeatherScreen,
	paintStockScrub as paintStockScrubDom,
} from './stocks-weather-ui.js';
import {
	buildAccountCard,
	buildAiAccessCard,
	buildAppearanceCard,
	buildAutoSyncCard,
	buildBackupCard,
	buildIncludeAiCard,
	buildS3Card,
	buildSettingsScreen,
	buildVideoSettingsCard,
	buildWeatherCard,
	probeHermesAccess,
} from './settings-ui.js';

const CREDS_KEY = 'builder-launcher-web-creds';
const SNAP_KEY = 'builder-launcher-web-snapshot';
const LOCAL_OWNER_KEY = 'builder-launcher-web-local-owner';
const ACCOUNT_KEY = 'builder-launcher-web-account';
const INCLUDE_AI_KEY = 'builder-launcher-web-include-ai';
const LOCAL_AI_KEY = 'builder-launcher-web-ai-key';
const AUTOSYNC_KEY = 'builder-launcher-web-autosync';
const TIMERS_KEY = 'builder-launcher-web-timers';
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
const activeObservers = [];
let suppressFormRestore = false;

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
	stockSettingsOpen: false,
	marketPoints: null,
	timers: loadTimers(),
	speed: loadSpeed(),
	speedMenu: false,
	voice: loadVoice(),
	voiceMenu: false,
	articleId: null,
	videoId: null,
	videoSearchQuery: '',
	videoSearchHits: [],
	videoSearching: false,
	channelFeeds: {},
	channelFeedLoading: false,
	hermesProbeStatus: '',
	online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
	updateReady: false,
	lastSyncError: '',
	autoSync: loadAutoSync(),
	editTodoId: null,
	editHabitId: null,
	activeTaskListId: PRIORITIES_LIST_ID,
	taskListSettingsId: null,
	noteSettingsId: null,
	movingTodoId: null,
	shareStatus: '',
	shareBusy: false,
	recoveryKeyBanner: '',
	recoveryReminder: false,
	e2eeUpgrade: null,
	shares: loadSharesCache(),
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

const videoCtrl = createVideoController({
	state,
	audio,
	getPlaybackOwner: () => playbackOwner,
	setPlaybackOwner: (owner) => {
		playbackOwner = owner;
	},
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
});
const {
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
	videosScreen,
	videoScreen,
} = videoCtrl;

if ('serviceWorker' in navigator) {
	const hadController = Boolean(navigator.serviceWorker.controller);
	let swUpdateNotified = false;
	const notifySwUpdate = () => {
		if (swUpdateNotified) return;
		swUpdateNotified = true;
		state.updateReady = true;
		noteStatus('Update ready. Reload to use the latest version.');
		mountUpdateBanner();
	mountRecoveryBanner();
	};
	navigator.serviceWorker.addEventListener('controllerchange', () => {
		if (!hadController) return;
		notifySwUpdate();
	});
	navigator.serviceWorker
		.register('./sw.js')
		.then((reg) => {
			if (reg?.waiting && navigator.serviceWorker.controller) notifySwUpdate();
			reg?.addEventListener?.('updatefound', () => {
				const worker = reg.installing;
				if (!worker) return;
				worker.addEventListener('statechange', () => {
					if (worker.state === 'installed' && navigator.serviceWorker.controller) {
						notifySwUpdate();
					}
				});
			});
		})
		.catch(() => {});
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
		articleAudibleWhenHidden = playbackOwner === 'article' && isReadPlaying();
		return;
	}
	if (!articleAudibleWhenHidden && playbackOwner === 'article' && isReadPlaying()) readStop(true);
});

setAccountRefresher(refreshAccount);
boot();

async function boot() {
	pinVisualViewport();
	{
		const cat = await loadCatalog();
		state.doc = restoreCatalog(state.doc, cat);
	}
	state.api = await probeApi();
	globalThis.__BL_PROXY = state.api;
	if (state.api) {
		try {
			const me = await apiJson('/api/auth/me', { token: state.account?.token });
			if (shouldWipeLocalSnapshot(loadLocalOwner(), me.email)) clearLocalSnapshot();
			state.cookieAuthed = true;
			state.account = accountRecord({
				...state.account,
				email: me.email,
				authVersion: me.authVersion || state.account?.authVersion || 1,
				hasRecoveryKey: Boolean(me.hasRecoveryKey),
			});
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
	setInterval(() => tickClock(), 500);
	armAutoSync();
	armHabitReminders();
	applyTheme();
	initHistory();
	bindOfflineListeners(window, {
		onChange(isOnline) {
			const wasOnline = state.online;
			state.online = isOnline;
			if (isOnline) state.lastSyncError = '';
			if (
				shouldFlushOnReconnect({
					wasOnline,
					isOnline,
					dirty: state.dirty,
					busy: state.busy,
					hasSync: hasSync(),
				})
			) {
				if (syncWaitMs() > 0) maybeSyncSave();
				else push({ quiet: true, skipHydrate: true, skipConfirm: true }).catch(() => {});
			}
			mountOfflineBanner();
		},
	});
	document.addEventListener('keydown', onGlobalKeydown);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') {
			saveReadingPlace(true);
			checkpointVideo(true);
		}
	});
	window.addEventListener('pagehide', () => {
		saveReadingPlace(true);
		checkpointVideo(true);
	});
	render();
	// Fill shows before the account round trip so Podcasts can open from the catalog.
	refreshPodcastFeeds().catch(() => {});
	(async () => {
		if (hasSync() && (!state.doc || signedIn())) await pull({ quiet: true, skipHydrate: true });
		const cat = await loadCatalog();
		state.doc = restoreCatalog(state.doc, cat);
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
	window.addEventListener('resize', () => {
		if (state.voiceMenu) {
			state.voiceMenu = false;
			render();
		}
	});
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
				...state.account,
				email: res.email || state.account.email,
				token: res.token,
				refreshToken: res.refreshToken || refreshToken,
				authVersion: res.authVersion || state.account.authVersion || 1,
				hasRecoveryKey: res.hasRecoveryKey !== undefined ? Boolean(res.hasRecoveryKey) : Boolean(state.account.hasRecoveryKey),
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
let syncBackoffUntil = 0;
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

function clearSyncBackoff() {
	syncBackoffUntil = 0;
}

function noteSyncBackoff(err) {
	const until = rateLimitBackoffUntil(Date.now(), err);
	if (until > 0) {
		syncBackoffUntil = Math.max(syncBackoffUntil, until);
		if (state.dirty && state.autoSync === 'save') maybeSyncSave();
	}
}

function syncWaitMs(now = Date.now()) {
	return Math.max(0, syncReadyAt(now, syncHolds, syncBackoffUntil) - now);
}

function composing() {
	const el = document.activeElement;
	if (!el) return false;
	const tag = el.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable === true;
}

function tickAutoSync() {
	if (!state.online || !hasSync() || autoSyncDelay(syncWaitMs(), state.busy, composing()) > 0) return;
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
	if (!state.online || state.autoSync !== 'save' || !hasSync() || !state.dirty) return;
	const wait = autoSyncDelay(syncWaitMs(), state.busy, composing());
	if (wait > 0) {
		saveTimer = setTimeout(flushAutoSync, wait);
		return;
	}
	push({ quiet: true, skipHydrate: true, skipConfirm: true }).catch(() => {});
}

function finishSyncPaint() {
	if (!composing()) {
		render();
		return;
	}
	const line = document.querySelector('p.status');
	if (line) line.textContent = state.status || '';
	mountOfflineBanner();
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
		videoSpeak.quality = 'auto';
		videoSpeak.floatingHidden = false;
		videoSpeak.pendingSeekSec = 0;
		videoSpeak.lastSavedAt = 0;
		videoSpeak.lastSavedPos = -1;
		videoSpeak.lastSyncedAt = 0;
		syncFloatingVideo();
	} catch {
		/* module media players not initialized yet */
	}
	state.doc = null;
	state.dirty = false;
	state.lastSyncError = '';
	clearSyncBackoff();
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
	state.videoSearchQuery = '';
	state.videoSearchHits = [];
	state.videoSearching = false;
	state.hermesProbeStatus = '';
	state.timers = [];
	try {
		localStorage.removeItem(SNAP_KEY);
		localStorage.removeItem(LOCAL_OWNER_KEY);
		localStorage.removeItem(LOCAL_AI_KEY);
		localStorage.removeItem(CREDS_KEY);
		localStorage.removeItem(TIMERS_KEY);
	} catch {
		/* private mode */
	}
	state.creds = loadCreds();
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

let syncInFlight = null;
let queuedSync = null;

function queueFollowUpSync(kind, opts = {}) {
	if (!queuedSync) {
		queuedSync = { kind, opts: { ...opts, quiet: opts.quiet ?? true } };
		return;
	}
	if (kind === 'push' || state.dirty) queuedSync.kind = 'push';
	if (!opts.quiet) queuedSync.opts.quiet = false;
	if (opts.overwrite) queuedSync.opts.overwrite = true;
	if (opts.skipHydrate === false || !opts.skipHydrate) queuedSync.opts.skipHydrate = false;
}

function runQueuedSync() {
	const next = queuedSync;
	queuedSync = null;
	if (!next) return;
	if (next.opts?.quiet && syncBackoffUntil > Date.now()) {
		if (state.dirty) maybeSyncSave();
		return;
	}
	if (next.kind === 'push') push({ ...next.opts, skipConfirm: true }).catch(() => {});
	else pull(next.opts).catch(() => {});
}

async function pull(opts = {}) {
	if (signedIn()) return pullAccount(opts);
	if (!readyCreds(state.creds)) {
		if (!opts.quiet) setStatus('Create a builder.cdr.xyz account, or set S3 fields.');
		return;
	}
	if (syncInFlight) {
		queueFollowUpSync('pull', opts);
		return syncInFlight;
	}
	const run = (async () => {
		const gen = editGen;
		state.busy = true;
		if (!opts.quiet) setStatus('Pulling…');
		try {
			const blob = await s3Get({ ...state.creds, authToken: state.account?.token || '' });
			const plain = await decrypt(blob, state.creds.encryptionKey);
			const remote = JSON.parse(decodeUtf8(plain));
			const cat = await loadCatalog();
			state.doc = restoreCatalog(opts.overwrite ? remote : joinDocs(state.doc, remote), cat);
			clearSyncBackoff();
			if (editGen === gen) state.dirty = false;
			else maybeSyncSave();
			await syncShares().catch(() => {});
			state.lastSyncError = '';
			state.hits = [];
			const saved = saveSnapshot(state.doc);
			armHabitReminders();
			state.status = saved === false ? statusFromError({ name: 'QuotaExceededError' }) : pulledLabel(state.doc);
			if (!opts.skipHydrate) hydrateMedia().catch(() => {});
		} catch (err) {
			noteSyncBackoff(err);
			state.lastSyncError = statusFromError(err);
			if (!opts.quiet) state.status = state.lastSyncError;
		} finally {
			state.busy = false;
			syncInFlight = null;
			finishSyncPaint();
			runQueuedSync();
		}
	})();
	syncInFlight = run;
	return run;
}

async function decodeRemoteVault(remote) {
	if (!remote) return null;
	if (remote.encrypted) {
		const keyB64 = state.account?.vaultKey || '';
		if (!keyB64) {
			throw new Error('Vault is end-to-end encrypted. Enter your password in Account Settings to unlock.');
		}
		if (!remote.ciphertext) return null;
		return decryptVaultJson(remote.ciphertext, base64ToBytes(keyB64));
	}
	return remote.document || null;
}

async function pullAccount(opts = {}) {
	if (syncInFlight) {
		queueFollowUpSync('pull', opts);
		return syncInFlight;
	}
	const run = (async () => {
		const startedAt = Date.now();
		state.busy = true;
		if (!opts.quiet) setStatus('Syncing…');
		try {
			const remote = await apiJson('/api/vault', { token: state.account?.token || '', timeout: VAULT_TIMEOUT_MS });
			state.revision = remote.revision || 0;
			const remoteDoc = await decodeRemoteVault(remote);
			if (!remoteDoc && remote.revision > 0) {
				throw new Error('Could not read the account snapshot. Nothing was uploaded.');
			}
			if (state.account?.email) saveLocalOwner(state.account.email);
			const cat = await loadCatalog();
			state.doc = restoreCatalog(keepFreshArticles(joinDocs(state.doc, remoteDoc), state.doc, startedAt), cat);
			const saved = saveSnapshot(state.doc);
			armHabitReminders();
			const gen = editGen;
			const needsEncryptUpgrade = !remote.encrypted && Boolean(state.account?.vaultKey);
			const needsPush = state.dirty || !remoteDoc || needsEncryptUpgrade;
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
			clearSyncBackoff();
			if (editGen === gen) state.dirty = false;
			else maybeSyncSave();
			await syncShares().catch(() => {});
			state.lastSyncError = '';
			state.hits = [];
			state.status = saved === false ? statusFromError({ name: 'QuotaExceededError' }) : pulledLabel(state.doc);
			if (!opts.skipHydrate) hydrateMedia().catch(() => {});
		} catch (err) {
			noteSyncBackoff(err);
			state.lastSyncError = statusFromError(err);
			if (!opts.quiet) state.status = state.lastSyncError;
		} finally {
			state.busy = false;
			syncInFlight = null;
			finishSyncPaint();
			runQueuedSync();
		}
	})();
	syncInFlight = run;
	return run;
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
	if (syncInFlight) {
		queueFollowUpSync('push', opts);
		return syncInFlight;
	}
	const run = (async () => {
		const gen = editGen;
		const startedAt = Date.now();
		const next = { ...state.doc, exportedAt: startedAt };
		state.busy = true;
		if (!opts.quiet) setStatus('Pushing…');
		try {
			const blob = await encrypt(encodeUtf8(JSON.stringify(outgoingDoc(next))), state.creds.encryptionKey);
			await s3Put({ ...state.creds, authToken: state.account?.token || '' }, blob);
			clearSyncBackoff();
			applyPushed(next, next, startedAt, gen);
			state.lastSyncError = '';
			state.status = `Pushed ${new Date(state.doc.exportedAt).toLocaleString()}`;
		} catch (err) {
			noteSyncBackoff(err);
			state.lastSyncError = statusFromError(err);
			if (!opts.quiet) state.status = state.lastSyncError;
		} finally {
			state.busy = false;
			syncInFlight = null;
			finishSyncPaint();
			runQueuedSync();
		}
	})();
	syncInFlight = run;
	return run;
}

async function pushAccount(opts = {}) {
	ensureDoc();
	const nested = Boolean(opts.nested);
	if (!nested && syncInFlight) {
		queueFollowUpSync('push', opts);
		return syncInFlight;
	}
	const run = (async () => {
		const gen = editGen;
		const startedAt = Date.now();
		const next = { ...state.doc, exportedAt: startedAt };
		if (!nested) {
			state.busy = true;
			if (!opts.quiet) setStatus('Syncing…');
		}
		try {
			const vaultKeyB64 = state.account?.vaultKey || '';
			if (vaultKeyB64) {
				const vaultKey = base64ToBytes(vaultKeyB64);
				let workingDoc = next;
				let expectedRev = Number(state.revision || 0);
				let uploaded = null;
				for (let attempt = 0; attempt < 3; attempt++) {
					const candidate = slimDoc(outgoingDoc(workingDoc));
					const ciphertext = await encryptVaultJson(candidate, vaultKey);
					try {
						uploaded = await apiJson('/api/vault', {
							method: 'PUT',
							token: state.account?.token || '',
							body: { ciphertext, format: 'BLV1', expectedRevision: expectedRev },
							timeout: VAULT_TIMEOUT_MS,
						});
						workingDoc = candidate;
						break;
					} catch (err) {
						if (err?.status === 409 && err?.data?.conflict && attempt < 2) {
							expectedRev = Number(err.data.revision || 0);
							state.revision = expectedRev;
							const conflictDoc = await decodeRemoteVault(err.data);
							if (conflictDoc) workingDoc = joinDocs(workingDoc, conflictDoc);
							continue;
						}
						throw err;
					}
				}
				if (!uploaded) throw new Error('Vault changed during sync. Retry to merge.');
				clearSyncBackoff();
				applyPushed(next, workingDoc, startedAt, gen);
				state.revision = uploaded.revision || expectedRev;
			} else {
				const remote = await apiJson('/api/vault', {
					method: 'PUT',
					token: state.account?.token || '',
					body: { document: outgoingDoc(next) },
					timeout: VAULT_TIMEOUT_MS,
				});
				clearSyncBackoff();
				applyPushed(next, remote.document || next, startedAt, gen);
				state.revision = remote.revision || state.revision;
			}
			if (state.account?.email) saveLocalOwner(state.account.email);
			await syncShares().catch(() => {});
			state.lastSyncError = '';
			if (!nested) state.status = `Synced ${new Date(state.doc.exportedAt).toLocaleString()}`;
			if (!opts.skipHydrate) hydrateMedia().catch(() => {});
			return true;
		} catch (err) {
			noteSyncBackoff(err);
			state.lastSyncError = statusFromError(err);
			if (opts.rethrow) throw err;
			if (!opts.quiet) state.status = state.lastSyncError;
			return false;
		} finally {
			if (!nested) {
				state.busy = false;
				syncInFlight = null;
				finishSyncPaint();
				runQueuedSync();
			}
		}
	})();
	if (!nested) syncInFlight = run;
	return run;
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

function loadTimers() {
	try {
		const raw = JSON.parse(localStorage.getItem(TIMERS_KEY) || '[]');
		return Array.isArray(raw) ? raw : [];
	} catch {
		return [];
	}
}

function saveTimers(list) {
	state.timers = Array.isArray(list) ? list : [];
	try {
		localStorage.setItem(TIMERS_KEY, JSON.stringify(state.timers));
	} catch {
		/* private mode */
	}
}

function applyTheme() {
	const resolved = resolveThemeSettings(state.doc?.settings);
	const root = document.documentElement;
	if (!root) return;
	root.dataset.tone = resolved.tone.toLowerCase();
	root.dataset.theme = resolved.theme.toLowerCase();
	if (resolved.accentHex) root.style.setProperty('--accent', resolved.accentHex);
	else root.style.removeProperty('--accent');
	const meta = document.querySelector('meta[name="theme-color"]');
	if (meta) {
		meta.setAttribute('content', themeMetaColor(resolved.theme, resolved.tone));
	}
}

function navSnapshot() {
	return {
		tab: state.tab,
		noteId: state.noteId,
		noteMode: state.noteMode,
		showId: state.showId,
		episodeId: state.episodeId,
		stockSymbol: state.stockSymbol,
		articleId: state.articleId,
		videoId: state.videoId,
		chatId: state.chatId,
	};
}

function pushNavState() {
	if (typeof history === 'undefined' || typeof history.pushState !== 'function') return;
	try {
		history.pushState(navSnapshot(), '');
	} catch {
		/* ignore history errors in sandboxed frames */
	}
}

function initHistory() {
	if (typeof history === 'undefined' || typeof history.replaceState !== 'function') return;
	try {
		history.replaceState(navSnapshot(), '');
	} catch {
		/* ignore */
	}
	window.addEventListener('popstate', (event) => {
		const snap = event.state;
		if (snap && typeof snap.tab === 'string') {
			state.noteId = snap.noteId ?? null;
			state.noteMode = snap.noteMode || 'view';
			state.showId = snap.showId ?? null;
			state.episodeId = snap.episodeId ?? null;
			state.stockSymbol = snap.stockSymbol ?? null;
			state.articleId = snap.articleId ?? null;
			state.videoId = snap.videoId ?? null;
			state.chatId = snap.chatId ?? null;
			go(snap.tab, undefined, { fromHistory: true });
			return;
		}
		if (state.tab !== 'home') navigateBack({ fromHistory: true });
	});
}

function parentTabOf(tab) {
	if (tab === 'note') return 'notes';
	if (tab === 'show' || tab === 'recent' || tab === 'next') return 'pods';
	if (tab === 'episode') return state.showId ? 'show' : 'pods';
	if (tab === 'article') return 'read';
	if (tab === 'video') return 'videos';
	if (tab === 'stock') return 'stocks';
	if (tab === 'chats') return state.chatId ? 'chat' : 'home';
	if (tab === 'home') return 'home';
	return 'home';
}

function navigateBack(opts = {}) {
	if (state.tab === 'home') return;
	go(parentTabOf(state.tab), undefined, opts);
}

function cancelEdit() {
	if (!state.editTodoId && !state.editHabitId) return false;
	state.editTodoId = null;
	state.editHabitId = null;
	state.draft = '';
	render();
	return true;
}

function onGlobalKeydown(event) {
	if (event.isComposing) return;
	if (event.key === 'Escape') {
		if (state.speedMenu || state.voiceMenu) return; // handled by onSpeedMenuKey
		if (state.menu) {
			event.preventDefault();
			state.menu = null;
			render();
			return;
		}
		if (state.editTodoId || state.editHabitId) {
			event.preventDefault();
			cancelEdit();
			return;
		}
		if (state.stockSettingsOpen && state.tab === 'stocks') {
			event.preventDefault();
			state.stockSettingsOpen = false;
			render();
			return;
		}
		if (composing()) {
			document.activeElement?.blur?.();
			return;
		}
		if (state.tab !== 'home') {
			event.preventDefault();
			navigateBack();
		}
		return;
	}
	if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && state.tab === 'home' && !state.menu && !composing()) {
		event.preventDefault();
		state.homePane = state.homePane === 1 ? 0 : 1;
		render();
	}
}

function disconnectObservers() {
	while (activeObservers.length) {
		try {
			activeObservers.pop().disconnect();
		} catch {
			/* ignore */
		}
	}
}

function captureFormDrafts(container) {
	if (!container || suppressFormRestore || listTab !== state.tab) return null;
	const fields = [...container.querySelectorAll('input[name], select[name], textarea[name]')];
	if (!fields.length) return null;
	const active = document.activeElement;
	const drafts = [];
	for (const el of fields) {
		if (el.classList.contains('command-input') || el.type === 'file') continue;
		const focused = el === active;
		drafts.push({
			name: el.name,
			formId: el.form?.id || '',
			value: el.value,
			focused,
			start: focused && typeof el.selectionStart === 'number' ? el.selectionStart : null,
			end: focused && typeof el.selectionEnd === 'number' ? el.selectionEnd : null,
		});
	}
	return drafts;
}

function restoreFormDrafts(container, drafts) {
	if (!container || !drafts?.length) return;
	for (const entry of drafts) {
		const scope = entry.formId ? container.querySelector(`#${CSS.escape(entry.formId)}`) || container : container;
		const el = scope.querySelector(`[name="${CSS.escape(entry.name)}"]`);
		if (!el || el.type === 'file') continue;
		if (el.value !== entry.value) {
			el.value = entry.value;
			if (entry.name === 'code') el.dispatchEvent(new Event('input', { bubbles: true }));
		}
		if (entry.focused) {
			el.focus({ preventScroll: true });
			if (entry.start != null && entry.end != null && typeof el.setSelectionRange === 'function') {
				const len = el.value.length;
				try {
					el.setSelectionRange(Math.min(entry.start, len), Math.min(entry.end, len));
				} catch {
					/* inputs like email/number may reject setSelectionRange */
				}
			}
		}
	}
}

function render() {
	applyTheme();
	disconnectObservers();
	const activeEl = document.activeElement;
	const focus = activeEl?.classList?.contains('command-input');
	const cmdCaret = focus && typeof activeEl.selectionStart === 'number'
		? { start: activeEl.selectionStart, end: activeEl.selectionEnd }
		: null;
	const draft = state.draft;
	const editingNote = activeEl?.tagName === 'TEXTAREA' && state.tab === 'note' ? activeEl : null;
	const caret = editingNote ? { start: editingNote.selectionStart, end: editingNote.selectionEnd } : null;
	const list = app.querySelector('main');
	const formDrafts = state.tab === 'settings' || state.tab === 'clock' || (state.tab === 'stocks' && state.stockSettingsOpen)
		? captureFormDrafts(list)
		: null;
	suppressFormRestore = false;
	const restore = list && listTab === state.tab ? list.scrollTop : 0;
	listScroll = restore;
	if (state.tab !== 'video') syncFloatingVideo();
	app.replaceChildren();
	if (state.tab === 'home') app.append(main(), commandDock());
	else app.append(header(), statusLine(), main(), commandDock());
	mountOfflineBanner();
	mountUpdateBanner();
	mountRecoveryBanner();
	syncFloatingVideo();
	const next = app.querySelector('main');
	if (next) next.scrollTop = restore;
	listTab = state.tab;
	if (formDrafts) restoreFormDrafts(next, formDrafts);
	if (focus && !state.speedMenu) {
		const input = app.querySelector('.command-input');
		if (input) {
			input.focus({ preventScroll: true });
			input.value = draft;
			if (cmdCaret && typeof input.setSelectionRange === 'function') {
				const len = input.value.length;
				input.setSelectionRange(Math.min(cmdCaret.start, len), Math.min(cmdCaret.end, len));
			}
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

function mountOfflineBanner() {
	if (!app) return;
	const existing = app.querySelector('#offline-banner');
	const model = offlineBannerState({
		online: state.online,
		dirty: state.dirty,
		busy: state.busy,
		lastError: state.lastSyncError,
		hasSync: hasSync(),
	});
	const banner = renderOfflineBanner(model, {
		existing,
		onRetry: () => {
			state.lastSyncError = '';
			mountOfflineBanner();
			push({ skipConfirm: true }).catch(() => {});
		},
	});
	if (!banner || banner.parentElement === app) return;
	const bar = app.querySelector('header.app-bar');
	if (bar) bar.after(banner);
	else app.prepend(banner);
}

function mountUpdateBanner() {
	if (!app) return;
	const existing = app.querySelector('#update-banner');
	if (!state.updateReady) {
		existing?.remove();
		return;
	}
	if (existing) return;
	const banner = document.createElement('div');
	banner.id = 'update-banner';
	banner.className = 'offline-banner update-banner';
	banner.setAttribute('role', 'status');
	const text = document.createElement('span');
	text.className = 'offline-banner-text';
	text.textContent = 'Update available';
	const tools = document.createElement('span');
	tools.className = 'update-banner-actions';
	const reloadBtn = button('Reload', () => window.location.reload(), 'ghost offline-retry');
	const dismissBtn = button('×', () => {
		state.updateReady = false;
		banner.remove();
	}, 'ghost');
	dismissBtn.setAttribute('aria-label', 'Dismiss update notice');
	tools.append(reloadBtn, dismissBtn);
	banner.append(text, tools);
	const offline = app.querySelector('#offline-banner');
	const bar = app.querySelector('header.app-bar');
	if (offline) offline.after(banner);
	else if (bar) bar.after(banner);
	else app.prepend(banner);
}

function mountRecoveryBanner() {
	if (!app) return;
	const existing = app.querySelector('#recovery-reminder-banner');
	const visible = Boolean(
		state.recoveryReminder &&
		!state.recoveryKeyBanner &&
		!state.account?.hasRecoveryKey &&
		state.tab !== 'settings',
	);
	if (!visible) {
		existing?.remove();
		return;
	}
	if (existing) return;
	const banner = document.createElement('div');
	banner.id = 'recovery-reminder-banner';
	banner.className = 'offline-banner update-banner';
	banner.setAttribute('role', 'status');
	const text = document.createElement('span');
	text.className = 'offline-banner-text';
	text.textContent = 'Private vault is E2EE. Save a recovery key — passwords cannot be reset without it.';
	const tools = document.createElement('span');
	tools.className = 'update-banner-actions';
	const openBtn = button('Save key', () => {
		go('settings');
		generateAccountRecoveryKey();
	}, 'ghost offline-retry');
	const dismissBtn = button('×', () => {
		state.recoveryReminder = false;
		banner.remove();
	}, 'ghost');
	dismissBtn.setAttribute('aria-label', 'Dismiss recovery key notice');
	tools.append(openBtn, dismissBtn);
	banner.append(text, tools);
	const prev = app.querySelector('#update-banner') || app.querySelector('#offline-banner') || app.querySelector('header.app-bar');
	if (prev) prev.after(banner);
	else app.prepend(banner);
}

function header() {
	const noteRes = state.noteId ? resourceById(state.shares, state.noteId) : null;
	return buildHeader({
		tab: state.tab,
		noteMode: state.noteMode,
		noteId: state.noteId,
		noteIsOwner: noteRes ? noteRes.isOwner !== false : true,
		chatId: state.chatId,
		showId: state.showId,
		stockSymbol: state.stockSymbol,
		aiSettings: aiView(),
		onGo: (tab) => go(tab),
		onToggleNoteMode: () => {
			state.noteMode = state.noteMode === 'edit' ? 'view' : 'edit';
			render();
		},
		onOpenNoteSettings: (id) => {
			if (!id) return;
			state.noteSettingsId = id;
			state.shareStatus = '';
			state.tab = 'notes';
			render();
		},
		onDeleteNote: confirmDeleteNote,
		onOpenChat: openChat,
		onStartNewChat: startNewChat,
	});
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
	else if (state.tab === 'clock') el.append(clockScreen());
	else if (state.tab === 'help') el.append(helpScreen());
	else if (state.tab === 'weather') el.append(weatherScreen());
	else if (state.tab === 'chat') el.append(chatScreen());
	else if (state.tab === 'chats') el.append(chatHistoryScreen());
	else el.append(homeScreen());
	return el;
}

function go(tab, prompt, opts = {}) {
	if (state.tab === 'article' && tab !== 'article') saveReadingPlace(true);
	if (state.tab === 'video' && tab !== 'video') checkpointVideo(true);
	const changingPage = tab !== state.tab;
	if (tab === 'video' && state.tab !== 'video') videoSpeak.returnTab = state.tab || 'videos';
	state.tab = tab;
	state.hits = [];
	state.menu = null;
	state.draft = '';
	state.editTodoId = null;
	state.editHabitId = null;
	state.movingTodoId = null;
	state.shareStatus = '';
	if (tab !== 'tasks') state.taskListSettingsId = null;
	if (tab !== 'notes') state.noteSettingsId = null;
	state.prompt = prompt || pagePrompt(tab);
	if (tab !== 'note') state.noteId = null;
	if (tab !== 'show' && tab !== 'episode') state.showId = tab === 'pods' ? null : state.showId;
	if (tab !== 'episode') state.episodeId = tab === 'show' ? state.episodeId : null;
	if (tab !== 'stock') {
		state.stockSymbol = tab === 'stocks' ? state.stockSymbol : null;
		state.stockScrub = null;
	}
	if (tab !== 'stocks') state.stockSettingsOpen = false;
	if (changingPage) state.speedMenu = false;
	state.voiceMenu = false;
	if (tab !== 'article') state.articleId = tab === 'read' ? state.articleId : null;
	if (tab !== 'video') state.videoId = tab === 'videos' ? state.videoId : null;
	if (changingPage && !opts.fromHistory) pushNavState();
	if (changingPage && (tab === 'pods' || tab === 'show')) {
		refreshPodcastFeeds({ rerender: true }).catch(() => {});
	}
	if (changingPage && tab === 'videos') {
		refreshChannelFeeds(false).catch(() => {});
	}
	render();
}

function homeScreen() {
	return buildHomeScreen({
		doc: state.doc,
		items: items(),
		pendingComplete,
		menu: state.menu,
		homePane: state.homePane,
		weather: state.weather,
		units: weatherUnits(),
		statusEl: statusLine('clock-status'),
		podcastMarkEl: buildPodcastMark({
			doc: state.doc,
			readSpeak,
			audio,
			episodeId: state.episodeId,
			pausedAt: state.pausedAt,
			onToggleArticle: readToggle,
			onToggleEpisode: togglePlay,
			onOpenPods: () => go('pods'),
		}),
		weatherMarkEl: buildWeatherMark({
			weather: state.weather,
			units: weatherUnits(),
			onOpenWeather: () => go('weather'),
		}),
		tickerMarkEl: buildTickerMark({
			doc: state.doc,
			quotes: state.quotes,
			tickerAt: state.tickerAt,
			onOpenStocks: () => go('stocks'),
		}),
		renderTodoRow: todoRow,
		renderHabitRow: habitRow,
		onSetHomePane: (pane) => {
			state.homePane = pane;
			render();
		},
		onGo: (tab) => go(tab),
	});
}

function helpScreen() {
	return buildHelpScreen();
}

function commandDock() {
	return buildCommandDock({
		tab: state.tab,
		prompt: state.prompt,
		draft: state.draft,
		menu: state.menu,
		editTodoId: state.editTodoId,
		editHabitId: state.editHabitId,
		onPickPrefix: pickPrefix,
		onRunSlash: runSlash,
		onCancelEdit: cancelEdit,
		onGlyphClick: (resetHome, curMenu) => {
			if (resetHome) {
				state.prompt = DEFAULT_PROMPT;
				state.menu = null;
				render();
				return;
			}
			state.menu = curMenu === 'prefix' ? null : 'prefix';
			render();
		},
		onInput: (next) => {
			const promptChanged = next.prompt !== state.prompt;
			state.prompt = next.prompt;
			state.draft = next.input;
			let clearedEdit = false;
			if (!state.draft.trim() && (state.editTodoId || state.editHabitId)) {
				state.editTodoId = null;
				state.editHabitId = null;
				clearedEdit = true;
			}
			if (next.prompt === '/') state.menu = 'slash';
			else if (state.menu === 'slash') state.menu = null;
			if (state.tab === 'chat') {
				const link = app.querySelector('#hermes-open-link');
				if (link) {
					const thread = (state.doc?.chats || []).find((row) => row.id === state.chatId);
					const href = hermesHandoffHref(aiView(), state.draft, thread?.messages || []);
					if (href) link.href = href;
				}
			}
			if (promptChanged || next.prompt === '/' || clearedEdit) render();
		},
		onSubmit: submitCommand,
	});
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
		else addTodo(text);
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
	if (state.tab === 'clock') {
		submitClockCommand(text);
		return;
	}
	setStatus('Unknown command. Type /help.');
}

function runSlash(name) {
	const hit = slashResolve(name) || builtinPage(name);
	const key = hit?.name || hit;
	state.draft = '';
	state.menu = null;
	if (key === 'ai') {
		go('chat', '?');
		return;
	}
	if (key === 'clock') {
		go('clock');
		return;
	}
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

let suppressHabitEdit = false;

function habitsScreen() {
	return buildHabitsScreen({
		doc: state.doc,
		getHabits: () => state.doc?.habits || [],
		editHabitId: state.editHabitId,
		getSuppressEdit: () => suppressHabitEdit,
		setSuppressEdit: (val) => {
			suppressHabitEdit = Boolean(val);
		},
		onSetHabitSettings: setHabitSettings,
		onPreviewHabitSound: previewHabitSound,
		onToggleHabitMark: (habitId, slot) => {
			mutate({ habitMarks: toggleMark(state.doc.habitMarks, habitId, slot, Date.now()) });
		},
		onBeginHabitEdit: beginHabitEdit,
		onSaveHabitSettings: saveHabitSettings,
		onCloseHabitSettings: closeHabitSettings,
		onMoveHabit: moveHabit,
		onRemoveHabit: removeHabit,
	});
}

function habitRow(habit, slot, details) {
	return buildHabitRow(habit, slot, details, {
		habitMarks: state.doc?.habitMarks || [],
		editHabitId: state.editHabitId,
		onToggleHabitMark: (habitId, s) => {
			mutate({ habitMarks: toggleMark(state.doc.habitMarks, habitId, s, Date.now()) });
		},
		onBeginHabitEdit: beginHabitEdit,
		onRemoveHabit: removeHabit,
	});
}

function setHabitSettings(next) {
	ensureDoc();
	mutate({ settings: { ...(state.doc.settings || {}), ...next } });
}

let habitAudioCtx = null;

function habitAudioContext() {
	const Ctor = typeof AudioContext !== 'undefined' ? AudioContext : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
	if (!Ctor) return null;
	if (!habitAudioCtx || habitAudioCtx.state === 'closed') habitAudioCtx = new Ctor();
	return habitAudioCtx;
}

function previewHabitSound(name) {
	const freq = { PULSE: 440, CHIME: 880, BELL: 660, ORTHODOX: 330, HUM: 220 }[name];
	if (!freq) return;
	try {
		const ctx = habitAudioContext();
		if (!ctx) return;
		const play = () => {
			try {
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				osc.frequency.value = freq;
				osc.type = name === 'HUM' ? 'sine' : name === 'BELL' ? 'triangle' : 'square';
				gain.gain.setValueAtTime(0.04, ctx.currentTime);
				osc.connect(gain).connect(ctx.destination);
				osc.start();
				osc.stop(ctx.currentTime + 0.22);
				osc.onended = () => {
					try {
						osc.disconnect();
						gain.disconnect();
					} catch {
						/* ignore */
					}
				};
			} catch {
				/* audio blocked */
			}
		};
		if (ctx.state === 'suspended') {
			ctx.resume()
				.then(() => {
					if (ctx.state === 'running') play();
				})
				.catch(() => {});
		} else if (ctx.state === 'running') {
			play();
		}
	} catch {
		/* audio unavailable */
	}
}

function beginHabitEdit(habit) {
	state.editHabitId = habit.id;
	state.tab = 'habits';
	state.menu = null;
	render();
}

function closeHabitSettings() {
	state.editHabitId = null;
	render();
}

function saveHabitSettings(id, draft) {
	state.editHabitId = null;
	updateHabit(id, draft);
}

function moveHabit(id, delta) {
	const current = orderedHabits(state.doc?.habits || []);
	const from = current.findIndex((habit) => habit.id === id);
	if (from < 0) return;
	const to = from + delta;
	if (to < 0 || to >= current.length) return;
	holdSync('order');
	mutate({ habits: moveHabits(state.doc.habits || [], from, to, Date.now()) });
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

function showHabitNotification(title, body) {
	const options = { body };
	try {
		if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller && navigator.serviceWorker.ready) {
			navigator.serviceWorker.ready
				.then((reg) => reg.showNotification(title, options))
				.catch(() => {
					try {
						new Notification(title, options);
					} catch {
						/* notification unavailable */
					}
				});
			return;
		}
		new Notification(title, options);
	} catch {
		try {
			navigator.serviceWorker?.ready?.then((reg) => reg.showNotification(title, options)).catch(() => {});
		} catch {
			/* notification unavailable */
		}
	}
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
		showHabitNotification(due.name, habit ? scheduleLabel(habit) : 'due');
		previewHabitSound(habitSoundName(state.doc.settings));
	}
	const next = nextReminderAt(state.doc.habits, state.doc.habitMarks, now, zone);
	if (next == null) return;
	habitTimer = setTimeout(armHabitReminders, Math.max(1000, Math.min(next - now, 60_000)));
}

const firedAlarms = new Set();

function clockScreen() {
	return buildClockScreen({
		doc: state.doc,
		timers: state.timers,
		onAddTimer: addAndStartTimer,
		onToggleTimer: toggleTimer,
		onResetTimer: resetTimer,
		onRemoveTimer: removeTimer,
		onAddAlarm: addAlarm,
		onToggleAlarm: toggleAlarm,
		onRemoveAlarm: removeAlarm,
		onAddZone: addZone,
		onRemoveZone: removeZone,
		onStatus: setStatus,
		onSuppressFormRestore: () => {
			suppressFormRestore = true;
		},
	});
}

function submitClockCommand(text) {
	const alarm = parseAlarmInput(text);
	if (alarm) {
		state.draft = '';
		addAlarm(alarm);
		return;
	}
	const timer = parseTimerInput(text);
	if (timer) {
		state.draft = '';
		addAndStartTimer(timer.durationMs, timer.label);
		return;
	}
	const zone = resolveZoneInput(text);
	if (zone) {
		state.draft = '';
		addZone(zone);
		return;
	}
	setStatus('Type an alarm (7:30 weekdays gym), timer (5m tea), or timezone (Tokyo).');
}

function addAlarm(parsed) {
	ensureDoc();
	const now = Date.now();
	const alarm = {
		id: newId(now),
		hour: parsed.hour,
		minute: parsed.minute,
		enabled: true,
		label: parsed.label || '',
		days: parsed.days || [],
		snoozeUntil: null,
		lastFiredAt: null,
		updatedAt: now,
	};
	mutate({
		alarms: [...(state.doc.alarms || []), alarm],
		deletedAlarmIds: (state.doc.deletedAlarmIds || []).filter((id) => id !== alarm.id),
	});
	if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
		Notification.requestPermission().catch(() => {});
	}
}

function toggleAlarm(id) {
	ensureDoc();
	const now = Date.now();
	mutate({
		alarms: (state.doc.alarms || []).map((alarm) => {
			if (alarm.id !== id) return alarm;
			const enabled = alarm.enabled === false;
			return { ...alarm, enabled, snoozeUntil: enabled ? alarm.snoozeUntil : null, updatedAt: now };
		}),
	});
}

function removeAlarm(id) {
	ensureDoc();
	mutate({
		alarms: (state.doc.alarms || []).filter((alarm) => alarm.id !== id),
		deletedAlarmIds: [...new Set([...(state.doc.deletedAlarmIds || []), id])],
	});
}

function addZone(resolved) {
	ensureDoc();
	const existing = (state.doc.zones || []).some((z) => String(z.zoneId).toLowerCase() === resolved.zoneId.toLowerCase());
	if (existing) {
		setStatus(`${resolved.label} is already added.`);
		return;
	}
	const zone = { id: newId(), label: resolved.label, zoneId: resolved.zoneId };
	mutate({
		zones: [...(state.doc.zones || []), zone],
		deletedZoneIds: (state.doc.deletedZoneIds || []).filter((id) => id !== zone.id),
	});
}

function removeZone(id) {
	ensureDoc();
	mutate({
		zones: (state.doc.zones || []).filter((z) => z.id !== id),
		deletedZoneIds: [...new Set([...(state.doc.deletedZoneIds || []), id])],
	});
}

function addAndStartTimer(durationMs, label = '') {
	const now = Date.now();
	const timer = startTimerState({
		id: newId(now),
		durationMs,
		remainingMs: durationMs,
		running: false,
		endsAt: null,
		label: label || '',
	}, now);
	saveTimers([timer, ...state.timers]);
	if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
		Notification.requestPermission().catch(() => {});
	}
	render();
}

function toggleTimer(id) {
	const now = Date.now();
	saveTimers(
		state.timers.map((t) => (t.id === id ? (t.running ? pauseTimerState(t, now) : startTimerState(t, now)) : t)),
	);
	render();
}

function resetTimer(id) {
	saveTimers(state.timers.map((t) => (t.id === id ? resetTimerState(t) : t)));
	render();
}

function removeTimer(id) {
	saveTimers(state.timers.filter((t) => t.id !== id));
	render();
}

function tickClock() {
	const now = Date.now();
	let changed = false;
	const nextTimers = state.timers.map((timer) => {
		if (!timer.running) return timer;
		const left = remainingTimerMs(timer, now);
		if (left <= 0) {
			changed = true;
			const label = timer.label || formatTimer(timer.durationMs);
			previewHabitSound(habitSoundName(state.doc?.settings) || 'CHIME');
			if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
				showHabitNotification('Timer done', label);
			}
			noteStatus(`Timer done: ${label}`);
			return resetTimerState(timer);
		}
		return timer;
	});
	if (changed) {
		saveTimers(nextTimers);
		if (state.tab === 'clock') render();
	} else if (state.tab === 'clock') {
		for (const timer of state.timers) {
			if (!timer.running) continue;
			const el = app.querySelector(`[data-timer-id="${CSS.escape(timer.id)}"]`);
			if (el) el.textContent = formatTimer(remainingTimerMs(timer, now));
		}
		app.querySelectorAll('.zone-time').forEach((el) => {
			const zid = el.dataset.zoneId;
			if (zid) el.textContent = formatZoneTime(zid, now);
		});
	}
	// Check synced alarms once per minute
	const alarms = state.doc?.alarms || [];
	if (alarms.length) {
		const dt = new Date(now);
		const curH = dt.getHours();
		const curM = dt.getMinutes();
		const isoDay = dt.getDay() === 0 ? 7 : dt.getDay();
		const minuteKey = `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}-${curH}:${curM}`;
		for (const alarm of alarms) {
			if (alarm.enabled === false) continue;
			if (Number(alarm.hour) !== curH || Number(alarm.minute) !== curM) continue;
			const days = Array.isArray(alarm.days) ? alarm.days.map(Number) : [];
			if (days.length && !days.includes(isoDay)) continue;
			const fireKey = `${alarm.id}:${minuteKey}`;
			if (firedAlarms.has(fireKey)) continue;
			firedAlarms.add(fireKey);
			previewHabitSound(habitSoundName(state.doc?.settings) || 'CHIME');
			const titleText = alarm.label || formatAlarmTime(alarm.hour, alarm.minute);
			if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
				showHabitNotification('Alarm', titleText);
			}
			noteStatus(`Alarm: ${titleText}`);
		}
	}
}

let suppressTodoEdit = false;

function beginEditTodo(item) {
	state.editTodoId = item.id;
	state.tab = 'tasks';
	state.prompt = '-';
	state.draft = item.text;
	state.menu = null;
	render();
	app.querySelector('.command-input')?.focus({ preventScroll: true });
}

const dirtyShareIds = new Set();
const pendingSharedDeletes = new Map();
let sharePushTimer = 0;

function activeSharedListResource(listId = state.activeTaskListId) {
	if (!listId) return null;
	const res = resourceById(state.shares, listId);
	return res && res.kind === 'list' && !res.isOwner ? res : null;
}

function activeTaskItems() {
	const shared = activeSharedListResource();
	if (shared) return Array.isArray(shared.document?.items) ? shared.document.items : [];
	return items();
}

function allDisplayNotes() {
	const personal = items().filter(isNote);
	const seen = new Set(personal.map((n) => n.id));
	const shared = collaboratorNotes(state.shares).filter((n) => !seen.has(n.id));
	return [...personal, ...shared];
}

function upsertShareResourceLocal(resource) {
	if (!resource?.id) return;
	const rest = (state.shares.resources || []).filter((r) => r.id !== resource.id);
	state.shares = { ...state.shares, resources: [resource, ...rest] };
	saveSharesCache(state.shares);
}

function removeShareResourceLocal(resourceId) {
	state.shares = {
		...state.shares,
		resources: (state.shares.resources || []).filter((r) => r.id !== resourceId),
	};
	saveSharesCache(state.shares);
}

function recordPendingSharedDelete(listId, itemId) {
	if (!listId || !itemId) return;
	if (!pendingSharedDeletes.has(listId)) pendingSharedDeletes.set(listId, new Set());
	pendingSharedDeletes.get(listId).add(itemId);
}

function scheduleSharePush(resourceId) {
	if (!resourceId) return;
	dirtyShareIds.add(resourceId);
	if (!signedIn()) return;
	clearTimeout(sharePushTimer);
	sharePushTimer = setTimeout(() => {
		flushDirtyShares().catch(() => {});
	}, 900);
}

async function flushDirtyShares() {
	if (!signedIn() || !dirtyShareIds.size) return;
	const token = state.account?.token || '';
	const ids = [...dirtyShareIds];
	for (const id of ids) {
		const res = resourceById(state.shares, id);
		if (!res) {
			dirtyShareIds.delete(id);
			continue;
		}
		let payload = null;
		if (res.isOwner) {
			if (res.kind === 'list') {
				const extraDel = [...(pendingSharedDeletes.get(id) || [])];
				payload = buildListShareDocument(state.doc, id, extraDel);
			} else if (res.kind === 'note') {
				payload = buildNoteShareDocument(state.doc, id);
			}
		} else {
			payload = res.document;
		}
		if (!payload) {
			dirtyShareIds.delete(id);
			continue;
		}
		try {
			const reply = await putSharedResource({ token, resourceId: id, document: payload });
			dirtyShareIds.delete(id);
			pendingSharedDeletes.delete(id);
			if (reply?.resource) {
				upsertShareResourceLocal(reply.resource);
				if (reply.resource.isOwner) {
					const merged = mergeOwnedSharesIntoDoc(state.doc, { resources: [reply.resource] });
					if (merged.changed) {
						state.doc = merged.doc;
						saveSnapshot(state.doc);
					}
				}
			}
		} catch {
			// Keep in dirtyShareIds to retry on next sync.
		}
	}
}

async function syncShares() {
	if (!signedIn()) return;
	await flushDirtyShares();
	const token = state.account?.token || '';
	const data = await fetchShares(token);
	if (!data || !data.ok) return;
	state.shares = {
		invites: Array.isArray(data.invites) ? data.invites : [],
		resources: Array.isArray(data.resources) ? data.resources : [],
	};
	saveSharesCache(state.shares);
	const merged = mergeOwnedSharesIntoDoc(state.doc, state.shares);
	if (merged.changed) {
		state.doc = merged.doc;
		saveSnapshot(state.doc);
	}
	if (state.activeTaskListId) {
		const lists = allTaskLists(state.doc, state.shares);
		if (!lists.some((l) => l.id === state.activeTaskListId)) {
			state.activeTaskListId = PRIORITIES_LIST_ID;
		}
	}
}

function createTaskList(name) {
	const trimmed = String(name || '').trim();
	if (!trimmed) return;
	ensureDoc();
	const now = Date.now();
	const id = newId(now);
	const nextList = { id, name: trimmed, createdAt: now, updatedAt: now, order: 0, orderedAt: 0 };
	mutate({ taskLists: [...(state.doc.taskLists || []), nextList] });
	state.activeTaskListId = id;
	state.taskListSettingsId = null;
	render();
}

function renameTaskList(id, name) {
	const trimmed = String(name || '').trim();
	if (!id || !trimmed) return;
	ensureDoc();
	const now = Date.now();
	const nextLists = (state.doc.taskLists || []).map((l) => (l.id === id ? { ...l, name: trimmed, updatedAt: now } : l));
	mutate({ taskLists: nextLists });
	if (resourceById(state.shares, id)?.isOwner) scheduleSharePush(id);
	state.shareStatus = 'Saved.';
	render();
}

async function deleteTaskList(id) {
	if (!id) return;
	if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('Delete this list and its tasks?')) {
		return;
	}
	ensureDoc();
	const removedTaskIds = items()
		.filter((item) => isTodo(item) && itemListId(item) === id)
		.map((item) => item.id);
	const deletedTaskListIds = [...new Set([...(state.doc.deletedTaskListIds || []), id])];
	const deletedIds = [...new Set([...(state.doc.deletedIds || []), ...removedTaskIds])];
	const nextLists = (state.doc.taskLists || []).filter((l) => l.id !== id);
	const nextItems = items().filter((item) => !(isTodo(item) && itemListId(item) === id));
	mutate({ taskLists: nextLists, deletedTaskListIds, items: nextItems, deletedIds });
	const res = resourceById(state.shares, id);
	if (res?.isOwner) {
		removeShareResourceLocal(id);
		if (signedIn()) {
			deleteSharedResource({ token: state.account?.token || '', resourceId: id }).catch(() => {});
		}
	}
	if (state.activeTaskListId === id) state.activeTaskListId = PRIORITIES_LIST_ID;
	state.taskListSettingsId = null;
	render();
}

async function inviteCollaborator(kind, resourceId, email) {
	if (!signedIn()) {
		state.shareStatus = 'Sign in to share.';
		render();
		return;
	}
	ensureDoc();
	const docPayload = kind === 'list'
		? buildListShareDocument(state.doc, resourceId, [...(pendingSharedDeletes.get(resourceId) || [])])
		: buildNoteShareDocument(state.doc, resourceId);
	if (!docPayload) {
		state.shareStatus = `Could not find ${kind} to share.`;
		render();
		return;
	}
	state.shareBusy = true;
	state.shareStatus = '';
	render();
	try {
		const reply = await inviteShare({
			token: state.account?.token || '',
			kind,
			resourceId,
			email,
			document: docPayload,
		});
		if (reply?.resource) upsertShareResourceLocal(reply.resource);
		state.shareStatus = `Invited ${email}.`;
	} catch (err) {
		state.shareStatus = err?.message || String(err);
	} finally {
		state.shareBusy = false;
		render();
	}
}

async function revokeCollaborator(resourceId, email) {
	if (!signedIn()) return;
	state.shareBusy = true;
	state.shareStatus = '';
	render();
	try {
		const reply = await revokeShareMember({
			token: state.account?.token || '',
			resourceId,
			email,
		});
		if (reply?.resource) upsertShareResourceLocal(reply.resource);
		state.shareStatus = `Removed ${email}.`;
	} catch (err) {
		state.shareStatus = err?.message || String(err);
	} finally {
		state.shareBusy = false;
		render();
	}
}

async function leaveSharedItem(kind, resourceId) {
	if (!signedIn()) return;
	state.shareBusy = true;
	state.shareStatus = '';
	render();
	try {
		await leaveSharedResource({ token: state.account?.token || '', resourceId });
		removeShareResourceLocal(resourceId);
		if (kind === 'list') {
			if (state.activeTaskListId === resourceId) state.activeTaskListId = PRIORITIES_LIST_ID;
			state.taskListSettingsId = null;
		} else {
			state.noteSettingsId = null;
			if (state.noteId === resourceId) state.noteId = null;
		}
	} catch (err) {
		state.shareStatus = err?.message || String(err);
	} finally {
		state.shareBusy = false;
		render();
	}
}

async function acceptInviteAction(inv) {
	if (!signedIn() || !inv?.shareId) return;
	try {
		const reply = await acceptShareInvite({ token: state.account?.token || '', shareId: inv.shareId });
		state.shares = {
			invites: (state.shares.invites || []).filter((row) => row.shareId !== inv.shareId),
			resources: reply?.resource
				? [reply.resource, ...(state.shares.resources || []).filter((r) => r.id !== reply.resource.id)]
				: (state.shares.resources || []),
		};
		saveSharesCache(state.shares);
		if (inv.kind === 'list' && inv.resourceId) {
			state.activeTaskListId = inv.resourceId;
		}
		setStatus(`Joined "${inv.title}".`);
	} catch (err) {
		setStatus(err?.message || String(err));
	}
}

async function declineInviteAction(inv) {
	if (!signedIn() || !inv?.shareId) return;
	try {
		await declineShareInvite({ token: state.account?.token || '', shareId: inv.shareId });
		state.shares = {
			...state.shares,
			invites: (state.shares.invites || []).filter((row) => row.shareId !== inv.shareId),
		};
		saveSharesCache(state.shares);
		render();
	} catch (err) {
		setStatus(err?.message || String(err));
	}
}

function moveTaskBetweenLists(taskId, targetListId) {
	const destId = String(targetListId || '');
	const now = Date.now();
	const sourceShared = activeSharedListResource();
	const destShared = activeSharedListResource(destId);

	// Locate source task
	const sourceList = sourceShared ? (sourceShared.document?.items || []) : items();
	const task = sourceList.find((row) => row.id === taskId && isTodo(row));
	if (!task) return;
	const sourceListId = sourceShared ? sourceShared.id : itemListId(task);
	if (sourceListId === destId) {
		state.movingTodoId = null;
		render();
		return;
	}

	const sourceIsSharedOwned = Boolean(sourceListId && resourceById(state.shares, sourceListId)?.isOwner);
	const destIsSharedOwned = Boolean(destId && resourceById(state.shares, destId)?.isOwner);
	const crossesSharedBoundary = Boolean(sourceShared || destShared || sourceIsSharedOwned || destIsSharedOwned);

	if (!crossesSharedBoundary) {
		setItems(moveItemToList(items(), taskId, destId, now));
		state.movingTodoId = null;
		render();
		return;
	}

	const movedCopy = {
		id: newId(now),
		kind: 'todo',
		text: task.text,
		listId: destId,
		createdAt: task.createdAt || now,
		completedAt: task.completedAt ?? null,
		updatedAt: now,
		order: 0,
		orderedAt: 0,
	};

	// 1. Add to destination
	if (destShared) {
		const nextDoc = {
			...destShared.document,
			items: [movedCopy, ...(destShared.document?.items || [])],
		};
		upsertShareResourceLocal({ ...destShared, document: nextDoc });
		scheduleSharePush(destShared.id);
	} else {
		ensureDoc();
		setItems([movedCopy, ...items()]);
		if (destIsSharedOwned) scheduleSharePush(destId);
	}

	// 2. Remove from source
	if (sourceShared) {
		const nextDoc = {
			...sourceShared.document,
			items: (sourceShared.document?.items || []).filter((row) => row.id !== taskId),
			deletedIds: [...new Set([...(sourceShared.document?.deletedIds || []), taskId])],
		};
		upsertShareResourceLocal({ ...sourceShared, document: nextDoc });
		scheduleSharePush(sourceShared.id);
	} else {
		ensureDoc();
		const deletedIds = [...new Set([...(state.doc.deletedIds || []), taskId])];
		mutate({ items: items().filter((row) => row.id !== taskId), deletedIds });
		if (sourceIsSharedOwned) {
			recordPendingSharedDelete(sourceListId, taskId);
			scheduleSharePush(sourceListId);
		}
	}

	state.movingTodoId = null;
	render();
}

function tasksScreen() {
	const lists = allTaskLists(state.doc, state.shares);
	const activeItems = activeTaskItems();
	return buildTasksScreen({
		items: activeItems,
		getItems: activeTaskItems,
		taskLists: lists,
		activeListId: state.activeTaskListId,
		listSettingsId: state.taskListSettingsId,
		movingTodoId: state.movingTodoId,
		invites: invitesForKind(state.shares, 'list'),
		signedIn: signedIn(),
		shareStatus: state.shareStatus,
		shareBusy: state.shareBusy,
		pendingComplete,
		leavingComplete,
		enteringComplete,
		editTodoId: state.editTodoId,
		getSuppressEdit: () => suppressTodoEdit,
		setSuppressEdit: (val) => {
			suppressTodoEdit = Boolean(val);
		},
		onSelectList: (listId) => {
			state.activeTaskListId = String(listId || '');
			state.movingTodoId = null;
			state.editTodoId = null;
			state.taskListSettingsId = null;
			render();
		},
		onCreateList: createTaskList,
		onOpenListSettings: (listId) => {
			state.taskListSettingsId = listId;
			state.shareStatus = '';
			render();
		},
		onCloseListSettings: () => {
			state.taskListSettingsId = null;
			state.shareStatus = '';
			render();
		},
		onRenameList: renameTaskList,
		onDeleteList: deleteTaskList,
		onInviteListEmail: (listId, email) => inviteCollaborator('list', listId, email),
		onRevokeListEmail: revokeCollaborator,
		onLeaveList: (listId) => leaveSharedItem('list', listId),
		onAcceptInvite: acceptInviteAction,
		onDeclineInvite: declineInviteAction,
		onToggleMovePicker: (todoId) => {
			state.movingTodoId = todoId;
			render();
		},
		onMoveTodoToList: moveTaskBetweenLists,
		onToggleTodo: toggleTodo,
		onBeginEditTodo: beginEditTodo,
		onMoveTodo: moveTodo,
		onRemoveItem: removeItem,
	});
}

function todoRow(item, done, details, opts = {}) {
	return buildTodoRow(item, done, details, {
		settled: Boolean(opts.settled),
		editTodoId: state.editTodoId,
		leavingComplete,
		enteringComplete,
		getSuppressEdit: () => suppressTodoEdit,
		setSuppressEdit: (val) => {
			suppressTodoEdit = Boolean(val);
		},
		onToggleTodo: toggleTodo,
		onBeginEditTodo: beginEditTodo,
		onRemoveItem: removeItem,
	});
}

function moveTodo(id, delta) {
	const shared = activeSharedListResource();
	if (shared) {
		const listItems = Array.isArray(shared.document?.items) ? shared.document.items : [];
		const open = openTodos(listItems);
		const from = open.findIndex((item) => item.id === id);
		if (from < 0) return;
		const to = from + delta;
		if (to < 0 || to >= open.length) return;
		const nextDoc = { ...shared.document, items: moveOpenItems(listItems, from, to) };
		upsertShareResourceLocal({ ...shared, document: nextDoc });
		scheduleSharePush(shared.id);
		render();
		return;
	}
	const listId = state.activeTaskListId;
	const open = openTodos(items(), listId);
	const from = open.findIndex((item) => item.id === id);
	if (from < 0) return;
	const to = from + delta;
	if (to < 0 || to >= open.length) return;
	holdSync('order');
	setItems(moveOpenItems(items(), from, to, Date.now(), listId));
	if (listId && resourceById(state.shares, listId)?.isOwner) scheduleSharePush(listId);
}

let suppressNoteOpen = false;

function confirmDeleteNote(id) {
	if (!id) return;
	const res = resourceById(state.shares, id);
	if (res && !res.isOwner) return;
	if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('Delete this note?')) return;
	removeItem(id);
	if (state.noteSettingsId === id) state.noteSettingsId = null;
	if (state.tab === 'note' && state.noteId === id) go('notes');
	else render();
}

function moveNote(id, delta) {
	const notes = notesByEdited(items());
	const from = notes.findIndex((item) => item.id === id);
	if (from < 0) return;
	const to = from + delta;
	if (to < 0 || to >= notes.length) return;
	holdSync('order');
	setItems(moveNotes(items(), from, to));
}

function notesScreen() {
	const shareMetaById = new Map((state.shares?.resources || []).map((r) => [r.id, r]));
	return buildNotesScreen({
		items: allDisplayNotes(),
		getItems: allDisplayNotes,
		invites: invitesForKind(state.shares, 'note'),
		shareMetaById,
		noteSettingsId: state.noteSettingsId,
		signedIn: signedIn(),
		shareStatus: state.shareStatus,
		shareBusy: state.shareBusy,
		getSuppressOpen: () => suppressNoteOpen,
		setSuppressOpen: (val) => {
			suppressNoteOpen = Boolean(val);
		},
		onOpenNote: (id) => {
			state.tab = 'note';
			state.noteId = id;
			state.noteMode = 'view';
			pushNavState();
			render();
		},
		onOpenNoteSettings: (id) => {
			state.noteSettingsId = id;
			state.shareStatus = '';
			render();
		},
		onCloseNoteSettings: () => {
			state.noteSettingsId = null;
			state.shareStatus = '';
			render();
		},
		onInviteNoteEmail: (noteId, email) => inviteCollaborator('note', noteId, email),
		onRevokeNoteEmail: revokeCollaborator,
		onLeaveNote: (noteId) => leaveSharedItem('note', noteId),
		onAcceptInvite: acceptInviteAction,
		onDeclineInvite: declineInviteAction,
		onMoveNote: moveNote,
		onDeleteNote: confirmDeleteNote,
	});
}

function noteScreen() {
	const item = allDisplayNotes().find((entry) => entry.id === state.noteId);
	return buildNoteScreen({
		item,
		noteMode: state.noteMode,
		onUpdateNote: updateNote,
	});
}

function removeStockTicker(symbol) {
	const sym = String(symbol || '').toUpperCase();
	if (!sym) return;
	const deletedWatchAt = { ...(state.doc?.deletedWatchAt || {}), [sym]: Date.now() };
	mutate({ watchlist: removeTicker(watchlist(state.doc), sym), deletedWatchAt });
}

function moveStockTicker(symbol, delta) {
	const list = watchlist(state.doc);
	const from = list.findIndex((item) => String(item.symbol).toUpperCase() === String(symbol).toUpperCase());
	if (from < 0) return;
	const to = from + delta;
	if (to < 0 || to >= list.length) return;
	mutate({ watchlist: moveTicker(list, from, to) });
}

function stockInsertMode() {
	return String(state.doc?.settings?.stockInsert || 'TOP').toUpperCase() === 'BOTTOM' ? 'BOTTOM' : 'TOP';
}

function stocksScreen() {
	return buildStocksScreen({
		doc: state.doc,
		quotes: state.quotes,
		hits: state.hits,
		stockSettingsOpen: state.stockSettingsOpen,
		insertMode: stockInsertMode(),
		onToggleSettings: () => {
			state.stockSettingsOpen = !state.stockSettingsOpen;
			render();
		},
		onSetInsertMode: (opt) => {
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), stockInsert: opt } });
		},
		onCopyCsv: () => copyText(watchlistToCsv(watchlist(state.doc))),
		onImportCsv: (parsed) => {
			let next = watchlist(state.doc);
			const deletedWatchAt = { ...(state.doc?.deletedWatchAt || {}) };
			const insert = stockInsertMode();
			for (const entry of parsed) {
				delete deletedWatchAt[entry.symbol];
				next = addTicker(next, entry, insert);
			}
			suppressFormRestore = true;
			mutate({ watchlist: next, deletedWatchAt });
			setStatus(`Imported ${parsed.length} tickers.`);
			refreshQuotes();
		},
		onReplaceCsv: (parsed) => {
			if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(`Replace watchlist with ${parsed.length} tickers?`)) {
				return;
			}
			const now = Date.now();
			const keep = new Set(parsed.map((item) => item.symbol));
			const deletedWatchAt = { ...(state.doc?.deletedWatchAt || {}) };
			for (const item of watchlist(state.doc)) {
				const sym = String(item.symbol || '').toUpperCase();
				if (sym && !keep.has(sym)) deletedWatchAt[sym] = now;
			}
			for (const entry of parsed) delete deletedWatchAt[entry.symbol];
			suppressFormRestore = true;
			mutate({ watchlist: parsed, deletedWatchAt });
			setStatus(`Replaced watchlist with ${parsed.length} tickers.`);
			refreshQuotes();
		},
		onStatus: setStatus,
		onOpenStock: openStock,
		onMoveTicker: moveStockTicker,
		onRemoveTicker: removeStockTicker,
		onAddStockHit: addStock,
	});
}

function openEpisodeScreen(episode) {
	state.tab = 'episode';
	state.showId = episode.showId;
	state.episodeId = episode.id;
	pushNavState();
	render();
}

function podsScreen() {
	return buildPodsScreen({
		doc: state.doc,
		hits: state.hits,
		nowPlaying: nowPlayingBar(),
		playingId: playingId(),
		onGoTab: (tab) => go(tab),
		onOpenShow: (feedUrl) => {
			state.showId = feedUrl;
			go('show');
		},
		onOpenEpisode: openEpisodeScreen,
		onSubscribeHit: subscribeHit,
		onUnsubscribe: unsubscribeShow,
		onDownload: downloadEpisode,
		onDismiss: dismissEpisode,
	});
}

function podcastCatalogScreen(kind) {
	return buildPodcastCatalogScreen({
		kind,
		doc: state.doc,
		listScroll,
		activeObservers,
		onSaveToRecent: saveEpisodeToRecent,
		onDownload: downloadEpisode,
		onDismiss: dismissEpisode,
		onOpenEpisode: openEpisodeScreen,
	});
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

function saveEpisodeToRecent(episode) {
	const bag = podcastsOf(state.doc);
	const prev = progressMap(bag.progress).get(episode.id);
	const next = savedProgress(prev, episode.id, episode.durationMs || 0, Date.now());
	mutate({ podcasts: { ...bag, progress: upsertProgress(bag.progress, next) } });
}

function downloadEpisode(episode) {
	const url = episode?.enclosureUrl;
	if (!isHttpUrl(url)) return;
	const link = document.createElement('a');
	link.href = url;
	link.download = '';
	link.rel = 'noopener';
	link.target = '_blank';
	document.body.append(link);
	link.click();
	link.remove();
}

function setShowEpisodeOrder(feedUrl, order) {
	const bag = podcastsOf(state.doc);
	const key = feedKey(feedUrl);
	const nextOrder = String(order || '').toUpperCase() === 'OLDEST' ? 'OLDEST' : 'NEWEST';
	const shows = (bag.shows || []).map((item) => (feedKey(item.feedUrl) === key ? { ...item, episodeOrder: nextOrder } : item));
	mutate({ podcasts: { ...bag, shows } });
}

function unsubscribeShow(show) {
	if (!show || show.feedUrl === 'saved-articles' || show.feedUrl === 'saved-videos') return;
	if (
		typeof window !== 'undefined' &&
		typeof window.confirm === 'function' &&
		!window.confirm(`Unsubscribe from ${show.title || show.feedUrl}?`)
	) {
		return;
	}
	const bag = podcastsOf(state.doc);
	const key = feedKey(show.feedUrl);
	const deletedShowAt = { ...(bag.deletedShowAt || {}), [key]: Date.now() };
	mutate({ podcasts: { ...bag, ...unsubscribe(bag.shows, bag.episodes, bag.progress, show.feedUrl), deletedShowAt } });
	if (state.tab === 'show' && feedKey(state.showId) === key) go('pods');
}

function showScreen() {
	return buildShowScreen({
		doc: state.doc,
		showId: state.showId,
		feedFailed,
		feedInFlight,
		listScroll,
		activeObservers,
		onSetOrder: setShowEpisodeOrder,
		onUnsubscribe: unsubscribeShow,
		onDownload: downloadEpisode,
		onDismiss: dismissEpisode,
		onOpenEpisode: openEpisodeScreen,
	});
}

function episodeScreen() {
	return buildEpisodeScreen({
		doc: state.doc,
		episodeId: state.episodeId,
		audio,
		speed: state.speed,
		speedMenu: state.speedMenu,
		getDurationMs: playerDurationMs,
		onLoadEpisode: loadPodcastEpisode,
		onToggleSpeedMenu: () => {
			state.speedMenu = !state.speedMenu;
			render();
		},
		onSeekMs: seekTo,
		onSkipMs: skipBy,
		onTogglePlay: togglePlay,
	});
}

function settingsScreen() {
	return buildSettingsScreen({
		docsUrl: DOCS,
		cards: [
			accountCard(),
			autoSyncCard(),
			appearanceCard(),
			weatherCard(),
			videoSettingsCard(),
			includeAiCard(),
			aiAccessCard(),
			backupCard(),
			s3Card(),
		],
	});
}

function videoSettingsCard() {
	return buildVideoSettingsCard({
		settings: state.doc?.settings || {},
		onSaveResolver: (clean) => {
			suppressFormRestore = true;
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), videoResolverUrl: clean } });
			setStatus(clean ? 'Saved video resolver URL.' : 'Cleared video resolver URL.');
		},
		onClearResolver: () => {
			suppressFormRestore = true;
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), videoResolverUrl: '' } });
			setStatus('Cleared video resolver URL.');
		},
		onToggleSponsorBlock: (enabled) => {
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), sponsorBlockEnabled: Boolean(enabled) } });
			noteStatus(enabled ? 'SponsorBlock enabled.' : 'SponsorBlock disabled.');
		},
		onStatus: setStatus,
	});
}

function appearanceCard() {
	return buildAppearanceCard({
		settings: state.doc?.settings || {},
		onUpdateSettings: (patch) => {
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), ...patch } });
		},
		onSetAccent: (normalized) => {
			suppressFormRestore = true;
			ensureDoc();
			mutate({ settings: { ...(state.doc.settings || {}), accentHex: normalized } });
			setStatus(normalized ? `Accent set to ${normalized}.` : 'Reset accent to theme default.');
		},
		onStatus: setStatus,
	});
}

function exportBackupJson() {
	const payload = JSON.stringify(outgoingDoc(state.doc || emptyDoc()), null, 2);
	const blob = new Blob([payload], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = 'builder-launcher-backup.json';
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	setStatus('Exported builder-launcher-backup.json.');
}

function backupCard() {
	return buildBackupCard({
		onExportBackup: exportBackupJson,
		onImportFile: fileInput,
	});
}

function accountCard() {
	return buildAccountCard({
		account: state.account,
		signedIn: signedIn(),
		recoveryKeyBanner: state.recoveryKeyBanner,
		showRecoveryReminder: Boolean(state.recoveryReminder && !state.recoveryKeyBanner && !state.account?.hasRecoveryKey),
		e2eeUpgrade: state.e2eeUpgrade,
		onPromptAccountPassword: promptAccountPassword,
		onPull: () => pull(),
		onSignOut: () => signOut(),
		onSubmitAccount: submitAccount,
		onJoinWaitlist: joinWaitlist,
		onUnlockOrUpgrade: unlockOrUpgradeAccount,
		onStartE2eeUpgrade: startE2eeUpgrade,
		onSaveUpgradeBackup: saveUpgradeBackupJson,
		onCopyUpgradeRecoveryKey: copyUpgradeRecoveryKey,
		onConfirmE2eeUpgrade: confirmE2eeUpgrade,
		onCancelE2eeUpgrade: () => {
			state.e2eeUpgrade = null;
			render();
		},
		onGenerateRecoveryKey: generateAccountRecoveryKey,
		onDismissRecoveryKey: () => {
			state.recoveryKeyBanner = '';
			render();
		},
		onDismissRecoveryReminder: () => {
			state.recoveryReminder = false;
			render();
		},
		onRecoverAccount: recoverAccountWithKey,
	});
}

function promptAccountPassword(form) {
	if (state.accountCredPrompted) return;
	state.accountCredPrompted = true;
	requestAccountCredential().then((cred) => {
		fillAccountForm(document.getElementById('builder-account-form') || form, cred);
	});
}

function autoSyncCard() {
	return buildAutoSyncCard({
		autoSync: state.autoSync,
		options: AUTOSYNC,
		onSelectAutoSync: (id) => {
			saveAutoSync(id);
			render();
		},
	});
}

function includeAiCard() {
	return buildIncludeAiCard({
		includeAi: state.includeAi,
		onToggleIncludeAi: (next) => {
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
		},
	});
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
	return buildAiAccessCard({
		view: aiView(),
		probeStatus: state.hermesProbeStatus,
		onSaveAi: ({ provider, model, hermesWebUrl, hermesBaseUrl, key, clearKey }) => {
			const nextSettings = {
				...(state.doc?.settings || {}),
				provider,
				model,
			};
			if (provider === 'HERMES') {
				nextSettings.hermesWebUrl = hermesWebUrl;
				nextSettings.hermesBaseUrl = hermesBaseUrl;
			} else if (providerNeedsBaseUrl(provider)) {
				nextSettings.hermesBaseUrl = hermesBaseUrl;
			}
			try {
				if (key) localStorage.setItem(LOCAL_AI_KEY, key);
				else if (clearKey) localStorage.removeItem(LOCAL_AI_KEY);
			} catch {
				/* private mode */
			}
			if (key && state.includeAi) {
				nextSettings.apiKey = key;
			} else if (clearKey) {
				nextSettings.apiKey = '';
			}
			suppressFormRestore = true;
			ensureDoc();
			mutate({ settings: nextSettings });
			setStatus(key ? `Saved ${providerLabel(provider)} settings and browser API key.` : `Saved ${providerLabel(provider)} settings.`);
		},
		onClearKey: () => {
			try {
				localStorage.removeItem(LOCAL_AI_KEY);
			} catch {
				/* private mode */
			}
			if (state.doc?.settings?.apiKey) {
				suppressFormRestore = true;
				mutate({ settings: { ...(state.doc.settings || {}), apiKey: '' } });
			}
			setStatus('Cleared the browser API key.');
		},
		onProbeHermes: async ({ webUrl, apiBase, apiKey }) => {
			const result = await probeHermesAccess({
				webUrl,
				apiBase,
				apiKey,
				token: state.account?.token || '',
			});
			state.hermesProbeStatus = result.message;
			return result;
		},
	});
}

function startNewChat() {
	state.chatId = null;
	state.tab = 'chat';
	state.prompt = '?';
	state.draft = '';
	state.menu = null;
	pushNavState();
	render();
	app.querySelector('.command-input')?.focus({ preventScroll: true });
}

function openChat(id) {
	state.chatId = id;
	state.tab = 'chat';
	state.prompt = '?';
	state.draft = '';
	state.menu = null;
	pushNavState();
	render();
}

function chatScreen() {
	return buildChatScreen({
		chats: state.doc?.chats || [],
		chatId: state.chatId,
		asking: state.asking,
		searchLines: state.searchLines || [],
		aiSettings: aiView(),
		draft: state.draft,
		onCopyText: copyText,
	});
}

function chatHistoryScreen() {
	return buildChatHistoryScreen({
		chats: state.doc?.chats || [],
		onOpenChat: openChat,
		onDeleteChat: (id) => {
			ensureDoc();
			if (state.chatId === id) state.chatId = null;
			const deletedChatIds = [...new Set([...(state.doc.deletedChatIds || []), id])];
			mutate({ chats: dropThread(state.doc.chats, id), deletedChatIds });
		},
	});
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
	if (state.asking) return;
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
					const tokens = await apiJson('/api/ai/refresh', {
						method: 'POST',
						token: state.account?.token || '',
						body: plan,
						timeout: 20_000,
					});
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
	const res = await apiFetch('/api/ai/chat', {
		method: 'POST',
		headers: { accept: 'text/event-stream, application/json', 'content-type': 'application/json' },
		body: JSON.stringify(plan),
		token: state.account?.token || '',
		timeout: AI_TIMEOUT_MS * 2 + 10_000,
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
	const handleEvents = (events) => {
		for (const item of events) {
			if (item.event === 'search' && Array.isArray(item.data?.lines)) {
				state.searchLines = item.data.lines;
				render();
			} else if (item.event === 'done') {
				finalText = String(item.data?.text || '');
			}
		}
	};
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		const { events, rest } = consumeSseChunk(buf, decoder.decode(value, { stream: true }), false);
		buf = rest;
		handleEvents(events);
	}
	const { events } = consumeSseChunk(buf, decoder.decode(), true);
	handleEvents(events);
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
	return buildS3Card({
		creds: state.creds,
		readyCreds: readyCreds(state.creds),
		signedIn: signedIn(),
		onSaveS3: (nextCreds, ok) => {
			if (!confirmOverwriteLocal()) return;
			state.creds = nextCreds;
			saveCreds(state.creds);
			setStatus(
				ok
					? 'Saved S3 on this device. Pull to load the snapshot.'
					: 'Need endpoint, bucket, access key, and secret key.',
			);
			if (readyCreds(state.creds) && !signedIn()) pull({ overwrite: true });
		},
		onOpenFile: fileInput,
		onForgetS3: () => {
			localStorage.removeItem(CREDS_KEY);
			state.creds = loadCreds();
			setStatus('Cleared S3 credentials on this device.');
		},
	});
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
	return buildWeatherCard({
		settings: weatherSettings(),
		units: weatherUnits(),
		weatherQuery: state.weatherQuery,
		weatherHits: state.weatherHits,
		onQueryInput: (val) => {
			const q = val.trim();
			state.weatherQuery = val;
			clearTimeout(weatherDebounceTimer);
			if (!q) {
				state.weatherHits = [];
				setWeatherSettings({ weatherPlace: '', weatherLat: null, weatherLon: null });
				return;
			}
			if (q.length < 2) {
				state.weatherHits = [];
				return;
			}
			weatherDebounceTimer = setTimeout(() => searchWeatherPlaces(q), 300);
		},
		onPickPlace: (place) => {
			state.weatherHits = [];
			state.weatherQuery = place.label;
			setWeatherSettings({
				weatherPlace: place.label,
				weatherLat: place.latitude,
				weatherLon: place.longitude,
			});
		},
		onSetUnits: (item) => setWeatherSettings({ weatherUnits: item }),
	});
}

function weatherScreen() {
	return buildWeatherScreen({
		weather: state.weather,
		settings: weatherSettings(),
		units: weatherUnits(),
		onOpenSettings: () => go('settings'),
		onRefreshWeather: () => refreshWeather(),
	});
}

let weatherSearchAt = 0;
let weatherDebounceTimer = 0;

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
	if (password.length < 8 || password.length > 128) {
		setStatus('Password must be 8–128 characters.');
		return;
	}
	state.busy = true;
	setStatus(mode === 'signup' ? 'Creating encrypted account…' : 'Signing in…');
	try {
		let res;
		let vaultKeyB64 = '';
		if (mode === 'signup') {
			const code = String(data.get('code') || '');
			const kdfSalt = randomSaltHex();
			const vaultKey = randomVaultKey();
			const { authKey, kek } = await derivePasswordKeys(password, kdfSalt, VAULT_KDF_ITERATIONS);
			const wrappedVaultKey = await wrapVaultKey(vaultKey, kek);
			res = await apiJson('/api/auth/signup', {
				method: 'POST',
				body: {
					email,
					code,
					authVersion: 2,
					authKey,
					kdfSalt,
					kdfIterations: VAULT_KDF_ITERATIONS,
					wrappedVaultKey,
				},
			});
			vaultKeyB64 = bytesToBase64(vaultKey);
		} else {
			const params = await apiJson('/api/auth/params', { method: 'POST', body: { email } });
			if (Number(params.authVersion || 1) >= 2) {
				const { authKey, kek } = await derivePasswordKeys(password, params.kdfSalt, params.kdfIterations);
				res = await apiJson('/api/auth/login', { method: 'POST', body: { email, authKey } });
				const vaultKey = await unwrapVaultKey(res.wrappedVaultKey, kek);
				vaultKeyB64 = bytesToBase64(vaultKey);
			} else {
				// Staged rollout: keep existing v1 accounts on v1 during login so un-updated
				// native clients aren't locked out. Users can opt into E2EE in Settings once ready.
				res = await apiJson('/api/auth/login', { method: 'POST', body: { email, password } });
				vaultKeyB64 = '';
			}
		}
		await storeAccountCredential(email, password);
		if (shouldWipeLocalSnapshot(prevOwner, res.email)) clearLocalSnapshot();
		state.account = accountRecord({ ...res, vaultKey: vaultKeyB64 });
		state.cookieAuthed = true;
		state.recoveryKeyBanner = '';
		state.recoveryReminder = mode === 'signup' && Number(state.account.authVersion || 1) >= 2 && !state.account.hasRecoveryKey;
		saveAccount(state.account);
		saveLocalOwner(res.email);
		suppressFormRestore = true;
		state.status = `Signed in as ${res.email}`;
		await pull();
	} catch (err) {
		state.status = err.message || String(err);
		state.busy = false;
		render();
	}
}

async function startE2eeUpgrade() {
	if (!signedIn()) return;
	try {
		const vaultKey = randomVaultKey();
		const bundle = await generateRecoveryBundle(vaultKey);
		state.e2eeUpgrade = {
			vaultKey,
			recoveryKey: bundle.recoveryKey,
			recoveryAuthKey: bundle.recoveryAuthKey,
			recoveryWrappedKey: bundle.recoveryWrappedKey,
			backupSaved: false,
			recoveryCopied: false,
		};
		render();
	} catch (err) {
		setStatus(err.message || String(err));
	}
}

function saveUpgradeBackupJson() {
	if (!state.e2eeUpgrade) return;
	exportBackupJson();
	state.e2eeUpgrade = { ...state.e2eeUpgrade, backupSaved: true };
	render();
}

async function copyUpgradeRecoveryKey() {
	const upg = state.e2eeUpgrade;
	if (!upg?.recoveryKey) return;
	let copied = false;
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(upg.recoveryKey);
			copied = true;
		}
	} catch {
		copied = false;
	}
	if (!copied && typeof document !== 'undefined') {
		try {
			const ta = document.createElement('textarea');
			ta.value = upg.recoveryKey;
			ta.style.position = 'fixed';
			ta.style.opacity = '0';
			document.body.append(ta);
			ta.select();
			copied = document.execCommand('copy');
			ta.remove();
		} catch {
			copied = false;
		}
	}
	if (!copied) {
		setStatus('Could not access clipboard. Select and copy the recovery key manually, then try again.');
		return;
	}
	state.e2eeUpgrade = { ...upg, recoveryCopied: true };
	setStatus('Recovery key copied. Store it somewhere safe.');
}

async function confirmE2eeUpgrade(form) {
	const upg = state.e2eeUpgrade;
	if (!upg) return;
	if (!upg.backupSaved) {
		setStatus('Save a backup JSON first before enabling E2EE.');
		return;
	}
	if (!upg.recoveryCopied) {
		setStatus('Copy your recovery key first before enabling E2EE.');
		return;
	}
	const data = new FormData(form);
	const password = String(data.get('password') || '');
	if (password.length < 8 || password.length > 128) {
		setStatus('Enter your account password (8–128 characters).');
		return;
	}
	state.busy = true;
	setStatus('Enabling end-to-end encryption…');
	try {
		const kdfSalt = randomSaltHex();
		const { authKey, kek } = await derivePasswordKeys(password, kdfSalt, VAULT_KDF_ITERATIONS);
		const wrappedVaultKey = await wrapVaultKey(upg.vaultKey, kek);
		const upgraded = await apiJson('/api/auth/upgrade', {
			method: 'POST',
			token: state.account?.token,
			body: {
				currentPassword: password,
				authKey,
				kdfSalt,
				kdfIterations: VAULT_KDF_ITERATIONS,
				wrappedVaultKey,
				recoveryAuthKey: upg.recoveryAuthKey,
				recoveryWrappedKey: upg.recoveryWrappedKey,
			},
		});
		state.account = accountRecord({
			...state.account,
			authVersion: Number(upgraded.authVersion || 2),
			hasRecoveryKey: Boolean(upgraded.hasRecoveryKey),
			vaultKey: bytesToBase64(upg.vaultKey),
		});
		state.e2eeUpgrade = null;
		state.recoveryReminder = false;
		saveAccount(state.account);
		await pull();
	} catch (err) {
		state.status = err.message || String(err);
		state.busy = false;
		render();
	}
}

async function unlockOrUpgradeAccount(form) {
	const data = new FormData(form);
	const password = String(data.get('password') || '');
	if (password.length < 8 || password.length > 128) {
		setStatus('Enter your account password (8–128 characters).');
		return;
	}
	state.busy = true;
	setStatus('Unlocking encrypted vault…');
	try {
		const me = await apiJson('/api/auth/me', { token: state.account?.token });
		if (Number(me.authVersion || 1) >= 2) {
			const { kek } = await derivePasswordKeys(password, me.kdfSalt, me.kdfIterations);
			const vaultKey = await unwrapVaultKey(me.wrappedVaultKey, kek);
			state.account = accountRecord({
				...state.account,
				authVersion: 2,
				hasRecoveryKey: Boolean(me.hasRecoveryKey),
				vaultKey: bytesToBase64(vaultKey),
			});
			saveAccount(state.account);
			await pull();
		} else {
			state.busy = false;
			await startE2eeUpgrade();
		}
	} catch (err) {
		state.status = err.message || String(err);
		state.busy = false;
		render();
	}
}

async function generateAccountRecoveryKey() {
	if (!state.account?.vaultKey) {
		setStatus('Unlock your encrypted vault first.');
		return;
	}
	state.busy = true;
	setStatus('Generating recovery key…');
	try {
		const vaultKey = base64ToBytes(state.account.vaultKey);
		const bundle = await generateRecoveryBundle(vaultKey);
		await apiJson('/api/auth/recovery-key', {
			method: 'POST',
			token: state.account?.token,
			body: {
				recoveryAuthKey: bundle.recoveryAuthKey,
				recoveryWrappedKey: bundle.recoveryWrappedKey,
			},
		});
		state.account = accountRecord({ ...state.account, hasRecoveryKey: true });
		saveAccount(state.account);
		state.recoveryReminder = false;
		state.recoveryKeyBanner = bundle.recoveryKey;
		state.status = 'Recovery key created. Save it somewhere safe.';
	} catch (err) {
		state.status = err.message || String(err);
	}
	state.busy = false;
	render();
}

async function recoverAccountWithKey(form) {
	if (!confirmOverwriteLocal()) return;
	const data = new FormData(form);
	const email = String(data.get('email') || '').trim();
	const recoveryKey = String(data.get('recoveryKey') || '').trim();
	const newPassword = String(data.get('newPassword') || '');
	if (!email || !recoveryKey) {
		setStatus('Enter your email and recovery key.');
		return;
	}
	if (newPassword.length < 8 || newPassword.length > 128) {
		setStatus('New password must be 8–128 characters.');
		return;
	}
	const prevOwner = loadLocalOwner() || state.account?.email || '';
	state.busy = true;
	setStatus('Recovering encrypted account…');
	try {
		const { recoveryAuthKey, recoveryKek } = await deriveRecoveryKeys(recoveryKey);
		const params = await apiJson('/api/auth/recover/params', {
			method: 'POST',
			body: { email, recoveryAuthKey },
		});
		const vaultKey = await unwrapVaultKey(params.recoveryWrappedKey, recoveryKek);
		const kdfSalt = randomSaltHex();
		const { authKey, kek } = await derivePasswordKeys(newPassword, kdfSalt, VAULT_KDF_ITERATIONS);
		const wrappedVaultKey = await wrapVaultKey(vaultKey, kek);
		const res = await apiJson('/api/auth/recover', {
			method: 'POST',
			body: {
				email,
				recoveryAuthKey,
				authKey,
				kdfSalt,
				kdfIterations: VAULT_KDF_ITERATIONS,
				wrappedVaultKey,
			},
		});
		await storeAccountCredential(email, newPassword);
		if (shouldWipeLocalSnapshot(prevOwner, res.email)) clearLocalSnapshot();
		state.account = accountRecord({ ...res, vaultKey: bytesToBase64(vaultKey) });
		state.cookieAuthed = true;
		state.recoveryKeyBanner = '';
		saveAccount(state.account);
		saveLocalOwner(res.email);
		suppressFormRestore = true;
		state.status = `Recovered ${res.email}`;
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
	state.recoveryKeyBanner = '';
	state.recoveryReminder = false;
	state.e2eeUpgrade = null;
	state.shares = emptySharesState();
	state.activeTaskListId = PRIORITIES_LIST_ID;
	state.taskListSettingsId = null;
	state.noteSettingsId = null;
	dirtyShareIds.clear();
	pendingSharedDeletes.clear();
	clearSharesCache();
	clearLocalSnapshot();
	suppressFormRestore = true;
	setStatus('Signed out. Local snapshot cleared from this device.');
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

function addItem(kind, text, listId = PRIORITIES_LIST_ID) {
	const item = {
		id: newId(),
		kind,
		text,
		...(kind === 'todo' && listId ? { listId } : {}),
		createdAt: Date.now(),
		completedAt: null,
		updatedAt: 0,
	};
	setItems([item, ...items()]);
	return item;
}

function addTodo(text) {
	const targetListId = state.tab === 'tasks' ? state.activeTaskListId : PRIORITIES_LIST_ID;
	const shared = activeSharedListResource(targetListId);
	if (shared) {
		const now = Date.now();
		const item = {
			id: newId(now),
			kind: 'todo',
			listId: shared.id,
			text,
			createdAt: now,
			completedAt: null,
			updatedAt: now,
		};
		const nextDoc = { ...shared.document, items: [item, ...(shared.document?.items || [])] };
		upsertShareResourceLocal({ ...shared, document: nextDoc });
		scheduleSharePush(shared.id);
		render();
		return;
	}
	addItem('todo', text, targetListId);
	if (targetListId && resourceById(state.shares, targetListId)?.isOwner) {
		scheduleSharePush(targetListId);
	}
}

function addNote(text) {
	addItem('note', seedNote(text));
	const created = items()[0];
	state.tab = 'note';
	state.noteId = created.id;
	state.noteMode = 'edit';
	pushNavState();
	render();
}

function updateNote(id, text) {
	const now = Date.now();
	const sharedNote = resourceById(state.shares, id);
	if (sharedNote && sharedNote.kind === 'note' && !sharedNote.isOwner) {
		const nextNote = { ...(sharedNote.document?.note || { id, kind: 'note', createdAt: now }), id, kind: 'note', text, updatedAt: now };
		upsertShareResourceLocal({ ...sharedNote, document: { note: nextNote } });
		scheduleSharePush(id);
		return;
	}
	if (!state.doc) return;
	state.doc = {
		...state.doc,
		items: items().map((item) => (item.id === id ? { ...item, text, updatedAt: now } : item)),
	};
	state.dirty = true;
	saveSnapshot(state.doc);
	holdSync('text');
	maybeSyncSave();
	if (sharedNote?.isOwner) scheduleSharePush(id);
}

function updateTodoText(id, text) {
	const shared = (state.shares.resources || []).find(
		(r) => r.kind === 'list' && !r.isOwner && (r.document?.items || []).some((entry) => entry.id === id),
	);
	if (shared) {
		const now = Date.now();
		const nextItems = (shared.document?.items || []).map((entry) =>
			entry.id === id ? { ...entry, text, updatedAt: now } : entry,
		);
		upsertShareResourceLocal({ ...shared, document: { ...shared.document, items: nextItems } });
		scheduleSharePush(shared.id);
		render();
		return;
	}
	const target = items().find((item) => item.id === id);
	setItems(items().map((item) => (item.id === id ? { ...item, text, updatedAt: Date.now() } : item)));
	const lid = target ? itemListId(target) : '';
	if (lid && resourceById(state.shares, lid)?.isOwner) scheduleSharePush(lid);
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
		const row = app.querySelector(`[data-todo-id="${CSS.escape(String(id))}"]`);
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
	const shared = (state.shares.resources || []).find(
		(r) => r.kind === 'list' && !r.isOwner && (r.document?.items || []).some((entry) => entry.id === id),
	);
	if (shared) {
		const list = shared.document?.items || [];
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
		const nextItems = list.map((entry) => (entry.id === id ? toggledTodo(entry, now) : entry));
		upsertShareResourceLocal({ ...shared, document: { ...shared.document, items: nextItems } });
		scheduleSharePush(shared.id);
		render();
		return;
	}
	const list = items();
	const item = list.find((entry) => entry.id === id);
	if (!item) return;
	const lid = itemListId(item);
	const markingDone = item.completedAt == null;
	if (markingDone) {
		const shown = displayOpenTodos(list, pendingComplete, lid);
		const index = shown.findIndex((entry) => entry.id === id);
		beginCompleteAnim(id, index < 0 ? shown.length : index);
	} else {
		cancelCompleteAnim(id);
	}
	const now = Date.now();
	setItems(list.map((entry) => (entry.id === id ? toggledTodo(entry, now) : entry)));
	if (lid && resourceById(state.shares, lid)?.isOwner) scheduleSharePush(lid);
}

function removeItem(id) {
	const shared = (state.shares.resources || []).find(
		(r) => r.kind === 'list' && !r.isOwner && (r.document?.items || []).some((entry) => entry.id === id),
	);
	if (shared) {
		const nextDoc = {
			...shared.document,
			items: (shared.document?.items || []).filter((entry) => entry.id !== id),
			deletedIds: [...new Set([...(shared.document?.deletedIds || []), id])],
		};
		upsertShareResourceLocal({ ...shared, document: nextDoc });
		scheduleSharePush(shared.id);
		render();
		return;
	}
	ensureDoc();
	const existing = items().find((entry) => entry.id === id);
	const deletedIds = [...new Set([...(state.doc.deletedIds || []), id])];
	mutate({ items: items().filter((item) => item.id !== id), deletedIds });
	if (existing && isTodo(existing)) {
		const lid = itemListId(existing);
		if (lid && resourceById(state.shares, lid)?.isOwner) {
			recordPendingSharedDelete(lid, id);
			scheduleSharePush(lid);
		}
	} else if (existing && isNote(existing)) {
		const noteRes = resourceById(state.shares, id);
		if (noteRes?.isOwner) {
			removeShareResourceLocal(id);
			if (signedIn()) {
				deleteSharedResource({ token: state.account?.token || '', resourceId: id }).catch(() => {});
			}
		}
	}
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
		}, stockInsertMode()),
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
	for (const batch of chunkList(list, 40)) {
		await Promise.all(
			batch.map(async (item) => {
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
	}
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
	if (!shouldSyncPlayback(lastSavedAt, now, force || ended)) return;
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
	const next = voiceId(id);
	const changed = next !== state.voice;
	state.voice = next;
	state.voiceMenu = false;
	try {
		localStorage.setItem('builder-launcher-web-voice', state.voice);
	} catch {
		/* private mode */
	}
	if (changed) {
		if (/^(preparing audio|ready to play|audio failed)/.test(String(state.status || ''))) state.status = '';
		if (readSpeak.playing && readSpeak.stored && readSpeak.id === state.articleId) readStop(true);
	}
	render();
	const open = readsOf(state.doc).articles.find((item) => item.id === state.articleId);
	if (open) {
		const key = audioJobKey(open);
		audioProbes.delete(key);
		if (audioJobs.get(key)?.status === 'failed') audioJobs.delete(key);
		paintAudio(open.id);
		if (audioJobs.get(key)?.status !== 'ready') prepareArticleAudio(open);
	}
}

function loadSpeed() {
	try {
		const n = Number(localStorage.getItem('builder-launcher-web-speed'));
		return SPEED_STEPS.includes(n) ? n : 1;
	} catch {
		return 1;
	}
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
	if (!state.speedMenu && !state.voiceMenu) return;
	const menu = document.querySelector('.speed-menu');
	if (!menu) return;
	if (event.key === 'Escape') {
		event.preventDefault();
		const wasVoice = state.voiceMenu;
		state.speedMenu = false;
		state.voiceMenu = false;
		render();
		document.querySelector(wasVoice ? '.voice-trigger' : '.speed-trigger')?.focus({ preventScroll: true });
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
	if (!state.speedMenu && !state.voiceMenu) return;
	const target = event.target;
	if (target?.closest?.('.speed-menu') || target?.closest?.('.speed-trigger') || target?.closest?.('.voice-trigger')) return;
	state.speedMenu = false;
	state.voiceMenu = false;
	render();
}

document.addEventListener('keydown', onSpeedMenuKey);
document.addEventListener('pointerdown', onSpeedMenuPointer);

function setSpeed(speed) {
	state.speed = snapOr(speed);
	state.speedMenu = false;
	audio.playbackRate = state.speed;
	if (readSpeak.audio) readSpeak.audio.playbackRate = state.speed;
	publishArticlePosition();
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

function updatePlayerChrome() {
	const bag = podcastsOf(state.doc);
	const episode = bag.episodes.find((item) => item.id === state.episodeId);
	const durMs = playerDurationMs(episode);
	const posMs = audio.currentTime * 1000;
	const el = document.getElementById('play-pos');
	if (el) el.textContent = formatPosition(posMs, durMs);
	setScrub(durMs ? posMs / durMs : 0, document.getElementById('play-scrub-fill'), document.getElementById('play-scrub-knob'));
	const scrub = document.getElementById('play-scrub');
	if (scrub) {
		scrub.setAttribute('aria-valuemax', String(Math.max(0, Math.round(durMs / 1000))));
		scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(posMs / 1000))));
	}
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
	pushNavState();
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
		if (state.stockSymbol !== symbol || state.stockRange !== range.label) return;
		state.stockChart = chart;
		if (chart) state.quotes = { ...state.quotes, [chart.symbol]: chart };
		if (state.tab === 'stock') render();
	} catch (err) {
		if (state.stockSymbol !== symbol || state.stockRange !== range.label) return;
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
	return buildStockDetailScreen({
		doc: state.doc,
		stockSymbol: state.stockSymbol,
		stockRange: state.stockRange,
		stockChart: state.stockChart,
		stockDetails: state.stockDetails,
		stockScrub: state.stockScrub,
		live: stockQuote(),
		onSelectRange: (label) => {
			state.stockRange = label;
			state.stockScrub = null;
			state.stockChart = null;
			render();
			loadStockChart();
		},
		onScrubIndex: (idx, points, coords) => {
			state.stockScrub = idx;
			paintStockScrubDom({
				points,
				coords,
				live: stockQuote(),
				stockRange: state.stockRange,
				stockScrub: state.stockScrub,
			});
		},
		onEndScrub: (points, coords) => {
			state.stockScrub = null;
			paintStockScrubDom({
				points,
				coords,
				live: stockQuote(),
				stockRange: state.stockRange,
				stockScrub: state.stockScrub,
			});
		},
	});
}

function fileInput() {
	const input = document.createElement('input');
	input.type = 'file';
	input.accept = '.enc,.json,application/json,application/octet-stream';
	input.addEventListener('change', async () => {
		const file = input.files?.[0];
		if (!file) return;
		if (!confirmOverwriteLocal()) return;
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
			armHabitReminders();
			state.tab = 'home';
			setStatus(pulledLabel(state.doc));
			hydrateMedia().catch(() => {});
		} catch (err) {
			setStatus(statusFromError(err));
		}
	});
	input.click();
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
	if (!shouldSyncPlayback(readSpeak.savedAt, now, force)) return;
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
	const scrub = document.getElementById('play-scrub');
	if (scrub) {
		scrub.setAttribute('aria-valuemax', String(Math.max(0, Math.round((readSpeak.durationMs || 0) / 1000))));
		scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round((readSpeak.positionMs || 0) / 1000))));
	}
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

function retryArticleAudio(article) {
	if (!article) return;
	const key = audioJobKey(article);
	audioJobs.delete(key);
	audioProbes.delete(key);
	speechRuns.delete(key);
	paintAudio(article.id);
	prepareArticleAudio(article);
}

function fillAudioState(el, article) {
	const job = article ? audioJob(article) : null;
	const label = audioProgressLabel(job);
	el.replaceChildren();
	el.hidden = !label;
	el.classList.toggle('down', job?.status === 'failed');
	if (!label) return;
	const text = document.createElement('span');
	text.className = 'audio-state-label';
	text.textContent = label;
	el.append(text);
	if (job?.status === 'failed' && article) {
		const retry = document.createElement('button');
		retry.type = 'button';
		retry.className = 'ghost audio-retry';
		retry.textContent = 'retry';
		retry.setAttribute('aria-label', 'retry article audio');
		retry.addEventListener('click', (event) => {
			event.stopPropagation();
			retryArticleAudio(article);
		});
		el.append(retry);
	}
}

function paintAudio(articleId) {
	if (!articleId) return;
	const article = readsOf(state.doc).articles.find((item) => item.id === articleId);
	const selector = `[data-audio-for="${CSS.escape(articleId)}"]`;
	document.querySelectorAll(selector).forEach((el) => fillAudioState(el, article));
	paintArticleDownload(articleId);
}

function audioState(article) {
	const el = document.createElement('span');
	el.className = 'sub audio-state';
	el.dataset.audioFor = article.id;
	fillAudioState(el, article);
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

function storedReady(article, index) {
	const job = audioJob(article);
	if (!job || job.status === 'failed') return false;
	return job.status === 'ready' || Number(job.done) > index;
}

const speechInFlight = new Map();

async function loadStoredClip(article, index, plan, voice, hash) {
	const query = new URLSearchParams({ id: article.id, voice, hash, index: String(index) });
	let res = await apiFetch(`/api/articles/audio?${query}`, { token: state.account?.token || '' });
	if (res.status === 404) {
		const body = await requestBackendSpeech(article, index);
		const pieces = storedRows(article.text);
		const prevDone = Math.max(audioJobs.get(audioJobKey(article))?.done || 0, cachedIndexes(article, pieces.length).length);
		setAudioJob(audioJobKey(article), articleAudioJobFromResponse(article.id, body, pieces.length, prevDone));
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

function xaiFallbackBearer() {
	const settings = aiView();
	if (effectiveProvider(settings) !== 'XAI') return '';
	const oauth = String(settings.oauthAccess || '').trim();
	const expires = Number(settings.oauthExpiresAtEpochMs) || 0;
	if (oauth && (!expires || expires > Date.now() + 60_000)) return oauth;
	return String(settings.apiKey || '').trim();
}

function requestBackendSpeech(article, index) {
	const voice = voiceId(state.voice);
	const hash = speechHash(article.text);
	const key = Number.isInteger(index) && index > 0
		? `${article.id}:${voice}:${hash}:${index}`
		: `${article.id}:${voice}:${hash}`;
	const existing = speechInFlight.get(key);
	if (existing) return existing;
	const payload = { id: article.id, text: article.text, voice };
	const fallbackBearer = xaiFallbackBearer();
	if (fallbackBearer) payload.bearer = fallbackBearer;
	if (Number.isInteger(index) && index >= 0) payload.index = index;
	const promise = apiFetch('/api/articles/audio', {
		method: 'POST',
		headers: { accept: 'application/json', 'content-type': 'application/json' },
		body: JSON.stringify(payload),
		token: state.account?.token || '',
		timeout: SPEECH_WAIT_MS,
	})
		.then(async (res) => {
			const body = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(body.error || 'Could not prepare audio.');
			return body;
		})
		.finally(() => {
			if (speechInFlight.get(key) === promise) speechInFlight.delete(key);
		});
	speechInFlight.set(key, promise);
	return promise;
}

function prepareArticleAudio(article) {
	if (!signedIn() || !article?.text) return;
	const key = audioJobKey(article);
	if (audioJobs.get(key)?.status === 'ready' || speechRuns.get(key)?.pumping || speechInFlight.has(key)) return;
	const pieces = storedRows(article.text);
	const prevDone = Math.max(audioJobs.get(key)?.done || 0, cachedIndexes(article, pieces.length).length);
	setAudioJob(key, {
		status: 'preparing',
		done: prevDone,
		total: pieces.length,
		articleId: article.id,
	});
	requestBackendSpeech(article)
		.then((res) => {
			setAudioJob(key, articleAudioJobFromResponse(article.id, res, pieces.length, prevDone));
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
	else speakBrowserChunk(row);
}

function speakBrowserChunk(row) {
	if (typeof speechSynthesis === 'undefined') {
		setStatus('This browser has no speech.');
		readSpeak.playing = false;
		return;
	}
	const token = readSpeak.token;
	const utter = new SpeechSynthesisUtterance(readSpeak.text.slice(row.start, row.end));
	utter.rate = state.speed || 1;
	utter.onstart = () => {
		if (readSpeak.token !== token) return;
		readSpeak.positionMs = row.startMs;
		readCheckpoint(false);
		paintReadPos();
	};
	utter.onend = () => {
		if (!readSpeak.playing || readSpeak.token !== token) return;
		advanceRead(row);
	};
	utter.onerror = () => {
		if (readSpeak.token !== token) return;
		readSpeak.playing = false;
		readCheckpoint(true);
		paintReadPos();
	};
	speechSynthesis.speak(utter);
}

function speakStoredChunk(row) {
	const token = readSpeak.token;
	const article = readSpeak.article;
	paintReadPos();
	const ready = storedReady(article, row.index);
	const kind = playbackKind({ ready, canLive: false });
	if (kind === 'stored') {
		playAccountUrl(storedFileUrl(article, row.index), row, token);
		return;
	}
	storedClip(article, row.index, readSpeak.plan)
		.then((url) => {
			if (!readSpeak.playing || readSpeak.token !== token) return;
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

function isReadPlaying(articleId) {
	if (!readSpeak.playing) return false;
	if (articleId != null && readSpeak.id !== articleId) return false;
	if (audibleClip()) return true;
	if (readSpeak.engine === 'browser') {
		if (typeof speechSynthesis === 'undefined') return true;
		return Boolean(speechSynthesis.speaking || speechSynthesis.pending || !speechSynthesis.paused);
	}
	return false;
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
	clip.playbackRate = state.speed;
	const applyRate = () => {
		if (readSpeak.token !== token || staleMediaError(playGen, gen)) return;
		clip.playbackRate = state.speed;
	};
	clip.onloadedmetadata = applyRate;
	clip.onplay = applyRate;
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
	const stored = signedIn() && Boolean(article?.text);
	if (stored) {
		const opened = readSpeak.audio || new Audio();
		readSpeak.audio = opened;
		const preview = storedRows(article.text);
		const index = chunkIndexAt(preview, startMs || 0);
		if (storedReady(article, index)) {
			opened.playbackRate = state.speed;
			opened.src = storedFileUrl(article, index);
			opened.play().catch(() => {});
		}
	}
	let plan = { engine: 'browser' };
	if (stored) {
		try {
			const pieces = storedRows(article.text);
			const startIndex = chunkIndexAt(pieces, startMs || 0);
			if (!storedReady(article, startIndex)) {
				const res = await requestBackendSpeech(article, startIndex);
				const prevDone = Math.max(audioJobs.get(audioJobKey(article))?.done || 0, cachedIndexes(article, pieces.length).length);
				setAudioJob(audioJobKey(article), articleAudioJobFromResponse(article.id, res, pieces.length, prevDone));
			}
			plan = { engine: 'backend' };
		} catch (err) {
			if (readSpeak.token !== token || playbackOwner !== 'article') return;
			readSpeak.playing = false;
			if (readSpeak.audio) readSpeak.audio.pause();
			const message = err.message || 'Could not speak that article.';
			failStoredPlay(article, message);
			setStatus(message);
			return;
		}
	}
	if (readSpeak.token !== token || playbackOwner !== 'article') return;
	if (!stored && readSpeak.audio) {
		readSpeak.audio.pause();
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
			playbackRate: state.speed || 1,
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
	if (isReadPlaying(article.id)) {
		readStop(true);
		render();
		return;
	}
	const saved = progressFor(readsOf(state.doc).progress, article.id)?.positionMs || 0;
	const start = readSpeak.id === article.id ? readSpeak.positionMs : saved;
	if (signedIn() && article?.text) holdPlayback();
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
	const playing = isReadPlaying(article.id);
	if (playing && seekLoadedClip(article, word)) {
		readCheckpoint(true);
		paintReadPos();
		return;
	}
	readSpeak.pendingWordMs = word > 0 ? word : 0;
	readCheckpoint(true);
	if (playing) {
		if (signedIn() && article?.text) holdPlayback();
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

function readScreen() {
	return buildReadScreen({
		doc: state.doc,
		busy: state.busy,
		onOpenArticle: openArticle,
		renderAudioState: audioState,
		renderDownloadControl: articleDownloadControl,
		onProbeAudio: probeAudio,
	});
}

function articleScreen() {
	return buildArticleScreen({
		doc: state.doc,
		articleId: state.articleId,
		readSpeak,
		voice: state.voice,
		speed: state.speed,
		voiceMenu: state.voiceMenu,
		speedMenu: state.speedMenu,
		renderAudioState: audioState,
		renderDownloadControl: articleDownloadControl,
		onToggleVoiceMenu: () => {
			state.voiceMenu = !state.voiceMenu;
			state.speedMenu = false;
			render();
		},
		onToggleSpeedMenu: () => {
			state.speedMenu = !state.speedMenu;
			state.voiceMenu = false;
			render();
		},
		onSeek: (article, ms) => readSeek(article, ms),
		onSkip: (article, deltaMs, dur) => {
			const target = Math.max(0, Math.min(dur, articlePlayMs(article) + deltaMs));
			readSeek(article, target);
		},
		onTogglePlay: (article) => readToggle(article),
		onOpenInBrowser: (article) => {
			if (isHttpUrl(article?.url)) window.open(article.url, '_blank', 'noopener');
		},
		onRemove: (article) => {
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
		},
	});
}

