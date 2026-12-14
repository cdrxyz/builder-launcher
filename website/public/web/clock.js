export const TIMER_PRESETS_MIN = [1, 5, 10, 15, 25, 30];
export const DEFAULT_TIMER_MS = 5 * 60_000;
export const MAX_TIMER_MS = 24 * 60 * 60_000;

export const DAY_SHORT = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const COMMON_ZONES = [
	{ label: 'UTC', zoneId: 'UTC' },
	{ label: 'New York', zoneId: 'America/New_York' },
	{ label: 'Toronto', zoneId: 'America/Toronto' },
	{ label: 'Chicago', zoneId: 'America/Chicago' },
	{ label: 'Denver', zoneId: 'America/Denver' },
	{ label: 'Los Angeles', zoneId: 'America/Los_Angeles' },
	{ label: 'Vancouver', zoneId: 'America/Vancouver' },
	{ label: 'London', zoneId: 'Europe/London' },
	{ label: 'Paris', zoneId: 'Europe/Paris' },
	{ label: 'Berlin', zoneId: 'Europe/Berlin' },
	{ label: 'Dubai', zoneId: 'Asia/Dubai' },
	{ label: 'Mumbai', zoneId: 'Asia/Kolkata' },
	{ label: 'Singapore', zoneId: 'Asia/Singapore' },
	{ label: 'Hong Kong', zoneId: 'Asia/Hong_Kong' },
	{ label: 'Tokyo', zoneId: 'Asia/Tokyo' },
	{ label: 'Seoul', zoneId: 'Asia/Seoul' },
	{ label: 'Sydney', zoneId: 'Australia/Sydney' },
	{ label: 'Auckland', zoneId: 'Pacific/Auckland' },
];

export function formatTimer(ms) {
	const clamped = Math.max(0, Number(ms) || 0);
	const total = Math.ceil(clamped / 1000);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const pad = (n) => String(n).padStart(2, '0');
	return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function remainingTimerMs(timer, now = Date.now()) {
	const cap = Math.max(0, Number(timer?.durationMs) || 0);
	if (!timer?.running || timer?.endsAt == null) {
		return Math.min(cap, Math.max(0, Number(timer?.remainingMs ?? cap) || 0));
	}
	return Math.min(cap, Math.max(0, Number(timer.endsAt) - now));
}

export function startTimerState(timer, now = Date.now()) {
	const left = Math.max(1, remainingTimerMs(timer, now) || Number(timer?.durationMs) || DEFAULT_TIMER_MS);
	return { ...timer, running: true, endsAt: now + left, remainingMs: left };
}

export function pauseTimerState(timer, now = Date.now()) {
	const left = remainingTimerMs(timer, now);
	return { ...timer, running: false, endsAt: null, remainingMs: left };
}

export function resetTimerState(timer) {
	const dur = Math.max(1000, Number(timer?.durationMs) || DEFAULT_TIMER_MS);
	return { ...timer, running: false, endsAt: null, remainingMs: dur };
}

export function parseTimerInput(raw) {
	const original = String(raw || '').trim();
	if (!original) return null;

	// Try compound h/m/s units first, e.g. "1h 30m tea", "5m", "90s", "2m30s"
	const unitRe = /(\d+)\s*(hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\b/gi;
	const matches = [...original.matchAll(unitRe)];
	if (matches.length) {
		let totalMs = 0;
		for (const m of matches) {
			const n = Number(m[1]);
			const unit = m[2].toLowerCase();
			if (unit.startsWith('h')) totalMs += n * 3_600_000;
			else if (unit.startsWith('m')) totalMs += n * 60_000;
			else totalMs += n * 1000;
		}
		if (totalMs <= 0) return null;
		const clamped = Math.min(MAX_TIMER_MS, Math.max(1000, totalMs));
		const stripped = original
			.replace(unitRe, ' ')
			.replace(/^(?:for|in|a|an)\s+/i, '')
			.replace(/\s+timer$/i, '')
			.replace(/\s+/g, ' ')
			.trim();
		return { durationMs: clamped, label: stripped };
	}

	// Try mm:ss or hh:mm:ss
	const colon = original.match(/(?:^|\s)(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s|$)/);
	if (colon) {
		const a = Number(colon[1]);
		const b = Number(colon[2]);
		const c = colon[3] != null ? Number(colon[3]) : null;
		if (b > 59 || (c != null && c > 59)) return null;
		const totalMs = c != null ? (a * 3600 + b * 60 + c) * 1000 : (a * 60 + b) * 1000;
		if (totalMs <= 0) return null;
		const clamped = Math.min(MAX_TIMER_MS, Math.max(1000, totalMs));
		const stripped = original
			.replace(colon[0], ' ')
			.replace(/^(?:for|in|a|an)\s+/i, '')
			.replace(/\s+timer$/i, '')
			.replace(/\s+/g, ' ')
			.trim();
		return { durationMs: clamped, label: stripped };
	}

	// Plain number = minutes
	const plain = original.match(/^(\d{1,3})(?:\s+(.+))?$/);
	if (plain) {
		const mins = Number(plain[1]);
		if (mins <= 0) return null;
		const clamped = Math.min(MAX_TIMER_MS, mins * 60_000);
		const label = String(plain[2] || '')
			.replace(/\s+timer$/i, '')
			.trim();
		return { durationMs: clamped, label };
	}

	return null;
}

function parseClockTime(raw) {
	const t = String(raw || '').trim().toLowerCase().replace(/\./g, '');
	if (!t) return null;
	const ampm = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)$/);
	if (ampm) {
		let hour = Number(ampm[1]);
		const minute = ampm[2] ? Number(ampm[2]) : 0;
		const pm = ampm[3].startsWith('p');
		if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
		if (hour === 12 && !pm) hour = 0;
		else if (hour !== 12 && pm) hour += 12;
		return { hour, minute };
	}
	const colon = t.match(/^(\d{1,2}):(\d{2})$/);
	if (colon) {
		const hour = Number(colon[1]);
		const minute = Number(colon[2]);
		if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
		return { hour, minute };
	}
	return null;
}

