import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleAuth } from '../src/auth.ts';
import { hashPassword, isValidEmail, isValidPassword, verifyPassword } from '../src/crypto.ts';

test('argon2id round trip', async () => {
	const stored = await hashPassword('correct horse');
	assert.equal(await verifyPassword('correct horse', stored), true);
	assert.equal(await verifyPassword('wrong', stored), false);
});

test('email and password bounds', () => {
	assert.equal(isValidEmail('a@b.co'), true);
	assert.equal(isValidEmail('nope'), false);
	assert.equal(isValidPassword('short'), false);
	assert.equal(isValidPassword('longenough'), true);
});

test('signup is closed and the waitlist stores an email', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = { DB: d1(db) };
	const closed = await handleAuth(jsonRequest('/api/auth/signup', { email: 'a@b.co', password: 'longenough' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(closed);
	assert.equal(closed.status, 403);
	assert.match(String(await closed.text()), /waitlist/i);
	const wrong = await handleAuth(jsonRequest('/api/auth/signup', { email: 'a@b.co', password: 'longenough', code: 'nope' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(wrong);
	assert.equal(wrong.status, 403);
	assert.match(String(await wrong.text()), /waitlist/i);
	const opened = await handleAuth(jsonRequest('/api/auth/signup', { email: 'New@Example.com', password: 'longenough', code: 'TimeToBuild' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(opened);
	assert.equal(opened.status, 200);
	const session = await opened.json();
	assert.equal(session.email, 'new@example.com');
	assert.ok(session.token);
	const duplicate = await handleAuth(jsonRequest('/api/auth/signup', { email: 'new@example.com', password: 'longenough', code: 'timetobuild' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(duplicate);
	assert.equal(duplicate.status, 409);
	const joined = await handleAuth(jsonRequest('/api/waitlist', { email: 'Wait@Example.com' }), new URL('https://builder.cdr.xyz/api/waitlist'), env);
	assert.equal(joined.status, 200);
	assert.equal(db.prepare('SELECT email FROM waitlist').get().email, 'wait@example.com');
	const again = await handleAuth(jsonRequest('/api/waitlist', { email: 'wait@example.com' }), new URL('https://builder.cdr.xyz/api/waitlist'), env);
	assert.equal(again.status, 200);
	assert.equal(db.prepare('SELECT COUNT(*) AS n FROM waitlist').get().n, 1);
});

test('a refresh token mints a new session after the access token expires', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = { DB: d1(db) };
	const passwordHash = await hashPassword('longenough');
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('user-1', 'a@b.co', passwordHash);
	const created = await (await handleAuth(jsonRequest('/api/auth/login', { email: 'a@b.co', password: 'longenough' }), new URL('https://builder.cdr.xyz/api/auth/login'), env)).json();
	assert.ok(created.token);
	assert.ok(created.refreshToken);
	assert.notEqual(created.refreshToken, created.token);
	db.prepare("UPDATE sessions SET expires_at = datetime('now', '-1 day')").run();
	const expired = await handleAuth(bearer('/api/auth/me', created.token), new URL('https://builder.cdr.xyz/api/auth/me'), env);
	assert.equal(expired.status, 401);
	const refreshed = await handleAuth(
		jsonRequest('/api/auth/refresh', { refreshToken: created.refreshToken }),
		new URL('https://builder.cdr.xyz/api/auth/refresh'),
		env,
	);
	assert.equal(refreshed.status, 200);
	const next = await refreshed.json();
	assert.ok(next.token);
	assert.notEqual(next.token, created.token);
	assert.ok(next.refreshToken);
	assert.notEqual(next.refreshToken, created.refreshToken);
	const reused = await handleAuth(
		jsonRequest('/api/auth/refresh', { refreshToken: created.refreshToken }),
		new URL('https://builder.cdr.xyz/api/auth/refresh'),
		env,
	);
	assert.equal(reused.status, 401);
	const me = await handleAuth(bearer('/api/auth/me', next.token), new URL('https://builder.cdr.xyz/api/auth/me'), env);
	assert.equal(me.status, 200);
	const expiredRows = db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE expires_at <= datetime('now')").get().n;
	assert.equal(expiredRows, 0);
	const dead = await handleAuth(
		jsonRequest('/api/auth/refresh', { refreshToken: 'not-a-token' }),
		new URL('https://builder.cdr.xyz/api/auth/refresh'),
		env,
	);
	assert.equal(dead.status, 401);
});

function jsonRequest(path, body) {
	return new Request(`https://builder.cdr.xyz${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
}

function bearer(path, token) {
	return new Request(`https://builder.cdr.xyz${path}`, { headers: { authorization: `Bearer ${token}` } });
}

function d1(db) {
	return {
		prepare(sql) {
			return {
				bind(...args) {
					return {
						async first() {
							return db.prepare(sql).get(...args) ?? null;
						},
						async run() {
							db.prepare(sql).run(...args);
							return { success: true };
						},
					};
				},
			};
		},
	};
}
