import {
	auditStmt,
	checkRateLimitCooldown,
	clientIp,
	currentUser,
	evalRateLimitRow,
	rateLimitStmt,
	runBatch,
	type RateLimitRow,
	type RateLimitSpec,
} from './auth.ts';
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

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

async function readR2Text(obj: R2ObjectBody): Promise<string> {
	const raw: unknown = await obj.text();
	if (typeof raw === 'string') return raw;
	if (raw instanceof Uint8Array) return decoder.decode(raw);
	if (raw instanceof ArrayBuffer) return decoder.decode(new Uint8Array(raw));
	return String(raw ?? '');
}

export async function handleVault(request: Request, url: URL, env: VaultEnv): Promise<Response | null> {
	if (url.pathname !== '/api/vault') return null;
	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);
	if (request.method === 'GET') {
		return getVault(env, user.id);
	}
	if (request.method === 'PUT') {
		return putVault(request, env, user.id);
	}
	return jsonError('Method not allowed', 405);
}

async function getVault(env: VaultEnv, userId: string): Promise<Response> {
	const limitSpec: RateLimitSpec = {
		key: `vault-get:${userId}`,
		max: VAULT_GET_MAX,
		windowSec: VAULT_RATE_WINDOW_SEC,
		message: VAULT_RATE_LIMIT_MESSAGE,
	};
	const cached = checkRateLimitCooldown(env.DB, limitSpec);
	if (cached) return cached;

	const now = Date.now();
	const [batchRes, r2Obj] = await Promise.all([
		runBatch(env.DB, [
			{ stmt: rateLimitStmt(env.DB, limitSpec), kind: 'first' },
			{ stmt: env.DB.prepare('SELECT revision, document, updated_at FROM vaults WHERE user_id = ?').bind(userId), kind: 'first' },
		]),
		env.VAULT ? env.VAULT.get(r2Key(userId)) : Promise.resolve(null),
	]);

	const limited = evalRateLimitRow(env.DB, limitSpec, batchRes[0]?.first as RateLimitRow | null, now);
	if (limited) {
		try { await r2Obj?.body?.cancel?.(); } catch { /* ignore */ }
		return limited;
	}

	const row = batchRes[1]?.first as { revision: number; document: string; updated_at: string } | null;
	const revision = row?.revision || 0;
	const updatedAt = row?.updated_at || null;

	// Fast path: R2 object already passed through slimDoc/roundStamps on PUT.
	// Splice raw UTF-8 bytes directly into the response envelope: zero UTF-8 decode,
	// zero JSON.parse, zero roundStamps, zero JSON.stringify, zero UTF-8 re-encode.
	if (r2Obj && r2Obj.customMetadata?.rounded === '1') {
		if (typeof r2Obj.arrayBuffer === 'function') {
			const docBuf = await r2Obj.arrayBuffer();
			if (docBuf.byteLength > 0) {
				const prefix = encoder.encode(`{"ok":true,"revision":${revision},"document":`);
				const suffix = encoder.encode(`,"updatedAt":${JSON.stringify(updatedAt)}}`);
				const out = new Uint8Array(prefix.byteLength + docBuf.byteLength + suffix.byteLength);
				out.set(prefix, 0);
				out.set(new Uint8Array(docBuf), prefix.byteLength);
				out.set(suffix, prefix.byteLength + docBuf.byteLength);
				return new Response(out, {
					headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
				});
			}
		}
		const rawDoc = await readR2Text(r2Obj);
		if (rawDoc) {
			return rawJson(`{"ok":true,"revision":${revision},"document":${rawDoc},"updatedAt":${JSON.stringify(updatedAt)}}`);
		}
	}

	const { doc: document } = await parseLoadedDocument(r2Obj, row?.document);
	if (!row && document == null) {
		return json({ ok: true, revision: 0, document: null, updatedAt: null });
	}
	return json({
		ok: true,
		revision,
		document: document == null ? null : roundStamps(document),
		updatedAt,
	});
}