export function extractAlarmDays(raw) {
	let text = String(raw || '');
	const days = new Set();
	const strip = (pattern, list) => {
		const re = new RegExp(pattern, 'gi');
		if (re.test(text)) {
			for (const d of list) days.add(d);
			text = text.replace(re, ' ');
		}
	};
	strip('\\b(?:every\\s+)?weekdays?\\b', [1, 2, 3, 4, 5]);
	strip('\\b(?:every\\s+)?weekends?\\b', [6, 7]);
	strip('\\b(?:every\\s+day|everyday|daily)\\b', [1, 2, 3, 4, 5, 6, 7]);
	const aliases = [
		[1, 'mondays|monday|mon'],
		[2, 'tuesdays|tuesday|tues|tue'],
		[3, 'wednesdays|wednesday|weds|wed'],
		[4, 'thursdays|thursday|thurs|thu'],
		[5, 'fridays|friday|fri'],
		[6, 'saturdays|saturday|sat'],
		[7, 'sundays|sunday|sun'],
	];
	for (const [n, words] of aliases) {
		strip(`\\b(?:every\\s+)?(?:${words})\\b`, [n]);
	}
	text = text.replace(/\bevery\b/gi, ' ').replace(/\s+/g, ' ').trim();
	return { text, days: [...days].sort((a, b) => a - b) };
}

