import {
	COMMON_ZONES,
	TIMER_PRESETS_MIN,
	formatAlarmDays,
	formatAlarmTime,
	formatTimer,
	formatZoneDate,
	formatZoneTime,
	parseAlarmInput,
	parseTimerInput,
	remainingTimerMs,
	resolveZoneInput,
	sortAlarms,
} from './clock.js';
import { button, empty, iconButton, noFocusScroll, section } from './dom-ui.js';
import {
	DEFAULT_MINUTE,
	HINT as HABIT_HINT,
	HABIT_SOUNDS,
	INTERVAL_PRESETS,
	TIME_PRESETS,
	dayLabel,
	formatMinute,
	formatTimeInput,
	graph as habitGraph,
	habitRemindersOn,
	habitSoundName,
	isDone,
	openSlot,
	orderedHabits,
	parseTimeInput,
	recentDayStarts,
	scheduleLabel,
} from './habits.js';
import {
	PRIORITIES_LIST_ID,
	PRIORITIES_LIST_NAME,
	displayDoneTodos,
	displayOpenTodos,
	openTodos,
} from './items.js';

export function taskCheckButton(done, onClick) {
	const el = document.createElement('button');
	el.type = 'button';
	el.className = 'ghost row-icon task-check';
	el.setAttribute('aria-label', done ? 'reopen task' : 'complete task');
	const mark = done
		? '<path d="M6 9.2l2 2.2 4.2-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
		: '';
	el.innerHTML = `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d="M4 4h10v10H4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>${mark}</svg>`;
	noFocusScroll(el);
	el.addEventListener('click', (event) => {
		event.stopPropagation();
		onClick();
	});
	return el;
}

export function buildTaskMoveButtons(id, index, count, onMoveTodo) {
	const box = document.createElement('div');
	box.className = 'task-move';
	box.append(
		iconButton('move task up', 'M5 11.5L9 6.5l4 5', () => onMoveTodo(id, -1), index === 0),
		iconButton('move task down', 'M5 6.5L9 11.5l4-5', () => onMoveTodo(id, 1), index === count - 1),
	);
	return box;
}

export function attachTaskDrag(row, id, { getItems, listId = null, onMoveTodo, setSuppressEdit }) {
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
		if (event.target.closest('.task-check, .task-move, .task-list-move-btn, .move-picker')) return;
		pointerId = event.pointerId;
		startY = event.clientY;
		startX = event.clientX;
		origin = openTodos(getItems(), listId).findIndex((item) => item.id === id);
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
			setSuppressEdit(true);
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
			const count = openTodos(getItems(), listId).length;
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
		setSuppressEdit(true);
		window.setTimeout(() => {
			setSuppressEdit(false);
		}, 0);
		if (event.type === 'pointerup' && lastTo !== origin) onMoveTodo(id, lastTo - origin);
	};
	row.addEventListener('pointerup', finish);
	row.addEventListener('pointercancel', finish);
	row.addEventListener('lostpointercapture', finish);
}

export function buildTodoRow(item, done, details, {
	settled = false,
	editTodoId = null,
	leavingComplete = null,
	enteringComplete = null,
	getSuppressEdit,
	setSuppressEdit,
	onToggleTodo,
	onBeginEditTodo,
	onRemoveItem,
} = {}) {
	const row = document.createElement('div');
	const editing = details && !done && editTodoId === item.id;
	row.className = `row${done ? ' done' : ''}${editing ? ' editing' : ''}`;
	row.dataset.todoId = item.id;
	if (leavingComplete?.has?.(item.id)) row.classList.add('task-leaving');
	if (enteringComplete?.has?.(item.id)) row.classList.add('task-enter');
	const body = document.createElement('button');
	body.type = 'button';
	body.className = 'body todo-text';
	body.textContent = item.text;
	noFocusScroll(body);
	if (details) {
		row.append(taskCheckButton(done, () => onToggleTodo?.(item.id)));
		if (done) {
			body.addEventListener('click', () => onToggleTodo?.(item.id));
		} else {
			body.addEventListener('click', (event) => {
				if (getSuppressEdit?.()) {
					setSuppressEdit?.(false);
					event.preventDefault();
					event.stopPropagation();
					return;
				}
				onBeginEditTodo?.(item);
			});
		}
	} else {
		body.addEventListener('click', () => onToggleTodo?.(item.id));
	}
	row.append(body);
	if (details && settled && done) {
		row.append(iconButton('delete task', 'M5 5l8 8M13 5L5 13', () => onRemoveItem?.(item.id)));
	}
	return row;
}

