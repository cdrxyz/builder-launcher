import {
	AI_TIMEOUT_MS,
	SYSTEM,
	XAI_OAUTH,
	anthropicTools,
	calculate,
	chatRoot,
	continueAnthropic,
	continueOpenAi,
	droppedFields,
	droppedLegacyParams,
	hermesResolvedUrls,
	isPublicHttps,
	llmError,
	openaiTools,
	parseHermesModelValue,
	parseHermesModelsCatalog,
	parseHermesStreamEvent,
	parseModelTurn,
	parseRefresh,
	performTool,
	planUpstream,
	privacyExtra,
	publicPageUrl,
	readHermesSse,
	searchActivity,
	searchUrl,
	looksLikeErrorPage,
	chatDisplay,
	hostOf,
	stripHtml,
	toolStep,
	speakPieces,
	ttsSpeed,
	voiceId,
} from '../../website/public/web/ai.js';
import { isSafeHttpsUrl, isSafePublicUrl, jsonError, readBoundedBytes, readBoundedJson, readBoundedText, safeFetch } from './safe.ts';

type Turn = { role: string; content: string };
type Plan = {
	error?: string;
	provider?: string;
	kind: string;
	url: string;
	model: string;
	bearer: string;
	oauth: boolean;
	extraHeaders: Record<string, string>;
	messages: Turn[];
	webUrl: string;
	apiBase: string;
	keyOptional: boolean;
};

export function planChat(body: Record<string, unknown>): Plan {
	return planUpstream(body) as Plan;
}

export async function handleAi(request: Request, url: URL): Promise<Response | null> {
	if (url.pathname === '/api/ai/chat' && request.method === 'POST') return aiChat(request);
	if (url.pathname === '/api/ai/refresh' && request.method === 'POST') return aiRefresh(request);
	if (url.pathname === '/api/ai/speech' && request.method === 'POST') return aiSpeech(request);
	if (url.pathname === '/api/ai/hermes/probe' && request.method === 'POST') return aiHermesProbe(request);
	if (url.pathname === '/api/ai/hermes/models' && request.method === 'POST') return aiHermesModels(request);
	if (url.pathname === '/api/ai/hermes/approval' && request.method === 'POST') return aiHermesApproval(request);
	if (url.pathname === '/api/ai/hermes/clarify' && request.method === 'POST') return aiHermesClarify(request);
	return null;
}

const SPEECH_TIMEOUT_MS = 5 * 60 * 1000;
const SPEECH_MAX_BYTES = 32_000_000;
const MAX_AI_RESPONSE_BYTES = 2_000_000;

export function scrubSecrets(text: string): string {
	return String(text || '')
		.replace(/\b(?:sk|xai)-[A-Za-z0-9._-]{3,}/gi, '[redacted]')
		.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [redacted]');
}

export class SpeechHttpError extends Error {
	status: number;
	detail: string;

	constructor(status: number, detail = '') {
		const clean = scrubSecrets(detail).trim();
		super(clean ? `Speech HTTP ${status}: ${clean}` : `Speech HTTP ${status}`);
		this.name = 'SpeechHttpError';
		this.status = status;
		this.detail = clean;
	}
}

export function speechErrorDetail(raw: string): string {
	const trimmed = String(raw || '').trim();
	if (!trimmed || /^<(?:!doctype|html)/i.test(trimmed)) return '';
	try {
		const data = JSON.parse(trimmed) as Record<string, unknown>;
		const err = data.error;
		const nested =
			err && typeof err === 'object' && 'message' in err ? String((err as { message?: unknown }).message || '') : '';
		const msg =
			(typeof err === 'string' ? err : nested) ||
			(typeof data.message === 'string' ? data.message : '') ||
			(typeof data.code === 'string' ? data.code : '');
		const flat = scrubSecrets(msg).replace(/\s+/g, ' ').trim();
		if (flat && !/[<>]/.test(flat)) return flat.slice(0, 120);
	} catch {
		// Non-JSON upstream error body.
	}
	return '';
}

export async function xaiSpeechBytes(text: string, voice: string, bearer: string, speed = 1): Promise<ArrayBuffer> {
	const res = await fetch('https://api.x.ai/v1/tts', {
		method: 'POST',
		headers: {
			authorization: `Bearer ${bearer}`,
			'content-type': 'application/json',
			accept: 'audio/mpeg',
			'user-agent': SEARCH_UA,
		},
		body: JSON.stringify({
			text,
			voice_id: voiceId(voice),
			language: 'en',
			speed: ttsSpeed(speed),
			text_normalization: true,
			output_format: { codec: 'mp3', sample_rate: 24000, bit_rate: 64000 },
		}),
		signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
	});
	if (!res.ok) {
		const raw = (await readBoundedText(res, 16_000).catch(() => '')) || '';
		throw new SpeechHttpError(res.status, speechErrorDetail(raw));
	}
	const bytes = await readBoundedBytes(res, SPEECH_MAX_BYTES);
	if (!bytes || bytes.byteLength < 64) throw new Error('Speech reply was empty');
	if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
		return bytes.buffer;
	}
	return bytes.slice().buffer;
}

