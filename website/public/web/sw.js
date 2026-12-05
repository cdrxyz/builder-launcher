const CACHE = 'builder-launcher-web-v73';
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
			fetch(req).catch(() =>
				caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html')),
			),
		);
		return;
	}
	event.respondWith(
		caches.match(req).then((hit) => hit || fetch(req)),
	);
});
