import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.ts';
import { handleAi } from '../src/ai.ts';
import { handleAuth } from '../src/auth.ts';

function d1(db: DatabaseSync): D1Database {
	return {
		prepare(sql: string) {
			return {
				bind(...args: unknown[]) {
					return {
						async first() {
							return db.prepare(sql).get(...(args as never[])) ?? null;
						},
						async run() {
							const info = db.prepare(sql).run(...(args as never[]));
							return { success: true, meta: { changes: Number(info.changes ?? 0) } };
						},
					};
				},
			};
		},
	} as unknown as D1Database;
}

function probeRequest(body: Record<string, unknown>, token = ''): Request {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	if (token) headers.authorization = `Bearer ${token}`;
	return new Request('https://builder.cdr.xyz/api/ai/hermes/probe', {
		method: 'POST',
		headers,
		body: JSON.stringify(body),
	});
}

test('hermes probe requires authentication when DB is configured', async () => {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	const env = {
		DB: d1(db),
		ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
	};
	const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

	const unauth = await worker.fetch(probeRequest({ webUrl: 'https://hermes.example.com' }), env, ctx);
	assert.equal(unauth.status, 401);

	const signup = await handleAuth(
		new Request('https://builder.cdr.xyz/api/auth/signup', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ email: 'builder@example.com', password: 'longenoughpassword', code: 'test-invite' }),
		}),
		new URL('https://builder.cdr.xyz/api/auth/signup'),
		{ DB: env.DB, SIGNUP_CODE: 'test-invite' },
	);
	assert.equal(signup?.status, 200);
	const session = (await signup!.json()) as { token: string };

	const origFetch = globalThis.fetch;
	globalThis.fetch = (async () => Response.json({ authenticated: true })) as typeof fetch;
	try {
		const authed = await worker.fetch(probeRequest({ webUrl: 'https://hermes.example.com' }, session.token), env, ctx);
		assert.equal(authed.status, 200);
		const data = (await authed.json()) as { ok: boolean; mode: string; status: number };
		assert.equal(data.ok, true);
		assert.equal(data.mode, 'webui');
		assert.equal(data.status, 200);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('hermes probe rejects private/LAN and non-HTTPS URLs with a clear Android/Omarchy message without fetching', async () => {
	const origFetch = globalThis.fetch;
	let called = false;
	globalThis.fetch = (async () => {
		called = true;
		return new Response('should not happen', { status: 500 });
	}) as typeof fetch;

	try {
		for (const bad of [
			{ webUrl: 'http://192.168.1.10:9119' },
			{ webUrl: 'https://10.0.0.5:9119' },
			{ apiBase: 'https://100.64.0.10:8642' },
			{ webUrl: 'https://localhost:9119' },
			{ webUrl: 'http://hermes.example.com' },
		]) {
			const req = probeRequest(bad);
			const res = await handleAi(req, new URL(req.url));
			assert.ok(res);
			assert.equal(res.status, 400);
			const data = (await res.json()) as { ok: boolean; mode: string; message: string };
			assert.equal(data.ok, false);
			assert.equal(data.mode, 'lan');
			assert.match(data.message, /Android or Omarchy/i);
		}
		assert.equal(called, false);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('hermes probe checks public HTTPS Web UI and OpenAI-compatible API with Bearer key', async () => {
	const origFetch = globalThis.fetch;
	const seen: Array<{ url: string; auth: string | null }> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const target = String(input);
		const auth = new Headers(init?.headers).get('authorization');
		seen.push({ url: target, auth });
		if (target === 'https://hermes.example.com:9119/api/auth/status') {
			return Response.json({ password_required: true, authenticated: false });
		}
		if (target === 'https://hermes.example.com:9119/api/auth/login') {
			return Response.json({ ok: true });
		}
		if (target === 'https://api.hermes.example.com/v1/models') {
			return Response.json({ data: [{ id: 'hermes-3' }] });
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const webReq = probeRequest({ webUrl: 'https://hermes.example.com:9119', apiKey: 'pw-123' });
		const webRes = await handleAi(webReq, new URL(webReq.url));
		assert.equal(webRes?.status, 200);
		const webData = (await webRes!.json()) as { ok: boolean; mode: string; status: number; webUrl: string; apiBase: string };
		assert.equal(webData.ok, true);
		assert.equal(webData.mode, 'webui');
		assert.equal(webData.status, 200);
		assert.equal(webData.webUrl, 'https://hermes.example.com:9119');
		assert.equal(webData.apiBase, 'https://hermes.example.com:8642');

		const apiReq = probeRequest({ apiBase: 'https://api.hermes.example.com', apiKey: 'sk-hermes' });
		const apiRes = await handleAi(apiReq, new URL(apiReq.url));
		assert.equal(apiRes?.status, 200);
		const apiData = (await apiRes!.json()) as { ok: boolean; mode: string; status: number; apiBase: string };
		assert.equal(apiData.ok, true);
		assert.equal(apiData.mode, 'api');
		assert.equal(apiData.status, 200);
		assert.equal(apiData.apiBase, 'https://api.hermes.example.com');
		assert.equal(seen.some((row) => row.url === 'https://api.hermes.example.com/v1/models' && row.auth === 'Bearer sk-hermes'), true);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('hermes models endpoint returns provider-grouped models and falls back to /v1/models', async () => {
	const origFetch = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const target = String(input);
		if (target === 'https://hermes.example.com/api/auth/status') {
			return Response.json({ authenticated: true });
		}
		if (target === 'https://hermes.example.com/api/models') {
			return Response.json({
				default_model: 'claude-sonnet-4-5',
				active_provider: 'anthropic',
				groups: [
					{
						provider_id: 'anthropic',
						name: 'Anthropic',
						models: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider_id: 'anthropic' }],
					},
					{
						provider_id: 'openai',
						name: 'OpenAI',
						models: [{ id: 'gpt-4.1', name: 'GPT-4.1', provider_id: 'openai' }],
					},
				],
			});
		}
		if (target === 'https://api.hermes.example.com/v1/models') {
			return Response.json({
				data: [
					{ id: 'anthropic/claude-opus-4', owned_by: 'anthropic' },
					{ id: 'openai/gpt-4o', owned_by: 'openai' },
				],
			});
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const req = new Request('https://builder.cdr.xyz/api/ai/hermes/models', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ webUrl: 'https://hermes.example.com' }),
		});
		const res = await handleAi(req, new URL(req.url));
		assert.equal(res?.status, 200);
		const data = (await res!.json()) as {
			ok: boolean;
			defaultModel: string;
			groups: Array<{ providerId: string; name: string; models: Array<{ value: string; name: string }> }>;
		};
		assert.equal(data.ok, true);
		assert.equal(data.defaultModel, 'claude-sonnet-4-5');
		assert.equal(data.groups.length, 2);
		assert.equal(data.groups[0].name, 'Anthropic');
		assert.equal(data.groups[0].models[0].value, '@anthropic:claude-sonnet-4-5');

		const apiReq = new Request('https://builder.cdr.xyz/api/ai/hermes/models', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ apiBase: 'https://api.hermes.example.com', apiKey: 'sk-test' }),
		});
		const apiRes = await handleAi(apiReq, new URL(apiReq.url));
		assert.equal(apiRes?.status, 200);
		const apiData = (await apiRes!.json()) as { ok: boolean; source: string; groups: Array<{ name: string }> };
		assert.equal(apiData.ok, true);
		assert.equal(apiData.source, 'api');
		assert.equal(apiData.groups.length, 2);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('hermes chat streams tool calls, reasoning, approvals, and forwards model_provider', async () => {
	const origFetch = globalThis.fetch;
	let sessionBody: Record<string, unknown> = {};
	let startBody: Record<string, unknown> = {};
	let approvalBody: Record<string, unknown> = {};

	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const target = String(input);
		if (target === 'https://hermes.example.com/api/auth/status') {
			return Response.json({ authenticated: true });
		}
		if (target === 'https://hermes.example.com/api/session/new') {
			sessionBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
			return Response.json({ session_id: 'sess-42' });
		}
		if (target === 'https://hermes.example.com/api/chat/start') {
			startBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
			return Response.json({ stream_id: 'stream-9' });
		}
		if (target === 'https://hermes.example.com/api/chat/stream?stream_id=stream-9') {
			const sse = [
				'event: reasoning\ndata: {"text":"Checking workspace files"}\n\n',
				'event: tool\ndata: {"tid":"t1","name":"terminal","args":{"command":"git status"}}\n\n',
				'event: approval\ndata: {"pending":{"approval_id":"apr-1","command":"rm -rf tmp","description":"Delete temp folder"},"pending_count":1}\n\n',
				'event: tool_complete\ndata: {"tid":"t1","name":"terminal","duration":0.32,"preview":"clean tree","is_error":false}\n\n',
				'event: token\ndata: {"text":"All "}\n\n',
				'event: token\ndata: {"text":"good."}\n\n',
				'event: done\ndata: {"session_id":"sess-42"}\n\n',
			].join('');
			return new Response(sse, { headers: { 'content-type': 'text/event-stream' } });
		}
		if (target === 'https://hermes.example.com/api/approval/respond') {
			approvalBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
			return Response.json({ ok: true, choice: approvalBody.choice });
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	try {
		const chatReq = new Request('https://builder.cdr.xyz/api/ai/chat', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				provider: 'HERMES',
				base: 'https://hermes.example.com',
				webUrl: 'https://hermes.example.com',
				model: '@anthropic:claude-sonnet-4-5',
				messages: [{ role: 'user', content: 'Check status' }],
			}),
		});
		const chatRes = await handleAi(chatReq, new URL(chatReq.url));
		assert.equal(chatRes?.status, 200);
		const sseOut = await chatRes!.text();
		assert.equal(sessionBody.model, 'claude-sonnet-4-5');
		assert.equal(sessionBody.model_provider, 'anthropic');
		assert.equal(startBody.model, 'claude-sonnet-4-5');
		assert.equal(startBody.model_provider, 'anthropic');
		assert.equal(startBody.explicit_model_pick, true);
		assert.match(sseOut, /event: session\ndata: \{"sessionId":"sess-42"\}/);
		assert.match(sseOut, /event: reasoning\ndata: \{"text":"Checking workspace files"\}/);
		assert.match(sseOut, /event: tool\ndata: .*"name":"terminal".*"summary":"git status"/);
		assert.match(sseOut, /event: approval\ndata: .*"approvalId":"apr-1"/);
		assert.match(sseOut, /event: tool_complete\ndata: .*"name":"terminal".*"preview":"clean tree"/);
		assert.match(sseOut, /event: delta\ndata: \{"text":"All good\."\}/);
		assert.match(sseOut, /event: done\ndata: \{"text":"All good\."\}/);

		const approveReq = new Request('https://builder.cdr.xyz/api/ai/hermes/approval', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				webUrl: 'https://hermes.example.com',
				sessionId: 'sess-42',
				approvalId: 'apr-1',
				choice: 'once',
			}),
		});
		const approveRes = await handleAi(approveReq, new URL(approveReq.url));
		assert.equal(approveRes?.status, 200);
		assert.deepEqual(approvalBody, { session_id: 'sess-42', choice: 'once', approval_id: 'apr-1' });
	} finally {
		globalThis.fetch = origFetch;
	}
});
