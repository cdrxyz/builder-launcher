export const SYSTEM =
	"You are a concise assistant on a builder's phone. Prefer short answers they can act on. Use markdown when it helps: headings, lists, tables, and fenced code. Skip preamble. You can search the web, open a public page, and calculate. Use those for current facts and arithmetic. Do not invent sources.";

export const AI_TIMEOUT_MS = 45_000;
export const OAUTH_SKEW_MS = 120_000;
export const MAX_TURNS = 40;
export const MAX_TURN_CHARS = 16_000;

export const XAI_OAUTH = {
	clientId: 'b1a00492-073a-47ea-816f-4c329264a828',
	tokenUrl: 'https://auth.x.ai/oauth2/token',
};

const FIXED = {
	XAI: { label: 'xAI', apiBase: 'https://api.x.ai/v1', model: 'grok-4.6', kind: 'openai', oauth: 'xai' },
	OPENAI: { label: 'OpenAI', apiBase: 'https://api.openai.com/v1', model: 'gpt-4o', kind: 'openai' },
	ANTHROPIC: { label: 'Anthropic', apiBase: 'https://api.anthropic.com', model: 'claude-sonnet-4-5', kind: 'anthropic' },
	GEMINI: {
		label: 'Gemini',
		apiBase: 'https://generativelanguage.googleapis.com/v1beta/openai',
		model: 'gemini-2.5-flash',
		kind: 'openai',
	},
	NOUS: {
		label: 'Nous Portal',
		apiBase: 'https://inference-api.nousresearch.com/v1',
		model: 'Hermes-4-70B',
		kind: 'openai',
	},
	OPENROUTER: {
		label: 'OpenRouter',
		apiBase: 'https://openrouter.ai/api/v1',
		model: 'openrouter/auto',
		kind: 'openai',
		extraHeaders: { 'HTTP-Referer': 'https://cdr.xyz', 'X-Title': 'Builder Launcher' },
	},
	GROQ: { label: 'Groq', apiBase: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', kind: 'openai' },
	DEEPSEEK: { label: 'DeepSeek', apiBase: 'https://api.deepseek.com', model: 'deepseek-chat', kind: 'openai' },
	MISTRAL: { label: 'Mistral', apiBase: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', kind: 'openai' },
	HERMES: { label: 'Hermes', apiBase: null, model: 'default', kind: 'hermes', keyOptional: true },
	LMSTUDIO: { label: 'LM Studio', apiBase: null, model: 'local-model', kind: 'openai', keyOptional: true },
	OLLAMA: { label: 'Ollama', apiBase: null, model: 'llama3.2', kind: 'openai', keyOptional: true },
	GENERIC: { label: 'OpenAI API', apiBase: null, model: 'gpt-4o', kind: 'openai' },
};

export const WEB_PROVIDERS = [
	'XAI',
	'OPENAI',
	'ANTHROPIC',
	'GEMINI',
	'NOUS',
	'GROQ',
	'OPENROUTER',
	'DEEPSEEK',
	'MISTRAL',
	'HERMES',
	'GENERIC',
];

export function platformOf(provider) {
	return FIXED[String(provider || '').toUpperCase()] || null;
}

export function defaultModelOf(provider) {
	return platformOf(provider)?.model || '';
}

export function providerNeedsBaseUrl(provider) {
	const platform = platformOf(provider);
	return Boolean(platform && !platform.apiBase);
}

export function effectiveProvider(settings) {
	const raw = String(settings?.provider || '').trim().toUpperCase();
	if (raw && platformOf(raw)) return raw;
	if (String(settings?.hermesWebUrl || settings?.hermesBaseUrl || '').trim()) return 'HERMES';
	if (String(settings?.apiKey || '').trim() || tokensOf(settings)) return 'XAI';
	return 'XAI';
}

export function providerLabel(provider) {
	return platformOf(provider)?.label || String(provider || 'AI');
}

export function questionFromInput(value) {
	const trimmed = String(value || '').trim();
	return trimmed.startsWith('?') ? trimmed.slice(1).trim() : trimmed;
}

export function chatTitle(messages) {
	const first = (messages || []).find((row) => String(row?.role).toLowerCase() === 'user');
	const line = String(first?.content || '')
		.split('\n')
		.find((row) => row.trim());
	const compact = String(line || '').replace(/\s+/g, ' ').trim();
	return (compact || 'untitled').slice(0, 48);
}

export function threadsOf(threads) {
	return (threads || [])
		.filter((row) => row && row.id && Array.isArray(row.messages) && row.messages.length)
		.slice()
		.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function editedLabel(millis) {
	const when = new Date(millis);
	if (Number.isNaN(when.getTime())) return '';
	return when.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function chatRoot(base) {
	const trimmed = String(base || '').trim().replace(/\/+$/, '');
	if (!trimmed) return '';
	if (trimmed.endsWith('/v1') || trimmed.endsWith('/openai')) return trimmed;
	return `${trimmed}/v1`;
}

const HERMES_API_PORT = 8642;
const HERMES_WEBUI_PORT = 9119;
const HERMES_WEBUI_PORTS = new Set([HERMES_WEBUI_PORT, 8787, 5173]);

function normalizeHermesUrl(raw) {
	const text = String(raw || '').trim().replace(/\/+$/, '');
	if (!text) return '';
	try {
		const url = new URL(text);
		if (!url.hostname) return '';
		url.hash = '';
		const cleanPath = url.pathname.replace(/\/+$/, '');
		url.pathname = cleanPath || '/';
		const out = url.toString();
		return out.endsWith('/') && !url.search ? out.slice(0, -1) : out;
	} catch {
		return '';
	}
}

function hermesEffectivePort(url) {
	if (url.port) return Number(url.port);
	if (url.protocol === 'https:') return 443;
	if (url.protocol === 'http:') return 80;
	return -1;
}

function hermesLooksLikeWebUi(raw) {
	const norm = normalizeHermesUrl(raw);
	if (!norm) return false;
	try {
		return HERMES_WEBUI_PORTS.has(hermesEffectivePort(new URL(norm)));
	} catch {
		return false;
	}
}

function hermesWithPort(raw, port) {
	const norm = normalizeHermesUrl(raw);
	if (!norm) return '';
	try {
		const url = new URL(norm);
		url.port = String(port);
		const out = url.toString();
		return out.endsWith('/') && !url.search ? out.slice(0, -1) : out;
	} catch {
		return '';
	}
}

export function hermesApiBaseFromWeb(raw) {
	const norm = normalizeHermesUrl(raw);
	if (!norm) return '';
	if (hermesLooksLikeWebUi(norm)) {
		return hermesWithPort(norm, HERMES_API_PORT) || norm;
	}
	return norm;
}

export function hermesWebUrlWithPrompt(webUrl, prompt) {
	const text = String(webUrl || '').trim();
	if (!text) return '';
	let url;
	try {
		url = new URL(text);
		if (!url.hostname) return '';
	} catch {
		return '';
	}
	const q = String(prompt || '').trim().slice(0, 2000);
	if (q) url.searchParams.set('q', q);
	return url.toString();
}

export function hermesResolvedUrls(settings) {
	const explicitWeb = normalizeHermesUrl(settings?.hermesWebUrl);
	const explicitBase = normalizeHermesUrl(settings?.hermesBaseUrl);

	let webUrl = explicitWeb;
	if (!webUrl && explicitBase) {
		if (hermesLooksLikeWebUi(explicitBase)) {
			webUrl = explicitBase;
		} else {
			try {
				const parsed = new URL(explicitBase);
				webUrl = hermesEffectivePort(parsed) === HERMES_API_PORT
					? (hermesWithPort(explicitBase, HERMES_WEBUI_PORT) || explicitBase)
					: explicitBase;
			} catch {
				webUrl = explicitBase;
			}
		}
	}

	let apiBase = '';
	if (explicitBase && !hermesLooksLikeWebUi(explicitBase)) {
		apiBase = explicitBase;
	} else if (webUrl) {
		apiBase = hermesApiBaseFromWeb(webUrl);
	} else if (explicitBase) {
		apiBase = hermesApiBaseFromWeb(explicitBase);
	}

	return { webUrl, apiBase };
}

export function isPublicHttps(raw) {
	let url;
	try {
		url = new URL(String(raw || '').trim());
	} catch {
		return false;
	}
	if (url.protocol !== 'https:') return false;
	if (url.username || url.password) return false;
	const host = url.hostname.toLowerCase().replace(/\.+$/, '');
	if (
		!host ||
		!host.includes('.') ||
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
		host.endsWith('.localdomain') ||
		host.endsWith('.lan') ||
		host.endsWith('.home.arpa') ||
		host.endsWith('.internal')
	) {
		return false;
	}
	if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) return false;
	const parts = host.split('.');
	if (parts.length === 4 && parts.every((part) => /^(?:0|[1-9]\d*)$/.test(part))) {
		const nums = parts.map(Number);
		if (nums.some((n) => n < 0 || n > 255)) return false;
		const [a, b, c] = nums;
		if (
			a === 0 ||
			a === 10 ||
			(a === 100 && b >= 64 && b <= 127) ||
			a === 127 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 0 && c === 0) ||
			(a === 192 && b === 168) ||
			(a === 198 && (b === 18 || b === 19)) ||
			a >= 224
		) {
			return false;
		}
		return true;
	}
	if (/^(?:0x[0-9a-f]+|\d+)$/i.test(parts[parts.length - 1])) return false;
	return true;
}

export function tokensOf(settings) {
	const access = String(settings?.oauthAccess || '');
	const refresh = String(settings?.oauthRefresh || '');
	if (!access && !refresh) return null;
	return {
		access,
		refresh,
		expiresAt: Number(settings?.oauthExpiresAtEpochMs || 0),
		account: String(settings?.oauthAccount || ''),
	};
}

export function oauthValid(settings, now = Date.now()) {
	const tokens = tokensOf(settings);
	if (!tokens || !tokens.access) return false;
	return tokens.expiresAt - OAUTH_SKEW_MS > now;
}

export function needsRefresh(settings, now = Date.now()) {
	const tokens = tokensOf(settings);
	if (!tokens || !tokens.refresh) return false;
	return !oauthValid(settings, now);
}

export function bearerOf(settings, now = Date.now()) {
	if (oauthValid(settings, now)) return tokensOf(settings).access;
	const key = String(settings?.apiKey || '').trim();
	return key || null;
}

export function usesOauthBearer(settings, now = Date.now()) {
	return oauthValid(settings, now);
}

function baseOf(settings) {
	const provider = String(settings?.provider || '').toUpperCase();
	if (provider === 'HERMES') return String(settings?.hermesWebUrl || settings?.hermesBaseUrl || '').trim();
	return String(settings?.hermesBaseUrl || '').trim();
}

export const XAI_VOICES = [
	{ id: 'leo', label: 'Leo' },
	{ id: 'eve', label: 'Eve' },
	{ id: 'ara', label: 'Ara' },
	{ id: 'rex', label: 'Rex' },
	{ id: 'sal', label: 'Sal' },
	{ id: 'orion', label: 'Orion' },
	{ id: 'luna', label: 'Luna' },
	{ id: 'atlas', label: 'Atlas' },
];
export const SPEAK_CHARS = 700;
export const SPEAK_STORE = 60_000;
export const DEFAULT_VOICE = 'leo';

export function voiceId(raw) {
	const id = String(raw || '').trim().toLowerCase();
	return XAI_VOICES.some((row) => row.id === id) ? id : DEFAULT_VOICE;
}

export function ttsSpeed(rate) {
	const n = Number(rate);
	if (!Number.isFinite(n)) return 1;
	return Math.min(1.5, Math.max(0.7, Math.round(n * 10) / 10));
}

export const SPEECH_WAIT_MS = 6 * 60 * 1000;

export function xaiSpeechPayload(text, voice, speed = 1) {
	return {
		text: String(text || ''),
		voice_id: voiceId(voice),
		language: 'en',
		speed: ttsSpeed(speed),
		text_normalization: true,
		optimize_streaming_latency: 1,
		output_format: { codec: 'mp3', sample_rate: 24000, bit_rate: 64000 },
	};
}

export function speechStreamQuery(voice, speed = 1) {
	return new URLSearchParams({
		language: 'en',
		voice: voiceId(voice),
		codec: 'mp3',
		sample_rate: '24000',
		bit_rate: '64000',
		speed: String(ttsSpeed(speed)),
		text_normalization: 'true',
		optimize_streaming_latency: '1',
	});
}

export function speechTextFrames(text) {
	const source = String(text || '');
	const frames = [];
	for (let start = 0; start < source.length; start += 4_000) {
		frames.push({ type: 'text.delta', delta: source.slice(start, start + 4_000) });
	}
	if (!frames.length) frames.push({ type: 'text.delta', delta: source });
	frames.push({ type: 'text.done' });
	return frames;
}

export function speakPieces(text, maxChars = SPEAK_CHARS) {
	const source = String(text || '').trim();
	if (!source) return [];
	const rows = [];
	let start = 0;
	while (start < source.length) {
		let end = Math.min(source.length, start + maxChars);
		if (end < source.length) {
			const window = source.slice(start, end);
			const dot = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf('\n'));
			if (dot > 80) end = start + dot + 1;
		}
		const slice = source.slice(start, end).trim();
		if (slice) rows.push(slice);
		start = end;
		while (start < source.length && /\s/.test(source[start])) start += 1;
	}
	return rows;
}

export function speechPlan(settings, now = Date.now()) {
	const provider = String(settings?.provider || '').toUpperCase();
	const xai = platformOf('XAI');
	const xaiToken = provider === 'XAI' ? settings : { provider: 'XAI', oauthAccess: settings?.oauthAccess, oauthRefresh: settings?.oauthRefresh, oauthExpiresAtEpochMs: settings?.oauthExpiresAtEpochMs };
	if (bearerOf(xaiToken, now) || needsRefresh(xaiToken, now)) {
		return { engine: 'xai', provider: 'XAI', base: xai.apiBase };
	}
	if (provider === 'GROQ' && bearerOf(settings, now)) {
		return { engine: 'groq', provider: 'GROQ', base: platformOf('GROQ').apiBase, model: 'playai-tts' };
	}
	if (typeof speechSynthesis !== 'undefined') return { engine: 'browser' };
	return { error: 'Sign in to xAI in settings, then sync. This browser has no speech.' };
}

export function missingCreds(settings) {
	const provider = effectiveProvider(settings);
	const platform = platformOf(provider);
	if (provider === 'HERMES') return 'Set a Web UI URL in settings.';
	if (platform && !platform.apiBase && platform.keyOptional) return 'Set a base URL in settings.';
	if (platform && !platform.apiBase) return 'Set a base URL and API key in settings.';
	return 'Sign in or paste an API key in settings. Turn on Include AI credentials on the phone and sync.';
}

export function readyForAsk(settings, now = Date.now()) {
	const provider = effectiveProvider(settings);
	const platform = platformOf(provider);
	if (!platform) return false;
	if (!platform.apiBase && !baseOf(settings)) return false;
	if (platform.keyOptional) return true;
	if (bearerOf(settings, now)) return true;
	return Boolean(tokensOf(settings)?.refresh);
}

export function accessLabel(settings, now = Date.now()) {
	const prov = effectiveProvider(settings);
	const provider = providerLabel(prov);
	if (oauthValid(settings, now)) {
		const account = tokensOf(settings)?.account;
		return account ? `${provider} · signed in as ${account}` : `${provider} · signed in`;
	}
	if (needsRefresh(settings, now)) return `${provider} · OAuth refresh on the next question`;
	if (String(settings?.apiKey || '').trim()) return `${provider} · API key in snapshot`;
	if (platformOf(prov)?.keyOptional && baseOf(settings)) return `${provider} · ${baseOf(settings)}`;
	return `${provider} · no credentials in this snapshot`;
}

export function turnsOf(messages) {
	return (messages || [])
		.filter((row) => row && String(row.content || '').trim() && String(row.role).toLowerCase() !== 'notice')
		.slice(-MAX_TURNS)
		.map((row) => ({
			role: String(row.role).toLowerCase() === 'user' ? 'user' : 'assistant',
			content: String(row.content).slice(0, MAX_TURN_CHARS),
		}));
}

export function chatPlan(settings, messages, now = Date.now()) {
	const provider = effectiveProvider(settings);
	const platform = platformOf(provider);
	if (!platform) return { error: 'Unknown provider.' };
	const turns = turnsOf(messages);
	if (!turns.length) return { error: 'Ask a question.' };
	if (!readyForAsk(settings, now)) return { error: missingCreds(settings) };
	const base = platform.apiBase || baseOf(settings);
	if (!platform.apiBase && !isPublicHttps(base)) {
		return { error: 'The web app can only reach a public HTTPS host. A LAN box stays on the phone.' };
	}
	const bearer = bearerOf(settings, now);
	if (!platform.keyOptional && !bearer && !needsRefresh(settings, now)) return { error: missingCreds(settings) };
	return {
		provider,
		kind: platform.kind,
		base,
		webUrl: String(settings?.hermesWebUrl || '').trim(),
		apiBase: String(settings?.hermesBaseUrl || '').trim(),
		model: String(settings?.model || '').trim() || platform.model,
		bearer: bearer || '',
		oauth: usesOauthBearer(settings, now),
		extraHeaders: platform.extraHeaders || {},
		messages: turns,
	};
}

export function refreshPlan(settings) {
	const provider = String(settings?.provider || '').toUpperCase();
	if (provider !== 'XAI') return null;
	const refresh = tokensOf(settings)?.refresh || '';
	if (!refresh) return null;
	return { provider, refreshToken: refresh };
}

export function applyRefresh(settings, tokens) {
	const next = { ...(settings || {}) };
	if (!tokens?.accessToken) return next;
	next.oauthAccess = tokens.accessToken;
	next.oauthRefresh = tokens.refreshToken || next.oauthRefresh || '';
	next.oauthExpiresAtEpochMs = Number(tokens.expiresAtEpochMs || 0);
	if (tokens.account) next.oauthAccount = tokens.account;
	return next;
}

export function parseChatPayload(raw, kind) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return null;
	}
	if (kind === 'anthropic') {
		const text = root?.content?.[0]?.text;
		return typeof text === 'string' ? text : null;
	}
	const text = root?.choices?.[0]?.message?.content;
	return typeof text === 'string' ? text : null;
}

