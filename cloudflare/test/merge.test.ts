import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeDocs, roundStamps, slimDoc } from '../../website/public/web/merge.js';

const T0 = 1_760_000_000_000; // task created
const T1 = T0 + 86_400_000; // checked off, then synced everywhere
const T2 = T1 + 43_200_000; // checked back on, one day later

function task(over) {
	return {
		id: 'abc',
		kind: 'todo',
		text: 'buy screws',
		createdAt: T0,
		updatedAt: 0,
		order: 0,
		orderedAt: 0,
		...over,
	};
}

function doc(items, exportedAt) {
	return { version: 1, exportedAt, items, deletedIds: [] };
}

// A reopen clears completedAt, so the reopen must carry a fresh updatedAt or
// its stamp stays at createdAt and the older completed snapshot keeps winning
// the merge. Both merge orders are asserted: the client joins local-first
// (joinDocs), the Worker's putVault joins vault-snapshot-first.
test('a task reopened after sync stays reopened in either merge order', () => {
	const local = doc([task({ updatedAt: T2, completedAt: null })], T2);
	const remote = doc([task({ completedAt: T1 })], T1);
	for (const merged of [mergeDocs(local, remote), mergeDocs(remote, local)]) {
		assert.equal(merged.items.length, 1);
		assert.equal(merged.items[0].completedAt, null);
	}
});

// The fix must not break the normal direction: a completion made on one
// device still propagates over a device that never saw it.
test('a fresh completion beats an unsynced open copy in either merge order', () => {
	const open = doc([task({})], T2);
	const done = doc([task({ completedAt: T1 })], T1);
	for (const merged of [mergeDocs(open, done), mergeDocs(done, open)]) {
		assert.equal(merged.items.length, 1);
		assert.equal(merged.items[0].completedAt, T1);
	}
});

test('a dismissed episode stays dismissed against the synced play', () => {
	const phone = {
		exportedAt: 50,
		podcasts: { progress: [{ episodeId: 'ep', lastPlayedAt: 40, skipped: true }] },
	};
	const cloud = {
		exportedAt: 40,
		podcasts: { progress: [{ episodeId: 'ep', lastPlayedAt: 40, skipped: false }] },
	};
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.equal(merged.podcasts.progress[0].skipped, true);
	}
});

test('an unpinned app stays unpinned in either merge order', () => {
	const phone = {
		exportedAt: 20,
		pins: ['keep'],
		pinChanges: [{ packageName: 'gone', pinned: false, at: 20 }],
	};
	const cloud = { exportedAt: 10, pins: ['keep', 'gone'] };
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.deepEqual(merged.pins, ['keep']);
		const change = merged.pinChanges.find((row) => row.packageName === 'gone');
		assert.equal(change.pinned, false);
		assert.equal(change.at, 20);
	}
});

test('a later pin beats an older unpin', () => {
	const phone = {
		exportedAt: 30,
		pins: ['keep', 'back'],
		pinChanges: [{ packageName: 'back', pinned: true, at: 30 }],
	};
	const cloud = {
		exportedAt: 20,
		pins: ['keep'],
		pinChanges: [{ packageName: 'back', pinned: false, at: 10 }],
	};
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.deepEqual(merged.pins, ['keep', 'back']);
		assert.equal(merged.pinChanges.find((row) => row.packageName === 'back').pinned, true);
	}
});

test('an equal stamp prefers the unpin', () => {
	const pinned = {
		exportedAt: 10,
		pins: ['app'],
		pinChanges: [{ packageName: 'app', pinned: true, at: 5 }],
	};
	const unpinned = {
		exportedAt: 10,
		pins: [],
		pinChanges: [{ packageName: 'app', pinned: false, at: 5 }],
	};
	for (const merged of [mergeDocs(pinned, unpinned), mergeDocs(unpinned, pinned)]) {
		assert.equal(merged.pins.includes('app'), false);
		assert.equal(merged.pinChanges.find((row) => row.packageName === 'app').pinned, false);
	}
});

test('a pin recorded only in pinChanges comes back', () => {
	const phone = {
		exportedAt: 12,
		pins: ['keep'],
		pinChanges: [{ packageName: 'back', pinned: true, at: 12 }],
	};
	const cloud = { exportedAt: 10, pins: ['keep'] };
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.deepEqual(merged.pins, ['keep', 'back']);
	}
});

