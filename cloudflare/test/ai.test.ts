import assert from 'node:assert/strict';
import test from 'node:test';
import { handleAi } from '../src/ai.ts';
import {
	anthropicTools,
	calculate,
	continueAnthropic,
	continueOpenAi,
	droppedFields,
	formatHits,
	isAuthError,
	isAuthFailureText,
	isPublicHttps,
	openaiTools,
	parseChatPayload,
	parseDuckDuckGo,
	parseModelTurn,
	parseRefresh,
	planUpstream,
	privacyExtra,
	publicPageUrl,
	readHermesSse,
	searchUrl,
	shortReason,
	droppedLegacyParams,
	stripHtml,
	toolStep,
	searchActivity,
	hostsFromHits,
	shortFailure,
	chatDisplay,
	performTool,
} from '../../website/public/web/ai.js';

test('fixed providers ignore a swapped base', () => {
	const swapped = planUpstream({
		provider: 'XAI',
		base: 'https://evil.example/v1',
		model: 'grok-4.6',
		bearer: 'tok',
		messages: [{ role: 'user', content: 'hi' }],
	});
	assert.equal('error' in swapped, true);
});

test('xAI plan stays on api.x.ai', () => {
	const plan = planUpstream({
		provider: 'XAI',
		base: 'https://api.x.ai/v1',
		bearer: 'tok',
		messages: [{ role: 'user', content: 'hi' }],
	});
	assert.equal('error' in plan, false);
	if (!('error' in plan)) {
		assert.equal(plan.url, 'https://api.x.ai/v1');
		assert.equal(plan.kind, 'openai');
	}
});

test('LAN Hermes is refused', () => {
	const plan = planUpstream({
		provider: 'HERMES',
		base: 'http://192.168.1.10:9119',
		messages: [{ role: 'user', content: 'hi' }],
	});
	assert.equal('error' in plan, true);
	assert.equal(isPublicHttps('http://192.168.1.10:9119'), false);
	assert.equal(isPublicHttps('https://hermes.example.com'), true);
});

test('openai and anthropic payloads extract text', () => {
	assert.equal(parseChatPayload('{"choices":[{"message":{"content":"ok"}}]}', 'openai'), 'ok');
	assert.equal(parseChatPayload('{"content":[{"text":"ok"}]}', 'anthropic'), 'ok');
});

test('hermes sse keeps token text and surfaces errors', () => {
	const ok = 'event: token\ndata: {"text":"Hi"}\n\nevent: token\ndata: {"text":" there"}\n\n';
	assert.equal(readHermesSse(ok), 'Hi there');
	const bad = 'event: error\ndata: {"error":"nope"}\n\n';
	assert.equal(readHermesSse(bad), 'nope');
});

test('refresh keeps the previous token when the provider omits it', () => {
	const tokens = parseRefresh('{"access_token":"new","expires_in":120}', 1_000, 'old-refresh');
	assert.equal(tokens?.accessToken, 'new');
	assert.equal(tokens?.refreshToken, 'old-refresh');
	assert.equal(tokens?.expiresAtEpochMs, 1_000 + 120_000);
});

test('privacy flags are request fields the provider documents', () => {
	assert.deepEqual(privacyExtra('OPENAI'), { store: false });
	assert.deepEqual(privacyExtra('GENERIC'), { store: false });
	assert.deepEqual(privacyExtra('OPENROUTER'), { provider: { zdr: true, data_collection: 'deny' } });
	assert.deepEqual(privacyExtra('ANTHROPIC'), {});
	assert.deepEqual(privacyExtra('HERMES'), {});
	assert.deepEqual(privacyExtra('OLLAMA'), {});
	assert.equal(planUpstream({
		provider: 'OPENAI',
		bearer: 'tok',
		messages: [{ role: 'user', content: 'hi' }],
	}).provider, 'OPENAI');
});

test('basic tools are web search, page fetch, and calculate', () => {
	const names = openaiTools().map((tool) => tool.function.name);
	assert.deepEqual(names, ['web_search', 'web_fetch', 'calculate']);
	assert.deepEqual(anthropicTools().map((tool) => tool.name), names);
	assert.equal(openaiTools()[0].function.parameters.required[0], 'query');
	assert.equal(anthropicTools()[2].input_schema.required[0], 'expression');
});

