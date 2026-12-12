import { accessLabel, effectiveProvider, providerLabel } from './ai.js';
import { formatAlarmTime } from './clock.js';
import { DEFAULT_PROMPT, isModePrompt, slashMatches, typeMode, webPrefixes } from './commands.js';
import { button, empty, title } from './dom-ui.js';
import { isDone, openSlot, orderedHabits, pageAfterSwipe } from './habits.js';
import { PRIORITIES_LIST_ID, displayOpenTodos } from './items.js';
import { HOME_MARK_IDLE_MS, formatPercent, homePodcastMark, podcastsOf, watchlist } from './media.js';
import { dayActivityDots, resolveThemeSettings } from './theme.js';
import { homeTemperature, kindOfCode, podcastMarkSvg, weatherGlyphSvg, weatherLabel } from './weather.js';

// iOS enterkeyhint=done is a check that dismisses the keyboard without adding the task.
export function promptEnterHint() {
	return 'go';
}

export function commandSubmitKind(prompt) {
	return prompt === '-' ? 'check' : 'send';
}

export function commandSubmitIcon(kind) {
	const mark = document.createElement('span');
	mark.textContent = kind === 'check' ? '✓' : '→';
	return mark;
}

export function buildHeaderSlot() {
	const el = document.createElement('span');
	el.className = 'app-bar-slot';
	return el;
}

export function buildGearButton(onOpenSettings) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'ghost gear';
	el.setAttribute('aria-label', 'settings');
	el.innerHTML = '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M7.2 1.6h3.6l.55 2.05 1.85-.5 1.8 1.8-.5 1.85 2.05.55v3.6l-2.05.55.5 1.85-1.8 1.8-1.85-.5-.55 2.05H7.2l-.55-2.05-1.85.5-1.8-1.8.5-1.85L1.6 10.8V7.2l2.05-.55-.5-1.85 1.8-1.8 1.85.5.55-2.05z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="9" cy="9" r="2.15" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
	el.addEventListener('click', () => onOpenSettings?.());
	return el;
}

function backButton(onClick) {
	const el = button('<', onClick, 'ghost');
	el.setAttribute('aria-label', 'Back');
	return el;
}

export function buildHeader({
	tab,
	noteMode,
	noteId,
	noteIsOwner = true,
	chatId,
	showId,
	stockSymbol,
	aiSettings,
	onGo,
	onToggleNoteMode,
	onOpenNoteSettings,
	onDeleteNote,
	onOpenChat,
	onStartNewChat,
}) {
	const el = document.createElement('header');
	el.className = 'app-bar';
	if (tab === 'note' || tab === 'chat') el.classList.add('wide-end');
	if (tab === 'note') {
		el.append(backButton(() => onGo?.('notes')));
		el.append(title('note'));
		const tools = document.createElement('span');
		tools.className = 'app-bar-slot note-tools';
		tools.append(
			button(noteMode === 'edit' ? 'view' : 'edit', () => onToggleNoteMode?.(), 'ghost'),
		);
		if (onOpenNoteSettings) {
			const shareBtn = button('share', () => onOpenNoteSettings?.(noteId), 'ghost');
			shareBtn.setAttribute('aria-label', 'note settings');
			tools.append(shareBtn);
		}
		if (noteIsOwner) {
			const delBtn = button('×', () => onDeleteNote?.(noteId), 'ghost danger');
			delBtn.setAttribute('aria-label', 'delete note');
			tools.append(delBtn);
		}
		el.append(tools);
		return el;
	}
	if (tab === 'settings') {
		el.append(backButton(() => onGo?.('home')));
		el.append(title('settings'));
		el.append(buildHeaderSlot());
		return el;
	}
	if (tab === 'chat' || tab === 'chats') {
		const back = tab === 'chats' ? () => (chatId ? onOpenChat?.(chatId) : onGo?.('home')) : () => onGo?.('home');
		el.append(backButton(back));
		el.append(title(tab === 'chats' ? 'chats' : 'chat'));
		if (tab === 'chat') {
			const tools = document.createElement('span');
			tools.className = 'app-bar-slot chat-tools';
			const provider = button(providerLabel(effectiveProvider(aiSettings)), () => onGo?.('settings'), 'ghost');
			provider.title = accessLabel(aiSettings);
			provider.setAttribute('aria-label', 'AI settings');
			const fresh = button('new', () => onStartNewChat?.(), 'ghost');
			fresh.setAttribute('aria-label', 'new chat');
			tools.append(fresh, provider, button('hist', () => onGo?.('chats'), 'ghost'));
			el.append(tools);
		} else {
			el.append(buildHeaderSlot());
		}
		return el;
	}
	const back = tab === 'show' || tab === 'recent' || tab === 'next'
		? () => onGo?.('pods')
		: tab === 'article'
			? () => onGo?.('read')
			: tab === 'video'
				? () => onGo?.('videos')
		: tab === 'stock'
			? () => onGo?.('stocks')
			: tab === 'episode'
				? () => (showId ? onGo?.('show') : onGo?.('pods'))
				: () => onGo?.('home');
	el.append(backButton(back));
	const heading = tab === 'pods'
		? 'podcasts'
		: tab === 'read' || tab === 'article'
			? 'articles'
		: tab === 'videos' || tab === 'video'
			? 'videos'
		: tab === 'tasks'
			? 'tasks'
			: tab === 'stock'
				? (stockSymbol || 'stock')
				: tab === 'recent'
					? 'recent'
					: tab === 'next'
						? 'next'
						: tab;
	el.append(title(heading));
	el.append(buildGearButton(() => onGo?.('settings')));
	return el;
}

