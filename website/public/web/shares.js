import { apiJson, API_TIMEOUT_MS } from './account.js';
import { isNote, isTodo, itemListId, orderedTaskLists } from './items.js';
import { mergeSharedListDoc, mergeSharedNoteDoc } from './merge.js';

export const SHARES_CACHE_KEY = 'builder-launcher-shares-v1';

export function emptySharesState() {
	return { invites: [], resources: [] };
}

export function loadSharesCache(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
	if (!storage) return emptySharesState();
	try {
		const raw = JSON.parse(storage.getItem(SHARES_CACHE_KEY) || 'null');
		if (!raw || typeof raw !== 'object') return emptySharesState();
		return {
			invites: Array.isArray(raw.invites) ? raw.invites : [],
			resources: Array.isArray(raw.resources) ? raw.resources : [],
		};
	} catch {
		return emptySharesState();
	}
}

export function saveSharesCache(shares, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
	if (!storage) return;
	try {
		storage.setItem(SHARES_CACHE_KEY, JSON.stringify({
			invites: Array.isArray(shares?.invites) ? shares.invites : [],
			resources: Array.isArray(shares?.resources) ? shares.resources : [],
		}));
	} catch {
		// Best-effort offline cache.
	}
}

export function clearSharesCache(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
	if (!storage) return;
	try {
		storage.removeItem(SHARES_CACHE_KEY);
	} catch {
		// Ignore.
	}
}

export function resourceById(shares, id) {
	if (!id) return null;
	return (shares?.resources || []).find((r) => r && r.id === id) || null;
}

export function invitesForKind(shares, kind) {
	return (shares?.invites || []).filter((inv) => inv && inv.kind === kind);
}

export function collaboratorLists(shares) {
	return (shares?.resources || [])
		.filter((r) => r && r.kind === 'list' && !r.isOwner)
		.map((r) => ({
			id: r.id,
			name: String(r.document?.list?.name || r.title || 'Shared list'),
			createdAt: Number(r.document?.list?.createdAt) || 0,
			updatedAt: Number(r.document?.list?.updatedAt) || 0,
			ownerEmail: r.ownerEmail || '',
			isOwner: false,
			shared: true,
			members: r.members || [],
			items: Array.isArray(r.document?.items) ? r.document.items : [],
			deletedIds: Array.isArray(r.document?.deletedIds) ? r.document.deletedIds : [],
		}));
}

export function collaboratorNotes(shares) {
	return (shares?.resources || [])
		.filter((r) => r && r.kind === 'note' && !r.isOwner && r.document?.note)
		.map((r) => ({
			...r.document.note,
			id: r.id,
			kind: 'note',
			_shared: true,
			_isOwner: false,
			_ownerEmail: r.ownerEmail || '',
			_members: r.members || [],
		}));
}

export function allTaskLists(doc, shares) {
	const personal = orderedTaskLists(doc?.taskLists || []).map((list) => {
		const res = resourceById(shares, list.id);
		const memberCount = (res?.members || []).length;
		return {
			...list,
			isOwner: true,
			ownerEmail: res?.ownerEmail || '',
			shared: memberCount > 0,
			members: res?.members || [],
		};
	});
	const personalIds = new Set(personal.map((l) => l.id));
	const external = collaboratorLists(shares).filter((l) => !personalIds.has(l.id));
	return [...personal, ...external];
}

export function buildListShareDocument(doc, listId, extraDeletedIds = []) {
	const list = (doc?.taskLists || []).find((l) => l && l.id === listId);
	if (!list) return null;
	const listItems = (doc?.items || []).filter((item) => isTodo(item) && itemListId(item) === listId);
	const deletedIds = [...new Set([...(extraDeletedIds || [])])];
	return { list, items: listItems, deletedIds };
}

export function buildNoteShareDocument(doc, noteId) {
	const note = (doc?.items || []).find((item) => isNote(item) && item.id === noteId);
	if (!note) return null;
	return { note };
}

/**
 * Merge owned shared resources pulled from `/api/shares` into the owner's local vault doc
 * so collaborator edits show up seamlessly on all of the owner's devices.
 */
