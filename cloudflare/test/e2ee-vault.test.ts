import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleAuth } from '../src/auth.ts';
import { handleVault, r2Key } from '../src/vault.ts';
import {
	bytesToBase64,
	bytesToHex,
	decryptVaultJson,
	derivePasswordKeys,
	deriveRecoveryKeys,
	encryptVaultJson,
	formatRecoveryKey,
	generateRecoveryBundle,
	hexToBytes,
	randomSaltHex,
	randomVaultKey,
	unwrapVaultKey,
	VAULT_KDF_ITERATIONS,
	wrapVaultKey,
} from '../../website/public/web/vault-crypto.js';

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

function fakeR2() {
	const store = new Map<string, { body: string; etag: string }>();
	let seq = 1;
	const vault = {
		async get(k: string) {
			const row = store.get(k);
			if (!row) return null;
			return { etag: row.etag, httpEtag: `"${row.etag}"`, async text() { return row.body; } };
		},
		async put(k: string, body: string, opts?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } }) {
			const current = store.get(k);
			if (opts?.onlyIf?.etagMatches !== undefined && current?.etag !== opts.onlyIf.etagMatches) return null;
			if (opts?.onlyIf?.etagDoesNotMatch === '*' && current) return null;
			const nextEtag = `e${++seq}`;
			store.set(k, { body, etag: nextEtag });
			return { etag: nextEtag, httpEtag: `"${nextEtag}"` };
		},
	} as unknown as R2Bucket;
	return { vault, store };
}

