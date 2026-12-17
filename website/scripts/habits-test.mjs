import assert from 'node:assert/strict';
import test from 'node:test';
import { dayLabel, dayStart, graph, openSlot, orderedHabits, moveHabits, mergeHabit, formatTimeInput, parseTimeInput, pageAfterSwipe, parseHabit, phrase, applyEdit, plusDays, reminderAt, scheduleLabel, slotsOnDay, toggleMark, dueReminder, nextReminderAt, habitRemindersOn, habitSoundName } from '../public/web/habits.js';

const zone = 'America/Toronto';
const morning = Date.parse('2026-11-15T06:00:00-05:00');

test('parses daily, every 4 hours, and 7am and 7pm', () => {
	assert.equal(parseHabit('stretch daily').kind, 'daily');
	assert.equal(parseHabit('stretch daily').times[0], 8 * 60);
	assert.equal(parseHabit('vitamins daily at 9am').times[0], 9 * 60);
	assert.equal(parseHabit('water every 4 hours').everyMinutes, 240);
	assert.deepEqual(parseHabit('meds 7am and 7pm daily').times, [7 * 60, 19 * 60]);
	assert.equal(parseHabit('every 5 hours starting at 8am'), null);
	assert.equal(parseHabit('daily'), null);
	const noon = parseHabit('daily at noon Vitamin D');
	assert.equal(noon.name, 'Vitamin D');
	assert.equal(noon.kind, 'daily');
	assert.equal(noon.times[0], 12 * 60);
	assert.equal(parseHabit('Vitamin D at noon').times[0], 12 * 60);
	assert.equal(parseHabit('every day at midnight stretch').times[0], 0);
	assert.equal(parseHabit('vitamins daily at 9a').times[0], 9 * 60);
	assert.equal(parseHabit('water every 4 hours starting at noon').times[0], 12 * 60);
	assert.deepEqual(parseHabit('meds noon and midnight').times, [0, 12 * 60]);
	assert.equal(parseHabit('afternoon walk daily').name, 'afternoon walk');
	const again = parseHabit(phrase(noon));
	assert.equal(again.name, noon.name);
	assert.equal(again.times[0], noon.times[0]);
	const edited = applyEdit({ id: 'd', createdAt: 1, enabled: true, ...noon }, parseHabit('Vitamin D daily at 9pm'), 9);
	assert.equal(edited.id, 'd');
	assert.equal(edited.createdAt, 1);
	assert.equal(edited.times[0], 21 * 60);
	assert.equal(edited.updatedAt, 9);
});

test('graph is completed over due', () => {
	const day = dayStart(morning, zone);
	const stretch = { id: 'h', name: 'stretch', kind: 'daily', times: [480], createdAt: day - 86_400_000, enabled: true };
	const meds = { id: 'meds', name: 'meds', kind: 'times', times: [420, 1140], createdAt: day - 86_400_000, enabled: true };
	assert.equal(slotsOnDay(meds, day, zone).length, 2);
	const slot = openSlot(meds, day + 6 * 3_600_000, zone);
	assert.equal(slot, day + 7 * 3_600_000);
	const marks = toggleMark([], stretch.id, day, morning);
	const stat = graph([stretch, meds], marks, [day], zone)[0];
	assert.equal(stat.completed, 1);
	assert.equal(stat.due, 3);
	assert.equal(dayLabel(stat), '1 of 3 · 33%');
	assert.equal(dueReminder([meds], toggleMark([], meds.id, slot, morning), slot, new Set(), zone), null);
});

test('swipe on tasks reveals habits', () => {
	assert.equal(pageAfterSwipe(0, -80, 48), 1);
	assert.equal(pageAfterSwipe(1, 80, 48), 0);
});

test('reminders default on and the tone matches the clock list', () => {
	assert.equal(habitRemindersOn({}), true);
	assert.equal(habitRemindersOn({ habitReminders: false }), false);
	assert.equal(habitSoundName({}), 'PULSE');
	assert.equal(habitSoundName({ habitSound: 'bell' }), 'BELL');
	assert.equal(habitSoundName({ habitSound: 'nope' }), 'PULSE');
});

test('midnight 00:00 habits do not fall back to 8am default', () => {
	const dailyMidnight = parseHabit('stretch daily at midnight');
	assert.equal(dailyMidnight.times[0], 0);
	assert.equal(phrase(dailyMidnight), 'stretch daily at 12am');
	assert.equal(scheduleLabel(dailyMidnight), 'daily at 12am');
	const day = dayStart(morning, zone);
	assert.equal(reminderAt(dailyMidnight, day, zone), day);

	const intervalMidnight = parseHabit('water every 6 hours starting at midnight');
	assert.equal(intervalMidnight.times[0], 0);
	assert.equal(phrase(intervalMidnight), 'water every 6 hours starting at 12am');
	const slots = slotsOnDay({ id: 'w', ...intervalMidnight, createdAt: day - 86_400_000, enabled: true }, day, zone);
	assert.equal(slots.length, 4);
	assert.equal(slots[0], day);
});