const AUTH_ERROR_DETAIL =
	/\b(?:(?:incorrect|invalid|expired|revoked|missing)\s+(?:api[\s_-]?key|bearer(?:\s+token)?|access[\s_-]?token|oauth(?:\s+token)?|credentials?)|(?:api[\s_-]?key|access[\s_-]?token|bearer(?:\s+token)?|token)\s+(?:(?:is|has)\s+)?(?:invalid|incorrect|expired|revoked|disabled)|invalid_api_key|unauthenticated|unauthorized|authentication\s+failed)\b/i;

const SECRET_TOKEN =
	/(?:bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:xai|sk|ns_at|ns_rt|AIza)[A-Za-z0-9._~+/=-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?)/gi;

export function scrubAiSecrets(raw) {
	return String(raw || '').replace(SECRET_TOKEN, '[redacted]');
}

export function isAuthError(code, raw) {
	if (code === 401 || code === 403) return true;
	return code === 400 && Boolean(raw) && AUTH_ERROR_DETAIL.test(String(raw));
}

export function isAuthFailureText(text) {
	const value = String(text || '').trim();
	if (!value) return false;
	if (/^LLM error (?:401|403)\b/i.test(value)) return true;
	return /^LLM error 400\b/i.test(value) && AUTH_ERROR_DETAIL.test(value);
}

