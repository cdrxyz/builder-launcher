import { bindScrub, button, empty, iconButton, listRow, playPauseButton, section, setScrub } from './dom-ui.js';
import {
	catalogEpisodes,
	decode as decodeHtml,
	feedKey,
	finished,
	formatDuration,
	formatPosition,
	formatSpeed,
	homeRows,
	inRecent,
	podcastsOf,
	progressMap,
	recentEpisodes,
	skipped,
	timestamps,
} from './media.js';
import { readsOf } from './reads.js';
import { videosOf } from './videos.js';

export function appendWindow(wrap, rows, renderRow, { listScroll = 0, activeObservers = null } = {}) {
	if (!rows.length) return;
	const page = 40;
	const need = Math.max(page, Math.ceil((listScroll + 1400) / 72));
	let shown = 0;
	const sentinel = document.createElement('div');
	sentinel.className = 'list-sentinel';
	let io = null;
	const fill = (count) => {
		const batch = rows.slice(shown, shown + count);
		for (const row of batch) wrap.insertBefore(renderRow(row), sentinel);
		shown += batch.length;
		if (shown >= rows.length) {
			sentinel.remove();
			io?.disconnect();
		}
	};
	wrap.append(sentinel);
	fill(need);
	if (shown >= rows.length || typeof IntersectionObserver !== 'function') return;
	io = new IntersectionObserver((entries) => {
		if (entries.some((entry) => entry.isIntersecting)) fill(page);
	}, { root: null, rootMargin: '640px' });
	io.observe(sentinel);
	if (Array.isArray(activeObservers)) activeObservers.push(io);
}

export function buildEpisodeActions(episode, progress, { download = false, plus = null, dismiss = false, onDownload, onDismiss } = {}) {
	const trail = document.createElement('span');
	trail.className = 'trail episode-actions';
	const icons = document.createElement('span');
	icons.className = 'episode-icons';
	if (download && episode.enclosureUrl) {
		icons.append(iconButton('download', 'M9 3v7M6.2 7.2 9 10l2.8-2.8M4 12.2V15h10v-2.8', () => onDownload?.(episode)));
	}
	if (plus) icons.append(plus);
	if (dismiss) {
		const gone = skipped(progress);
		icons.append(iconButton(
			gone ? 'restore episode' : 'dismiss episode',
			'M5 5l8 8M13 5L5 13',
			() => onDismiss?.(episode, gone),
		));
	}
	if (!icons.childElementCount) return null;
	trail.append(icons);
	return trail;
}

export function buildShowRow(show, { onOpenShow, onOpenArticles, onOpenVideos, onUnsubscribe }) {
	const special = show.feedUrl === 'saved-articles' || show.feedUrl === 'saved-videos';
	const openShowAction = () => {
		if (show.feedUrl === 'saved-articles') {
			onOpenArticles?.();
			return;
		}
		if (show.feedUrl === 'saved-videos') {
			onOpenVideos?.();
			return;
		}
		onOpenShow?.(show.feedUrl);
	};
	if (special) {
		return listRow({
			title: show.title,
			subtitle: show.author || '',
			onClick: openShowAction,
		});
	}
	const row = document.createElement('div');
	row.className = 'row show-row';
	const open = document.createElement('button');
	open.type = 'button';
	open.className = 'copy row-open';
	const body = document.createElement('span');
	body.className = 'body';
	body.textContent = show.title;
	open.append(body);
	if (show.author) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = show.author;
		open.append(sub);
	}
	open.addEventListener('click', openShowAction);
	const del = iconButton('unsubscribe show', 'M5 5l8 8M13 5L5 13', () => onUnsubscribe?.(show));
	del.classList.add('danger');
	row.append(open, del);
	row.addEventListener('contextmenu', (event) => {
		event.preventDefault();
		onUnsubscribe?.(show);
	});
	return row;
}