test('DST transitions keep day boundaries and reminder times on exact local clock', () => {
	// Spring forward in America/Toronto: 2026-03-08 02:00 EST -> 03:00 EDT (23-hour day)
	const springDay = dayStart(Date.parse('2026-03-08T10:00:00-04:00'), zone);
	assert.equal(springDay, Date.parse('2026-03-08T00:00:00-05:00'));
	assert.equal(plusDays(springDay, 1, zone), Date.parse('2026-03-09T00:00:00-04:00'));
	const daily8am = { id: 's', name: 'stretch', kind: 'daily', times: [8 * 60], createdAt: springDay - 86_400_000, enabled: true };
	assert.equal(reminderAt(daily8am, springDay, zone), Date.parse('2026-03-08T08:00:00-04:00'));
	const meds = { id: 'm', name: 'meds', kind: 'times', times: [7 * 60, 19 * 60], createdAt: springDay - 86_400_000, enabled: true };
	assert.deepEqual(slotsOnDay(meds, springDay, zone), [
		Date.parse('2026-03-08T07:00:00-04:00'),
		Date.parse('2026-03-08T19:00:00-04:00'),
	]);

	// Fall back in America/Toronto: 2026-11-01 02:00 EDT -> 01:00 EST (25-hour day)
	const fallDay = dayStart(Date.parse('2026-11-01T10:00:00-05:00'), zone);
	assert.equal(fallDay, Date.parse('2026-11-01T00:00:00-04:00'));
	assert.equal(plusDays(fallDay, 1, zone), Date.parse('2026-11-02T00:00:00-05:00'));
	assert.equal(reminderAt(daily8am, fallDay, zone), Date.parse('2026-11-01T08:00:00-05:00'));

	// Southern hemisphere fall back where 00:00 UTC is already after transition: Australia/Sydney 2026-04-05
	const sydneyDay = dayStart(Date.parse('2026-04-05T00:30:00+11:00'), 'Australia/Sydney');
	assert.equal(sydneyDay, Date.parse('2026-04-05T00:00:00+11:00'));
});