export function buildInvitesBanner({ invites = [], kindLabel = 'item', onAcceptInvite, onDeclineInvite }) {
	if (!invites.length) return null;
	const box = document.createElement('div');
	box.className = 'invite-banner';
	box.append(section('pending invites'));
	for (const inv of invites) {
		const row = document.createElement('div');
		row.className = 'invite-row';
		const copy = document.createElement('div');
		copy.className = 'copy';
		const head = document.createElement('div');
		head.className = 'body';
		head.textContent = inv.title || `Shared ${kindLabel}`;
		const sub = document.createElement('div');
		sub.className = 'sub';
		sub.textContent = `${inv.ownerEmail} invited you to this ${kindLabel}`;
		copy.append(head, sub);
		const actions = document.createElement('div');
		actions.className = 'actions';
		actions.append(
			button('accept', () => onAcceptInvite?.(inv), 'primary'),
			button('decline', () => onDeclineInvite?.(inv), 'ghost'),
		);
		row.append(copy, actions);
		box.append(row);
	}
	return box;
}

export function buildSharingPanel({
	kindLabel = 'list',
	signedIn = false,
	isOwner = true,
	ownerEmail = '',
	members = [],
	status = '',
	busy = false,
	onInviteEmail,
	onRevokeEmail,
	onLeave,
}) {
	const box = document.createElement('div');
	box.className = 'share-panel';
	box.append(section('sharing'));
	if (!signedIn) {
		const hint = document.createElement('p');
		hint.className = 'hint';
		hint.textContent = `Sign in to share this ${kindLabel} by email.`;
		box.append(hint);
		return box;
	}
	if (!isOwner) {
		const hint = document.createElement('p');
		hint.className = 'hint';
		hint.textContent = ownerEmail ? `Shared by ${ownerEmail}. You can edit.` : `Shared ${kindLabel}. You can edit.`;
		box.append(hint);
		if (members.length) {
			const list = document.createElement('div');
			list.className = 'share-members';
			for (const member of members) {
				const row = document.createElement('div');
				row.className = 'share-member-row';
				const emailEl = document.createElement('span');
				emailEl.className = 'body';
				emailEl.textContent = member.email;
				const badge = document.createElement('span');
				badge.className = 'share-badge';
				badge.textContent = member.status;
				row.append(emailEl, badge);
				list.append(row);
			}
			box.append(list);
		}
		const actions = document.createElement('div');
		actions.className = 'actions';
		const leaveBtn = button(`leave ${kindLabel}`, () => onLeave?.(), 'ghost danger');
		leaveBtn.disabled = busy;
		actions.append(leaveBtn);
		box.append(actions);
		if (status) {
			const msg = document.createElement('p');
			msg.className = 'hint';
			msg.textContent = status;
			box.append(msg);
		}
		return box;
	}

	const form = document.createElement('form');
	form.className = 'share-invite-form';
	const input = document.createElement('input');
	input.type = 'email';
	input.className = 'habit-name-input';
	input.placeholder = 'collaborator@email.com';
	input.autocomplete = 'off';
	input.required = true;
	const inviteBtn = button(busy ? 'sending…' : 'invite', null, 'primary');
	inviteBtn.type = 'submit';
	inviteBtn.disabled = busy;
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		const email = input.value.trim();
		if (!email || busy) return;
		onInviteEmail?.(email);
		input.value = '';
	});
	form.append(input, inviteBtn);
	box.append(form);

	if (status) {
		const msg = document.createElement('p');
		msg.className = 'hint';
		msg.textContent = status;
		box.append(msg);
	}

	if (members.length) {
		const list = document.createElement('div');
		list.className = 'share-members';
		for (const member of members) {
			const row = document.createElement('div');
			row.className = 'share-member-row';
			const emailEl = document.createElement('span');
			emailEl.className = 'body';
			emailEl.textContent = member.email;
			const badge = document.createElement('span');
			badge.className = 'share-badge';
			badge.textContent = member.status;
			const removeBtn = button('remove', () => onRevokeEmail?.(member.email), 'ghost danger');
			removeBtn.disabled = busy;
			row.append(emailEl, badge, removeBtn);
			list.append(row);
		}
		box.append(list);
	} else {
		const hint = document.createElement('p');
		hint.className = 'hint';
		hint.textContent = `Not shared yet. Invited users must accept before they can view or edit this ${kindLabel}.`;
		box.append(hint);
	}
	return box;
}

