/**
 * Zero-knowledge private vault encryption (BLV1 / BLW1).
 *
 * Byte-compatible across Web PWA, Android (VaultCrypto.kt),
 * Omarchy Linux desktop (vault_crypto.cpp), and iOS (VaultCrypto.swift).
 *
 * Key hierarchy:
 *   masterKey  = PBKDF2-HMAC-SHA256(passwordUtf8, salt16, iterations, 32)
 *   authKey    = hex(HMAC-SHA256(masterKey, "builder-launcher:auth:v1"))
 *   kek        = HMAC-SHA256(masterKey, "builder-launcher:kek:v1")
 *   vaultKey   = 32 random bytes (per-user DEK, never leaves client in plaintext)
 *   wrappedKey = base64("BLW1" || iv12 || AES-256-GCM(kek, iv12, vaultKey))
 *   ciphertext = base64("BLV1" || iv12 || AES-256-GCM(vaultKey, iv12, utf8Json))
 *
 * Recovery key (160-bit / 20 random bytes, 32 RFC4648 Base32 chars in 8x4 groups):
 *   recoveryAuthKey    = hex(HMAC-SHA256(recoveryBytes, "builder-launcher:recovery-auth:v1"))
 *   recoveryKek        = HMAC-SHA256(recoveryBytes, "builder-launcher:recovery-kek:v1")
 *   recoveryWrappedKey = base64("BLW1" || iv12 || AES-256-GCM(recoveryKek, iv12, vaultKey))
 */

export const VAULT_KDF_ITERATIONS = 210_000;
export const WRAP_MAGIC = 'BLW1';
export const VAULT_MAGIC = 'BLV1';

export const AUTH_DOMAIN = 'builder-launcher:auth:v1';
export const KEK_DOMAIN = 'builder-launcher:kek:v1';
export const RECOVERY_AUTH_DOMAIN = 'builder-launcher:recovery-auth:v1';
export const RECOVERY_KEK_DOMAIN = 'builder-launcher:recovery-kek:v1';

const IV_LEN = 12;
const KEY_LEN = 32;
const SALT_LEN = 16;
const RECOVERY_BYTES_LEN = 20;
const TAG_BITS = 128;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder();

export function bytesToHex(bytes) {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let out = '';
	for (let i = 0; i < arr.length; i++) {
		out += arr[i].toString(16).padStart(2, '0');
	}
	return out;
}

export function hexToBytes(hex) {
	const clean = String(hex || '').trim().toLowerCase();
	if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
		throw new Error('Invalid hex string');
	}
	const out = new Uint8Array(clean.length / 2);
	for (let i = 0; i < out.length; i++) {
		out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

export function bytesToBase64(bytes) {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
		return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
	}
	const chunk = 0x8000;
	const parts = [];
	for (let i = 0; i < arr.length; i += chunk) {
		const slice = arr.subarray(i, Math.min(i + chunk, arr.length));
		let str = '';
		for (let j = 0; j < slice.length; j++) str += String.fromCharCode(slice[j]);
		parts.push(str);
	}
	return btoa(parts.join(''));
}

export function base64ToBytes(b64) {
	const clean = String(b64 || '').trim();
	if (!clean) throw new Error('Empty base64 input');
	if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
		const buf = Buffer.from(clean, 'base64');
		return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
	}
	const bin = atob(clean);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

export function formatRecoveryKey(bytes) {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (arr.length !== RECOVERY_BYTES_LEN) {
		throw new Error('Recovery key must be 20 bytes');
	}
	let bits = 0;
	let value = 0;
	let raw = '';
	for (let i = 0; i < arr.length; i++) {
		value = (value << 8) | arr[i];
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			raw += BASE32_ALPHABET[(value >>> bits) & 31];
		}
	}
	const groups = [];
	for (let i = 0; i < raw.length; i += 4) groups.push(raw.slice(i, i + 4));
	return groups.join('-');
}

export function parseRecoveryKey(input) {
	const clean = String(input || '')
		.toUpperCase()
		.replace(/[\s-]+/g, '');
	if (clean.length !== 32) {
		throw new Error('Invalid recovery key format');
	}
	let bits = 0;
	let value = 0;
	const out = new Uint8Array(RECOVERY_BYTES_LEN);
	let pos = 0;
	for (let i = 0; i < clean.length; i++) {
		const idx = BASE32_ALPHABET.indexOf(clean[i]);
		if (idx < 0) throw new Error('Invalid recovery key character');
		value = (value << 5) | idx;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			out[pos++] = (value >>> bits) & 0xff;
		}
	}
	if (pos !== RECOVERY_BYTES_LEN) throw new Error('Invalid recovery key length');
	return out;
}

export function randomSaltHex() {
	return bytesToHex(crypto.getRandomValues(new Uint8Array(SALT_LEN)));
}

export function randomVaultKey() {
	return crypto.getRandomValues(new Uint8Array(KEY_LEN));
}

export function randomRecoveryBytes() {
	return crypto.getRandomValues(new Uint8Array(RECOVERY_BYTES_LEN));
}

