import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_WEBM_BASE64 } from './sample-webm.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '../public/web');
const PORT = Number(process.env.E2E_PORT || 4173);
const SAMPLE_WEBM = Buffer.from(SAMPLE_WEBM_BASE64, 'base64');

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
};

function sendJson(res, data, status = 200) {
	const body = JSON.stringify(data);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store',
		'content-length': Buffer.byteLength(body),
	});
	res.end(body);
}

async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	return Buffer.concat(chunks).toString('utf8');
}

function handleStream(req, res) {
	const total = SAMPLE_WEBM.length;
	const range = req.headers.range;
	if (range) {
		const m = /^bytes=(\d*)-(\d*)$/.exec(String(range));
		if (m) {
			const start = m[1] ? Number(m[1]) : 0;
			const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
			if (start <= end && start < total) {
				const slice = SAMPLE_WEBM.subarray(start, end + 1);
				res.writeHead(206, {
					'content-type': 'video/webm',
					'accept-ranges': 'bytes',
					'content-range': `bytes ${start}-${end}/${total}`,
					'content-length': slice.length,
					'cache-control': 'no-store',
				});
				res.end(slice);
				return;
			}
		}
	}
	res.writeHead(200, {
		'content-type': 'video/webm',
		'accept-ranges': 'bytes',
		'content-length': total,
		'cache-control': 'no-store',
	});
	res.end(SAMPLE_WEBM);
}

