import { XAI_VOICES, voiceId } from './ai.js';
import { bindScrub, button, empty, playPauseButton, setScrub } from './dom-ui.js';
import { formatSpeed } from './media.js';
import {
	chunks as readChunks,
	durationMs as readDurationMs,
	parseArticleLinks,
	positionLabel,
	progressFor,
	publicationFromUrl,
	readsOf,
} from './reads.js';

export function appendLinkedSlice(container, plain, start, end, links, onOpenLink) {
	if (!links || !links.length) {
		container.textContent = plain.slice(start, end);
		return;
	}
	let cursor = start;
	for (const link of links) {
		if (link.end <= start) continue;
		if (link.start >= end) break;
		const segStart = Math.max(start, link.start);
		const segEnd = Math.min(end, link.end);
		if (segStart > cursor) {
			container.append(document.createTextNode(plain.slice(cursor, segStart)));
		}
		if (segEnd > segStart) {
			const a = document.createElement('a');
			a.className = 'read-link';
			a.href = link.url;
			a.rel = 'noopener noreferrer';
			a.textContent = plain.slice(segStart, segEnd);
			a.addEventListener('click', (event) => {
				if (onOpenLink) {
					event.preventDefault();
					onOpenLink(link.url);
				}
			});
			container.append(a);
		}
		cursor = segEnd;
	}
	if (cursor < end) {
		container.append(document.createTextNode(plain.slice(cursor, end)));
	}
}

export function buildLinkPreviewModal({
	url,
	saved = false,
	saving = false,
	copied = false,
	error = '',
	onSave,
	onCopyUrl,
	onOpenExternal,
	onClose,
}) {
	const backdrop = document.createElement('div');
	backdrop.className = 'link-preview-backdrop';
	backdrop.addEventListener('click', (event) => {
		if (event.target === backdrop) onClose?.();
	});

	const modal = document.createElement('div');
	modal.className = 'link-preview-modal';
	modal.setAttribute('role', 'dialog');
	modal.setAttribute('aria-modal', 'true');
	modal.setAttribute('aria-label', 'Link preview');

	const bar = document.createElement('div');
	bar.className = 'link-preview-bar';
	const closeBtn = button('×', () => onClose?.(), 'ghost link-preview-close');
	closeBtn.setAttribute('aria-label', 'Close preview');

	const meta = document.createElement('div');
	meta.className = 'link-preview-meta';
	const host = document.createElement('span');
	host.className = 'link-preview-host';
	host.textContent = publicationFromUrl(url) || url;
	const raw = document.createElement('span');
	raw.className = 'link-preview-url';
	raw.textContent = url;
	meta.append(host, raw);

	const actions = document.createElement('div');
	actions.className = 'link-preview-actions';
	const saveLabel = saving ? 'saving…' : saved ? 'saved' : '+ save article';
	const saveBtn = button(saveLabel, () => onSave?.(url), saved || saving ? 'ghost' : 'ghost link-preview-save');
	if (saving) saveBtn.disabled = true;
	const copyBtn = button(copied ? 'copied' : 'copy url', () => onCopyUrl?.(url), 'ghost');
	const openBtn = button('open ↗', () => onOpenExternal?.(url), 'ghost');
	actions.append(saveBtn, copyBtn, openBtn);
	bar.append(closeBtn, meta, actions);

	const note = document.createElement('div');
	note.className = error ? 'link-preview-note error' : 'link-preview-note';
	note.textContent = error || 'Some sites block embedded preview — use + save article, copy url, or open ↗.';

	const frame = document.createElement('iframe');
	frame.className = 'link-preview-frame';
	frame.src = url;
	frame.title = publicationFromUrl(url) || 'Article link preview';
	frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
	frame.setAttribute('referrerpolicy', 'no-referrer');

	modal.append(bar, note, frame);
	backdrop.append(modal);
	return backdrop;
}

export function buildReadScreen({
	doc,
	busy = false,
	onOpenArticle,
	renderAudioState,
	renderDownloadControl,
	onProbeAudio,
	onReprocess,
}) {
	const wrap = document.createElement('div');
	const bag = readsOf(doc);
	if (busy) wrap.append(empty('Reading…'));
	if (!bag.articles.length && !busy) wrap.append(empty('Paste a URL.'));
	const progressById = new Map();
	for (const row of bag.progress) {
		if (row?.articleId && !progressById.has(row.articleId)) progressById.set(row.articleId, row);
	}
	bag.articles.forEach((article, index) => {
		const row = document.createElement('div');
		row.className = 'row';
		const mark = document.createElement('span');
		mark.className = 'read-index';
		mark.textContent = String(index + 1);
		const copy = document.createElement('div');
		copy.className = 'copy';
		const openBtn = document.createElement('button');
		openBtn.type = 'button';
		openBtn.className = 'row-open copy';
		const titleEl = document.createElement('span');
		titleEl.className = 'body';
		titleEl.textContent = article.title;
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = article.publication || '';
		openBtn.append(titleEl, sub);
		openBtn.addEventListener('click', () => onOpenArticle?.(article.id));
		copy.append(openBtn, renderAudioState(article));
		const meta = document.createElement('span');
		meta.className = 'meta';
		const saved = progressById.get(article.id)?.positionMs || 0;
		meta.textContent = positionLabel(saved, readDurationMs(article.text));
		const side = document.createElement('span');
		side.className = 'article-side';
		const reprocess = button('↻', () => onReprocess?.(article), 'ghost read-reprocess');
		reprocess.setAttribute('aria-label', 're-process article');
		side.append(meta, renderDownloadControl(article), reprocess);
		row.append(mark, copy, side);
		wrap.append(row);
		onProbeAudio?.(article);
	});
	return wrap;
}