export function buildAnalogClock({ settings = {}, onOpenClock }) {
	const now = new Date();
	const theme = resolveThemeSettings(settings);
	const wrap = document.createElement('div');
	wrap.className = `clock${theme.clockFace === 'DIGITAL' ? ' clock-digital' : ''}`;
	wrap.setAttribute('role', 'button');
	wrap.setAttribute('aria-label', 'open clock');
	wrap.tabIndex = 0;
	wrap.addEventListener('click', () => onOpenClock?.());
	wrap.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onOpenClock?.();
		}
	});
	const time = document.createElement('div');
	time.className = theme.clockFace === 'DIGITAL' ? 'clock-time clock-time-digital' : 'clock-time';
	time.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	const date = document.createElement('div');
	date.className = 'clock-date';
	date.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
	if (theme.clockFace !== 'DIGITAL') {
		const h = now.getHours() % 12;
		const m = now.getMinutes();
		const s = now.getSeconds();
		const hour = (h + m / 60) * 30;
		const minute = (m + s / 60) * 6;
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('class', 'clock-face');
		svg.setAttribute('viewBox', '0 0 100 100');
		svg.innerHTML = `
			<circle cx="50" cy="50" r="46" fill="none" stroke="var(--line)" stroke-width="2"/>
			<circle cx="50" cy="50" r="2.5" fill="var(--accent)"/>
			<line x1="50" y1="50" x2="50" y2="28" stroke="var(--fg)" stroke-width="3" stroke-linecap="round" transform="rotate(${hour} 50 50)"/>
			<line x1="50" y1="50" x2="50" y2="18" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" transform="rotate(${minute} 50 50)"/>
		`;
		wrap.append(svg);
	}
	wrap.append(time, date);
	return wrap;
}

