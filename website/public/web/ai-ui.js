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

export function buildChatScreen({
	chats = [],
	chatId = null,
	asking = false,
	searchLines = [],
	aiSettings = {},
	draft = '',
	onCopyText,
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
		link.rel = 'noopener';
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
		if (searchLines?.length) wrap.append(buildSearchActivity(searchLines));
		else wrap.append(empty('…'));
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
