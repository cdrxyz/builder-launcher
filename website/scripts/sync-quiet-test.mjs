import assert from 'node:assert/strict';
import test from 'node:test';
import {
	ORDER_QUIET_MS,
	PLAY_SAVE_MS,
	RATE_LIMIT_MIN_BACKOFF_MS,
	TEXT_QUIET_MS,
	WRITE_QUIET_MS,
	autoSyncDelay,
	rateLimitBackoffUntil,
	settlePushedDoc,
	shouldSyncPlayback,
	syncReadyAt,
} from '../public/web/sync-quiet.js';

test('typing and reordering hold an automatic push', () => {
	assert.equal(TEXT_QUIET_MS, 8_000);
	assert.equal(ORDER_QUIET_MS, 5_000);
	assert.equal(WRITE_QUIET_MS, 2_000);
	assert.equal(PLAY_SAVE_MS, 10_000);
	const now = 10_000;
	assert.equal(syncReadyAt(now, [{ kind: 'text', at: 9_000 }]), 17_000);
	assert.equal(syncReadyAt(now, [{ kind: 'order', at: 9_000 }]), 14_000);
	assert.equal(syncReadyAt(now, [{ kind: 'write', at: 9_000 }]), 11_000);
	assert.equal(
		syncReadyAt(now, [
			{ kind: 'write', at: 9_000 },
			{ kind: 'order', at: 9_500 },
		]),
		14_500,
	);
	assert.equal(syncReadyAt(20_000, [{ kind: 'text', at: 9_000 }]), 20_000);
});

test('a push keeps keystrokes and order changes made during the request', () => {
	const join = (local, remote) => ({ ...remote, ...local, from: 'join' });
	const keepFresh = (merged) => merged;
	const snapshot = { text: 'hel', order: 1 };
	const live = { text: 'hello', order: 4 };
	const remote = { text: 'hel', order: 1, cloud: true };
	const settled = settlePushedDoc(snapshot, live, remote, true, join, keepFresh, 1);
	assert.equal(settled.dirty, true);
	assert.equal(settled.doc.text, 'hello');
	assert.equal(settled.doc.order, 4);
	const quiet = settlePushedDoc(snapshot, live, remote, false, join, keepFresh, 1);
	assert.equal(quiet.dirty, false);
	assert.equal(quiet.doc.text, 'hel');
});

test('an open keyboard defers the automatic sync', () => {
	assert.equal(autoSyncDelay(0, false, false), 0);
	assert.equal(autoSyncDelay(4_000, false, true), 4_000);
	assert.equal(autoSyncDelay(0, true, false), 1_000);
	assert.equal(autoSyncDelay(0, false, true), 1_000);
});

test('429 backoff waits at least 60s, honors larger Retry-After, and ignores other statuses', () => {
	const now = 100_000;
	assert.equal(RATE_LIMIT_MIN_BACKOFF_MS, 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429 }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: 15 }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: 60 }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: 180 }), now + 180_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: 0 }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: -10 }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: Number.NaN }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: 'bad' }), now + 60_000);
	assert.equal(rateLimitBackoffUntil(now, { status: 429, retryAfterSec: null }), now + 60_000);

	assert.equal(rateLimitBackoffUntil(now, { status: 500 }), 0);
	assert.equal(rateLimitBackoffUntil(now, { status: 503, retryAfterSec: 120 }), 0);
	assert.equal(rateLimitBackoffUntil(now, { status: 401 }), 0);
	assert.equal(rateLimitBackoffUntil(now, new Error('HTTP 502')), 0);
	assert.equal(rateLimitBackoffUntil(now, null), 0);

	const backoff = rateLimitBackoffUntil(now, { status: 429, retryAfterSec: 120 });
	assert.equal(syncReadyAt(now, [], backoff), now + 120_000);
	assert.equal(syncReadyAt(now + 120_000, [], backoff), now + 120_000);
});

test('automatic playback sync waits at least PLAY_SAVE_MS unless forced', () => {
	const t0 = 50_000;
	assert.equal(shouldSyncPlayback(t0, t0 + 5_000, false), false);
	assert.equal(shouldSyncPlayback(t0, t0 + PLAY_SAVE_MS - 1, false), false);
	assert.equal(shouldSyncPlayback(t0, t0 + PLAY_SAVE_MS, false), true);
	assert.equal(shouldSyncPlayback(t0, t0 + 1_000, true), true);
	assert.equal(shouldSyncPlayback(0, t0, false), true);
});