export function llmError(code, raw) {
	return `LLM error ${code}: ${shortReason(raw)}`.trim();
}

export function shortReason(raw) {
	let flat = '';
	try {
		const root = JSON.parse(String(raw || ''));
		const message = typeof root?.message === 'string' && root.message.trim() ? root.message : '';
		const err = root?.error;
		const fromErr =
			typeof err === 'string' && err.trim()
				? err
				: typeof err?.message === 'string' && err.message.trim()
					? err.message
					: '';
		const code = typeof root?.code === 'string' && root.code.trim() ? root.code : '';
		flat = scrubAiSecrets(message || fromErr || code).replace(/\s+/g, ' ').trim();
	} catch {
		flat = '';
	}
	if (flat.length >= 1 && !/[<{]/.test(flat)) {
		return flat.length <= 120 ? flat : `${flat.slice(0, 119).trimEnd()}…`;
	}
	return 'request failed';
}

export function shortFailure(raw) {
	const flat = String(raw || '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (flat.length >= 1 && flat.length <= 60 && !flat.includes('<') && !flat.includes('{') && !/http/i.test(flat)) {
		return flat;
	}
	return 'Search failed.';
}

export function chatDisplay(source) {
	const text = String(source ?? '');
	const trimmed = text.trim();
	if (!trimmed) return text;
	if (isDump(trimmed)) return looksLikeSearchDump(trimmed) ? 'Search failed.' : 'Could not reach the model.';
	if (trimmed.length > 12000) return `${trimmed.slice(0, 12000).trimEnd()}…`;
	return text;
}

function isDump(text) {
	const lower = text.toLowerCase();
	if (lower.includes('<html') || lower.includes('<!doctype')) return true;
	if (text.startsWith('LLM error') && text.length > 160) return true;
	if (text.startsWith('{') && text.length > 400) return true;
	return text.length > 12000;
}

function looksLikeSearchDump(text) {
	const lower = text.toLowerCase();
	return lower.includes('<html') || lower.includes('<!doctype') || lower.includes('duckduckgo') || lower.includes('search failed');
}

export function parseRefresh(raw, now, previousRefresh) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return null;
	}
	const access = String(root?.access_token || '');
	if (!access) return null;
	const expiresIn = Math.max(60, Number(root.expires_in || 3600));
	return {
		accessToken: access,
		refreshToken: String(root.refresh_token || previousRefresh || ''),
		expiresAtEpochMs: now + expiresIn * 1000,
		account: String(root.email || root.account || ''),
	};
}

