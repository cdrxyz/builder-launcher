export const DEFAULT_MINUTE = 8 * 60;
export const DAY_MINUTES = 24 * 60;
export const PREVIEW = 3;
export const GRAPH_DAYS = 14;
export const HINT = 'stretch daily · daily at noon Vitamin D · water every 4 hours';
export const HABIT_SOUNDS = ['PULSE', 'CHIME', 'BELL', 'ORTHODOX', 'HUM', 'OFF'];
export const INTERVAL_PRESETS = [30, 60, 120, 180, 240, 360, 480, 720];
export const TIME_PRESETS = [7 * 60, 8 * 60, 12 * 60, 18 * 60, 21 * 60];

export function habitRemindersOn(settings) {
	return settings?.habitReminders !== false;
}

export function habitSoundName(settings) {
	const name = String(settings?.habitSound || 'PULSE').toUpperCase();
	return HABIT_SOUNDS.includes(name) ? name : 'PULSE';
}

const INTERVAL = /\bevery\s+(\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i;
const NAMED = /(?<![A-Za-z0-9])(noon|midday|midnight)\b/gi;
const AMPM = /(?<![A-Za-z0-9])(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a|p)\b/gi;
const COLON = /(?<![A-Za-z0-9])([01]?\d|2[0-3]):([0-5]\d)\b/g;
const COMPACT = /(?<![A-Za-z0-9])(\d{3,4})\b/g;
const DAILY_WORD = /\b(?:daily|every\s+day|everyday)\b/i;
const FILLER = /\b(?:starting at|starts at|from|at|and|daily|every\s+day|everyday)\b|[,]+/gi;

export function parseHabit(raw) {
	const text = String(raw || '').trim().replace(/\s+/g, ' ');
	if (!text) return null;
	const interval = text.match(INTERVAL);
	if (interval) {
		const count = Number(interval[1]);
		const minutes = interval[2].toLowerCase().startsWith('h') ? count * 60 : count;
		if (!minutes || minutes > DAY_MINUTES || DAY_MINUTES % minutes !== 0) return null;
		const after = text.slice(interval.index + interval[0].length);
		const start = clockHits(after)[0]?.minute ?? DEFAULT_MINUTE;
		const name = cleanName(text.slice(0, interval.index) + text.slice(interval.index + interval[0].length));
		if (!name) return null;
		return { name, kind: 'interval', everyMinutes: minutes, times: [start] };
	}
	const times = clockHits(text).map((hit) => hit.minute);
	if (times.length >= 2) {
		const name = cleanName(text);
		if (!name) return null;
		return { name, kind: 'times', everyMinutes: 0, times: [...new Set(times)].sort((a, b) => a - b) };
	}
	if (DAILY_WORD.test(text) || times.length === 1) {
		const name = cleanName(text);
		if (!name) return null;
		return { name, kind: 'daily', everyMinutes: 0, times: [times[0] ?? DEFAULT_MINUTE] };
	}
	return null;
}

export function phrase(draft) {
	if (!draft) return '';
	if (draft.kind === 'daily') {
		const minute = draft.times?.[0] ?? DEFAULT_MINUTE;
		return minute === DEFAULT_MINUTE ? `${draft.name} daily` : `${draft.name} daily at ${formatMinute(minute)}`;
	}
	if (draft.kind === 'interval') {
		const every = draft.everyMinutes % 60 === 0 ? `every ${draft.everyMinutes / 60} hours` : `every ${draft.everyMinutes} minutes`;
		const start = draft.times?.[0] ?? DEFAULT_MINUTE;
		return start === DEFAULT_MINUTE ? `${draft.name} ${every}` : `${draft.name} ${every} starting at ${formatMinute(start)}`;
	}
	return `${draft.name} ${(draft.times || []).map(formatMinute).join(' and ')}`;
}

export function applyEdit(habit, draft, now) {
	return {
		...habit,
		name: draft.name,
		kind: draft.kind,
		everyMinutes: draft.everyMinutes,
		times: draft.times,
		remind: draft.remind ?? habit.remind ?? true,
		updatedAt: now,
	};
}

export function habitRank(habit) {
	const order = Number(habit?.order) || 0;
	return order !== 0 ? order : Number(habit?.createdAt) || 0;
}

export function orderedHabits(habits) {
	return (habits || []).slice().sort((a, b) => habitRank(b) - habitRank(a));
}

export function stampHabitOrder(sequence, now, orderedAt = now) {
	if (!sequence.length) return sequence;
	const top = now > sequence.length ? now - 1 : sequence.length;
	return sequence.map((habit, index) => ({
		...habit,
		order: top - index,
		orderedAt,
	}));
}

export function moveHabits(habits, from, to, now = Date.now()) {
	const current = orderedHabits(habits);
	if (from === to || from < 0 || to < 0 || from >= current.length || to >= current.length) return habits;
	const moved = current.slice();
	const [item] = moved.splice(from, 1);
	moved.splice(to, 0, item);
	return stampHabitOrder(moved, now);
}

export function formatTimeInput(minute) {
	const clamped = Math.max(0, Math.min(DAY_MINUTES - 1, Number(minute) || 0));
	const h = Math.floor(clamped / 60);
	const m = clamped % 60;
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeInput(value) {
	const match = String(value || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
	if (!match) return null;
	return Number(match[1]) * 60 + Number(match[2]);
}

let cachedDefaultZone = '';

export function zoneOf(zone) {
	if (zone) return zone;
	if (!cachedDefaultZone) {
		cachedDefaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	}
	return cachedDefaultZone;
}

const partsFmtCache = new Map();

function getPartsFormatter(zone) {
	const tz = zoneOf(zone);
	let fmt = partsFmtCache.get(tz);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat('en-US', {
			timeZone: tz,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hourCycle: 'h23',
		});
		if (partsFmtCache.size >= 64) partsFmtCache.clear();
		partsFmtCache.set(tz, fmt);
	}
	return fmt;
}

export function dayStart(epoch, zone) {
	const parts = partsOf(epoch, zone);
	return zonedEpoch(parts.year, parts.month, parts.day, 0, zone);
}

export function plusDays(start, days, zone) {
	const parts = partsOf(start + 12 * 3600_000, zone);
	const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
	return zonedEpoch(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, zone);
}

function slotsOnDayWithEnd(habit, start, end, zone) {
	if (!habit || habit.enabled === false) return [];
	const created = habit.createdAt || 0;
	if (created >= end) return [];
	if (habit.kind === 'daily') return [start];
	const minutes = habit.kind === 'interval' ? intervalMinutes(habit) : habit.times || [];
	if (!minutes.length) return [];
	if (end - start === 86_400_000) {
		const out = [];
		for (let i = 0; i < minutes.length; i += 1) {
			const slot = start + minutes[i] * 60_000;
			if (slot >= created && slot < end) out.push(slot);
		}
		return out;
	}
	const parts = partsOf(start + 12 * 3600_000, zone);
	const out = [];
	for (let i = 0; i < minutes.length; i += 1) {
		const slot = zonedEpoch(parts.year, parts.month, parts.day, minutes[i], zone);
		if (slot >= created && slot < end) out.push(slot);
	}
	return out;
}

export function slotsOnDay(habit, start, zone) {
	if (!habit || habit.enabled === false) return [];
	return slotsOnDayWithEnd(habit, start, plusDays(start, 1, zone), zone);
}

export function openSlot(habit, now, zone) {
	const start = dayStart(now, zone);
	const slots = slotsOnDay(habit, start, zone);
	if (!slots.length) return null;
	if (habit.kind === 'daily') return slots[0];
	for (let i = slots.length - 1; i >= 0; i -= 1) {
		if (slots[i] <= now) return slots[i];
	}
	for (let i = 0; i < slots.length; i += 1) {
		if (slots[i] > now) return slots[i];
	}
	return null;
}

export function markId(habitId, slotAt) {
	return `${habitId}:${slotAt}`;
}

export function doneMarkSet(marks) {
	const done = new Set();
	for (const mark of marks || []) {
		if (mark && mark.done) done.add(`${mark.habitId}:${mark.slotAt}`);
	}
	return done;
}

export function isDone(marks, habitId, slotAt) {
	return (marks || []).some((mark) => mark.habitId === habitId && mark.slotAt === slotAt && mark.done);
}

export function toggleMark(marks, habitId, slotAt, now) {
	const id = markId(habitId, slotAt);
	const prev = (marks || []).find((mark) => mark.id === id);
	const next = { id, habitId, slotAt, done: !(prev && prev.done), updatedAt: now };
	return [...(marks || []).filter((mark) => mark.id !== id), next];
}

export function graph(habits, marks, starts, zone) {
	const tz = zoneOf(zone);
	const doneSet = doneMarkSet(marks);
	const list = habits || [];
	return (starts || []).map((start) => {
		const end = plusDays(start, 1, tz);
		let due = 0;
		let completed = 0;
		for (let i = 0; i < list.length; i += 1) {
			const habit = list[i];
			const slots = slotsOnDayWithEnd(habit, start, end, tz);
			for (let j = 0; j < slots.length; j += 1) {
				due += 1;
				if (doneSet.has(`${habit.id}:${slots[j]}`)) completed += 1;
			}
		}
		return { startMs: start, completed, due, percent: due ? Math.floor((completed * 100) / due) : 0 };
	});
}

export function recentDayStarts(now, days = GRAPH_DAYS, zone) {
	const today = dayStart(now, zone);
	const starts = [];
	for (let i = days - 1; i >= 0; i -= 1) starts.push(plusDays(today, -i, zone));
	return starts;
}

export function dayLabel(stat) {
	return `${stat.completed} of ${stat.due} · ${stat.percent}%`;
}

export function pageAfterSwipe(page, dx, threshold) {
	if (dx <= -threshold) return 1;
	if (dx >= threshold) return 0;
	return page;
}

export function reminderAt(habit, slotAt, zone) {
	if (habit.kind === 'daily') {
		const parts = partsOf(slotAt, zone);
		return zonedEpoch(parts.year, parts.month, parts.day, habit.times?.[0] ?? DEFAULT_MINUTE, zone);
	}
	return slotAt;
}

export function dueReminder(habits, marks, now, reminded, zone) {
	const tz = zoneOf(zone);
	const doneSet = doneMarkSet(marks);
	const today = dayStart(now, tz);
	const tomorrow = plusDays(today, 1, tz);
	for (const habit of habits || []) {
		if (habit.enabled === false || habit.remind === false) continue;
		const slots = slotsOnDayWithEnd(habit, today, tomorrow, tz);
		if (!slots.length) continue;
		let slot = null;
		if (habit.kind === 'daily') {
			slot = slots[0];
		} else {
			for (let i = slots.length - 1; i >= 0; i -= 1) {
				if (slots[i] <= now) {
					slot = slots[i];
					break;
				}
			}
			if (slot == null) slot = slots[0];
		}
		if (slot == null) continue;
		const key = `${habit.id}:${slot}`;
		if (doneSet.has(key)) continue;
		if (now < reminderAt(habit, slot, tz)) continue;
		if (reminded && reminded.has(key)) continue;
		return { habitId: habit.id, slotAt: slot, name: habit.name };
	}
	return null;
}

export function nextReminderAt(habits, marks, now, zone) {
	const tz = zoneOf(zone);
	const doneSet = doneMarkSet(marks);
	let next = null;
	const today = dayStart(now, tz);
	const tomorrow = plusDays(today, 1, tz);
	const dayAfter = plusDays(tomorrow, 1, tz);
	const days = [
		[today, tomorrow],
		[tomorrow, dayAfter],
	];
	for (const habit of habits || []) {
		if (habit.enabled === false || habit.remind === false) continue;
		let todaySlots = null;
		let openForHabit;
		for (let d = 0; d < 2; d += 1) {
			const [start, end] = days[d];
			const slots = slotsOnDayWithEnd(habit, start, end, tz);
			if (d === 0) todaySlots = slots;
			for (let j = 0; j < slots.length; j += 1) {
				const slot = slots[j];
				if (doneSet.has(`${habit.id}:${slot}`)) continue;
				const at = reminderAt(habit, slot, tz);
				if (at <= now) {
					if (openForHabit === undefined) {
						const ts = todaySlots || [];
						if (!ts.length) openForHabit = null;
						else if (habit.kind === 'daily') openForHabit = ts[0];
						else {
							openForHabit = null;
							for (let k = ts.length - 1; k >= 0; k -= 1) {
								if (ts[k] <= now) {
									openForHabit = ts[k];
									break;
								}
							}
							if (openForHabit == null) openForHabit = ts[0];
						}
					}
					if (openForHabit === slot) next = now;
					continue;
				}
				if (next == null || at < next) next = at;
			}
		}
	}
	return next;
}

export function scheduleLabel(habit) {
	let base;
	if (habit.kind === 'daily') {
		const minute = habit.times?.[0] ?? DEFAULT_MINUTE;
		base = minute === DEFAULT_MINUTE ? 'daily' : `daily at ${formatMinute(minute)}`;
	} else if (habit.kind === 'interval') {
		const every = habit.everyMinutes % 60 === 0 ? `every ${habit.everyMinutes / 60} hours` : `every ${habit.everyMinutes} minutes`;
		const start = habit.times?.[0] ?? DEFAULT_MINUTE;
		base = start === DEFAULT_MINUTE ? every : `${every} from ${formatMinute(start)}`;
	} else {
		base = (habit.times || []).map(formatMinute).join(' and ');
	}
	return habit.remind === false ? `${base} · alarm off` : base;
}

export function formatMinute(minute) {
	const h24 = Math.floor(minute / 60);
	const m = minute % 60;
	const ap = h24 < 12 ? 'am' : 'pm';
	const h = h24 % 12 === 0 ? 12 : h24 % 12;
	return m === 0 ? `${h}${ap}` : `${h}:${String(m).padStart(2, '0')}${ap}`;
}

export function mergeHabit(a, b) {
	const au = Math.max(a.updatedAt || 0, a.createdAt || 0);
	const bu = Math.max(b.updatedAt || 0, b.createdAt || 0);
	let content = b;
	if (au !== bu) content = au > bu ? a : b;
	else if (a.enabled === false && b.enabled !== false) content = a;
	else if (b.enabled === false && a.enabled !== false) content = b;

	const ao = a.orderedAt || 0;
	const bo = b.orderedAt || 0;
	let orderSource = content;
	if (ao !== bo) orderSource = ao > bo ? a : b;
	else if ((a.order || 0) !== 0 && (b.order || 0) === 0) orderSource = a;
	else if ((b.order || 0) !== 0 && (a.order || 0) === 0) orderSource = b;

	if (orderSource === content) return content;
	return { ...content, order: orderSource.order || 0, orderedAt: orderSource.orderedAt || 0 };
}

export function mergeHabits(a, b) {
	const map = new Map();
	for (const item of [...(a || []), ...(b || [])]) {
		const prev = map.get(String(item.id));
		map.set(String(item.id), prev ? mergeHabit(prev, item) : item);
	}
	return [...map.values()];
}

export function mergeMarks(a, b) {
	const map = new Map();
	for (const item of [...(a || []), ...(b || [])]) {
		const prev = map.get(String(item.id));
		map.set(String(item.id), !prev || (item.updatedAt || 0) >= (prev.updatedAt || 0) ? item : prev);
	}
	return [...map.values()];
}

function intervalMinutes(habit) {
	const step = habit.everyMinutes || 0;
	if (step <= 0) return [];
	const phase = (habit.times?.[0] ?? DEFAULT_MINUTE) % step;
	const minutes = [];
	for (let minute = phase; minute < DAY_MINUTES; minute += step) minutes.push(minute);
	return minutes;
}

function clockHits(text) {
	const found = [];
	const source = String(text);
	for (const match of source.matchAll(NAMED)) {
		found.push({ minute: match[1].toLowerCase() === 'midnight' ? 0 : 12 * 60, start: match.index, end: match.index + match[0].length });
	}
	for (const match of source.matchAll(AMPM)) {
		const minute = ampmMinute(match);
		if (minute != null) found.push({ minute, start: match.index, end: match.index + match[0].length });
	}
	for (const match of source.matchAll(COLON)) {
		const hour = Number(match[1]);
		const minute = Number(match[2]);
		if (hour <= 23 && minute <= 59) found.push({ minute: hour * 60 + minute, start: match.index, end: match.index + match[0].length });
	}
	for (const match of source.matchAll(COMPACT)) {
		const minute = compactMinute(match[1]);
		if (minute != null) found.push({ minute, start: match.index, end: match.index + match[0].length });
	}
	found.sort((a, b) => a.start - b.start || b.end - a.end);
	const kept = [];
	for (const hit of found) {
		if (!kept.some((prev) => prev.start <= hit.end - 1 && hit.start <= prev.end - 1)) kept.push(hit);
	}
	return kept;
}

function ampmMinute(match) {
	let hour = Number(match[1]);
	const minute = match[2] ? Number(match[2]) : 0;
	if (hour < 1 || hour > 12 || minute > 59) return null;
	if (hour === 12) hour = 0;
	if (String(match[3]).toLowerCase().startsWith('p')) hour += 12;
	return hour * 60 + minute;
}

function compactMinute(raw) {
	const hour = raw.length === 3 ? Number(raw.slice(0, 1)) : Number(raw.slice(0, 2));
	const minute = Number(raw.slice(-2));
	if (hour > 23 || minute > 59) return null;
	return hour * 60 + minute;
}

function cleanName(raw) {
	let text = String(raw);
	for (const hit of [...clockHits(text)].reverse()) text = text.slice(0, hit.start) + text.slice(hit.end);
	return text.replace(FILLER, ' ').replace(/\s+/g, ' ').trim();
}

function partsOf(epoch, zone) {
	const parts = getPartsFormatter(zone).formatToParts(epoch);
	let year = 0;
	let month = 0;
	let day = 0;
	for (let i = 0; i < parts.length; i += 1) {
		const p = parts[i];
		if (p.type === 'year') year = Number(p.value);
		else if (p.type === 'month') month = Number(p.value);
		else if (p.type === 'day') day = Number(p.value);
	}
	return { year, month, day };
}

function offsetAt(epoch, zone) {
	const parts = getPartsFormatter(zone).formatToParts(epoch);
	let year = 0;
	let month = 0;
	let day = 0;
	let hour = 0;
	let minute = 0;
	let second = 0;
	for (let i = 0; i < parts.length; i += 1) {
		const p = parts[i];
		const t = p.type;
		if (t === 'year') year = Number(p.value);
		else if (t === 'month') month = Number(p.value);
		else if (t === 'day') day = Number(p.value);
		else if (t === 'hour') hour = Number(p.value);
		else if (t === 'minute') minute = Number(p.value);
		else if (t === 'second') second = Number(p.value);
	}
	const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
	return asUtc - epoch;
}

function offsetMs(year, month, day, zone, minute = 0) {
	const guess = Date.UTC(year, month - 1, day, 0, minute);
	const off1 = offsetAt(guess, zone);
	const t1 = guess - off1;
	const off2 = offsetAt(t1, zone);
	if (off2 === off1) return off2;
	const t2 = guess - off2;
	return offsetAt(t2, zone) === off2 ? off2 : off1;
}

function zonedEpoch(year, month, day, minute, zone) {
	return Date.UTC(year, month - 1, day, 0, minute) - offsetMs(year, month, day, zone, minute);
}
