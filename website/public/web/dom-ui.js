import { applyPasswordManagerAttrs } from './account.js';
import { playPauseSvg } from './weather.js';

export function title(text) {
	const h = document.createElement('h1');
	h.className = 'screen-title';
	h.textContent = text;
	return h;
}

export function empty(text) {
	const p = document.createElement('p');
	p.className = 'empty';
	p.textContent = text;
	return p;
}

export function section(text) {
	const h = document.createElement('p');
	h.className = 'hint';
	h.style.marginTop = '1.25rem';
	h.textContent = text;
	return h;
}

export function noFocusScroll(el) {
	el.addEventListener('pointerdown', (event) => event.preventDefault());
}

export function field(labelText, name, value, placeholder, type = 'text') {
	const label = document.createElement('label');
	const span = document.createElement('span');
	span.textContent = labelText;
	const input = document.createElement('input');
	input.name = name;
	input.type = type;
	input.value = value || '';
	input.placeholder = placeholder || '';
	applyPasswordManagerAttrs(input, name, type);
	input.autocapitalize = 'off';
	input.spellcheck = false;
	label.append(span, input);
	return label;
}

export function button(label, onClick, className) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = className;
	el.textContent = label;
	el.addEventListener('click', onClick);
	return el;
}

export function iconButton(label, path, onClick, disabled = false) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'ghost row-icon';
	el.setAttribute('aria-label', label);
	el.innerHTML = `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
	if (disabled) {
		el.disabled = true;
		return el;
	}
	el.addEventListener('click', (event) => {
		event.stopPropagation();
		onClick();
	});
	return el;
}

export function listRow({ title: titleText, subtitle = '', meta = '', dim = false, trail = null, onClick, onContextMenu }) {
	const row = document.createElement('button');
	row.type = 'button';
	row.className = `row${dim ? ' done' : ''}`;
	const copy = document.createElement('span');
	copy.className = 'copy';
	const body = document.createElement('span');
	body.className = 'body';
	body.textContent = titleText;
	copy.append(body);
	if (subtitle) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = subtitle;
		copy.append(sub);
	}
	row.append(copy);
	if (meta) {
		const side = document.createElement('span');
		side.className = 'meta';
		side.textContent = meta;
		row.append(side);
	}
	if (trail) row.append(trail);
	if (onClick) row.addEventListener('click', onClick);
	if (onContextMenu) {
		row.addEventListener('contextmenu', (event) => {
			event.preventDefault();
			onContextMenu(event);
		});
	}
	return row;
}

export function stockTrail(priceText, pctText, pctClass) {
	const trail = document.createElement('span');
	trail.className = 'trail';
	if (priceText) {
		const price = document.createElement('span');
		price.className = 'price';
		price.textContent = priceText;
		trail.append(price);
	}
	if (pctText) {
		const pct = document.createElement('span');
		pct.className = pctClass;
		pct.textContent = pctText;
		trail.append(pct);
	}
	return trail;
}

export function playPauseButton(paused, onClick) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'play-toggle';
	el.setAttribute('aria-label', paused ? 'play' : 'pause');
	el.innerHTML = playPauseSvg(!paused);
	el.addEventListener('click', onClick);
	return el;
}

export function mediaNowPlaying(titleText, show, playing, onOpen, onToggle) {
	const wrap = document.createElement('div');
	wrap.className = 'now-playing';
	const copy = document.createElement('button');
	copy.type = 'button';
	copy.className = 'copy';
	const label = document.createElement('span');
	label.className = 'label';
	label.textContent = 'now playing';
	const titleEl = document.createElement('span');
	titleEl.className = 'title';
	titleEl.textContent = titleText;
	copy.append(label, titleEl);
	if (show) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = show;
		copy.append(sub);
	}
	copy.addEventListener('click', onOpen);
	const play = document.createElement('button');
	play.type = 'button';
	play.className = 'ghost play';
	play.setAttribute('aria-label', playing ? 'pause' : 'play');
	play.innerHTML = playPauseSvg(playing);
	play.addEventListener('click', onToggle);
	wrap.append(copy, play);
	return wrap;
}

export function setScrub(t, fill, knob) {
	const pct = `${Math.min(1, Math.max(0, t)) * 100}%`;
	if (fill) fill.style.width = pct;
	if (knob) knob.style.left = pct;
}

export function bindScrub(el, onFraction) {
	const read = (event) => {
		const rect = el.getBoundingClientRect();
		if (!(rect.width > 0)) return;
		const x = (event.touches ? event.touches[0].clientX : event.clientX) - rect.left;
		onFraction(Math.min(1, Math.max(0, x / rect.width)));
	};
	el.addEventListener('pointerdown', (event) => {
		event.preventDefault();
		try {
			el.setPointerCapture?.(event.pointerId);
		} catch {
			/* ignore capture errors */
		}
		read(event);
		const move = (ev) => read(ev);
		const up = () => {
			el.removeEventListener('pointermove', move);
			el.removeEventListener('pointerup', up);
			el.removeEventListener('pointercancel', up);
		};
		el.addEventListener('pointermove', move);
		el.addEventListener('pointerup', up);
		el.addEventListener('pointercancel', up);
	});
}