test('openai and anthropic turns keep tool calls', () => {
	const openai = parseModelTurn(
		JSON.stringify({
			choices: [{
				finish_reason: 'tool_calls',
				message: {
					content: null,
					tool_calls: [{
						id: 'call_1',
						type: 'function',
						function: { name: 'web_search', arguments: '{"query":"cedar labs"}' },
					}],
				},
			}],
		}),
		'openai',
	);
	assert.equal(openai.calls[0].name, 'web_search');
	assert.equal(openai.calls[0].arguments, '{"query":"cedar labs"}');
	const anthropic = parseModelTurn(
		JSON.stringify({
			stop_reason: 'tool_use',
			content: [
				{ type: 'text', text: 'Checking.' },
				{ type: 'tool_use', id: 'toolu_1', name: 'calculate', input: { expression: '2+2' } },
			],
		}),
		'anthropic',
	);
	assert.equal(anthropic.text, 'Checking.');
	assert.equal(anthropic.calls[0].name, 'calculate');
	assert.equal(JSON.parse(anthropic.calls[0].arguments).expression, '2+2');
});

test('tool results are appended for the next turn', () => {
	const turn = {
		text: '',
		calls: [{ id: 'call_1', name: 'web_search', arguments: '{"query":"x"}' }],
		blocks: [],
	};
	const openai = continueOpenAi(
		[{ role: 'user', content: 'hi' }],
		turn,
		[{ id: 'call_1', content: '1. Example\n   https://example.com' }],
	);
	assert.equal(openai.at(-1).role, 'tool');
	assert.equal(openai.at(-1).tool_call_id, 'call_1');
	const anthropic = continueAnthropic(
		[{ role: 'user', content: 'hi' }],
		{ ...turn, text: 'Checking.', blocks: [{ type: 'tool_use', id: 'toolu_1', name: 'calculate', input: { expression: '2+2' } }] },
		[{ id: 'toolu_1', content: '4' }],
	);
	assert.equal(anthropic.at(-1).role, 'user');
	assert.equal(anthropic.at(-1).content[0].type, 'tool_result');
});

test('duckduckgo html keeps public https hits and unwraps redirects', () => {
	const html = `
		<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpost&rut=1">Example post</a>
		<a class="result__snippet">A short snippet.</a>
		<a class="result-link" href="http://192.168.1.1/secret">Local</a>
		<td class="result-snippet">no</td>
	`;
	const hits = parseDuckDuckGo(html);
	assert.equal(hits.length, 1);
	assert.equal(hits[0].url, 'https://example.com/post');
	assert.equal(hits[0].title, 'Example post');
	assert.match(formatHits(hits), /example.com\/post/);
	assert.equal(formatHits([]), 'No results.');
});