function buildActionListRow({ title: titleText, subtitle = '', meta = '', dim = false, trail = null, onClick }) {
	const row = document.createElement('div');
	row.className = `row${dim ? ' done' : ''}`;
	const open = document.createElement('button');
	open.type = 'button';
	open.className = 'copy row-open';
	const body = document.createElement('span');
	body.className = 'body';
	body.textContent = titleText;
	open.append(body);
	if (subtitle) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = subtitle;
		open.append(sub);
	}
	if (onClick) open.addEventListener('click', onClick);
	row.append(open);
	if (meta) {
		const side = document.createElement('span');
		side.className = 'meta';
		side.textContent = meta;
		row.append(side);
	}
	if (trail) row.append(trail);
	return row;
}

export function buildEpisodeRow(episode, show, progress, { download = false, dismiss = false, onDownload, onDismiss, onOpenEpisode } = {}) {
	return buildActionListRow({
		title: episode.title,
		subtitle: show?.title || '',
		meta: formatDuration(progress?.positionMs || episode.durationMs),
		dim: finished(progress) || skipped(progress),
		trail: buildEpisodeActions(episode, progress, { download, dismiss, onDownload, onDismiss }),
		onClick: () => onOpenEpisode?.(episode),
	});
}

export function buildPodcastHitRow(hit, onSubscribeHit) {
	return listRow({
		title: hit.title,
		subtitle: hit.author || 'subscribe',
		onClick: () => onSubscribeHit?.(hit),
	});
}

export function buildNotesWithTimestamps(plain, onSeekMs) {
	const wrap = document.createElement('p');
	const hits = timestamps(plain);
	let i = 0;
	for (const hit of hits) {
		if (hit.start > i) wrap.append(plain.slice(i, hit.start));
		const link = document.createElement('button');
		link.type = 'button';
		link.className = 'stamp';
		link.textContent = hit.raw;
		link.addEventListener('click', () => onSeekMs?.(hit.positionMs));
		wrap.append(link);
		i = hit.end;
	}
	if (i < plain.length) wrap.append(plain.slice(i));
	return wrap;
}

export function buildPodsScreen({
	doc,
	hits = [],
	nowPlaying = null,
	playingId = null,
	onGoTab,
	onOpenShow,
	onOpenEpisode,
	onSubscribeHit,
	onUnsubscribe,
	onDownload,
	onDismiss,
}) {
	const wrap = document.createElement('div');
	if (nowPlaying) wrap.append(nowPlaying);
	const bag = podcastsOf(doc);
	if (hits.length) {
		wrap.append(section('search'));
		for (const hit of hits) wrap.append(buildPodcastHitRow(hit, onSubscribeHit));
	}
	const articles = readsOf(doc).articles;
	if (articles.length && !hits.length) {
		wrap.append(
			buildShowRow(
				{ feedUrl: 'saved-articles', title: 'Saved Articles', author: `${articles.length} saved` },
				{ onOpenArticles: () => onGoTab?.('read') },
			),
		);
	}
	const videosBag = videosOf(doc);
	const videos = videosBag.videos;
	const channels = videosBag.channels || [];
	if ((videos.length || channels.length) && !hits.length) {
		const subText = [
			videos.length ? `${videos.length} saved` : '',
			channels.length ? `${channels.length} ${channels.length === 1 ? 'channel' : 'channels'}` : '',
		].filter(Boolean).join(' · ');
		wrap.append(
			buildShowRow(
				{ feedUrl: 'saved-videos', title: 'Saved Videos', author: subText },
				{ onOpenVideos: () => onGoTab?.('videos') },
			),
		);
	}
	const rows = homeRows(bag.shows, bag.episodes, bag.progress, playingId);
	if (!rows.length && !hits.length && !articles.length && !videos.length && !channels.length) {
		wrap.append(empty('No shows yet. Sync your account, search a name, or paste an RSS / OPML URL.'));
	}
	for (const row of rows) {
		if (row.kind === 'header') {
			wrap.append(section(row.title));
			continue;
		}
		if (row.kind === 'more') {
			wrap.append(button(row.label, () => onGoTab?.(row.label.includes('recent') ? 'recent' : 'next'), 'more-link'));
			continue;
		}
		if (row.kind === 'subscription') {
			wrap.append(buildShowRow(row.show, { onOpenShow, onUnsubscribe }));
			continue;
		}
		wrap.append(buildEpisodeRow(row.episode, row.show, row.progress, {
			download: true,
			dismiss: true,
			onDownload,
			onDismiss,
			onOpenEpisode,
		}));
	}
	return wrap;
}