test('an article and its playback position survive either merge order', () => {
	const body = 'The full article body that must survive sync. '.repeat(8);
	const phone = {
		exportedAt: 20,
		reads: {
			articles: [{ id: 'r1', url: 'https://example.com/a', title: 'Title', publication: 'Example', text: body, addedAt: 9 }],
			progress: [{ articleId: 'r1', positionMs: 90000, updatedAt: 12 }],
		},
	};
	const cloud = {
		exportedAt: 10,
		reads: {
			articles: [{ id: 'r1', url: 'https://example.com/a', title: 'Old', publication: 'Example', text: 'short', addedAt: 1 }],
			progress: [{ articleId: 'r1', positionMs: 1000, updatedAt: 4 }],
		},
	};
	for (const merged of [mergeDocs(phone, cloud), mergeDocs(cloud, phone)]) {
		assert.equal(merged.reads.articles[0].text, body);
		assert.equal(merged.reads.progress[0].positionMs, 90000);
	}
});

// A fractional epoch-millisecond stamp (e.g. 1794951762423.9924) cannot be
// decoded by clients with integer fields and bricks their sync until the
// vault is rewritten. Stamps are integers; every write through the Worker
// (slimDoc) and every read (vault getVault) rounds them.
test('a fractional item stamp is rounded, not kept', () => {
	const poisoned = doc([task({ text: 'Amazon USB wifi', updatedAt: 1794951762423.9924 })], 1794951762423);
	const slim = slimDoc(poisoned);
	assert.equal(slim.items[0].updatedAt, 1794951762424);
	assert.equal(roundStamps(poisoned).items[0].updatedAt, 1794951762424);
});

test('an integral document survives slimDoc byte-identical', () => {
	const clean = doc([task({})], T0);
	assert.equal(slimDoc(clean).items[0].updatedAt, 0);
	assert.deepEqual(Object.keys(roundStamps(clean)), Object.keys(clean));
	assert.equal(roundStamps(clean).exportedAt, T0);
});

test('legit fractional numbers are not rounded', () => {
	const out = roundStamps({
		items: [{ id: 'a', price: 190.125, weatherLat: 43.461 }],
		podcasts: { progress: [{ positionMs: 1234.5 }] },
	});
	assert.equal(out.items[0].price, 190.125);
	assert.equal(out.items[0].weatherLat, 43.461);
	assert.equal(out.podcasts.progress[0].positionMs, 1235);
});

test('mergeSettings isolates AI credentials when switching providers', () => {
	const older = {
		exportedAt: 100,
		settings: {
			provider: 'XAI',
			apiKey: 'xai-secret-key',
			oauthAccess: 'xai-access',
			oauthRefresh: 'xai-refresh',
			oauthAccount: 'me@x.ai',
			oauthExpiresAtEpochMs: 9_999_999,
			oauthExpiresAt: 9_999_999,
			theme: 'dark',
		},
	};
	const newerSwitched = {
		exportedAt: 200,
		settings: {
			provider: 'ANTHROPIC',
			apiKey: '',
		},
	};
	for (const merged of [mergeDocs(older, newerSwitched), mergeDocs(newerSwitched, older)]) {
		assert.equal(merged.settings.provider, 'ANTHROPIC');
		assert.equal(merged.settings.apiKey, '');
		assert.equal(merged.settings.oauthAccess, undefined);
		assert.equal(merged.settings.oauthRefresh, undefined);
		assert.equal(merged.settings.oauthAccount, undefined);
		assert.equal(merged.settings.oauthExpiresAtEpochMs, undefined);
		assert.equal(merged.settings.oauthExpiresAt, undefined);
		assert.equal(merged.settings.theme, 'dark');
	}

	const newerSameProvider = {
		exportedAt: 200,
		settings: {
			provider: 'XAI',
			theme: 'light',
		},
	};
	for (const merged of [mergeDocs(older, newerSameProvider), mergeDocs(newerSameProvider, older)]) {
		assert.equal(merged.settings.provider, 'XAI');
		assert.equal(merged.settings.apiKey, 'xai-secret-key');
		assert.equal(merged.settings.oauthAccess, 'xai-access');
		assert.equal(merged.settings.oauthRefresh, 'xai-refresh');
		assert.equal(merged.settings.oauthAccount, 'me@x.ai');
		assert.equal(merged.settings.oauthExpiresAtEpochMs, 9_999_999);
		assert.equal(merged.settings.theme, 'light');
	}
});
