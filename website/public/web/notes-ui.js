import { button, empty, iconButton, section } from './dom-ui.js';
import { noteTitle, notesByEdited } from './items.js';
import { renderMarkdown } from './markdown.js';
import { buildInvitesBanner, buildSharingPanel } from './tasks-ui.js';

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
		origin = getNotes().findIndex((item) => item.id === id);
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
			const count = getNotes().length;
			const shift = rowH > 1 ? Math.round(dy / rowH) : 0;
			lastTo = Math.max(0, Math.min(count - 1, origin + shift));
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

export function buildNoteSettingsScreen({
	note,
	shareMeta = null,
	signedIn = false,
	shareStatus = '',
	shareBusy = false,
	onClose,
	onInviteEmail,
	onRevokeEmail,
	onLeaveNote,
	onDeleteNote,
}) {
	const panel = document.createElement('div');
	panel.className = 'habit-detail';
	if (!note) {
		panel.append(empty('Note missing.'));
		return panel;
	}
	const isOwner = shareMeta ? shareMeta.isOwner !== false : !note._shared;
	const ownerEmail = shareMeta?.ownerEmail || note._ownerEmail || '';
	const members = shareMeta?.members || note._members || [];

	const head = document.createElement('div');
	head.className = 'habit-detail-head';
	const back = button('<', () => onClose?.(), 'ghost');
	back.setAttribute('aria-label', 'back to note');
	const heading = document.createElement('span');
	heading.className = 'habit-detail-title';
	heading.textContent = noteTitle(note.text);
	head.append(back, heading);
	panel.append(head);

	const body = document.createElement('div');
	body.className = 'habit-detail-body';
	body.append(
		buildSharingPanel({
			kindLabel: 'note',
			signedIn,
			isOwner,
			ownerEmail,
			members,
			status: shareStatus,
			busy: shareBusy,
			onInviteEmail: (email) => onInviteEmail?.(note.id, email),
			onRevokeEmail: (email) => onRevokeEmail?.(note.id, email),
			onLeave: () => onLeaveNote?.(note.id),
		}),
	);

	if (isOwner) {
		const actions = document.createElement('div');
		actions.className = 'actions habit-detail-actions';
		actions.append(button('delete note', () => onDeleteNote?.(note.id), 'ghost danger'));
		body.append(actions);
	}

	panel.append(body);
	return panel;
}

export function buildNotesScreen({
	items = [],
	getItems,
	invites = [],
	shareMetaById = null,
	noteSettingsId = null,
	signedIn = false,
	shareStatus = '',
	shareBusy = false,
	getSuppressOpen,
	setSuppressOpen,
	onOpenNote,
	onOpenNoteSettings,
	onCloseNoteSettings,
	onInviteNoteEmail,
	onRevokeNoteEmail,
	onLeaveNote,
	onAcceptInvite,
	onDeclineInvite,
	onMoveNote,
	onDeleteNote,
}) {
	if (noteSettingsId) {
		const target = notesByEdited(items).find((entry) => entry.id === noteSettingsId) || null;
		const meta = shareMetaById ? shareMetaById.get(noteSettingsId) || null : null;
		return buildNoteSettingsScreen({
			note: target,
			shareMeta: meta,
			signedIn,
			shareStatus,
			shareBusy,
			onClose: onCloseNoteSettings,
			onInviteEmail: onInviteNoteEmail,
			onRevokeEmail: onRevokeNoteEmail,
			onLeaveNote,
			onDeleteNote,
		});
	}

	const wrap = document.createElement('div');
	const inviteBanner = buildInvitesBanner({
		invites,
		kindLabel: 'note',
		onAcceptInvite,
		onDeclineInvite,
	});
	if (inviteBanner) wrap.append(inviteBanner);

	const notes = notesByEdited(items);
	const personalNotes = notes.filter((n) => !n._shared);
	if (!notes.length) wrap.append(empty('No notes yet. Sync your account or type +.'));
	notes.forEach((item) => {
		const when = item.updatedAt || item.createdAt;
		const meta = shareMetaById ? shareMetaById.get(item.id) || null : null;
		const isOwner = meta ? meta.isOwner !== false : !item._shared;
		const memberCount = (meta?.members || item._members || []).length;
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
		const subParts = [];
		if (when) subParts.push(new Date(when).toLocaleDateString());
		if (!isOwner) subParts.push(`shared by ${meta?.ownerEmail || item._ownerEmail || 'collaborator'}`);
		else if (memberCount > 0) subParts.push(`shared (${memberCount})`);
		if (subParts.length) {
			const sub = document.createElement('span');
			sub.className = 'sub';
			sub.textContent = subParts.join(' · ');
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
		if (!item._shared && personalNotes.length > 1) {
			const personalIndex = personalNotes.findIndex((n) => n.id === item.id);
			row.append(buildNoteMoveButtons(item.id, personalIndex, personalNotes.length, onMoveNote));
			attachNoteDrag(row, item.id, {
				getNotes: () => notesByEdited(getItems ? getItems() : items).filter((n) => !n._shared),
				onMove: onMoveNote,
				setSuppressOpen: setSuppressOpen || (() => {}),
			});
		}
		if (onOpenNoteSettings) {
			const shareBtn = iconButton(
				'note settings',
				'M7.2 1.6h3.6l.55 2.05 1.85-.5 1.8 1.8-.5 1.85 2.05.55v3.6l-2.05.55.5 1.85-1.8 1.8-1.85-.5-.55 2.05H7.2l-.55-2.05-1.85.5-1.8-1.8.5-1.85L1.6 10.8V7.2l2.05-.55-.5-1.85 1.8-1.8 1.85.5.55-2.05z',
				() => onOpenNoteSettings?.(item.id),
			);
			row.append(shareBtn);
		}
		if (isOwner) {
			const del = iconButton('delete note', 'M5 5l8 8M13 5L5 13', () => onDeleteNote?.(item.id));
			del.classList.add('danger');
			row.append(del);
		}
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
