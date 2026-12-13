import {
	chatDisplay,
	chatTitle,
	editedLabel,
	effectiveProvider,
	hermesResolvedUrls,
	hermesWebUrlWithPrompt,
	questionFromInput,
	threadsOf,
} from './ai.js';
import { button, empty } from './dom-ui.js';
import { renderMarkdown } from './markdown.js';
import { isHttpUrl } from './media.js';

export function parseSseFrame(frame) {
	const trimmed = String(frame || '').trim();
	if (!trimmed) return null;
	const lines = trimmed.split(/\r?\n/);
	let event = 'message';
	const dataLines = [];
	for (const line of lines) {
		if (line.startsWith('event:')) event = line.slice(6).trim() || 'message';
		else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
	}
	const rawData = dataLines.join('\n');
	let data = null;
	if (rawData) {
		try {
			data = JSON.parse(rawData);
		} catch {
			data = null;
		}
	}
	return { event, data, rawData };
}

export function consumeSseChunk(buffer, chunk = '', flush = false) {
	const combined = `${buffer || ''}${chunk || ''}`;
	const parts = combined.split(/\r?\n\r?\n/);
	const rest = flush ? '' : (parts.pop() || '');
	const events = [];
	for (const part of parts) {
		const parsed = parseSseFrame(part);
		if (parsed) events.push(parsed);
	}
	return { events, rest };
}

export function hermesPromptForChat(draft = '', messages = []) {
	const typed = questionFromInput(draft);
	if (typed) return typed;
	const list = Array.isArray(messages) ? messages : [];
	for (let i = list.length - 1; i >= 0; i -= 1) {
		if (String(list[i]?.role || '').toLowerCase() === 'user') {
			const content = String(list[i]?.content || '').trim();
			if (content) return content;
		}
	}
	return '';
}

export function hermesHandoffHref(aiSettings, draft = '', messages = []) {
	if (effectiveProvider(aiSettings) !== 'HERMES') return '';
	const { webUrl } = hermesResolvedUrls(aiSettings);
	if (!webUrl || !isHttpUrl(webUrl)) return '';
	const prompt = hermesPromptForChat(draft, messages);
	const href = hermesWebUrlWithPrompt(webUrl, prompt);
	return isHttpUrl(href) ? href : '';
}

export function buildSearchActivity(lines) {
	const box = document.createElement('div');
	box.className = 'chat-search';
	for (const line of lines) {
		const row = document.createElement('p');
		row.textContent = line;
		box.append(row);
	}
	return box;
}

function formatDuration(seconds) {
	if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
	if (seconds < 10) return `${seconds.toFixed(1)}s`;
	return `${Math.round(seconds)}s`;
}

export function hermesActivitySummaryText(items = []) {
	const list = Array.isArray(items) ? items : [];
	const tools = list.filter((i) => i.kind === 'tool').length;
	const approvals = list.filter((i) => i.kind === 'approval').length;
	const clarifies = list.filter((i) => i.kind === 'clarify').length;
	const parts = [];
	if (tools) parts.push(`${tools} tool${tools === 1 ? '' : 's'}`);
	if (approvals) parts.push(`${approvals} approval${approvals === 1 ? '' : 's'}`);
	if (clarifies) parts.push(`${clarifies} question${clarifies === 1 ? '' : 's'}`);
	if (!parts.length && list.some((i) => i.kind === 'reasoning')) parts.push('reasoning');
	if (!parts.length && list.some((i) => i.kind === 'interim')) parts.push('notes');
	return parts.join(' · ') || 'activity';
}

function buildHermesActivityRows(items = []) {
	const list = document.createElement('div');
	list.className = 'hermes-activity-list';
	for (const item of items) {
		const row = document.createElement('div');
		row.className = `hermes-activity-item hermes-activity-${item.kind || 'info'}${item.status ? ` status-${item.status}` : ''}`;
		if (item.kind === 'tool') {
			const head = document.createElement('div');
			head.className = 'hermes-activity-head';
			const badge = document.createElement('span');
			badge.className = 'hermes-activity-badge';
			badge.textContent = item.status === 'running' ? '●' : item.status === 'error' ? '!' : '✓';
			const name = document.createElement('span');
			name.className = 'hermes-activity-name';
			name.textContent = item.name || 'tool';
			head.append(badge, name);
			if (item.summary) {
				const arg = document.createElement('code');
				arg.className = 'hermes-activity-arg';
				arg.textContent = item.summary;
				head.append(arg);
			}
			const dur = formatDuration(item.duration);
			if (dur) {
				const durEl = document.createElement('span');
				durEl.className = 'hermes-activity-dur';
				durEl.textContent = dur;
				head.append(durEl);
			}
			row.append(head);
			if (item.preview) {
				const prev = document.createElement('p');
				prev.className = 'hermes-activity-preview';
				prev.textContent = item.preview;
				row.append(prev);
			}
		} else if (item.kind === 'reasoning') {
			const head = document.createElement('div');
			head.className = 'hermes-activity-head';
			const tag = document.createElement('span');
			tag.className = 'hermes-activity-name';
			tag.textContent = 'reasoning';
			head.append(tag);
			row.append(head);
			const body = document.createElement('p');
			body.className = 'hermes-activity-preview';
			const text = String(item.text || '').trim();
			body.textContent = text.length > 260 ? `${text.slice(0, 260).trimEnd()}…` : text;
			row.append(body);
		} else if (item.kind === 'interim') {
			const body = document.createElement('p');
			body.className = 'hermes-activity-interim';
			body.textContent = String(item.text || '').trim();
			row.append(body);
		} else if (item.kind === 'approval' || item.kind === 'clarify') {
			const head = document.createElement('div');
			head.className = 'hermes-activity-head';
			const badge = document.createElement('span');
			badge.className = 'hermes-activity-badge';
			badge.textContent = item.status === 'denied' ? '×' : '✓';
			const label = document.createElement('span');
			label.className = 'hermes-activity-name';
			label.textContent = item.label || (item.kind === 'approval' ? 'approval' : 'reply');
			head.append(badge, label);
			row.append(head);
			if (item.detail) {
				const detail = document.createElement('p');
				detail.className = 'hermes-activity-preview';
				detail.textContent = item.detail;
				row.append(detail);
			}
		}
		list.append(row);
	}
	return list;
}

