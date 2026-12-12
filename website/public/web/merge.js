import { alignOpenOrder, isTodo, itemListId } from './items.js';
import { mergeHabits, mergeMarks } from './habits.js';
import { mergeReads } from './reads.js';
import { mergeVideoProgress, mergeVideos } from './videos.js';

export { mergeVideoProgress };

function restoredArticleIds(doc) {
	const bag = doc?.reads || {};
	const deleted = new Set((bag.deletedIds || []).map(String));
	return (bag.articles || [])
		.map((item) => String(item?.id || ''))
		.filter((id) => id && !deleted.has(id));
}

function restoredVideoIds(doc) {
	const bag = doc?.videos || {};
	const deleted = new Set((bag.deletedIds || []).map(String));
	return (bag.videos || [])
		.map((item) => String(item?.id || ''))
		.filter((id) => id && !deleted.has(id));
}

function restoredChannelIds(doc) {
	const bag = doc?.videos || {};
	const deleted = new Set((bag.deletedChannelIds || []).map(String));
	return (bag.channels || [])
		.map((item) => String(item?.channelId || ''))
		.filter((id) => id && !deleted.has(id));
}

function mergeStampMap(a, b, normalizeKey = (k) => k) {
	const out = {};
	for (const src of [a, b]) {
		if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
		for (const [rawKey, rawVal] of Object.entries(src)) {
			const key = normalizeKey(String(rawKey || ''));
			const val = Number(rawVal || 0);
			if (!key || !Number.isFinite(val) || val <= 0) continue;
			out[key] = Math.max(out[key] || 0, val);
		}
	}
	return out;
}

export function keepFreshArticles(merged, local, since) {
	const bag = local?.reads || {};
	const deleted = new Set((bag.deletedIds || []).map(String));
	const fresh = (bag.articles || []).filter((item) => {
		const id = String(item?.id || '');
		return id && !deleted.has(id) && (item.addedAt || 0) >= since;
	});
	if (!fresh.length) return merged || local;
	return {
		...(merged || local),
		reads: mergeReads(
			{ articles: fresh, progress: bag.progress || [], deletedIds: [] },
			merged?.reads,
			{ restoredIds: fresh.map((item) => String(item.id)) },
		),
	};
}

function stamp(item) {
	if (!item || typeof item !== 'object') return 0;
	return Math.max(item.updatedAt || 0, item.completedAt || 0, item.createdAt || 0, item.lastPlayedAt || 0);
}

function byId(list) {
	const map = new Map();
	for (const item of list || []) {
		if (!item || item.id == null) continue;
		map.set(String(item.id), item);
	}
	return map;
}

function pickOrder(x, y, content) {
	const ax = x.orderedAt || 0;
	const ay = y.orderedAt || 0;
	if (ax !== ay) return ax > ay ? x : y;
	const ox = x.order || 0;
	const oy = y.order || 0;
	if (ox !== 0 && oy === 0) return x;
	if (oy !== 0 && ox === 0) return y;
	return content;
}

function mergeItem(x, y) {
	if (!x) return y;
	if (!y) return x;
	const content = stamp(x) >= stamp(y) ? x : y;
	const orderSource = pickOrder(x, y, content);
	if (orderSource === content) return content;
	return { ...content, order: orderSource.order || 0, orderedAt: orderSource.orderedAt || 0 };
}

function mergeItemList(a, b) {
	const left = byId(a);
	const right = byId(b);
	const ids = new Set([...left.keys(), ...right.keys()]);
	const out = [];
	for (const id of ids) out.push(mergeItem(left.get(id), right.get(id)));
	return out;
}

export function mergeTaskLists(a, b) {
	const left = byId(a);
	const right = byId(b);
	const ids = new Set([...left.keys(), ...right.keys()]);
	const out = [];
	for (const id of ids) out.push(mergeItem(left.get(id), right.get(id)));
	return out;
}