export function parseHermesModelValue(raw) {
	const trimmed = String(raw || '').trim();
	if (!trimmed || trimmed.toLowerCase() === 'default') {
		return { model: '', providerId: '', raw: '' };
	}
	if (trimmed.startsWith('@')) {
		const sep = trimmed.indexOf(':');
		if (sep > 1 && sep < trimmed.length - 1) {
			const providerId = trimmed.slice(1, sep).trim();
			const model = trimmed.slice(sep + 1).trim();
			if (providerId && model) return { model, providerId, raw: `@${providerId}:${model}` };
		}
	}
	return { model: trimmed, providerId: '', raw: trimmed };
}

export function formatHermesModelValue(modelId, providerId = '') {
	const parsed = parseHermesModelValue(modelId);
	if (!parsed.model) return '';
	const prov = String(providerId || parsed.providerId || '').trim();
	return prov ? `@${prov}:${parsed.model}` : parsed.model;
}

export function hermesModelDisplayLabel(rawValue, catalog = null) {
	const parsed = parseHermesModelValue(rawValue);
	if (!parsed.model) {
		const def = parseHermesModelValue(catalog?.defaultModel || '');
		return def.model ? `default (${def.model})` : 'default (server default)';
	}
	const groups = Array.isArray(catalog?.groups) ? catalog.groups : [];
	for (const group of groups) {
		for (const item of group?.models || []) {
			const sameValue = item.value === parsed.raw || item.id === parsed.raw;
			const sameBare =
				item.bareId === parsed.model &&
				(!parsed.providerId || item.providerId === parsed.providerId || group.providerId === parsed.providerId);
			if (sameValue || sameBare) {
				const provName = item.providerName || group.name || group.providerId || parsed.providerId;
				return provName ? `${item.name} (${provName})` : item.name;
			}
		}
	}
	return parsed.providerId ? `${parsed.model} (${parsed.providerId})` : parsed.model;
}

function titleCaseProvider(raw) {
	const text = String(raw || '').trim();
	if (!text) return 'Models';
	const known = {
		openai: 'OpenAI',
		anthropic: 'Anthropic',
		xai: 'xAI',
		google: 'Google',
		gemini: 'Google Gemini',
		openrouter: 'OpenRouter',
		deepseek: 'DeepSeek',
		groq: 'Groq',
		mistral: 'Mistral',
		nous: 'Nous Portal',
		ollama: 'Ollama',
		lmstudio: 'LM Studio',
		together: 'Together',
		fireworks: 'Fireworks',
		perplexity: 'Perplexity',
		cohere: 'Cohere',
		bedrock: 'AWS Bedrock',
		azure: 'Azure OpenAI',
		vertex: 'Google Vertex',
		github: 'GitHub Models',
		huggingface: 'Hugging Face',
		cerebras: 'Cerebras',
	};
	const lower = text.toLowerCase();
	if (known[lower]) return known[lower];
	return text
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(' ');
}

function normalizeHermesModelEntry(entry, providerId, providerName) {
	if (typeof entry === 'string') {
		const parsed = parseHermesModelValue(entry);
		if (!parsed.model) return null;
		const pId = providerId || parsed.providerId || '';
		const pName = providerName || (pId ? titleCaseProvider(pId) : 'Models');
		return {
			id: entry.trim(),
			bareId: parsed.model,
			name: parsed.model,
			providerId: pId,
			providerName: pName,
			value: formatHermesModelValue(parsed.model, pId),
		};
	}
	if (!entry || typeof entry !== 'object') return null;
	const rawId = String(entry.id || entry.model || '').trim();
	const parsed = parseHermesModelValue(rawId);
	if (!parsed.model) return null;
	const pId = String(entry.provider_id || entry.providerId || providerId || parsed.providerId || '').trim();
	const pName = String(entry.provider_name || entry.providerName || providerName || (pId ? titleCaseProvider(pId) : 'Models')).trim();
	const name = String(entry.name || entry.label || parsed.model).trim() || parsed.model;
	return {
		id: rawId,
		bareId: parsed.model,
		name,
		providerId: pId,
		providerName: pName,
		value: formatHermesModelValue(parsed.model, pId),
	};
}

