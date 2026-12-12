import { clientIp, currentUser, rateLimit, writeAudit } from './auth.ts';
import { isValidEmail, normalizeEmail, randomToken } from './crypto.ts';
import { jsonError, readBoundedBytes } from './safe.ts';
import { noteTitle } from '../../website/public/web/items.js';
import { mergeSharedListDoc, mergeSharedNoteDoc, roundStamps } from '../../website/public/web/merge.js';

export type SharesEnv = { DB: D1Database };

export const MAX_SHARED_DOC = 500_000;
const MAX_SHARED_REQUEST_BYTES = MAX_SHARED_DOC + 64_000;
const MAX_MEMBERS_PER_RESOURCE = 50;
const MAX_CONFLICT_RETRIES = 3;
const RESOURCE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

type ShareKind = 'list' | 'note';

type SharedResourceRow = {
	id: string;
	kind: string;
	owner_id: string;
	owner_email: string;
	title: string;
	revision: number;
	document: string;
	updated_at: string;
};

type MemberRow = {
	id: string;
	invited_email: string;
	status: string;
	created_at: string;
};

type InviteRow = {
	share_id: string;
	resource_id: string;
	kind: string;
	title: string;
	owner_email: string;
	created_at: string;
};

function utf8Bytes(text: string): number {
	return new TextEncoder().encode(text).byteLength;
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
	});
}

function isShareKind(value: unknown): value is ShareKind {
	return value === 'list' || value === 'note';
}

function safeResourceId(raw: unknown): string {
	const id = String(raw || '').trim();
	if (!id || !RESOURCE_ID_RE.test(id)) return '';
	return id;
}

function titleFor(kind: ShareKind, doc: Record<string, unknown>): string {
	if (kind === 'list') {
		const list = doc.list as Record<string, unknown> | undefined;
		const name = String(list?.name || '').trim();
		return name || 'Untitled list';
	}
	const note = doc.note as Record<string, unknown> | undefined;
	return noteTitle(String(note?.text || ''));
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | Response> {
	const rawBytes = await readBoundedBytes(request, MAX_SHARED_REQUEST_BYTES);
	if (!rawBytes) return jsonError('Shared item too large', 413);
	try {
		const parsed = JSON.parse(new TextDecoder().decode(rawBytes));
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return jsonError('JSON object required', 400);
		}
		return parsed as Record<string, unknown>;
	} catch {
		return jsonError('JSON body required', 400);
	}
}

async function loadMembers(db: D1Database, resourceId: string): Promise<Array<{ email: string; status: string; createdAt: string }>> {
	const res = await db
		.prepare('SELECT id, invited_email, status, created_at FROM resource_shares WHERE resource_id = ? ORDER BY created_at ASC')
		.bind(resourceId)
		.all<MemberRow>();
	return (res.results || []).map((row) => ({
		email: row.invited_email,
		status: row.status,
		createdAt: row.created_at,
	}));
}

