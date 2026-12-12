export const PRIORITIES_LIST_ID = '';
export const PRIORITIES_LIST_NAME = 'Priorities';

export function isTodo(item) {
	return String(item?.kind || '').toLowerCase() === 'todo';
}

export function itemListId(item) {
	return String(item?.listId || '');
}

export function orderedTaskLists(lists) {
	return (lists || [])
		.filter((list) => list && list.id)
		.slice()
		.sort((a, b) => {
			const oa = Number(a.order) || 0;
			const ob = Number(b.order) || 0;
			if (oa !== 0 || ob !== 0) {
				if (oa === 0) return 1;
				if (ob === 0) return -1;
				if (oa !== ob) return ob - oa;
			}
			const ca = Number(a.createdAt) || 0;
			const cb = Number(b.createdAt) || 0;
			if (ca !== cb) return ca - cb;
			return String(a.id).localeCompare(String(b.id));
		});
}

export function todosInList(items, listId = PRIORITIES_LIST_ID) {
	const target = String(listId || '');
	return (items || []).filter((item) => isTodo(item) && itemListId(item) === target);
}

export function isNote(item) {
	return String(item?.kind || '').toLowerCase() === 'note';
}

export function isDone(item) {
	return item?.completedAt != null;
}

// A toggle is an edit. Clearing completedAt without a newer updatedAt loses
// to the synced checked-off copy, whose stamp is the completion time.
export function toggledTodo(item, now) {
	const markingDone = item?.completedAt == null;
	return { ...item, completedAt: markingDone ? now : null, updatedAt: now };
}

export function editedAt(item) {
	return item?.updatedAt > 0 ? item.updatedAt : item?.createdAt || 0;
}

