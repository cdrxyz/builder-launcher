import {
	DUMMY_HASH,
	hashPassword,
	isValidEmail,
	isValidPassword,
	normalizeEmail,
	randomToken,
	sha256Hex,
	verifyPassword,
} from './crypto.ts';
import { jsonError } from './safe.ts';

export type AuthEnv = { DB: D1Database; SIGNUP_CODE?: string };

const SESSION_DAYS = 30;
const REFRESH_DAYS = 400;
const COOKIE = 'bl_session';

export const DEFAULT_KDF_ITERATIONS = 210_000;
const MIN_KDF_ITERATIONS = 100_000;
const MAX_KDF_ITERATIONS = 1_000_000;
const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_32 = /^[0-9a-f]{32}$/;
const BASE64_WRAPPED = /^[A-Za-z0-9+/=_-]{40,256}$/;

export type AuthUser = {
	id: string;
	email: string;
	authVersion: number;
	kdfSalt: string;
	kdfIterations: number;
	wrappedVaultKey: string;
	hasRecoveryKey: boolean;
};

type UserRow = {
	id: string;
	email: string;
	password_hash: string;
	auth_version?: number;
	kdf_salt?: string;
	kdf_iterations?: number;
	wrapped_vault_key?: string;
	recovery_auth_hash?: string;
	recovery_wrapped_key?: string;
};

function rowToAuthUser(row: {
	id: string;
	email: string;
	auth_version?: number;
	kdf_salt?: string;
	kdf_iterations?: number;
	wrapped_vault_key?: string;
	recovery_wrapped_key?: string;
}): AuthUser {
	return {
		id: row.id,
		email: row.email,
		authVersion: Number(row.auth_version || 1),
		kdfSalt: String(row.kdf_salt || ''),
		kdfIterations: Number(row.kdf_iterations || 0),
		wrappedVaultKey: String(row.wrapped_vault_key || ''),
		hasRecoveryKey: Boolean(row.recovery_wrapped_key),
	};
}

function authMetaFields(user: AuthUser): Record<string, unknown> {
	return {
		authVersion: user.authVersion,
		kdfSalt: user.kdfSalt,
		kdfIterations: user.kdfIterations,
		wrappedVaultKey: user.wrappedVaultKey,
		hasRecoveryKey: user.hasRecoveryKey,
	};
}

function isValidHex64(value: string): boolean {
	return HEX_64.test(value);
}

function isValidHex32(value: string): boolean {
	return HEX_32.test(value);
}

function isValidIterations(value: number): boolean {
	return Number.isInteger(value) && value >= MIN_KDF_ITERATIONS && value <= MAX_KDF_ITERATIONS;
}

function isValidWrappedKey(value: string): boolean {
	return BASE64_WRAPPED.test(value);
}

export async function handleAuth(request: Request, url: URL, env: AuthEnv): Promise<Response | null> {
	if (url.pathname === '/api/auth/params' && request.method === 'POST') return authParams(request, env);
	if (url.pathname === '/api/auth/signup' && request.method === 'POST') return signup(request, env);
	if (url.pathname === '/api/waitlist' && request.method === 'POST') return joinWaitlist(request, env);
	if (url.pathname === '/api/auth/login' && request.method === 'POST') return login(request, env);
	if (url.pathname === '/api/auth/refresh' && request.method === 'POST') return refresh(request, env);
	if (url.pathname === '/api/auth/logout' && request.method === 'POST') return logout(request, env);
	if (url.pathname === '/api/auth/me' && request.method === 'GET') return me(request, env);
	if (url.pathname === '/api/auth/upgrade' && request.method === 'POST') return upgradeAccount(request, env);
	if (url.pathname === '/api/auth/recovery-key' && request.method === 'POST') return saveRecoveryKey(request, env);
	if (url.pathname === '/api/auth/recover/params' && request.method === 'POST') return recoveryParams(request, env);
	if (url.pathname === '/api/auth/recover' && request.method === 'POST') return recoverAccount(request, env);
	return null;
}

