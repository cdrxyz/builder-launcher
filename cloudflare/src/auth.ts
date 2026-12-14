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
import { jsonError, readBoundedJson } from './safe.ts';

export type AuthEnv = { DB: D1Database; SIGNUP_CODE?: string };

const SESSION_DAYS = 30;
const REFRESH_DAYS = 400;
const COOKIE = 'bl_session';
const encoder = new TextEncoder();

type UserRow = { id: string; email: string; password_hash: string };

export type BatchOp = {
	stmt: D1PreparedStatement;
	kind?: 'first' | 'run';
};

export type BatchResult<T = Record<string, unknown>> = {
	first: T | null;
	changes: number;
};

export async function runBatch(db: D1Database, ops: BatchOp[]): Promise<BatchResult[]> {
	if (!ops.length) return [];
	if (typeof db.batch === 'function') {
		const results = await db.batch(ops.map((o) => o.stmt));
		return results.map((r) => ({
			first: (Array.isArray(r.results) && r.results.length > 0 ? r.results[0] : null) as Record<string, unknown> | null,
			changes: Number(r.meta?.changes ?? 0),
		}));
	}
	const out: BatchResult[] = [];
	for (const op of ops) {
		if (op.kind === 'run') {
			const res = await op.stmt.run();
			out.push({ first: null, changes: Number(res?.meta?.changes ?? 0) });
		} else {
			const row = await op.stmt.first<Record<string, unknown>>();
			out.push({ first: row ?? null, changes: 0 });
		}
	}
	return out;
}

export function currentUserStmt(db: D1Database, tokenHash: string): D1PreparedStatement {
	return db
		.prepare(
			`SELECT users.id AS id, users.email AS email
			 FROM sessions JOIN users ON users.id = sessions.user_id
			 WHERE sessions.token_hash = ? AND sessions.expires_at > datetime('now')`,
		)
		.bind(tokenHash);
}

export async function handleAuth(request: Request, url: URL, env: AuthEnv): Promise<Response | null> {
	if (url.pathname === '/api/auth/signup' && request.method === 'POST') return signup(request, env);
	if (url.pathname === '/api/waitlist' && request.method === 'POST') return joinWaitlist(request, env);
	if (url.pathname === '/api/auth/login' && request.method === 'POST') return login(request, env);
	if (url.pathname === '/api/auth/refresh' && request.method === 'POST') return refresh(request, env);
	if (url.pathname === '/api/auth/logout' && request.method === 'POST') return logout(request, env);
	if (url.pathname === '/api/auth/me' && request.method === 'GET') return me(request, env);
	return null;
}

export async function currentUser(request: Request, env: AuthEnv): Promise<{ id: string; email: string } | null> {
	const token = sessionToken(request);
	if (!token) return null;
	const hash = await sha256Hex(token);
	const row = await currentUserStmt(env.DB, hash).first<{ id: string; email: string }>();
	return row || null;
}

function signupClosed(): Response {
	return jsonError('Join the waitlist.', 403);
}

function constantTimeEqualString(a: string, b: string): boolean {
	const ba = encoder.encode(a);
	const bb = encoder.encode(b);
	const len = Math.max(ba.length, bb.length);
	let diff = ba.length ^ bb.length;
	for (let i = 0; i < len; i++) {
		diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
	}
	return diff === 0;
}

export function signupCodeOpens(code: string, expected: string | undefined): boolean {
	const want = String(expected || '').trim().toLowerCase();
	if (!want) return false;
	const got = String(code || '').trim().toLowerCase();
	if (!got) return false;
	return constantTimeEqualString(got, want);
}

async function signup(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `signup:${clientIp(request)}`, 10, 60 * 60);
	if (limited) return limited;
	const parsed = await readBoundedJson<Record<string, unknown>>(request, 16_384);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'JSON body required', parsed.status);
	const raw = parsed.value;
	if (!signupCodeOpens(String(raw.code || ''), env.SIGNUP_CODE)) return signupClosed();
	const email = normalizeEmail(String(raw.email || ''));
	const password = String(raw.password || '');
	if (!isValidEmail(email)) return jsonError('Enter a valid email');
	if (!isValidPassword(password)) return jsonError('Password must be 8–128 characters');
	const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>();
	if (existing) return jsonError('That email already has an account. Sign in.', 409);
	const id = randomToken(16);
	try {
		await env.DB.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)')
			.bind(id, email, await hashPassword(password))
			.run();
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (/UNIQUE/i.test(msg)) return jsonError('That email already has an account. Sign in.', 409);
		throw err;
	}
	return issueSession(env, { id, email }, request, 'auth.signup');
}