export function buildPodcastMark({ doc, readSpeak, audio, episodeId, pausedAt, onToggleArticle, onToggleEpisode, onOpenPods }) {
	const article = readSpeak.playing && readSpeak.article ? readSpeak.article : null;
	const playing = article ? true : Boolean(audio.src) && !audio.paused;
	const loaded = article ? true : Boolean(episodeId && audio.src);
	const pausedFor = article ? null : (pausedAt ? Date.now() - pausedAt : null);
	const mark = homePodcastMark(playing, loaded, pausedFor, HOME_MARK_IDLE_MS);
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'home-mark podcast-mark';
	btn.title = mark === 'PAUSE' ? 'pause' : mark === 'PLAY' ? 'play' : 'podcasts';
	btn.setAttribute('aria-label', btn.title);
	btn.innerHTML = podcastMarkSvg(mark);
	btn.addEventListener('click', () => {
		if (article && mark !== 'HEADPHONES') {
			onToggleArticle?.(article);
			return;
		}
		if (mark === 'HEADPHONES') onOpenPods?.();
		else if (episodeId) {
			const ep = podcastsOf(doc).episodes.find((row) => row.id === episodeId);
			if (ep) onToggleEpisode?.(ep);
			else onOpenPods?.();
		} else onOpenPods?.();
	});
	return btn;
}

export function buildWeatherMark({ weather, units, onOpenWeather }) {
	const snap = weather?.current;
	if (!snap) return document.createElement('div');
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'home-mark weather-mark';
	const kind = kindOfCode(snap.code);
	const icon = document.createElement('span');
	icon.className = 'weather-glyph';
	icon.innerHTML = weatherGlyphSvg(kind, snap.isDay);
	const tempEl = document.createElement('div');
	tempEl.textContent = homeTemperature(snap.temperatureC, units);
	btn.append(icon, tempEl);
	btn.title = `${homeTemperature(snap.temperatureC, units)} ${weatherLabel(snap.code)}`;
	btn.setAttribute('aria-label', btn.title);
	btn.addEventListener('click', () => onOpenWeather?.());
	return btn;
}

export function buildTickerMark({ doc, quotes = {}, tickerAt = 0, onOpenStocks }) {
	const list = watchlist(doc);
	if (!list.length) return null;
	const item = list[tickerAt % list.length];
	const live = quotes[String(item.symbol).toUpperCase()];
	const pct = live?.changePercent ?? item.changePercent;
	const wrap = document.createElement('button');
	wrap.type = 'button';
	wrap.className = 'home-mark ticker-mark';
	const name = document.createElement('div');
	name.textContent = item.symbol;
	const change = document.createElement('div');
	change.className = `pct${pct == null ? '' : pct >= 0 ? ' up' : ' down'}`;
	change.textContent = formatPercent(pct) || '—';
	wrap.append(name, change);
	wrap.addEventListener('click', () => onOpenStocks?.());
	return wrap;
}

export function formatMinimalPeekDate(now = new Date()) {
	const d = now instanceof Date ? now : new Date(now);
	return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }).toLowerCase();
}

function nextEnabledAlarmSummary(alarms = []) {
	const enabled = (Array.isArray(alarms) ? alarms : [])
		.filter((row) => row && row.enabled !== false && row.hour != null && row.minute != null)
		.sort((a, b) => (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute));
	if (!enabled.length) return '';
	const first = enabled[0];
	const when = formatAlarmTime(first.hour, first.minute);
	const label = String(first.label || '').trim();
	return label ? `alarm ${when} · ${label}` : `alarm ${when}`;
}