async function aiSpeech(request: Request): Promise<Response> {
	const parsed = await readBoundedJson<Record<string, unknown>>(request, 65_536);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'Invalid JSON', parsed.status);
	const body = parsed.value;
	const provider = String(body.provider || '').toUpperCase();
	const bearer = String(body.bearer || '').trim();
	const text = speakPieces(String(body.text || ''), 1500)[0] || '';
	if (!text) return jsonError('Nothing to speak');
	if (!bearer) return jsonError('Sign in or paste an API key in settings.');
	const speed = ttsSpeed(body.speed);
	try {
		if (provider === 'XAI') {
			try {
				const audio = await xaiSpeechBytes(text, voiceId(body.voice), bearer, speed);
				return new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } });
			} catch (err) {
				const message = scrubSecrets(err instanceof Error ? err.message : 'Speech timed out');
				return jsonError(message, message.includes('timed') ? 504 : 502);
			}
		}
		if (provider === 'GROQ') {
			const res = await fetch('https://api.groq.com/openai/v1/audio/speech', {
				method: 'POST',
				headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'audio/wav' },
				body: JSON.stringify({ model: 'playai-tts', input: text, voice: 'Celeste-PlayAI', response_format: 'wav' }),
				signal: AbortSignal.timeout(AI_TIMEOUT_MS),
			});
			if (!res.ok) {
				try { await res.body?.cancel(); } catch { /* ignore */ }
				return jsonError(`Speech HTTP ${res.status}`, 502);
			}
			const bytes = await readBoundedBytes(res, 8_000_000);
			if (!bytes || bytes.byteLength < 64) return jsonError('Speech reply was empty', 502);
			return new Response(bytes, { headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store' } });
		}
		return jsonError('This provider has no speech.');
	} catch {
		return jsonError('Speech timed out', 504);
	}
}

async function aiChat(request: Request): Promise<Response> {
	const parsed = await readBoundedJson<Record<string, unknown>>(request, 1_000_000);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'Invalid JSON', parsed.status);
	const body = parsed.value;
	const plan = planChat(body);
	if (plan.error) return jsonError(plan.error);
	if (!plan.bearer && plan.kind !== 'hermes' && !plan.keyOptional) {
		return jsonError('Sign in or paste an API key in settings.');
	}
	const encoder = new TextEncoder();
	const stream = new ReadableStream({
		async start(controller) {
			const send = (event: string, data: unknown) => {
				controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
			};
			const onProgress = (lines: string[]) => {
				if (lines.length) send('search', { lines });
			};
			try {
				const text =
					plan.kind === 'hermes'
						? await hermesAsk(plan, send)
						: plan.kind === 'anthropic'
							? await anthropicAsk(plan, onProgress)
							: await openaiAsk(plan, onProgress);
				send('done', { text: chatDisplay(text) });
			} catch {
				send('done', { text: 'Could not reach the model.' });
			}
			controller.close();
		},
	});
	return new Response(stream, {
		headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
	});
}

async function aiRefresh(request: Request): Promise<Response> {
	const parsed = await readBoundedJson<{ provider?: string; refreshToken?: string }>(request, 16_384);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'Invalid JSON', parsed.status);
	const body = parsed.value;
	if (String(body?.provider || '').toUpperCase() !== 'XAI') return jsonError('This provider has no web refresh.');
	const refresh = String(body?.refreshToken || '');
	if (!refresh) return jsonError('Refresh token is required');
	const form = new URLSearchParams({
		grant_type: 'refresh_token',
		refresh_token: refresh,
		client_id: XAI_OAUTH.clientId,
	});
	const res = await fetch(XAI_OAUTH.tokenUrl, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
		body: form,
		signal: AbortSignal.timeout(AI_TIMEOUT_MS),
	});
	const raw = (await readBoundedText(res, 64_000)) || '';
	if (!res.ok) return jsonError('OAuth refresh failed', 502);
	const tokens = parseRefresh(raw, Date.now(), refresh);
	if (!tokens) return jsonError('OAuth refresh failed', 502);
	return Response.json(tokens, { headers: { 'cache-control': 'no-store' } });
}

const TOOL_ROUNDS = 2;
const TOOL_FETCH_MS = 8_000;
const SEARCH_UA = 'BuilderLauncher/0.1 (+https://cdr.xyz)';

const REASONING_MODEL = /^(o[1-9]|gpt-5)/i;

function openaiBody(
	model: string,
	messages: unknown[],
	extra: Record<string, unknown>,
	tools: boolean,
	omitLegacyParams = false,
) {
	const reasoning = omitLegacyParams || REASONING_MODEL.test(model.trim());
	const body: Record<string, unknown> = {
		model,
		messages,
		stream: false,
		...extra,
	};
	if (reasoning) {
		body.max_completion_tokens = 2048;
	} else {
		body.max_tokens = 2048;
		body.temperature = 0.4;
	}
	if (tools) {
		body.tools = openaiTools();
		body.tool_choice = 'auto';
	}
	return JSON.stringify(body);
}

async function openaiAsk(plan: Plan, onProgress?: (lines: string[]) => void): Promise<string> {
	const root = chatRoot(plan.url);
	const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
	if (plan.bearer) headers.authorization = `Bearer ${plan.bearer}`;
	Object.assign(headers, plan.extraHeaders);
	return toolLoop(plan.provider || '', [{ role: 'system', content: SYSTEM }, ...plan.messages], 'openai', async (messages, extra, tools, omitLegacyParams) => {
		const { response: res } = await safeFetch(
			`${root}/chat/completions`,
			{
				method: 'POST',
				headers,
				body: openaiBody(plan.model, messages, extra, tools, omitLegacyParams),
				signal: AbortSignal.timeout(AI_TIMEOUT_MS),
			},
			isSafeHttpsUrl,
			3,
		);
		const raw = await readBoundedText(res, MAX_AI_RESPONSE_BYTES);
		if (raw === null) return { ok: false, status: 502, raw: '' };
		return { ok: res.ok, status: res.status, raw };
	}, onProgress);
}

