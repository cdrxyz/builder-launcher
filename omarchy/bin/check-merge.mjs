#!/usr/bin/env node
// Regenerates tests/fixtures/merge.json from the web merge modules and checks
// the committed file still matches. The C++ port is tested against that file.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeDocs, slimDoc, emptyDoc } from '../../website/public/web/merge.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = join(root, 'tests/fixtures/merge.json');

const T0 = 1_760_000_000_000;
const T1 = T0 + 86_400_000;
const T2 = T1 + 43_200_000;

function task(over) {
	return { id: 'abc', kind: 'todo', text: 'buy screws', createdAt: T0, updatedAt: 0, order: 0, orderedAt: 0, ...over };
}
function doc(items, exportedAt, extra = {}) {
	return { version: 1, exportedAt, items, deletedIds: [], ...extra };
}

const cases = [
	{
		name: 'reopen stays open',
		a: doc([task({ updatedAt: T2, completedAt: null })], T2),
		b: doc([task({ completedAt: T1 })], T1),
	},
	{
		name: 'completion beats open',
		a: doc([task({})], T2),
		b: doc([task({ completedAt: T1 })], T1),
	},
	{
		name: 'deleted id drops the item',
		a: doc([task({ id: 'keep' }), task({ id: 'gone' })], 10, { deletedIds: ['gone'] }),
		b: doc([task({ id: 'gone', text: 'still here' })], 5),
	},
	{
		name: 'unpin drops the package',
		a: { exportedAt: 20, pins: ['keep'], pinChanges: [{ packageName: 'gone', pinned: false, at: 20 }] },
		b: { exportedAt: 10, pins: ['keep', 'gone'] },
	},
	{
		name: 'equal stamp prefers unpin',
		a: { exportedAt: 10, pins: ['app'], pinChanges: [{ packageName: 'app', pinned: true, at: 10 }] },
		b: { exportedAt: 10, pins: [], pinChanges: [{ packageName: 'app', pinned: false, at: 10 }] },
	},
	{
		name: 'later pin beats unpin',
		a: { exportedAt: 30, pins: ['app'], pinChanges: [{ packageName: 'app', pinned: true, at: 30 }] },
		b: { exportedAt: 10, pins: [], pinChanges: [{ packageName: 'app', pinned: false, at: 10 }] },
	},
	{
		name: 'deleted alarm is dropped',
		a: { exportedAt: 20, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true }], deletedAlarmIds: ['a1'] },
		b: { exportedAt: 10, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true }] },
	},
	{
		name: 'dismissed alarm keeps the later fire',
		a: { exportedAt: 20, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true, lastFiredAt: 40, updatedAt: 10 }] },
		b: { exportedAt: 10, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true, lastFiredAt: 5, updatedAt: 10 }] },
	},
	{
		name: 'equal stamp prefers a disabled alarm',
		a: { exportedAt: 10, alarms: [{ id: 'a1', hour: 7, minute: 30, enabled: false, updatedAt: 10, snoozeUntil: 99 }] },
		b: { exportedAt: 10, alarms: [{ id: 'a1', hour: 7, minute: 30, enabled: true, updatedAt: 10, snoozeUntil: 50 }] },
	},
	{
		name: 'newer enable turns the alarm back on',
		a: { exportedAt: 30, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true, updatedAt: 30 }] },
		b: { exportedAt: 10, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: false, updatedAt: 10 }] },
	},
	{
		name: 'equal play stamp keeps a skip',
		a: { exportedAt: 50, podcasts: { progress: [{ episodeId: 'ep', lastPlayedAt: 40, skipped: true, savedAt: 1 }] } },
		b: { exportedAt: 40, podcasts: { progress: [{ episodeId: 'ep', lastPlayedAt: 40, skipped: false, savedAt: 5 }] } },
	},
	{
		name: 'blank credentials do not wipe the older key',
		a: { exportedAt: 20, settings: { apiKey: '', model: 'new', weatherPlace: 'Kitchener' } },
		b: { exportedAt: 10, settings: { apiKey: 'sk-old', model: 'old', oauthRefresh: 'r' } },
	},
	{
		name: 'order stamp is independent of text',
		a: doc([task({ text: 'old words', updatedAt: 5, order: 9, orderedAt: 50 })], 50),
		b: doc([task({ text: 'new words', updatedAt: 40, order: 1, orderedAt: 10 })], 40),
	},
	{
		name: 're-added article clears its delete on the newer side',
		a: {
			exportedAt: 30,
			reads: { articles: [{ id: 'r1', title: 'back', addedAt: 30, text: 'hello' }], deletedIds: [], progress: [] },
		},
		b: {
			exportedAt: 10,
			reads: { articles: [], deletedIds: ['r1'], progress: [{ articleId: 'r1', positionMs: 4, updatedAt: 8 }] },
		},
	},
	{
		name: 'deleted habit drops the habit and its marks',
		a: {
			exportedAt: 20,
			habits: [{ id: 'h1', name: 'stretch', kind: 'daily', updatedAt: 20, createdAt: 1, enabled: true }],
			habitMarks: [{ id: 'h1:1', habitId: 'h1', slotAt: 1, done: true, updatedAt: 2 }],
			deletedHabitIds: ['h1'],
		},
		b: {
			exportedAt: 10,
			habits: [{ id: 'h1', name: 'stretch', kind: 'daily', updatedAt: 10, createdAt: 1, enabled: true }],
			habitMarks: [{ id: 'h1:1', habitId: 'h1', slotAt: 1, done: false, updatedAt: 1 }],
		},
	},
	{
		name: 'newer habit check wins',
		a: {
			exportedAt: 20,
			habits: [{ id: 'h1', name: 'water', kind: 'interval', everyMinutes: 240, times: [480], updatedAt: 5, createdAt: 1, enabled: true }],
			habitMarks: [{ id: 'h1:8', habitId: 'h1', slotAt: 8, done: true, updatedAt: 30 }],
		},
		b: {
			exportedAt: 10,
			habits: [{ id: 'h1', name: 'water', kind: 'interval', everyMinutes: 240, times: [480], updatedAt: 5, createdAt: 1, enabled: true }],
			habitMarks: [{ id: 'h1:8', habitId: 'h1', slotAt: 8, done: false, updatedAt: 10 }],
		},
	},
	{
		name: 'slim drops episodes and unplayed progress',
		a: {
			exportedAt: 1,
			watchlist: [{ symbol: 'brk.b', name: 'Berkshire', price: 1, addedAt: 2 }],
			podcasts: {
				shows: [{ feedUrl: 'https://ex.ample/feed', title: 'Show' }],
				episodes: [{ id: 'ep', title: 'One' }],
				progress: [
					{ episodeId: 'played', lastPlayedAt: 3 },
					{ episodeId: 'saved', savedAt: 4 },
					{ episodeId: 'skip', skipped: true },
					{ episodeId: 'cold', lastPlayedAt: 0 },
				],
			},
		},
		b: emptyDoc(1),
	},
	{
		name: 'deleted stock stays deleted until re-added later',
		a: { exportedAt: 200, watchlist: [], deletedWatchAt: { AAPL: 200 } },
		b: { exportedAt: 150, watchlist: [{ symbol: 'AAPL', name: 'Apple', addedAt: 100 }, { symbol: 'MSFT', name: 'Microsoft', addedAt: 100 }] },
	},
	{
		name: 're-added stock beats older delete tombstone',
		a: { exportedAt: 300, watchlist: [{ symbol: 'AAPL', name: 'Apple', addedAt: 300 }], deletedWatchAt: {} },
		b: { exportedAt: 200, watchlist: [], deletedWatchAt: { AAPL: 200 } },
	},
	{
		name: 'unsubscribed podcast stays removed until re-subscribed later',
		a: { exportedAt: 200, podcasts: { shows: [], episodes: [], progress: [], deletedShowAt: { 'https://ex.ample/feed': 200 } } },
		b: {
			exportedAt: 150,
			podcasts: {
				shows: [{ feedUrl: 'https://EX.ample/feed', title: 'Show', subscribedAt: 100 }],
				episodes: [{ id: 'ep1', showId: 'https://EX.ample/feed', title: 'Ep' }],
				progress: [],
			},
		},
	},
	{
		name: 'deleted chat and world clock stay deleted',
		a: { exportedAt: 200, chats: [], deletedChatIds: ['c1'], zones: [], deletedZoneIds: ['z1'] },
		b: {
			exportedAt: 150,
			chats: [{ id: 'c1', updatedAt: 100 }, { id: 'c2', updatedAt: 100 }],
			zones: [{ id: 'z1', label: 'NYC', zoneId: 'America/New_York' }, { id: 'z2', label: 'UTC', zoneId: 'UTC' }],
		},
	},
	{
		name: 'deleted article and video stay deleted even when other device has newer exportedAt',
		a: {
			exportedAt: 100,
			reads: { articles: [], progress: [], deletedIds: ['r1'], deletedAt: { r1: 100 } },
			videos: { videos: [], deletedIds: ['v1'], deletedAt: { v1: 100 } },
		},
		b: {
			exportedAt: 500,
			reads: { articles: [{ id: 'r1', title: 'Old', addedAt: 50, text: 'hello' }], progress: [], deletedIds: [] },
			videos: { videos: [{ id: 'v1', title: 'Old', addedAt: 50 }], deletedIds: [] },
		},
	},
	{
		name: 'alarm snooze clears when updatedAt passes snoozeUntil without lastFiredAt',
		a: { exportedAt: 200, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true, snoozeUntil: 50, updatedAt: 100 }] },
		b: { exportedAt: 100, alarms: [{ id: 'a1', hour: 7, minute: 0, enabled: true, snoozeUntil: 50, updatedAt: 40 }] },
	},
	{
		name: 'zero oauth expiry does not wipe an existing expiry',
		a: { exportedAt: 200, settings: { oauthAccess: '', oauthExpiresAtEpochMs: 0 } },
		b: { exportedAt: 100, settings: { oauthAccess: 'tok', oauthExpiresAtEpochMs: 999999 } },
	},
	{
		name: 'slim rounds fractional stamps including tombstone maps',
		a: {
			exportedAt: 100.6,
			deletedWatchAt: { AAPL: 200.4 },
			podcasts: { shows: [], episodes: [], progress: [], deletedShowAt: { 'https://ex.ample/feed': 300.7 } },
			reads: { articles: [], progress: [], deletedIds: ['r1'], deletedAt: { r1: 400.5 } },
			videos: { videos: [], progress: [{ videoId: 'v1', positionMs: 12000.4, durationMs: 60000.6, lastPlayedAt: 500.5 }], deletedIds: ['v1'], deletedAt: { v1: 500.2 } },
		},
		b: emptyDoc(1),
	},
	{
		name: 'video progress keeps newer play, drops deleted video, and keeps fresh re-added progress',
		a: {
			exportedAt: 300,
			videos: {
				videos: [
					{ id: 'vKeep', title: 'Keep', addedAt: 50 },
					{ id: 'vTie', title: 'Tie', addedAt: 50 },
					{ id: 'vReadd', title: 'Readded', addedAt: 250 },
				],
				progress: [
					{ videoId: 'vKeep', positionMs: 45000, durationMs: 120000, lastPlayedAt: 280 },
					{ videoId: 'vTie', positionMs: 15000, durationMs: 60000, lastPlayedAt: 200 },
					{ videoId: 'vReadd', positionMs: 8000, durationMs: 90000, lastPlayedAt: 260 },
				],
				deletedIds: ['vDrop'],
				deletedAt: { vDrop: 200 },
			},
		},
		b: {
			exportedAt: 220,
			videos: {
				videos: [
					{ id: 'vKeep', title: 'Keep', addedAt: 50 },
					{ id: 'vTie', title: 'Tie', addedAt: 50 },
					{ id: 'vDrop', title: 'Dropped', addedAt: 50 },
				],
				progress: [
					{ videoId: 'vKeep', positionMs: 12000, durationMs: 120000, lastPlayedAt: 150 },
					{ videoId: 'vTie', positionMs: 30000, durationMs: 60000, lastPlayedAt: 200 },
					{ videoId: 'vDrop', positionMs: 25000, durationMs: 60000, lastPlayedAt: 190 },
					{ videoId: 'vReadd', positionMs: 2000, durationMs: 90000, lastPlayedAt: 90 },
				],
				deletedIds: ['vReadd'],
				deletedAt: { vReadd: 100 },
			},
		},
	},
	{
		name: 'video channels deduplicate, merge lastCheckedAt max, sort deterministically, and survive slim',
		a: {
			exportedAt: 300,
			videos: {
				videos: [],
				progress: [],
				deletedIds: [],
				deletedAt: {},
				channels: [
					{
						channelId: 'UC_B',
						title: 'Beta Newer',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_B',
						subscribedAt: 200,
						lastCheckedAt: 250,
					},
					{
						channelId: 'UC_A',
						title: 'Alpha',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_A',
						subscribedAt: 200,
						lastCheckedAt: 180,
					},
				],
				deletedChannelIds: [],
				deletedChannelsAt: {},
			},
		},
		b: {
			exportedAt: 280,
			videos: {
				videos: [],
				progress: [],
				deletedIds: [],
				deletedAt: {},
				channels: [
					{
						channelId: 'UC_B',
						title: 'Beta Older',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_B',
						subscribedAt: 150,
						lastCheckedAt: 310,
					},
					{
						channelId: 'UC_C',
						title: 'Charlie',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_C',
						subscribedAt: 290,
					},
				],
				deletedChannelIds: [],
				deletedChannelsAt: {},
			},
		},
	},
	{
		name: 'deleted video channel tombstone wins over older subscribe and sorts deletedChannelIds',
		a: {
			exportedAt: 200,
			videos: {
				videos: [],
				progress: [],
				deletedIds: [],
				deletedAt: {},
				channels: [],
				deletedChannelIds: ['UC_Z', 'UC_A'],
				deletedChannelsAt: { UC_Z: 200, UC_A: 200 },
			},
		},
		b: {
			exportedAt: 500,
			videos: {
				videos: [],
				progress: [],
				deletedIds: [],
				deletedAt: {},
				channels: [
					{
						channelId: 'UC_Z',
						title: 'Gone Z',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_Z',
						subscribedAt: 150,
					},
					{
						channelId: 'UC_A',
						title: 'Equal Stamp Dropped',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_A',
						subscribedAt: 200,
					},
					{
						channelId: 'UC_KEEP',
						title: 'Kept',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_KEEP',
						subscribedAt: 120,
					},
				],
				deletedChannelIds: [],
				deletedChannelsAt: {},
			},
		},
	},
	{
		name: 're-subscribing to a video channel revives it and clears its tombstone',
		a: {
			exportedAt: 400,
			videos: {
				videos: [],
				progress: [],
				deletedIds: [],
				deletedAt: {},
				channels: [
					{
						channelId: 'UC_REVIVE',
						title: 'Revived Channel',
						feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_REVIVE',
						subscribedAt: 350,
						lastCheckedAt: 360,
					},
				],
				deletedChannelIds: [],
				deletedChannelsAt: {},
			},
		},
		b: {
			exportedAt: 300,
			videos: {
				videos: [],
				progress: [],
				deletedIds: [],
				deletedAt: {},
				channels: [],
				deletedChannelIds: ['UC_REVIVE', 'UC_STILL_GONE'],
				deletedChannelsAt: { UC_REVIVE: 250, UC_STILL_GONE: 260 },
			},
		},
	},
	{
		name: 'habit order stamp is independent of habit settings',
		a: {
			exportedAt: 50,
			habits: [{ id: 'h1', name: 'stretch', kind: 'daily', everyMinutes: 0, times: [480], remind: true, createdAt: 1, updatedAt: 5, enabled: true, order: 99, orderedAt: 50 }],
		},
		b: {
			exportedAt: 40,
			habits: [{ id: 'h1', name: 'morning stretch', kind: 'daily', everyMinutes: 0, times: [540], remind: false, createdAt: 1, updatedAt: 40, enabled: true, order: 1, orderedAt: 10 }],
		},
	},
	{
		name: 'task list rename wins on newer updatedAt while preserving order stamp',
		a: {
			exportedAt: 50,
			taskLists: [{ id: 'l1', name: 'Errands', createdAt: 1, updatedAt: 5, order: 99, orderedAt: 50 }],
		},
		b: {
			exportedAt: 40,
			taskLists: [{ id: 'l1', name: 'Weekend Errands', createdAt: 1, updatedAt: 40, order: 1, orderedAt: 10 }],
		},
	},
	{
		name: 'deleted task list drops the list and its tasks without touching Priorities',
		a: {
			exportedAt: 30,
			items: [
				task({ id: 'p1', text: 'Stay on home', listId: '' }),
				task({ id: 'c1', text: 'In deleted list', listId: 'l1' }),
			],
			taskLists: [{ id: 'l1', name: 'Old', createdAt: 1, updatedAt: 10 }],
			deletedTaskListIds: ['l1'],
		},
		b: {
			exportedAt: 20,
			items: [
				task({ id: 'p1', text: 'Stay on home', listId: '' }),
				task({ id: 'c2', text: 'Added offline to deleted list', listId: 'l1' }),
			],
			taskLists: [{ id: 'l1', name: 'Old', createdAt: 1, updatedAt: 15 }],
		},
	},
	{
		name: 'task moved to another list keeps newer listId and lifts unseen per list',
		a: doc([
			task({ id: 't1', text: 'Move me', listId: 'l1', updatedAt: T2, order: 0, orderedAt: 0 }),
			task({ id: 'p2', text: 'Priorities task', listId: '', createdAt: T0, order: 500, orderedAt: T1 }),
		], T2, {
			taskLists: [{ id: 'l1', name: 'Backlog', createdAt: T0, updatedAt: T0 }],
		}),
		b: doc([
			task({ id: 't1', text: 'Move me', listId: '', updatedAt: T1, order: 400, orderedAt: T1 }),
			task({ id: 'p2', text: 'Priorities task', listId: '', createdAt: T0, order: 500, orderedAt: T1 }),
			task({ id: 'l2', text: 'Backlog task', listId: 'l1', createdAt: T0, order: 10, orderedAt: T0 }),
		], T1, {
			taskLists: [{ id: 'l1', name: 'Backlog', createdAt: T0, updatedAt: T0 }],
		}),
	},
];

function pack(entry) {
	return {
		name: entry.name,
		a: entry.a,
		b: entry.b,
		ab: mergeDocs(entry.a, entry.b),
		ba: mergeDocs(entry.b, entry.a),
		slimA: slimDoc(entry.a),
	};
}

const next = JSON.stringify(cases.map(pack), null, 2) + '\n';
if (process.argv.includes('--write')) {
	writeFileSync(fixturePath, next);
	console.log(`wrote ${cases.length} cases`);
	process.exit(0);
}
const current = readFileSync(fixturePath, 'utf8');
if (current !== next) {
	console.error('merge fixtures are stale. Run: node bin/check-merge.mjs --write');
	process.exit(1);
}
console.log(`merge fixtures match (${cases.length})`);