export function buildMinimalPeekWidget({
	now = new Date(),
	doc = null,
	weather = null,
	units = 'METRIC',
	statusEl = null,
	podcastMarkEl = null,
	tickerMarkEl = null,
	onOpenClock,
	onOpenWeather,
	onOpenSettings,
}) {
	const widget = document.createElement('section');
	widget.className = 'minimal-peek';
	widget.setAttribute('aria-label', 'Minimal Peek widget');

	const topBar = document.createElement('div');
	topBar.className = 'minimal-peek-bar';
	const left = document.createElement('div');
	left.className = 'home-side';
	if (podcastMarkEl) left.append(podcastMarkEl);
	const right = document.createElement('div');
	right.className = 'home-side right';
	if (tickerMarkEl) right.append(tickerMarkEl);
	right.append(buildGearButton(() => onOpenSettings?.()));
	topBar.append(left, right);

	const mainRow = document.createElement('div');
	mainRow.className = 'minimal-peek-main';

	const info = document.createElement('div');
	info.className = 'minimal-peek-info';

	const dateBtn = document.createElement('button');
	dateBtn.type = 'button';
	dateBtn.className = 'minimal-peek-date';
	dateBtn.setAttribute('aria-label', 'open clock');
	dateBtn.textContent = formatMinimalPeekDate(now);
	dateBtn.addEventListener('click', () => onOpenClock?.());
	info.append(dateBtn);

	const snap = weather?.current;
	const alarmSummary = nextEnabledAlarmSummary(doc?.alarms);
	if (snap) {
		const weatherBtn = document.createElement('button');
		weatherBtn.type = 'button';
		weatherBtn.className = 'minimal-peek-summary minimal-peek-weather';
		const icon = document.createElement('span');
		icon.className = 'weather-glyph sm';
		icon.innerHTML = weatherGlyphSvg(kindOfCode(snap.code), snap.isDay);
		const text = document.createElement('span');
		text.textContent = `${homeTemperature(snap.temperatureC, units)} · ${weatherLabel(snap.code).toLowerCase()}`;
		weatherBtn.append(icon, text);
		weatherBtn.addEventListener('click', () => onOpenWeather?.());
		info.append(weatherBtn);
	}
	if (alarmSummary) {
		const eventBtn = document.createElement('button');
		eventBtn.type = 'button';
		eventBtn.className = 'minimal-peek-summary minimal-peek-event';
		eventBtn.textContent = alarmSummary;
		eventBtn.addEventListener('click', () => onOpenClock?.());
		info.append(eventBtn);
	}

	const timeBtn = document.createElement('button');
	timeBtn.type = 'button';
	timeBtn.className = 'minimal-peek-time';
	timeBtn.setAttribute('aria-label', 'open clock');
	timeBtn.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	timeBtn.addEventListener('click', () => onOpenClock?.());

	mainRow.append(info, timeBtn);

	const dots = document.createElement('div');
	dots.className = 'minimal-dots';
	dots.setAttribute('aria-label', 'daily activity dots');
	for (const state of dayActivityDots(now.getHours())) {
		const dot = document.createElement('span');
		dot.className = `minimal-dot ${state}`;
		dots.append(dot);
	}

	widget.append(topBar, mainRow, dots);
	if (statusEl) {
		statusEl.classList.add('minimal-peek-status');
		widget.append(statusEl);
	}
	return widget;
}

