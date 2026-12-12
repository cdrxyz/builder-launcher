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

function lastClosingTagEnd(xml: string, closingTag: string): number {
	const needle = closingTag.toLowerCase();
	const lower = xml.toLowerCase();
	const idx = lower.lastIndexOf(needle);
	return idx < 0 ? -1 : idx + needle.length;
}

/**
 * Trim a bounded prefix of an oversized RSS or Atom feed cleanly at the last
 * complete `<item>` / `<entry>` so clients still receive the newest episodes
 * without buffering unbounded XML in Worker memory. Returns `null` if the
 * prefix does not contain a complete feed item/entry.
 */
export function trimOversizedFeed(bytes: Uint8Array): Uint8Array | null {
	const xml = new TextDecoder('utf-8').decode(bytes);
	if (/<channel\b/i.test(xml)) {
		const end = lastClosingTagEnd(xml, '</item>');
		if (end < 0) return null;
		return new TextEncoder().encode(`${xml.slice(0, end)}\n</channel>\n</rss>`);
	}
	if (/<feed\b/i.test(xml)) {
		const end = lastClosingTagEnd(xml, '</entry>');
		if (end < 0) return null;
		return new TextEncoder().encode(`${xml.slice(0, end)}\n</feed>`);
	}
	return null;
}
