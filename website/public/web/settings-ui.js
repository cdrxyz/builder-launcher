import { apiFetch, applyPasswordManagerAttrs, canSubmitSignupCode } from './account.js';
import {
	WEB_PROVIDERS,
	accessLabel,
	defaultModelOf,
	effectiveProvider,
	filterHermesModelGroups,
	hermesApiBaseFromWeb,
	hermesModelDisplayLabel,
	hermesResolvedUrls,
	parseHermesModelsCatalog,
	providerLabel,
	providerNeedsBaseUrl,
} from './ai.js';
import { button, field, section } from './dom-ui.js';
import { credentialsReady } from './s3.js';
import {
	CLOCK_FACES,
	HOME_TODO_MAX,
	HOME_TODO_MIN,
	THEME_DESCRIPTIONS,
	UI_THEMES,
	UI_TONES,
	defaultToneForTheme,
	normalizeAccentHex,
	resolveThemeSettings,
} from './theme.js';
import { videoResolverQuery } from './video-ui.js';
import { sponsorBlockEnabled } from './videos.js';

export async function probeHermesAccess({ webUrl = '', apiBase = '', apiKey = '', token = '', fetchFn = null } = {}) {
	const cleanWeb = String(webUrl || '').trim();
	const cleanApi = String(apiBase || '').trim();
	if (!cleanWeb && !cleanApi) {
		return { ok: false, status: 0, mode: 'none', message: 'Enter a Hermes Web UI or API URL first.' };
	}
	const headers = { 'content-type': 'application/json', accept: 'application/json' };
	const payload = JSON.stringify({
		webUrl: cleanWeb,
		apiBase: cleanApi,
		apiKey: String(apiKey || '').trim(),
	});
	try {
		const res = fetchFn
			? await fetchFn('/api/ai/hermes/probe', {
					method: 'POST',
					credentials: 'same-origin',
					headers: token ? { ...headers, authorization: `Bearer ${token}` } : headers,
					body: payload,
				})
			: await apiFetch('/api/ai/hermes/probe', {
					method: 'POST',
					headers,
					token,
					body: payload,
					timeout: 20_000,
				});
		const data = await res.json().catch(() => ({}));
		if (res.status === 401) {
			return {
				ok: false,
				status: 401,
				mode: 'auth',
				message: 'Sign in to a Builder account to probe Hermes via the Worker (or connect directly on Android/Omarchy).',
			};
		}
		const message = String(data.message || data.error || (res.ok ? 'Hermes reachable.' : `HTTP ${res.status}`));
		return {
			ok: Boolean(res.ok && data.ok),
			status: Number(data.status ?? res.status) || 0,
			mode: String(data.mode || ''),
			webUrl: String(data.webUrl || cleanWeb),
			apiBase: String(data.apiBase || cleanApi),
			message,
		};
	} catch (err) {
		return {
			ok: false,
			status: 0,
			mode: 'network',
			message: err?.message || 'Could not reach the probe endpoint.',
		};
	}
}

export async function fetchHermesModels({ webUrl = '', apiBase = '', apiKey = '', token = '', fetchFn = fetch } = {}) {
	const cleanWeb = String(webUrl || '').trim();
	const cleanApi = String(apiBase || '').trim();
	if (!cleanWeb && !cleanApi) {
		return { ok: false, defaultModel: '', activeProvider: '', groups: [], message: 'Enter a Hermes Web UI or API URL first.' };
	}
	const headers = { 'content-type': 'application/json', accept: 'application/json' };
	if (token) headers.authorization = `Bearer ${token}`;
	try {
		const res = await fetchFn('/api/ai/hermes/models', {
			method: 'POST',
			credentials: 'same-origin',
			headers,
			body: JSON.stringify({
				webUrl: cleanWeb,
				apiBase: cleanApi,
				apiKey: String(apiKey || '').trim(),
			}),
		});
		const data = await res.json().catch(() => ({}));
		if (res.status === 401) {
			return {
				ok: false,
				defaultModel: '',
				activeProvider: '',
				groups: [],
				message: 'Sign in to a Builder account to load models via the Worker.',
			};
		}
		if (!res.ok || !data.ok) {
			return {
				ok: false,
				defaultModel: '',
				activeProvider: '',
				groups: [],
				message: String(data.message || data.error || `HTTP ${res.status}`),
			};
		}
		const catalog = parseHermesModelsCatalog(data);
		const total = catalog.groups.reduce((sum, g) => sum + g.models.length, 0);
		return {
			ok: true,
			...catalog,
			message: total ? `${total} models across ${catalog.groups.length} provider${catalog.groups.length === 1 ? '' : 's'}.` : 'No models returned.',
		};
	} catch (err) {
		return {
			ok: false,
			defaultModel: '',
			activeProvider: '',
			groups: [],
			message: err?.message || 'Could not load Hermes models.',
		};
	}
}