async function hmacSha256(keyBytes, messageUtf8) {
	const key = await crypto.subtle.importKey(
		'raw',
		keyBytes,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	const sig = await crypto.subtle.sign('HMAC', key, utf8Enc.encode(messageUtf8));
	return new Uint8Array(sig);
}

export async function derivePasswordKeys(password, saltHex, iterations = VAULT_KDF_ITERATIONS) {
	if (!password) throw new Error('Password is required');
	const salt = hexToBytes(saltHex);
	if (salt.length !== SALT_LEN) throw new Error('Invalid salt length');
	const material = await crypto.subtle.importKey('raw', utf8Enc.encode(password), 'PBKDF2', false, [
		'deriveBits',
	]);
	const masterBits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
		material,
		KEY_LEN * 8,
	);
	const masterKey = new Uint8Array(masterBits);
	const authKeyBytes = await hmacSha256(masterKey, AUTH_DOMAIN);
	const kek = await hmacSha256(masterKey, KEK_DOMAIN);
	return {
		masterKey,
		authKey: bytesToHex(authKeyBytes),
		kek,
	};
}

export async function deriveRecoveryKeys(recoveryKeyText) {
	const recoveryBytes = parseRecoveryKey(recoveryKeyText);
	const recoveryAuthKey = bytesToHex(await hmacSha256(recoveryBytes, RECOVERY_AUTH_DOMAIN));
	const recoveryKek = await hmacSha256(recoveryBytes, RECOVERY_KEK_DOMAIN);
	return { recoveryBytes, recoveryAuthKey, recoveryKek };
}

async function aesGcmSeal(magic, plainBytes, keyBytes, iv) {
	if (keyBytes.length !== KEY_LEN) throw new Error('AES-256 key must be 32 bytes');
	const ivBytes = iv ? new Uint8Array(iv) : crypto.getRandomValues(new Uint8Array(IV_LEN));
	if (ivBytes.length !== IV_LEN) throw new Error('AES-GCM IV must be 12 bytes');
	const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
	const ct = new Uint8Array(
		await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivBytes, tagLength: TAG_BITS }, key, plainBytes),
	);
	const prefix = utf8Enc.encode(magic);
	const out = new Uint8Array(prefix.length + IV_LEN + ct.length);
	out.set(prefix, 0);
	out.set(ivBytes, prefix.length);
	out.set(ct, prefix.length + IV_LEN);
	return bytesToBase64(out);
}

async function aesGcmOpen(expectedMagic, encodedB64, keyBytes, wrongKeyMessage) {
	if (keyBytes.length !== KEY_LEN) throw new Error('AES-256 key must be 32 bytes');
	const bytes = base64ToBytes(encodedB64);
	const prefix = utf8Enc.encode(expectedMagic);
	if (bytes.length < prefix.length + IV_LEN + 16) {
		throw new Error('Invalid encrypted payload');
	}
	for (let i = 0; i < prefix.length; i++) {
		if (bytes[i] !== prefix[i]) throw new Error('Invalid encrypted payload format');
	}
	const iv = bytes.subarray(prefix.length, prefix.length + IV_LEN);
	const ct = bytes.subarray(prefix.length + IV_LEN);
	const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
	try {
		return new Uint8Array(
			await crypto.subtle.decrypt({ name: 'AES-GCM', iv, tagLength: TAG_BITS }, key, ct),
		);
	} catch {
		throw new Error(wrongKeyMessage);
	}
}

export async function wrapVaultKey(vaultKeyBytes, wrappingKeyBytes, iv) {
	const raw = vaultKeyBytes instanceof Uint8Array ? vaultKeyBytes : new Uint8Array(vaultKeyBytes);
	if (raw.length !== KEY_LEN) throw new Error('Vault key must be 32 bytes');
	return aesGcmSeal(WRAP_MAGIC, raw, wrappingKeyBytes, iv);
}

export async function unwrapVaultKey(wrappedB64, wrappingKeyBytes) {
	const plain = await aesGcmOpen(WRAP_MAGIC, wrappedB64, wrappingKeyBytes, 'Wrong password or recovery key');
	if (plain.length !== KEY_LEN) throw new Error('Invalid unwrapped vault key');
	return plain;
}

export async function encryptVaultText(plainText, vaultKeyBytes, iv) {
	return aesGcmSeal(VAULT_MAGIC, utf8Enc.encode(String(plainText)), vaultKeyBytes, iv);
}

export async function decryptVaultText(ciphertextB64, vaultKeyBytes) {
	const plain = await aesGcmOpen(
		VAULT_MAGIC,
		ciphertextB64,
		vaultKeyBytes,
		'Could not decrypt vault. Unlock with your password.',
	);
	return utf8Dec.decode(plain);
}

export async function encryptVaultJson(doc, vaultKeyBytes, iv) {
	return encryptVaultText(JSON.stringify(doc), vaultKeyBytes, iv);
}

export async function decryptVaultJson(ciphertextB64, vaultKeyBytes) {
	const text = await decryptVaultText(ciphertextB64, vaultKeyBytes);
	return JSON.parse(text);
}

export async function generateRecoveryBundle(vaultKeyBytes, recoveryBytes = randomRecoveryBytes(), iv) {
	const recoveryKey = formatRecoveryKey(recoveryBytes);
	const { recoveryAuthKey, recoveryKek } = await deriveRecoveryKeys(recoveryKey);
	const recoveryWrappedKey = await wrapVaultKey(vaultKeyBytes, recoveryKek, iv);
	return { recoveryKey, recoveryAuthKey, recoveryWrappedKey };
}
