import { currentUser, rateLimit, writeAudit, clientIp } from './auth.ts';
import { jsonError, readBoundedBytes } from './safe.ts';
import { mergeDocs, roundStamps, slimDoc } from '../../website/public/web/merge.js';

export type VaultEnv = { DB: D1Database; VAULT?: R2Bucket };

/** Uncompressed JSON after dropping podcast show notes. R2 holds the blob. */
export const MAX_DOC = 25_000_000;
/**
 * Per-user hourly vault ceilings (3600s window).
 * Four playing clients at the 10s save cadence send at most ~1,440 PUTs/hour
 * (4 * 360), leaving room for edit bursts and sync pulls under the cap while
 * still stopping a no-delay request loop.
 */
export const VAULT_GET_MAX = 3600;
export const VAULT_PUT_MAX = 2400;
const VAULT_RATE_WINDOW_SEC = 60 * 60;
const VAULT_RATE_LIMIT_MESSAGE = 'Sync is busy. It will retry.';
/** Upper bound on raw HTTP PUT body before compacting to prevent unbounded allocation. */
const MAX_VAULT_REQUEST_BYTES = MAX_DOC + 5_000_000;
/** D1 row cap is 2 MB. Used only when R2 is not bound. */
const MAX_D1_DOC = 1_800_000;
const MAX_CONFLICT_RETRIES = 3;

function utf8Bytes(text: string): number {
	return new TextEncoder().encode(text).byteLength;
}

/**
 * R2's `etag` is the raw value used by `onlyIf.etagMatches`; `httpEtag` is the
 * same value wrapped in quotes for HTTP headers. workerd throws a TypeError
 * when a quoted etag is passed to a conditional, so normalize to the raw form.
 */
function rawEtag(value: string | null | undefined): string | null {
	const trimmed = String(value || '').trim().replace(/^W\//i, '');
	if (!trimmed) return null;
	const bare =
		trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
			? trimmed.slice(1, -1)
			: trimmed;
	return bare || null;
}

export async function handleVault(request: Request, url: URL, env: VaultEnv): Promise<Response | null> {
	if (url.pathname !== '/api/vault') return null;
	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);
	if (request.method === 'GET') {
		const limited = await rateLimit(
			env.DB,
			`vault-get:${user.id}`,
			VAULT_GET_MAX,
			VAULT_RATE_WINDOW_SEC,
			VAULT_RATE_LIMIT_MESSAGE,
		);
		if (limited) return limited;
		return getVault(env, user.id);
	}
	if (request.method === 'PUT') {
		const limited = await rateLimit(
			env.DB,
			`vault-put:${user.id}`,
			VAULT_PUT_MAX,
			VAULT_RATE_WINDOW_SEC,
			VAULT_RATE_LIMIT_MESSAGE,
		);
		if (limited) return limited;
		return putVault(request, env, user.id);
	}
	return jsonError('Method not allowed', 405);
}

async function getVault(env: VaultEnv, userId: string): Promise<Response> {
	const row = await env.DB.prepare('SELECT revision, document, updated_at FROM vaults WHERE user_id = ?')
		.bind(userId)
		.first<{ revision: number; document: string; updated_at: string }>();
	const { doc: document } = await loadDocument(env, userId, row?.document);
	if (!row && document == null) {
		return json({ ok: true, revision: 0, document: null, updatedAt: null });
	}
	return json({
		ok: true,
		revision: row?.revision || 0,
		document: document == null ? null : roundStamps(document),
		updatedAt: row?.updated_at || null,
	});
}

