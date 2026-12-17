export const DEFAULT_MINUTE = 8 * 60;
export const DAY_MINUTES = 24 * 60;
export const PREVIEW = 3;
export const GRAPH_DAYS = 14;
export const HINT = 'stretch daily · trash weekly on Tue · rent monthly on the 1st · taxes yearly every Feb 28';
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

const ISO_DATE = /\b(?:(?:starting|starts|from|on)\s+)?(\d{4})-(\d{2})-(\d{2})\b/i;
const ISO_DATE_EXACT = /^(\d{4})-(\d{2})-(\d{2})$/;
const INTERVAL = /\bevery\s+(\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i;
const YEARLY_WORD = /\b(?:yearly|annually|annual|(?:every(?:\s+1)?|each|once\s+a)\s+year)\b/i;
const MONTH_PATTERN = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const MONTH_DAY = new RegExp(`\\b(?:(?:every|on)\\s+(?:the\\s+)?)?(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i');
const EVERY_MONTH_DAY = new RegExp(`\\bevery\\s+(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i');
const MONTHLY_WORD = /\b(?:monthly|(?:every(?:\s+1)?|each|once\s+a)\s+month)\b/i;
const MONTHLY_ORDINAL = /\b(?:(?:every|on)\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?:\s+of\s+(?:every|each|the)\s+month)?\b/i;
const MONTHLY_ON_DAY = /\bon\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+(?:every|each|the)\s+month)?\b(?!\s*(?:am|pm|a|p|:)\b)/i;
const MONTHLY_EVERY_ORDINAL = /\bevery\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?:\s+of\s+(?:every|each|the)\s+month)?\b/i;
const MONTHLY_OF_MONTH = /\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\s+of\s+(?:every|each|the)\s+month\b/i;
const WEEKLY_WORD = /\b(?:weekly|(?:every(?:\s+1)?|each|once\s+a)\s+week)\b/i;
const WEEKDAY_PATTERN = 'mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?';
const WEEKLY_DAY = new RegExp(`\\b(?:(?:every|on)\\s+)?(${WEEKDAY_PATTERN})\\b`, 'i');
const EVERY_WEEKDAY = new RegExp(`\\bevery\\s+(${WEEKDAY_PATTERN})\\b`, 'i');
const ON_PLURAL_WEEKDAY = /\bon\s+(mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b/i;
const NAMED = /(?<![A-Za-z0-9])(noon|midday|midnight)\b/gi;
const AMPM = /(?<![A-Za-z0-9])(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a|p)\b/gi;
const COLON = /(?<![A-Za-z0-9])([01]?\d|2[0-3]):([0-5]\d)\b/g;
const COMPACT = /(?<![A-Za-z0-9])(\d{3,4})\b/g;
const DAILY_WORD = /\b(?:daily|everyday|(?:every(?:\s+1)?|each|once\s+a)\s+day)\b/i;
const FILLER = /\b(?:starting at|starts at|from|at|and|daily|everyday|(?:every(?:\s+1)?|each|once\s+a)\s+day)\b|[,]+/gi;

const WEEKDAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT_MONTH_NAMES = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function daysInMonth(year, month) {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isoWeekday(year, month, day) {
	const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
	return dow === 0 ? 7 : dow;
}

export function weekdayName(isoDow) {
	return WEEKDAY_NAMES[isoDow] || '';
}

export function shortWeekdayName(isoDow) {
	return weekdayName(isoDow).slice(0, 3);
}

export function shortMonthName(month) {
	return SHORT_MONTH_NAMES[month] || '';
}

export function ordinal(day) {
	const mod100 = day % 100;
	let suffix = 'th';
	if (mod100 < 11 || mod100 > 13) {
		if (day % 10 === 1) suffix = 'st';
		else if (day % 10 === 2) suffix = 'nd';
		else if (day % 10 === 3) suffix = 'rd';
	}
	return `${day}${suffix}`;
}

export function parseIsoDate(raw) {
	const match = String(raw || '').trim().match(ISO_DATE_EXACT);
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12) return null;
	if (day < 1 || day > daysInMonth(year, month)) return null;
	return { year, month, day };
}

export function formatIsoDate(parts) {
	if (!parts) return '';
	return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function addCalendarDays(parts, delta) {
	const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + delta));
	return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function cmpDateParts(a, b) {
	return a.year - b.year || a.month - b.month || a.day - b.day;
}

function shiftMonth(year, month, delta) {
	const total = year * 12 + (month - 1) + delta;
	return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 + 1 };
}

export function isSingleSlotKind(kind) {
	return kind === 'daily' || kind === 'weekly' || kind === 'monthly' || kind === 'yearly';
}

export function anchorDateParts(habit, zone) {
	const explicit = parseIsoDate(habit?.startDate);
	if (explicit) return explicit;
	const created = habit?.createdAt || Date.now();
	return partsOf(created, zone);
}

function parseMonthToken(raw) {
	const key = String(raw || '').toLowerCase().slice(0, 3);
	const idx = SHORT_MONTH_NAMES.findIndex((m) => m.toLowerCase() === key);
	return idx > 0 ? idx : 0;
}

function maxMonthDay(month) {
	if (month === 2) return 29;
	if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
	return 31;
}

function parseWeekdayToken(raw) {
	const key = String(raw || '').toLowerCase().slice(0, 3);
	const idx = WEEKDAY_NAMES.findIndex((d) => d.toLowerCase().slice(0, 3) === key);
	return idx > 0 ? idx : 0;
}

function nextWeeklyDate(today, targetDow) {
	const todayDow = isoWeekday(today.year, today.month, today.day);
	const diff = (targetDow - todayDow + 7) % 7;
	return addCalendarDays(today, diff);
}

function nextMonthlyDate(today, day) {
	const maxThis = daysInMonth(today.year, today.month);
	if (day <= maxThis) {
		const candidate = { year: today.year, month: today.month, day };
		if (cmpDateParts(candidate, today) >= 0) return candidate;
		const nextM = shiftMonth(today.year, today.month, 1);
		if (day <= daysInMonth(nextM.year, nextM.month)) return { year: nextM.year, month: nextM.month, day };
		return candidate;
	}
	const prevM = shiftMonth(today.year, today.month, -1);
	return { year: prevM.year, month: prevM.month, day: Math.min(day, daysInMonth(prevM.year, prevM.month)) };
}

function nextYearlyDate(today, month, day) {
	if (month === 2 && day === 29) {
		for (let y = today.year; y <= today.year + 8; y += 1) {
			if (daysInMonth(y, 2) === 29) {
				const candidate = { year: y, month: 2, day: 29 };
				if (cmpDateParts(candidate, today) >= 0) return candidate;
			}
		}
	}
	const thisYear = { year: today.year, month, day };
	return cmpDateParts(thisYear, today) >= 0 ? thisYear : { year: today.year + 1, month, day };
}

function stripMatch(str, match) {
	return str.slice(0, match.index) + str.slice(match.index + match[0].length);
}

export function parseHabit(raw, now = Date.now(), zone) {
	const text = String(raw || '').trim().replace(/\s+/g, ' ');
	if (!text) return null;
	const today = partsOf(now, zone);

	let explicitDate = null;
	let work = text;
	const isoHit = work.match(ISO_DATE);
	if (isoHit) {
		const parsed = parseIsoDate(`${isoHit[1]}-${isoHit[2]}-${isoHit[3]}`);
		if (parsed) {
			explicitDate = parsed;
			work = stripMatch(work, isoHit).replace(/\s+/g, ' ').trim();
		}
	}
	const explicitIso = explicitDate ? formatIsoDate(explicitDate) : '';

	const interval = work.match(INTERVAL);
	if (interval) {
		const count = Number(interval[1]);
		const minutes = interval[2].toLowerCase().startsWith('h') ? count * 60 : count;
		if (!minutes || minutes > DAY_MINUTES || DAY_MINUTES % minutes !== 0) return null;
		const after = work.slice(interval.index + interval[0].length);
		const start = clockHits(after)[0]?.minute ?? DEFAULT_MINUTE;
		const name = cleanName(stripMatch(work, interval));
		if (!name) return null;
		return { name, kind: 'interval', everyMinutes: minutes, times: [start], startDate: explicitIso };
	}

	// Yearly
	const yearlyWord = work.match(YEARLY_WORD);
	const everyMonthDay = work.match(EVERY_MONTH_DAY);
	if (yearlyWord || everyMonthDay) {
		let rest = yearlyWord ? stripMatch(work, yearlyWord) : work;
		let month = 0;
		let day = 0;
		const mdHit = rest.match(MONTH_DAY);
		if (mdHit) {
			const parsedMonth = parseMonthToken(mdHit[1]);
			const parsedDay = Number(mdHit[2]);
			if (parsedMonth >= 1 && parsedMonth <= 12 && parsedDay >= 1 && parsedDay <= maxMonthDay(parsedMonth)) {
				month = parsedMonth;
				day = parsedDay;
				rest = stripMatch(rest, mdHit);
			}
		}
		if (yearlyWord || month >= 1) {
			const minute = clockHits(rest)[0]?.minute ?? DEFAULT_MINUTE;
			const name = cleanName(rest);
			if (!name) return null;
			const start = explicitDate || (month >= 1 ? nextYearlyDate(today, month, day) : today);
			return { name, kind: 'yearly', everyMinutes: 0, times: [minute], startDate: formatIsoDate(start) };
		}
	}

	// Monthly
	const monthlyWord = work.match(MONTHLY_WORD);
	const monthlyStanding = monthlyWord ? null : work.match(MONTHLY_EVERY_ORDINAL) || work.match(MONTHLY_OF_MONTH);
	if (monthlyWord || monthlyStanding) {
		let rest = monthlyWord ? stripMatch(work, monthlyWord) : work;
		let day = 0;
		const dayHit = monthlyWord ? rest.match(MONTHLY_ORDINAL) || rest.match(MONTHLY_ON_DAY) : monthlyStanding;
		if (dayHit) {
			const parsedDay = Number(dayHit[1]);
			if (parsedDay >= 1 && parsedDay <= 31) {
				day = parsedDay;
				rest = stripMatch(rest, dayHit);
			}
		}
		if (monthlyWord || (day >= 1 && day <= 31)) {
			const minute = clockHits(rest)[0]?.minute ?? DEFAULT_MINUTE;
			const name = cleanName(rest);
			if (!name) return null;
			const start = explicitDate || (day >= 1 ? nextMonthlyDate(today, day) : today);
			return { name, kind: 'monthly', everyMinutes: 0, times: [minute], startDate: formatIsoDate(start) };
		}
	}

	// Weekly
	const weeklyWord = work.match(WEEKLY_WORD);
	const weeklyStanding = weeklyWord ? null : work.match(EVERY_WEEKDAY) || work.match(ON_PLURAL_WEEKDAY);
	if (weeklyWord || weeklyStanding) {
		let rest = weeklyWord ? stripMatch(work, weeklyWord) : work;
		let dow = 0;
		const dayHit = weeklyWord ? rest.match(WEEKLY_DAY) : weeklyStanding;
		if (dayHit) {
			const parsedDow = parseWeekdayToken(dayHit[1]);
			if (parsedDow >= 1 && parsedDow <= 7) {
				dow = parsedDow;
				rest = stripMatch(rest, dayHit);
			}
		}
		const minute = clockHits(rest)[0]?.minute ?? DEFAULT_MINUTE;
		const name = cleanName(rest);
		if (!name) return null;
		const start = explicitDate || (dow >= 1 ? nextWeeklyDate(today, dow) : today);
		return { name, kind: 'weekly', everyMinutes: 0, times: [minute], startDate: formatIsoDate(start) };
	}

	const times = clockHits(work).map((hit) => hit.minute);
	if (times.length >= 2) {
		const name = cleanName(work);
		if (!name) return null;
		return { name, kind: 'times', everyMinutes: 0, times: [...new Set(times)].sort((a, b) => a - b), startDate: explicitIso };
	}
	if (DAILY_WORD.test(work) || times.length === 1) {
		const name = cleanName(work);
		if (!name) return null;
		return { name, kind: 'daily', everyMinutes: 0, times: [times[0] ?? DEFAULT_MINUTE], startDate: explicitIso };
	}
	return null;
}

export function phrase(draft, zone) {
	if (!draft) return '';
	if (draft.kind === 'daily') {
		const minute = draft.times?.[0] ?? DEFAULT_MINUTE;
		return minute === DEFAULT_MINUTE ? `${draft.name} daily` : `${draft.name} daily at ${formatMinute(minute)}`;
	}
	if (draft.kind === 'weekly') {
		const minute = draft.times?.[0] ?? DEFAULT_MINUTE;
		const anchor = parseIsoDate(draft.startDate) || (draft.createdAt ? partsOf(draft.createdAt, zone) : null);
		const base = anchor
			? `${draft.name} weekly on ${weekdayName(isoWeekday(anchor.year, anchor.month, anchor.day))}`
			: `${draft.name} weekly`;
		return minute === DEFAULT_MINUTE ? base : `${base} at ${formatMinute(minute)}`;
	}
	if (draft.kind === 'monthly') {
		const minute = draft.times?.[0] ?? DEFAULT_MINUTE;
		const anchor = parseIsoDate(draft.startDate) || (draft.createdAt ? partsOf(draft.createdAt, zone) : null);
		const base = anchor ? `${draft.name} monthly on the ${ordinal(anchor.day)}` : `${draft.name} monthly`;
		return minute === DEFAULT_MINUTE ? base : `${base} at ${formatMinute(minute)}`;
	}
	if (draft.kind === 'yearly') {
		const minute = draft.times?.[0] ?? DEFAULT_MINUTE;
		const anchor = parseIsoDate(draft.startDate) || (draft.createdAt ? partsOf(draft.createdAt, zone) : null);
		const base = anchor ? `${draft.name} yearly on ${shortMonthName(anchor.month)} ${anchor.day}` : `${draft.name} yearly`;
		return minute === DEFAULT_MINUTE ? base : `${base} at ${formatMinute(minute)}`;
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
		startDate: draft.startDate !== undefined ? draft.startDate : habit.startDate || '',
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

export function matchesDateParts(habit, date, zone) {
	const explicit = parseIsoDate(habit?.startDate);
	if (explicit && cmpDateParts(date, explicit) < 0) return false;
	const kind = habit?.kind || 'daily';
	if (kind === 'daily' || kind === 'interval' || kind === 'times') return true;
	const anchor = explicit || partsOf(habit?.createdAt || 0, zone);
	if (kind === 'weekly') {
		return isoWeekday(date.year, date.month, date.day) === isoWeekday(anchor.year, anchor.month, anchor.day);
	}
	if (kind === 'monthly') {
		return date.day === Math.min(anchor.day, daysInMonth(date.year, date.month));
	}
	if (kind === 'yearly') {
		return date.month === anchor.month && date.day === Math.min(anchor.day, daysInMonth(date.year, date.month));
	}
	return true;
}

export function nextMatchingDateParts(habit, afterOrOn, zone) {
	const explicit = parseIsoDate(habit?.startDate);
	const base = explicit && cmpDateParts(explicit, afterOrOn) > 0 ? explicit : afterOrOn;
	const anchor = explicit || partsOf(habit?.createdAt || 0, zone);
	const kind = habit?.kind || 'daily';
	if (kind === 'weekly') {
		const anchorDow = isoWeekday(anchor.year, anchor.month, anchor.day);
		const baseDow = isoWeekday(base.year, base.month, base.day);
		return addCalendarDays(base, (anchorDow - baseDow + 7) % 7);
	}
	if (kind === 'monthly') {
		const candidate = { year: base.year, month: base.month, day: Math.min(anchor.day, daysInMonth(base.year, base.month)) };
		if (cmpDateParts(candidate, base) >= 0) return candidate;
		const nextM = shiftMonth(base.year, base.month, 1);
		return { year: nextM.year, month: nextM.month, day: Math.min(anchor.day, daysInMonth(nextM.year, nextM.month)) };
	}
	if (kind === 'yearly') {
		const cand = { year: base.year, month: anchor.month, day: Math.min(anchor.day, daysInMonth(base.year, anchor.month)) };
		if (cmpDateParts(cand, base) >= 0) return cand;
		const nextY = base.year + 1;
		return { year: nextY, month: anchor.month, day: Math.min(anchor.day, daysInMonth(nextY, anchor.month)) };
	}
	return base;
}

function slotsOnDayWithEnd(habit, start, end, zone, dateParts = null) {
	if (!habit || habit.enabled === false) return [];
	const created = habit.createdAt || 0;
	if (created >= end) return [];
	const parts = dateParts || partsOf(start + 12 * 3600_000, zone);
	if (!matchesDateParts(habit, parts, zone)) return [];
	if (isSingleSlotKind(habit.kind)) return [start];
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
	if (isSingleSlotKind(habit.kind)) return slots[0];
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
	if (isSingleSlotKind(habit.kind)) {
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
	const todayParts = partsOf(today + 12 * 3600_000, tz);
	for (const habit of habits || []) {
		if (habit.enabled === false || habit.remind === false) continue;
		const slots = slotsOnDayWithEnd(habit, today, tomorrow, tz, todayParts);
		if (!slots.length) continue;
		let slot = null;
		if (isSingleSlotKind(habit.kind)) {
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
	const todayParts = partsOf(today + 12 * 3600_000, tz);
	const tomorrowParts = addCalendarDays(todayParts, 1);
	for (const habit of habits || []) {
		if (habit.enabled === false || habit.remind === false) continue;
		let foundForHabit = false;
		const todaySlots = slotsOnDayWithEnd(habit, today, tomorrow, tz, todayParts);
		let openForHabit;
		for (let j = 0; j < todaySlots.length; j += 1) {
			const slot = todaySlots[j];
			if (doneSet.has(`${habit.id}:${slot}`)) continue;
			const at = reminderAt(habit, slot, tz);
			if (at <= now) {
				if (openForHabit === undefined) {
					if (!todaySlots.length) openForHabit = null;
					else if (isSingleSlotKind(habit.kind)) openForHabit = todaySlots[0];
					else {
						openForHabit = null;
						for (let k = todaySlots.length - 1; k >= 0; k -= 1) {
							if (todaySlots[k] <= now) {
								openForHabit = todaySlots[k];
								break;
							}
						}
						if (openForHabit == null) openForHabit = todaySlots[0];
					}
				}
				if (openForHabit === slot) {
					next = now;
					foundForHabit = true;
				}
				continue;
			}
			if (next == null || at < next) next = at;
			foundForHabit = true;
		}
		if (foundForHabit) continue;
		let candParts = nextMatchingDateParts(habit, tomorrowParts, tz);
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const candStart = zonedEpoch(candParts.year, candParts.month, candParts.day, 0, tz);
			if (next != null && candStart >= next) break;
			const nextDayParts = addCalendarDays(candParts, 1);
			const candEnd = zonedEpoch(nextDayParts.year, nextDayParts.month, nextDayParts.day, 0, tz);
			const candSlots = slotsOnDayWithEnd(habit, candStart, candEnd, tz, candParts);
			for (let j = 0; j < candSlots.length; j += 1) {
				const slot = candSlots[j];
				if (doneSet.has(`${habit.id}:${slot}`)) continue;
				const at = reminderAt(habit, slot, tz);
				if (at > now && (next == null || at < next)) {
					next = at;
					foundForHabit = true;
				}
			}
			if (foundForHabit) break;
			candParts = nextMatchingDateParts(habit, nextDayParts, tz);
		}
	}
	return next;
}

export function scheduleLabel(habit, zone) {
	let base;
	if (habit.kind === 'daily') {
		const minute = habit.times?.[0] ?? DEFAULT_MINUTE;
		base = minute === DEFAULT_MINUTE ? 'daily' : `daily at ${formatMinute(minute)}`;
	} else if (habit.kind === 'weekly') {
		const minute = habit.times?.[0] ?? DEFAULT_MINUTE;
		const anchor = anchorDateParts(habit, zone);
		const dayPart = `weekly on ${weekdayName(isoWeekday(anchor.year, anchor.month, anchor.day))}`;
		base = minute === DEFAULT_MINUTE ? dayPart : `${dayPart} at ${formatMinute(minute)}`;
	} else if (habit.kind === 'monthly') {
		const minute = habit.times?.[0] ?? DEFAULT_MINUTE;
		const anchor = anchorDateParts(habit, zone);
		const dayPart = `monthly on the ${ordinal(anchor.day)}`;
		base = minute === DEFAULT_MINUTE ? dayPart : `${dayPart} at ${formatMinute(minute)}`;
	} else if (habit.kind === 'yearly') {
		const minute = habit.times?.[0] ?? DEFAULT_MINUTE;
		const anchor = anchorDateParts(habit, zone);
		const dayPart = `yearly on ${shortMonthName(anchor.month)} ${anchor.day}`;
		base = minute === DEFAULT_MINUTE ? dayPart : `${dayPart} at ${formatMinute(minute)}`;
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