export function buildTaskListSettingsScreen({
	list,
	signedIn = false,
	shareStatus = '',
	shareBusy = false,
	onClose,
	onRenameList,
	onDeleteList,
	onInviteEmail,
	onRevokeEmail,
	onLeaveList,
}) {
	const panel = document.createElement('div');
	panel.className = 'habit-detail';
	if (!list) {
		panel.append(empty('List not found.'));
		return panel;
	}
	const head = document.createElement('div');
	head.className = 'habit-detail-head';
	const back = button('<', () => onClose?.(), 'ghost');
	back.setAttribute('aria-label', 'back to tasks');
	const heading = document.createElement('span');
	heading.className = 'habit-detail-title';
	heading.textContent = list.name;
	head.append(back, heading);
	panel.append(head);

	const body = document.createElement('div');
	body.className = 'habit-detail-body';

	if (list.isOwner) {
		body.append(section('list name'));
		const row = document.createElement('div');
		row.className = 'share-invite-form';
		const nameInput = document.createElement('input');
		nameInput.type = 'text';
		nameInput.className = 'habit-name-input';
		nameInput.value = list.name;
		nameInput.placeholder = 'list name';
		nameInput.autocomplete = 'off';
		const saveBtn = button('save', () => {
			const trimmed = nameInput.value.trim();
			if (!trimmed) return;
			onRenameList?.(list.id, trimmed);
		}, 'primary');
		row.append(nameInput, saveBtn);
		body.append(row);
	} else {
		body.append(section('list'));
		const nameEl = document.createElement('p');
		nameEl.className = 'body';
		nameEl.textContent = list.name;
		body.append(nameEl);
	}

	body.append(
		buildSharingPanel({
			kindLabel: 'list',
			signedIn,
			isOwner: list.isOwner !== false,
			ownerEmail: list.ownerEmail || '',
			members: list.members || [],
			status: shareStatus,
			busy: shareBusy,
			onInviteEmail: (email) => onInviteEmail?.(list.id, email),
			onRevokeEmail: (email) => onRevokeEmail?.(list.id, email),
			onLeave: () => onLeaveList?.(list.id),
		}),
	);

	if (list.isOwner) {
		const actions = document.createElement('div');
		actions.className = 'actions habit-detail-actions';
		actions.append(button('delete list', () => onDeleteList?.(list.id), 'ghost danger'));
		body.append(actions);
	}

	panel.append(body);
	return panel;
}

export function buildTasksScreen({
	items = [],
	getItems,
	taskLists = [],
	activeListId = PRIORITIES_LIST_ID,
	listSettingsId = null,
	movingTodoId = null,
	invites = [],
	signedIn = false,
	shareStatus = '',
	shareBusy = false,
	pendingComplete,
	leavingComplete,
	enteringComplete,
	editTodoId = null,
	getSuppressEdit,
	setSuppressEdit,
	onSelectList,
	onCreateList,
	onOpenListSettings,
	onCloseListSettings,
	onRenameList,
	onDeleteList,
	onInviteListEmail,
	onRevokeListEmail,
	onLeaveList,
	onAcceptInvite,
	onDeclineInvite,
	onToggleMovePicker,
	onMoveTodoToList,
	onToggleTodo,
	onBeginEditTodo,
	onMoveTodo,
	onRemoveItem,
}) {
	if (listSettingsId) {
		const target = taskLists.find((l) => l.id === listSettingsId) || null;
		return buildTaskListSettingsScreen({
			list: target,
			signedIn,
			shareStatus,
			shareBusy,
			onClose: onCloseListSettings,
			onRenameList,
			onDeleteList,
			onInviteEmail: onInviteListEmail,
			onRevokeEmail: onRevokeListEmail,
			onLeaveList,
		});
	}

	const wrap = document.createElement('div');

	const inviteBanner = buildInvitesBanner({
		invites,
		kindLabel: 'list',
		onAcceptInvite,
		onDeclineInvite,
	});
	if (inviteBanner) wrap.append(inviteBanner);

	// Task list switcher bar
	const listBar = document.createElement('div');
	listBar.className = 'task-list-bar';
	const allDestinations = [
		{ id: PRIORITIES_LIST_ID, name: PRIORITIES_LIST_NAME, isOwner: true, shared: false },
		...taskLists,
	];
	for (const list of allDestinations) {
		const active = list.id === activeListId;
		const label = list.shared ? `${list.name} · shared` : list.name;
		const pill = button(label, () => onSelectList?.(list.id), active ? 'primary task-list-pill' : 'ghost task-list-pill');
		pill.setAttribute('aria-pressed', active ? 'true' : 'false');
		listBar.append(pill);
	}
	const addListBtn = button('+ list', () => {
		const name = typeof window !== 'undefined' && typeof window.prompt === 'function'
			? window.prompt('New list name:')
			: '';
		if (name && name.trim()) onCreateList?.(name.trim());
	}, 'ghost task-list-pill');
	listBar.append(addListBtn);
	wrap.append(listBar);

	const activeList = activeListId ? taskLists.find((l) => l.id === activeListId) || null : null;
	if (activeList) {
		const metaBar = document.createElement('div');
		metaBar.className = 'task-list-meta';
		const info = document.createElement('span');
		info.className = 'sub';
		info.textContent = !activeList.isOwner
			? `Shared by ${activeList.ownerEmail || 'collaborator'}`
			: activeList.shared
				? `Shared with ${activeList.members.length} ${activeList.members.length === 1 ? 'person' : 'people'}`
				: 'Personal list';
		const settingsBtn = button('list settings', () => onOpenListSettings?.(activeList.id), 'ghost');
		metaBar.append(info, settingsBtn);
		wrap.append(metaBar);
	}

	const filterListId = activeList && !activeList.isOwner ? null : activeListId;
	const open = displayOpenTodos(items, pendingComplete, filterListId);
	const done = displayDoneTodos(items, pendingComplete, filterListId);
	const movable = open.filter((item) => item.completedAt == null);
	const canMoveLists = allDestinations.length > 1;

	if (!open.length && !done.length) {
		const emptyMsg = activeList
			? `No tasks in ${activeList.name} yet. Type -item below.`
			: 'No tasks yet. Sync your account or type -buy milk.';
		wrap.append(empty(emptyMsg));
	}

	const appendMovePickerIfOpen = (item) => {
		if (movingTodoId !== item.id || !canMoveLists) return;
		const picker = document.createElement('div');
		picker.className = 'move-picker';
		const label = document.createElement('span');
		label.className = 'sub';
		label.textContent = 'move to:';
		picker.append(label);
		for (const dest of allDestinations) {
			if (dest.id === activeListId) continue;
			picker.append(
				button(dest.name, () => onMoveTodoToList?.(item.id, dest.id), 'ghost'),
			);
		}
		picker.append(button('cancel', () => onToggleMovePicker?.(null), 'ghost'));
		wrap.append(picker);
	};

	for (const item of open) {
		const row = buildTodoRow(item, item.completedAt != null, true, {
			settled: false,
			editTodoId,
			leavingComplete,
			enteringComplete,
			getSuppressEdit,
			setSuppressEdit,
			onToggleTodo,
			onBeginEditTodo,
			onRemoveItem,
		});
		if (item.completedAt == null && canMoveLists) {
			const moveBtn = iconButton(
				'move task to another list',
				'M3 6h9m0 0-3-3m3 3-3 3M15 12H6m0 0 3-3m-3 3 3 3',
				() => onToggleMovePicker?.(movingTodoId === item.id ? null : item.id),
			);
			moveBtn.classList.add('task-list-move-btn');
			row.append(moveBtn);
		}
		if (item.completedAt == null && movable.length > 1) {
			const index = movable.findIndex((rowItem) => rowItem.id === item.id);
			row.append(buildTaskMoveButtons(item.id, index, movable.length, onMoveTodo));
			attachTaskDrag(row, item.id, {
				getItems: getItems || (() => items),
				listId: filterListId,
				onMoveTodo,
				setSuppressEdit: setSuppressEdit || (() => {}),
			});
		}
		wrap.append(row);
		appendMovePickerIfOpen(item);
	}
	if (done.length) {
		wrap.append(section('done'));
		for (const item of done) {
			const row = buildTodoRow(item, true, true, {
				settled: true,
				editTodoId,
				leavingComplete,
				enteringComplete,
				getSuppressEdit,
				setSuppressEdit,
				onToggleTodo,
				onBeginEditTodo,
				onRemoveItem,
			});
			if (canMoveLists) {
				const moveBtn = iconButton(
					'move task to another list',
					'M3 6h9m0 0-3-3m3 3-3 3M15 12H6m0 0 3-3m-3 3 3 3',
					() => onToggleMovePicker?.(movingTodoId === item.id ? null : item.id),
				);
				moveBtn.classList.add('task-list-move-btn');
				row.append(moveBtn);
			}
			wrap.append(row);
			appendMovePickerIfOpen(item);
		}
	}
	return wrap;
}