async function anthropicAsk(plan: Plan, onProgress?: (lines: string[]) => void): Promise<string> {
	const root = plan.url.replace(/\/+$/, '');
	const url = root.endsWith('/v1') ? `${root}/messages` : `${root}/v1/messages`;
	const headers: Record<string, string> = {
		'content-type': 'application/json',
		accept: 'application/json',
		'anthropic-version': '2023-06-01',
	};
	if (plan.bearer) {
		if (plan.oauth) {
			headers.authorization = `Bearer ${plan.bearer}`;
			headers['anthropic-beta'] = 'oauth-2024-10-22';
		} else {
			headers['x-api-key'] = plan.bearer;
		}
	}
	return toolLoop(plan.provider || '', plan.messages, 'anthropic', async (messages, _extra, tools) => {
		const body: Record<string, unknown> = {
			model: plan.model,
			max_tokens: 2048,
			stream: false,
			system: SYSTEM,
			messages,
		};
		if (tools) body.tools = anthropicTools();
		const { response: res } = await safeFetch(
			url,
			{
				method: 'POST',
				headers,
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(AI_TIMEOUT_MS),
			},
			isSafeHttpsUrl,
			3,
		);
		const raw = await readBoundedText(res, MAX_AI_RESPONSE_BYTES);
		if (raw === null) return { ok: false, status: 502, raw: '' };
		return { ok: res.ok, status: res.status, raw };
	}, onProgress);
}

async function toolLoop(
	provider: string,
	start: unknown[],
	kind: 'openai' | 'anthropic',
	post: (
		messages: unknown[],
		extra: Record<string, unknown>,
		tools: boolean,
		omitLegacyParams: boolean,
	) => Promise<{ ok: boolean; status: number; raw: string }>,
	onProgress?: (lines: string[]) => void,
): Promise<string> {
	let messages = start;
	let privacy = true;
	let tools = true;
	let omitLegacyParams = false;
	let strips = 0;
	let round = 0;
	while (round <= TOOL_ROUNDS) {
		const extra = privacy ? privacyExtra(provider) : {};
		const res = await post(messages, extra, tools, omitLegacyParams);
		if (!res.ok) {
			const drop = res.status === 400 ? droppedFields(res.raw) : { privacy: false, tools: false };
			const dropParams = res.status === 400 && droppedLegacyParams(res.raw);
			const canStrip = (drop.privacy && privacy) || (drop.tools && tools) || (dropParams && !omitLegacyParams);
			if (canStrip && strips < 3) {
				if (drop.privacy) privacy = false;
				if (drop.tools) tools = false;
				if (dropParams) omitLegacyParams = true;
				strips += 1;
				continue;
			}
			return llmError(res.status, res.raw);
		}
		const turn = parseModelTurn(res.raw, kind);
		if (!turn) return 'Empty reply from the model.';
		const step = toolStep(turn.calls, round, tools, TOOL_ROUNDS);
		if (step === 'answer') return chatDisplay(turn.text || 'Empty reply from the model.');
		const calls = turn.calls.slice(0, 4) as Array<{ id: string; name: string; arguments: string }>;
		const started = searchActivity(calls);
		if (started.length) onProgress?.(started);
		const sites: string[] = [];
		let failed = false;
		const outcomes = await Promise.all(calls.map((call) => runTool(call.name, call.arguments)));
		const results = calls.map((call, idx: number) => {
			const outcome = outcomes[idx];
			sites.push(...outcome.sites);
			if (outcome.failed && (call.name === 'web_search' || call.name === 'web_fetch')) failed = true;
			return { id: call.id, content: outcome.text };
		});
		const lines = searchActivity(calls, sites, failed);
		if (lines.length) onProgress?.(lines);
		const trimmedTurn = calls.length === turn.calls.length ? turn : { ...turn, calls };
		messages = kind === 'anthropic' ? continueAnthropic(messages, trimmedTurn, results) : continueOpenAi(messages, trimmedTurn, results);
		if (step === 'finish') tools = false;
		else round += 1;
	}
	return 'Empty reply from the model.';
}

type ToolOutcome = { text: string; sites: string[]; failed: boolean };

async function runTool(name: string, argsJson: string): Promise<ToolOutcome> {
	let args: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(argsJson || '{}');
		if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>;
	} catch {
		return { text: 'Invalid tool arguments.', sites: [], failed: true };
	}
	if (name === 'web_search') return searchWeb(String(args.query || ''));
	if (name === 'web_fetch') {
		const raw = String(args.url || '');
		const text = await fetchPage(raw);
		const host = hostOf(publicPageUrl(raw));
		const failed = text === 'Page could not be read.' || text === 'Only public HTTPS pages.';
		return { text, sites: host ? [host] : [], failed };
	}
	if (name === 'calculate') return { text: calculate(String(args.expression || '')), sites: [], failed: false };
	return { text: 'Unknown tool.', sites: [], failed: true };
}

async function searchWeb(query: string): Promise<ToolOutcome> {
	const url = searchUrl(query);
	if (!url) return { text: 'Need a query.', sites: [], failed: true };
	try {
		const res = await fetch(url, {
			headers: { 'user-agent': SEARCH_UA, accept: 'text/html' },
			signal: AbortSignal.timeout(TOOL_FETCH_MS),
		});
		if (!res.ok) {
			try { await res.body?.cancel(); } catch { /* ignore */ }
			return { text: 'Search failed.', sites: [], failed: true };
		}
		const html = await readBoundedText(res, 500_000);
		if (!html) return { text: 'Search failed.', sites: [], failed: true };
		return performTool('web_search', JSON.stringify({ query }), () => html);
	} catch {
		return { text: 'Search failed.', sites: [], failed: true };
	}
}