export function buildPodcastCatalogScreen({
	kind,
	doc,
	listScroll = 0,
	activeObservers = null,
	onSaveToRecent,
	onDownload,
	onDismiss,
	onOpenEpisode,
}) {
	const wrap = document.createElement('div');
	const bag = podcastsOf(doc);
	const byId = progressMap(bag.progress);
	const episodes = kind === 'recent'
		? recentEpisodes(bag.shows, bag.episodes, bag.progress)
		: catalogEpisodes(bag.shows, bag.episodes);
	const shows = new Map((bag.shows || []).map((show) => [feedKey(show.feedUrl), show]));
	if (!episodes.length) wrap.append(empty(kind === 'recent' ? 'No recent episodes.' : 'No episodes yet.'));
	appendWindow(wrap, episodes, (episode) => {
		const progress = byId.get(episode.id);
		const plus = kind === 'next' && !inRecent(progress)
			? button('+', () => onSaveToRecent?.(episode), 'ghost')
			: null;
		if (plus) {
			plus.setAttribute('aria-label', 'add to recent');
			plus.addEventListener('click', (event) => event.stopPropagation());
		}
		return buildActionListRow({
			title: episode.title,
			subtitle: shows.get(feedKey(episode.showId))?.title || '',
			trail: buildEpisodeActions(episode, progress, {
				download: kind === 'recent',
				plus,
				dismiss: true,
				onDownload,
				onDismiss,
			}),
			dim: finished(progress) || skipped(progress),
			onClick: () => onOpenEpisode?.(episode),
		});
	}, { listScroll, activeObservers });
	return wrap;
}