export function buildHomeScreen({
	doc,
	items = [],
	pendingComplete,
	menu = null,
	homePane = 0,
	weather = null,
	units = 'METRIC',
	statusEl,
	podcastMarkEl,
	weatherMarkEl,
	tickerMarkEl,
	renderTodoRow,
	renderHabitRow,
	onSetHomePane,
	onGo,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'home';
	const theme = resolveThemeSettings(doc?.settings);
	if (theme.theme === 'PLAIN') {
		wrap.append(
			buildMinimalPeekWidget({
				doc,
				weather,
				units,
				statusEl,
				podcastMarkEl,
				tickerMarkEl,
				onOpenClock: () => onGo?.('clock'),
				onOpenWeather: () => onGo?.('weather'),
				onOpenSettings: () => onGo?.('settings'),
			}),
		);
	} else {
		const hero = document.createElement('div');
		hero.className = 'home-hero';
		const left = document.createElement('div');
		left.className = 'home-side';
		left.append(podcastMarkEl, weatherMarkEl);
		const cluster = document.createElement('div');
		cluster.className = 'home-clock';
		cluster.append(buildAnalogClock({ settings: doc?.settings, onOpenClock: () => onGo?.('clock') }), statusEl);
		const right = document.createElement('div');
		right.className = 'home-side right';
		if (tickerMarkEl) right.append(tickerMarkEl);
		right.append(buildGearButton(() => onGo?.('settings')));
		hero.append(left, cluster, right);
		wrap.append(hero);
	}
	if (!menu) {
		const limit = theme.homeTodoCount;
		const switcher = document.createElement('div');
		switcher.className = 'home-pane-toggle';
		const tasksBtn = button('tasks', () => {
			if (homePane === 0) return;
			onSetHomePane?.(0);
		}, homePane === 0 ? 'ghost active' : 'ghost');
		tasksBtn.setAttribute('aria-pressed', homePane === 0 ? 'true' : 'false');
		const habitsBtn = button('habits', () => {
			if (homePane === 1) return;
			onSetHomePane?.(1);
		}, homePane === 1 ? 'ghost active' : 'ghost');
		habitsBtn.setAttribute('aria-pressed', homePane === 1 ? 'true' : 'false');
		switcher.append(tasksBtn, habitsBtn);
		wrap.append(switcher);

		const swipe = document.createElement('div');
		swipe.className = 'home-swipe';
		let startX = 0;
		let startY = 0;
		swipe.addEventListener('pointerdown', (event) => {
			startX = event.clientX;
			startY = event.clientY;
		});
		swipe.addEventListener('pointerup', (event) => {
			const dx = event.clientX - startX;
			const dy = event.clientY - startY;
			if (Math.abs(dx) <= Math.abs(dy) * 1.2) return;
			const next = pageAfterSwipe(homePane || 0, dx, 48);
			if (next === homePane) return;
			onSetHomePane?.(next);
		});
		const todos = document.createElement('div');
		todos.className = 'home-todos';
		if (limit > 0) {
			if (homePane === 1) {
				const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
				const now = Date.now();
				const rows = orderedHabits(doc?.habits || [])
					.map((habit) => ({ habit, slot: openSlot(habit, now, zone) }))
					.filter((row) => row.slot != null)
					.sort((a, b) => Number(isDone(doc.habitMarks, a.habit.id, a.slot)) - Number(isDone(doc.habitMarks, b.habit.id, b.slot)))
					.slice(0, limit);
				if (!rows.length) todos.append(empty('No habits yet.'));
				for (const row of rows) todos.append(renderHabitRow(row.habit, row.slot, false));
			} else {
				for (const item of displayOpenTodos(items, pendingComplete, PRIORITIES_LIST_ID).slice(0, limit)) {
					todos.append(renderTodoRow(item, item.completedAt != null, false));
				}
			}
		}
		swipe.append(todos);
		wrap.append(swipe);
		const more = button(homePane === 1 ? '… more habits >' : '… more tasks >', () => onGo?.(homePane === 1 ? 'habits' : 'tasks'), 'more-link');
		wrap.append(more);
	}
	return wrap;
}

export function buildHelpScreen() {
	const wrap = document.createElement('div');
	wrap.className = 'help';
	const pre = document.createElement('pre');
	pre.textContent = [
		'-  todo',
		'+  note',
		'$  stock',
		'?  ask AI',
		'/  slash (ai articles clock habits help home notes podcasts pull push settings stocks tasks videos weather)',
		'',
		'Tap the prompt glyph for the prefix menu.',
		'Tap the clock on home for alarms, timers, and world clock.',
		'On podcasts, > searches shows or subscribes to an RSS / OPML URL.',
		'On articles, > takes a URL. 1 opens the first article.',
		'On videos, > takes a YouTube video URL, channel URL, or search query.',
		'On clock, > adds an alarm (7:30 weekdays gym), timer (5m tea), or timezone (Tokyo).',
		'Shortcuts: Esc cancels edit / closes menus / goes back. ← → switches Tasks & Habits on home.',
	].join('\n');
	wrap.append(pre);
	return wrap;
}

export function buildPrefixMenu(onPickPrefix) {
	const list = document.createElement('div');
	list.className = 'command-list';
	for (const row of webPrefixes()) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'row';
		const mark = document.createElement('span');
		mark.className = 'mark';
		mark.textContent = row.glyph;
		const body = document.createElement('span');
		body.className = 'body';
		body.textContent = row.label;
		btn.append(mark, body);
		btn.addEventListener('click', () => onPickPrefix?.(row.glyph));
		list.append(btn);
	}
	return list;
}