export function parseAlarmInput(raw) {
	const original = String(raw || '').trim();
	if (!original) return null;
	const { text: withoutDays, days } = extractAlarmDays(original);
	const direct = parseClockTime(withoutDays);
	if (direct) return { hour: direct.hour, minute: direct.minute, days, label: '' };
	const re = /(\d{1,2}:\d{2}\s*(?:am|pm|a|p)?|\d{1,2}\s*(?:am|pm|a|p))/gi;
	const hits = [...withoutDays.matchAll(re)];
	for (let i = hits.length - 1; i >= 0; i -= 1) {
		const m = hits[i];
		const parsed = parseClockTime(m[0]);
		if (!parsed) continue;
		const before = withoutDays.slice(0, m.index);
		const after = withoutDays.slice(m.index + m[0].length);
		const label = `${before} ${after}`
			.replace(/\s+/g, ' ')
			.replace(/^(?:at|on|for)\s+/i, '')
			.replace(/\s+(?:at|on|for)$/i, '')
			.trim();
		return { hour: parsed.hour, minute: parsed.minute, days, label };
	}
	return null;
}

export function formatAlarmTime(hour, minute) {
	const h = Number(hour) || 0;
	const m = Number(minute) || 0;
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatAlarmDays(days) {
	const sorted = [...new Set((days || []).map(Number).filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b);
	if (!sorted.length) return 'once';
	if (sorted.length === 7) return 'daily';
	if (sorted.length === 5 && sorted[0] === 1 && sorted[4] === 5) return 'weekdays';
	if (sorted.length === 2 && sorted[0] === 6 && sorted[1] === 7) return 'weekends';
	return sorted.map((d) => DAY_SHORT[d]).join(', ');
}

const validZoneCache = new Map();
const zoneTimeFmtCache = new Map();
const zoneDateFmtCache = new Map();

export function isValidZoneId(zoneId) {
	const id = String(zoneId || '').trim();
	if (!id) return false;
	const cached = validZoneCache.get(id);
	if (cached !== undefined) return cached;
	let ok = false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: id });
		ok = true;
	} catch {
		ok = false;
	}
	if (validZoneCache.size >= 128) validZoneCache.clear();
	validZoneCache.set(id, ok);
	return ok;
}

export function resolveZoneInput(raw) {
	const trimmed = String(raw || '').trim();
	if (!trimmed) return null;
	const lower = trimmed.toLowerCase();
	const common = COMMON_ZONES.find(
		(z) => z.label.toLowerCase() === lower || z.zoneId.toLowerCase() === lower || z.zoneId.toLowerCase().endsWith(`/${lower.replace(/\s+/g, '_')}`),
	);
	if (common) return { label: common.label, zoneId: common.zoneId };
	if (isValidZoneId(trimmed)) {
		const parts = trimmed.split('/');
		const label = parts[parts.length - 1].replace(/_/g, ' ');
		return { label, zoneId: trimmed };
	}
	return null;
}

export function formatZoneTime(zoneId, now = Date.now()) {
	try {
		let fmt = zoneTimeFmtCache.get(zoneId);
		if (!fmt) {
			fmt = new Intl.DateTimeFormat('en-GB', {
				timeZone: zoneId,
				hour: '2-digit',
				minute: '2-digit',
				hour12: false,
			});
			if (zoneTimeFmtCache.size >= 64) zoneTimeFmtCache.clear();
			zoneTimeFmtCache.set(zoneId, fmt);
		}
		return fmt.format(now);
	} catch {
		return '--:--';
	}
}

export function formatZoneDate(zoneId, now = Date.now()) {
	try {
		let fmt = zoneDateFmtCache.get(zoneId);
		if (!fmt) {
			fmt = new Intl.DateTimeFormat('en-US', {
				timeZone: zoneId,
				weekday: 'short',
				month: 'short',
				day: 'numeric',
			});
			if (zoneDateFmtCache.size >= 64) zoneDateFmtCache.clear();
			zoneDateFmtCache.set(zoneId, fmt);
		}
		return fmt.format(now);
	} catch {
		return '';
	}
}

export function sortAlarms(alarms) {
	return (alarms || [])
		.slice()
		.sort((a, b) => (Number(a.hour) || 0) * 60 + (Number(a.minute) || 0) - ((Number(b.hour) || 0) * 60 + (Number(b.minute) || 0)));
}
