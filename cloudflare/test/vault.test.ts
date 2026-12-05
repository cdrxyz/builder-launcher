import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleVault, r2Key } from '../src/vault.ts';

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

test('putVault retries on R2 ETag conflict and preserves concurrent changes', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('u1', 'a@b.co', 'x');
	const token = 'session-tok';
	db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
		await sha256Hex(token),
		'u1',
	);

	const store = new Map<string, { body: string; etag: string }>();
	const key = r2Key('u1');
	const initial = { version: 1, exportedAt: 10, items: [{ id: 't1', kind: 'todo', text: 'first', createdAt: 10, updatedAt: 10 }] };
	store.set(key, { body: JSON.stringify(initial), etag: 'e1' });
	db.prepare("INSERT INTO vaults (user_id, revision, document, updated_at) VALUES ('u1', 1, '{}', datetime('now'))").run();

	let injectedConflict = false;
	const vault = {
		async get(k: string) {
			const row = store.get(k);
			if (!row) return null;
			return { httpEtag: row.etag, etag: row.etag, async text() { return row.body; } };
		},
		async put(k: string, body: string, opts?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } }) {
			if (!injectedConflict) {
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
			}
			const current = store.get(k);
			if (opts?.onlyIf?.etagMatches && current?.etag !== opts.onlyIf.etagMatches) return null;
			if (opts?.onlyIf?.etagDoesNotMatch === '*' && current) return null;
			const nextEtag = `e${store.size + Math.random()}`;
			store.set(k, { body, etag: nextEtag });
			return { httpEtag: nextEtag };
		},
	} as unknown as R2Bucket;

	const req = new Request('https://builder.cdr.xyz/api/vault', {
		method: 'PUT',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify({
			document: {
				version: 1,
				exportedAt: 25,
				items: [{ id: 't3', kind: 'todo', text: 'from web', createdAt: 25, updatedAt: 25 }],
			},
		}),
	});
	const res = await handleVault(req, new URL(req.url), { DB: d1(db), VAULT: vault });
	assert.ok(res);
	assert.equal(res.status, 200);
	const body = (await res.json()) as { revision: number; document: { items: { id: string }[] } };
	assert.equal(body.revision, 3);
	const ids = body.document.items.map((i) => i.id).sort();
	assert.deepEqual(ids, ['t1', 't2', 't3']);
});
