import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleVault, r2Key, VAULT_GET_MAX, VAULT_PUT_MAX } from '../src/vault.ts';

async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function d1(db: DatabaseSync) {
	return {
		prepare(sql: string) {
			return {
				bind(...args: unknown[]) {
					return {
						async first() {
							return db.prepare(sql).get(...args) ?? null;
						},
						async run() {
							const info = db.prepare(sql).run(...args);
							return { success: true, meta: { changes: Number(info.changes ?? 0) } };
						},
					};
				},
			};
		},
	} as unknown as D1Database;
}

type OnlyIf = { etagMatches?: string; etagDoesNotMatch?: string };

function assertUnquotedConditionalEtag(value: string | undefined): void {
	if (typeof value === 'string' && value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		throw new TypeError(`Conditional ETag should not be wrapped in quotes (${value}).`);
	}
}

async function setupUser(token = 'session-tok') {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'a@b.co', 'x');
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
		await sha256Hex(token),
		'u1',
	);
	return { db, token };
}

function putReq(token: string, document: Record<string, unknown>) {
	return new Request('https://builder.cdr.xyz/api/vault', {
		method: 'PUT',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify({ document }),
	});
}

/** Models real workerd R2: unquoted `etag`, quoted `httpEtag`, and TypeError on quoted conditional ETags. */
function fakeR2(opts: {
	initial?: Record<string, { body: string; etag: string; customMetadata?: Record<string, string> }>;
	omitRawEtag?: boolean;
	beforePut?: (key: string, store: Map<string, { body: string; etag: string; customMetadata?: Record<string, string> }>) => void;
} = {}) {
	const store = new Map<string, { body: string; etag: string; customMetadata?: Record<string, string> }>(Object.entries(opts.initial ?? {}));
	const onlyIfCalls: Array<OnlyIf | undefined> = [];
	let seq = 100;
	const vault = {
		async get(k: string) {
			const row = store.get(k);
			if (!row) return null;
			const httpEtag = `"${row.etag}"`;
			if (opts.omitRawEtag) {
				return { httpEtag, customMetadata: row.customMetadata, async text() { return row.body; } };
			}
			return { etag: row.etag, httpEtag, customMetadata: row.customMetadata, async text() { return row.body; } };
		},
		async put(k: string, body: string | Uint8Array, putOpts?: { onlyIf?: OnlyIf; customMetadata?: Record<string, string> }) {
			onlyIfCalls.push(putOpts?.onlyIf);
			assertUnquotedConditionalEtag(putOpts?.onlyIf?.etagMatches);
			assertUnquotedConditionalEtag(putOpts?.onlyIf?.etagDoesNotMatch);
			opts.beforePut?.(k, store);
			const current = store.get(k);
			if (putOpts?.onlyIf?.etagMatches !== undefined && current?.etag !== putOpts.onlyIf.etagMatches) return null;
			if (putOpts?.onlyIf?.etagDoesNotMatch === '*' && current) return null;
			if (
				putOpts?.onlyIf?.etagDoesNotMatch !== undefined &&
				putOpts.onlyIf.etagDoesNotMatch !== '*' &&
				current?.etag === putOpts.onlyIf.etagDoesNotMatch
			) {
				return null;
			}
			const nextEtag = `e${++seq}`;
			const textBody = typeof body === 'string' ? body : new TextDecoder().decode(body);
			store.set(k, { body: textBody, etag: nextEtag, customMetadata: putOpts?.customMetadata });
			return { etag: nextEtag, httpEtag: `"${nextEtag}"` };
		},
	} as unknown as R2Bucket;
	return { vault, store, onlyIfCalls };
}