test('duckduckgo lite markup is a real search result', () => {
	const html = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpost&amp;rut=1" class='result-link'>Example post</a>
		<td class='result-snippet'>A short snippet.</td>`;
	const hits = parseDuckDuckGo(html);
	assert.equal(hits.length, 1);
	assert.equal(hits[0].url, 'https://example.com/post');
	assert.equal(hits[0].title, 'Example post');
	assert.match(hits[0].snippet, /short snippet/);
	assert.equal(searchUrl('weather in Kitchener'), 'https://lite.duckduckgo.com/lite/?q=weather%20in%20Kitchener');
});

test('a tool-only turn at the cap still has to be answered', () => {
	assert.equal(toolStep([{ name: 'web_search' }], 0, true), 'run');
	assert.equal(toolStep([{ name: 'web_fetch' }], 2, true), 'finish');
	assert.equal(toolStep([], 1, true), 'answer');
});

test('page fetch rejects private hosts and strips tags', () => {
	assert.equal(publicPageUrl('https://example.com/a'), 'https://example.com/a');
	assert.equal(publicPageUrl('http://example.com/a'), '');
	assert.equal(publicPageUrl('https://user:pw@example.com/a'), '');
	assert.equal(publicPageUrl('https://127.0.0.1/latest'), '');
	assert.equal(publicPageUrl('https://169.254.169.254/'), '');
	assert.equal(stripHtml('<script>alert(1)</script><p>Hello <b>there</b></p>'), 'Hello there');
});

test('calculate evaluates arithmetic and refuses everything else', () => {
	assert.equal(calculate('2+2'), '4');
	assert.equal(calculate('(3*4)/2'), '6');
	assert.equal(calculate('sqrt(9)'), '3');
	assert.equal(calculate('process.exit(1)'), 'Could not calculate.');
	assert.equal(calculate(''), 'Could not calculate.');
});

test('unknown privacy or tool fields are the only reason to drop them', () => {
	assert.deepEqual(droppedFields('Unrecognized request argument supplied: store'), { privacy: true, tools: false });
	assert.deepEqual(droppedFields('tools is not supported by this model'), { privacy: false, tools: true });
	assert.deepEqual(droppedFields('No endpoints found that match your data policy (ZDR)'), { privacy: false, tools: false });
	assert.deepEqual(droppedFields('invalid api key'), { privacy: false, tools: false });
});

test('search activity names the query then the sites', () => {
	const call = { name: 'web_search', arguments: '{"query":"weather in Kitchener"}' };
	assert.deepEqual(searchActivity([call]), ['Searching', 'weather in Kitchener']);
	const hits = [
		{ title: 'Forecast', url: 'https://www.weather.gc.ca/city', snippet: 'rain' },
		{ title: 'Wiki', url: 'https://en.wikipedia.org/wiki/Kitchener', snippet: '' },
	];
	assert.deepEqual(hostsFromHits(hits), ['weather.gc.ca', 'en.wikipedia.org']);
	assert.deepEqual(searchActivity([call], hostsFromHits(hits)), [
		'Searching',
		'weather in Kitchener',
		'· weather.gc.ca',
		'· en.wikipedia.org',
	]);
	assert.deepEqual(searchActivity([{ name: 'web_fetch', arguments: '{"url":"https://example.com/post"}' }]), [
		'Reading',
		'example.com',
	]);
});

test('a search failure stays one short line and is not returned as the page', () => {
	const html = `<html><body>${'x'.repeat(50000)} anomaly detection challenge</body></html>`;
	const shown = shortFailure(html);
	assert.equal(shown, 'Search failed.');
	assert.equal(shown.includes('anomaly'), false);
	assert.equal(shown.length < 80, true);
	assert.equal(shown.includes('\n'), false);
	assert.equal(chatDisplay(`LLM error 502: ${html}`), 'Search failed.');
	assert.equal(chatDisplay(`LLM error 500: ${'{'.repeat(500)}`), 'Could not reach the model.');
	assert.equal(chatDisplay('Hello'), 'Hello');
	const answer = 'Kotlin has a GC. Rust does not.\n\nUse Kotlin on Android.';
	assert.equal(chatDisplay(answer), answer);
	const failed = performTool('web_search', '{"query":"weather"}', () => html.replace('html', '!DOCTYPE html><html'));
	assert.equal(failed.text, 'Search failed.');
	assert.equal(failed.failed, true);
	assert.deepEqual(failed.sites, []);
	assert.equal(failed.text.includes('anomaly'), false);
});

test('openaiAsk blocks redirects from user-supplied GENERIC base URL to private hosts', async () => {
	const origFetch = globalThis.fetch;
	const seen: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const target = String(input);
		seen.push(target);
		return new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' } });
	}) as typeof fetch;

	try {
		const req = new Request('https://builder.cdr.xyz/api/ai/chat', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				provider: 'GENERIC',
				base: 'https://proxy.example.com/v1',
				model: 'gpt-4o',
				bearer: 'sk-user-secret',
				messages: [{ role: 'user', content: 'hi' }],
			}),
		});
		const res = await handleAi(req, new URL(req.url));
		assert.equal(res?.status, 200);
		const sse = await res!.text();
		assert.match(sse, /Could not reach the model\./);
		assert.deepEqual(seen, ['https://proxy.example.com/v1/chat/completions']);
	} finally {
		globalThis.fetch = origFetch;
	}
});

test('Nous Portal routes to inference-api.nousresearch.com with Hermes-4-70B default', () => {
	const plan = planUpstream({
		provider: 'NOUS',
		bearer: 'sk-nous-test',
		messages: [{ role: 'user', content: 'hi' }],
	});
	assert.equal('error' in plan, false);
	if (!('error' in plan)) {
		assert.equal(plan.url, 'https://inference-api.nousresearch.com/v1');
		assert.equal(plan.model, 'Hermes-4-70B');
		assert.equal(plan.kind, 'openai');
	}
	assert.deepEqual(privacyExtra('NOUS'), {});
});

test('xAI 400 auth errors, secret scrubbing, and invalid argument stripping work', () => {
	const raw = JSON.stringify({
		code: 'Client specified an invalid argument',
		error: 'Incorrect API key provided: xai-secret1234567890. Obtain a key from https://console.x.ai.',
	});
	assert.equal(isAuthError(400, raw), true);
	assert.equal(isAuthError(400, JSON.stringify({ error: 'Model not found' })), false);
	const reason = shortReason(raw);
	assert.match(reason, /Incorrect API key provided: \[redacted\]/);
	assert.equal(reason.includes('xai-secret'), false);
	assert.equal(isAuthFailureText(`LLM error 400: ${reason}`), true);
	assert.equal(isAuthFailureText('LLM error 400: Model not found'), false);
	assert.equal(droppedLegacyParams('Client specified an invalid argument: max_tokens is not supported'), true);
	assert.deepEqual(droppedFields('Client specified an invalid argument: unsupported field store'), {
		privacy: true,
		tools: false,
	});
});