export function buildVideoSettingsCard({
	settings = {},
	onSaveResolver,
	onClearResolver,
	onToggleSponsorBlock,
	onStatus,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Videos';

	const sbLabel = document.createElement('label');
	sbLabel.className = 'settings-check';
	const sbInput = document.createElement('input');
	sbInput.type = 'checkbox';
	sbInput.name = 'sponsorBlockEnabled';
	sbInput.id = 'settings-sponsorblock';
	sbInput.checked = sponsorBlockEnabled(settings);
	sbInput.addEventListener('change', () => {
		onToggleSponsorBlock?.(sbInput.checked);
	});
	const sbText = document.createElement('span');
	sbText.textContent = 'Skip sponsors (SponsorBlock)';
	sbLabel.append(sbInput, sbText);

	const form = document.createElement('form');
	form.className = 'settings';
	form.id = 'settings-video-form';
	const current = String(settings.videoResolverUrl || '').trim();
	const resolverField = field(
		'Video resolver URL',
		'videoResolverUrl',
		current,
		'https://pipedapi.kavin.rocks (optional)',
		'url',
	);
	const actions = document.createElement('div');
	actions.className = 'actions';
	const save = document.createElement('button');
	save.type = 'submit';
	save.className = 'primary';
	save.textContent = 'save resolver';
	const clear = button('clear', () => onClearResolver?.(), 'ghost');
	actions.append(save, clear);
	form.append(resolverField, actions);
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		const raw = String(new FormData(form).get('videoResolverUrl') || '').trim();
		const clean = videoResolverQuery(raw);
		if (raw && !clean) {
			onStatus?.('Video resolver URL must start with https://.');
			return;
		}
		onSaveResolver?.(clean);
	});
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = 'Optional Piped API instance (e.g. https://pipedapi.kavin.rocks) used as fallback for YouTube search and video playback.';
	wrap.append(heading, sbLabel, form, hint);
	return wrap;
}

export function buildAppearanceCard({ settings = {}, onUpdateSettings, onSetAccent, onStatus }) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const theme = resolveThemeSettings(settings);
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Appearance & Home';

	const themeRow = document.createElement('div');
	themeRow.className = 'actions';
	themeRow.append(section('theme'));
	for (const id of UI_THEMES) {
		themeRow.append(
			button(
				id.toLowerCase(),
				() => onUpdateSettings?.({ uiTheme: id, uiTone: defaultToneForTheme(id), accentHex: '' }),
				theme.theme === id ? 'primary' : 'ghost',
			),
		);
	}
	const themeDesc = document.createElement('p');
	themeDesc.className = 'hint';
	themeDesc.textContent = THEME_DESCRIPTIONS[theme.theme] || '';

	const toneRow = document.createElement('div');
	toneRow.className = 'actions';
	toneRow.append(section('tone'));
	for (const id of UI_TONES) {
		toneRow.append(
			button(id.toLowerCase(), () => onUpdateSettings?.({ uiTone: id, accentHex: '' }), theme.tone === id ? 'primary' : 'ghost'),
		);
	}

	const accentForm = document.createElement('form');
	accentForm.className = 'clock-inline-form';
	accentForm.id = 'settings-accent-form';
	const accentInput = document.createElement('input');
	accentInput.name = 'accentHex';
	accentInput.type = 'text';
	accentInput.value = theme.accentHex;
	accentInput.placeholder = '#B7C9A8 (optional hex)';
	accentInput.autocomplete = 'off';
	const accentSave = document.createElement('button');
	accentSave.type = 'submit';
	accentSave.className = 'ghost';
	accentSave.textContent = 'set accent';
	accentForm.append(accentInput, accentSave);
	accentForm.addEventListener('submit', (event) => {
		event.preventDefault();
		const raw = accentInput.value.trim();
		const normalized = normalizeAccentHex(raw);
		if (raw && !normalized) {
			onStatus?.('Accent must be a 6-digit hex color like #B7C9A8.');
			return;
		}
		onSetAccent?.(normalized);
	});

	const faceRow = document.createElement('div');
	faceRow.className = 'actions';
	faceRow.append(section('clock face'));
	for (const face of CLOCK_FACES) {
		faceRow.append(
			button(face.toLowerCase(), () => onUpdateSettings?.({ clockFace: face }), theme.clockFace === face ? 'primary' : 'ghost'),
		);
	}

	const countRow = document.createElement('div');
	countRow.className = 'actions';
	countRow.append(section('home tasks'));
	for (let n = HOME_TODO_MIN; n <= HOME_TODO_MAX; n += 1) {
		countRow.append(
			button(String(n), () => onUpdateSettings?.({ homeTodoCount: n }), theme.homeTodoCount === n ? 'primary' : 'ghost'),
		);
	}

	wrap.append(heading, themeRow, themeDesc, toneRow, accentForm, faceRow, countRow);
	return wrap;
}