export function parseHermesModelsCatalog(raw) {
	let obj = raw;
	if (typeof raw === 'string') {
		try {
			obj = JSON.parse(raw);
		} catch {
			return { defaultModel: '', activeProvider: '', groups: [] };
		}
	}
	if (!obj || typeof obj !== 'object') return { defaultModel: '', activeProvider: '', groups: [] };
	const defaultModel = String(obj.default_model || obj.defaultModel || obj.model || '').trim();
	const activeProvider = String(obj.active_provider || obj.activeProvider || obj.provider || '').trim();
	const groups = [];
	const pushGroup = (providerId, name, entries, unavailable = null) => {
		const pId = String(providerId || '').trim();
		const pName = String(name || (pId ? titleCaseProvider(pId) : 'Models')).trim() || 'Models';
		const blocked = new Set(Array.isArray(unavailable) ? unavailable.map((x) => String(x || '').trim()) : []);
		const seen = new Set();
		const models = [];
		for (const item of entries || []) {
			const norm = normalizeHermesModelEntry(item, pId, pName);
			if (!norm) continue;
			if (blocked.has(norm.id) || blocked.has(norm.bareId)) continue;
			const key = `${norm.providerId}:${norm.bareId}`;
			if (seen.has(key)) continue;
			seen.add(key);
			models.push(norm);
		}
		if (models.length) groups.push({ providerId: pId, name: pName, models });
	};

	if (Array.isArray(obj.groups) && obj.groups.length) {
		for (const g of obj.groups) {
			if (!g || typeof g !== 'object') continue;
			const pId = String(g.provider_id || g.providerId || g.slug || g.id || '').trim();
			const name = String(g.name || g.display_name || g.label || (pId ? titleCaseProvider(pId) : 'Models')).trim();
			const combined = [
				...(Array.isArray(g.models) ? g.models : []),
				...(Array.isArray(g.extra_models) ? g.extra_models : []),
				...(Array.isArray(g.extraModels) ? g.extraModels : []),
			];
			pushGroup(pId, name, combined, g.unavailable_models);
		}
	} else if (Array.isArray(obj.providers) && obj.providers.length) {
		for (const p of obj.providers) {
			if (!p || typeof p !== 'object') continue;
			if (p.authenticated === false || p.has_key === false) continue;
			const pId = String(p.slug || p.id || p.provider_id || '').trim();
			const name = String(p.display_name || p.name || p.label || (pId ? titleCaseProvider(pId) : 'Models')).trim();
			pushGroup(pId, name, Array.isArray(p.models) ? p.models : [], p.unavailable_models);
		}
	} else {
		const flat = Array.isArray(obj.data) ? obj.data : Array.isArray(obj.models) ? obj.models : [];
		const buckets = new Map();
		for (const item of flat) {
			const rawId = typeof item === 'string' ? item : String(item?.id || item?.model || '').trim();
			const parsed = parseHermesModelValue(rawId);
			if (!parsed.model) continue;
			let pId = String((typeof item === 'object' && (item.provider_id || item.providerId || item.owned_by)) || parsed.providerId || '').trim();
			if ((!pId || pId === 'system' || pId === 'organization-owner') && parsed.model.includes('/')) {
				pId = parsed.model.split('/')[0].trim();
			}
			const key = pId.toLowerCase() || 'models';
			if (!buckets.has(key)) buckets.set(key, { providerId: pId, name: pId ? titleCaseProvider(pId) : 'Models', items: [] });
			buckets.get(key).items.push(item);
		}
		for (const bucket of buckets.values()) {
			pushGroup(bucket.providerId, bucket.name, bucket.items);
		}
	}

	return { defaultModel, activeProvider, groups };
}

export function filterHermesModelGroups(groups, query = '') {
	const list = Array.isArray(groups) ? groups : [];
	const tokens = String(query || '')
		.trim()
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean);
	if (!tokens.length) return list;
	const out = [];
	for (const group of list) {
		const gText = `${group?.name || ''} ${group?.providerId || ''}`.toLowerCase();
		const matched = (group?.models || []).filter((item) => {
			const hay = `${gText} ${item?.name || ''} ${item?.bareId || ''} ${item?.id || ''}`.toLowerCase();
			return tokens.every((tok) => hay.includes(tok));
		});
		if (matched.length) out.push({ ...group, models: matched });
	}
	return out;
}

export function summarizeHermesToolArgs(args) {
	if (!args) return '';
	if (typeof args === 'string') return args.replace(/\s+/g, ' ').trim().slice(0, 120);
	if (typeof args !== 'object') return '';
	const priority = ['command', 'cmd', 'path', 'file_path', 'file', 'query', 'q', 'url', 'pattern', 'prompt', 'message', 'text', 'title', 'name'];
	for (const key of priority) {
		const val = args[key];
		if (typeof val === 'string' && val.trim()) {
			return val.replace(/\s+/g, ' ').trim().slice(0, 120);
		}
	}
	for (const val of Object.values(args)) {
		if (typeof val === 'string' && val.trim()) {
			return val.replace(/\s+/g, ' ').trim().slice(0, 120);
		}
	}
	return '';
}

function normalizePendingApprovalPayload(obj) {
	if (!obj || typeof obj !== 'object') return { pending: null, pendingCount: 0 };
	const candidate = obj.pending && typeof obj.pending === 'object' ? obj.pending : (!('pending' in obj) && (obj.approval_id || obj.approvalId || obj.command || obj.description) ? obj : null);
	const count = Number(obj.pending_count ?? obj.pendingCount ?? (candidate ? 1 : 0)) || 0;
	if (!candidate) return { pending: null, pendingCount: count };
	const approvalId = String(candidate.approval_id || candidate.approvalId || candidate.id || '').trim();
	const command = String(candidate.command || '').trim();
	const description = String(candidate.description || '').trim();
	const keys = Array.isArray(candidate.pattern_keys || candidate.patternKeys)
		? (candidate.pattern_keys || candidate.patternKeys).map((x) => String(x || '').trim()).filter(Boolean)
		: candidate.pattern_key || candidate.patternKey
			? [String(candidate.pattern_key || candidate.patternKey).trim()]
			: [];
	if (!approvalId && !command && !description && !keys.length) return { pending: null, pendingCount: count };
	return {
		pending: { approvalId, command, description, patternKeys: keys },
		pendingCount: Math.max(count, 1),
	};
}

function normalizePendingClarifyPayload(obj) {
	if (!obj || typeof obj !== 'object') return { pending: null, pendingCount: 0 };
	const candidate = obj.pending && typeof obj.pending === 'object' ? obj.pending : (!('pending' in obj) && (obj.clarify_id || obj.clarifyId || obj.question || obj.choices_offered) ? obj : null);
	const count = Number(obj.pending_count ?? obj.pendingCount ?? (candidate ? 1 : 0)) || 0;
	if (!candidate) return { pending: null, pendingCount: count };
	const clarifyId = String(candidate.clarify_id || candidate.clarifyId || candidate.id || '').trim();
	const question = String(candidate.question || '').trim();
	const rawChoices = candidate.choices_offered || candidate.choicesOffered || candidate.choices;
	const choices = Array.isArray(rawChoices) ? rawChoices.map((x) => String(x || '').trim()).filter(Boolean) : [];
	if (!clarifyId && !question && !choices.length) return { pending: null, pendingCount: count };
	return {
		pending: {
			clarifyId,
			question: question || 'Hermes needs more information before continuing.',
			choices,
			kind: String(candidate.kind || '').trim(),
		},
		pendingCount: Math.max(count, 1),
	};
}