async function fetchPage(raw: string): Promise<string> {
	let url = publicPageUrl(raw);
	if (!url) return 'Only public HTTPS pages.';
	try {
		for (let hop = 0; hop < 3; hop++) {
			const res = await fetch(url, {
				headers: { 'user-agent': SEARCH_UA, accept: 'text/html,text/plain,application/json' },
				redirect: 'manual',
				signal: AbortSignal.timeout(TOOL_FETCH_MS),
			});
			if (res.status >= 300 && res.status < 400) {
				const loc = res.headers.get('location');
				try { await res.body?.cancel(); } catch { /* ignore */ }
				if (!loc) return 'Page could not be read.';
				const next = publicPageUrl(new URL(loc, url).toString());
				if (!next) return 'Only public HTTPS pages.';
				url = next;
				continue;
			}
			if (!res.ok) {
				try { await res.body?.cancel(); } catch { /* ignore */ }
				return 'Page could not be read.';
			}
			const type = res.headers.get('content-type') || '';
			if (type && !/text\/|json|xml/.test(type)) {
				try { await res.body?.cancel(); } catch { /* ignore */ }
				return 'Page is not text.';
			}
			const bytes = await readBoundedBytes(res, 160_000);
			if (!bytes) return 'Page could not be read.';
			const text = new TextDecoder().decode(bytes.subarray(0, 80_000));
			if (looksLikeErrorPage(text)) return 'Page could not be read.';
			const plain = /json|xml/.test(type) ? text : stripHtml(text);
			return plain.replace(/\s+/g, ' ').trim().slice(0, 6000) || 'Page was empty.';
		}
		return 'Page could not be read.';
	} catch {
		return 'Page could not be read.';
	}
}

class CookieJar {
	private readonly rows = new Map<string, string>();

	store(res: Response) {
		const lines = res.headers.getSetCookie?.() || [];
		for (const line of lines) {
			const pair = line.split(';')[0];
			const eq = pair.indexOf('=');
			if (eq <= 0) continue;
			this.rows.set(pair.slice(0, eq), pair.slice(eq + 1));
		}
	}

