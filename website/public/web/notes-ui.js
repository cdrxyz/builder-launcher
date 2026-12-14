import { empty, iconButton } from './dom-ui.js';
import { noteTitle, notesByEdited } from './items.js';
import { renderMarkdown } from './markdown.js';

export function buildNoteMoveButtons(id, index, count, onMove) {
	const box = document.createElement('div');
	box.className = 'task-move';
	box.append(
		iconButton('move note up', 'M5 11.5L9 6.5l4 5', () => onMove(id, -1), index === 0),
		iconButton('move note down', 'M5 6.5L9 11.5l4-5', () => onMove(id, 1), index === count - 1),
	);
	return box;
}

export function attachNoteDrag(row, id, { getNotes, onMove, setSuppressOpen }) {
	let timer = 0;
	let pointerId = null;
	let startY = 0;
	let startX = 0;
	let dragging = false;
	let origin = 0;
	let dragCount = 0;
	let lastTo = 0;
	let rowH = 0;
	const clear = () => window.clearTimeout(timer);
	const resetDragStyles = () => {
		const scroller = row.closest('main');
		if (scroller) scroller.style.overflow = '';
		row.classList.remove('task-dragging');
		row.style.transform = '';
	};
	row.addEventListener('pointerdown', (event) => {
		if (event.button != null && event.button !== 0) return;
		if (event.target.closest('.task-move, .row-icon, .danger')) return;
		pointerId = event.pointerId;
		startY = event.clientY;
		startX = event.clientX;
		const list = getNotes();
		origin = list.findIndex((item) => item.id === id);
		dragCount = list.length;
		lastTo = origin;
		dragging = false;
		clear();
		timer = window.setTimeout(() => {
			if (origin < 0 || pointerId == null) return;
			try {
				row.setPointerCapture(pointerId);
			} catch {
				resetDragStyles();
				pointerId = null;
				return;
			}
			dragging = true;
			setSuppressOpen(true);
			row.classList.add('task-dragging');
			const box = row.getBoundingClientRect();
			rowH = box.height + 6;
			const scroller = row.closest('main');
			if (scroller) scroller.style.overflow = 'hidden';
		}, 320);
	});
	row.addEventListener(
		'pointermove',
		(event) => {
			if (event.pointerId !== pointerId) return;
			const dy = event.clientY - startY;
			const dx = event.clientX - startX;
			if (!dragging) {
				if (Math.hypot(dx, dy) > 8) clear();
				return;
			}
			event.preventDefault();
			row.style.transform = `translateY(${dy}px)`;
			const shift = rowH > 1 ? Math.round(dy / rowH) : 0;
			lastTo = Math.max(0, Math.min(dragCount - 1, origin + shift));
		},
		{ passive: false },
	);
	const finish = (event) => {
		if (event.pointerId !== pointerId) return;
		clear();
		pointerId = null;
		resetDragStyles();
		if (!dragging) return;
		dragging = false;
		setSuppressOpen(true);
		window.setTimeout(() => {
			setSuppressOpen(false);
		}, 0);
		if (event.type === 'pointerup' && lastTo !== origin) onMove(id, lastTo - origin);
	};
	row.addEventListener('pointerup', finish);
	row.addEventListener('pointercancel', finish);
	row.addEventListener('lostpointercapture', finish);
}

export function buildNotesScreen({
	items = [],
	getItems,
	getSuppressOpen,
	setSuppressOpen,
	onOpenNote,
	onMoveNote,
	onDeleteNote,
}) {
	const wrap = document.createElement('div');
	const notes = notesByEdited(items);
	if (!notes.length) wrap.append(empty('No notes yet. Sync your account or type +.'));
	notes.forEach((item, index) => {
		const when = item.updatedAt || item.createdAt;
		const row = document.createElement('div');
		row.className = 'row';
		row.dataset.noteId = item.id;
		const open = document.createElement('button');
		open.type = 'button';
		open.className = 'copy row-open';
		const body = document.createElement('span');
		body.className = 'body';
		body.textContent = noteTitle(item.text);
		open.append(body);
		if (when) {
			const sub = document.createElement('span');
			sub.className = 'sub';
			sub.textContent = new Date(when).toLocaleDateString();
			open.append(sub);
		}
		open.addEventListener('click', (event) => {
			if (getSuppressOpen?.()) {
				setSuppressOpen?.(false);
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			onOpenNote?.(item.id);
		});
		row.append(open);
		if (notes.length > 1) {
			row.append(buildNoteMoveButtons(item.id, index, notes.length, onMoveNote));
			attachNoteDrag(row, item.id, {
				getNotes: () => notesByEdited(getItems ? getItems() : items),
				onMove: onMoveNote,
				setSuppressOpen: setSuppressOpen || (() => {}),
			});
		}
		const del = iconButton('delete note', 'M5 5l8 8M13 5L5 13', () => onDeleteNote?.(item.id));
		del.classList.add('danger');
		row.append(del);
		wrap.append(row);
	});
	return wrap;
}

export function buildNoteScreen({ item, noteMode = 'view', onUpdateNote }) {
	const wrap = document.createElement('div');
	wrap.className = 'note-editor';
	if (!item) {
		wrap.append(empty('Note missing.'));
		return wrap;
	}
	if (noteMode === 'view') {
		const preview = document.createElement('div');
		preview.className = 'note-preview';
		preview.innerHTML = renderMarkdown(item.text);
		wrap.append(preview);
		return wrap;
	}
	const area = document.createElement('textarea');
	area.value = item.text;
	area.addEventListener('input', () => onUpdateNote?.(item.id, area.value));
	wrap.append(area);
	return wrap;
}