export function mergeOwnedSharesIntoDoc(doc, shares) {
	if (!doc || !shares?.resources?.length) return { doc, changed: false };
	let nextLists = [...(doc.taskLists || [])];
	let nextItems = [...(doc.items || [])];
	let changed = false;

	for (const res of shares.resources) {
		if (!res?.isOwner || !res.document) continue;
		if (res.kind === 'list') {
			const existingList = nextLists.find((l) => l.id === res.id);
			const existingItems = nextItems.filter((item) => isTodo(item) && itemListId(item) === res.id);
			const localDoc = existingList
				? { list: existingList, items: existingItems, deletedIds: [] }
				: null;
			const merged = mergeSharedListDoc(localDoc, res.document, res.id);
			const listIdx = nextLists.findIndex((l) => l.id === res.id);
			if (listIdx >= 0) {
				if (JSON.stringify(nextLists[listIdx]) !== JSON.stringify(merged.list)) {
					nextLists[listIdx] = merged.list;
					changed = true;
				}
			} else if (!(doc.deletedTaskListIds || []).includes(res.id)) {
				nextLists.push(merged.list);
				changed = true;
			}
			const otherItems = nextItems.filter((item) => !(isTodo(item) && itemListId(item) === res.id));
			const prevSerialized = JSON.stringify(existingItems);
			const nextSerialized = JSON.stringify(merged.items);
			if (prevSerialized !== nextSerialized) {
				nextItems = [...merged.items, ...otherItems];
				changed = true;
			}
		} else if (res.kind === 'note' && res.document.note) {
			const existingIdx = nextItems.findIndex((item) => isNote(item) && item.id === res.id);
			const localDoc = existingIdx >= 0 ? { note: nextItems[existingIdx] } : null;
			const merged = mergeSharedNoteDoc(localDoc, res.document, res.id);
			if (existingIdx >= 0) {
				if (JSON.stringify(nextItems[existingIdx]) !== JSON.stringify(merged.note)) {
					nextItems[existingIdx] = merged.note;
					changed = true;
				}
			} else if (!(doc.deletedIds || []).includes(res.id)) {
				nextItems = [merged.note, ...nextItems];
				changed = true;
			}
		}
	}

	if (!changed) return { doc, changed: false };
	return {
		doc: { ...doc, taskLists: nextLists, items: nextItems },
		changed: true,
	};
}

export async function fetchShares(token) {
	return apiJson('/api/shares', { method: 'GET', token, timeout: API_TIMEOUT_MS });
}

export async function inviteShare({ token, kind, resourceId, email, document }) {
	return apiJson('/api/shares/invite', {
		method: 'POST',
		token,
		body: { kind, resourceId, email, document },
		timeout: API_TIMEOUT_MS,
	});
}

export async function acceptShareInvite({ token, shareId }) {
	return apiJson(`/api/shares/invites/${encodeURIComponent(shareId)}/accept`, {
		method: 'POST',
		token,
		timeout: API_TIMEOUT_MS,
	});
}

export async function declineShareInvite({ token, shareId }) {
	return apiJson(`/api/shares/invites/${encodeURIComponent(shareId)}/decline`, {
		method: 'POST',
		token,
		timeout: API_TIMEOUT_MS,
	});
}

export async function putSharedResource({ token, resourceId, document }) {
	return apiJson(`/api/shares/${encodeURIComponent(resourceId)}`, {
		method: 'PUT',
		token,
		body: { document },
		timeout: API_TIMEOUT_MS,
	});
}

export async function revokeShareMember({ token, resourceId, email }) {
	return apiJson(`/api/shares/${encodeURIComponent(resourceId)}/revoke`, {
		method: 'POST',
		token,
		body: { email },
		timeout: API_TIMEOUT_MS,
	});
}

export async function leaveSharedResource({ token, resourceId }) {
	return apiJson(`/api/shares/${encodeURIComponent(resourceId)}/leave`, {
		method: 'POST',
		token,
		timeout: API_TIMEOUT_MS,
	});
}

export async function deleteSharedResource({ token, resourceId }) {
	return apiJson(`/api/shares/${encodeURIComponent(resourceId)}`, {
		method: 'DELETE',
		token,
		timeout: API_TIMEOUT_MS,
	});
}