	header(): string {
		return [...this.rows.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
	}
}

async function hermesAuthenticate(jar: CookieJar, root: string, password: string): Promise<string | null> {
	const status = await hermesFetch(jar, `${root}/api/auth/status`, password, undefined, 'application/json');
	if (!status) return 'Could not reach the Web UI.';
	const authed = status.code >= 200 && status.code < 300 && /"authenticated"\s*:\s*true/.test(status.body);
	const needsLogin = !authed && (status.code === 401 || status.code === 403 || /"password_required"\s*:\s*true/.test(status.body));
	if (needsLogin) {
		if (!password) return 'Web UI needs a password in settings.';
		const login = await hermesFetch(jar, `${root}/api/auth/login`, password, JSON.stringify({ password }));
		if (!login) return 'Could not reach the Web UI.';
		if (login.code === 401 || login.code === 403) return 'Web UI password was rejected.';
		if (login.code < 200 || login.code >= 300) return llmError(login.code, login.body);
	}
	return null;
}

const HERMES_POLL_INTERVAL_MS = 1500;

async function hermesAsk(plan: Plan, send?: (event: string, data: unknown) => void): Promise<string> {
	const root = (plan.webUrl || plan.url).replace(/\/+$/, '');
	if (!isPublicHttps(root)) return 'The web app can only reach a public HTTPS host. A LAN box stays on the phone.';
	const jar = new CookieJar();
	const password = plan.bearer;
	const authErr = await hermesAuthenticate(jar, root, password);
	if (authErr) return authErr;

	const selected = parseHermesModelValue(plan.model);
	const sessionBody: Record<string, unknown> = {};
	if (selected.model) {
		sessionBody.model = selected.model;
		if (selected.providerId) sessionBody.model_provider = selected.providerId;
	}
	const session = await hermesFetch(jar, `${root}/api/session/new`, password, JSON.stringify(sessionBody));
	if (!session) return 'Could not reach the Web UI.';
	if (session.code < 200 || session.code >= 300) return llmError(session.code, session.body);
	const sessionId = jsonField(session.body, 'session_id');
	if (!sessionId) return 'Web UI did not return a session.';
	send?.('session', { sessionId });

	const message = plan.messages.map((row) => `${row.role === 'user' ? 'User' : 'Assistant'}: ${row.content}`).join('\n\n');
	const prompt = plan.messages.length === 1 ? plan.messages[0].content : message;
	const startPayload: Record<string, unknown> = { session_id: sessionId, message: prompt };
	if (selected.model) {
		startPayload.model = selected.model;
		if (selected.providerId) startPayload.model_provider = selected.providerId;
		startPayload.explicit_model_pick = true;
	}
	const start = await hermesFetch(jar, `${root}/api/chat/start`, password, JSON.stringify(startPayload));
	if (!start) return 'Could not reach the Web UI.';
	if (start.code < 200 || start.code >= 300) return llmError(start.code, start.body);
	const streamId = jsonField(start.body, 'stream_id');
	if (!streamId) return 'Web UI did not return a stream.';

	const streamUrl = `${root}/api/chat/stream?stream_id=${encodeURIComponent(streamId)}`;
	const headers: Record<string, string> = { accept: 'text/event-stream' };
	if (password) headers.authorization = `Bearer ${password}`;
	const cookie = jar.header();
	if (cookie) headers.cookie = cookie;

	let streamRes: Response;
	try {
		const fetched = await safeFetch(
			streamUrl,
			{ method: 'GET', headers, signal: AbortSignal.timeout(AI_TIMEOUT_MS * 2) },
			isSafeHttpsUrl,
			3,
		);
		streamRes = fetched.response;
		jar.store(streamRes);
	} catch {
		return 'Could not reach the Web UI.';
	}

	if (streamRes.status < 200 || streamRes.status >= 300) {
		const errBody = (await readBoundedText(streamRes, 64_000).catch(() => '')) || '';
		return llmError(streamRes.status, errBody);
	}
	if (!streamRes.body) {
		const raw = (await readBoundedText(streamRes, MAX_AI_RESPONSE_BYTES).catch(() => '')) || '';
		return readHermesSse(raw);
	}

	let lastApprovalSig = '';
	let lastClarifySig = '';
	let streamClosed = false;
	let pollTimer: ReturnType<typeof setTimeout> | null = null;
	let pollInFlight = false;

	const emitPending = async () => {
		if (!send || streamClosed || pollInFlight) return;
		pollInFlight = true;
		try {
			const encSession = encodeURIComponent(sessionId);
			const [appRes, clrRes] = await Promise.all([
				hermesFetch(jar, `${root}/api/approval/pending?session_id=${encSession}`, password, undefined, 'application/json', 4_000),
				hermesFetch(jar, `${root}/api/clarify/pending?session_id=${encSession}`, password, undefined, 'application/json', 4_000),
			]);
			if (streamClosed) return;
			if (appRes && appRes.code >= 200 && appRes.code < 300) {
				const parsed = parseHermesStreamEvent('approval', appRes.body) as {
					type: string;
					pending?: unknown;
					pendingCount?: number;
				};
				if (parsed.type === 'approval') {
					const sig = JSON.stringify(parsed.pending || null);
					if (sig !== lastApprovalSig) {
						lastApprovalSig = sig;
						send('approval', { sessionId, pending: parsed.pending ?? null, pendingCount: parsed.pendingCount ?? 0 });
					}
				}
			}
			if (clrRes && clrRes.code >= 200 && clrRes.code < 300) {
				const parsed = parseHermesStreamEvent('clarify', clrRes.body) as {
					type: string;
					pending?: unknown;
					pendingCount?: number;
				};
				if (parsed.type === 'clarify') {
					const sig = JSON.stringify(parsed.pending || null);
					if (sig !== lastClarifySig) {
						lastClarifySig = sig;
						send('clarify', { sessionId, pending: parsed.pending ?? null, pendingCount: parsed.pendingCount ?? 0 });
					}
				}
			}
		} catch {
			// Best-effort side-channel polling.
		} finally {
			pollInFlight = false;
			if (!streamClosed) {
				pollTimer = setTimeout(() => {
					void emitPending();
				}, HERMES_POLL_INTERVAL_MS);
			}
		}
	};

	if (send) {
		pollTimer = setTimeout(() => {
			void emitPending();
		}, HERMES_POLL_INTERVAL_MS);
	}

	const reader = streamRes.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let totalBytes = 0;
	let acc = '';
	let streamError = '';
	let pendingDelta = false;
	const flushDelta = () => {
		if (pendingDelta) {
			pendingDelta = false;
			send?.('delta', { text: acc });
		}
	};

	const consumeFrame = (frame: string) => {
		const trimmed = frame.trim();
		if (!trimmed) return;
		const lines = trimmed.split(/\r?\n/);
		let eventName = 'message';
		const dataLines: string[] = [];
		for (const line of lines) {
			if (line.startsWith('event:')) eventName = line.slice(6).trim() || 'message';
			else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
		}
		if (!dataLines.length && eventName === 'message') return;
		const parsed = parseHermesStreamEvent(eventName, dataLines.join('\n')) as {
			type: string;
			text?: string;
			alreadyStreamed?: boolean;
			pending?: unknown;
			pendingCount?: number;
			message?: string;
		};
		if (parsed.type === 'token' && parsed.text) {
			acc += parsed.text;
			pendingDelta = true;
		} else if (parsed.type === 'tool') {
			flushDelta();
			send?.('tool', parsed);
		} else if (parsed.type === 'tool_complete') {
			flushDelta();
			send?.('tool_complete', parsed);
		} else if (parsed.type === 'reasoning' && parsed.text) {
			flushDelta();
			send?.('reasoning', { text: parsed.text });
		} else if (parsed.type === 'interim' && parsed.text) {
			flushDelta();
			send?.('interim', { text: parsed.text, alreadyStreamed: Boolean(parsed.alreadyStreamed) });
		} else if (parsed.type === 'approval') {
			flushDelta();
			lastApprovalSig = JSON.stringify(parsed.pending || null);
			send?.('approval', { sessionId, pending: parsed.pending ?? null, pendingCount: parsed.pendingCount ?? 0 });
		} else if (parsed.type === 'clarify') {
			flushDelta();
			lastClarifySig = JSON.stringify(parsed.pending || null);
			send?.('clarify', { sessionId, pending: parsed.pending ?? null, pendingCount: parsed.pendingCount ?? 0 });
		} else if (parsed.type === 'error') {
			flushDelta();
			streamError = parsed.message || 'Web UI stream error.';
		}
	};

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value) {
				totalBytes += value.byteLength;
				if (totalBytes > MAX_AI_RESPONSE_BYTES) {
					try {
						await reader.cancel();
					} catch {
						/* ignore */
					}
					break;
				}
				buffer += decoder.decode(value, { stream: true });
				const parts = buffer.split(/\r?\n\r?\n/);
				buffer = parts.pop() || '';
				for (const part of parts) consumeFrame(part);
				flushDelta();
			}
		}
		buffer += decoder.decode();
		if (buffer.trim()) {
			for (const part of buffer.split(/\r?\n\r?\n/)) consumeFrame(part);
		}
		flushDelta();
	} catch {
		if (!acc && !streamError) streamError = 'Could not reach the Web UI.';
	} finally {
		streamClosed = true;
		if (pollTimer) clearTimeout(pollTimer);
	}

	if (streamError) return streamError;
	return acc || 'Empty reply from the model.';
}

function jsonField(raw: string, key: string): string {
	try {
		const obj = JSON.parse(raw);
		const direct = obj?.[key];
		if (typeof direct === 'string' && direct) return direct;
		const nested = obj?.session?.[key];
		return typeof nested === 'string' ? nested : '';
	} catch {
		return '';
	}
}