export function buildHermesActivity({
	items = [],
	pendingApproval = null,
	pendingClarify = null,
	live = false,
	busyAction = false,
	onRespondApproval,
	onRespondClarify,
} = {}) {
	const box = document.createElement('div');
	box.className = `hermes-activity${live ? ' live' : ''}`;

	if (!live && items.length) {
		const details = document.createElement('details');
		details.className = 'hermes-activity-details';
		const summary = document.createElement('summary');
		summary.textContent = `Hermes activity · ${hermesActivitySummaryText(items)}`;
		details.append(summary, buildHermesActivityRows(items));
		box.append(details);
		return box;
	}

	if (items.length) {
		box.append(buildHermesActivityRows(items));
	}

	if (pendingApproval) {
		const card = document.createElement('div');
		card.className = 'hermes-prompt-card hermes-approval-card';
		const title = document.createElement('p');
		title.className = 'hermes-prompt-title';
		title.textContent = 'Approval required';
		card.append(title);
		if (pendingApproval.command) {
			const cmd = document.createElement('code');
			cmd.className = 'hermes-prompt-command';
			cmd.textContent = pendingApproval.command;
			card.append(cmd);
		}
		if (pendingApproval.description) {
			const desc = document.createElement('p');
			desc.className = 'hermes-prompt-desc';
			desc.textContent = pendingApproval.description;
			card.append(desc);
		}
		const actions = document.createElement('div');
		actions.className = 'actions hermes-prompt-actions';
		const choices = [
			{ id: 'once', label: 'allow once', cls: 'primary' },
			{ id: 'session', label: 'allow session', cls: 'ghost' },
			{ id: 'always', label: 'always', cls: 'ghost' },
			{ id: 'deny', label: 'deny', cls: 'ghost danger' },
		];
		for (const choice of choices) {
			const btn = button(choice.label, () => onRespondApproval?.(choice.id), choice.cls);
			btn.disabled = Boolean(busyAction);
			btn.dataset.choice = choice.id;
			actions.append(btn);
		}
		card.append(actions);
		box.append(card);
	}

	if (pendingClarify) {
		const card = document.createElement('div');
		card.className = 'hermes-prompt-card hermes-clarify-card';
		const title = document.createElement('p');
		title.className = 'hermes-prompt-title';
		title.textContent = 'Hermes asks';
		const q = document.createElement('p');
		q.className = 'hermes-prompt-desc';
		q.textContent = pendingClarify.question || 'Hermes needs clarification to continue.';
		card.append(title, q);
		if (Array.isArray(pendingClarify.choices) && pendingClarify.choices.length) {
			const choicesRow = document.createElement('div');
			choicesRow.className = 'actions hermes-prompt-actions';
			for (const choiceText of pendingClarify.choices) {
				const btn = button(choiceText, () => onRespondClarify?.(choiceText), 'ghost');
				btn.disabled = Boolean(busyAction);
				choicesRow.append(btn);
			}
			card.append(choicesRow);
		}
		const form = document.createElement('form');
		form.className = 'hermes-clarify-form';
		const input = document.createElement('input');
		input.type = 'text';
		input.placeholder = 'Reply to Hermes…';
		input.disabled = Boolean(busyAction);
		const sendBtn = document.createElement('button');
		sendBtn.type = 'submit';
		sendBtn.className = 'primary';
		sendBtn.textContent = 'reply';
		sendBtn.disabled = Boolean(busyAction);
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			const val = input.value.trim();
			if (!val) return;
			onRespondClarify?.(val);
		});
		form.append(input, sendBtn);
		card.append(form);
		box.append(card);
	}

	return box;
}

