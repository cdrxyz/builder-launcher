export const UI_THEMES = ['CYBERPUNK', 'PLAIN', 'MATERIAL', 'IOS'];
export const UI_TONES = ['DARK', 'LIGHT'];
export const CLOCK_FACES = ['ANALOG', 'DIGITAL'];
export const HOME_TODO_MIN = 0;
export const HOME_TODO_MAX = 5;
export const HOME_TODO_DEFAULT = 3;

export function normalizeUiTheme(raw) {
	const value = String(raw || '').trim().toUpperCase();
	return UI_THEMES.includes(value) ? value : 'CYBERPUNK';
}

export function normalizeUiTone(raw) {
	const value = String(raw || '').trim().toUpperCase();
	return UI_TONES.includes(value) ? value : 'DARK';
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
	return {
		theme: normalizeUiTheme(s.uiTheme),
		tone: normalizeUiTone(s.uiTone),
		accentHex: normalizeAccentHex(s.accentHex),
		clockFace: normalizeClockFace(s.clockFace),
		homeTodoCount: clampHomeTodoCount(s.homeTodoCount),
	};
}