async function hermesFetch(
	jar: CookieJar,
	url: string,
	password: string,
	body?: string,
	accept = 'application/json',
	timeoutMs = AI_TIMEOUT_MS,
): Promise<{ code: number; body: string } | null> {
	const headers: Record<string, string> = { accept };
	if (password) headers.authorization = `Bearer ${password}`;
	const cookie = jar.header();
	if (cookie) headers.cookie = cookie;
	if (body) headers['content-type'] = 'application/json';
	try {
		const { response: res } = await safeFetch(
			url,
			{
				method: body ? 'POST' : 'GET',
				headers,
				body,
				signal: AbortSignal.timeout(timeoutMs),
			},
			isSafeHttpsUrl,
			3,
		);
		jar.store(res);
		const text = await readBoundedText(res, MAX_AI_RESPONSE_BYTES);
		if (text === null) return null;
		return { code: res.status, body: text };
	} catch {
		return null;
	}
}

const HERMES_PROBE_TIMEOUT_MS = 8_000;

type ProbeResult = {
	ok: boolean;
	mode: string;
	status: number;
	message: string;
	webUrl: string;
	apiBase: string;
	error?: string;
};

function validateHermesProbeUrl(raw: string): { ok: true } | { ok: false; mode: string; message: string } {
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		return { ok: false, mode: 'invalid', message: 'Enter a valid public https:// URL.' };
	}
	if (!isSafePublicUrl(raw)) {
		return {
			ok: false,
			mode: 'lan',
			message: 'LAN/private Hermes boxes are probed and reached directly from Android or Omarchy, not through the cloud Worker.',
		};
	}
	if (parsed.protocol !== 'https:') {
		return {
			ok: false,
			mode: 'lan',
			message: 'Cloud Worker probes require a public HTTPS URL. HTTP or LAN Hermes boxes are reached directly from Android or Omarchy.',
		};
	}
	return { ok: true };
}

async function probeFetch(
	url: string,
	apiKey: string,
	body?: string,
	accept = 'application/json',
): Promise<{ status: number; body: string } | null> {
	const headers: Record<string, string> = { accept };
	if (apiKey) headers.authorization = `Bearer ${apiKey}`;
	if (body) headers['content-type'] = 'application/json';
	try {
		const { response: res } = await safeFetch(
			url,
			{
				method: body ? 'POST' : 'GET',
				headers,
				body,
				signal: AbortSignal.timeout(HERMES_PROBE_TIMEOUT_MS),
			},
			isSafeHttpsUrl,
			3,
		);
		const bytes = await readBoundedBytes(res, 64_000);
		return { status: res.status, body: bytes ? new TextDecoder().decode(bytes) : '' };
	} catch {
		return null;
	}
}

async function probeHermesWebUi(webUrl: string, apiKey: string, apiBase: string): Promise<ProbeResult> {
	const root = webUrl.replace(/\/+$/, '');
	const authRes = await probeFetch(`${root}/api/auth/status`, apiKey);
	if (authRes && authRes.status !== 404) {
		const authed = authRes.status >= 200 && authRes.status < 300 && /"authenticated"\s*:\s*true/.test(authRes.body);
		const needsLogin =
			!authed && (authRes.status === 401 || authRes.status === 403 || /"password_required"\s*:\s*true/.test(authRes.body));
		if (authRes.status >= 200 && authRes.status < 300 && !needsLogin) {
			return { ok: true, mode: 'webui', status: authRes.status, message: 'Hermes Web UI reachable.', webUrl, apiBase };
		}
		if (needsLogin) {
			if (!apiKey) {
				return {
					ok: false,
					mode: 'webui',
					status: authRes.status,
					message: 'Hermes Web UI needs a password in settings.',
					webUrl,
					apiBase,
				};
			}
			const login = await probeFetch(`${root}/api/auth/login`, apiKey, JSON.stringify({ password: apiKey }));
			if (!login) {
				return { ok: false, mode: 'webui', status: 0, message: 'Could not reach Hermes Web UI.', webUrl, apiBase };
			}
			if (login.status === 401 || login.status === 403) {
				return {
					ok: false,
					mode: 'webui',
					status: login.status,
					message: 'Hermes Web UI password was rejected.',
					webUrl,
					apiBase,
				};
			}
			if (login.status >= 200 && login.status < 300) {
				return { ok: true, mode: 'webui', status: login.status, message: 'Hermes Web UI signed in.', webUrl, apiBase };
			}
			return {
				ok: false,
				mode: 'webui',
				status: login.status,
				message: `Hermes Web UI returned HTTP ${login.status}.`,
				webUrl,
				apiBase,
			};
		}
		return {
			ok: false,
			mode: 'webui',
			status: authRes.status,
			message: `Hermes Web UI returned HTTP ${authRes.status}.`,
			webUrl,
			apiBase,
		};
	}

	const statusRes = await probeFetch(`${root}/api/status`, apiKey);
	if (statusRes && statusRes.status >= 200 && statusRes.status < 300) {
		return { ok: true, mode: 'webui', status: statusRes.status, message: 'Hermes Web UI reachable.', webUrl, apiBase };
	}

	const rootRes = await probeFetch(`${root}/`, apiKey, undefined, 'text/html,application/json,*/*');
	if (rootRes) {
		if (rootRes.status >= 200 && rootRes.status < 300) {
			return { ok: true, mode: 'webui', status: rootRes.status, message: 'Hermes Web UI reachable.', webUrl, apiBase };
		}
		return {
			ok: false,
			mode: 'webui',
			status: rootRes.status,
			message: `Hermes Web UI returned HTTP ${rootRes.status}.`,
			webUrl,
			apiBase,
		};
	}
	return { ok: false, mode: 'webui', status: 0, message: 'Could not reach Hermes Web UI.', webUrl, apiBase };
}

