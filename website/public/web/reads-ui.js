import { XAI_VOICES, voiceId } from './ai.js';
import { bindScrub, button, empty, playPauseButton, setScrub } from './dom-ui.js';
import { formatSpeed } from './media.js';
import {
	chunks as readChunks,
	durationMs as readDurationMs,
	positionLabel,
	progressFor,
	readsOf,
} from './reads.js';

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
	onReprocess,
	onRemove,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'player';
	const bag = readsOf(doc);
	const article = bag.articles.find((item) => item.id === articleId);
	if (!article) {
		wrap.append(empty('Article gone.'));
		return wrap;
	}
	const pub = document.createElement('p');
	pub.className = 'hint';
	pub.textContent = article.publication || '';
	const h = document.createElement('h2');
	h.className = 'read-title';
	h.textContent = article.title;
	const downloadRow = document.createElement('div');
	downloadRow.className = 'article-download-row';
	downloadRow.append(renderDownloadControl(article));
	wrap.append(downloadRow, pub, h, renderAudioState(article));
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
	const text = document.createElement('div');
	text.className = 'read-text';
	const rows = readChunks(article.text);
	if (!rows.length) text.textContent = article.text;
	rows.forEach((row, index) => {
		if (index) text.append(document.createTextNode(' '));
		const span = document.createElement('span');
		span.className = 'read-sentence';
		span.dataset.i = String(index);
		span.dataset.start = String(row.start);
		if (live && readSpeak.playing && index === readSpeak.index) span.classList.add('read-current');
		span.textContent = article.text.slice(row.start, row.end);
		text.append(span);
	});
	wrap.append(posRow, scrub, controls, actions, text);
	return wrap;
}