export function buildArticleScreen({
	doc,
	articleId,
	readSpeak,
	voice,
	speed,
	voiceMenu = false,
	speedMenu = false,
	renderAudioState,
	renderDownloadControl,
	onToggleVoiceMenu,
	onToggleSpeedMenu,
	onSeek,
	onSkip,
	onTogglePlay,
	onOpenInBrowser,
	onOpenLink,
	onReprocess,
	onRemove,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'player article-player';
	const bag = readsOf(doc);
	const article = bag.articles.find((item) => item.id === articleId);
	if (!article) {
		wrap.append(empty('Article gone.'));
		return wrap;
	}
	const chrome = document.createElement('div');
	chrome.className = 'article-chrome';
	const pub = document.createElement('p');
	pub.className = 'hint';
	pub.textContent = article.publication || '';
	const h = document.createElement('h2');
	h.className = 'read-title';
	h.textContent = article.title;
	const downloadRow = document.createElement('div');
	downloadRow.className = 'article-download-row';
	downloadRow.append(renderDownloadControl(article));
	chrome.append(downloadRow, pub, h, renderAudioState(article));
	const dur = readDurationMs(article.text);
	const live = readSpeak.id === article.id;
	const pos = live ? readSpeak.positionMs : (progressFor(bag.progress, article.id)?.positionMs || 0);
	const posRow = document.createElement('div');
	posRow.className = 'player-meta';
	const posEl = document.createElement('p');
	posEl.className = 'hint';
	posEl.id = 'play-pos';
	posEl.textContent = positionLabel(pos, dur);
	const voiceWrap = document.createElement('div');
	voiceWrap.className = 'speed-wrap';
	const currentVoice = XAI_VOICES.find((row) => row.id === voiceId(voice)) || XAI_VOICES[0];
	const voiceTrigger = button(currentVoice.label, () => onToggleVoiceMenu?.(), 'ghost speed-trigger voice-trigger');
	voiceTrigger.setAttribute('aria-label', `voice ${currentVoice.label}`);
	voiceTrigger.setAttribute('aria-haspopup', 'listbox');
	voiceTrigger.setAttribute('aria-expanded', voiceMenu ? 'true' : 'false');
	voiceWrap.append(voiceTrigger);
	const speedWrap = document.createElement('div');
	speedWrap.className = 'speed-wrap';
	const speedTrigger = button(formatSpeed(speed), () => onToggleSpeedMenu?.(), 'ghost speed-trigger');
	speedTrigger.setAttribute('aria-label', `playback speed ${formatSpeed(speed)}`);
	speedTrigger.setAttribute('aria-haspopup', 'listbox');
	speedTrigger.setAttribute('aria-expanded', speedMenu ? 'true' : 'false');
	speedWrap.append(speedTrigger);
	const tools = document.createElement('div');
	tools.className = 'player-tools';
	tools.append(voiceWrap, speedWrap);
	posRow.append(posEl, tools);
	const scrub = document.createElement('div');
	scrub.className = 'scrub';
	scrub.id = 'play-scrub';
	scrub.setAttribute('role', 'slider');
	scrub.tabIndex = 0;
	scrub.setAttribute('aria-label', 'Article playback position');
	scrub.setAttribute('aria-valuemin', '0');
	scrub.setAttribute('aria-valuemax', String(Math.max(0, Math.round(dur / 1000))));
	scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(pos / 1000))));
	const fill = document.createElement('div');
	fill.className = 'scrub-fill';
	fill.id = 'play-scrub-fill';
	const knob = document.createElement('div');
	knob.className = 'scrub-knob';
	knob.id = 'play-scrub-knob';
	scrub.append(fill, knob);
	bindScrub(scrub, (t) => {
		const nextMs = Math.floor(t * dur);
		scrub.setAttribute('aria-valuenow', String(Math.max(0, Math.round(nextMs / 1000))));
		onSeek?.(article, nextMs);
	});
	scrub.addEventListener('keydown', (event) => {
		if (event.key === 'ArrowLeft') {
			event.preventDefault();
			onSkip?.(article, -10_000, dur);
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			onSkip?.(article, 10_000, dur);
		}
	});
	setScrub(dur ? pos / dur : 0, fill, knob);
	const controls = document.createElement('div');
	controls.className = 'player-controls';
	const back15 = button('−15', () => onSkip?.(article, -15_000, dur), 'ghost');
	back15.setAttribute('aria-label', 'Back 15 seconds');
	const fwd15 = button('+15', () => onSkip?.(article, 15_000, dur), 'ghost');
	fwd15.setAttribute('aria-label', 'Forward 15 seconds');
	controls.append(
		back15,
		playPauseButton(!(live && readSpeak.playing), () => onTogglePlay?.(article)),
		fwd15,
	);
	const actions = document.createElement('div');
	actions.className = 'actions';
	actions.append(
		button('open in browser', () => onOpenInBrowser?.(article), 'ghost'),
		button('re-process', () => onReprocess?.(article), 'ghost read-reprocess'),
		button('remove', () => onRemove?.(article), 'ghost'),
	);
	chrome.append(posRow, scrub, controls, actions);
	const miniBar = document.createElement('div');
	miniBar.className = 'article-mini-bar';
	miniBar.hidden = true;
	const miniTitle = document.createElement('button');
	miniTitle.type = 'button';
	miniTitle.className = 'ghost article-mini-title';
	miniTitle.textContent = article.title;
	miniTitle.setAttribute('aria-label', 'Scroll to top');
	const miniControls = document.createElement('div');
	miniControls.className = 'article-mini-controls';
	const miniBack15 = button('−15', () => onSkip?.(article, -15_000, dur), 'ghost');
	miniBack15.setAttribute('aria-label', 'Back 15 seconds');
	const miniFwd15 = button('+15', () => onSkip?.(article, 15_000, dur), 'ghost');
	miniFwd15.setAttribute('aria-label', 'Forward 15 seconds');
	miniControls.append(
		miniBack15,
		playPauseButton(!(live && readSpeak.playing), () => onTogglePlay?.(article)),
		miniFwd15,
	);
	miniBar.append(miniTitle, miniControls);
	const scroller = document.createElement('div');
	scroller.className = 'read-scroll';
	miniTitle.addEventListener('click', () => {
		scroller.scrollTo({ top: 0, behavior: 'smooth' });
	});
	const text = document.createElement('div');
	text.className = 'read-text';
	const parsed = parseArticleLinks(article.text);
	const images = parsed.images || [];
	const rows = readChunks(parsed.text);
	let imgIdx = 0;
	let currentPara = null;
	const flushPara = () => {
		if (currentPara) {
			text.append(currentPara);
			currentPara = null;
		}
	};
	const appendFigure = (image) => {
		const figure = document.createElement('figure');
		figure.className = 'read-figure';
		const img = document.createElement('img');
		img.className = 'read-img';
		img.src = image.url;
		img.alt = image.alt || '';
		img.loading = 'lazy';
		img.decoding = 'async';
		img.referrerPolicy = 'no-referrer';
		img.addEventListener('error', () => figure.remove());
		figure.append(img);
		if (image.alt) {
			const cap = document.createElement('figcaption');
			cap.className = 'read-caption';
			cap.textContent = image.alt;
			figure.append(cap);
		}
		text.append(figure);
	};
	const emitImagesBefore = (offset) => {
		while (imgIdx < images.length && images[imgIdx].offset <= offset) {
			flushPara();
			appendFigure(images[imgIdx]);
			imgIdx += 1;
		}
	};
	if (!rows.length) {
		emitImagesBefore(0);
		if (parsed.text.trim()) {
			const p = document.createElement('p');
			p.className = 'read-para';
			appendLinkedSlice(p, parsed.text, 0, parsed.text.length, parsed.links, onOpenLink);
			text.append(p);
		}
	} else {
		rows.forEach((row, index) => {
			emitImagesBefore(row.start);
			const prev = index > 0 ? rows[index - 1] : null;
			const hasBreak = prev && parsed.text.slice(prev.end, row.start).includes('\n');
			if (hasBreak) flushPara();
			if (!currentPara) {
				currentPara = document.createElement('p');
				currentPara.className = 'read-para';
			} else {
				currentPara.append(document.createTextNode(' '));
			}
			const span = document.createElement('span');
			span.className = 'read-sentence';
			span.dataset.i = String(index);
			span.dataset.start = String(row.start);
			if (live && readSpeak.playing && index === readSpeak.index) span.classList.add('read-current');
			appendLinkedSlice(span, parsed.text, row.start, row.end, parsed.links, onOpenLink);
			currentPara.append(span);
		});
		flushPara();
	}
	emitImagesBefore(Number.POSITIVE_INFINITY);
	scroller.append(chrome, text);
	wrap.append(miniBar, scroller);
	return wrap;
}