async function probeHermesApi(apiBase: string, apiKey: string, webUrl: string): Promise<ProbeResult> {
	const root = chatRoot(apiBase);
	const res = await probeFetch(`${root}/models`, apiKey);
	if (!res) {
		return { ok: false, mode: 'api', status: 0, message: 'Could not reach Hermes API.', webUrl, apiBase };
	}
	if (res.status >= 200 && res.status < 300) {
		return { ok: true, mode: 'api', status: res.status, message: 'Hermes API reachable.', webUrl, apiBase };
	}
	if (res.status === 401 || res.status === 403) {
		return {
			ok: false,
			mode: 'api',
			status: res.status,
			message: apiKey ? 'Hermes API rejected the API key.' : 'Hermes API requires an API key in settings.',
			webUrl,
			apiBase,
		};
	}
	return {
		ok: false,
		mode: 'api',
		status: res.status,
		message: `Hermes API returned HTTP ${res.status}.`,
		webUrl,
		apiBase,
	};
}

async function aiHermesProbe(request: Request): Promise<Response> {
	const parsed = await readBoundedJson<Record<string, unknown>>(request, 16_384);
	if (!parsed.ok) return jsonError(parsed.status === 413 ? 'Request too large' : 'Invalid JSON', parsed.status);
	const body = parsed.value;
	const rawWeb = String(body.webUrl || '').trim().replace(/\/+$/, '');
	const rawApi = String(body.apiBase || '').trim().replace(/\/+$/, '');
	const apiKey = String(body.apiKey || '').trim();
	if (!rawWeb && !rawApi) {
		const message = 'Set a Hermes Web UI or API URL first.';
		return Response.json(
			{ ok: false, mode: 'none', status: 0, message, error: message, webUrl: '', apiBase: '' },
			{ status: 400, headers: { 'cache-control': 'no-store' } },
		);
	}
	for (const candidate of [rawWeb, rawApi].filter(Boolean)) {
		const check = validateHermesProbeUrl(candidate);
		if (!check.ok) {
			return Response.json(
				{
					ok: false,
					mode: check.mode,
					status: 0,
					message: check.message,
					error: check.message,
					webUrl: rawWeb,
					apiBase: rawApi,
				},
				{ status: 400, headers: { 'cache-control': 'no-store' } },
			);
		}
	}

	const resolved = hermesResolvedUrls({ hermesWebUrl: rawWeb, hermesBaseUrl: rawApi });
	const webUrl = resolved.webUrl;
	const apiBase = resolved.apiBase;
	const apiFirst = !rawWeb && Boolean(rawApi);

	let result: ProbeResult;
	if (apiFirst) {
		result = await probeHermesApi(apiBase, apiKey, webUrl);
		if (!result.ok && webUrl && webUrl !== apiBase && isSafeHttpsUrl(webUrl)) {
			const fallback = await probeHermesWebUi(webUrl, apiKey, apiBase);
			if (fallback.ok) result = fallback;
		}
	} else {
		result = await probeHermesWebUi(webUrl, apiKey, apiBase);
		if (!result.ok && apiBase && (rawApi || apiBase !== webUrl) && isSafeHttpsUrl(apiBase)) {
			const fallback = await probeHermesApi(apiBase, apiKey, webUrl);
			if (fallback.ok) result = fallback;
		}
	}

	return Response.json(result, { headers: { 'cache-control': 'no-store' } });
}

async function aiHermesModels(request: Request): Promise<Response> {
	const parsedBody = await readBoundedJson<Record<string, unknown>>(request, 16_384);
	if (!parsedBody.ok) return jsonError(parsedBody.status === 413 ? 'Request too large' : 'Invalid JSON', parsedBody.status);
	const body = parsedBody.value;
	const rawWeb = String(body.webUrl || '').trim().replace(/\/+$/, '');
	const rawApi = String(body.apiBase || '').trim().replace(/\/+$/, '');
	const apiKey = String(body.apiKey || '').trim();
	if (!rawWeb && !rawApi) {
		const message = 'Set a Hermes Web UI or API URL first.';
		return Response.json(
			{ ok: false, error: message, message, defaultModel: '', activeProvider: '', groups: [] },
			{ status: 400, headers: { 'cache-control': 'no-store' } },
		);
	}
	for (const candidate of [rawWeb, rawApi].filter(Boolean)) {
		const check = validateHermesProbeUrl(candidate);
		if (!check.ok) {
			return Response.json(
				{ ok: false, mode: check.mode, error: check.message, message: check.message, defaultModel: '', activeProvider: '', groups: [] },
				{ status: 400, headers: { 'cache-control': 'no-store' } },
			);
		}
	}

	const resolved = hermesResolvedUrls({ hermesWebUrl: rawWeb, hermesBaseUrl: rawApi });
	const webUrl = resolved.webUrl;
	const apiBase = resolved.apiBase;
	let lastError = 'Could not load models from Hermes.';

	if (webUrl && isSafeHttpsUrl(webUrl)) {
		const jar = new CookieJar();
		const authErr = await hermesAuthenticate(jar, webUrl, apiKey);
		if (!authErr) {
			const modelsRes = await hermesFetch(jar, `${webUrl}/api/models`, apiKey, undefined, 'application/json', HERMES_PROBE_TIMEOUT_MS);
			if (modelsRes && modelsRes.code >= 200 && modelsRes.code < 300) {
				const catalog = parseHermesModelsCatalog(modelsRes.body);
				if (catalog.groups.length) {
					return Response.json(
						{ ok: true, source: 'webui', ...catalog, message: `Loaded ${catalog.groups.reduce((n, g) => n + g.models.length, 0)} models.` },
						{ headers: { 'cache-control': 'no-store' } },
					);
				}
			}
			const provRes = await hermesFetch(jar, `${webUrl}/api/providers`, apiKey, undefined, 'application/json', HERMES_PROBE_TIMEOUT_MS);
			if (provRes && provRes.code >= 200 && provRes.code < 300) {
				const catalog = parseHermesModelsCatalog(provRes.body);
				if (catalog.groups.length) {
					return Response.json(
						{ ok: true, source: 'webui', ...catalog, message: `Loaded ${catalog.groups.reduce((n, g) => n + g.models.length, 0)} models.` },
						{ headers: { 'cache-control': 'no-store' } },
					);
				}
			}
		} else {
			lastError = authErr;
		}
	}

	if (apiBase && isSafeHttpsUrl(apiBase)) {
		const root = chatRoot(apiBase);
		const jar = new CookieJar();
		const res = await hermesFetch(jar, `${root}/models`, apiKey, undefined, 'application/json', HERMES_PROBE_TIMEOUT_MS);
		if (res && res.code >= 200 && res.code < 300) {
			const catalog = parseHermesModelsCatalog(res.body);
			return Response.json(
				{ ok: true, source: 'api', ...catalog, message: `Loaded ${catalog.groups.reduce((n, g) => n + g.models.length, 0)} models.` },
				{ headers: { 'cache-control': 'no-store' } },
			);
		}
		if (res && (res.code === 401 || res.code === 403)) {
			lastError = apiKey ? 'Hermes API rejected the API key.' : 'Hermes API requires an API key in settings.';
		}
	}

	return Response.json(
		{ ok: false, error: lastError, message: lastError, defaultModel: '', activeProvider: '', groups: [] },
		{ status: 502, headers: { 'cache-control': 'no-store' } },
	);
}