export function parseHermesStreamEvent(eventName, rawData) {
	const type = String(eventName || 'message').trim().toLowerCase();
	let obj = null;
	if (rawData && typeof rawData === 'string') {
		try {
			obj = JSON.parse(rawData);
		} catch {
			obj = null;
		}
	} else if (rawData && typeof rawData === 'object') {
		obj = rawData;
	}

	if (type === 'token' || type === 'message') {
		const text = typeof obj?.text === 'string' ? obj.text : '';
		return text ? { type: 'token', text } : { type: 'ignore' };
	}
	if (type === 'interim_assistant') {
		const text = typeof obj?.text === 'string' ? obj.text : '';
		return text ? { type: 'interim', text, alreadyStreamed: Boolean(obj?.already_streamed) } : { type: 'ignore' };
	}
	if (type === 'reasoning') {
		const text = typeof obj?.text === 'string' ? obj.text : '';
		return text ? { type: 'reasoning', text } : { type: 'ignore' };
	}
	if (type === 'tool' || type === 'tool_complete') {
		const name = String(obj?.name || 'tool').trim();
		const id = String(obj?.tid || obj?.tool_call_id || obj?.tool_use_id || obj?.call_id || obj?.id || '').trim();
		const summary = summarizeHermesToolArgs(obj?.args);
		const preview = String(obj?.preview || '').trim().slice(0, 300);
		const duration = typeof obj?.duration === 'number' && Number.isFinite(obj.duration) ? obj.duration : null;
		const isError = Boolean(obj?.is_error);
		return {
			type,
			id,
			name,
			summary,
			preview,
			duration,
			isError,
		};
	}
	if (type === 'approval') {
		return { type: 'approval', ...normalizePendingApprovalPayload(obj) };
	}
	if (type === 'clarify') {
		return { type: 'clarify', ...normalizePendingClarifyPayload(obj) };
	}
	if (type === 'initial') {
		if (obj && (obj.pending?.clarify_id || obj.pending?.question || obj.clarify_id || obj.question || obj.choices_offered)) {
			return { type: 'clarify', ...normalizePendingClarifyPayload(obj) };
		}
		return { type: 'approval', ...normalizePendingApprovalPayload(obj) };
	}
	if (type === 'error' || type === 'apperror') {
		const msg = obj?.error || obj?.message || (typeof rawData === 'string' ? rawData.trim() : '') || 'Web UI stream error.';
		return { type: 'error', message: String(msg) };
	}
	if (type === 'done') {
		return { type: 'done', sessionId: String(obj?.session_id || obj?.session?.session_id || '').trim() };
	}
	if (type === 'cancel') {
		return { type: 'cancel' };
	}
	return { type: 'ignore' };
}

export function readHermesSse(raw) {
	const frames = String(raw || '').split(/\r?\n\r?\n+/);
	let text = '';
	let error = '';
	for (const frame of frames) {
		if (!frame.trim()) continue;
		const lines = frame.split(/\r?\n/);
		const event = lines.find((line) => line.startsWith('event:'))?.slice(6).trim() || 'message';
		const data = lines
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice(5).trimStart())
			.join('\n');
		const parsed = parseHermesStreamEvent(event, data);
		if (parsed.type === 'error') {
			error = parsed.message;
		} else if (parsed.type === 'token') {
			text += parsed.text;
		}
	}
	if (error) return error;
	return text || 'Empty reply from the model.';
}

export function planUpstream(body) {
	const provider = String(body?.provider || '').toUpperCase();
	const platform = platformOf(provider);
	if (!platform) return { error: 'Unknown provider.' };
	const messages = (body?.messages || [])
		.filter((row) => row && (row.role === 'user' || row.role === 'assistant') && String(row.content || '').trim())
		.slice(0, MAX_TURNS)
		.map((row) => ({ role: row.role, content: String(row.content).slice(0, MAX_TURN_CHARS) }));
	if (!messages.length) return { error: 'Ask a question.' };
	const base = platform.apiBase || String(body?.base || '').trim();
	if (!base) return { error: 'Set a base URL in settings.' };
	if (!platform.apiBase && !isPublicHttps(base)) {
		return { error: 'The web app can only reach a public HTTPS host. A LAN box stays on the phone.' };
	}
	if (platform.apiBase && String(body?.base || '').trim() && String(body.base).replace(/\/+$/, '') !== platform.apiBase.replace(/\/+$/, '')) {
		return { error: 'Host not allowed' };
	}
	const extra = {};
	for (const [key, value] of Object.entries(body?.extraHeaders || {})) {
		if ((key === 'HTTP-Referer' || key === 'X-Title') && typeof value === 'string' && value.length < 200) extra[key] = value;
	}
	const webUrl = String(body?.webUrl || '').trim();
	const apiBase = String(body?.apiBase || '').trim();
	if (webUrl && !isPublicHttps(webUrl)) return { error: 'The web app can only reach a public HTTPS host. A LAN box stays on the phone.' };
	if (apiBase && !isPublicHttps(apiBase)) return { error: 'The web app can only reach a public HTTPS host. A LAN box stays on the phone.' };
	return {
		provider,
		kind: platform.kind,
		url: base,
		model: String(body?.model || platform.model).slice(0, 120),
		bearer: String(body?.bearer || ''),
		oauth: Boolean(body?.oauth),
		extraHeaders: extra,
		messages,
		webUrl,
		apiBase,
		keyOptional: Boolean(platform.keyOptional),
	};
}

export function upsertThread(threads, thread) {
	const list = Array.isArray(threads) ? threads.filter((row) => row?.id !== thread.id) : [];
	return [thread, ...list];
}

export function dropThread(threads, id) {
	return (threads || []).filter((row) => String(row?.id) !== String(id));
}

const STORE_FALSE = new Set(['OPENAI', 'GENERIC', 'GEMINI', 'GROQ', 'XAI', 'DEEPSEEK', 'MISTRAL']);

const TOOL_DEFS = [
	{
		name: 'web_search',
		description: 'Search the public web. Use for current facts, news, and anything you are not sure of.',
		schema: {
			type: 'object',
			properties: { query: { type: 'string', description: 'Search query' } },
			required: ['query'],
			additionalProperties: false,
		},
	},
	{
		name: 'web_fetch',
		description: 'Read the text of one public HTTPS page.',
		schema: {
			type: 'object',
			properties: { url: { type: 'string', description: 'https URL' } },
			required: ['url'],
			additionalProperties: false,
		},
	},
	{
		name: 'calculate',
		description: 'Evaluate an arithmetic expression. No variables.',
		schema: {
			type: 'object',
			properties: { expression: { type: 'string', description: 'Arithmetic expression' } },
			required: ['expression'],
			additionalProperties: false,
		},
	},
];

export function privacyExtra(provider) {
	const id = String(provider || '').toUpperCase();
	if (id === 'OPENROUTER') return { provider: { zdr: true, data_collection: 'deny' } };
	if (STORE_FALSE.has(id)) return { store: false };
	return {};
}

export function openaiTools() {
	return TOOL_DEFS.map((tool) => ({
		type: 'function',
		function: { name: tool.name, description: tool.description, parameters: tool.schema },
	}));
}

