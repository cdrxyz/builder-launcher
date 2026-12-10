export const TEXT_QUIET_MS = 8_000;
export const ORDER_QUIET_MS = 5_000;
export const WRITE_QUIET_MS = 2_000;
export const PLAY_SAVE_MS = 10_000;
export const RATE_LIMIT_MIN_BACKOFF_MS = 60_000;

export function quietMs(kind) {
	if (kind === 'text') return TEXT_QUIET_MS;
	if (kind === 'order') return ORDER_QUIET_MS;
	return WRITE_QUIET_MS;
}

/** Earliest moment an automatic sync may start. A later edit or 429 backoff extends the wait. */
export function syncReadyAt(now, holds, backoffUntil = 0) {
	let until = backoffUntil || 0;
	for (const hold of holds || []) {
		until = Math.max(until, (hold.at || 0) + quietMs(hold.kind));
	}
	return Math.max(now, until);
}

/**
 * On HTTP 429, pause automatic sync until at least 60s from `now`, or longer
 * if the server sent a larger Retry-After. Missing or bad Retry-After still
 * waits 60s. Non-429 errors return 0 (no rate-limit backoff).
 */
export function rateLimitBackoffUntil(now, err) {
	if (err?.status !== 429) return 0;
	const raw = err.retryAfterSec;
	const secs =
		typeof raw === 'number'
			? raw
			: typeof raw === 'string' && raw.trim() !== ''
				? Number(raw.trim())
				: Number.NaN;
	const retryMs = Number.isFinite(secs) && secs > 0 ? secs * 1000 : 0;
	return now + Math.max(RATE_LIMIT_MIN_BACKOFF_MS, retryMs);
}

/** Whether an automatic playback checkpoint may trigger a vault push. */
export function shouldSyncPlayback(lastSyncedAt, now, force = false) {
	if (force) return true;
	return now - (lastSyncedAt || 0) >= PLAY_SAVE_MS;
}

/**
 * A push must not replace edits made while the request was in flight.
 * `join` is last-write-wins. `keepFresh` restores rows added during the request.
 */
export function settlePushedDoc(snapshot, live, remote, genChanged, join, keepFresh, startedAt) {
	const base = genChanged ? live : snapshot;
	return {
		doc: keepFresh(join(base, remote), live, startedAt),
		dirty: Boolean(genChanged),
	};
}

/** Wait, in ms, before an automatic sync may run. Typing and an in-flight sync defer it. */
export function autoSyncDelay(waitMs, busy, typing) {
	if (waitMs > 0) return waitMs;
	if (busy || typing) return 1_000;
	return 0;
}