export async function currentUser(request: Request, env: AuthEnv): Promise<AuthUser | null> {
	const token = sessionToken(request);
	if (!token) return null;
	const hash = await sha256Hex(token);
	const row = await env.DB.prepare(
		`SELECT users.id AS id, users.email AS email,
		        users.auth_version AS auth_version, users.kdf_salt AS kdf_salt,
		        users.kdf_iterations AS kdf_iterations, users.wrapped_vault_key AS wrapped_vault_key,
		        users.recovery_wrapped_key AS recovery_wrapped_key
		 FROM sessions JOIN users ON users.id = sessions.user_id
		 WHERE sessions.token_hash = ? AND sessions.expires_at > datetime('now')`,
	)
		.bind(hash)
		.first<{
			id: string;
			email: string;
			auth_version?: number;
			kdf_salt?: string;
			kdf_iterations?: number;
			wrapped_vault_key?: string;
			recovery_wrapped_key?: string;
		}>();
	return row ? rowToAuthUser(row) : null;
}

function signupClosed(): Response {
	return jsonError('Join the waitlist.', 403);
}

export const SIGNUP_CODE = 'timetobuild';

export function signupCodeOpens(code: string, expected: string | undefined = SIGNUP_CODE): boolean {
	const rawExpected = expected === undefined ? SIGNUP_CODE : expected;
	const want = String(rawExpected).trim().toLowerCase();
	if (!want) return false;
	return String(code || '').trim().toLowerCase() === want;
}

async function authParams(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `auth-params:${clientIp(request)}`, 60, 15 * 60);
	if (limited) return limited;
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const email = normalizeEmail(String(raw.email || ''));
	if (!isValidEmail(email)) return jsonError('Enter a valid email');
	const row = await env.DB.prepare(
		'SELECT auth_version, kdf_salt, kdf_iterations FROM users WHERE email = ?',
	)
		.bind(email)
		.first<{ auth_version?: number; kdf_salt?: string; kdf_iterations?: number }>();
	if (row && Number(row.auth_version || 1) === 1) {
		return jsonOk({ ok: true, authVersion: 1, kdfSalt: '', kdfIterations: 0 });
	}
	if (row && Number(row.auth_version || 1) >= 2 && row.kdf_salt && row.kdf_iterations) {
		return jsonOk({
			ok: true,
			authVersion: Number(row.auth_version),
			kdfSalt: String(row.kdf_salt),
			kdfIterations: Number(row.kdf_iterations),
		});
	}
	// Deterministic placeholder for unknown emails to prevent account enumeration.
	const placeholderSalt = (await sha256Hex(`bl-kdf-placeholder:v1:${email}`)).slice(0, 32);
	return jsonOk({
		ok: true,
		authVersion: 2,
		kdfSalt: placeholderSalt,
		kdfIterations: DEFAULT_KDF_ITERATIONS,
	});
}