async function joinWaitlist(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `waitlist:${clientIp(request)}`, 10, 60 * 60);
	if (limited) return limited;
	const parsed = await readBoundedJson<{ email?: string }>(request, 4_096);
	if (!parsed.ok && parsed.status === 413) return jsonError('Request too large', 413);
	const body = parsed.ok ? parsed.value : null;
	const email = normalizeEmail(String(body?.email || ''));
	if (!isValidEmail(email)) return jsonError('Enter an email address.');
	await runBatch(env.DB, [
		{ stmt: env.DB.prepare('INSERT INTO waitlist (email) VALUES (?) ON CONFLICT(email) DO NOTHING').bind(email), kind: 'run' },
		{ stmt: auditStmt(env.DB, { actorId: '', action: 'waitlist.join', ip: clientIp(request) }), kind: 'run' },
	]);
	return jsonOk({ ok: true });
}

async function login(request: Request, env: AuthEnv): Promise<Response> {
	const ip = clientIp(request);
	const ipSpec: RateLimitSpec = { key: `login:${ip}`, max: 20, windowSec: 15 * 60 };
	const ipCached = checkRateLimitCooldown(env.DB, ipSpec);
	if (ipCached) return ipCached;
	const body = await readAuthBody(request);
	if (body instanceof Response) {
		const limited = await rateLimit(env.DB, ipSpec.key, ipSpec.max, ipSpec.windowSec);
		return limited || body;
	}
	const emailSpec: RateLimitSpec = { key: `login-email:${body.email}`, max: 10, windowSec: 15 * 60 };
	const emailCached = checkRateLimitCooldown(env.DB, emailSpec);
	if (emailCached) return emailCached;

	const now = Date.now();
	const batchRes = await runBatch(env.DB, [
		{ stmt: rateLimitStmt(env.DB, ipSpec), kind: 'first' },
		{ stmt: rateLimitStmt(env.DB, emailSpec), kind: 'first' },
		{ stmt: env.DB.prepare('SELECT id, email, password_hash FROM users WHERE email = ?').bind(body.email), kind: 'first' },
	]);
	const ipLimited = evalRateLimitRow(env.DB, ipSpec, batchRes[0]?.first as RateLimitRow | null, now);
	if (ipLimited) return ipLimited;
	const emailLimited = evalRateLimitRow(env.DB, emailSpec, batchRes[1]?.first as RateLimitRow | null, now);
	if (emailLimited) return emailLimited;
	const user = batchRes[2]?.first as UserRow | null;
	const ok = await verifyPassword(body.password, user?.password_hash || DUMMY_HASH);
	if (!user || !ok) {
		await writeAudit(env.DB, { actorId: user?.id || '', action: 'auth.login_failed', ip });
		return jsonError('Email or password is wrong', 401);
	}
	return issueSession(env, user, request, 'auth.login');
}

