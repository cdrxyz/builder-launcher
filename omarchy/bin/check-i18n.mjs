#!/usr/bin/env node
// Verifies Omarchy i18n catalogs (src/i18n/*.json and bar/i18n/*.json):
//   - Valid JSON with zero duplicate keys (checked on raw source text)
//   - Zero missing keys referenced by tr(), qsTr(), QCoreApplication::translate(), or strings.t()
//   - Zero stale/unused keys in any catalog
//   - Plural (%n) keys exist in both en.json and da.json as { one, other } objects

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseJsonCheckingDuplicates(text, fileLabel) {
	let i = 0;
	const n = text.length;
	const duplicates = [];

	function lineAt(pos) {
		let line = 1;
		for (let k = 0; k < pos; ++k) if (text.charCodeAt(k) === 10) ++line;
		return line;
	}

	function skipWs() {
		while (i < n && /\s/.test(text[i])) ++i;
	}

	function parseString() {
		if (text[i] !== '"') throw new Error(`${fileLabel}:${lineAt(i)}: expected '"'`);
		const start = i++;
		while (i < n) {
			const ch = text[i++];
			if (ch === '\\') {
				if (i >= n) throw new Error(`${fileLabel}:${lineAt(i)}: unterminated escape`);
				++i;
			} else if (ch === '"') {
				return JSON.parse(text.slice(start, i));
			}
		}
		throw new Error(`${fileLabel}:${lineAt(start)}: unterminated string`);
	}

	function parseValue() {
		skipWs();
		if (i >= n) throw new Error(`${fileLabel}: unexpected end of JSON`);
		const ch = text[i];
		if (ch === '{') return parseObject();
		if (ch === '[') return parseArray();
		if (ch === '"') return parseString();
		if (ch === 't' && text.startsWith('true', i)) {
			i += 4;
			return true;
		}
		if (ch === 'f' && text.startsWith('false', i)) {
			i += 5;
			return false;
		}
		if (ch === 'n' && text.startsWith('null', i)) {
			i += 4;
			return null;
		}
		const num = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
		if (num) {
			i += num[0].length;
			return Number(num[0]);
		}
		throw new Error(`${fileLabel}:${lineAt(i)}: unexpected token '${ch}'`);
	}

	function parseArray() {
		++i; // '['
		const out = [];
		skipWs();
		if (text[i] === ']') {
			++i;
			return out;
		}
		while (true) {
			out.push(parseValue());
			skipWs();
			if (text[i] === ',') {
				++i;
				continue;
			}
			if (text[i] === ']') {
				++i;
				return out;
			}
			throw new Error(`${fileLabel}:${lineAt(i)}: expected ',' or ']'`);
		}
	}

	function parseObject() {
		++i; // '{'
		const out = Object.create(null);
		const seen = new Map();
		skipWs();
		if (text[i] === '}') {
			++i;
			return out;
		}
		while (true) {
			skipWs();
			const keyPos = i;
			const key = parseString();
			const line = lineAt(keyPos);
			if (seen.has(key)) {
				duplicates.push({ key, firstLine: seen.get(key), duplicateLine: line });
			} else {
				seen.set(key, line);
			}
			skipWs();
			if (text[i] !== ':') throw new Error(`${fileLabel}:${lineAt(i)}: expected ':'`);
			++i;
			out[key] = parseValue();
			skipWs();
			if (text[i] === ',') {
				++i;
				continue;
			}
			if (text[i] === '}') {
				++i;
				return out;
			}
			throw new Error(`${fileLabel}:${lineAt(i)}: expected ',' or '}'`);
		}
	}

	const value = parseValue();
	skipWs();
	if (i !== n) throw new Error(`${fileLabel}:${lineAt(i)}: trailing characters`);
	return { value, duplicates };
}

function unescapeLiteral(raw) {
	return JSON.parse(`"${raw}"`);
}

function stripComments(source) {
	let out = '';
	let i = 0;
	const n = source.length;
	while (i < n) {
		const ch = source[i];
		const next = source[i + 1];
		if (ch === '"' || ch === "'") {
			const quote = ch;
			out += ch;
			++i;
			while (i < n) {
				const c = source[i];
				out += c;
				++i;
				if (c === '\\' && i < n) {
					out += source[i];
					++i;
				} else if (c === quote) {
					break;
				}
			}
			continue;
		}
		if (ch === '/' && next === '/') {
			while (i < n && source[i] !== '\n') ++i;
			continue;
		}
		if (ch === '/' && next === '*') {
			i += 2;
			while (i < n && !(source[i] === '*' && source[i + 1] === '/')) ++i;
			i += 2;
			continue;
		}
		out += ch;
		++i;
	}
	return out;
}