export function mergeSharedListDoc(prev, incoming, resourceId) {
	const lid = String(resourceId || '');
	const left = prev && typeof prev === 'object' ? prev : null;
	const right = incoming && typeof incoming === 'object' ? incoming : null;
	if (!left && !right) {
		return {
			list: { id: lid, name: 'Untitled list', createdAt: 0, updatedAt: 0, order: 0, orderedAt: 0 },
			items: [],
			deletedIds: [],
		};
	}
	const prevList = left?.list && typeof left.list === 'object' ? { ...left.list, id: lid } : null;
	const nextList = right?.list && typeof right.list === 'object' ? { ...right.list, id: lid } : null;
	const mergedList = prevList && nextList
		? mergeItem(prevList, nextList)
		: (prevList || nextList || { id: lid, name: 'Untitled list', createdAt: 0, updatedAt: 0, order: 0, orderedAt: 0 });
	const deletedIds = unique([...(left?.deletedIds || []), ...(right?.deletedIds || [])]);
	const deleted = new Set(deletedIds.map(String));
	const normItems = (list) =>
		(Array.isArray(list) ? list : [])
			.filter((item) => item && item.id != null)
			.map((item) => ({ ...item, id: String(item.id), kind: 'todo', listId: lid }));
	const leftItems = normItems(left?.items);
	const rightItems = normItems(right?.items);
	const mergedItems = mergeItemList(leftItems, rightItems).filter((item) => !deleted.has(String(item.id)));
	const items = alignOpenOrder(leftItems, rightItems, mergedItems);
	return roundStamps({
		list: { ...mergedList, id: lid },
		items,
		deletedIds,
	});
}

export function mergeSharedNoteDoc(prev, incoming, resourceId) {
	const nid = String(resourceId || '');
	const prevNote = prev?.note && typeof prev.note === 'object' ? { ...prev.note, id: nid, kind: 'note' } : null;
	const nextNote = incoming?.note && typeof incoming.note === 'object' ? { ...incoming.note, id: nid, kind: 'note' } : null;
	if (!prevNote && !nextNote) {
		return { note: { id: nid, kind: 'note', text: '', createdAt: 0, updatedAt: 0, order: 0, orderedAt: 0 } };
	}
	const merged = prevNote && nextNote ? mergeItem(prevNote, nextNote) : (prevNote || nextNote);
	return roundStamps({
		note: { ...merged, id: nid, kind: 'note' },
	});
}

function mergeAlarm(x, y) {
	const last = Math.max(x.lastFiredAt || 0, y.lastFiredAt || 0);
	const sx = x.updatedAt || 0;
	const sy = y.updatedAt || 0;
	let base = x;
	if (sy > sx) base = y;
	else if (sx > sy) base = x;
	else if (x.enabled === false && y.enabled !== false) base = x;
	else if (y.enabled === false && x.enabled !== false) base = y;
	const snooze = base.enabled === false
		? 0
		: sx !== sy
			? (base.snoozeUntil || 0)
			: Math.max(x.snoozeUntil || 0, y.snoozeUntil || 0);
	const fired = Math.max(last, sx, sy);
	return {
		...base,
		lastFiredAt: last || null,
		snoozeUntil: snooze > fired ? snooze : null,
	};
}

function mergeAlarms(a, b) {
	const left = byId(a);
	const right = byId(b);
	const ids = new Set([...left.keys(), ...right.keys()]);
	const out = [];
	for (const id of ids) {
		const x = left.get(id);
		const y = right.get(id);
		if (!x) out.push(y);
		else if (!y) out.push(x);
		else out.push(mergeAlarm(x, y));
	}
	return out;
}

function mergeById(a, b) {
	const left = byId(a);
	const right = byId(b);
	const ids = new Set([...left.keys(), ...right.keys()]);
	const out = [];
	for (const id of ids) {
		const x = left.get(id);
		const y = right.get(id);
		if (!x) out.push(y);
		else if (!y) out.push(x);
		else out.push(stamp(x) >= stamp(y) ? x : y);
	}
	return out;
}