function parseDoc(raw: string): Record<string, unknown> | null {
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
			? (roundStamps(parsed) as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

async function formatResource(db: D1Database, row: SharedResourceRow, viewerId: string) {
	const members = await loadMembers(db, row.id);
	return {
		id: row.id,
		kind: row.kind,
		title: row.title,
		ownerEmail: row.owner_email,
		isOwner: row.owner_id === viewerId,
		revision: row.revision,
		updatedAt: row.updated_at,
		members,
		document: parseDoc(row.document),
	};
}

async function loadResourceRow(db: D1Database, resourceId: string): Promise<SharedResourceRow | null> {
	const row = await db
		.prepare(
			`SELECT sr.id, sr.kind, sr.owner_id, u.email AS owner_email, sr.title, sr.revision, sr.document, sr.updated_at
			 FROM shared_resources sr
			 JOIN users u ON u.id = sr.owner_id
			 WHERE sr.id = ?`,
		)
		.bind(resourceId)
		.first<SharedResourceRow>();
	return row || null;
}

export async function handleShares(request: Request, url: URL, env: SharesEnv): Promise<Response | null> {
	const path = url.pathname;
	if (path !== '/api/shares' && !path.startsWith('/api/shares/')) return null;

	const user = await currentUser(request, env);
	if (!user) return jsonError('Not signed in', 401);

	if (path === '/api/shares' && request.method === 'GET') {
		const limited = await rateLimit(env.DB, `shares-get:${user.id}`, 3600, 60 * 60, 'Sync is busy. It will retry.');
		if (limited) return limited;
		return listShares(env, user);
	}

	if (path === '/api/shares/invite' && request.method === 'POST') {
		const limited = await rateLimit(env.DB, `shares-invite:${user.id}`, 60, 60 * 60);
		if (limited) return limited;
		return inviteShare(request, env, user);
	}

	const inviteMatch = path.match(/^\/api\/shares\/invites\/([^/]+)\/(accept|decline)$/);
	if (inviteMatch && request.method === 'POST') {
		const limited = await rateLimit(env.DB, `shares-act:${user.id}`, 120, 60 * 60);
		if (limited) return limited;
		const shareId = decodeURIComponent(inviteMatch[1]);
		return inviteMatch[2] === 'accept'
			? acceptInvite(request, env, user, shareId)
			: declineInvite(request, env, user, shareId);
	}

	const memberActionMatch = path.match(/^\/api\/shares\/([^/]+)\/(revoke|leave)$/);
	if (memberActionMatch && request.method === 'POST') {
		const limited = await rateLimit(env.DB, `shares-act:${user.id}`, 120, 60 * 60);
		if (limited) return limited;
		const resourceId = safeResourceId(decodeURIComponent(memberActionMatch[1]));
		if (!resourceId) return jsonError('Invalid resource ID', 400);
		return memberActionMatch[2] === 'revoke'
			? revokeMember(request, env, user, resourceId)
			: leaveResource(request, env, user, resourceId);
	}

	const resourceMatch = path.match(/^\/api\/shares\/([^/]+)$/);
	if (resourceMatch) {
		const resourceId = safeResourceId(decodeURIComponent(resourceMatch[1]));
		if (!resourceId) return jsonError('Invalid resource ID', 400);
		if (request.method === 'PUT') {
			const limited = await rateLimit(env.DB, `shares-put:${user.id}`, 2400, 60 * 60, 'Sync is busy. It will retry.');
			if (limited) return limited;
			return putSharedResource(request, env, user, resourceId);
		}
		if (request.method === 'DELETE') {
			const limited = await rateLimit(env.DB, `shares-act:${user.id}`, 120, 60 * 60);
			if (limited) return limited;
			return deleteSharedResource(request, env, user, resourceId);
		}
		return jsonError('Method not allowed', 405);
	}

	return jsonError('Not found', 404);
}

async function listShares(env: SharesEnv, user: { id: string; email: string }): Promise<Response> {
	const email = normalizeEmail(user.email);
	const inviteRows = await env.DB.prepare(
		`SELECT rs.id AS share_id, rs.resource_id, sr.kind, sr.title, owner.email AS owner_email, rs.created_at
		 FROM resource_shares rs
		 JOIN shared_resources sr ON sr.id = rs.resource_id
		 JOIN users owner ON owner.id = sr.owner_id
		 WHERE (LOWER(rs.invited_email) = ? OR rs.user_id = ?)
		   AND rs.status = 'pending'
		 ORDER BY rs.created_at DESC`,
	)
		.bind(email, user.id)
		.all<InviteRow>();

	const ownedRows = await env.DB.prepare(
		`SELECT sr.id, sr.kind, sr.owner_id, owner.email AS owner_email, sr.title, sr.revision, sr.document, sr.updated_at
		 FROM shared_resources sr
		 JOIN users owner ON owner.id = sr.owner_id
		 WHERE sr.owner_id = ?
		 ORDER BY sr.updated_at DESC`,
	)
		.bind(user.id)
		.all<SharedResourceRow>();

	const acceptedRows = await env.DB.prepare(
		`SELECT sr.id, sr.kind, sr.owner_id, owner.email AS owner_email, sr.title, sr.revision, sr.document, sr.updated_at
		 FROM resource_shares rs
		 JOIN shared_resources sr ON sr.id = rs.resource_id
		 JOIN users owner ON owner.id = sr.owner_id
		 WHERE (LOWER(rs.invited_email) = ? OR rs.user_id = ?)
		   AND rs.status = 'accepted'
		   AND sr.owner_id != ?
		 ORDER BY sr.updated_at DESC`,
	)
		.bind(email, user.id, user.id)
		.all<SharedResourceRow>();

	const invites = (inviteRows.results || []).map((row) => ({
		shareId: row.share_id,
		resourceId: row.resource_id,
		kind: row.kind,
		title: row.title,
		ownerEmail: row.owner_email,
		createdAt: row.created_at,
	}));

	const allRows = [...(ownedRows.results || []), ...(acceptedRows.results || [])];
	const resources = await Promise.all(allRows.map((row) => formatResource(env.DB, row, user.id)));

	return json({ ok: true, invites, resources });
}

async function inviteShare(request: Request, env: SharesEnv, user: { id: string; email: string }): Promise<Response> {
	const body = await readJsonBody(request);
	if (body instanceof Response) return body;

	const kind = body.kind;
	if (!isShareKind(kind)) return jsonError("kind must be 'list' or 'note'", 400);

	const resourceId = safeResourceId(body.resourceId);
	if (!resourceId) return jsonError('Valid resourceId required', 400);

	const inviteEmail = normalizeEmail(String(body.email || ''));
	if (!isValidEmail(inviteEmail)) return jsonError('Enter a valid email', 400);
	if (inviteEmail === normalizeEmail(user.email)) {
		return jsonError('You cannot share with your own email', 400);
	}

	const incomingDoc = body.document;
	if (!incomingDoc || typeof incomingDoc !== 'object' || Array.isArray(incomingDoc)) {
		return jsonError('document object required', 400);
	}

	const existing = await loadResourceRow(env.DB, resourceId);
	if (existing && existing.owner_id !== user.id) {
		return jsonError('Only the owner can manage sharing', 403);
	}
	if (existing && existing.kind !== kind) {
		return jsonError('Resource kind mismatch', 400);
	}

	const prevDoc = existing ? parseDoc(existing.document) : null;
	const merged = kind === 'list'
		? mergeSharedListDoc(prevDoc, incomingDoc, resourceId)
		: mergeSharedNoteDoc(prevDoc, incomingDoc, resourceId);
	const encoded = JSON.stringify(merged);
	if (utf8Bytes(encoded) > MAX_SHARED_DOC) return jsonError('Shared item too large', 413);
	const title = titleFor(kind, merged as Record<string, unknown>);

	if (!existing) {
		await env.DB.prepare(
			"INSERT INTO shared_resources (id, kind, owner_id, title, revision, document, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'))",
		)
			.bind(resourceId, kind, user.id, title, encoded)
			.run();
	} else {
		await env.DB.prepare(
			"UPDATE shared_resources SET title = ?, revision = revision + 1, document = ?, updated_at = datetime('now') WHERE id = ? AND owner_id = ?",
		)
			.bind(title, encoded, resourceId, user.id)
			.run();
	}

	const currentMembers = await loadMembers(env.DB, resourceId);
	const existingMember = currentMembers.find((m) => normalizeEmail(m.email) === inviteEmail);
	if (existingMember?.status === 'accepted') {
		return jsonError('Already shared with that email', 409);
	}
	if (!existingMember) {
		if (currentMembers.length >= MAX_MEMBERS_PER_RESOURCE) {
			return jsonError('Collaborator limit reached', 400);
		}
		const targetUser = await env.DB.prepare('SELECT id FROM users WHERE email = ?')
			.bind(inviteEmail)
			.first<{ id: string }>();
		await env.DB.prepare(
			"INSERT INTO resource_shares (id, resource_id, invited_email, user_id, status, invited_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, datetime('now'), datetime('now'))",
		)
			.bind(randomToken(16), resourceId, inviteEmail, targetUser?.id ?? null, user.id)
			.run();
	}

	await writeAudit(env.DB, { actorId: user.id, action: 'share.invite', ip: clientIp(request) });
	const updated = await loadResourceRow(env.DB, resourceId);
	if (!updated) return jsonError('Could not load shared resource', 500);
	return json({ ok: true, resource: await formatResource(env.DB, updated, user.id) });
}

async function acceptInvite(
	request: Request,
	env: SharesEnv,
	user: { id: string; email: string },
	shareId: string,
): Promise<Response> {
	const email = normalizeEmail(user.email);
	const share = await env.DB.prepare(
		`SELECT id, resource_id, invited_email, user_id, status
		 FROM resource_shares
		 WHERE id = ?`,
	)
		.bind(shareId)
		.first<{ id: string; resource_id: string; invited_email: string; user_id: string | null; status: string }>();
	if (!share) return jsonError('Invite not found', 404);
	if (normalizeEmail(share.invited_email) !== email && share.user_id !== user.id) {
		return jsonError('Invite not found', 404);
	}
	if (share.status !== 'pending' && share.status !== 'accepted') {
		return jsonError('Invite is no longer pending', 409);
	}

	await env.DB.prepare(
		"UPDATE resource_shares SET status = 'accepted', user_id = ?, updated_at = datetime('now') WHERE id = ?",
	)
		.bind(user.id, share.id)
		.run();

	await writeAudit(env.DB, { actorId: user.id, action: 'share.accept', ip: clientIp(request) });
	const resource = await loadResourceRow(env.DB, share.resource_id);
	if (!resource) return jsonError('Shared item no longer exists', 404);
	return json({ ok: true, resource: await formatResource(env.DB, resource, user.id) });
}

async function declineInvite(
	request: Request,
	env: SharesEnv,
	user: { id: string; email: string },
	shareId: string,
): Promise<Response> {
	const email = normalizeEmail(user.email);
	const share = await env.DB.prepare('SELECT id, invited_email, user_id, status FROM resource_shares WHERE id = ?')
		.bind(shareId)
		.first<{ id: string; invited_email: string; user_id: string | null; status: string }>();
	if (!share) return jsonError('Invite not found', 404);
	if (normalizeEmail(share.invited_email) !== email && share.user_id !== user.id) {
		return jsonError('Invite not found', 404);
	}

	await env.DB.prepare('DELETE FROM resource_shares WHERE id = ?').bind(share.id).run();
	await writeAudit(env.DB, { actorId: user.id, action: 'share.decline', ip: clientIp(request) });
	return json({ ok: true });
}

async function putSharedResource(
	request: Request,
	env: SharesEnv,
	user: { id: string; email: string },
	resourceId: string,
): Promise<Response> {
	const body = await readJsonBody(request);
	if (body instanceof Response) return body;
	const incomingDoc = body.document;
	if (!incomingDoc || typeof incomingDoc !== 'object' || Array.isArray(incomingDoc)) {
		return jsonError('document object required', 400);
	}

	const email = normalizeEmail(user.email);
	for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
		const row = await loadResourceRow(env.DB, resourceId);
		if (!row) return jsonError('Shared item not found', 404);
		const isOwner = row.owner_id === user.id;
		if (!isOwner) {
			const member = await env.DB.prepare(
				`SELECT id FROM resource_shares
				 WHERE resource_id = ? AND (LOWER(invited_email) = ? OR user_id = ?) AND status = 'accepted'`,
			)
				.bind(resourceId, email, user.id)
				.first<{ id: string }>();
			if (!member) return jsonError('Not authorized to edit this shared item', 403);
		}

		const kind = row.kind as ShareKind;
		const prevDoc = parseDoc(row.document);
		let merged = kind === 'list'
			? mergeSharedListDoc(prevDoc, incomingDoc, resourceId)
			: mergeSharedNoteDoc(prevDoc, incomingDoc, resourceId);

		// Collaborators edit tasks in a shared list; only the owner renames the list itself.
		if (kind === 'list' && !isOwner && prevDoc?.list && typeof prevDoc.list === 'object') {
			const prevList = prevDoc.list as Record<string, unknown>;
			const mergedRec = merged as Record<string, unknown>;
			const nextList = (mergedRec.list || {}) as Record<string, unknown>;
			merged = { ...mergedRec, list: { ...nextList, name: prevList.name } };
		}

		const encoded = JSON.stringify(merged);
		if (utf8Bytes(encoded) > MAX_SHARED_DOC) return jsonError('Shared item too large', 413);
		const title = titleFor(kind, merged as Record<string, unknown>);
		const nextRev = row.revision + 1;
		const res = await env.DB.prepare(
			"UPDATE shared_resources SET revision = ?, title = ?, document = ?, updated_at = datetime('now') WHERE id = ? AND revision = ?",
		)
			.bind(nextRev, title, encoded, resourceId, row.revision)
			.run();
		if (Number(res?.meta?.changes ?? 0) !== 1) continue;

		const updated = await loadResourceRow(env.DB, resourceId);
		if (!updated) return jsonError('Shared item not found', 404);
		return json({ ok: true, resource: await formatResource(env.DB, updated, user.id) });
	}
	return jsonError('Shared item changed during sync. Retry to merge.', 409);
}

async function revokeMember(
	request: Request,
	env: SharesEnv,
	user: { id: string; email: string },
	resourceId: string,
): Promise<Response> {
	const body = await readJsonBody(request);
	if (body instanceof Response) return body;
	const targetEmail = normalizeEmail(String(body.email || ''));
	if (!isValidEmail(targetEmail)) return jsonError('Enter a valid email', 400);

	const row = await loadResourceRow(env.DB, resourceId);
	if (!row) return jsonError('Shared item not found', 404);
	if (row.owner_id !== user.id) return jsonError('Only the owner can remove collaborators', 403);

	await env.DB.prepare('DELETE FROM resource_shares WHERE resource_id = ? AND LOWER(invited_email) = ?')
		.bind(resourceId, targetEmail)
		.run();
	await writeAudit(env.DB, { actorId: user.id, action: 'share.revoke', ip: clientIp(request) });
	return json({ ok: true, resource: await formatResource(env.DB, row, user.id) });
}

async function leaveResource(
	request: Request,
	env: SharesEnv,
	user: { id: string; email: string },
	resourceId: string,
): Promise<Response> {
	const row = await loadResourceRow(env.DB, resourceId);
	if (!row) return jsonError('Shared item not found', 404);
	if (row.owner_id === user.id) return jsonError('Owner cannot leave their own item. Delete it instead.', 400);

	const email = normalizeEmail(user.email);
	await env.DB.prepare(
		'DELETE FROM resource_shares WHERE resource_id = ? AND (LOWER(invited_email) = ? OR user_id = ?)',
	)
		.bind(resourceId, email, user.id)
		.run();
	await writeAudit(env.DB, { actorId: user.id, action: 'share.leave', ip: clientIp(request) });
	return json({ ok: true });
}

async function deleteSharedResource(
	request: Request,
	env: SharesEnv,
	user: { id: string; email: string },
	resourceId: string,
): Promise<Response> {
	const row = await loadResourceRow(env.DB, resourceId);
	if (!row) return json({ ok: true });
	if (row.owner_id !== user.id) return jsonError('Only the owner can delete this shared item', 403);

	await env.DB.prepare('DELETE FROM resource_shares WHERE resource_id = ?').bind(resourceId).run();
	await env.DB.prepare('DELETE FROM shared_resources WHERE id = ? AND owner_id = ?').bind(resourceId, user.id).run();
	await writeAudit(env.DB, { actorId: user.id, action: 'share.delete', ip: clientIp(request) });
	return json({ ok: true });
}