async function logout(request: Request, env: AuthEnv): Promise<Response> {
	const limited = await rateLimit(env.DB, `logout:${clientIp(request) || 'anon'}`, 30, 15 * 60);
	if (limited) return limited;
	const token = sessionToken(request);
	const parsed = await readBoundedJson<{ refreshToken?: string }>(request, 16_384);
	const raw = parsed.ok ? parsed.value : null;
	const refreshToken = String(raw?.refreshToken || '');
	const [sessionHash, refreshHash] = await Promise.all([
		token ? sha256Hex(token) : Promise.resolve(''),
		refreshToken ? sha256Hex(refreshToken) : Promise.resolve(''),
	]);
	const ops: BatchOp[] = [];
	if (sessionHash) {
		ops.push({ stmt: env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(sessionHash), kind: 'run' });
	}
	if (refreshHash) {
		ops.push({ stmt: env.DB.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').bind(refreshHash), kind: 'run' });
	}
	if (ops.length) await runBatch(env.DB, ops);
	const res = jsonOk({ ok: true });
	res.headers.append('Set-Cookie', clearCookie(request));
	return res;
}

async function refresh(request: Request, env: AuthEnv): Promise<Response> {
	const ip = clientIp(request);
	const ipSpec: RateLimitSpec = { key: `refresh:${ip}`, max: 30, windowSec: 15 * 60 };
	const cached = checkRateLimitCooldown(env.DB, ipSpec);
	if (cached) return cached;
	const parsed = await readBoundedJson<{ refreshToken?: string }>(request, 16_384);
	if (!parsed.ok && parsed.status === 413) {
		const limited = await rateLimit(env.DB, ipSpec.key, ipSpec.max, ipSpec.windowSec);
		return limited || jsonError('Request too large', 413);
	}
	const raw = parsed.ok ? parsed.value : null;
	const refreshToken = String(raw?.refreshToken || '');
	if (!refreshToken) {
		const limited = await rateLimit(env.DB, ipSpec.key, ipSpec.max, ipSpec.windowSec);
		return limited || jsonError('Not signed in', 401);
	}
	const hash = await sha256Hex(refreshToken);
	const now = Date.now();
	const preRes = await runBatch(env.DB, [
		{ stmt: rateLimitStmt(env.DB, ipSpec), kind: 'first' },
		{
			stmt: env.DB
				.prepare(
					`SELECT users.id AS id, users.email AS email
					 FROM refresh_tokens JOIN users ON users.id = refresh_tokens.user_id
					 WHERE refresh_tokens.token_hash = ? AND refresh_tokens.expires_at > datetime('now')`,
				)
				.bind(hash),
			kind: 'first',
		},
	]);
	const limited = evalRateLimitRow(env.DB, ipSpec, preRes[0]?.first as RateLimitRow | null, now);
	if (limited) return limited;
	const user = preRes[1]?.first as { id: string; email: string } | null;
	if (!user) return jsonError('Not signed in', 401);
	const consumed = await env.DB.prepare(
		"DELETE FROM refresh_tokens WHERE token_hash = ? AND expires_at > datetime('now')",
	)
		.bind(hash)
		.run();
	if (Number(consumed?.meta?.changes ?? 0) !== 1) return jsonError('Not signed in', 401);
	return issueSession(env, user, request, 'auth.refresh');
}

export async function cleanupDatabase(db: D1Database): Promise<void> {
	try {
		await runBatch(db, [
			{ stmt: db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").bind(), kind: 'run' },
			{ stmt: db.prepare("DELETE FROM refresh_tokens WHERE expires_at <= datetime('now')").bind(), kind: 'run' },
			{ stmt: db.prepare("DELETE FROM rate_limits WHERE window_start <= datetime('now', '-24 hours')").bind(), kind: 'run' },
			{ stmt: db.prepare("DELETE FROM audit_log WHERE created_at <= datetime('now', '-90 days')").bind(), kind: 'run' },
		]);
	} catch (err) {
		console.error('db cleanup failed', err);
	}
}

async function me(request: Request, env: AuthEnv): Promise<Response> {
	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);
	const limited = await rateLimit(env.DB, `auth-me:${user.id}`, 120, 60 * 60);
	if (limited) return limited;
	return jsonOk({ ok: true, email: user.email });
}

async function issueSession(
	env: AuthEnv,
	user: { id: string; email: string },
	request: Request,
	auditAction?: string,
): Promise<Response> {
	const refreshToken = randomToken(32);
	const token = randomToken(32);
	const [refreshHash, tokenHash] = await Promise.all([sha256Hex(refreshToken), sha256Hex(token)]);
	const ops: BatchOp[] = [
		{ stmt: env.DB.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").bind(), kind: 'run' },
		{ stmt: env.DB.prepare("DELETE FROM refresh_tokens WHERE expires_at <= datetime('now')").bind(), kind: 'run' },
		{
			stmt: env.DB
				.prepare("INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
				.bind(refreshHash, user.id, `+${REFRESH_DAYS} days`),
			kind: 'run',
		},
		{
			stmt: env.DB
				.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))")
				.bind(tokenHash, user.id, `+${SESSION_DAYS} days`),
			kind: 'run',
		},
	];
	if (auditAction) {
		ops.push({ stmt: auditStmt(env.DB, { actorId: user.id, action: auditAction, ip: clientIp(request) }), kind: 'run' });
	}
	await runBatch(env.DB, ops);
	const res = jsonOk({ ok: true, email: user.email, token, refreshToken });
	res.headers.append('Set-Cookie', sessionCookie(token, request));
	return res;
}

async function readAuthBody(request: Request): Promise<{ email: string; password: string } | Response> {
	const parsed = await readBoundedJson<Record<string, unknown>>(request, 16_384);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'JSON body required', parsed.status);
	const raw = parsed.value;
	const email = normalizeEmail(String(raw.email || ''));
	const password = String(raw.password || '');
	if (!isValidEmail(email)) return jsonError('Enter a valid email');
	if (!isValidPassword(password)) return jsonError('Password must be 8–128 characters');
	return { email, password };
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

const MAX_COOLDOWN_ENTRIES = 5_000;
const rateLimitCooldowns = new WeakMap<D1Database, Map<string, { resetAtMs: number; message: string }>>();

function cooldownMapFor(db: D1Database): Map<string, { resetAtMs: number; message: string }> {
	let map = rateLimitCooldowns.get(db);
	if (!map) {
		map = new Map();
		rateLimitCooldowns.set(db, map);
	}
	return map;
}

export type RateLimitSpec = {
	key: string;
	max: number;
	windowSec: number;
	message?: string;
};

export type RateLimitRow = { count: number; window_start: string };

export function checkRateLimitCooldown(db: D1Database, spec: RateLimitSpec, now = Date.now()): Response | null {
	const winSec = Math.max(1, Math.floor(spec.windowSec));
	const cooldowns = cooldownMapFor(db);
	const cached = cooldowns.get(spec.key);
	if (cached) {
		if (cached.resetAtMs > now) {
			const retryAfter = Math.max(1, Math.min(winSec, Math.ceil((cached.resetAtMs - now) / 1000)));
			return jsonError(spec.message || cached.message || DEFAULT_RATE_LIMIT_MESSAGE, 429, { 'retry-after': String(retryAfter) });
		}
		cooldowns.delete(spec.key);
	}
	return null;
}

export function rateLimitStmt(db: D1Database, spec: RateLimitSpec): D1PreparedStatement {
	const winSec = Math.max(1, Math.floor(spec.windowSec));
	const cutoff = `-${winSec} seconds`;
	return db
		.prepare(
			`INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, datetime('now'))
			 ON CONFLICT(key) DO UPDATE SET
			   count = CASE WHEN rate_limits.window_start <= datetime('now', ?) THEN 1 ELSE rate_limits.count + 1 END,
			   window_start = CASE WHEN rate_limits.window_start <= datetime('now', ?) THEN datetime('now') ELSE rate_limits.window_start END
			 RETURNING count, window_start`,
		)
		.bind(spec.key, cutoff, cutoff);
}

export function evalRateLimitRow(
	db: D1Database,
	spec: RateLimitSpec,
	row: RateLimitRow | null,
	now = Date.now(),
): Response | null {
	if (row && row.count > spec.max) {
		const winSec = Math.max(1, Math.floor(spec.windowSec));
		const startMs = parseSqliteUtcMs(row.window_start);
		const leftSec = Number.isFinite(startMs)
			? Math.ceil((startMs + winSec * 1000 - now) / 1000)
			: winSec;
		const retryAfter = Math.max(1, Math.min(winSec, leftSec));
		const cooldowns = cooldownMapFor(db);
		if (cooldowns.size >= MAX_COOLDOWN_ENTRIES) cooldowns.clear();
		cooldowns.set(spec.key, { resetAtMs: now + retryAfter * 1000, message: spec.message || DEFAULT_RATE_LIMIT_MESSAGE });
		return jsonError(spec.message || DEFAULT_RATE_LIMIT_MESSAGE, 429, { 'retry-after': String(retryAfter) });
	}
	return null;
}

export async function rateLimits(db: D1Database, specs: RateLimitSpec[]): Promise<Response | null> {
	if (!specs.length) return null;
	const now = Date.now();
	for (const spec of specs) {
		const cached = checkRateLimitCooldown(db, spec, now);
		if (cached) return cached;
	}
	if (specs.length === 1) {
		const spec = specs[0];
		const row = await rateLimitStmt(db, spec).first<RateLimitRow>();
		return evalRateLimitRow(db, spec, row, now);
	}
	const results = await runBatch(
		db,
		specs.map((spec) => ({ stmt: rateLimitStmt(db, spec), kind: 'first' as const })),
	);
	for (let i = 0; i < specs.length; i++) {
		const limited = evalRateLimitRow(db, specs[i], results[i]?.first as RateLimitRow | null, now);
		if (limited) return limited;
	}
	return null;
}

export async function rateLimit(
	db: D1Database,
	key: string,
	max: number,
	windowSec: number,
	message = DEFAULT_RATE_LIMIT_MESSAGE,
): Promise<Response | null> {
	return rateLimits(db, [{ key, max, windowSec, message }]);
}

export function auditStmt(
	db: D1Database,
	row: { actorId: string; action: string; ip: string },
): D1PreparedStatement {
	return db
		.prepare('INSERT INTO audit_log (id, actor_type, actor_id, action, ip) VALUES (?, ?, ?, ?, ?)')
		.bind(randomToken(12), 'user', row.actorId, row.action, row.ip);
}

export async function writeAudit(
	db: D1Database,
	row: { actorId: string; action: string; ip: string },
): Promise<void> {
	try {
		await auditStmt(db, row).run();
	} catch (err) {
		console.error('audit failed', err);
	}
}

export function clientIp(request: Request): string {
	const cf = (request.headers.get('CF-Connecting-IP') || '').trim();
	if (cf) return cf.slice(0, 64);
	const xff = (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim();
	return xff.slice(0, 64);
}