test('putVault retries on R2 ETag conflict and preserves concurrent changes', async () => {
	const { db, token } = await setupUser();
	const key = r2Key('u1');
	const initial = { version: 1, exportedAt: 10, items: [{ id: 't1', kind: 'todo', text: 'first', createdAt: 10, updatedAt: 10 }] };
	db.prepare("INSERT INTO vaults (user_id, revision, document, updated_at) VALUES ('u1', 1, '{}', datetime('now'))").run();

	let injectedConflict = false;
	const { vault, onlyIfCalls } = fakeR2({
		initial: { [key]: { body: JSON.stringify(initial), etag: 'e1' } },
		beforePut(k, store) {
			if (injectedConflict) return;
			injectedConflict = true;
			// Simulate a concurrent write from another device before our put lands.
			const other = {
				version: 1,
				exportedAt: 20,
				items: [
					{ id: 't1', kind: 'todo', text: 'first', createdAt: 10, updatedAt: 10 },
					{ id: 't2', kind: 'todo', text: 'from phone', createdAt: 20, updatedAt: 20 },
				],
			};
			store.set(k, { body: JSON.stringify(other), etag: 'e2' });
			db.prepare("UPDATE vaults SET revision = 2 WHERE user_id = 'u1'").run();
		},
	});

	const req = putReq(token, {
		version: 1,
		exportedAt: 25,
		items: [{ id: 't3', kind: 'todo', text: 'from web', createdAt: 25, updatedAt: 25 }],
	});
	const res = await handleVault(req, new URL(req.url), { DB: d1(db), VAULT: vault });
	assert.ok(res);
	assert.equal(res.status, 200);
	const body = (await res.json()) as { revision: number; document: { items: { id: string }[] } };
	assert.equal(body.revision, 3);
	const ids = body.document.items.map((i) => i.id).sort();
	assert.deepEqual(ids, ['t1', 't2', 't3']);
	assert.deepEqual(onlyIfCalls, [{ etagMatches: 'e1' }, { etagMatches: 'e2' }]);
});

test('putVault updates existing R2 vault using unquoted etagMatches', async () => {
	const { db, token } = await setupUser();
	const key = r2Key('u1');
	const initial = { version: 1, exportedAt: 10, items: [{ id: 't1', kind: 'todo', text: 'first', createdAt: 10, updatedAt: 10 }] };
	db.prepare("INSERT INTO vaults (user_id, revision, document, updated_at) VALUES ('u1', 1, '{}', datetime('now'))").run();

	const { vault, onlyIfCalls } = fakeR2({
		initial: { [key]: { body: JSON.stringify(initial), etag: 'abc123' } },
	});

	const req = putReq(token, {
		version: 1,
		exportedAt: 20,
		items: [{ id: 't2', kind: 'todo', text: 'added from pwa', createdAt: 20, updatedAt: 20 }],
	});
	const res = await handleVault(req, new URL(req.url), { DB: d1(db), VAULT: vault });
	assert.ok(res);
	assert.equal(res.status, 200);
	const body = (await res.json()) as { revision: number; document: { items: { id: string }[] } };
	assert.equal(body.revision, 2);
	assert.deepEqual(onlyIfCalls, [{ etagMatches: 'abc123' }]);
	assert.deepEqual(body.document.items.map((i) => i.id).sort(), ['t1', 't2']);
});

test('putVault create-then-update uses etagDoesNotMatch wildcard then unquoted etagMatches', async () => {
	const { db, token } = await setupUser();
	const key = r2Key('u1');
	const { vault, store, onlyIfCalls } = fakeR2();

	const req1 = putReq(token, {
		version: 1,
		exportedAt: 10,
		items: [{ id: 't1', kind: 'todo', text: 'first', createdAt: 10, updatedAt: 10 }],
	});
	const res1 = await handleVault(req1, new URL(req1.url), { DB: d1(db), VAULT: vault });
	assert.ok(res1);
	assert.equal(res1.status, 200);
	const body1 = (await res1.json()) as { revision: number };
	assert.equal(body1.revision, 1);

	const firstEtag = store.get(key)?.etag;
	assert.ok(firstEtag);

	const req2 = putReq(token, {
		version: 1,
		exportedAt: 20,
		items: [{ id: 't2', kind: 'todo', text: 'second', createdAt: 20, updatedAt: 20 }],
	});
	const res2 = await handleVault(req2, new URL(req2.url), { DB: d1(db), VAULT: vault });
	assert.ok(res2);
	assert.equal(res2.status, 200);
	const body2 = (await res2.json()) as { revision: number; document: { items: { id: string }[] } };
	assert.equal(body2.revision, 2);
	assert.deepEqual(body2.document.items.map((i) => i.id).sort(), ['t1', 't2']);
	assert.deepEqual(onlyIfCalls, [{ etagDoesNotMatch: '*' }, { etagMatches: firstEtag }]);
});

test('putVault normalizes quoted httpEtag fallback when raw etag is absent', async () => {
	const { db, token } = await setupUser();
	const key = r2Key('u1');
	const initial = { version: 1, exportedAt: 10, items: [{ id: 't1', kind: 'todo', text: 'first', createdAt: 10, updatedAt: 10 }] };
	db.prepare("INSERT INTO vaults (user_id, revision, document, updated_at) VALUES ('u1', 1, '{}', datetime('now'))").run();

	const { vault, onlyIfCalls } = fakeR2({
		initial: { [key]: { body: JSON.stringify(initial), etag: 'quoted456' } },
		omitRawEtag: true,
	});

	const req = putReq(token, {
		version: 1,
		exportedAt: 20,
		items: [{ id: 't2', kind: 'todo', text: 'second', createdAt: 20, updatedAt: 20 }],
	});
	const res = await handleVault(req, new URL(req.url), { DB: d1(db), VAULT: vault });
	assert.ok(res);
	assert.equal(res.status, 200);
	const body = (await res.json()) as { revision: number };
	assert.equal(body.revision, 2);
	assert.deepEqual(onlyIfCalls, [{ etagMatches: 'quoted456' }]);
});