function mergeWatch(a, b, preferA, aDeletedAt, bDeletedAt) {
	const deletedWatchAt = mergeStampMap(aDeletedAt, bDeletedAt, (k) => k.toUpperCase());
	const order = [];
	const bySymbol = new Map();
	const first = preferA ? a || [] : b || [];
	const second = preferA ? b || [] : a || [];
	for (const item of [...first, ...second]) {
		const symbol = String(item?.symbol || '').toUpperCase();
		if (!symbol) continue;
		const prev = bySymbol.get(symbol);
		if (!prev) {
			order.push(symbol);
			bySymbol.set(symbol, item);
		} else if ((item.addedAt || 0) > (prev.addedAt || 0)) {
			bySymbol.set(symbol, item);
		}
	}
	const watchlist = [];
	for (const symbol of order) {
		const item = bySymbol.get(symbol);
		const delAt = deletedWatchAt[symbol] || 0;
		if (delAt > 0) {
			if ((item.addedAt || 0) > delAt) {
				delete deletedWatchAt[symbol];
				watchlist.push(item);
			}
			continue;
		}
		watchlist.push(item);
	}
	return { watchlist, deletedWatchAt };
}

function mergeShows(a, b, aDeletedAt, bDeletedAt) {
	const deletedShowAt = mergeStampMap(aDeletedAt, bDeletedAt, (k) => k.toLowerCase());
	const map = new Map();
	for (const show of [...(a || []), ...(b || [])]) {
		const key = String(show?.feedUrl || '').toLowerCase();
		if (!key) continue;
		const prev = map.get(key);
		if (!prev || (show.subscribedAt || 0) >= (prev.subscribedAt || 0)) map.set(key, show);
	}
	const shows = [];
	const droppedShows = new Set();
	for (const [key, show] of map) {
		const delAt = deletedShowAt[key] || 0;
		if (delAt > 0) {
			if ((show.subscribedAt || 0) > delAt) {
				delete deletedShowAt[key];
				shows.push(show);
			} else {
				droppedShows.add(key);
			}
			continue;
		}
		shows.push(show);
	}
	for (const key of Object.keys(deletedShowAt)) droppedShows.add(key);
	return { shows, deletedShowAt, droppedShows };
}

function mergeProgress(a, b) {
	const map = new Map();
	for (const row of [...(a || []), ...(b || [])]) {
		const id = String(row?.episodeId || '');
		if (!id) continue;
		const prev = map.get(id);
		if (!prev) {
			map.set(id, row);
			continue;
		}
		const nextAt = row.lastPlayedAt || 0;
		const prevAt = prev.lastPlayedAt || 0;
		let chosen = prev;
		if (nextAt > prevAt) chosen = row;
		else if (nextAt < prevAt) chosen = prev;
		else if (Boolean(row.skipped) !== Boolean(prev.skipped)) chosen = row.skipped ? row : prev;
		else chosen = row;
		const savedAt = Math.max(chosen.savedAt || 0, prev.savedAt || 0, row.savedAt || 0);
		map.set(id, savedAt === (chosen.savedAt || 0) ? chosen : { ...chosen, savedAt });
	}
	return [...map.values()];
}

function mergeEpisode(x, y) {
	if (!x) return y;
	if (!y) return x;
	const newer = (x.pubDate || 0) >= (y.pubDate || 0) ? x : y;
	const older = newer === x ? y : x;
	return {
		...older,
		...newer,
		description: newer.description || older.description || '',
		title: newer.title || older.title || '',
		enclosureUrl: newer.enclosureUrl || older.enclosureUrl || '',
		durationMs: Math.max(newer.durationMs || 0, older.durationMs || 0),
	};
}

function mergeEpisodes(a, b) {
	const left = byId(a);
	const right = byId(b);
	const ids = new Set([...left.keys(), ...right.keys()]);
	const out = [];
	for (const id of ids) out.push(mergeEpisode(left.get(id), right.get(id)));
	return out;
}

function mergePods(a, b, preferA = true) {
	const left = a || {};
	const right = b || {};
	const newer = preferA ? left : right;
	const older = preferA ? right : left;
	const showMerge = mergeShows(left.shows, right.shows, left.deletedShowAt, right.deletedShowAt);
	const episodes = mergeEpisodes(left.episodes, right.episodes).filter((ep) => {
		const key = String(ep?.showId || ep?.feedUrl || '').toLowerCase();
		return !key || !showMerge.droppedShows.has(key);
	});
	const out = {
		shows: showMerge.shows,
		episodes,
		progress: mergeProgress(left.progress, right.progress),
		cacheBytes: Math.max(left.cacheBytes || 0, right.cacheBytes || 0),
		deletedShowAt: showMerge.deletedShowAt,
	};
	const playbackSpeed = newer.playbackSpeed ?? older.playbackSpeed;
	const skipSilence = newer.skipSilence ?? older.skipSilence;
	if (playbackSpeed != null) out.playbackSpeed = playbackSpeed;
	if (skipSilence != null) out.skipSilence = skipSilence;
	return out;
}