export function anthropicTools() {
	return TOOL_DEFS.map((tool) => ({
		name: tool.name,
		description: tool.description,
		input_schema: tool.schema,
	}));
}

export function parseModelTurn(raw, kind) {
	let root;
	try {
		root = JSON.parse(raw);
	} catch {
		return null;
	}
	if (kind === 'anthropic') {
		const blocks = Array.isArray(root?.content) ? root.content : [];
		const text = blocks
			.filter((block) => block?.type === 'text' && typeof block.text === 'string')
			.map((block) => block.text)
			.join('');
		const calls = blocks
			.filter((block) => block?.type === 'tool_use' && block.name)
			.map((block, index) => ({
				id: String(block.id || `toolu_${index}`),
				name: String(block.name),
				arguments: JSON.stringify(block.input && typeof block.input === 'object' ? block.input : {}),
			}));
		if (!text && !calls.length) return null;
		return { text, calls, blocks };
	}
	const message = root?.choices?.[0]?.message;
	if (!message) return null;
	const text = typeof message.content === 'string' ? message.content : '';
	const calls = (Array.isArray(message.tool_calls) ? message.tool_calls : [])
		.filter((call) => call?.function?.name)
		.map((call, index) => ({
			id: String(call.id || `call_${index}`),
			name: String(call.function.name),
			arguments:
				typeof call.function.arguments === 'string'
					? call.function.arguments
					: JSON.stringify(call.function.arguments || {}),
		}));
	if (!text && !calls.length) return null;
	return { text, calls, blocks: [] };
}

export function continueOpenAi(messages, turn, results) {
	const calls = (turn?.calls || []).map((call) => ({
		id: call.id,
		type: 'function',
		function: { name: call.name, arguments: call.arguments || '{}' },
	}));
	const assistant = { role: 'assistant', content: turn?.text || null, tool_calls: calls };
	const rows = (results || []).map((row) => ({
		role: 'tool',
		tool_call_id: row.id,
		content: String(row.content || '').slice(0, 6000),
	}));
	return [...(messages || []), assistant, ...rows];
}

export function continueAnthropic(messages, turn, results) {
	const blocks =
		Array.isArray(turn?.blocks) && turn.blocks.length
			? turn.blocks
			: [
					...(turn?.text ? [{ type: 'text', text: turn.text }] : []),
					...(turn?.calls || []).map((call) => ({
						type: 'tool_use',
						id: call.id,
						name: call.name,
						input: jsonObject(call.arguments),
					})),
				];
	return [
		...(messages || []),
		{ role: 'assistant', content: blocks },
		{
			role: 'user',
			content: (results || []).map((row) => ({
				type: 'tool_result',
				tool_use_id: row.id,
				content: String(row.content || '').slice(0, 6000),
			})),
		},
	];
}

function jsonObject(raw) {
	try {
		const value = JSON.parse(raw || '{}');
		return value && typeof value === 'object' ? value : {};
	} catch {
		return {};
	}
}

export function droppedFields(errorText) {
	const lower = String(errorText || '').toLowerCase();
	const unknown = /unknown|unrecognized|unexpected|not supported|not a valid|invalid parameter|invalid argument|extra field|additional propert|unsupported/.test(lower);
	if (!unknown) return { privacy: false, tools: false };
	return {
		privacy: /store|data_collection|\bzdr\b|provider/.test(lower),
		tools: /tool/.test(lower),
	};
}

export function droppedLegacyParams(errorText) {
	const lower = String(errorText || '').toLowerCase();
	const unknown = /unknown|unrecognized|unexpected|not supported|not a valid|invalid parameter|invalid argument|extra field|additional propert|unsupported/.test(lower);
	return unknown && /max_tokens|temperature/.test(lower);
}

export function publicPageUrl(raw) {
	const value = String(raw || '').trim();
	if (!isPublicHttps(value)) return '';
	try {
		const url = new URL(value);
		url.hash = '';
		return url.toString();
	} catch {
		return '';
	}
}

function unwrapDdg(href) {
	const decoded = String(href || '').replace(/&amp;/g, '&');
	try {
		const url = new URL(decoded, 'https://duckduckgo.com');
		const uddg = url.searchParams.get('uddg');
		if (uddg) return uddg;
		if (url.protocol === 'https:' && !url.hostname.endsWith('duckduckgo.com')) return url.toString();
	} catch {
		return '';
	}
	return '';
}