async function handleApi(req, res, url) {
	if (url.pathname === '/api/up' && req.method === 'GET') {
		return sendJson(res, { ok: true, service: 'builder-launcher-e2e' });
	}
	if (url.pathname === '/api/auth/me' && req.method === 'GET') {
		return sendJson(res, { error: 'Not signed in' }, 401);
	}
	if (url.pathname === '/api/videos/search' && req.method === 'GET') {
		const q = url.searchParams.get('q') || '';
		return sendJson(res, {
			results: [
				{
					id: 'dQw4w9WgXcQ',
					url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
					title: `Workshop Joinery Guide (${q || 'demo'})`,
					author: 'Cedar Woodshop',
					durationMs: 4000,
					thumbnailUrl: '',
				},
			],
		});
	}
	if (url.pathname === '/api/videos/resolve' && req.method === 'GET') {
		const raw = url.searchParams.get('url') || '';
		const isAlt = raw.includes('abc12345678');
		const id = isAlt ? 'abc12345678' : 'dQw4w9WgXcQ';
		const title = isAlt ? 'Dovetail Jig Build' : 'Workshop Joinery Guide';
		return sendJson(res, {
			ok: true,
			id,
			title,
			author: 'Cedar Woodshop',
			channelId: 'UC_cedar_shop_01',
			durationMs: 4000,
			description: '0:00 Intro\n0:02 Joinery Demo\nClean hand-cut mortise and tenon walkthrough.',
			thumbnailUrl: '',
			chapters: [
				{ title: 'Intro', startMs: 0 },
				{ title: 'Joinery Demo', startMs: 2000 },
			],
			captionTracks: [
				{
					languageCode: 'en',
					name: 'English',
					url: `https://www.youtube.com/api/timedtext?v=${id}&lang=en`,
					isAuto: false,
				},
				{
					languageCode: 'es',
					name: 'Spanish',
					url: `https://www.youtube.com/api/timedtext?v=${id}&lang=es`,
					isAuto: false,
				},
			],
			videoUrl: `/api/videos/stream?kind=video&id=${id}`,
			audioUrl: `/api/videos/stream?kind=audio&id=${id}`,
			videoType: 'video/webm',
			audioType: 'audio/webm',
			muxed: true,
			qualities: [
				{
					label: '1080p',
					height: 1080,
					videoUrl: `/api/videos/stream?kind=video&id=${id}&q=1080`,
					audioUrl: `/api/videos/stream?kind=audio&id=${id}`,
					muxed: true,
					videoType: 'video/webm',
					audioType: 'audio/webm',
				},
				{
					label: '720p',
					height: 720,
					videoUrl: `/api/videos/stream?kind=video&id=${id}&q=720`,
					audioUrl: `/api/videos/stream?kind=audio&id=${id}`,
					muxed: true,
					videoType: 'video/webm',
					audioType: 'audio/webm',
				},
			],
		});
	}
	if (url.pathname === '/api/videos/captions' && req.method === 'GET') {
		const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:03.900\nWelcome to the workshop.\n';
		res.writeHead(200, {
			'content-type': 'text/vtt; charset=utf-8',
			'cache-control': 'no-store',
			'content-length': Buffer.byteLength(vtt),
		});
		res.end(vtt);
		return;
	}
	if (url.pathname === '/api/videos/sponsorblock' && req.method === 'GET') {
		return sendJson(res, {
			ok: true,
			segments: [{ startSec: 0.25, endSec: 1.8, category: 'sponsor' }],
		});
	}
	if (url.pathname === '/api/videos/channel' && req.method === 'GET') {
		const id = url.searchParams.get('id') || 'UC_cedar_shop_01';
		return sendJson(res, {
			ok: true,
			channelId: id,
			title: 'Cedar Woodshop',
			feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`,
			videos: [
				{
					id: 'abc12345678',
					url: 'https://www.youtube.com/watch?v=abc12345678',
					title: 'Dovetail Jig Build',
					author: 'Cedar Woodshop',
					publishedAt: 1765000000000,
					thumbnailUrl: '',
				},
			],
		});
	}
	if (url.pathname === '/api/videos/stream' && req.method === 'GET') {
		return handleStream(req, res);
	}
	if (url.pathname === '/api/ai/hermes/probe' && req.method === 'POST') {
		const raw = await readBody(req);
		let body = {};
		try {
			body = JSON.parse(raw || '{}');
		} catch {
			return sendJson(res, { ok: false, error: 'Invalid JSON' }, 400);
		}
		const webUrl = String(body.webUrl || '').trim();
		const apiBase = String(body.apiBase || '').trim();
		if (!webUrl && !apiBase) {
			return sendJson(res, { ok: false, mode: 'none', status: 0, message: 'Set a Hermes Web UI or API URL first.' }, 400);
		}
		return sendJson(res, {
			ok: true,
			mode: 'webui',
			status: 200,
			message: 'Hermes Web UI reachable.',
			webUrl,
			apiBase: apiBase || webUrl.replace(':9119', ':8642'),
		});
	}
	if (url.pathname === '/api/ai/hermes/models' && req.method === 'POST') {
		return sendJson(res, {
			ok: true,
			source: 'webui',
			defaultModel: 'claude-sonnet-4-5',
			activeProvider: 'anthropic',
			groups: [
				{
					providerId: 'anthropic',
					name: 'Anthropic',
					models: [
						{ id: 'claude-sonnet-4-5', bareId: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', providerId: 'anthropic', providerName: 'Anthropic', value: '@anthropic:claude-sonnet-4-5' },
						{ id: 'claude-opus-4', bareId: 'claude-opus-4', name: 'Claude Opus 4', providerId: 'anthropic', providerName: 'Anthropic', value: '@anthropic:claude-opus-4' },
					],
				},
				{
					providerId: 'openai',
					name: 'OpenAI',
					models: [
						{ id: 'gpt-4.1', bareId: 'gpt-4.1', name: 'GPT-4.1', providerId: 'openai', providerName: 'OpenAI', value: '@openai:gpt-4.1' },
					],
				},
			],
		});
	}
	if (url.pathname === '/api/ai/hermes/approval' && req.method === 'POST') {
		return sendJson(res, { ok: true, choice: 'once' });
	}
	if (url.pathname === '/api/ai/hermes/clarify' && req.method === 'POST') {
		return sendJson(res, { ok: true });
	}
	return sendJson(res, { error: 'Not found' }, 404);
}

async function handleStatic(res, pathname) {
	let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
	const target = path.resolve(WEB_DIR, rel);
	if (!target.startsWith(WEB_DIR)) {
		res.writeHead(403);
		res.end('Forbidden');
		return;
	}
	try {
		const data = await readFile(target);
		const ext = path.extname(target).toLowerCase();
		res.writeHead(200, {
			'content-type': MIME[ext] || 'application/octet-stream',
			'cache-control': 'no-store',
			'content-length': data.length,
		});
		res.end(data);
	} catch {
		const index = await readFile(path.join(WEB_DIR, 'index.html'));
		res.writeHead(200, {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-store',
			'content-length': index.length,
		});
		res.end(index);
	}
}

export function createStubServer() {
	return http.createServer(async (req, res) => {
		const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
		try {
			if (url.pathname.startsWith('/api/')) {
				await handleApi(req, res, url);
			} else {
				await handleStatic(res, url.pathname);
			}
		} catch (err) {
			sendJson(res, { error: err?.message || 'Internal error' }, 500);
		}
	});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const server = createStubServer();
	server.listen(PORT, '127.0.0.1', () => {
		console.log(`E2E stub server listening on http://127.0.0.1:${PORT}`);
	});
}