export function buildHabitMoveButtons(id, index, count, onMoveHabit) {
	const box = document.createElement('div');
	box.className = 'task-move';
	box.append(
		iconButton('move habit up', 'M5 11.5L9 6.5l4 5', () => onMoveHabit?.(id, -1), index === 0),
		iconButton('move habit down', 'M5 6.5L9 11.5l4-5', () => onMoveHabit?.(id, 1), index === count - 1),
	);
	return box;
}

export function attachHabitDrag(row, id, { getHabits, onMoveHabit, setSuppressEdit }) {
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
		if (event.target.closest('.task-check, .task-move, .habit-delete')) return;
		pointerId = event.pointerId;
		startY = event.clientY;
		startX = event.clientX;
		origin = orderedHabits(getHabits()).findIndex((item) => item.id === id);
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
			setSuppressEdit?.(true);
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
			const count = orderedHabits(getHabits()).length;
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
		setSuppressEdit?.(true);
		window.setTimeout(() => {
			setSuppressEdit?.(false);
		}, 0);
		if (event.type === 'pointerup' && lastTo !== origin) onMoveHabit?.(id, lastTo - origin);
	};
	row.addEventListener('pointerup', finish);
	row.addEventListener('pointercancel', finish);
	row.addEventListener('lostpointercapture', finish);
}