async function signup(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `signup:${clientIp(request)}`, 10, 60 * 60);
	if (limited) return limited;
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	if (!signupCodeOpens(String(raw.code || ''), env.SIGNUP_CODE)) return signupClosed();
	const email = normalizeEmail(String(raw.email || ''));
	if (!isValidEmail(email)) return jsonError('Enter a valid email');

	const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>();
	if (existing) return jsonError('That email already has an account. Sign in.', 409);

	const id = randomToken(16);
	const requestedVersion = Number(raw.authVersion || (raw.authKey ? 2 : 1));

	if (requestedVersion === 2) {
		const authKey = String(raw.authKey || '').trim().toLowerCase();
		const kdfSalt = String(raw.kdfSalt || '').trim().toLowerCase();
		const kdfIterations = Number(raw.kdfIterations || 0);
		const wrappedVaultKey = String(raw.wrappedVaultKey || '').trim();
		const recoveryAuthKey = String(raw.recoveryAuthKey || '').trim().toLowerCase();
		const recoveryWrappedKey = String(raw.recoveryWrappedKey || '').trim();
		if (!isValidHex64(authKey)) return jsonError('Invalid authentication key');
		if (!isValidHex32(kdfSalt)) return jsonError('Invalid key derivation salt');
		if (!isValidIterations(kdfIterations)) return jsonError('Invalid key derivation iterations');
		if (!isValidWrappedKey(wrappedVaultKey)) return jsonError('Invalid wrapped vault key');
		if (recoveryAuthKey || recoveryWrappedKey) {
			if (!isValidHex64(recoveryAuthKey) || !isValidWrappedKey(recoveryWrappedKey)) {
				return jsonError('Invalid recovery key payload');
			}
		}
		const passwordHash = await hashPassword(authKey);
		const recoveryAuthHash = recoveryAuthKey ? await hashPassword(recoveryAuthKey) : '';
		try {
			await env.DB.prepare(
				`INSERT INTO users (id, email, password_hash, auth_version, kdf_salt, kdf_iterations, wrapped_vault_key, recovery_auth_hash, recovery_wrapped_key)
				 VALUES (?, ?, ?, 2, ?, ?, ?, ?, ?)`,
			)
				.bind(id, email, passwordHash, kdfSalt, kdfIterations, wrappedVaultKey, recoveryAuthHash, recoveryWrappedKey)
				.run();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (/UNIQUE/i.test(msg)) return jsonError('That email already has an account. Sign in.', 409);
			throw err;
		}
		await writeAudit(env.DB, { actorId: id, action: 'auth.signup', ip: clientIp(request) });
		return issueSession(
			env,
			{
				id,
				email,
				authVersion: 2,
				kdfSalt,
				kdfIterations,
				wrappedVaultKey,
				hasRecoveryKey: Boolean(recoveryWrappedKey),
			},
			request,
		);
	}

	const password = String(raw.password || '');
	if (!isValidPassword(password)) return jsonError('Password must be 8–128 characters');
	try {
		await env.DB.prepare('INSERT INTO users (id, email, password_hash, auth_version) VALUES (?, ?, ?, 1)')
			.bind(id, email, await hashPassword(password))
			.run();
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (/UNIQUE/i.test(msg)) return jsonError('That email already has an account. Sign in.', 409);
		throw err;
	}
	await writeAudit(env.DB, { actorId: id, action: 'auth.signup', ip: clientIp(request) });
	return issueSession(
		env,
		{
			id,
			email,
			authVersion: 1,
			kdfSalt: '',
			kdfIterations: 0,
			wrappedVaultKey: '',
			hasRecoveryKey: false,
		},
		request,
	);
}

async function joinWaitlist(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `waitlist:${clientIp(request)}`, 10, 60 * 60);
	if (limited) return limited;
	const body = (await request.json().catch(() => null)) as { email?: string } | null;
	const email = normalizeEmail(String(body?.email || ''));
	if (!isValidEmail(email)) return jsonError('Enter an email address.');
	await env.DB.prepare('INSERT INTO waitlist (email) VALUES (?) ON CONFLICT(email) DO NOTHING').bind(email).run();
	await writeAudit(env.DB, { actorId: '', action: 'waitlist.join', ip: clientIp(request) });
	return jsonOk({ ok: true });
}

async function login(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `login:${clientIp(request)}`, 20, 15 * 60);
	if (limited) return limited;
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const email = normalizeEmail(String(raw.email || ''));
	if (!isValidEmail(email)) return jsonError('Enter a valid email');
	const authKey = String(raw.authKey || '').trim().toLowerCase();
	const password = String(raw.password || '');
	if (!authKey && !isValidPassword(password)) {
		return jsonError('Password must be 8–128 characters');
	}
	if (authKey && !isValidHex64(authKey)) {
		return jsonError('Email or password is wrong', 401);
	}
	const emailLimited = await rateLimit(env.DB, `login-email:${email}`, 10, 15 * 60);
	if (emailLimited) return emailLimited;
	const user = await env.DB.prepare(
		`SELECT id, email, password_hash, auth_version, kdf_salt, kdf_iterations, wrapped_vault_key, recovery_wrapped_key
		 FROM users WHERE email = ?`,
	)
		.bind(email)
		.first<UserRow>();
	const userVersion = Number(user?.auth_version || 1);
	if (user && userVersion >= 2 && !authKey) {
		await verifyPassword(password || 'dummy', DUMMY_HASH);
		return jsonError('This account uses end-to-end encryption. Update Builder Launcher to sign in.', 409);
	}
	const secret = userVersion >= 2 ? authKey : password;
	const ok = Boolean(secret) && (await verifyPassword(secret || 'dummy', user?.password_hash || DUMMY_HASH));
	if (!user || !ok) {
		await writeAudit(env.DB, { actorId: user?.id || '', action: 'auth.login_failed', ip: clientIp(request) });
		return jsonError('Email or password is wrong', 401);
	}
	await writeAudit(env.DB, { actorId: user.id, action: 'auth.login', ip: clientIp(request) });
	return issueSession(env, rowToAuthUser(user), request);
}