async function putVault(request: Request, env: VaultEnv, userId: string): Promise<Response> {
	const limitSpec: RateLimitSpec = {
		key: `vault-put:${userId}`,
		max: VAULT_PUT_MAX,
		windowSec: VAULT_RATE_WINDOW_SEC,
		message: VAULT_RATE_LIMIT_MESSAGE,
	};
	const cached = checkRateLimitCooldown(env.DB, limitSpec);
	if (cached) return cached;

	const now = Date.now();
	const [rawBytes, firstBatch, firstR2] = await Promise.all([
		readBoundedBytes(request, MAX_VAULT_REQUEST_BYTES),
		runBatch(env.DB, [
			{ stmt: rateLimitStmt(env.DB, limitSpec), kind: 'first' },
			{ stmt: env.DB.prepare('SELECT revision, document FROM vaults WHERE user_id = ?').bind(userId), kind: 'first' },
		]),
		env.VAULT ? env.VAULT.get(r2Key(userId)) : Promise.resolve(null),
	]);

	const limited = evalRateLimitRow(env.DB, limitSpec, firstBatch[0]?.first as RateLimitRow | null, now);
	if (limited) {
		try { await firstR2?.body?.cancel?.(); } catch { /* ignore */ }
		return limited;
	}
	if (!rawBytes) {
		try { await firstR2?.body?.cancel?.(); } catch { /* ignore */ }
		const declared = Number(request.headers.get('content-length') || 0);
		return jsonError(tooLarge(Number.isFinite(declared) && declared > 0 ? declared : MAX_VAULT_REQUEST_BYTES), 413);
	}
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(decoder.decode(rawBytes)) as Record<string, unknown>;
	} catch {
		try { await firstR2?.body?.cancel?.(); } catch { /* ignore */ }
		return jsonError('JSON body required');
	}
	const incoming = raw.document;
	if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
		try { await firstR2?.body?.cancel?.(); } catch { /* ignore */ }
		return jsonError('document object required');
	}
	const slimmed = slimDoc(incoming);
	// Only check pre-merge size when the raw body itself exceeded MAX_DOC (compacting may have shrunk it).
	if (rawBytes.byteLength > MAX_DOC) {
		const encodedBytes = encoder.encode(JSON.stringify(slimmed)).byteLength;
		if (encodedBytes > MAX_DOC) {
			try { await firstR2?.body?.cancel?.(); } catch { /* ignore */ }
			return jsonError(tooLarge(encodedBytes), 413);
		}
	}

	const ip = clientIp(request);
	for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
		let existing: { revision: number; document: string } | null;
		let r2Obj: R2ObjectBody | null;
		if (attempt === 0) {
			existing = firstBatch[1]?.first as { revision: number; document: string } | null;
			r2Obj = firstR2;
		} else {
			[existing, r2Obj] = await Promise.all([
				env.DB.prepare('SELECT revision, document FROM vaults WHERE user_id = ?')
					.bind(userId)
					.first<{ revision: number; document: string }>(),
				env.VAULT ? env.VAULT.get(r2Key(userId)) : Promise.resolve(null),
			]);
		}
		const { doc: previous, etag } = await parseLoadedDocument(r2Obj, existing?.document);
		if (existing && !previous) return jsonError('Could not read the saved snapshot. Nothing was replaced.', 409);
		const merged = previous ? slimDoc(mergeDocs(previous, slimmed)) : slimmed;
		const next = JSON.stringify(merged);
		const nextBuf = encoder.encode(next);
		const nextBytes = nextBuf.byteLength;
		if (nextBytes > MAX_DOC) return jsonError(tooLarge(nextBytes), 413);
		if (!env.VAULT && nextBytes > MAX_D1_DOC) return jsonError(tooLarge(nextBytes), 413);

		const prevRev = existing?.revision || 0;
		const revision = prevRev + 1;
		const stored = await storeDocument(env, userId, prevRev, revision, next, nextBuf, etag, ip);
		if (!stored) continue;

		return rawJson(`{"ok":true,"revision":${revision},"document":${next}}`);
	}
	return jsonError('Vault changed during sync. Retry to merge.', 409);
}

async function parseLoadedDocument(
	r2Obj: R2ObjectBody | null,
	fallback: string | undefined,
): Promise<{ doc: unknown | null; etag: string | null }> {
	if (r2Obj) {
		// `httpEtag` is quoted for HTTP headers; onlyIf.etagMatches needs the raw etag.
		const etag = rawEtag(r2Obj.etag || r2Obj.httpEtag);
		try {
			return { doc: JSON.parse(await readR2Text(r2Obj)), etag };
		} catch {
			return { doc: null, etag };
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
	jsonBuf: Uint8Array,
	prevEtag: string | null,
	ip: string,
): Promise<boolean> {
	if (env.VAULT) {
		const onlyIf = prevEtag ? { etagMatches: prevEtag } : { etagDoesNotMatch: '*' };
		try {
			const putResult = await env.VAULT.put(r2Key(userId), jsonBuf, {
				httpMetadata: { contentType: 'application/json; charset=utf-8' },
				customMetadata: { rounded: '1' },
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
	const writeStmt =
		prevRev === 0
			? env.DB
					.prepare("INSERT OR IGNORE INTO vaults (user_id, revision, document, updated_at) VALUES (?, ?, ?, datetime('now'))")
					.bind(userId, revision, d1Body)
			: env.DB
					.prepare("UPDATE vaults SET revision = ?, document = ?, updated_at = datetime('now') WHERE user_id = ? AND revision = ?")
					.bind(revision, d1Body, userId, prevRev);
	const res = await runBatch(env.DB, [
		{ stmt: writeStmt, kind: 'run' },
		{ stmt: auditStmt(env.DB, { actorId: userId, action: 'vault.put', ip }), kind: 'run' },
	]);
	if (res[0] && res[0].changes === 0) return false;
	return true;
}

export function r2Key(userId: string): string {
	return `vaults/${userId}.json`;
}

function tooLarge(bytes: number): string {
	const mb = (bytes / 1_000_000).toFixed(1);
	return `Snapshot too large (${mb} MB after compacting). Unsubscribe unused podcasts or delete old notes, then sync again.`;
}

function rawJson(body: string): Response {
	return new Response(body, {
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}

function json(body: unknown): Response {
	return rawJson(JSON.stringify(body));
}