export function buildShowScreen({
	doc,
	showId,
	feedFailed,
	feedInFlight = false,
	listScroll = 0,
	activeObservers = null,
	onSetOrder,
	onUnsubscribe,
	onDownload,
	onDismiss,
	onOpenEpisode,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'show-screen';
	const bag = podcastsOf(doc);
	const show = bag.shows.find((item) => feedKey(item.feedUrl) === feedKey(showId));
	if (!show) {
		wrap.append(empty('Show missing.'));
		return wrap;
	}
	const head = document.createElement('div');
	head.className = 'show-header';
	head.append(section(show.title));
	const newest = show.episodeOrder !== 'OLDEST';
	const controls = document.createElement('div');
	controls.className = 'actions';
	controls.append(
		button(newest ? 'order: newest' : 'order: oldest', () => onSetOrder?.(show.feedUrl, newest ? 'OLDEST' : 'NEWEST'), 'ghost'),
		button('unsubscribe', () => onUnsubscribe?.(show), 'ghost danger'),
	);
	head.append(controls);
	wrap.append(head);
	const byId = progressMap(bag.progress);
	const targetKey = feedKey(show.feedUrl);
	const list = bag.episodes
		.filter((item) => feedKey(item.showId) === targetKey)
		.sort((a, b) => (newest ? (b.pubDate || 0) - (a.pubDate || 0) : (a.pubDate || 0) - (b.pubDate || 0)));
	if (!list.length) {
		const failed = feedFailed?.has?.(targetKey);
		wrap.append(empty(
			!feedInFlight && failed
				? 'Could not refresh this feed. Leave and reopen the show to retry.'
				: 'No episodes yet.',
		));
	}
	appendWindow(wrap, list, (episode) => buildEpisodeRow(episode, show, byId.get(episode.id), {
		download: true,
		dismiss: true,
		onDownload,
		onDismiss,
		onOpenEpisode,
	}), { listScroll, activeObservers });
	return wrap;
}

export function buildEpisodeScreen({
	doc,
	episodeId,
	audio,
	speed,
	speedMenu = false,
	getDurationMs,
	onLoadEpisode,
	onToggleSpeedMenu,
	onSeekMs,
	onSkipMs,
	onTogglePlay,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'player';
	const bag = podcastsOf(doc);
	const episode = bag.episodes.find((item) => item.id === episodeId);
	if (!episode) {
		wrap.append(empty('Episode missing.'));
		return wrap;
	}
	const show = bag.shows.find((item) => feedKey(item.feedUrl) === feedKey(episode.showId));
	const showLine = document.createElement('p');
	showLine.className = 'hint';
	showLine.textContent = show?.title || '';
	const h = document.createElement('h2');
	h.textContent = episode.title;
	wrap.append(showLine, h);
	if (episode.enclosureUrl) {
		onLoadEpisode?.(episode, bag);
		const durMs = getDurationMs ? getDurationMs(episode) : (episode.durationMs || 0);
		const savedPos = progressMap(bag.progress).get(episode.id)?.positionMs || 0;
		const posMs = audio && audio.readyState >= 1 ? audio.currentTime * 1000 : savedPos;
		const posRow = document.createElement('div');
		posRow.className = 'player-meta';
		const pos = document.createElement('p');
		pos.className = 'hint';
		pos.id = 'play-pos';
		pos.textContent = formatPosition(posMs, durMs);
		const speedWrap = document.createElement('div');
		speedWrap.className = 'speed-wrap';
		const speedTrigger = button(formatSpeed(speed), () => onToggleSpeedMenu?.(), 'ghost speed-trigger');
		speedTrigger.setAttribute('aria-label', `playback speed ${formatSpeed(speed)}`);
		speedTrigger.setAttribute('aria-haspopup', 'listbox');
		speedTrigger.setAttribute('aria-expanded', speedMenu ? 'true' : 'false');
		speedTrigger.setAttribute('aria-controls', 'speed-menu');
		speedWrap.append(speedTrigger);
		posRow.append(pos, speedWrap);
		const scrub = document.createElement('div');
		scrub.className = 'scrub';
		scrub.id = 'play-scrub';
		scrub.setAttribute('role', 'slider');
		scrub.tabIndex = 0;
		scrub.setAttribute('aria-label', 'Episode playback position');
		scrub.setAttribute('aria-valuemin', '0');
		scrub.setAttribute('aria-valuemax', String(Math.max(0, Math.round(durMs / 1000))));
		scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(posMs / 1000))));
		const fill = document.createElement('div');
		fill.className = 'scrub-fill';
		fill.id = 'play-scrub-fill';
		const knob = document.createElement('div');
		knob.className = 'scrub-knob';
		knob.id = 'play-scrub-knob';
		scrub.append(fill, knob);
		bindScrub(scrub, (t) => {
			const nextMs = t * durMs;
			scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(nextMs / 1000))));
			onSeekMs?.(nextMs);
		});
		scrub.addEventListener('keydown', (event) => {
			if (event.key === 'ArrowLeft') {
				event.preventDefault();
				onSkipMs?.(-10_000);
			} else if (event.key === 'ArrowRight') {
				event.preventDefault();
				onSkipMs?.(10_000);
			}
		});
		setScrub(durMs ? posMs / durMs : 0, fill, knob);
		const controls = document.createElement('div');
		controls.className = 'player-controls';
		const back15 = button('−15', () => onSkipMs?.(-15_000), 'ghost');
		back15.setAttribute('aria-label', 'Back 15 seconds');
		const fwd15 = button('+15', () => onSkipMs?.(15_000), 'ghost');
		fwd15.setAttribute('aria-label', 'Forward 15 seconds');
		controls.append(
			back15,
			playPauseButton(audio ? audio.paused : true, () => onTogglePlay?.(episode)),
			fwd15,
		);
		wrap.append(posRow, scrub, controls);
	} else {
		wrap.append(empty('No audio URL in this episode.'));
	}
	if (episode.description) {
		const notes = document.createElement('div');
		notes.className = 'note-preview';
		const plain = decodeHtml(episode.description.replace(/<[^>]+>/g, ''));
		notes.append(buildNotesWithTimestamps(plain, onSeekMs));
		wrap.append(section('Show notes'), notes);
	}
	return wrap;
}