function decodeEntities(text) {
	return String(text || '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
		.replace(/\s+/g, ' ')
		.trim();
}

export function searchUrl(query) {
	const q = String(query || '').trim().slice(0, 200);
	if (!q) return '';
	return `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`;
}

export function hostOf(raw) {
	try {
		const host = new URL(String(raw || '')).hostname.toLowerCase().replace(/^www\./, '');
		return host || '';
	} catch {
		return '';
	}
}

export function hostsFromHits(hits) {
	const seen = [];
	for (const hit of hits || []) {
		const host = hostOf(hit?.url);
		if (host && !seen.includes(host)) seen.push(host);
	}
	return seen;
}

function queryLabel(call) {
	let args = {};
	try {
		const parsed = JSON.parse(call?.arguments || '{}');
		if (parsed && typeof parsed === 'object') args = parsed;
	} catch {
		args = {};
	}
	if (call?.name === 'web_search') return String(args.query || '').trim().slice(0, 80);
	if (call?.name === 'web_fetch') return hostOf(args.url);
	return '';
}

export function searchActivity(calls, sites = [], failed = false) {
	const looking = (calls || []).filter((call) => call?.name === 'web_search' || call?.name === 'web_fetch');
	if (!looking.length) return [];
	if (failed && !sites.length) return ['Search failed'];
	const heading = looking.some((call) => call.name === 'web_search') ? 'Searching' : 'Reading';
	const queries = [];
	for (const call of looking) {
		const label = queryLabel(call);
		if (label && !queries.includes(label)) queries.push(label);
		if (queries.length >= 4) break;
	}
	const siteLines = [];
	for (const site of sites) {
		const line = `· ${site}`;
		if (site && !siteLines.includes(line)) siteLines.push(line);
		if (siteLines.length >= 8) break;
	}
	return [heading, ...queries, ...siteLines, ...(failed ? ['Search failed'] : [])];
}

export function looksLikeErrorPage(html) {
	const lower = String(html || '').toLowerCase();
	if (lower.includes('result-link') || lower.includes('result__a')) return false;
	if (lower.includes('captcha') || lower.includes('access denied')) return true;
	return String(html || '').length > 8000 && (lower.includes('<html') || lower.includes('<!doctype'));
}

export function performTool(name, argsJson, get) {
	let args = {};
	try {
		const parsed = JSON.parse(argsJson || '{}');
		if (parsed && typeof parsed === 'object') args = parsed;
	} catch {
		return { text: 'Invalid tool arguments.', sites: [], failed: true };
	}
	if (name === 'web_search') {
		const url = searchUrl(args.query);
		if (!url) return { text: 'Need a query.', sites: [], failed: true };
		const html = get(url);
		if (!html) return { text: 'Search failed.', sites: [], failed: true };
		if (looksLikeErrorPage(html)) return { text: 'Search failed.', sites: [], failed: true };
		const hits = parseDuckDuckGo(html);
		return { text: formatHits(hits), sites: hostsFromHits(hits), failed: false };
	}
	if (name === 'web_fetch') {
		const page = publicPageUrl(args.url);
		const host = hostOf(page);
		return { text: page ? 'Page could not be read.' : 'Only public HTTPS pages.', sites: host ? [host] : [], failed: true };
	}
	if (name === 'calculate') return { text: calculate(args.expression), sites: [], failed: false };
	return { text: 'Unknown tool.', sites: [], failed: true };
}

export function toolStep(calls, round, tools, maxRounds = 2) {
	if (!calls?.length || !tools) return 'answer';
	if (round >= maxRounds) return 'finish';
	return 'run';
}

export function parseDuckDuckGo(html) {
	const raw = String(html || '');
	const hits = [];
	const re = /<a\b([^>]*class=['"][^'"]*(?:result__a|result-link)[^'"]*['"][^>]*)>([\s\S]*?)<\/a>/gi;
	let match;
	while ((match = re.exec(raw)) && hits.length < 5) {
		const href = /href=['"]([^'"]+)['"]/i.exec(match[1])?.[1] || '';
		const url = publicPageUrl(unwrapDdg(href));
		if (!url) continue;
		const after = raw.slice(match.index + match[0].length, match.index + match[0].length + 800);
		const snippet = /<(?:a|td)\b[^>]*class=['"][^'"]*result[_-]snippet[^'"]*['"][^>]*>([\s\S]*?)<\/(?:a|td)>/i.exec(after);
		hits.push({
			title: decodeEntities(match[2]).slice(0, 160) || url,
			url,
			snippet: snippet ? decodeEntities(snippet[1]).slice(0, 240) : '',
		});
	}
	return hits;
}

export function formatHits(hits) {
	if (!hits?.length) return 'No results.';
	return hits
		.map((hit, index) => {
			const lines = [`${index + 1}. ${hit.title}`, `   ${hit.url}`];
			if (hit.snippet) lines.push(`   ${hit.snippet}`);
			return lines.join('\n');
		})
		.join('\n');
}

function stripScriptStyle(html) {
	const src = String(html || '');
	const lower = src.toLowerCase();
	let out = '';
	let pos = 0;
	while (pos < src.length) {
		const open = lower.indexOf('<', pos);
		if (open < 0) {
			out += src.slice(pos);
			break;
		}
		out += src.slice(pos, open);
		const tag = lower.startsWith('<script', open) ? 'script' : lower.startsWith('<style', open) ? 'style' : '';
		const nextCh = tag ? lower[open + 1 + tag.length] || '' : '';
		if (tag && (!nextCh || /[\s/>]/.test(nextCh))) {
			const openEnd = lower.indexOf('>', open + 1 + tag.length);
			if (openEnd < 0) break;
			const closeMarker = `</${tag}`;
			const closeIdx = lower.indexOf(closeMarker, openEnd + 1);
			if (closeIdx < 0) {
				out += ' ';
				break;
			}
			const closeEnd = lower.indexOf('>', closeIdx + closeMarker.length);
			out += ' ';
			pos = closeEnd < 0 ? src.length : closeEnd + 1;
			continue;
		}
		out += '<';
		pos = open + 1;
	}
	return out;
}

export function stripHtml(html) {
	return stripScriptStyle(html)
		.replace(/<[^>]+>/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&nbsp;/g, ' ')
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/\s+/g, ' ')
		.trim();
}

export function calculate(raw) {
	const expr = String(raw || '').trim();
	if (!expr || expr.length > 200 || !/^[\d\s.+\-*/%()a-z,]+$/i.test(expr)) return 'Could not calculate.';
	try {
		const parser = new Calc(expr);
		const value = parser.parse();
		if (!parser.done() || !Number.isFinite(value)) return 'Could not calculate.';
		if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
		return String(Math.round(value * 1e10) / 1e10);
	} catch {
		return 'Could not calculate.';
	}
}

class Calc {
	constructor(src) {
		this.src = src;
		this.i = 0;
	}

	done() {
		this.skip();
		return this.i >= this.src.length;
	}

	skip() {
		while (this.src[this.i] === ' ') this.i += 1;
	}

	parse() {
		const value = this.expr();
		this.skip();
		return value;
	}

	expr() {
		let value = this.term();
		for (;;) {
			this.skip();
			const op = this.src[this.i];
			if (op !== '+' && op !== '-') break;
			this.i += 1;
			const right = this.term();
			value = op === '+' ? value + right : value - right;
		}
		return value;
	}

	term() {
		let value = this.unary();
		for (;;) {
			this.skip();
			const op = this.src[this.i];
			if (op !== '*' && op !== '/' && op !== '%') break;
			this.i += 1;
			const right = this.unary();
			if ((op === '/' || op === '%') && right === 0) throw new Error('div0');
			value = op === '*' ? value * right : op === '/' ? value / right : value % right;
		}
		return value;
	}

	unary() {
		this.skip();
		if (this.src[this.i] === '+') {
			this.i += 1;
			return this.unary();
		}
		if (this.src[this.i] === '-') {
			this.i += 1;
			return -this.unary();
		}
		return this.primary();
	}

	primary() {
		this.skip();
		if (this.src[this.i] === '(') {
			this.i += 1;
			const value = this.expr();
			this.skip();
			if (this.src[this.i] !== ')') throw new Error('paren');
			this.i += 1;
			return value;
		}
		if (/[a-z]/i.test(this.src[this.i] || '')) return this.call();
		return this.number();
	}

	call() {
		const start = this.i;
		while (/[a-z]/i.test(this.src[this.i] || '')) this.i += 1;
		const name = this.src.slice(start, this.i).toLowerCase();
		this.skip();
		if (this.src[this.i] !== '(') throw new Error('call');
		this.i += 1;
		const arg = this.expr();
		this.skip();
		if (this.src[this.i] !== ')') throw new Error('call');
		this.i += 1;
		if (name === 'sqrt') {
			if (arg < 0) throw new Error('sqrt');
			return Math.sqrt(arg);
		}
		if (name === 'abs') return Math.abs(arg);
		throw new Error('fn');
	}

	number() {
		const start = this.i;
		if (this.src[this.i] === '.') this.i += 1;
		while (/[0-9]/.test(this.src[this.i] || '')) this.i += 1;
		if (this.src[this.i] === '.') {
			this.i += 1;
			while (/[0-9]/.test(this.src[this.i] || '')) this.i += 1;
		}
		if (this.i === start) throw new Error('num');
		const value = Number(this.src.slice(start, this.i));
		if (!Number.isFinite(value)) throw new Error('num');
		return value;
	}
}