async function upgradeAccount(request: Request, env: AuthEnv): Promise<Response> {
	const authed = await currentUser(request, env);
	if (!authed) return jsonError('Not signed in', 401);
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const user = await env.DB.prepare(
		'SELECT id, email, password_hash, auth_version, kdf_salt, kdf_iterations, wrapped_vault_key, recovery_wrapped_key FROM users WHERE id = ?',
	)
		.bind(authed.id)
		.first<UserRow>();
	if (!user) return jsonError('Not signed in', 401);
	if (Number(user.auth_version || 1) >= 2) {
		return jsonError('Account is already end-to-end encrypted.', 409);
	}
	const currentPassword = String(raw.currentPassword || '');
	if (!currentPassword || !(await verifyPassword(currentPassword, user.password_hash))) {
		return jsonError('Current password is wrong', 401);
	}
	const authKey = String(raw.authKey || '').trim().toLowerCase();
	const kdfSalt = String(raw.kdfSalt || '').trim().toLowerCase();
	const kdfIterations = Number(raw.kdfIterations || 0);
	const wrappedVaultKey = String(raw.wrappedVaultKey || '').trim();
	const recoveryAuthKey = String(raw.recoveryAuthKey || '').trim().toLowerCase();
	const recoveryWrappedKey = String(raw.recoveryWrappedKey || '').trim();
	if (!isValidHex64(authKey)) return jsonError('Invalid authentication key');
	if (!isValidHex32(kdfSalt)) return jsonError('Invalid key derivation salt');
	if (!isValidIterations(kdfIterations)) return jsonError('Invalid key derivation iterations');
	if (!isValidWrappedKey(wrappedVaultKey)) return jsonError('Invalid wrapped vault key');
	if (recoveryAuthKey || recoveryWrappedKey) {
		if (!isValidHex64(recoveryAuthKey) || !isValidWrappedKey(recoveryWrappedKey)) {
			return jsonError('Invalid recovery key payload');
		}
	}
	const nextHash = await hashPassword(authKey);
	const recoveryAuthHash = recoveryAuthKey ? await hashPassword(recoveryAuthKey) : '';
	const updated = await env.DB.prepare(
		`UPDATE users
		 SET password_hash = ?, auth_version = 2, kdf_salt = ?, kdf_iterations = ?,
		     wrapped_vault_key = ?, recovery_auth_hash = ?, recovery_wrapped_key = ?
		 WHERE id = ? AND auth_version = 1`,
	)
		.bind(nextHash, kdfSalt, kdfIterations, wrappedVaultKey, recoveryAuthHash, recoveryWrappedKey, user.id)
		.run();
	if (Number(updated?.meta?.changes ?? 0) !== 1) {
		return jsonError('Account was already upgraded.', 409);
	}
	await writeAudit(env.DB, { actorId: user.id, action: 'auth.upgrade_e2ee', ip: clientIp(request) });
	return jsonOk({
		ok: true,
		email: user.email,
		authVersion: 2,
		kdfSalt,
		kdfIterations,
		wrappedVaultKey,
		hasRecoveryKey: Boolean(recoveryWrappedKey),
	});
}

async function saveRecoveryKey(request: Request, env: AuthEnv): Promise<Response> {
	const authed = await currentUser(request, env);
	if (!authed) return jsonError('Not signed in', 401);
	if (authed.authVersion < 2) {
		return jsonError('Upgrade account to end-to-end encryption first.', 400);
	}
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const recoveryAuthKey = String(raw.recoveryAuthKey || '').trim().toLowerCase();
	const recoveryWrappedKey = String(raw.recoveryWrappedKey || '').trim();
	if (!isValidHex64(recoveryAuthKey) || !isValidWrappedKey(recoveryWrappedKey)) {
		return jsonError('Invalid recovery key payload');
	}
	const recoveryAuthHash = await hashPassword(recoveryAuthKey);
	await env.DB.prepare(
		'UPDATE users SET recovery_auth_hash = ?, recovery_wrapped_key = ? WHERE id = ?',
	)
		.bind(recoveryAuthHash, recoveryWrappedKey, authed.id)
		.run();
	await writeAudit(env.DB, { actorId: authed.id, action: 'auth.recovery_key_set', ip: clientIp(request) });
	return jsonOk({ ok: true, hasRecoveryKey: true });
}