export function buildChatScreen({
	chats = [],
	chatId = null,
	asking = false,
	streamDraft = '',
	searchLines = [],
	hermesActivity = [],
	pendingApproval = null,
	pendingClarify = null,
	hermesActionBusy = false,
	aiSettings = {},
	draft = '',
	onCopyText,
	onRespondApproval,
	onRespondClarify,
}) {
	const wrap = document.createElement('div');
	wrap.className = 'chat-log';
	const thread = (chats || []).find((row) => row.id === chatId);
	const messages = thread?.messages || [];

	const hermesHref = hermesHandoffHref(aiSettings, draft, messages);
	if (hermesHref && isHttpUrl(hermesHref)) {
		const bar = document.createElement('div');
		bar.className = 'actions hermes-handoff-bar';
		const link = document.createElement('a');
		link.id = 'hermes-open-link';
		link.className = 'ghost hermes-handoff';
		link.href = hermesHref;
		link.target = '_blank';
		link.rel = 'noopener noreferrer';
		link.textContent = 'Open in Hermes';
		bar.append(link);
		wrap.append(bar);
	}

	if (!messages.length && !asking) wrap.append(empty('Ask a question.'));
	for (const msg of messages) {
		const role = String(msg.role).toLowerCase();
		if (role === 'user') {
			const row = document.createElement('div');
			row.className = 'chat-msg chat-msg-user';
			const p = document.createElement('p');
			p.className = 'chat-user';
			p.textContent = msg.content;
			p.title = 'tap to copy';
			p.tabIndex = 0;
			p.addEventListener('click', () => {
				if (typeof window !== 'undefined' && window.getSelection?.()?.toString()) return;
				onCopyText?.(msg.content);
			});
			p.addEventListener('keydown', (event) => {
				if (event.target !== p) return;
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					onCopyText?.(msg.content);
				}
			});
			const copyBtn = button('copy', (event) => {
				event.stopPropagation();
				onCopyText?.(msg.content);
			}, 'ghost chat-copy');
			copyBtn.setAttribute('aria-label', 'Copy message');
			row.append(p, copyBtn);
			wrap.append(row);
		} else if (role !== 'notice') {
			if (Array.isArray(msg.activity) && msg.activity.length) {
				wrap.append(buildHermesActivity({ items: msg.activity, live: false }));
			}
			const row = document.createElement('div');
			row.className = 'chat-msg chat-msg-assistant';
			const body = document.createElement('div');
			body.className = 'chat-assistant';
			body.innerHTML = renderMarkdown(chatDisplay(msg.content));
			body.title = 'tap to copy';
			body.tabIndex = 0;
			body.addEventListener('click', (event) => {
				if (event.target?.closest?.('a, button')) return;
				if (typeof window !== 'undefined' && window.getSelection?.()?.toString()) return;
				onCopyText?.(msg.content);
			});
			body.addEventListener('keydown', (event) => {
				if (event.target !== body) return;
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					onCopyText?.(msg.content);
				}
			});
			const copyBtn = button('copy', (event) => {
				event.stopPropagation();
				onCopyText?.(msg.content);
			}, 'ghost chat-copy');
			copyBtn.setAttribute('aria-label', 'Copy reply');
			row.append(body, copyBtn);
			wrap.append(row);
		}
	}
	if (asking) {
		const hasHermesLive = Boolean(hermesActivity?.length || pendingApproval || pendingClarify);
		if (hasHermesLive) {
			wrap.append(
				buildHermesActivity({
					items: hermesActivity,
					pendingApproval,
					pendingClarify,
					live: true,
					busyAction: hermesActionBusy,
					onRespondApproval,
					onRespondClarify,
				}),
			);
		}
		if (searchLines?.length) wrap.append(buildSearchActivity(searchLines));
		if (streamDraft) {
			const row = document.createElement('div');
			row.className = 'chat-msg chat-msg-assistant chat-msg-streaming';
			const body = document.createElement('div');
			body.className = 'chat-assistant';
			body.innerHTML = renderMarkdown(chatDisplay(streamDraft));
			row.append(body);
			wrap.append(row);
		} else if (!hasHermesLive && !searchLines?.length) {
			wrap.append(empty('…'));
		}
	}
	return wrap;
}

export function buildChatHistoryScreen({ chats = [], onOpenChat, onDeleteChat }) {
	const wrap = document.createElement('div');
	const rows = threadsOf(chats);
	if (!rows.length) {
		wrap.append(empty('No conversations yet.'));
		return wrap;
	}
	for (const row of rows) {
		const line = document.createElement('div');
		line.className = 'row';
		const body = document.createElement('button');
		body.type = 'button';
		body.className = 'body chat-open';
		const titleEl = document.createElement('span');
		titleEl.textContent = chatTitle(row.messages);
		const when = document.createElement('span');
		when.className = 'sub';
		when.textContent = editedLabel(row.updatedAt || row.createdAt);
		body.append(titleEl, when);
		body.addEventListener('click', () => onOpenChat?.(row.id));
		const del = button('×', () => onDeleteChat?.(row.id), 'ghost danger');
		del.setAttribute('aria-label', 'delete chat');
		line.append(body, del);
		wrap.append(line);
	}
	return wrap;
}