export function buildSlashMenu(draft, onRunSlash) {
	const list = document.createElement('div');
	list.className = 'command-list';
	for (const row of slashMatches(draft)) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'row';
		const mark = document.createElement('span');
		mark.className = 'mark';
		mark.textContent = '/';
		const body = document.createElement('span');
		body.className = 'body';
		body.textContent = `${row.name}  ${row.label}`;
		btn.append(mark, body);
		btn.addEventListener('click', () => onRunSlash?.(row.name));
		list.append(btn);
	}
	return list;
}

export function buildCommandBar({
	tab,
	prompt,
	draft,
	menu,
	editTodoId,
	editHabitId,
	onGlyphClick,
	onInput,
	onEscapeEdit,
	onSubmit,
}) {
	const form = document.createElement('form');
	form.className = 'command-bar';
	const glyph = document.createElement('button');
	glyph.type = 'button';
	glyph.className = 'prompt-glyph';
	glyph.setAttribute('aria-label', 'Command mode');
	glyph.textContent = prompt;
	glyph.addEventListener('click', () => {
		const resetHome = tab === 'home' && isModePrompt(prompt) && prompt !== DEFAULT_PROMPT && !draft;
		onGlyphClick?.(resetHome, menu);
	});
	const input = document.createElement('input');
	input.className = 'command-input';
	input.setAttribute('aria-label', 'Command input');
	input.value = draft;
	input.autocomplete = 'off';
	input.autocapitalize = prompt === '$' ? 'off' : 'sentences';
	input.spellcheck = prompt === '-' || prompt === '+';
	input.enterKeyHint = promptEnterHint();
	input.addEventListener('input', () => {
		const next = typeMode(prompt, input.value);
		onInput?.(next);
	});
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && (editTodoId || editHabitId)) {
			event.preventDefault();
			onEscapeEdit?.();
			return;
		}
		if (event.key !== 'Enter' || event.isComposing) return;
		event.preventDefault();
		onSubmit?.();
	});
	const submit = document.createElement('button');
	submit.type = 'submit';
	submit.className = 'command-submit';
	submit.setAttribute('aria-label', commandSubmitKind(prompt) === 'check' ? 'save task' : 'run command');
	submit.append(commandSubmitIcon(commandSubmitKind(prompt)));
	form.append(glyph, input, submit);
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		onSubmit?.();
	});
	return form;
}

export function buildCommandDock({
	tab,
	prompt,
	draft,
	menu,
	editTodoId,
	editHabitId,
	onPickPrefix,
	onRunSlash,
	onCancelEdit,
	onGlyphClick,
	onInput,
	onSubmit,
}) {
	const dock = document.createElement('div');
	dock.className = 'command-dock';
	if (menu === 'prefix') dock.append(buildPrefixMenu(onPickPrefix));
	else if (menu === 'slash') dock.append(buildSlashMenu(draft, onRunSlash));
	if (editTodoId || editHabitId) {
		const bar = document.createElement('div');
		bar.className = 'edit-banner';
		const label = document.createElement('span');
		label.textContent = editHabitId ? 'editing habit · Esc to cancel' : 'editing task · Esc to cancel';
		const cancel = button('×', () => onCancelEdit?.(), 'ghost');
		cancel.setAttribute('aria-label', 'cancel edit');
		bar.append(label, cancel);
		dock.append(bar);
	}
	dock.append(
		buildCommandBar({
			tab,
			prompt,
			draft,
			menu,
			editTodoId,
			editHabitId,
			onGlyphClick,
			onInput,
			onEscapeEdit: onCancelEdit,
			onSubmit,
		}),
	);
	return dock;
}