test('habit reminders arm on boot/pull, avoid mobile Notification crash and AudioContext leak, and chart has tooltips/axis', async () => {
	const fs = await import('node:fs');
	const app = fs.readFileSync(new URL('../public/web/app.js', import.meta.url), 'utf8');
	const body = (name) => {
		const start = app.indexOf(`function ${name}(`);
		const next = app.indexOf('\nfunction ', start + 1);
		return app.slice(start, next);
	};
	assert.match(body('boot'), /armHabitReminders\(\)/);
	assert.match(body('pull'), /armHabitReminders\(\)/);
	assert.match(body('pullAccount'), /armHabitReminders\(\)/);
	assert.match(body('armHabitReminders'), /showHabitNotification\(/);
	assert.doesNotMatch(body('armHabitReminders'), /new Notification\(/);
	assert.match(body('showHabitNotification'), /serviceWorker[\s\S]*showNotification/);
	assert.match(body('showHabitNotification'), /try \{[\s\S]*new Notification/);
	assert.match(body('previewHabitSound'), /habitAudioContext\(\)/);
	assert.doesNotMatch(body('previewHabitSound'), /new AudioContext\(\)/);
	const tasksUi = fs.readFileSync(new URL('../public/web/tasks-ui.js', import.meta.url), 'utf8');
	assert.match(tasksUi, /bar\.title =/);
	assert.match(tasksUi, /habit-chart-axis/);
});

test('habits reorder, merge order independently, and respect per-habit alarm toggle', () => {
	const h1 = { id: 'h1', name: 'stretch', kind: 'daily', everyMinutes: 0, times: [480], createdAt: 100, updatedAt: 100, enabled: true };
	const h2 = { id: 'h2', name: 'water', kind: 'interval', everyMinutes: 240, times: [480], createdAt: 200, updatedAt: 200, enabled: true };
	const h3 = { id: 'h3', name: 'meds', kind: 'times', everyMinutes: 0, times: [420, 1140], createdAt: 300, updatedAt: 300, enabled: true };
	assert.deepEqual(orderedHabits([h1, h2, h3]).map((h) => h.id), ['h3', 'h2', 'h1']);

	const moved = moveHabits([h1, h2, h3], 2, 0, 1000);
	assert.deepEqual(orderedHabits(moved).map((h) => h.id), ['h1', 'h3', 'h2']);
	assert.equal(moved[0].orderedAt, 1000);

	const fresh = { id: 'h4', name: 'read', kind: 'daily', everyMinutes: 0, times: [1260], createdAt: 1010, updatedAt: 1010, enabled: true };
	assert.deepEqual(orderedHabits([...moved, fresh]).map((h) => h.id), ['h4', 'h1', 'h3', 'h2']);

	const reordered = { ...h1, order: 999, orderedAt: 500, updatedAt: 150 };
	const edited = { ...h1, name: 'morning stretch', times: [540], remind: false, updatedAt: 400, order: 10, orderedAt: 200 };
	const ab = mergeHabit(reordered, edited);
	const ba = mergeHabit(edited, reordered);
	assert.equal(ab.name, 'morning stretch');
	assert.equal(ab.remind, false);
	assert.equal(ab.order, 999);
	assert.equal(ab.orderedAt, 500);
	assert.deepEqual(ab, ba);

	const day = dayStart(morning, zone);
	const quiet = { ...h1, createdAt: day - 86_400_000, remind: false };
	const eight = day + 8 * 3_600_000;
	assert.equal(dueReminder([quiet], [], eight, new Set(), zone), null);
	assert.equal(nextReminderAt([quiet], [], eight, zone), null);
	assert.equal(scheduleLabel(quiet), 'daily · alarm off');

	assert.equal(formatTimeInput(8 * 60 + 5), '08:05');
	assert.equal(parseTimeInput('21:30'), 21 * 60 + 30);
	assert.equal(parseTimeInput('bad'), null);
});

test('weekly, monthly, yearly parsing, startDate anchoring, edit mode, and reminders', () => {
	// morning is 2026-11-15 (Sunday)
	const weekly = parseHabit('trash weekly on Tuesday', morning, zone);
	assert.equal(weekly.name, 'trash');
	assert.equal(weekly.kind, 'weekly');
	assert.equal(weekly.times[0], 8 * 60);
	assert.equal(weekly.startDate, '2026-11-17');
	assert.equal(phrase(weekly, zone), 'trash weekly on Tuesday');
	assert.equal(scheduleLabel(weekly, zone), 'weekly on Tuesday');

	const weeklyAt = parseHabit('weekly on Tue at 7pm trash', morning, zone);
	assert.equal(weeklyAt.name, 'trash');
	assert.equal(weeklyAt.times[0], 19 * 60);
	assert.equal(weeklyAt.startDate, '2026-11-17');

	const everyTue = parseHabit('bin every Tuesday at 6am', morning, zone);
	assert.equal(everyTue.name, 'bin');
	assert.equal(everyTue.kind, 'weekly');
	assert.equal(everyTue.times[0], 6 * 60);
	assert.equal(everyTue.startDate, '2026-11-17');

	const monthly = parseHabit('rent monthly on the 1st', morning, zone);
	assert.equal(monthly.name, 'rent');
	assert.equal(monthly.kind, 'monthly');
	assert.equal(monthly.startDate, '2026-12-01');
	assert.equal(phrase(monthly, zone), 'rent monthly on the 1st');
	assert.equal(scheduleLabel(monthly, zone), 'monthly on the 1st');

	const yearly = parseHabit('taxes yearly every Feb 28', morning, zone);
	assert.equal(yearly.name, 'taxes');
	assert.equal(yearly.kind, 'yearly');
	assert.equal(yearly.startDate, '2027-02-28');
	assert.equal(phrase(yearly, zone), 'taxes yearly on Feb 28');
	assert.equal(scheduleLabel(yearly, zone), 'yearly on Feb 28');

	const isoStart = parseHabit('rent monthly starting 2027-01-01 at 9am', morning, zone);
	assert.equal(isoStart.name, 'rent');
	assert.equal(isoStart.startDate, '2027-01-01');
	assert.equal(isoStart.times[0], 9 * 60);

	assert.equal(parseHabit('walk on treadmill daily', morning, zone).name, 'walk on treadmill');
	assert.equal(parseHabit('weekly on Tuesday', morning, zone), null);
	assert.equal(parseHabit('monthly on the 1st', morning, zone), null);
	assert.equal(parseHabit('yearly every Feb 28', morning, zone), null);

	const created = Date.parse('2026-01-01T00:00:00-05:00');
	const wHabit = { id: 'w', ...weekly, createdAt: created, updatedAt: created, enabled: true };
	const mon = dayStart(Date.parse('2026-11-16T10:00:00-05:00'), zone);
	const tue = dayStart(Date.parse('2026-11-17T10:00:00-05:00'), zone);
	const wed = dayStart(Date.parse('2026-11-18T10:00:00-05:00'), zone);
	const nextTue = dayStart(Date.parse('2026-11-24T10:00:00-05:00'), zone);
	assert.deepEqual(slotsOnDay(wHabit, mon, zone), []);
	assert.deepEqual(slotsOnDay(wHabit, tue, zone), [tue]);
	assert.deepEqual(slotsOnDay(wHabit, wed, zone), []);
	assert.deepEqual(slotsOnDay(wHabit, nextTue, zone), [nextTue]);

	// Changing startDate in edit mode shifts weekly day to Thursday (2026-11-19)
	const editedW = applyEdit(wHabit, { name: 'trash', kind: 'weekly', everyMinutes: 0, times: [9 * 60], startDate: '2026-11-19' }, created + 50);
	const thu = dayStart(Date.parse('2026-11-19T10:00:00-05:00'), zone);
	assert.equal(scheduleLabel(editedW, zone), 'weekly on Thursday at 9am');
	assert.deepEqual(slotsOnDay(editedW, tue, zone), []);
	assert.deepEqual(slotsOnDay(editedW, thu, zone), [thu]);

	// Monthly on the 1st + month-end clamping (31st -> Feb 28 / Apr 30)
	const mHabit = { id: 'm', name: 'rent', kind: 'monthly', everyMinutes: 0, times: [9 * 60], startDate: '2026-01-01', createdAt: created, enabled: true };
	const dec1 = dayStart(Date.parse('2026-12-01T10:00:00-05:00'), zone);
	const dec2 = dayStart(Date.parse('2026-12-02T10:00:00-05:00'), zone);
	assert.deepEqual(slotsOnDay(mHabit, dec1, zone), [dec1]);
	assert.deepEqual(slotsOnDay(mHabit, dec2, zone), []);
	const mEnd = { ...mHabit, id: 'me', startDate: '2026-01-31' };
	const feb28 = dayStart(Date.parse('2026-02-28T10:00:00-05:00'), zone);
	const apr30 = dayStart(Date.parse('2026-04-30T10:00:00-04:00'), zone);
	assert.deepEqual(slotsOnDay(mEnd, feb28, zone), [feb28]);
	assert.deepEqual(slotsOnDay(mEnd, apr30, zone), [apr30]);

	// Yearly every Feb 28
	const yHabit = { id: 'y', name: 'taxes', kind: 'yearly', everyMinutes: 0, times: [10 * 60], startDate: '2026-02-28', createdAt: created, enabled: true };
	const feb28_2027 = dayStart(Date.parse('2027-02-28T10:00:00-05:00'), zone);
	const feb27_2027 = dayStart(Date.parse('2027-02-27T10:00:00-05:00'), zone);
	assert.deepEqual(slotsOnDay(yHabit, feb28_2027, zone), [feb28_2027]);
	assert.deepEqual(slotsOnDay(yHabit, feb27_2027, zone), []);

	// nextReminderAt jumps directly across weeks, months, and years
	const sunNoon = Date.parse('2026-11-15T12:00:00-05:00');
	assert.equal(nextReminderAt([wHabit], [], sunNoon, zone), Date.parse('2026-11-17T08:00:00-05:00'));
	assert.equal(nextReminderAt([mHabit], [], sunNoon, zone), Date.parse('2026-12-01T09:00:00-05:00'));
	assert.equal(nextReminderAt([yHabit], [], sunNoon, zone), Date.parse('2027-02-28T10:00:00-05:00'));

	// Natural recurring phrasing (every month, once a month, each week, every 1 year)
	const filter = parseHabit('Change furnace filter every month', morning, zone);
	assert.equal(filter.name, 'Change furnace filter');
	assert.equal(filter.kind, 'monthly');
	assert.equal(filter.startDate, '2026-11-15');
	assert.equal(parseHabit('Change furnace filter once a month', morning, zone).kind, 'monthly');
	assert.equal(parseHabit('Change furnace filter every 1 month', morning, zone).kind, 'monthly');
	assert.equal(parseHabit('Clean desk each week', morning, zone).kind, 'weekly');
	assert.equal(parseHabit('Renew license once a year', morning, zone).kind, 'yearly');
});

test('home habits pane submits habits instead of todos', async () => {
	const fs = await import('node:fs');
	const app = fs.readFileSync(new URL('../public/web/app.js', import.meta.url), 'utf8');
	assert.match(app, /state\.tab === 'habits' \|\| \(state\.tab === 'home' && state\.homePane === 1\)/);
});