function extractSrcKeys() {
	const srcDir = path.join(root, 'src');
	const files = fs
		.readdirSync(srcDir)
		.filter((name) => /\.(h|cpp|qml)$/.test(name))
		.sort();
	const keys = new Set();
	const pluralKeys = new Set();

	const patterns = [
		/\b(?:qsTr|tr)\(\s*"((?:[^"\\]|\\.)*)"/g,
		/QCoreApplication::translate\(\s*"[^"]*"\s*,\s*"((?:[^"\\]|\\.)*)"/g,
	];

	for (const file of files) {
		const content = stripComments(fs.readFileSync(path.join(srcDir, file), 'utf8'));
		for (const re of patterns) {
			re.lastIndex = 0;
			let match;
			while ((match = re.exec(content)) !== null) {
				const key = unescapeLiteral(match[1]);
				keys.add(key);
				if (key.includes('%n')) pluralKeys.add(key);
			}
		}
	}
	return { keys, pluralKeys };
}

function extractBarKeys() {
	const content = stripComments(fs.readFileSync(path.join(root, 'bar', 'DeskBar.qml'), 'utf8'));
	const keys = new Set();
	const re = /\bstrings\.t\(\s*"((?:[^"\\]|\\.)*)"/g;
	let match;
	while ((match = re.exec(content)) !== null) {
		keys.add(unescapeLiteral(match[1]));
	}
	return keys;
}

const errors = [];

function loadCatalog(relPath) {
	const fullPath = path.join(root, relPath);
	const raw = fs.readFileSync(fullPath, 'utf8');
	try {
		const { value, duplicates } = parseJsonCheckingDuplicates(raw, relPath);
		for (const d of duplicates) {
			errors.push(`${relPath}: duplicate key ${JSON.stringify(d.key)} (lines ${d.firstLine} and ${d.duplicateLine})`);
		}
		if (!value || typeof value !== 'object' || Array.isArray(value)) {
			errors.push(`${relPath}: root must be a JSON object`);
			return Object.create(null);
		}
		return value;
	} catch (err) {
		errors.push(`${relPath}: invalid JSON: ${err.message}`);
		return Object.create(null);
	}
}

// 1. Check src/i18n/en.json and src/i18n/da.json
const { keys: srcKeys, pluralKeys } = extractSrcKeys();
const srcEn = loadCatalog('src/i18n/en.json');
const srcDa = loadCatalog('src/i18n/da.json');

for (const key of pluralKeys) {
	const entry = srcEn[key];
	if (!entry || typeof entry !== 'object' || typeof entry.one !== 'string' || typeof entry.other !== 'string') {
		errors.push(`src/i18n/en.json: missing or invalid plural forms for ${JSON.stringify(key)}`);
	}
}
for (const key of Object.keys(srcEn)) {
	if (!pluralKeys.has(key)) {
		errors.push(`src/i18n/en.json: stale/non-plural key ${JSON.stringify(key)}`);
	}
}

for (const key of [...srcKeys].sort()) {
	const entry = srcDa[key];
	if (pluralKeys.has(key)) {
		if (!entry || typeof entry !== 'object' || !entry.one || !entry.other) {
			errors.push(`src/i18n/da.json: missing or invalid plural translation for ${JSON.stringify(key)}`);
		}
	} else if (typeof entry !== 'string' || entry.length === 0) {
		errors.push(`src/i18n/da.json: missing translation for ${JSON.stringify(key)}`);
	}
}
for (const key of Object.keys(srcDa).sort()) {
	if (!srcKeys.has(key)) {
		errors.push(`src/i18n/da.json: stale unused key ${JSON.stringify(key)}`);
	}
}

// 2. Check bar/i18n/en.json and bar/i18n/da.json
const barKeys = extractBarKeys();
for (const relPath of ['bar/i18n/en.json', 'bar/i18n/da.json']) {
	const catalog = loadCatalog(relPath);
	for (const key of [...barKeys].sort()) {
		if (typeof catalog[key] !== 'string' || catalog[key].length === 0) {
			errors.push(`${relPath}: missing translation for ${JSON.stringify(key)}`);
		}
	}
	for (const key of Object.keys(catalog).sort()) {
		if (!barKeys.has(key)) {
			errors.push(`${relPath}: stale unused key ${JSON.stringify(key)}`);
		}
	}
}

if (errors.length > 0) {
	for (const err of errors) console.error(err);
	process.exit(1);
}

console.log(`i18n catalogs match (${srcKeys.size} app keys, ${barKeys.size} bar keys)`);