async function recoveryParams(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `recover-params:${clientIp(request)}`, 15, 15 * 60);
	if (limited) return limited;
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const email = normalizeEmail(String(raw.email || ''));
	const recoveryAuthKey = String(raw.recoveryAuthKey || '').trim().toLowerCase();
	if (!isValidEmail(email) || !isValidHex64(recoveryAuthKey)) {
		return jsonError('Email or recovery key is wrong', 401);
	}
	const emailLimited = await rateLimit(env.DB, `recover-email:${email}`, 10, 15 * 60);
	if (emailLimited) return emailLimited;
	const user = await env.DB.prepare(
		'SELECT id, auth_version, recovery_auth_hash, recovery_wrapped_key FROM users WHERE email = ?',
	)
		.bind(email)
		.first<UserRow>();
	const ok = await verifyPassword(recoveryAuthKey, user?.recovery_auth_hash || DUMMY_HASH);
	if (!user || Number(user.auth_version || 1) < 2 || !user.recovery_wrapped_key || !ok) {
		await writeAudit(env.DB, { actorId: user?.id || '', action: 'auth.recover_failed', ip: clientIp(request) });
		return jsonError('Email or recovery key is wrong', 401);
	}
	return jsonOk({ ok: true, recoveryWrappedKey: user.recovery_wrapped_key });
}

async function recoverAccount(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `recover:${clientIp(request)}`, 10, 15 * 60);
	if (limited) return limited;
	let raw: Record<string, unknown>;
	try {
		raw = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required');
	}
	const email = normalizeEmail(String(raw.email || ''));
	const recoveryAuthKey = String(raw.recoveryAuthKey || '').trim().toLowerCase();
	const authKey = String(raw.authKey || '').trim().toLowerCase();
	const kdfSalt = String(raw.kdfSalt || '').trim().toLowerCase();
	const kdfIterations = Number(raw.kdfIterations || 0);
	const wrappedVaultKey = String(raw.wrappedVaultKey || '').trim();
	const newRecoveryAuthKey = String(raw.newRecoveryAuthKey || '').trim().toLowerCase();
	const newRecoveryWrappedKey = String(raw.newRecoveryWrappedKey || '').trim();
	if (!isValidEmail(email) || !isValidHex64(recoveryAuthKey)) {
		return jsonError('Email or recovery key is wrong', 401);
	}
	if (!isValidHex64(authKey) || !isValidHex32(kdfSalt) || !isValidIterations(kdfIterations) || !isValidWrappedKey(wrappedVaultKey)) {
		return jsonError('Invalid new password key payload');
	}
	if (newRecoveryAuthKey || newRecoveryWrappedKey) {
		if (!isValidHex64(newRecoveryAuthKey) || !isValidWrappedKey(newRecoveryWrappedKey)) {
			return jsonError('Invalid new recovery key payload');
		}
	}
	const emailLimited = await rateLimit(env.DB, `recover-email:${email}`, 10, 15 * 60);
	if (emailLimited) return emailLimited;
	const user = await env.DB.prepare(
		'SELECT id, email, auth_version, recovery_auth_hash, recovery_wrapped_key FROM users WHERE email = ?',
	)
		.bind(email)
		.first<UserRow>();
	const ok = await verifyPassword(recoveryAuthKey, user?.recovery_auth_hash || DUMMY_HASH);
	if (!user || Number(user.auth_version || 1) < 2 || !user.recovery_wrapped_key || !ok) {
		await writeAudit(env.DB, { actorId: user?.id || '', action: 'auth.recover_failed', ip: clientIp(request) });
		return jsonError('Email or recovery key is wrong', 401);
	}
	const nextHash = await hashPassword(authKey);
	const nextRecoveryAuthHash = newRecoveryAuthKey ? await hashPassword(newRecoveryAuthKey) : user.recovery_auth_hash || '';
	const nextRecoveryWrappedKey = newRecoveryWrappedKey || user.recovery_wrapped_key || '';
	await env.DB.prepare(
		`UPDATE users
		 SET password_hash = ?, kdf_salt = ?, kdf_iterations = ?, wrapped_vault_key = ?,
		     recovery_auth_hash = ?, recovery_wrapped_key = ?
		 WHERE id = ?`,
	)
		.bind(nextHash, kdfSalt, kdfIterations, wrappedVaultKey, nextRecoveryAuthHash, nextRecoveryWrappedKey, user.id)
		.run();
	// Revoke all old sessions and refresh tokens on password recovery.
	await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
	await env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').bind(user.id).run();
	await writeAudit(env.DB, { actorId: user.id, action: 'auth.recover', ip: clientIp(request) });
	return issueSession(
		env,
		{
			id: user.id,
			email: user.email,
			authVersion: 2,
			kdfSalt,
			kdfIterations,
			wrappedVaultKey,
			hasRecoveryKey: Boolean(nextRecoveryWrappedKey),
		},
		request,
	);
}