export function buildBackupCard({ onExportBackup, onImportFile }) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Backup file';
	const actions = document.createElement('div');
	actions.className = 'actions';
	actions.append(
		button('export JSON backup', () => onExportBackup?.(), 'ghost'),
		button('import backup file', () => onImportFile?.(), 'ghost'),
	);
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = 'Download a local JSON snapshot or import a .json / .enc backup file.';
	wrap.append(heading, actions, hint);
	return wrap;
}

export function buildAccountCard({
	account,
	signedIn = false,
	onPromptAccountPassword,
	onPull,
	onSignOut,
	onSubmitAccount,
	onJoinWaitlist,
}) {
	const form = document.createElement('form');
	form.className = 'settings';
	form.id = 'builder-account-form';
	form.method = 'post';
	form.action = '/api/auth/login';
	form.autocomplete = 'on';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = signedIn ? `Signed in as ${account.email}` : 'Builder account (recommended)';
	form.append(heading);
	// The sign-in form stays reachable even while a session looks live: a
	// saved email is not proof the token works, and hiding these fields is
	// how a dead session blocked its own replacement.
	form.append(
		field('Email', 'email', account.email, 'you@example.com', 'email'),
		field('Password', 'password', '', '8+ characters', 'password'),
		field('Code', 'code', '', 'invite code', 'text'),
	);
	onPromptAccountPassword?.(form);
	const actions = document.createElement('div');
	actions.className = 'actions';
	if (signedIn) {
		actions.append(
			button('sync now', () => onPull?.(), 'primary'),
			button('sign out', () => onSignOut?.(), 'ghost'),
		);
	}
	{
		const gate = document.createElement('button');
		gate.className = 'ghost';
		gate.type = 'button';
		const codeInput = form.querySelector('[name="code"]');
		const paintGate = () => {
			const open = canSubmitSignupCode(codeInput?.value);
			gate.textContent = open ? 'create account' : 'join waitlist';
			gate.onclick = () => {
				if (canSubmitSignupCode(codeInput?.value)) {
					const passwordInput = form.querySelector('[name="password"]');
					if (passwordInput) applyPasswordManagerAttrs(passwordInput, 'password', 'password', 'signup');
					onSubmitAccount?.(form, 'signup');
				} else {
					onJoinWaitlist?.(form);
				}
			};
		};
		codeInput?.addEventListener('input', paintGate);
		paintGate();
		const signIn = document.createElement('button');
		signIn.className = 'primary';
		signIn.type = 'submit';
		signIn.name = 'intent';
		signIn.value = 'login';
		signIn.textContent = 'sign in';
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			const passwordInput = form.querySelector('[name="password"]');
			if (passwordInput) applyPasswordManagerAttrs(passwordInput, 'password', 'password', 'login');
			onSubmitAccount?.(form, 'login');
		});
		actions.append(signIn, gate);
	}
	form.append(actions);
	return form;
}

export function buildAutoSyncCard({ autoSync, options = [], onSelectAutoSync }) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Auto-sync';
	const actions = document.createElement('div');
	actions.className = 'actions';
	for (const item of options) {
		actions.append(
			button(item.label, () => onSelectAutoSync?.(item.id), autoSync === item.id ? 'primary' : 'ghost'),
		);
	}
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = autoSync === 'off'
		? 'Off. Use sync now in the account card, or /pull and /push.'
		: autoSync === 'save'
			? 'Pushes shortly after you edit (waiting while typing or reordering). Pulls when you open the app, every 5 minutes while it is open, or when you tap sync now.'
			: `Pushes when dirty, otherwise pulls, every ${autoSync === '5m' ? '5 minutes' : '30 seconds'}.`;
	wrap.append(heading, actions, hint);
	return wrap;
}