function slimWatch(list) {
	return (list || []).map((item) => ({
		symbol: item.symbol,
		name: item.name || item.symbol,
		addedAt: item.addedAt || 0,
		exchange: item.exchange || '',
	}));
}

/**
 * Epoch-millisecond stamps are integers. A client that writes a fractional
 * stamp (updatedAt: 1794951762423.9924) cannot be decoded by clients with
 * integer fields and bricks their sync until the vault is rewritten. Round
 * any fractional number under a stamp key on the way through the boundary.
 * Values are left untouched otherwise, so integral stamps and legit
 * fractional fields (prices, coordinates, speed) keep their exact bytes.
 */
function roundStampMap(map) {
	let changed = false;
	const out = {};
	for (const key of Object.keys(map)) {
		const val = map[key];
		const next = isFractional(val) ? Math.round(val) : val;
		if (next !== val) changed = true;
		out[key] = next;
	}
	return changed ? out : map;
}

export function roundStamps(value) {
	if (!value || typeof value !== 'object') return value;
	if (Array.isArray(value)) {
		let changed = false;
		const out = value.map((row) => {
			const next = roundStamps(row);
			if (next !== row) changed = true;
			return next;
		});
		return changed ? out : value;
	}
	let changed = false;
	const out = {};
	for (const key of Object.keys(value)) {
		const val = value[key];
		let next = val;
		if (isStampKey(key) && isFractional(val)) {
			next = Math.round(val);
		} else if (isStampKey(key) && val && typeof val === 'object' && !Array.isArray(val)) {
			next = roundStampMap(val);
		} else if (val && typeof val === 'object') {
			next = roundStamps(val);
		}
		if (next !== val) changed = true;
		out[key] = next;
	}
	return changed ? out : value;
}

function isStampKey(key) {
	return key === 'at' || key.endsWith('At') || key.endsWith('Ms');
}

function isFractional(val) {
	return typeof val === 'number' && Number.isFinite(val) && !Number.isInteger(val);
}

export function stripAiCredentials(doc) {
	if (!doc || typeof doc !== 'object' || !doc.settings || typeof doc.settings !== 'object') return doc;
	const settings = { ...doc.settings };
	for (const key of Object.keys(settings)) {
		if (key === 'apiKey' || key.startsWith('oauth')) delete settings[key];
	}
	return { ...doc, settings };
}

export function slimDoc(doc) {
	if (!doc || typeof doc !== 'object') return doc;
	const pods = doc.podcasts || {};
	const reads = doc.reads || {};
	const videos = doc.videos || {};
	return roundStamps({
		...doc,
		taskLists: Array.isArray(doc.taskLists) ? doc.taskLists : [],
		deletedTaskListIds: Array.isArray(doc.deletedTaskListIds) ? doc.deletedTaskListIds : [],
		watchlist: slimWatch(doc.watchlist),
		deletedWatchAt: doc.deletedWatchAt && typeof doc.deletedWatchAt === 'object' ? doc.deletedWatchAt : {},
		deletedChatIds: Array.isArray(doc.deletedChatIds) ? doc.deletedChatIds : [],
		deletedZoneIds: Array.isArray(doc.deletedZoneIds) ? doc.deletedZoneIds : [],
		podcasts: {
			shows: pods.shows || [],
			episodes: [],
			progress: (pods.progress || []).filter((row) => (row?.lastPlayedAt || 0) > 0 || (row?.savedAt || 0) > 0 || row?.skipped === true),
			deletedShowAt: pods.deletedShowAt && typeof pods.deletedShowAt === 'object' ? pods.deletedShowAt : {},
			...(pods.playbackSpeed != null ? { playbackSpeed: pods.playbackSpeed } : {}),
			...(pods.skipSilence != null ? { skipSilence: pods.skipSilence } : {}),
		},
		reads: {
			articles: reads.articles || [],
			progress: reads.progress || [],
			deletedIds: reads.deletedIds || [],
			deletedAt: reads.deletedAt && typeof reads.deletedAt === 'object' ? reads.deletedAt : {},
			...(reads.speed != null ? { speed: reads.speed } : {}),
			...(reads.voice != null ? { voice: reads.voice } : {}),
		},
		videos: {
			videos: videos.videos || [],
			progress: videos.progress || [],
			deletedIds: videos.deletedIds || [],
			deletedAt: videos.deletedAt && typeof videos.deletedAt === 'object' ? videos.deletedAt : {},
			channels: videos.channels || [],
			deletedChannelIds: videos.deletedChannelIds || [],
			deletedChannelsAt: videos.deletedChannelsAt && typeof videos.deletedChannelsAt === 'object' ? videos.deletedChannelsAt : {},
		},
	});
}

