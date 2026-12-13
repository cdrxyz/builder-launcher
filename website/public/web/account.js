export const SIGNUP_CODE = 'timetobuild';

export function signupCodeOpens(code) {
	return String(code || '').trim().toLowerCase() === SIGNUP_CODE;
}

export function canSubmitSignupCode(code) {
	return String(code || '').trim().length > 0;
}

export const OVERWRITE_WARNING =
	'S3 pull or signing into a different account will overwrite any local data on this device (todos, notes, chats, pins, stocks, podcasts, articles, alarms, and settings). Signing into the same account or from an anonymous device merges local data. OAuth tokens on this device stay unless the snapshot includes them. Continue?';

/** Vault and auth calls. Longer than RSS/Yahoo so a large snapshot can finish. */
export const API_TIMEOUT_MS = 20_000;

/** A multi-megabyte vault snapshot over cellular needs more than the API budget. */
export const VAULT_TIMEOUT_MS = 60_000;

export function confirmOverwriteLocal(ask = typeof window !== 'undefined' ? window.confirm.bind(window) : () => false) {
	return Boolean(ask(OVERWRITE_WARNING));
}

export function isAbortError(err) {
	const name = err?.name || '';
	return name === 'AbortError' || name === 'TimeoutError';
}

export const SYNC_BUSY_MESSAGE = 'Sync is busy. It will retry.';
const RATE_LIMIT_MESSAGE = 'Too many attempts. Try again later.';

/**
 * The status line never shows a raw browser exception. An abort is Safari's
 * way of saying a backgrounded fetch or IndexedDB transaction gave up; the
 * quiet sync retries it, so the line should say that instead of the
 * DOMException text.
 */
export function syncStatusFromError(err) {
	if (isAbortError(err)) return 'Interrupted. It will retry on its own.';
	const message = typeof err === 'string' ? err : err?.message;
	if (message === 'Not signed in') return 'Session expired. Sign in again.';
	if (err?.status === 429 || message === RATE_LIMIT_MESSAGE || message === SYNC_BUSY_MESSAGE) {
		return SYNC_BUSY_MESSAGE;
	}
	return message || String(err);
}

/** Login fields must look like a real account form so iCloud/Bitwarden/Google offer a fill. */
export function fieldAutocomplete(name, type, intent = 'login') {
	if (name === 'email' || type === 'email') return 'username';
	if (name === 'password') return intent === 'signup' ? 'new-password' : 'current-password';
	return 'off';
}

export function hideFromPasswordManagers(name) {
	return name === 'secretKey' || name === 'encryptionKey' || name === 'recoveryKey';
}

export function applyPasswordManagerAttrs(input, name, type, intent = 'login') {
	input.autocomplete = fieldAutocomplete(name, type, intent);
	if (name === 'email') input.id = 'builder-account-email';
	if (name === 'password') input.id = 'builder-account-password';
	if (hideFromPasswordManagers(name)) {
		input.setAttribute('data-lpignore', 'true');
		input.setAttribute('data-1p-ignore', 'true');
		input.setAttribute('data-bwignore', 'true');
	}
}

export function passwordCredentialData(email, password) {
	const id = String(email || '').trim();
	const secret = String(password || '');
	if (!id || !secret) return null;
	return { id, name: id, password: secret };
}

export function fillAccountForm(form, cred) {
	if (!form || !cred) return false;
	const email = form.querySelector('[name="email"]');
	const password = form.querySelector('[name="password"]');
	if (!email || !password) return false;
	if (cred.email) email.value = cred.email;
	if (cred.password) password.value = cred.password;
	return true;
}

export async function storeAccountCredential(
	email,
	password,
	api = globalThis.navigator?.credentials,
	Credential = globalThis.PasswordCredential,
) {
	const data = passwordCredentialData(email, password);
	if (!data || typeof api?.store !== 'function') return false;
	try {
		await api.store(Credential ? new Credential(data) : data);
		return true;
	} catch {
		return false;
	}
}