async function logout(request: Request, env: AuthEnv): Promise<Response> {
	const token = sessionToken(request);
	if (token) {
		const hash = await sha256Hex(token);
		await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
	}
	const raw = (await request.json().catch(() => null)) as { refreshToken?: string } | null;
	const refreshToken = String(raw?.refreshToken || '');
	if (refreshToken) {
		const hash = await sha256Hex(refreshToken);
		await env.DB.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').bind(hash).run();
	}
	const res = jsonOk({ ok: true });
	res.headers.append('Set-Cookie', clearCookie(request));
	return res;
}

async function refresh(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `refresh:${clientIp(request)}`, 30, 15 * 60);
	if (limited) return limited;
	const raw = (await request.json().catch(() => null)) as { refreshToken?: string } | null;
	const refreshToken = String(raw?.refreshToken || '');
	if (!refreshToken) return jsonError('Not signed in', 401);
	const hash = await sha256Hex(refreshToken);
	const row = await env.DB.prepare(
		`SELECT users.id AS id, users.email AS email,
		        users.auth_version AS auth_version, users.kdf_salt AS kdf_salt,
		        users.kdf_iterations AS kdf_iterations, users.wrapped_vault_key AS wrapped_vault_key,
		        users.recovery_wrapped_key AS recovery_wrapped_key
		 FROM refresh_tokens JOIN users ON users.id = refresh_tokens.user_id
		 WHERE refresh_tokens.token_hash = ? AND refresh_tokens.expires_at > datetime('now')`,
	)
		.bind(hash)
		.first<{
			id: string;
			email: string;
			auth_version?: number;
			kdf_salt?: string;
			kdf_iterations?: number;
			wrapped_vault_key?: string;
			recovery_wrapped_key?: string;
		}>();
	if (!row) return jsonError('Not signed in', 401);
	const user = rowToAuthUser(row);
	const consumed = await env.DB.prepare(
		"DELETE FROM refresh_tokens WHERE token_hash = ? AND expires_at > datetime('now')",
	)
		.bind(hash)
		.run();
	if (Number(consumed?.meta?.changes ?? 0) !== 1) return jsonError('Not signed in', 401);
	const nextRefresh = randomToken(32);
	const nextRefreshHash = await sha256Hex(nextRefresh);
	await env.DB.prepare("INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
		.bind(nextRefreshHash, user.id, `+${REFRESH_DAYS} days`)
		.run();
	await pruneExpiredTokens(env.DB);
	await writeAudit(env.DB, { actorId: user.id, action: 'auth.refresh', ip: clientIp(request) });
	return issueAccess(env, user, request, nextRefresh);
}

export async function cleanupDatabase(db: D1Database): Promise<void> {
	try {
		await db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").bind().run();
		await db.prepare("DELETE FROM refresh_tokens WHERE expires_at <= datetime('now')").bind().run();
		await db.prepare("DELETE FROM rate_limits WHERE window_start <= datetime('now', '-24 hours')").bind().run();
		await db.prepare("DELETE FROM audit_log WHERE created_at <= datetime('now', '-90 days')").bind().run();
	} catch (err) {
		console.error('db cleanup failed', err);
	}
}