export function isQuotaError(err) {
	if (!err) return false;
	if (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014) return true;
	return /quota has been exceeded/i.test(String(err.message || err));
}

export function writeSnapshot(storage, key, doc) {
	const payload = JSON.stringify(slimDoc(doc));
	try {
		storage.setItem(key, payload);
		return true;
	} catch (err) {
		if (!isQuotaError(err)) throw err;
		try {
			storage.removeItem(key);
			storage.setItem(key, payload);
			return true;
		} catch {
			return false;
		}
	}
}

function unique(list) {
	const seen = new Set();
	const out = [];
	for (const item of list || []) {
		const key = String(item);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(item);
	}
	return out;
}

function pickPinChange(prev, change) {
	if (!prev) return change;
	const at = change.at || 0;
	const prevAt = prev.at || 0;
	if (at > prevAt) return change;
	if (at < prevAt) return prev;
	if (change.pinned === false) return change;
	if (prev.pinned === false) return prev;
	return change;
}

function mergePins(aPins, bPins, aChanges, bChanges) {
	const latest = new Map();
	for (const change of [...(aChanges || []), ...(bChanges || [])]) {
		if (!change || change.packageName == null || change.packageName === '') continue;
		const key = String(change.packageName);
		latest.set(key, pickPinChange(latest.get(key), change));
	}
	const pins = [];
	const seen = new Set();
	for (const pkg of [...(aPins || []), ...(bPins || [])]) {
		const key = String(pkg);
		const change = latest.get(key);
		if (change && change.pinned === false) continue;
		if (seen.has(key)) continue;
		seen.add(key);
		pins.push(pkg);
	}
	for (const [key, change] of latest) {
		if (change.pinned && !seen.has(key)) {
			seen.add(key);
			pins.push(change.packageName);
		}
	}
	return { pins, pinChanges: [...latest.values()] };
}

export function joinDocs(local, remote) {
	if (!remote) return local || emptyDoc();
	if (!local) return remote;
	return mergeDocs(local, remote);
}

const CREDENTIAL_SETTING_KEYS = [
	'apiKey',
	'oauthAccess',
	'oauthRefresh',
	'oauthAccount',
	'oauthExpiresAtEpochMs',
	'oauthExpiresAt',
];

function mergeSettings(older, newer) {
	const previous = older || {};
	const incoming = newer || {};
	const merged = { ...previous, ...incoming };
	const prevProvider = String(previous.provider || '').trim().toUpperCase();
	const nextProvider = String(incoming.provider || '').trim().toUpperCase();
	const switchedProvider = Boolean(prevProvider && nextProvider && prevProvider !== nextProvider);
	if (switchedProvider) {
		for (const key of CREDENTIAL_SETTING_KEYS) {
			if (!(key in incoming)) delete merged[key];
		}
		return merged;
	}
	for (const key of CREDENTIAL_SETTING_KEYS) {
		const empty =
			incoming[key] == null ||
			incoming[key] === '' ||
			((key === 'oauthExpiresAtEpochMs' || key === 'oauthExpiresAt') && incoming[key] === 0);
		if (empty && key in previous) merged[key] = previous[key] ?? incoming[key];
	}
	return merged;
}

