export const UI_THEMES = ['CYBERPUNK', 'PLAIN', 'MATERIAL', 'IOS'];
export const UI_TONES = ['DARK', 'LIGHT'];
export const CLOCK_FACES = ['ANALOG', 'DIGITAL'];
export const HOME_TODO_MIN = 0;
export const HOME_TODO_MAX = 5;
export const HOME_TODO_DEFAULT = 3;

export const THEME_DESCRIPTIONS = {
	CYBERPUNK: 'Terminal UI. Monospace, green on black.',
	PLAIN: 'Minimal OS (Minimal Phone 2). Peek widget, 24-dot activity bar, coral accent.',
	MATERIAL: 'Android Material 3. Tonal cards, pill search, segmented buttons.',
	IOS: 'Apple iOS. Large titles, inset grouped cards, segmented controls.',
};

export function normalizeUiTheme(raw) {
	const value = String(raw || '').trim().toUpperCase();
	if (value === 'MINIMAL' || value === 'MINIMAL_OS') return 'PLAIN';
	return UI_THEMES.includes(value) ? value : 'CYBERPUNK';
}

export function normalizeUiTone(raw) {
	const value = String(raw || '').trim().toUpperCase();
	return UI_TONES.includes(value) ? value : 'DARK';
}

export function defaultToneForTheme(theme) {
	const normalized = normalizeUiTheme(theme);
	return normalized === 'MATERIAL' || normalized === 'IOS' ? 'LIGHT' : 'DARK';
}

export function defaultAccentForTheme(theme, tone = defaultToneForTheme(theme)) {
	const t = normalizeUiTheme(theme);
	const light = normalizeUiTone(tone) === 'LIGHT';
	if (t === 'PLAIN') return light ? '#E04828' : '#F05232';
	if (t === 'MATERIAL') return light ? '#6750A4' : '#D0BCFF';
	if (t === 'IOS') return light ? '#007AFF' : '#0A84FF';
	return light ? '#008C28' : '#B7C9A8';
}

export function themeMetaColor(theme, tone = defaultToneForTheme(theme)) {
	const t = normalizeUiTheme(theme);
	const light = normalizeUiTone(tone) === 'LIGHT';
	if (t === 'PLAIN') return light ? '#faf9f6' : '#000000';
	if (t === 'MATERIAL') return light ? '#fef7ff' : '#141218';
	if (t === 'IOS') return light ? '#f2f2f7' : '#000000';
	return light ? '#f4f1e8' : '#0b0b0b';
}

export function normalizeClockFace(raw) {
	const value = String(raw || '').trim().toUpperCase();
	return CLOCK_FACES.includes(value) ? value : 'ANALOG';
}

export function normalizeAccentHex(raw) {
	const trimmed = String(raw || '').trim();
	if (!trimmed) return '';
	const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
	return /^#[0-9a-fA-F]{6}$/.test(withHash) ? withHash.toUpperCase() : '';
}

export function clampHomeTodoCount(raw) {
	if (raw == null || raw === '') return HOME_TODO_DEFAULT;
	const n = Number(raw);
	if (!Number.isFinite(n)) return HOME_TODO_DEFAULT;
	return Math.min(HOME_TODO_MAX, Math.max(HOME_TODO_MIN, Math.round(n)));
}

export function resolveThemeSettings(settings) {
	const s = settings || {};
	const theme = normalizeUiTheme(s.uiTheme);
	const tone = s.uiTone != null && String(s.uiTone).trim() !== ''
		? normalizeUiTone(s.uiTone)
		: defaultToneForTheme(theme);
	return {
		theme,
		tone,
		accentHex: normalizeAccentHex(s.accentHex),
		clockFace: normalizeClockFace(s.clockFace),
		homeTodoCount: clampHomeTodoCount(s.homeTodoCount),
	};
}

export function dayActivityDots(currentHour = new Date().getHours()) {
	const capped = Math.max(0, Math.min(23, Math.floor(Number(currentHour) || 0)));
	return Array.from({ length: 24 }, (_, hour) => (
		hour < capped ? 'done' : hour === capped ? 'accent' : 'idle'
	));
}