async function pruneExpiredTokens(db: D1Database): Promise<void> {
	try {
		await db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").bind().run();
		await db.prepare("DELETE FROM refresh_tokens WHERE expires_at <= datetime('now')").bind().run();
	} catch {
		// Best-effort housekeeping.
	}
}

async function me(request: Request, env: AuthEnv): Promise<Response> {
	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);
	return jsonOk({ ok: true, email: user.email, ...authMetaFields(user) });
}

async function issueSession(env: AuthEnv, user: AuthUser, request: Request): Promise<Response> {
	await pruneExpiredTokens(env.DB);
	const refreshToken = randomToken(32);
	const refreshHash = await sha256Hex(refreshToken);
	await env.DB.prepare("INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
		.bind(refreshHash, user.id, `+${REFRESH_DAYS} days`)
		.run();
	return issueAccess(env, user, request, refreshToken);
}

async function issueAccess(
	env: AuthEnv,
	user: AuthUser,
	request: Request,
	refreshToken: string,
): Promise<Response> {
	const token = randomToken(32);
	const hash = await sha256Hex(token);
	await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
		.bind(hash, user.id, `+${SESSION_DAYS} days`)
		.run();
	const res = jsonOk({
		ok: true,
		email: user.email,
		token,
		refreshToken,
		...authMetaFields(user),
	});
	res.headers.append('Set-Cookie', sessionCookie(token, request));
	return res;
}

export function sessionToken(request: Request): string {
	const auth = request.headers.get('Authorization') || '';
	if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
	const cookie = request.headers.get('Cookie') || '';
	for (const part of cookie.split(';')) {
		const [name, ...rest] = part.trim().split('=');
		if (name === COOKIE) return rest.join('=').trim();
	}
	return '';
}

function sessionCookie(token: string, request: Request): string {
	const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
	return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

function clearCookie(request: Request): string {
	const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
	return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function jsonOk(body: unknown): Response {
	return new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}

const DEFAULT_RATE_LIMIT_MESSAGE = 'Too many attempts. Try again later.';

function parseSqliteUtcMs(value: string | null | undefined): number {
	const raw = String(value || '').trim();
	if (!raw) return Number.NaN;
	if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) {
		return Date.parse(`${raw.replace(' ', 'T')}Z`);
	}
	return Date.parse(raw);
}

export async function rateLimit(
	db: D1Database,
	key: string,
	max: number,
	windowSec: number,
	message = DEFAULT_RATE_LIMIT_MESSAGE,
): Promise<Response | null> {
	const winSec = Math.max(1, Math.floor(windowSec));
	const cutoff = `-${winSec} seconds`;
	const row = await db
		.prepare(
			`INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, datetime('now'))
			 ON CONFLICT(key) DO UPDATE SET
			   count = CASE WHEN rate_limits.window_start <= datetime('now', ?) THEN 1 ELSE rate_limits.count + 1 END,
			   window_start = CASE WHEN rate_limits.window_start <= datetime('now', ?) THEN datetime('now') ELSE rate_limits.window_start END
			 RETURNING count, window_start`,
		)
		.bind(key, cutoff, cutoff)
		.first<{ count: number; window_start: string }>();
	if (row && row.count > max) {
		const startMs = parseSqliteUtcMs(row.window_start);
		const leftSec = Number.isFinite(startMs)
			? Math.ceil((startMs + winSec * 1000 - Date.now()) / 1000)
			: winSec;
		const retryAfter = Math.max(1, Math.min(winSec, leftSec));
		return jsonError(message || DEFAULT_RATE_LIMIT_MESSAGE, 429, { 'retry-after': String(retryAfter) });
	}
	return null;
}

export async function writeAudit(
	db: D1Database,
	row: { actorId: string; action: string; ip: string },
): Promise<void> {
	try {
		await db
			.prepare(
				'INSERT INTO audit_log (id, actor_type, actor_id, action, ip) VALUES (?, ?, ?, ?, ?)',
			)
			.bind(randomToken(12), 'user', row.actorId, row.action, row.ip)
			.run();
	} catch (err) {
		console.error('audit failed', err);
	}
}

export function clientIp(request: Request): string {
	return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '';
}
