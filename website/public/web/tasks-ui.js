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
	addCalendarDays,
	anchorDateParts,
	dayLabel,
	daysInMonth,
	formatIsoDate,
	formatMinute,
	formatTimeInput,
	graph as habitGraph,
	habitRemindersOn,
	habitSoundName,
	isDone,
	isoWeekday,
	openSlot,
	orderedHabits,
	ordinal,
	parseIsoDate,
	parseTimeInput,
	recentDayStarts,
	scheduleLabel,
	shortMonthName,
	shortWeekdayName,
	weekdayName,
} from './habits.js';
import { displayDoneTodos, displayOpenTodos, openTodos } from './items.js';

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

export function attachTaskDrag(row, id, { getItems, onMoveTodo, setSuppressEdit }) {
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
		if (event.target.closest('.task-check, .task-move')) return;
		pointerId = event.pointerId;
		startY = event.clientY;
		startX = event.clientX;
		const list = openTodos(getItems());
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

export function buildTasksScreen({
	items = [],
	getItems,
	pendingComplete,
	leavingComplete,
	enteringComplete,
	editTodoId = null,
	getSuppressEdit,
	setSuppressEdit,
	onToggleTodo,
	onBeginEditTodo,
	onMoveTodo,
	onRemoveItem,
}) {
	const wrap = document.createElement('div');
	const open = displayOpenTodos(items, pendingComplete);
	const done = displayDoneTodos(items, pendingComplete);
	const movableCount = open.reduce((n, item) => n + (item.completedAt == null ? 1 : 0), 0);
	let movableIndex = 0;
	if (!open.length && !done.length) wrap.append(empty('No tasks yet. Sync your account or type -buy milk.'));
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
		if (item.completedAt == null) {
			const index = movableIndex++;
			if (movableCount > 1) {
				row.append(buildTaskMoveButtons(item.id, index, movableCount, onMoveTodo));
				attachTaskDrag(row, item.id, {
					getItems: getItems || (() => items),
					onMoveTodo,
					setSuppressEdit: setSuppressEdit || (() => {}),
				});
			}
		}
		wrap.append(row);
	}
	if (done.length) {
		wrap.append(section('done'));
		for (const item of done) {
			wrap.append(buildTodoRow(item, true, true, {
				settled: true,
				editTodoId,
				leavingComplete,
				enteringComplete,
				getSuppressEdit,
				setSuppressEdit,
				onToggleTodo,
				onBeginEditTodo,
				onRemoveItem,
			}));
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
		if (event.target.closest('.task-check, .task-move, .habit-delete')) return;
		pointerId = event.pointerId;
		startY = event.clientY;
		startX = event.clientX;
		const list = orderedHabits(getHabits());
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
	const checkBtn = taskCheckButton(done, check);
	if (slot == null) {
		checkBtn.disabled = true;
		checkBtn.setAttribute('aria-label', 'not due today');
	}
	row.append(checkBtn);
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

	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const todayParts = anchorDateParts({ createdAt: Date.now() }, zone);
	const todayIso = formatIsoDate(todayParts);

	let name = habit.name || '';
	let kind = habit.kind || 'daily';
	let startDate = formatIsoDate(anchorDateParts(habit, zone));
	let startDateTouched = false;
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

	function makeDatePicker(currentIso, currentKind, onChange) {
		const box = document.createElement('div');
		box.className = 'habit-date-picker';
		const input = document.createElement('input');
		input.type = 'date';
		input.className = 'habit-date-input';
		input.value = currentIso;
		input.addEventListener('change', () => {
			if (parseIsoDate(input.value)) {
				onChange(input.value);
				renderPanel();
			}
		});
		const parts = parseIsoDate(currentIso) || todayParts;
		const summary = document.createElement('p');
		summary.className = 'hint';
		if (currentKind === 'weekly') {
			summary.textContent = `Repeats every ${weekdayName(isoWeekday(parts.year, parts.month, parts.day))}.`;
		} else if (currentKind === 'monthly') {
			summary.textContent = `Repeats on the ${ordinal(parts.day)} of each month.`;
		} else if (currentKind === 'yearly') {
			summary.textContent = `Repeats every ${shortMonthName(parts.month)} ${parts.day}.`;
		} else {
			summary.textContent = `Starts ${formatIsoDate(parts)}.`;
		}
		const presets = document.createElement('div');
		presets.className = 'actions';
		if (currentKind === 'weekly') {
			const currentDow = isoWeekday(parts.year, parts.month, parts.day);
			const todayDow = isoWeekday(todayParts.year, todayParts.month, todayParts.day);
			const diffFromToday = Math.round(
				(Date.UTC(parts.year, parts.month - 1, parts.day) - Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day)) / 86_400_000,
			);
			for (let dow = 1; dow <= 7; dow += 1) {
				presets.append(
					button(
						shortWeekdayName(dow),
						() => {
							const next =
								diffFromToday >= 0 && diffFromToday <= 6
									? addCalendarDays(todayParts, (dow - todayDow + 7) % 7)
									: addCalendarDays(parts, dow - currentDow);
							onChange(formatIsoDate(next));
							renderPanel();
						},
						currentDow === dow ? 'primary' : 'ghost',
					),
				);
			}
		} else if (currentKind === 'monthly') {
			const lastDay = daysInMonth(parts.year, parts.month);
			for (const [label, target, active] of [
				['1st', formatIsoDate({ year: parts.year, month: parts.month, day: 1 }), parts.day === 1],
				['15th', formatIsoDate({ year: parts.year, month: parts.month, day: 15 }), parts.day === 15],
				['last', formatIsoDate({ year: parts.year, month: parts.month, day: lastDay }), parts.day === lastDay],
				['today', todayIso, currentIso === todayIso],
			]) {
				presets.append(
					button(
						label,
						() => {
							onChange(target);
							renderPanel();
						},
						active ? 'primary' : 'ghost',
					),
				);
			}
		} else {
			presets.append(
				button(
					'today',
					() => {
						onChange(todayIso);
						renderPanel();
					},
					currentIso === todayIso ? 'primary' : 'ghost',
				),
			);
		}
		box.append(input, summary, presets);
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
			['weekly', 'weekly'],
			['monthly', 'monthly'],
			['yearly', 'yearly'],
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

		body.append(section('start date'));
		body.append(
			makeDatePicker(startDate, kind, (next) => {
				startDate = next;
				startDateTouched = true;
			}),
		);

		if (kind === 'daily' || kind === 'weekly' || kind === 'monthly' || kind === 'yearly') {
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
					const finalStartDate =
						finalKind === 'weekly' || finalKind === 'monthly' || finalKind === 'yearly'
							? startDate
							: startDateTouched || habit.startDate
								? startDate
								: '';
					onSaveHabitSettings?.(habit.id, {
						name: trimmed,
						kind: finalKind,
						everyMinutes: finalKind === 'interval' ? everyMinutes : 0,
						times: finalTimes,
						remind,
						startDate: finalStartDate,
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