async function putVault(request: Request, env: VaultEnv, userId: string): Promise<Response> {
	const rawBytes = await readBoundedBytes(request, MAX_VAULT_REQUEST_BYTES);
	if (!rawBytes) {
		const declared = Number(request.headers.get('content-length') || 0);
		return jsonError(tooLarge(Number.isFinite(declared) && declared > 0 ? declared : MAX_VAULT_REQUEST_BYTES), 413);
	}
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const incoming = raw.document;
	if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
		return jsonError('document object required');
	}
	const slimmed = slimDoc(incoming);
	const encoded = JSON.stringify(slimmed);
	const encodedBytes = utf8Bytes(encoded);
	if (encodedBytes > MAX_DOC) return jsonError(tooLarge(encodedBytes), 413);

	for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
		const existing = await env.DB.prepare('SELECT revision, document FROM vaults WHERE user_id = ?')
			.bind(userId)
			.first<{ revision: number; document: string }>();
		const { doc: previous, etag } = await loadDocument(env, userId, existing?.document);
		if (existing && !previous) return jsonError('Could not read the saved snapshot. Nothing was replaced.', 409);
		const merged = slimDoc(previous ? mergeDocs(previous, slimmed) : slimmed);
		const next = JSON.stringify(merged);
		const nextBytes = utf8Bytes(next);
		if (nextBytes > MAX_DOC) return jsonError(tooLarge(nextBytes), 413);
		if (!env.VAULT && nextBytes > MAX_D1_DOC) return jsonError(tooLarge(nextBytes), 413);

		const prevRev = existing?.revision || 0;
		const revision = prevRev + 1;
		const stored = await storeDocument(env, userId, prevRev, revision, next, etag);
		if (!stored) continue;

		await writeAudit(env.DB, { actorId: userId, action: 'vault.put', ip: clientIp(request) });
		return json({ ok: true, revision, document: merged });
	}
	return jsonError('Vault changed during sync. Retry to merge.', 409);
}

async function loadDocument(
	env: VaultEnv,
	userId: string,
	fallback: string | undefined,
): Promise<{ doc: unknown | null; etag: string | null }> {
	if (env.VAULT) {
		const obj = await env.VAULT.get(r2Key(userId));
		if (obj) {
			// `httpEtag` is quoted for HTTP headers; onlyIf.etagMatches needs the raw etag.
			const etag = rawEtag(obj.etag || obj.httpEtag);
			try {
				return { doc: JSON.parse(await obj.text()), etag };
			} catch {
				return { doc: null, etag };
			}
		}
	}
	if (!fallback || fallback === '{}') return { doc: null, etag: null };
	try {
		return { doc: JSON.parse(fallback), etag: null };
	} catch {
		return { doc: null, etag: null };
	}
}

async function storeDocument(
	env: VaultEnv,
	userId: string,
	prevRev: number,
	revision: number,
	jsonText: string,
	prevEtag: string | null,
): Promise<boolean> {
	if (env.VAULT) {
		const onlyIf = prevEtag ? { etagMatches: prevEtag } : { etagDoesNotMatch: '*' };
		try {
			const putResult = await env.VAULT.put(r2Key(userId), jsonText, {
				httpMetadata: { contentType: 'application/json; charset=utf-8' },
				onlyIf,
			});
			if (putResult === null) return false;
		} catch (err) {
			// A genuine R2 precondition failure returns null above. A TypeError (for
			// example a quoted etag) is a caller bug, not a transient conflict.
			if (err instanceof TypeError) throw err;
			const msg = err instanceof Error ? err.message : '';
			if (/precondition|412/i.test(msg)) return false;
			throw err;
		}
	}
	const d1Body = env.VAULT ? '{}' : jsonText;
	if (prevRev === 0) {
		const res = await env.DB.prepare(
			"INSERT OR IGNORE INTO vaults (user_id, revision, document, updated_at) VALUES (?, ?, ?, datetime('now'))",
		)
			.bind(userId, revision, d1Body)
			.run();
		if (typeof res?.meta?.changes === 'number' && res.meta.changes === 0) return false;
		return true;
	}
	const res = await env.DB.prepare(
		"UPDATE vaults SET revision = ?, document = ?, updated_at = datetime('now') WHERE user_id = ? AND revision = ?",
	)
		.bind(revision, d1Body, userId, prevRev)
		.run();
	if (typeof res?.meta?.changes === 'number' && res.meta.changes === 0) return false;
	return true;
}

export function r2Key(userId: string): string {
	return `vaults/${userId}.json`;
}

function tooLarge(bytes: number): string {
	const mb = (bytes / 1_000_000).toFixed(1);
	return `Snapshot too large (${mb} MB after compacting). Unsubscribe unused podcasts or delete old notes, then sync again.`;
}

function json(body: unknown): Response {
	return new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}
