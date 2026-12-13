import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleAuth, rateLimit, signupCodeOpens } from '../src/auth.ts';
import { hashPassword, isValidEmail, isValidPassword, verifyPassword } from '../src/crypto.ts';
import { canSubmitSignupCode } from '../../website/public/web/account.js';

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

test('signup is closed unless SIGNUP_CODE secret is set, and the waitlist stores an email', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const unsetEnv = { DB: d1(db) };
	const unsetBlocked = await handleAuth(
		jsonRequest('/api/auth/signup', { email: 'a@b.co', password: 'longenough', code: 'timetobuild' }),
		new URL('https://builder.cdr.xyz/api/auth/signup'),
		unsetEnv,
	);
	assert.equal(unsetBlocked?.status, 403);

	const env = { DB: d1(db), SIGNUP_CODE: 'invite-secret-2026' };
	const closed = await handleAuth(jsonRequest('/api/auth/signup', { email: 'a@b.co', password: 'longenough' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(closed);
	assert.equal(closed.status, 403);
	assert.match(String(await closed.text()), /waitlist/i);
	const wrong = await handleAuth(jsonRequest('/api/auth/signup', { email: 'a@b.co', password: 'longenough', code: 'nope' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(wrong);
	assert.equal(wrong.status, 403);
	assert.match(String(await wrong.text()), /waitlist/i);
	const opened = await handleAuth(jsonRequest('/api/auth/signup', { email: 'New@Example.com', password: 'longenough', code: 'Invite-Secret-2026' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
	assert.ok(opened);
	assert.equal(opened.status, 200);
	const session = await opened.json();
	assert.equal(session.email, 'new@example.com');
	assert.ok(session.token);
	const duplicate = await handleAuth(jsonRequest('/api/auth/signup', { email: 'new@example.com', password: 'longenough', code: 'invite-secret-2026' }), new URL('https://builder.cdr.xyz/api/auth/signup'), env);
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

test('refresh token rotation is atomic under concurrent reuse', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = { DB: d1(db) };
	const passwordHash = await hashPassword('longenough');
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('user-1', 'race@b.co', passwordHash);
	const created = await (
		await handleAuth(
			jsonRequest('/api/auth/login', { email: 'race@b.co', password: 'longenough' }),
			new URL('https://builder.cdr.xyz/api/auth/login'),
			env,
		)
	).json();
	const [r1, r2] = await Promise.all([
		handleAuth(jsonRequest('/api/auth/refresh', { refreshToken: created.refreshToken }), new URL('https://builder.cdr.xyz/api/auth/refresh'), env),
		handleAuth(jsonRequest('/api/auth/refresh', { refreshToken: created.refreshToken }), new URL('https://builder.cdr.xyz/api/auth/refresh'), env),
	]);
	const statuses = [r1.status, r2.status].sort((a, b) => a - b);
	assert.deepEqual(statuses, [200, 401]);
	const remaining = db.prepare('SELECT COUNT(*) AS n FROM refresh_tokens').get().n;
	assert.equal(remaining, 1);
});

test('unset or empty SIGNUP_CODE closes signup (fails closed)', async () => {
	assert.equal(signupCodeOpens('timetobuild', undefined), false);
	assert.equal(signupCodeOpens('timetobuild', ''), false);
	assert.equal(signupCodeOpens('timetobuild', '   '), false);
	assert.equal(signupCodeOpens('custom-invite', 'custom-invite'), true);
	assert.equal(signupCodeOpens(' CUSTOM-INVITE ', 'custom-invite'), true);
	assert.equal(signupCodeOpens('', 'custom-invite'), false);
	assert.equal(canSubmitSignupCode('custom-invite'), true);
	assert.equal(canSubmitSignupCode('   '), false);

	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = { DB: d1(db), SIGNUP_CODE: '' };
	const res = await handleAuth(
		jsonRequest('/api/auth/signup', { email: 'closed@example.com', password: 'longenough', code: 'timetobuild' }),
		new URL('https://builder.cdr.xyz/api/auth/signup'),
		env,
	);
	assert.equal(res.status, 403);
});

test('login enforces per-email rate limit across distinct IPs', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = { DB: d1(db) };
	const passwordHash = await hashPassword('longenough');
	db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('user-1', 'target@b.co', passwordHash);
	for (let i = 0; i < 10; i++) {
		const req = new Request('https://builder.cdr.xyz/api/auth/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'cf-connecting-ip': `203.0.113.${i + 1}` },
			body: JSON.stringify({ email: 'target@b.co', password: 'wrongpassword' }),
		});
		const res = await handleAuth(req, new URL(req.url), env);
		assert.equal(res.status, 401);
	}
	const blockedReq = new Request('https://builder.cdr.xyz/api/auth/login', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.99' },
		body: JSON.stringify({ email: 'target@b.co', password: 'longenough' }),
	});
	const blocked = await handleAuth(blockedReq, new URL(blockedReq.url), env);
	assert.equal(blocked.status, 429);
});

test('rateLimit blocks the call past max with retry-after >= 1 and keeps the default message', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const conn = d1(db);

	assert.equal(await rateLimit(conn, 'direct:bucket', 2, 120), null);
	assert.equal(await rateLimit(conn, 'direct:bucket', 2, 120), null);
	const blocked = await rateLimit(conn, 'direct:bucket', 2, 120);
	assert.ok(blocked);
	assert.equal(blocked.status, 429);
	const retryAfter = Number(blocked.headers.get('retry-after'));
	assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 120, `unexpected retry-after: ${retryAfter}`);
	const body = (await blocked.json()) as { error: string };
	assert.equal(body.error, 'Too many attempts. Try again later.');

	// Remaining seconds reflect elapsed window time and custom message overrides default.
	db.prepare("INSERT INTO rate_limits (key, count, window_start) VALUES (?, ?, datetime('now', '-50 seconds'))").run(
		'direct:custom',
		2,
	);
	const custom = await rateLimit(conn, 'direct:custom', 2, 60, 'Sync is busy. It will retry.');
	assert.ok(custom);
	assert.equal(custom.status, 429);
	const customRetry = Number(custom.headers.get('retry-after'));
	assert.ok(Number.isInteger(customRetry) && customRetry >= 1 && customRetry <= 15, `unexpected retry-after: ${customRetry}`);
	const customBody = (await custom.json()) as { error: string };
	assert.equal(customBody.error, 'Sync is busy. It will retry.');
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
							const info = db.prepare(sql).run(...args);
							return { success: true, meta: { changes: Number(info.changes ?? 0) } };
						},
					};
				},
			};
		},
	};
}