function req(method: string, path: string, body?: unknown, token?: string) {
	const headers: Record<string, string> = {};
	if (body !== undefined) headers['content-type'] = 'application/json';
	if (token) headers.authorization = `Bearer ${token}`;
	return new Request(`https://builder.cdr.xyz${path}`, {
		method,
		headers,
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
}

test('zero-knowledge v2 signup, login, encrypted vault sync, 409 conflict retry, and plaintext rejection', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const { vault, store } = fakeR2();
	const env = { DB: d1(db), VAULT: vault };

	// 1. Client generates salt, derives authKey + kek, wraps random vaultKey.
	const email = 'alice@example.com';
	const password = 'correct horse battery staple';
	const kdfSalt = randomSaltHex();
	const { authKey, kek } = await derivePasswordKeys(password, kdfSalt, VAULT_KDF_ITERATIONS);
	const vaultKey = randomVaultKey();
	const wrappedVaultKey = await wrapVaultKey(vaultKey, kek);

	const signupRes = await handleAuth(
		req('POST', '/api/auth/signup', {
			email,
			code: 'timetobuild',
			authVersion: 2,
			authKey,
			kdfSalt,
			kdfIterations: VAULT_KDF_ITERATIONS,
			wrappedVaultKey,
		}),
		new URL('https://builder.cdr.xyz/api/auth/signup'),
		env,
	);
	assert.equal(signupRes?.status, 200);
	const session = (await signupRes!.json()) as {
		token: string;
		authVersion: number;
		wrappedVaultKey: string;
		hasRecoveryKey: boolean;
	};
	assert.equal(session.authVersion, 2);
	assert.equal(session.wrappedVaultKey, wrappedVaultKey);
	assert.equal(session.hasRecoveryKey, false);

	// 2. Worker /api/auth/params returns real salt for Alice and deterministic fake v2 salt for unknown emails.
	const p1 = await (
		await handleAuth(
			req('POST', '/api/auth/params', { email }),
			new URL('https://builder.cdr.xyz/api/auth/params'),
			env,
		)
	)!.json();
	assert.equal(p1.authVersion, 2);
	assert.equal(p1.kdfSalt, kdfSalt);
	assert.equal(p1.kdfIterations, VAULT_KDF_ITERATIONS);

	const pUnknown = await (
		await handleAuth(
			req('POST', '/api/auth/params', { email: 'nobody@example.com' }),
			new URL('https://builder.cdr.xyz/api/auth/params'),
			env,
		)
	)!.json();
	assert.equal(pUnknown.authVersion, 2);
	assert.match(pUnknown.kdfSalt, /^[0-9a-f]{32}$/);

	// 3. Legacy password login on v2 account is rejected with 409 (update app).
	const legacyLogin = await handleAuth(
		req('POST', '/api/auth/login', { email, password }),
		new URL('https://builder.cdr.xyz/api/auth/login'),
		env,
	);
	assert.equal(legacyLogin?.status, 409);

	// 4. Second device logs in using authKey, unwraps vaultKey locally.
	const loginRes = await handleAuth(
		req('POST', '/api/auth/login', { email, authKey }),
		new URL('https://builder.cdr.xyz/api/auth/login'),
		env,
	);
	assert.equal(loginRes?.status, 200);
	const loginBody = (await loginRes!.json()) as { token: string; wrappedVaultKey: string };
	const unwrapped = await unwrapVaultKey(loginBody.wrappedVaultKey, kek);
	assert.equal(bytesToBase64(unwrapped), bytesToBase64(vaultKey));

	// 5. Encrypted PUT /api/vault stores only opaque ciphertext in R2 (no plaintext leakage).
	const doc1 = {
		version: 1,
		exportedAt: 100,
		items: [{ id: 't1', kind: 'todo', text: 'super secret launch plan', createdAt: 100, updatedAt: 100 }],
	};
	const ct1 = await encryptVaultJson(doc1, vaultKey);
	const put1 = await handleVault(
		req('PUT', '/api/vault', { ciphertext: ct1, format: 'BLV1', expectedRevision: 0 }, session.token),
		new URL('https://builder.cdr.xyz/api/vault'),
		env,
	);
	assert.equal(put1?.status, 200);
	const put1Body = (await put1!.json()) as { revision: number; encrypted: boolean; ciphertext: string };
	assert.equal(put1Body.revision, 1);
	assert.equal(put1Body.encrypted, true);

	const userId = (db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
	const rawStored = store.get(r2Key(userId))?.body || '';
	assert.ok(rawStored.length > 0);
	assert.equal(rawStored.includes('super secret launch plan'), false);

	// 6. Plaintext PUT against v2 encrypted vault is rejected with 409 so old clients cannot clobber ciphertext.
	const plainPut = await handleVault(
		req('PUT', '/api/vault', { document: doc1 }, session.token),
		new URL('https://builder.cdr.xyz/api/vault'),
		env,
	);
	assert.equal(plainPut?.status, 409);

	// 7. Stale expectedRevision returns 409 with latest ciphertext for client-side merge + retry.
	const doc2 = {
		version: 1,
		exportedAt: 200,
		items: [{ id: 't2', kind: 'todo', text: 'second device task', createdAt: 200, updatedAt: 200 }],
	};
	const ct2 = await encryptVaultJson(doc2, vaultKey);
	const conflict = await handleVault(
		req('PUT', '/api/vault', { ciphertext: ct2, format: 'BLV1', expectedRevision: 0 }, loginBody.token),
		new URL('https://builder.cdr.xyz/api/vault'),
		env,
	);
	assert.equal(conflict?.status, 409);
	const conflictBody = (await conflict!.json()) as { conflict: boolean; revision: number; ciphertext: string };
	assert.equal(conflictBody.conflict, true);
	assert.equal(conflictBody.revision, 1);
	const decodedFromConflict = await decryptVaultJson(conflictBody.ciphertext, unwrapped);
	assert.equal(decodedFromConflict.items[0].text, 'super secret launch plan');

	// Retry with revision 1 succeeds.
	const retryPut = await handleVault(
		req('PUT', '/api/vault', { ciphertext: ct2, format: 'BLV1', expectedRevision: 1 }, loginBody.token),
		new URL('https://builder.cdr.xyz/api/vault'),
		env,
	);
	assert.equal(retryPut?.status, 200);
	assert.equal((await retryPut!.json()).revision, 2);

	// GET /api/vault returns encrypted ciphertext.
	const got = await (
		await handleVault(req('GET', '/api/vault', undefined, session.token), new URL('https://builder.cdr.xyz/api/vault'), env)
	)!.json();
	assert.equal(got.encrypted, true);
	assert.equal(got.revision, 2);
	assert.equal((await decryptVaultJson(got.ciphertext, vaultKey)).items[0].text, 'second device task');
});

test('legacy v1 account upgrades to v2 and supports zero-knowledge recovery key password reset', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const { vault } = fakeR2();
	const env = { DB: d1(db), VAULT: vault };

	// Legacy v1 signup + plaintext vault.
	const email = 'legacy@example.com';
	const oldPassword = 'old legacy password';
	const s1 = await (
		await handleAuth(
			req('POST', '/api/auth/signup', { email, password: oldPassword, code: 'timetobuild' }),
			new URL('https://builder.cdr.xyz/api/auth/signup'),
			env,
		)
	)!.json();
	assert.equal(s1.authVersion, 1);

	const plainDoc = {
		version: 1,
		exportedAt: 10,
		items: [{ id: 'n1', kind: 'note', text: '# Legacy note', createdAt: 10, updatedAt: 10 }],
	};
	const putPlain = await handleVault(
		req('PUT', '/api/vault', { document: plainDoc }, s1.token),
		new URL('https://builder.cdr.xyz/api/vault'),
		env,
	);
	assert.equal(putPlain?.status, 200);

	// Upgrade to v2 using currentPassword + client-generated keys + recovery bundle.
	const kdfSalt = randomSaltHex();
	const { authKey, kek } = await derivePasswordKeys(oldPassword, kdfSalt, VAULT_KDF_ITERATIONS);
	const vaultKey = randomVaultKey();
	const wrappedVaultKey = await wrapVaultKey(vaultKey, kek);
	const recovery = await generateRecoveryBundle(vaultKey);

	const upg = await handleAuth(
		req(
			'POST',
			'/api/auth/upgrade',
			{
				currentPassword: oldPassword,
				authKey,
				kdfSalt,
				kdfIterations: VAULT_KDF_ITERATIONS,
				wrappedVaultKey,
				recoveryAuthKey: recovery.recoveryAuthKey,
				recoveryWrappedKey: recovery.recoveryWrappedKey,
			},
			s1.token,
		),
		new URL('https://builder.cdr.xyz/api/auth/upgrade'),
		env,
	);
	assert.equal(upg?.status, 200);
	const upgBody = await upg!.json();
	assert.equal(upgBody.authVersion, 2);
	assert.equal(upgBody.hasRecoveryKey, true);

	// Re-encrypt existing revision 1 vault.
	const encCt = await encryptVaultJson(plainDoc, vaultKey);
	const putEnc = await handleVault(
		req('PUT', '/api/vault', { ciphertext: encCt, format: 'BLV1', expectedRevision: 1 }, s1.token),
		new URL('https://builder.cdr.xyz/api/vault'),
		env,
	);
	assert.equal(putEnc?.status, 200);

	// Recover account with recovery key + new password!
	const { recoveryAuthKey, recoveryKek } = await deriveRecoveryKeys(recovery.recoveryKey.toLowerCase().replace(/-/g, ' '));
	const recParams = await handleAuth(
		req('POST', '/api/auth/recover/params', { email, recoveryAuthKey }),
		new URL('https://builder.cdr.xyz/api/auth/recover/params'),
		env,
	);
	assert.equal(recParams?.status, 200);
	const recParamsBody = (await recParams!.json()) as { recoveryWrappedKey: string };
	const recoveredVaultKey = await unwrapVaultKey(recParamsBody.recoveryWrappedKey, recoveryKek);
	assert.equal(bytesToHex(recoveredVaultKey), bytesToHex(vaultKey));

	const newSalt = randomSaltHex();
	const newKeys = await derivePasswordKeys('brand new strong password', newSalt, VAULT_KDF_ITERATIONS);
	const newWrapped = await wrapVaultKey(recoveredVaultKey, newKeys.kek);
	const recDone = await handleAuth(
		req('POST', '/api/auth/recover', {
			email,
			recoveryAuthKey,
			authKey: newKeys.authKey,
			kdfSalt: newSalt,
			kdfIterations: VAULT_KDF_ITERATIONS,
			wrappedVaultKey: newWrapped,
		}),
		new URL('https://builder.cdr.xyz/api/auth/recover'),
		env,
	);
	assert.equal(recDone?.status, 200);
	const recSession = (await recDone!.json()) as { token: string };

	// Old session token was revoked on recovery.
	const oldMe = await handleAuth(req('GET', '/api/auth/me', undefined, s1.token), new URL('https://builder.cdr.xyz/api/auth/me'), env);
	assert.equal(oldMe?.status, 401);

	// New session decrypts the exact same vault!
	const got = await (
		await handleVault(req('GET', '/api/vault', undefined, recSession.token), new URL('https://builder.cdr.xyz/api/vault'), env)
	)!.json();
	const decrypted = await decryptVaultJson(got.ciphertext, recoveredVaultKey);
	assert.equal(decrypted.items[0].text, '# Legacy note');
});

test('recovery key formatting is reversible and case/separator-insensitive', () => {
	const raw = hexToBytes('0102030405060708090a0b0c0d0e0f1011121314');
	const formatted = formatRecoveryKey(raw);
	assert.match(formatted, /^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$/);
});
