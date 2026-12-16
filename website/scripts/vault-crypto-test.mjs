import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
	bytesToHex,
	decryptVaultJson,
	decryptVaultText,
	derivePasswordKeys,
	deriveRecoveryKeys,
	encryptVaultJson,
	encryptVaultText,
	formatRecoveryKey,
	generateRecoveryBundle,
	hexToBytes,
	parseRecoveryKey,
	randomVaultKey,
	unwrapVaultKey,
	wrapVaultKey,
} from '../public/web/vault-crypto.js';
import { accountRecord, hideFromPasswordManagers } from '../public/web/account.js';

const vector = JSON.parse(
	readFileSync(new URL('../../omarchy/tests/fixtures/vault-crypto.json', import.meta.url), 'utf8'),
);

test('vault-crypto matches canonical cross-platform test vectors', async () => {
	const derived = await derivePasswordKeys(vector.password, vector.kdfSalt, vector.kdfIterations);
	assert.equal(bytesToHex(derived.masterKey), vector.masterKeyHex);
	assert.equal(derived.authKey, vector.authKeyHex);
	assert.equal(bytesToHex(derived.kek), vector.kekHex);

	const vaultKey = hexToBytes(vector.vaultKeyHex);
	const wrapped = await wrapVaultKey(vaultKey, derived.kek, hexToBytes(vector.wrapIvHex));
	assert.equal(wrapped, vector.wrappedVaultKey);
	assert.equal(bytesToHex(await unwrapVaultKey(wrapped, derived.kek)), vector.vaultKeyHex);

	const ct = await encryptVaultText(vector.plaintext, vaultKey, hexToBytes(vector.vaultIvHex));
	assert.equal(ct, vector.ciphertext);
	assert.equal(await decryptVaultText(ct, vaultKey), vector.plaintext);

	const rec = await generateRecoveryBundle(
		vaultKey,
		hexToBytes(vector.recoveryBytesHex),
		hexToBytes(vector.recoveryIvHex),
	);
	assert.equal(rec.recoveryKey, vector.recoveryKey);
	assert.equal(rec.recoveryAuthKey, vector.recoveryAuthKeyHex);
	assert.equal(rec.recoveryWrappedKey, vector.recoveryWrappedKey);

	const parsed = await deriveRecoveryKeys(vector.recoveryKey.toLowerCase().replace(/-/g, ' '));
	assert.equal(parsed.recoveryAuthKey, vector.recoveryAuthKeyHex);
	assert.equal(bytesToHex(await unwrapVaultKey(vector.recoveryWrappedKey, parsed.recoveryKek)), vector.vaultKeyHex);
});

test('vault-crypto rejects wrong keys and tampered ciphertext', async () => {
	const k1 = randomVaultKey();
	const k2 = randomVaultKey();
	const ct = await encryptVaultJson({ hello: 'world' }, k1);
	assert.deepEqual(await decryptVaultJson(ct, k1), { hello: 'world' });
	await assert.rejects(() => decryptVaultJson(ct, k2), /decrypt/i);
	const wrapped = await wrapVaultKey(k1, k2);
	await assert.rejects(() => unwrapVaultKey(wrapped, k1), /wrong password/i);
	assert.throws(() => parseRecoveryKey('not-valid'), /invalid recovery key/i);
	const raw = hexToBytes(vector.recoveryBytesHex);
	assert.equal(bytesToHex(parseRecoveryKey(formatRecoveryKey(raw))), vector.recoveryBytesHex);
});

test('accountRecord preserves E2EE fields and recoveryKey is hidden from password managers', () => {
	const rec = accountRecord({
		email: 'a@b.co',
		token: 'tok',
		refreshToken: 'ref',
		authVersion: 2,
		vaultKey: 'abc',
		hasRecoveryKey: true,
	});
	assert.equal(rec.authVersion, 2);
	assert.equal(rec.vaultKey, 'abc');
	assert.equal(rec.hasRecoveryKey, true);
	assert.equal(hideFromPasswordManagers('recoveryKey'), true);
});

test('E2EE opt-in upgrade gates confirm button until backup JSON is saved and recovery key is copied', async () => {
	const { readFileSync } = await import('node:fs');
	const ui = readFileSync(new URL('../public/web/settings-ui.js', import.meta.url), 'utf8');
	const app = readFileSync(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(ui, /confirmBtn\.disabled = !\(e2eeUpgrade\.backupSaved && e2eeUpgrade\.recoveryCopied\)/);
	assert.match(app, /if \(!upg\.backupSaved\)/);
	assert.match(app, /if \(!upg\.recoveryCopied\)/);
	assert.match(app, /recoveryAuthKey: upg\.recoveryAuthKey/);
	assert.match(app, /recoveryWrappedKey: upg\.recoveryWrappedKey/);
});