export async function requestAccountCredential(
	api = globalThis.navigator?.credentials,
	mediation = 'optional',
) {
	if (typeof api?.get !== 'function') return null;
	try {
		const cred = await api.get({ password: true, mediation });
		if (!cred || (cred.type && cred.type !== 'password')) return null;
		const email = String(cred.id || '').trim();
		const secret = String(cred.password || '');
		if (!email || !secret) return null;
		return { email, password: secret };
	} catch {
		return null;
	}
}

let accountRefresher = null;

export function setAccountRefresher(fn) {
	accountRefresher = typeof fn === 'function' ? fn : null;
}

export function accountRecord(session) {
	return {
		email: session?.email || '',
		token: session?.token || '',
		refreshToken: session?.refreshToken || '',
		authVersion: Number(session?.authVersion || 1),
		vaultKey: session?.vaultKey || '',
		hasRecoveryKey: Boolean(session?.hasRecoveryKey),
	};
}

export function normalizeEmail(email) {
	return String(email || '').trim().toLowerCase();
}

export function shouldWipeLocalSnapshot(localOwner, incomingEmail) {
	const prev = normalizeEmail(localOwner);
	const next = normalizeEmail(incomingEmail);
	return Boolean(prev && next && prev !== next);
}

export async function apiFetch(path, { method = 'GET', headers = {}, body, token, timeout, allowRefresh = true } = {}) {
	const nextHeaders = { ...headers };
	if (token) nextHeaders.authorization = `Bearer ${token}`;
	const init = {
		method,
		headers: nextHeaders,
		body,
		credentials: 'include',
		cache: 'no-store',
	};
	if (timeout != null) init.signal = AbortSignal.timeout(timeout);
	const res = await fetch(path, init);
	if (res.status === 401 && allowRefresh && accountRefresher && path !== '/api/auth/refresh') {
		await res.body?.cancel?.();
		const next = await accountRefresher();
		if (next) return apiFetch(path, { method, headers, body, token: next, timeout, allowRefresh: false });
	}
	return res;
}

export function parseRetryAfterSec(value, now = Date.now()) {
	if (value == null) return null;
	const raw = String(value).trim();
	if (!raw) return null;
	const secs = Number(raw);
	if (Number.isFinite(secs)) return secs >= 0 ? secs : null;
	if (/[a-z]{3}/i.test(raw)) {
		const at = Date.parse(raw);
		if (Number.isFinite(at)) return Math.max(0, Math.ceil((at - now) / 1000));
	}
	return null;
}

function httpError(message, res, data = null) {
	const err = new Error(message);
	err.status = res.status;
	if (data !== null) err.data = data;
	const retryAfterSec = parseRetryAfterSec(res.headers?.get?.('retry-after'));
	if (retryAfterSec != null) err.retryAfterSec = retryAfterSec;
	return err;
}

export async function apiJson(path, { method = 'GET', body, token, timeout = API_TIMEOUT_MS, allowRefresh = true } = {}) {
	const headers = { accept: 'application/json' };
	if (body !== undefined) headers['content-type'] = 'application/json';
	if (token) headers.authorization = `Bearer ${token}`;
	let res;
	try {
		res = await fetch(path, {
			method,
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
			credentials: 'include',
			cache: 'no-store',
			signal: AbortSignal.timeout(timeout),
		});
	} catch (err) {
		if (isAbortError(err)) throw new Error('Request timed out. Try again.');
		throw err;
	}
	const text = await res.text();
	let data = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		throw httpError(text.slice(0, 180) || `HTTP ${res.status}`, res);
	}
	if (!res.ok) {
		if (res.status === 401 && allowRefresh && accountRefresher && path !== '/api/auth/refresh') {
			const next = await accountRefresher();
			if (next) return apiJson(path, { method, body, token: next, timeout, allowRefresh: false });
		}
		throw httpError(data?.error || `HTTP ${res.status}`, res, data);
	}
	return data;
}