export function buildHabitRow(habit, slot, details, {
	habitMarks = [],
	editHabitId = null,
	getSuppressEdit,
	setSuppressEdit,
	onToggleHabitMark,
	onBeginHabitEdit,
	onRemoveHabit,
} = {}) {
	const done = slot != null && isDone(habitMarks, habit.id, slot);
	const editing = details && editHabitId === habit.id;
	const row = document.createElement('div');
	row.className = `row${done ? ' done' : ''}${editing ? ' editing' : ''}`;
	row.dataset.habitId = habit.id;
	const body = document.createElement('button');
	body.type = 'button';
	body.className = 'body todo-text';
	body.textContent = habit.name;
	const sub = document.createElement('span');
	sub.className = 'sub';
	sub.textContent = scheduleLabel(habit);
	body.append(document.createElement('br'), sub);
	const check = () => {
		if (slot == null) return;
		onToggleHabitMark?.(habit.id, slot);
	};
	row.append(taskCheckButton(done, check));
	if (details) {
		body.setAttribute('aria-label', `${habit.name} settings`);
		body.addEventListener('click', (event) => {
			if (getSuppressEdit?.()) {
				setSuppressEdit?.(false);
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			onBeginHabitEdit?.(habit);
		});
	} else {
		body.addEventListener('click', check);
	}
	row.append(body);
	if (details) {
		const del = button('×', () => onRemoveHabit?.(habit.id), 'ghost habit-delete');
		del.setAttribute('aria-label', 'delete habit');
		row.append(del);
	}
	return row;
}

export function buildHabitDetailPanel(habit, {
	globalReminders = true,
	onSaveHabitSettings,
	onCloseHabitSettings,
	onRemoveHabit,
} = {}) {
	const panel = document.createElement('div');
	panel.className = 'habit-detail';

	let name = habit.name || '';
	let kind = habit.kind || 'daily';
	let everyMinutes = habit.everyMinutes > 0 ? habit.everyMinutes : 240;
	let primaryMinute = habit.times?.[0] ?? DEFAULT_MINUTE;
	let timesList = habit.times?.length ? [...new Set(habit.times)].sort((a, b) => a - b) : [DEFAULT_MINUTE];
	let pendingMinute = 19 * 60;
	let remind = habit.remind !== false;

	const header = document.createElement('div');
	header.className = 'habit-detail-head';
	header.append(button('← all habits', () => onCloseHabitSettings?.(), 'ghost'));
	panel.append(header);

	const body = document.createElement('div');
	panel.append(body);

	function makeTimePicker(currentMinute, onChange) {
		const box = document.createElement('div');
		box.className = 'habit-time-picker';
		const input = document.createElement('input');
		input.type = 'time';
		input.className = 'habit-time-input';
		input.value = formatTimeInput(currentMinute);
		input.addEventListener('change', () => {
			const parsed = parseTimeInput(input.value);
			if (parsed != null) onChange(parsed);
		});
		const presets = document.createElement('div');
		presets.className = 'actions';
		for (const preset of TIME_PRESETS) {
			const label = preset === 12 * 60 ? 'noon' : formatMinute(preset);
			presets.append(
				button(
					label,
					() => {
						onChange(preset);
						renderPanel();
					},
					currentMinute === preset ? 'primary' : 'ghost',
				),
			);
		}
		box.append(input, presets);
		return box;
	}

	function renderPanel() {
		body.replaceChildren();

		body.append(section('name'));
		const nameInput = document.createElement('input');
		nameInput.type = 'text';
		nameInput.className = 'habit-name-input';
		nameInput.value = name;
		nameInput.placeholder = 'habit name';
		nameInput.autocomplete = 'off';
		nameInput.addEventListener('input', () => {
			name = nameInput.value;
		});
		body.append(nameInput);

		body.append(section('repeat'));
		const repeatRow = document.createElement('div');
		repeatRow.className = 'actions';
		for (const [opt, label] of [
			['daily', 'daily'],
			['interval', 'interval'],
			['times', 'times'],
		]) {
			repeatRow.append(
				button(
					label,
					() => {
						kind = opt;
						if (opt === 'times' && timesList.length < 2) {
							const second = primaryMinute === 19 * 60 ? 8 * 60 : 19 * 60;
							timesList = [...new Set([primaryMinute, second])].sort((a, b) => a - b);
						}
						renderPanel();
					},
					kind === opt ? 'primary' : 'ghost',
				),
			);
		}
		body.append(repeatRow);

		if (kind === 'daily') {
			body.append(section('alarm time'));
			body.append(
				makeTimePicker(primaryMinute, (next) => {
					primaryMinute = next;
				}),
			);
		} else if (kind === 'interval') {
			body.append(section('every'));
			const everyRow = document.createElement('div');
			everyRow.className = 'actions';
			for (const mins of INTERVAL_PRESETS) {
				const label = mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`;
				everyRow.append(
					button(
						label,
						() => {
							everyMinutes = mins;
							renderPanel();
						},
						everyMinutes === mins ? 'primary' : 'ghost',
					),
				);
			}
			body.append(everyRow);
			body.append(section('starting at'));
			body.append(
				makeTimePicker(primaryMinute, (next) => {
					primaryMinute = next;
				}),
			);
		} else {
			body.append(section('alarm times'));
			const list = document.createElement('div');
			list.className = 'habit-times-list';
			for (const minute of timesList) {
				const chip = document.createElement('span');
				chip.className = 'habit-time-chip';
				const text = document.createElement('span');
				text.textContent = formatMinute(minute);
				chip.append(text);
				if (timesList.length > 1) {
					const rm = button(
						'×',
						() => {
							timesList = timesList.filter((m) => m !== minute);
							renderPanel();
						},
						'ghost',
					);
					rm.setAttribute('aria-label', `remove ${formatMinute(minute)}`);
					chip.append(rm);
				}
				list.append(chip);
			}
			body.append(list);

			const addRow = document.createElement('div');
			addRow.className = 'habit-time-add';
			const addInput = document.createElement('input');
			addInput.type = 'time';
			addInput.className = 'habit-time-input';
			addInput.value = formatTimeInput(pendingMinute);
			addInput.addEventListener('change', () => {
				const parsed = parseTimeInput(addInput.value);
				if (parsed != null) pendingMinute = parsed;
			});
			const addBtn = button(
				'+ add time',
				() => {
					const parsed = parseTimeInput(addInput.value);
					const next = parsed != null ? parsed : pendingMinute;
					timesList = [...new Set([...timesList, next])].sort((a, b) => a - b);
					renderPanel();
				},
				'ghost',
			);
			addRow.append(addInput, addBtn);
			body.append(addRow);
		}

		body.append(section('alarm'));
		const alarmRow = document.createElement('div');
		alarmRow.className = 'actions';
		alarmRow.append(
			button(
				'on',
				() => {
					remind = true;
					renderPanel();
				},
				remind ? 'primary' : 'ghost',
			),
			button(
				'off',
				() => {
					remind = false;
					renderPanel();
				},
				remind ? 'ghost' : 'primary',
			),
		);
		body.append(alarmRow);
		if (!remind) {
			const hint = document.createElement('p');
			hint.className = 'hint';
			hint.textContent = 'No alarm for this habit.';
			body.append(hint);
		} else if (!globalReminders) {
			const hint = document.createElement('p');
			hint.className = 'hint';
			hint.textContent = 'Global habit alarms are off.';
			body.append(hint);
		}

		const actions = document.createElement('div');
		actions.className = 'actions habit-detail-actions';
		actions.append(
			button(
				'save',
				() => {
					const trimmed = name.trim();
					if (!trimmed) return;
					const finalKind = kind === 'times' && timesList.length < 2 ? 'daily' : kind;
					const finalTimes =
						finalKind === 'times'
							? [...new Set(timesList)].sort((a, b) => a - b)
							: [primaryMinute];
					onSaveHabitSettings?.(habit.id, {
						name: trimmed,
						kind: finalKind,
						everyMinutes: finalKind === 'interval' ? everyMinutes : 0,
						times: finalTimes,
						remind,
					});
				},
				'primary',
			),
			button('cancel', () => onCloseHabitSettings?.(), 'ghost'),
			button('delete', () => onRemoveHabit?.(habit.id), 'ghost danger'),
		);
		body.append(actions);
	}

	renderPanel();
	return panel;
}

export function buildHabitReminderControls({ settings = {}, onSetHabitSettings, onPreviewHabitSound }) {
	const on = habitRemindersOn(settings);
	const sound = habitSoundName(settings);
	const wrap = document.createElement('div');
	const reminders = document.createElement('div');
	reminders.className = 'actions';
	reminders.append(section('alarms'));
	reminders.append(button('on', () => onSetHabitSettings?.({ habitReminders: true }), on ? 'primary' : 'ghost'));
	reminders.append(button('off', () => onSetHabitSettings?.({ habitReminders: false }), on ? 'ghost' : 'primary'));
	const tones = document.createElement('div');
	tones.className = 'actions';
	tones.append(section('tone'));
	for (const name of HABIT_SOUNDS) {
		tones.append(
			button(name.toLowerCase(), () => {
				onSetHabitSettings?.({ habitSound: name });
				onPreviewHabitSound?.(name);
			}, sound === name ? 'primary' : 'ghost'),
		);
	}
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = on
		? `A reminder plays ${sound.toLowerCase()} when a slot is due.`
		: 'Habits stay on the list. No reminder.';
	wrap.append(reminders, tones, hint);
	return wrap;
}

export function buildHabitsScreen({
	doc,
	getHabits,
	editHabitId = null,
	getSuppressEdit,
	setSuppressEdit,
	onSetHabitSettings,
	onPreviewHabitSound,
	onToggleHabitMark,
	onBeginHabitEdit,
	onSaveHabitSettings,
	onCloseHabitSettings,
	onMoveHabit,
	onRemoveHabit,
}) {
	const wrap = document.createElement('div');
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const now = Date.now();
	const habits = orderedHabits(doc?.habits || []);
	const selected = editHabitId ? habits.find((h) => h.id === editHabitId) : null;
	if (selected) {
		wrap.append(
			buildHabitDetailPanel(selected, {
				globalReminders: habitRemindersOn(doc?.settings || {}),
				onSaveHabitSettings,
				onCloseHabitSettings,
				onRemoveHabit,
			}),
		);
		return wrap;
	}
	const marks = doc?.habitMarks || [];
	const stats = habitGraph(habits, marks, recentDayStarts(now, 14, zone), zone);
	const today = stats[stats.length - 1];
	const chart = document.createElement('div');
	chart.className = 'habit-chart';
	chart.setAttribute('aria-label', today ? `habits chart ${dayLabel(today)}` : 'habits chart');
	const max = Math.max(1, ...stats.map((stat) => stat.completed));
	const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' });
	for (const stat of stats) {
		const bar = document.createElement('span');
		bar.style.height = `${(stat.completed / max) * 100}%`;
		const dateText = dayFmt.format(new Date(stat.startMs + 12 * 3600_000));
		const tip = `${dateText} · ${dayLabel(stat)}`;
		bar.title = tip;
		bar.setAttribute('aria-label', tip);
		chart.append(bar);
	}
	wrap.append(chart);
	if (stats.length) {
		const axis = document.createElement('div');
		axis.className = 'habit-chart-axis';
		const first = document.createElement('span');
		first.textContent = dayFmt.format(new Date(stats[0].startMs + 12 * 3600_000));
		const mid = document.createElement('span');
		mid.textContent = dayFmt.format(new Date(stats[Math.floor(stats.length / 2)].startMs + 12 * 3600_000));
		const last = document.createElement('span');
		last.textContent = dayFmt.format(new Date(stats[stats.length - 1].startMs + 12 * 3600_000));
		axis.append(first, mid, last);
		wrap.append(axis);
	}
	if (today) wrap.append(section(dayLabel(today)));
	wrap.append(buildHabitReminderControls({ settings: doc?.settings || {}, onSetHabitSettings, onPreviewHabitSound }));
	if (!habits.length) {
		wrap.append(empty('No habits yet.'));
		wrap.append(empty(HABIT_HINT));
		return wrap;
	}
	habits.forEach((habit, index) => {
		const row = buildHabitRow(habit, openSlot(habit, now, zone), true, {
			habitMarks: marks,
			editHabitId,
			getSuppressEdit,
			setSuppressEdit,
			onToggleHabitMark,
			onBeginHabitEdit,
			onRemoveHabit,
		});
		if (habits.length > 1 && onMoveHabit) {
			const del = row.querySelector('.habit-delete');
			const moveBtns = buildHabitMoveButtons(habit.id, index, habits.length, onMoveHabit);
			if (del) row.insertBefore(moveBtns, del);
			else row.append(moveBtns);
			attachHabitDrag(row, habit.id, {
				getHabits: getHabits || (() => habits),
				onMoveHabit,
				setSuppressEdit: setSuppressEdit || (() => {}),
			});
		}
		wrap.append(row);
	});
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = 'Tap a habit for settings. Drag or use arrows to reorder.';
	wrap.append(hint);
	return wrap;
}

export function buildClockScreen({
	doc,
	timers = [],
	onAddTimer,
	onToggleTimer,
	onResetTimer,
	onRemoveTimer,
	onAddAlarm,
	onToggleAlarm,
	onRemoveAlarm,
	onAddZone,
	onRemoveZone,
	onStatus,
	onSuppressFormRestore,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'clock-screen';

	wrap.append(section('timers'));
	const presets = document.createElement('div');
	presets.className = 'actions';
	for (const mins of TIMER_PRESETS_MIN) {
		presets.append(button(`${mins}m`, () => onAddTimer?.(mins * 60_000, `${mins}m`), 'ghost'));
	}
	wrap.append(presets);

	const timerForm = document.createElement('form');
	timerForm.className = 'clock-inline-form';
	timerForm.id = 'clock-timer-form';
	const timerInput = document.createElement('input');
	timerInput.name = 'timerInput';
	timerInput.type = 'text';
	timerInput.placeholder = '5m tea, 1h 30m, 90s';
	timerInput.autocomplete = 'off';
	const timerAdd = document.createElement('button');
	timerAdd.type = 'submit';
	timerAdd.className = 'primary';
	timerAdd.textContent = 'start';
	timerForm.append(timerInput, timerAdd);
	timerForm.addEventListener('submit', (event) => {
		event.preventDefault();
		const parsed = parseTimerInput(timerInput.value);
		if (!parsed) {
			onStatus?.('Enter a duration like 5m, 90s, or 10m tea.');
			return;
		}
		onSuppressFormRestore?.();
		onAddTimer?.(parsed.durationMs, parsed.label);
	});
	wrap.append(timerForm);

	const now = Date.now();
	if (!timers.length) {
		wrap.append(empty('No timers running. Pick a preset or enter a duration.'));
	} else {
		for (const timer of timers) {
			const row = document.createElement('div');
			row.className = 'row clock-row';
			const copy = document.createElement('div');
			copy.className = 'copy';
			const display = document.createElement('span');
			display.className = 'body timer-readout';
			display.dataset.timerId = timer.id;
			display.textContent = formatTimer(remainingTimerMs(timer, now));
			copy.append(display);
			if (timer.label) {
				const sub = document.createElement('span');
				sub.className = 'sub';
				sub.textContent = timer.label;
				copy.append(sub);
			}
			const controls = document.createElement('div');
			controls.className = 'clock-row-actions';
			controls.append(
				button(timer.running ? 'pause' : 'start', () => onToggleTimer?.(timer.id), timer.running ? 'primary' : 'ghost'),
				button('reset', () => onResetTimer?.(timer.id), 'ghost'),
				button('×', () => onRemoveTimer?.(timer.id), 'ghost danger'),
			);
			controls.lastChild.setAttribute('aria-label', 'delete timer');
			row.append(copy, controls);
			wrap.append(row);
		}
	}

	wrap.append(section('alarms'));
	const alarmForm = document.createElement('form');
	alarmForm.className = 'clock-inline-form';
	alarmForm.id = 'clock-alarm-form';
	const alarmInput = document.createElement('input');
	alarmInput.name = 'alarmInput';
	alarmInput.type = 'text';
	alarmInput.placeholder = '7:30 weekdays gym';
	alarmInput.autocomplete = 'off';
	const alarmAdd = document.createElement('button');
	alarmAdd.type = 'submit';
	alarmAdd.className = 'primary';
	alarmAdd.textContent = 'add';
	alarmForm.append(alarmInput, alarmAdd);
	alarmForm.addEventListener('submit', (event) => {
		event.preventDefault();
		const parsed = parseAlarmInput(alarmInput.value);
		if (!parsed) {
			onStatus?.('Enter an alarm like 7:30, 7:30am, or 7:30 weekdays gym.');
			return;
		}
		onSuppressFormRestore?.();
		onAddAlarm?.(parsed);
	});
	wrap.append(alarmForm);

	const alarms = sortAlarms(doc?.alarms || []);
	if (!alarms.length) {
		wrap.append(empty('No alarms yet. Add one above (e.g. 7:30 weekdays).'));
	} else {
		for (const alarm of alarms) {
			const enabled = alarm.enabled !== false;
			const row = document.createElement('div');
			row.className = `row clock-row${enabled ? '' : ' done'}`;
			const check = taskCheckButton(enabled, () => onToggleAlarm?.(alarm.id));
			check.setAttribute('aria-label', enabled ? 'disable alarm' : 'enable alarm');
			const copy = document.createElement('div');
			copy.className = 'copy';
			const time = document.createElement('span');
			time.className = 'body';
			time.textContent = formatAlarmTime(alarm.hour, alarm.minute);
			const sub = document.createElement('span');
			sub.className = 'sub';
			const daysText = formatAlarmDays(alarm.days);
			sub.textContent = alarm.label ? `${daysText} · ${alarm.label}` : daysText;
			copy.append(time, sub);
			const del = button('×', () => onRemoveAlarm?.(alarm.id), 'ghost danger');
			del.setAttribute('aria-label', 'delete alarm');
			row.append(check, copy, del);
			wrap.append(row);
		}
	}

	wrap.append(section('world clock'));
	const zoneForm = document.createElement('form');
	zoneForm.className = 'clock-inline-form';
	zoneForm.id = 'clock-zone-form';
	const zoneSelect = document.createElement('select');
	zoneSelect.name = 'zonePreset';
	zoneSelect.setAttribute('aria-label', 'timezone preset');
	const placeholderOpt = document.createElement('option');
	placeholderOpt.value = '';
	placeholderOpt.textContent = 'Pick a city…';
	zoneSelect.append(placeholderOpt);
	for (const z of COMMON_ZONES) {
		const opt = document.createElement('option');
		opt.value = z.zoneId;
		opt.textContent = `${z.label} (${z.zoneId})`;
		zoneSelect.append(opt);
	}
	const zoneInput = document.createElement('input');
	zoneInput.name = 'zoneInput';
	zoneInput.type = 'text';
	zoneInput.placeholder = 'or IANA zone (Asia/Tokyo)';
	zoneInput.autocomplete = 'off';
	const zoneAdd = document.createElement('button');
	zoneAdd.type = 'submit';
	zoneAdd.className = 'primary';
	zoneAdd.textContent = 'add';
	zoneForm.append(zoneSelect, zoneInput, zoneAdd);
	zoneForm.addEventListener('submit', (event) => {
		event.preventDefault();
		const raw = zoneInput.value.trim() || zoneSelect.value.trim();
		const resolved = resolveZoneInput(raw);
		if (!resolved) {
			onStatus?.('Enter a city or valid IANA timezone like America/New_York or Asia/Tokyo.');
			return;
		}
		onSuppressFormRestore?.();
		onAddZone?.(resolved);
	});
	wrap.append(zoneForm);

	const zones = doc?.zones || [];
	if (!zones.length) {
		wrap.append(empty('No world clocks yet.'));
	} else {
		for (const z of zones) {
			const row = document.createElement('div');
			row.className = 'row clock-row';
			const copy = document.createElement('div');
			copy.className = 'copy';
			const titleEl = document.createElement('span');
			titleEl.className = 'body';
			titleEl.textContent = z.label || z.zoneId;
			const sub = document.createElement('span');
			sub.className = 'sub';
			sub.textContent = `${z.zoneId} · ${formatZoneDate(z.zoneId, now)}`;
			copy.append(titleEl, sub);
			const localTime = document.createElement('span');
			localTime.className = 'meta zone-time';
			localTime.dataset.zoneId = z.zoneId;
			localTime.textContent = formatZoneTime(z.zoneId, now);
			const del = button('×', () => onRemoveZone?.(z.id), 'ghost danger');
			del.setAttribute('aria-label', 'delete timezone');
			row.append(copy, localTime, del);
			wrap.append(row);
		}
	}
	return wrap;
}