export function mergeDocs(a, b) {
	if (!a) return b || null;
	if (!b) return a;
	const preferA = (a.exportedAt || 0) >= (b.exportedAt || 0);
	const newer = preferA ? a : b;
	const older = preferA ? b : a;
	const deletedIds = unique([...(a.deletedIds || []), ...(b.deletedIds || [])]);
	const deleted = new Set(deletedIds.map(String));
	const deletedTaskListIds = unique([...(a.deletedTaskListIds || []), ...(b.deletedTaskListIds || [])]);
	const dropTaskLists = new Set(deletedTaskListIds.map(String));
	const taskLists = mergeTaskLists(a.taskLists, b.taskLists).filter((list) => !dropTaskLists.has(String(list.id)));
	const mergedItems = mergeItemList(a.items, b.items).filter((item) => {
		if (deleted.has(String(item.id))) return false;
		if (isTodo(item)) {
			const lid = itemListId(item);
			if (lid && dropTaskLists.has(lid)) return false;
		}
		return true;
	});
	const items = alignOpenOrder(a.items, b.items, mergedItems);
	const deletedAlarmIds = unique([...(a.deletedAlarmIds || []), ...(b.deletedAlarmIds || [])]);
	const dropAlarms = new Set(deletedAlarmIds.map(String));
	const deletedHabitIds = unique([...(a.deletedHabitIds || []), ...(b.deletedHabitIds || [])]);
	const dropHabits = new Set(deletedHabitIds.map(String));
	const deletedChatIds = unique([...(a.deletedChatIds || []), ...(b.deletedChatIds || [])]);
	const dropChats = new Set(deletedChatIds.map(String));
	const deletedZoneIds = unique([...(a.deletedZoneIds || []), ...(b.deletedZoneIds || [])]);
	const dropZones = new Set(deletedZoneIds.map(String));
	const pinMerge = mergePins(a.pins, b.pins, a.pinChanges, b.pinChanges);
	const watchMerge = mergeWatch(a.watchlist, b.watchlist, preferA, a.deletedWatchAt, b.deletedWatchAt);
	return {
		...older,
		...newer,
		version: Math.max(a.version || 1, b.version || 1),
		exportedAt: Math.max(a.exportedAt || 0, b.exportedAt || 0),
		items,
		deletedIds,
		taskLists,
		deletedTaskListIds,
		chats: mergeById(a.chats, b.chats).filter((chat) => !dropChats.has(String(chat.id))),
		deletedChatIds,
		pins: pinMerge.pins,
		pinChanges: pinMerge.pinChanges,
		watchlist: watchMerge.watchlist,
		deletedWatchAt: watchMerge.deletedWatchAt,
		podcasts: mergePods(a.podcasts, b.podcasts, preferA),
		reads: mergeReads(a.reads, b.reads, { restoredIds: restoredArticleIds(newer), preferA }),
		videos: mergeVideos(a.videos, b.videos, restoredVideoIds(newer), restoredChannelIds(newer)),
		alarms: mergeAlarms(a.alarms, b.alarms).filter((alarm) => !dropAlarms.has(String(alarm.id))),
		zones: mergeById(a.zones, b.zones).filter((zone) => !dropZones.has(String(zone.id))),
		deletedZoneIds,
		habits: mergeHabits(a.habits, b.habits).filter((habit) => !dropHabits.has(String(habit.id))),
		habitMarks: mergeMarks(a.habitMarks, b.habitMarks).filter((mark) => !dropHabits.has(String(mark.habitId))),
		deletedHabitIds,
		settings: mergeSettings(older.settings, newer.settings),
		deletedAlarmIds,
	};
}

export function emptyDoc(now = Date.now()) {
	return {
		version: 1,
		exportedAt: now,
		items: [],
		deletedIds: [],
		taskLists: [],
		deletedTaskListIds: [],
		deletedChatIds: [],
		deletedWatchAt: {},
		deletedZoneIds: [],
		watchlist: [],
		podcasts: { shows: [], episodes: [], progress: [], deletedShowAt: {} },
		reads: { articles: [], progress: [], deletedIds: [], deletedAt: {} },
		videos: { videos: [], progress: [], deletedIds: [], deletedAt: {}, channels: [], deletedChannelIds: [], deletedChannelsAt: {} },
		habits: [],
		habitMarks: [],
		deletedHabitIds: [],
	};
}
