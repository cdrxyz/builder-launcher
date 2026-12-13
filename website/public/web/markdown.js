const HR_LINE = /^\s*(?:([-*_])\s*){3,}$/;
const FENCE_OPEN = /^\s*```([a-zA-Z0-9_.+-]*)\s*$/;
const FENCE_CLOSE = /^\s*```\s*$/;
const TABLE_DELIM_CELL = /^:?-{1,}:?$/;

export function renderMarkdown(src, depth = 0) {
	const raw = String(src || '').replace(/\r\n?/g, '\n');
	const lines = raw.split('\n');
	const out = [];
	let listTag = null;
	let listItems = null;
	const flushList = () => {
		if (listTag && listItems) {
			out.push(`<${listTag}>${listItems.join('')}</${listTag}>`);
			listTag = null;
			listItems = null;
		}
	};

	let i = 0;
	while (i < lines.length) {
		const line = lines[i];

		// Fenced code blocks
		if (FENCE_OPEN.test(line)) {
			flushList();
			const codeLines = [];
			i += 1;
			while (i < lines.length && !FENCE_CLOSE.test(lines[i])) {
				codeLines.push(lines[i]);
				i += 1;
			}
			if (i < lines.length && FENCE_CLOSE.test(lines[i])) i += 1;
			out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
			continue;
		}

		// Blockquotes
		if (/^>\s?/.test(line)) {
			flushList();
			const quoteLines = [];
			while (i < lines.length && /^>\s?/.test(lines[i])) {
				quoteLines.push(lines[i].replace(/^>\s?/, ''));
				i += 1;
			}
			const inner = depth < 5
				? renderMarkdown(quoteLines.join('\n'), depth + 1)
				: quoteLines.map((q) => (q.trim() ? `<p>${inline(q)}</p>` : '')).join('\n');
			out.push(`<blockquote>${inner}</blockquote>`);
			continue;
		}

		// GFM pipe tables
		if (i + 1 < lines.length && isTableStart(line, lines[i + 1])) {
			flushList();
			const headers = splitTableRow(line);
			const aligns = parseTableAligns(lines[i + 1]);
			i += 2;
			const bodyRows = [];
			while (i < lines.length && isTableBodyRow(lines[i])) {
				bodyRows.push(splitTableRow(lines[i]));
				i += 1;
			}
			const th = headers
				.map((cell, idx) => `<th${alignAttr(aligns[idx])}>${inline(cell)}</th>`)
				.join('');
			const trs = bodyRows
				.map((cells) => {
					const tds = headers
						.map((_, idx) => `<td${alignAttr(aligns[idx])}>${inline(cells[idx] ?? '')}</td>`)
						.join('');
					return `<tr>${tds}</tr>`;
				})
				.join('');
			out.push(`<table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`);
			continue;
		}

		// Horizontal rules (check before unordered lists so `* * *` / `- - -` becomes <hr>)
		if (HR_LINE.test(line) && isSingleHrChar(line)) {
			flushList();
			out.push('<hr>');
			i += 1;
			continue;
		}

		// Unordered lists
		const ulItem = line.match(/^[-*]\s+(.*)$/);
		if (ulItem) {
			if (listTag !== 'ul') {
				flushList();
				listTag = 'ul';
				listItems = [];
			}
			listItems.push(`<li>${inline(ulItem[1])}</li>`);
			i += 1;
			continue;
		}

		// Ordered lists
		const olItem = line.match(/^\d+\.\s+(.*)$/);
		if (olItem) {
			if (listTag !== 'ol') {
				flushList();
				listTag = 'ol';
				listItems = [];
			}
			listItems.push(`<li>${inline(olItem[1])}</li>`);
			i += 1;
			continue;
		}

		flushList();

		if (!line.trim()) {
			out.push('');
			i += 1;
			continue;
		}

		// Headings H1-H6
		const h = line.match(/^(#{1,6})\s+(.*)$/);
		if (h) {
			const n = h[1].length;
			out.push(`<h${n}>${inline(h[2])}</h${n}>`);
			i += 1;
			continue;
		}

		out.push(`<p>${inline(line)}</p>`);
		i += 1;
	}

	flushList();
	return out.join('\n');
}

function isSingleHrChar(line) {
	const chars = line.replace(/\s+/g, '');
	if (chars.length < 3) return false;
	return chars.split('').every((ch) => ch === chars[0] && (ch === '-' || ch === '*' || ch === '_'));
}

function splitTableRow(line) {
	let trimmed = line.trim();
	if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
	if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
	const cells = [];
	let current = '';
	for (let i = 0; i < trimmed.length; i += 1) {
		if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
			current += '|';
			i += 1;
		} else if (trimmed[i] === '|') {
			cells.push(current.trim());
			current = '';
		} else {
			current += trimmed[i];
		}
	}
	cells.push(current.trim());
	return cells;
}

function isTableStart(headerLine, delimLine) {
	if (!headerLine.includes('|') || !delimLine.includes('|')) return false;
	const headers = splitTableRow(headerLine);
	const delims = splitTableRow(delimLine);
	if (!headers.length || headers.length !== delims.length) return false;
	return delims.every((cell) => TABLE_DELIM_CELL.test(cell));
}

function isTableBodyRow(line) {
	const trimmed = line.trim();
	if (!trimmed || !trimmed.includes('|')) return false;
	if (FENCE_OPEN.test(line) || /^>\s?/.test(line) || /^(#{1,6})\s+/.test(line)) return false;
	return true;
}

function parseTableAligns(delimLine) {
	return splitTableRow(delimLine).map((cell) => {
		const left = cell.startsWith(':');
		const right = cell.endsWith(':');
		if (left && right) return 'center';
		if (right) return 'right';
		if (left) return 'left';
		return '';
	});
}

function alignAttr(align) {
	return align ? ` style="text-align:${align}"` : '';
}

function inline(raw) {
	const text = String(raw || '');
	const mark = '\u0000';
	let pad = mark;
	while (text.includes(pad)) pad += mark;
	const openMark = `${pad}\u0001`;
	const closeMark = `\u0002${pad}`;
	const token = (kind, idx) => `${openMark}${kind}${idx}${closeMark}`;

	// 1. Extract and protect inline code spans BEFORE any link/bold/italic parsing
	const codeTokens = [];
	const withCode = text.replace(/`([^`]+)`/g, (_, code) => {
		const idx = codeTokens.push(`<code>${escapeHtml(code)}</code>`) - 1;
		return token('C', idx);
	});

	// 2. Extract safe links [label](url); unsafe schemes stay as plain text to be escaped
	const linkTokens = [];
	const withLinks = withCode.replace(/\[([^\[\]]+)\]\(([^()\s]+)\)/g, (full, label, url) => {
		if (!isSafeUrl(url)) return full;
		const safeLabel = formatEmphasis(escapeHtml(label));
		const idx = linkTokens.push(`<a href="${escapeAttr(url.trim())}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`) - 1;
		return token('L', idx);
	});

	// 3. Escape all remaining raw HTML, then apply bold & italic
	let html = formatEmphasis(escapeHtml(withLinks));

	// 4. Restore link placeholders, then inline code placeholders
	const linkRe = new RegExp(`${openMark}L(\\d+)${closeMark}`, 'g');
	const codeRe = new RegExp(`${openMark}C(\\d+)${closeMark}`, 'g');
	html = html.replace(linkRe, (_, idx) => linkTokens[Number(idx)]);
	html = html.replace(codeRe, (_, idx) => codeTokens[Number(idx)]);
	return html;
}

function formatEmphasis(escaped) {
	return escaped
		.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
		.replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function isSafeUrl(url) {
	const trimmed = String(url || '').trim();
	if (!/^https?:\/\//i.test(trimmed)) return false;
	if (/[\s<>"'`\u0000-\u001f]/.test(trimmed)) return false;
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}

function escapeHtml(value) {
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function escapeAttr(value) {
	return escapeHtml(value)
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