export function noteTitle(text) {
	const line = String(text || '')
		.split('\n')[0]
		.replace(/^#+\s*/, '')
		.trim();
	return line || 'untitled';
}

export function taskRank(item) {
	const order = Number(item?.order) || 0;
	return order !== 0 ? order : Number(item?.createdAt) || 0;
}

export function openTodos(items, listId = null) {
	return (items || [])
		.filter((item) => isTodo(item) && !isDone(item) && (listId == null || itemListId(item) === String(listId)))
		.sort((a, b) => taskRank(b) - taskRank(a));
}

export function doneTodos(items, listId = null) {
	return (items || [])
		.filter((item) => isTodo(item) && isDone(item) && (listId == null || itemListId(item) === String(listId)))
		.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
}

export const TASK_COMPLETE_HOLD_MS = 1000;
export const TASK_COMPLETE_FADE_MS = 280;

function pendingIndex(pending, id) {
	if (!pending) return undefined;
	return typeof pending.get === 'function' ? pending.get(id) : pending[id];
}

/** Keep freshly completed rows in the open list until the leave animation finishes. */
export function displayOpenTodos(items, pending, listId = null) {
	const open = openTodos(items, listId).slice();
	const held = doneTodos(items, listId)
		.filter((item) => pendingIndex(pending, item.id) != null)
		.sort((a, b) => pendingIndex(pending, a.id) - pendingIndex(pending, b.id));
	for (const item of held) {
		const at = Math.min(Math.max(pendingIndex(pending, item.id), 0), open.length);
		open.splice(at, 0, item);
	}
	return open;
}

export function displayDoneTodos(items, pending, listId = null) {
	return doneTodos(items, listId).filter((item) => pendingIndex(pending, item.id) == null);
}

// A dragged note keeps that place. Otherwise last edit, then created.
export function noteRank(item) {
	const order = Number(item?.order) || 0;
	if (order !== 0) return order;
	const edited = Number(item?.updatedAt) || 0;
	return edited > 0 ? edited : Number(item?.createdAt) || 0;
}

export function notesByEdited(items) {
	return (items || [])
		.filter(isNote)
		.slice()
		.sort((a, b) => noteRank(b) - noteRank(a));
}

export function newId(now = Date.now()) {
	let rand;
	if (typeof globalThis.crypto?.getRandomValues === 'function') {
		const buf = new Uint32Array(1);
		globalThis.crypto.getRandomValues(buf);
		rand = buf[0] % 1679616;
	} else {
		rand = Math.floor(Math.random() * 1679616);
	}
	return `${now.toString(36)}${rand.toString(36).padStart(4, '0')}`;
}

export function seedNote(title = '') {
	const heading = title.trim();
	return heading ? `# ${heading}` : '# ';
}

function isOpenTodo(item) {
	return isTodo(item) && !isDone(item);
}

/** Encode a visual sequence. Ranks stay below `now`, so a later add still sorts to the top. */
export function stampOrder(sequence, now, orderedAt = now) {
	if (!sequence.length) return sequence;
	const top = now > sequence.length ? now - 1 : sequence.length;
	return sequence.map((item, index) => ({
		...item,
		order: top - index,
		orderedAt,
	}));
}

export function moveOpenItems(items, from, to, now = Date.now(), listId = null) {
	const current = openTodos(items, listId);
	if (from === to || from < 0 || to < 0 || from >= current.length || to >= current.length) return items;
	const moved = current.slice();
	const [item] = moved.splice(from, 1);
	moved.splice(to, 0, item);
	const ranked = stampOrder(moved, now);
	let i = 0;
	return items.map((row) => {
		if (isOpenTodo(row) && (listId == null || itemListId(row) === String(listId))) {
			return ranked[i++];
		}
		return row;
	});
}

export function moveTodoToList(items, id, targetListId = PRIORITIES_LIST_ID, now = Date.now()) {
	const target = String(targetListId || '');
	return (items || []).map((row) => {
		if (row.id !== id || !isTodo(row)) return row;
		return { ...row, listId: target, updatedAt: now, order: 0, orderedAt: 0 };
	});
}

export function moveNotes(items, from, to, now = Date.now()) {
	const current = notesByEdited(items);
	if (from === to || from < 0 || to < 0 || from >= current.length || to >= current.length) return items;
	const moved = current.slice();
	const [item] = moved.splice(from, 1);
	moved.splice(to, 0, item);
	const ranked = stampOrder(moved, now);
	const byId = new Map(ranked.map((row) => [row.id, row]));
	return items.map((row) => (isNote(row) && byId.has(row.id) ? byId.get(row.id) : row));
}

function idSet(list) {
	return new Set((list || []).map((item) => String(item?.id)));
}

function liftUnseen(left, right, merged) {
	const leftIds = idSet(left);
	const rightIds = idSet(right);
	const open = (merged || []).filter(isOpenTodo);
	const groups = new Map();
	for (const item of open) {
		const lid = itemListId(item);
		if (!groups.has(lid)) groups.set(lid, []);
		groups.get(lid).push(item);
	}
	const updates = new Map();
	for (const group of groups.values()) {
		const shared = group.filter((item) => leftIds.has(String(item.id)) && rightIds.has(String(item.id)));
		const unseen = group.filter((item) => leftIds.has(String(item.id)) !== rightIds.has(String(item.id)));
		if (!shared.length || !unseen.length) continue;
		const maxShared = Math.max(...shared.map(taskRank));
		const need = unseen
			.filter((item) => !(item.orderedAt > 0) && taskRank(item) <= maxShared)
			.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
		need.forEach((item, index) => updates.set(String(item.id), maxShared + 1 + index));
	}
	if (!updates.size) return merged;
	return merged.map((item) => {
		const order = updates.get(String(item.id));
		return order == null ? item : { ...item, order };
	});
}

/** Open tasks first, highest rank at the top. Notes and completed rows keep their relative order. */
export function alignOpenOrder(left, right, merged) {
	const lifted = liftUnseen(left, right, merged || []);
	const open = lifted.filter(isOpenTodo).sort((a, b) => taskRank(b) - taskRank(a));
	const rest = lifted.filter((item) => !isOpenTodo(item));
	return [...open, ...rest];
}