export function buildIncludeAiCard({ includeAi = false, onToggleIncludeAi }) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const row = document.createElement('button');
	row.type = 'button';
	row.className = 'row';
	const body = document.createElement('span');
	body.className = 'body';
	body.textContent = includeAi ? '[x] Include AI credentials' : '[ ] Include AI credentials';
	row.append(body);
	row.addEventListener('click', () => onToggleIncludeAi?.(!includeAi));
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = includeAi
		? 'On. The phone includes the current provider API key and OAuth tokens in Builder account sync, S3, and JSON share so this web app can use ?. A key saved below is included on the next sync.'
		: 'Off. API keys and OAuth tokens stay out of uploads from a device with this off. Credentials already in the snapshot are kept so a phone that opted in is not wiped.';
	wrap.append(row, hint);
	return wrap;
}

export function buildAiAccessCard({
	view = {},
	probeStatus = '',
	hermesModels = null,
	hermesModelsLoading = false,
	hermesModelsError = '',
	onSaveAi,
	onClearKey,
	onProbeHermes,
	onFetchHermesModels,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const currentProvider = effectiveProvider(view);
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'AI';
	const status = document.createElement('p');
	status.className = 'hint';
	status.textContent = accessLabel(view);
	const form = document.createElement('form');
	form.className = 'settings';
	form.id = 'settings-ai-form';

	const provLabel = document.createElement('label');
	const provSpan = document.createElement('span');
	provSpan.textContent = 'Provider';
	const provSelect = document.createElement('select');
	provSelect.name = 'provider';
	for (const id of WEB_PROVIDERS) {
		const opt = document.createElement('option');
		opt.value = id;
		opt.textContent = providerLabel(id);
		if (id === currentProvider) opt.selected = true;
		provSelect.append(opt);
	}
	provLabel.append(provSpan, provSelect);

	const modelField = field('Model', 'model', view.model || '', defaultModelOf(currentProvider) || 'model name');
	const modelInput = modelField.querySelector('input');

	let catalog = hermesModels && typeof hermesModels === 'object' ? hermesModels : { defaultModel: '', activeProvider: '', groups: [] };
	let pickerOpen = false;
	let searchQuery = '';
	let loadingModels = Boolean(hermesModelsLoading);
	let modelsHintText = String(hermesModelsError || '');
	let activeOptionIndex = -1;

	const hermesModelWrap = document.createElement('div');
	hermesModelWrap.id = 'hermes-model-picker';
	hermesModelWrap.className = 'hermes-model-picker';

	const hermesModelHeader = document.createElement('div');
	hermesModelHeader.className = 'hermes-model-header';
	const hermesModelTitle = document.createElement('span');
	hermesModelTitle.className = 'hermes-model-label';
	hermesModelTitle.textContent = 'Model';
	const refreshModelsBtn = button('refresh models', () => {
		void loadModels(true);
	}, 'ghost hermes-models-refresh');
	refreshModelsBtn.id = 'hermes-models-refresh';
	hermesModelHeader.append(hermesModelTitle, refreshModelsBtn);

	const modelTrigger = document.createElement('button');
	modelTrigger.type = 'button';
	modelTrigger.id = 'hermes-model-trigger';
	modelTrigger.className = 'hermes-model-trigger';
	modelTrigger.setAttribute('aria-haspopup', 'listbox');
	modelTrigger.setAttribute('aria-expanded', 'false');
	const triggerLabel = document.createElement('span');
	triggerLabel.className = 'hermes-model-trigger-text';
	const triggerCaret = document.createElement('span');
	triggerCaret.className = 'hermes-model-caret';
	triggerCaret.textContent = '▾';
	modelTrigger.append(triggerLabel, triggerCaret);

	const modelDropdown = document.createElement('div');
	modelDropdown.id = 'hermes-model-dropdown';
	modelDropdown.className = 'hermes-model-dropdown hidden';

	const modelSearch = document.createElement('input');
	modelSearch.type = 'search';
	modelSearch.id = 'hermes-model-search';
	modelSearch.className = 'hermes-model-search';
	modelSearch.placeholder = 'Search models or providers…';
	modelSearch.autocomplete = 'off';
	modelSearch.setAttribute('aria-label', 'Search Hermes models');

	const modelList = document.createElement('div');
	modelList.id = 'hermes-model-list';
	modelList.className = 'hermes-model-list';
	modelList.setAttribute('role', 'listbox');

	const modelsStatusEl = document.createElement('p');
	modelsStatusEl.id = 'hermes-models-status';
	modelsStatusEl.className = 'hint';

	modelDropdown.append(modelSearch, modelList);
	hermesModelWrap.append(hermesModelHeader, modelTrigger, modelDropdown, modelsStatusEl);

	const hermesWebField = field(
		'Hermes Web UI URL',
		'hermesWebUrl',
		view.hermesWebUrl || '',
		'https://hermes.example.com',
		'url',
	);
	const hermesWebInput = hermesWebField.querySelector('input');

	const hermesApiField = field(
		'Hermes API Base URL',
		'hermesBaseUrl',
		view.hermesBaseUrl || '',
		'optional · auto-derived (:9119/:8787 → :8642)',
		'url',
	);
	const hermesApiInput = hermesApiField.querySelector('input');

	const hermesDerivedHint = document.createElement('p');
	hermesDerivedHint.id = 'hermes-derived-hint';
	hermesDerivedHint.className = 'hint';

	const baseField = field(
		'Base URL (OpenAI API)',
		'baseUrl',
		currentProvider === 'HERMES' ? '' : (view.hermesBaseUrl || ''),
		'https://example.com/v1',
		'url',
	);

	const probeStatusEl = document.createElement('p');
	probeStatusEl.id = 'hermes-probe-status';
	probeStatusEl.className = 'hint hermes-probe-status';
	probeStatusEl.textContent = probeStatus || '';
	probeStatusEl.classList.toggle('hidden', !probeStatus);

	const getCurrentHermesCreds = () => {
		const keyInput = form.querySelector('input[name="apiKey"]');
		return {
			webUrl: hermesWebInput.value.trim(),
			apiBase: hermesApiInput.value.trim(),
			apiKey: (keyInput?.value || '').trim() || String(view.apiKey || '').trim(),
		};
	};

	const updateTriggerText = () => {
		triggerLabel.textContent = hermesModelDisplayLabel(modelInput.value, catalog);
		modelTrigger.setAttribute('aria-expanded', pickerOpen ? 'true' : 'false');
		triggerCaret.textContent = pickerOpen ? '▴' : '▾';
	};

	const updateModelsStatus = () => {
		refreshModelsBtn.disabled = loadingModels;
		refreshModelsBtn.textContent = loadingModels ? 'loading…' : 'refresh models';
		if (loadingModels) {
			modelsStatusEl.textContent = 'Loading available models from Hermes…';
			modelsStatusEl.classList.remove('hidden');
		} else if (modelsHintText) {
			modelsStatusEl.textContent = modelsHintText;
			modelsStatusEl.classList.remove('hidden');
		} else {
			modelsStatusEl.textContent = '';
			modelsStatusEl.classList.add('hidden');
		}
	};

	const selectHermesModel = (nextValue) => {
		modelInput.value = String(nextValue || '').trim();
		pickerOpen = false;
		modelDropdown.classList.add('hidden');
		updateTriggerText();
	};

	const renderModelList = () => {
		modelList.innerHTML = '';
		const filteredGroups = filterHermesModelGroups(catalog?.groups || [], searchQuery);
		const currentVal = String(modelInput.value || '').trim();
		const q = searchQuery.trim();
		const optionButtons = [];

		const appendOption = ({ value, title, sub = '', selected = false, custom = false }) => {
			const optBtn = document.createElement('button');
			optBtn.type = 'button';
			optBtn.className = `hermes-model-option${selected ? ' selected' : ''}${custom ? ' custom' : ''}`;
			optBtn.setAttribute('role', 'option');
			optBtn.setAttribute('aria-selected', selected ? 'true' : 'false');
			optBtn.dataset.value = value;
			const titleSpan = document.createElement('span');
			titleSpan.className = 'hermes-model-option-name';
			titleSpan.textContent = title;
			optBtn.append(titleSpan);
			if (sub) {
				const subSpan = document.createElement('span');
				subSpan.className = 'hermes-model-option-id';
				subSpan.textContent = sub;
				optBtn.append(subSpan);
			}
			optBtn.addEventListener('click', () => selectHermesModel(value));
			optionButtons.push(optBtn);
			return optBtn;
		};

		if (!q || 'default server default'.includes(q.toLowerCase())) {
			const defLabel = catalog?.defaultModel ? `Server default (${catalog.defaultModel})` : 'Server default';
			modelList.append(
				appendOption({
					value: '',
					title: defLabel,
					sub: 'default',
					selected: !currentVal || currentVal.toLowerCase() === 'default',
				}),
			);
		}

		let exactMatch = false;
		for (const group of filteredGroups) {
			const groupEl = document.createElement('div');
			groupEl.className = 'hermes-model-group';
			const groupHeader = document.createElement('div');
			groupHeader.className = 'hermes-model-group-label';
			groupHeader.textContent = group.name;
			groupEl.append(groupHeader);
			for (const item of group.models) {
				if (q && (item.bareId.toLowerCase() === q.toLowerCase() || item.value.toLowerCase() === q.toLowerCase())) {
					exactMatch = true;
				}
				const isSelected =
					Boolean(currentVal) &&
					(currentVal === item.value ||
						currentVal === item.id ||
						currentVal === item.bareId);
				groupEl.append(
					appendOption({
						value: item.value,
						title: item.name,
						sub: item.bareId !== item.name ? item.bareId : '',
						selected: isSelected,
					}),
				);
			}
			modelList.append(groupEl);
		}

		if (q && !exactMatch) {
			modelList.append(
				appendOption({
					value: q,
					title: `Use custom model “${q}”`,
					sub: 'custom',
					selected: currentVal === q,
					custom: true,
				}),
			);
		}

		if (!optionButtons.length) {
			const none = document.createElement('p');
			none.className = 'hint hermes-model-empty';
			none.textContent = loadingModels
				? 'Loading models…'
				: 'No matching models. Type a custom model ID to use it.';
			modelList.append(none);
		}

		activeOptionIndex = -1;
		modelList._optionButtons = optionButtons;
	};

	const loadModels = async (force = false) => {
		if (!onFetchHermesModels) return;
		if (loadingModels) return;
		if (!force && catalog?.groups?.length) return;
		const creds = getCurrentHermesCreds();
		if (!creds.webUrl && !creds.apiBase) {
			modelsHintText = 'Set a Hermes Web UI or API URL to load models.';
			updateModelsStatus();
			return;
		}
		loadingModels = true;
		modelsHintText = '';
		updateModelsStatus();
		renderModelList();
		try {
			const res = await onFetchHermesModels(creds);
			if (res && res.ok) {
				catalog = {
					defaultModel: res.defaultModel || '',
					activeProvider: res.activeProvider || '',
					groups: Array.isArray(res.groups) ? res.groups : [],
				};
				modelsHintText = res.message || '';
			} else if (res) {
				modelsHintText = res.message || 'Could not load models.';
			}
		} finally {
			loadingModels = false;
			updateTriggerText();
			updateModelsStatus();
			renderModelList();
		}
	};

	modelTrigger.addEventListener('click', () => {
		pickerOpen = !pickerOpen;
		modelDropdown.classList.toggle('hidden', !pickerOpen);
		updateTriggerText();
		if (pickerOpen) {
			renderModelList();
			modelSearch.focus?.();
			if (!catalog?.groups?.length && !loadingModels) {
				void loadModels(false);
			}
		}
	});

	modelSearch.addEventListener('input', () => {
		searchQuery = modelSearch.value;
		renderModelList();
	});

	modelSearch.addEventListener('keydown', (event) => {
		const buttons = modelList._optionButtons || [];
		if (event.key === 'Escape') {
			event.preventDefault();
			pickerOpen = false;
			modelDropdown.classList.add('hidden');
			updateTriggerText();
			modelTrigger.focus?.();
			return;
		}
		if (event.key === 'ArrowDown' && buttons.length) {
			event.preventDefault();
			activeOptionIndex = (activeOptionIndex + 1) % buttons.length;
			buttons.forEach((b, idx) => b.classList.toggle('focused', idx === activeOptionIndex));
			buttons[activeOptionIndex]?.scrollIntoView?.({ block: 'nearest' });
			return;
		}
		if (event.key === 'ArrowUp' && buttons.length) {
			event.preventDefault();
			activeOptionIndex = (activeOptionIndex - 1 + buttons.length) % buttons.length;
			buttons.forEach((b, idx) => b.classList.toggle('focused', idx === activeOptionIndex));
			buttons[activeOptionIndex]?.scrollIntoView?.({ block: 'nearest' });
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			if (activeOptionIndex >= 0 && buttons[activeOptionIndex]) {
				selectHermesModel(buttons[activeOptionIndex].dataset.value || '');
			} else if (buttons.length === 1) {
				selectHermesModel(buttons[0].dataset.value || '');
			} else if (searchQuery.trim()) {
				selectHermesModel(searchQuery.trim());
			}
		}
	});

	const probeBtn = button('Test Hermes access', async () => {
		const { webUrl, apiBase, apiKey } = getCurrentHermesCreds();
		probeBtn.disabled = true;
		probeStatusEl.classList.remove('hidden');
		probeStatusEl.classList.remove('up', 'down');
		probeStatusEl.textContent = 'Testing Hermes access…';
		try {
			const res = await onProbeHermes?.({ webUrl, apiBase, apiKey });
			if (res) {
				probeStatusEl.textContent = res.message || (res.ok ? 'Hermes reachable.' : 'Probe failed.');
				probeStatusEl.classList.toggle('up', Boolean(res.ok));
				probeStatusEl.classList.toggle('down', !res.ok);
				if (res.ok) {
					void loadModels(true);
				}
			}
		} finally {
			probeBtn.disabled = false;
		}
	}, 'ghost');
	probeBtn.id = 'hermes-probe-btn';

	const updateDerivedHint = () => {
		const isHermes = provSelect.value === 'HERMES';
		if (!isHermes) {
			hermesDerivedHint.classList.add('hidden');
			return;
		}
		const w = hermesWebInput.value.trim();
		const a = hermesApiInput.value.trim();
		if (w && !a) {
			const derived = hermesApiBaseFromWeb(w);
			hermesDerivedHint.textContent = derived ? `API base auto-derived: ${derived}` : '';
			hermesDerivedHint.classList.toggle('hidden', !derived);
		} else {
			const resolved = hermesResolvedUrls({ hermesWebUrl: w, hermesBaseUrl: a });
			if (resolved.webUrl && resolved.apiBase) {
				hermesDerivedHint.textContent = `Web UI: ${resolved.webUrl} · API: ${resolved.apiBase}`;
				hermesDerivedHint.classList.remove('hidden');
			} else {
				hermesDerivedHint.classList.add('hidden');
			}
		}
	};

	const syncBaseVisibility = () => {
		const picked = provSelect.value;
		const isHermes = picked === 'HERMES';
		modelInput.placeholder = defaultModelOf(picked) || 'model name';
		modelField.classList.toggle('hidden', isHermes);
		hermesModelWrap.classList.toggle('hidden', !isHermes);
		hermesWebField.classList.toggle('hidden', !isHermes);
		hermesApiField.classList.toggle('hidden', !isHermes);
		probeBtn.classList.toggle('hidden', !isHermes);
		if (!isHermes) {
			probeStatusEl.classList.add('hidden');
			pickerOpen = false;
			modelDropdown.classList.add('hidden');
		} else {
			updateTriggerText();
			updateModelsStatus();
		}
		baseField.classList.toggle('hidden', isHermes || !providerNeedsBaseUrl(picked));
		updateDerivedHint();
	};
	provSelect.addEventListener('change', syncBaseVisibility);
	hermesWebInput.addEventListener('input', updateDerivedHint);
	hermesApiInput.addEventListener('input', updateDerivedHint);
	syncBaseVisibility();
	updateTriggerText();
	updateModelsStatus();

	form.addEventListener('submit', (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const provider = String(data.get('provider') || currentProvider).trim().toUpperCase();
		const model = String(data.get('model') || '').trim();
		const hermesWebUrl = String(data.get('hermesWebUrl') || '').trim();
		const hermesBaseUrl = String(data.get('hermesBaseUrl') || '').trim();
		const baseUrl = String(data.get('baseUrl') || '').trim();
		const key = String(data.get('apiKey') || '').trim();
		const clearKeyFlag = form.dataset.clearKey === 'true';
		delete form.dataset.clearKey;
		onSaveAi?.({
			provider,
			model,
			hermesWebUrl,
			hermesBaseUrl: provider === 'HERMES' ? hermesBaseUrl : baseUrl,
			key,
			clearKey: clearKeyFlag,
		});
	});

	const keyField = field('API key', 'apiKey', '', 'optional, stays here unless Include AI credentials is on', 'password');
	const actions = document.createElement('div');
	actions.className = 'actions';
	const save = document.createElement('button');
	save.type = 'submit';
	save.className = 'primary';
	save.textContent = 'save AI';
	const clearKey = button('clear key', () => onClearKey?.(), 'ghost');
	actions.append(save, probeBtn, clearKey);
	form.append(provLabel, modelField, hermesModelWrap, hermesWebField, hermesApiField, hermesDerivedHint, baseField, keyField, actions, probeStatusEl);
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = 'Type ? and a question, or /ai. The Worker forwards the key or OAuth token to the provider and does not store it. A home Hermes box on the LAN stays on the phone.';
	wrap.append(heading, status, form, hint);
	return wrap;
}

export function buildWeatherCard({
	settings = {},
	units = 'METRIC',
	weatherQuery = '',
	weatherHits = [],
	onQueryInput,
	onPickPlace,
	onSetUnits,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	const heading = document.createElement('p');
	heading.className = 'hint';
	heading.textContent = 'Weather';
	const loc = field('Weather location', 'weatherPlace', weatherQuery || settings.weatherPlace || '', 'Kitchener');
	const input = loc.querySelector('input');
	input.addEventListener('input', () => onQueryInput?.(input.value));
	const hits = document.createElement('div');
	for (const place of weatherHits) {
		hits.append(button(place.label, () => onPickPlace?.(place), 'row'));
	}
	const unitsRow = document.createElement('div');
	unitsRow.className = 'actions';
	for (const item of ['METRIC', 'IMPERIAL']) {
		unitsRow.append(
			button(item.toLowerCase(), () => onSetUnits?.(item), units === item ? 'primary' : 'ghost'),
		);
	}
	const hint = document.createElement('p');
	hint.className = 'hint';
	hint.textContent = settings.weatherLat
		? `${settings.weatherPlace}. Tap the home mark for the forecast. Units ${units.toLowerCase()}.`
		: 'Type a city and pick a match. No GPS. Open-Meteo.';
	wrap.append(heading, loc, hits, unitsRow, hint);
	return wrap;
}

export function buildS3Card({
	creds = {},
	readyCreds = false,
	signedIn = false,
	onSaveS3,
	onOpenFile,
	onForgetS3,
}) {
	const details = document.createElement('details');
	details.className = 's3-secondary';
	if (readyCreds && !signedIn) details.open = true;
	const summary = document.createElement('summary');
	summary.textContent = 'S3 backup (optional)';
	const form = document.createElement('form');
	form.className = 'settings';
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		const data = new FormData(form);
		const nextCreds = {
			endpoint: String(data.get('endpoint') || '').trim(),
			bucket: String(data.get('bucket') || '').trim(),
			accessKey: String(data.get('accessKey') || '').trim(),
			secretKey: String(data.get('secretKey') || '').trim(),
			encryptionKey: String(data.get('encryptionKey') || ''),
		};
		const ok = credentialsReady(nextCreds.endpoint, nextCreds.bucket, nextCreds.accessKey, nextCreds.secretKey);
		onSaveS3?.(nextCreds, ok);
	});
	form.append(
		field('Endpoint', 'endpoint', creds.endpoint, 'https://….r2.cloudflarestorage.com'),
		field('Bucket', 'bucket', creds.bucket, 'my-bucket'),
		field('Access key', 'accessKey', creds.accessKey, ''),
		field('Secret key', 'secretKey', creds.secretKey, '', 'password'),
		field('Encryption key', 'encryptionKey', creds.encryptionKey, '', 'password'),
	);
	const actions = document.createElement('div');
	actions.className = 'actions';
	const save = document.createElement('button');
	save.className = 'primary';
	save.type = 'submit';
	save.textContent = 'save & pull';
	const fileBtn = button('open file', () => onOpenFile?.(), 'ghost');
	const forget = button('forget S3', () => onForgetS3?.(), 'ghost danger');
	actions.append(save, fileBtn, forget);
	form.append(actions);
	details.append(summary, form);
	return details;
}

export function buildSettingsScreen({ docsUrl, cards = [] }) {
	const wrap = document.createElement('div');
	wrap.className = 'settings';
	wrap.append(...cards);
	const note = document.createElement('p');
	note.className = 'footer-note';
	note.innerHTML = `Preferred: a <strong>builder.cdr.xyz</strong> account. Sign-in merges local data when anonymous or signing back into the same account, and wipes local data when signing out or switching accounts. Opt in below so the phone includes the API key and OAuth tokens for ?. S3 is optional. <a href="${docsUrl}">Manual</a>. Built by <a href="https://cdr.xyz">Cedar Labs</a>.`;
	wrap.append(note);
	return wrap;
}
