import assert from 'node:assert/strict';
import test from 'node:test';
import { fyydToItunes, trimOversizedFeed } from '../src/podcasts.ts';
import { parseRss } from '../../website/public/web/media.js';
import { isFyydHost } from '../src/safe.ts';

test('fyydToItunes maps xmlURL to feedUrl', () => {
	const mapped = JSON.parse(
		fyydToItunes(
			JSON.stringify({
				data: [
					{
						title: 'Serial',
						author: 'Serial Productions',
						xmlURL: 'https://feeds.example/serial',
						imgURL: 'https://img.example/a.jpg',
					},
					{ title: 'No feed' },
				],
			}),
		),
	);
	assert.equal(mapped.resultCount, 1);
	assert.equal(mapped.results[0].collectionName, 'Serial');
	assert.equal(mapped.results[0].feedUrl, 'https://feeds.example/serial');
	assert.equal(mapped.results[0].artworkUrl600, 'https://img.example/a.jpg');
});

test('fyyd host allowlist', () => {
	assert.equal(isFyydHost('api.fyyd.de'), true);
	assert.equal(isFyydHost('evil.example'), false);
});

test('trimOversizedFeed closes oversized RSS cleanly at the last complete item', () => {
	const xml =
		'<?xml version="1.0" encoding="UTF-8"?>' +
		'<rss version="2.0"><channel><title>20VC</title>' +
		'<item><title>Ep 2</title><guid>ep-2</guid><enclosure url="https://cdn.example/2.mp3" type="audio/mpeg"/></item>' +
		'<item><title>Ep 1</title><guid>ep-1</guid><enclosure url="https://cdn.example/1.mp3" type="audio/mpeg"/></item>' +
		'<item><title>Cut off mid-episode';
	const trimmed = trimOversizedFeed(new TextEncoder().encode(xml));
	assert.ok(trimmed);
	const out = new TextDecoder().decode(trimmed!);
	assert.match(out, /<\/item>\n<\/channel>\n<\/rss>$/);
	const parsed = parseRss(out, 'https://thetwentyminutevc.libsyn.com/rss');
	assert.ok(parsed);
	assert.equal(parsed!.show.title, '20VC');
	assert.deepEqual(
		parsed!.episodes.map((e: { id: string }) => e.id),
		['ep-2', 'ep-1'],
	);
});

test('trimOversizedFeed closes oversized Atom feeds and rejects non-feed blobs', () => {
	const atom =
		'<feed xmlns="http://www.w3.org/2005/Atom"><title>Blog</title>' +
		'<entry><title>First</title></entry><entry><title>Cut off';
	const trimmed = trimOversizedFeed(new TextEncoder().encode(atom));
	assert.ok(trimmed);
	assert.match(new TextDecoder().decode(trimmed!), /<\/entry>\n<\/feed>$/);

	assert.equal(trimOversizedFeed(new TextEncoder().encode('not a feed '.repeat(500))), null);
});
