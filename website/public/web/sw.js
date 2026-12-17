const CACHE = 'builder-launcher-web-v89';
const SHELL = [
	'./',
	'./index.html',
	'./app.css',
	'./app.js',
	'./dom-ui.js',
	'./home-ui.js',
	'./ai-ui.js',
	'./notes-ui.js',
	'./reads-ui.js',
	'./podcasts-ui.js',
	'./tasks-ui.js',
	'./stocks-weather-ui.js',
	'./settings-ui.js',
	'./video-controller.js',
	'./s3.js',
	'./crypto.js',
	'./items.js',
	'./markdown.js',
	'./ai.js',
	'./media.js',
	'./commands.js',
	'./reads.js',
	'./videos.js',
	'./video-ui.js',
	'./offline-sync.js',
	'./article-audio.js',
	'./account.js',
	'./merge.js',
	'./sync-quiet.js',
	'./habits.js',
	'./weather.js',
	'./clock.js',
	'./theme.js',
	'./manifest.webmanifest',
	'./icon-192.png',
	'./icon-512.png',
];
const SHELL_BASE = self.location?.href || `${self.location.origin}/`;
const SHELL_PATHS = new Set(
	SHELL.map((entry) => {
		try {
			return new URL(entry, SHELL_BASE).pathname;
		} catch {
			return entry;
		}
	}),
);

self.addEventListener('install', (event) => {
	event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
			.then(() => self.clients.claim()),
	);
});

function offlineFallbackResponse() {
	return new Response('Offline', {
		status: 503,
		statusText: 'Service Unavailable',
		headers: { 'content-type': 'text/plain; charset=utf-8' },
	});
}

function revalidateCache(req) {
	return fetch(req)
		.then((res) => {
			if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
				const copy = res.clone();
				return caches
					.open(CACHE)
					.then((cache) => cache.put(req, copy))
					.catch(() => {})
					.then(() => res);
			}
			return res;
		})
		.catch(() => null);
}

self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname === '/api/articles/audio') return;
	if (url.pathname === '/api/videos/stream') return;
	if (url.pathname.startsWith('/api/')) {
		event.respondWith(fetch(req));
		return;
	}
	if (req.mode === 'navigate') {
		event.respondWith(
			fetch(req)
				.then((res) => {
					if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
						const cc = (res.headers.get('cache-control') || '').toLowerCase();
						if (!cc.includes('no-store')) {
							const copy = res.clone();
							event.waitUntil(
								caches
									.open(CACHE)
									.then((cache) => cache.put('./index.html', copy))
									.catch(() => {}),
							);
						}
					}
					return res;
				})
				.catch(() =>
					caches
						.match(req, { ignoreSearch: true })
						.then((hit) => hit || caches.match('./index.html'))
						.then((hit) => hit || offlineFallbackResponse()),
				),
		);
		return;
	}
	if (SHELL_PATHS.has(url.pathname)) {
		event.respondWith(
			caches.match(req).then((hit) => {
				if (hit) return hit;
				return revalidateCache(req).then((res) => res || offlineFallbackResponse());
			}),
		);
		return;
	}
	const refresh = revalidateCache(req);
	event.respondWith(
		caches.match(req).then((hit) => {
			if (hit) {
				event.waitUntil(refresh);
				return hit;
			}
			return refresh.then((res) => res || offlineFallbackResponse());
		}),
	);
});