test('putVault rejects oversized Content-Length before reading and checks UTF-8 byte size for D1', async () => {
	const { db, token } = await setupUser();
	const oversized = new Request('https://builder.cdr.xyz/api/vault', {
		method: 'PUT',
		headers: {
			authorization: `Bearer ${token}`,
			'content-type': 'application/json',
			'content-length': String(40_000_000),
		},
		body: JSON.stringify({ document: { version: 1, exportedAt: 1, items: [] } }),
	});
	const res413 = await handleVault(oversized, new URL(oversized.url), { DB: d1(db) });
	assert.equal(res413?.status, 413);

	// 700,000 CJK chars = 700,000 UTF-16 code units (< 1.8M) but ~2.1 MB in UTF-8 (> MAX_D1_DOC).
	const bigUtf8 = '漢'.repeat(700_000);
	const utf8Req = putReq(token, {
		version: 1,
		exportedAt: 10,
		items: [{ id: 'n1', kind: 'note', text: bigUtf8, createdAt: 10, updatedAt: 10 }],
	});
	const resUtf8 = await handleVault(utf8Req, new URL(utf8Req.url), { DB: d1(db) });
	assert.equal(resUtf8?.status, 413);
});

test('vault rate limits export 3600 GET / 2400 PUT ceilings and return 429 with retry-after and sync-busy message', async () => {
	assert.equal(VAULT_GET_MAX, 3600);
	assert.equal(VAULT_PUT_MAX, 2400);

	const { db, token } = await setupUser();
	const { vault } = fakeR2();
	const env = { DB: d1(db), VAULT: vault };

	// Seed count at VAULT_PUT_MAX - 1: one more PUT still succeeds.
	db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES (?, ?, datetime('now'))").run(
		'vault-put:u1',
		VAULT_PUT_MAX - 1,
	);
	const okReq = putReq(token, {
		version: 1,
		exportedAt: 10,
		items: [{ id: 't1', kind: 'todo', text: 'under cap', createdAt: 10, updatedAt: 10 }],
	});
	const okRes = await handleVault(okReq, new URL(okReq.url), env);
	assert.ok(okRes);
	assert.equal(okRes.status, 200);

	// Seed count at VAULT_PUT_MAX: the next PUT is rejected with 429 + retry-after + friendly message.
	db.prepare("UPDATE rate_limits SET count = ?, window_start = datetime('now') WHERE key = ?").run(
		VAULT_PUT_MAX,
		'vault-put:u1',
	);
	const limitedReq = putReq(token, {
		version: 1,
		exportedAt: 20,
		items: [{ id: 't2', kind: 'todo', text: 'over cap', createdAt: 20, updatedAt: 20 }],
	});
	const limitedRes = await handleVault(limitedReq, new URL(limitedReq.url), env);
	assert.ok(limitedRes);
	assert.equal(limitedRes.status, 429);
	const retryAfter = Number(limitedRes.headers.get('retry-after'));
	assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 3600, `unexpected retry-after: ${retryAfter}`);
	const body = (await limitedRes.json()) as { error: string };
	assert.equal(body.error, 'Sync is busy. It will retry.');

	// Vault GET ceiling also returns 429 + retry-after + friendly message past VAULT_GET_MAX.
	db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES (?, ?, datetime('now'))").run(
		'vault-get:u1',
		VAULT_GET_MAX,
	);
	const getReq = new Request('https://builder.cdr.xyz/api/vault', {
		method: 'GET',
		headers: { authorization: `Bearer ${token}` },
	});
	const limitedGet = await handleVault(getReq, new URL(getReq.url), env);
	assert.ok(limitedGet);
	assert.equal(limitedGet.status, 429);
	const getRetryAfter = Number(limitedGet.headers.get('retry-after'));
	assert.ok(Number.isInteger(getRetryAfter) && getRetryAfter >= 1 && getRetryAfter <= 3600);
	const getBody = (await limitedGet.json()) as { error: string };
	assert.equal(getBody.error, 'Sync is busy. It will retry.');
});
