type FyydShow = {
	title?: unknown;
	author?: unknown;
	xmlURL?: unknown;
	imgURL?: unknown;
	thumbImageURL?: unknown;
};

export function fyydToItunes(raw: string): string {
	let root: { data?: unknown };
	try {
		root = JSON.parse(raw) as { data?: unknown };
	} catch {
		return JSON.stringify({ resultCount: 0, results: [] });
	}
	const rows = Array.isArray(root.data) ? (root.data as FyydShow[]) : [];
	const results = rows
		.slice(0, 8)
		.map((row) => {
			const feedUrl = String(row?.xmlURL || '').trim();
			const collectionName = String(row?.title || '').trim();
			if (!feedUrl || !collectionName) return null;
			const artwork = String(row?.imgURL || row?.thumbImageURL || '').trim();
			return {
				collectionName,
				artistName: String(row?.author || '').trim(),
				feedUrl,
				artworkUrl600: artwork,
				artworkUrl100: artwork,
			};
		})
		.filter(Boolean);
	return JSON.stringify({ resultCount: results.length, results });
}

const encoder = new TextEncoder();
const RSS_CLOSING_SUFFIX = encoder.encode('\n</channel>\n</rss>');
const ATOM_CLOSING_SUFFIX = encoder.encode('\n</feed>');
const TAG_CHANNEL = encoder.encode('<channel');
const TAG_FEED = encoder.encode('<feed');
const END_ITEM = encoder.encode('</item>');
const END_ENTRY = encoder.encode('</entry>');

function isWordByte(b: number): boolean {
	return (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 95;
}

function lowerAscii(b: number): number {
	return b >= 65 && b <= 90 ? b + 32 : b;
}

function hasOpeningTag(bytes: Uint8Array, tagLower: Uint8Array): boolean {
	const len = bytes.length;
	const n = tagLower.length;
	const limit = len - n;
	for (let i = 0; i <= limit; i++) {
		if (bytes[i] !== 60) continue; // '<'
		let match = true;
		for (let j = 1; j < n; j++) {
			if (lowerAscii(bytes[i + j]) !== tagLower[j]) {
				match = false;
				break;
			}
		}
		if (match && (i + n === len || !isWordByte(bytes[i + n]))) return true;
	}
	return false;
}

function lastClosingTagEndBytes(bytes: Uint8Array, tagLower: Uint8Array): number {
	const n = tagLower.length;
	const lastIdx = n - 1;
	for (let i = bytes.length - n; i >= 0; i--) {
		if (bytes[i] !== 60 || bytes[i + 1] !== 47 || bytes[i + lastIdx] !== 62) continue; // '</...>'
		let match = true;
		for (let j = 2; j < lastIdx; j++) {
			if (lowerAscii(bytes[i + j]) !== tagLower[j]) {
				match = false;
				break;
			}
		}
		if (match) return i + n;
	}
	return -1;
}

function concatPrefixAndSuffix(bytes: Uint8Array, end: number, suffix: Uint8Array): Uint8Array {
	const out = new Uint8Array(end + suffix.byteLength);
	out.set(bytes.subarray(0, end), 0);
	out.set(suffix, end);
	return out;
}

/**
 * Trim a bounded prefix of an oversized RSS or Atom feed cleanly at the last
 * complete `<item>` / `<entry>` so clients still receive the newest episodes
 * without buffering unbounded XML in Worker memory. Returns `null` if the
 * prefix does not contain a complete feed item/entry.
 */
export function trimOversizedFeed(bytes: Uint8Array): Uint8Array | null {
	if (hasOpeningTag(bytes, TAG_CHANNEL)) {
		const end = lastClosingTagEndBytes(bytes, END_ITEM);
		if (end < 0) return null;
		return concatPrefixAndSuffix(bytes, end, RSS_CLOSING_SUFFIX);
	}
	if (hasOpeningTag(bytes, TAG_FEED)) {
		const end = lastClosingTagEndBytes(bytes, END_ENTRY);
		if (end < 0) return null;
		return concatPrefixAndSuffix(bytes, end, ATOM_CLOSING_SUFFIX);
	}
	return null;
}