const VALID_APPROVAL_CHOICES = new Set(['once', 'session', 'always', 'deny']);

async function aiHermesApproval(request: Request): Promise<Response> {
	const parsedBody = await readBoundedJson<Record<string, unknown>>(request, 16_384);
	if (!parsedBody.ok) return jsonError(parsedBody.status === 413 ? 'Request too large' : 'Invalid JSON', parsedBody.status);
	const body = parsedBody.value;
	const rawWeb = String(body.webUrl || '').trim().replace(/\/+$/, '');
	const rawApi = String(body.apiBase || '').trim().replace(/\/+$/, '');
	const apiKey = String(body.apiKey || '').trim();
	const sessionId = String(body.sessionId || body.session_id || '').trim();
	const choice = String(body.choice || '').trim().toLowerCase();
	const approvalId = String(body.approvalId || body.approval_id || '').trim();
	if (!sessionId) return jsonError('Missing sessionId', 400);
	if (!VALID_APPROVAL_CHOICES.has(choice)) return jsonError('Invalid approval choice', 400);
	const resolved = hermesResolvedUrls({ hermesWebUrl: rawWeb, hermesBaseUrl: rawApi });
	const root = resolved.webUrl;
	if (!root) return jsonError('Set a Hermes Web UI URL first.', 400);
	const check = validateHermesProbeUrl(root);
	if (!check.ok) return jsonError(check.message, 400);

	const jar = new CookieJar();
	const authErr = await hermesAuthenticate(jar, root, apiKey);
	if (authErr) return jsonError(authErr, 401);

	const payload: Record<string, unknown> = { session_id: sessionId, choice };
	if (approvalId) payload.approval_id = approvalId;
	const res = await hermesFetch(
		jar,
		`${root}/api/approval/respond`,
		apiKey,
		JSON.stringify(payload),
		'application/json',
		HERMES_PROBE_TIMEOUT_MS,
	);
	if (!res) return jsonError('Could not reach Hermes Web UI.', 502);
	let parsed: Record<string, unknown> = {};
	try {
		parsed = JSON.parse(res.body) as Record<string, unknown>;
	} catch {
		parsed = {};
	}
	if (res.code < 200 || res.code >= 300) {
		return jsonError(String(parsed.error || parsed.message || `Hermes returned HTTP ${res.code}.`), res.code);
	}
	return Response.json({ ok: true, choice, ...parsed }, { headers: { 'cache-control': 'no-store' } });
}

async function aiHermesClarify(request: Request): Promise<Response> {
	const parsedBody = await readBoundedJson<Record<string, unknown>>(request, 32_768);
	if (!parsedBody.ok) return jsonError(parsedBody.status === 413 ? 'Request too large' : 'Invalid JSON', parsedBody.status);
	const body = parsedBody.value;
	const rawWeb = String(body.webUrl || '').trim().replace(/\/+$/, '');
	const rawApi = String(body.apiBase || '').trim().replace(/\/+$/, '');
	const apiKey = String(body.apiKey || '').trim();
	const sessionId = String(body.sessionId || body.session_id || '').trim();
	const clarifyId = String(body.clarifyId || body.clarify_id || '').trim();
	const answer = String(body.response || body.answer || '').trim();
	if (!sessionId) return jsonError('Missing sessionId', 400);
	if (!answer) return jsonError('Missing response', 400);
	const resolved = hermesResolvedUrls({ hermesWebUrl: rawWeb, hermesBaseUrl: rawApi });
	const root = resolved.webUrl;
	if (!root) return jsonError('Set a Hermes Web UI URL first.', 400);
	const check = validateHermesProbeUrl(root);
	if (!check.ok) return jsonError(check.message, 400);

	const jar = new CookieJar();
	const authErr = await hermesAuthenticate(jar, root, apiKey);
	if (authErr) return jsonError(authErr, 401);

	const payload: Record<string, unknown> = { session_id: sessionId, response: answer };
	if (clarifyId) payload.clarify_id = clarifyId;
	const res = await hermesFetch(
		jar,
		`${root}/api/clarify/respond`,
		apiKey,
		JSON.stringify(payload),
		'application/json',
		HERMES_PROBE_TIMEOUT_MS,
	);
	if (!res) return jsonError('Could not reach Hermes Web UI.', 502);
	let parsed: Record<string, unknown> = {};
	try {
		parsed = JSON.parse(res.body) as Record<string, unknown>;
	} catch {
		parsed = {};
	}
	if (res.code < 200 || res.code >= 300) {
		return jsonError(String(parsed.error || parsed.message || `Hermes returned HTTP ${res.code}.`), res.code);
	}
	return Response.json({ ok: true, response: answer, ...parsed }, { headers: { 'cache-control': 'no-store' } });
}
