import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { handleShares } from '../src/shares.ts';

async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function d1(db: DatabaseSync) {
	return {
		prepare(sql: string) {
			return {
				bind(...args: unknown[]) {
					return {
						async first() {
							return db.prepare(sql).get(...args) ?? null;
						},
						async all() {
							return { results: db.prepare(sql).all(...args) };
						},
						async run() {
							const info = db.prepare(sql).run(...args);
							return { success: true, meta: { changes: Number(info.changes ?? 0) } };
						},
					};
				},
			};
		},
	} as unknown as D1Database;
}

async function setupDb() {
	const db = new DatabaseSync(':memory:');
	db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
	async function addUser(id: string, email: string, token: string) {
		db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run(id, email, 'x');
		db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").run(
			await sha256Hex(token),
			id,
		);
	}
	await addUser('u1', 'alice@example.com', 'tok-alice');
	await addUser('u2', 'bob@example.com', 'tok-bob');
	return { db, env: { DB: d1(db) }, addUser };
}

function api(path: string, token: string, method = 'GET', body?: unknown) {
	return new Request(`https://builder.cdr.xyz${path}`, {
		method,
		headers: {
			...(token ? { authorization: `Bearer ${token}` } : {}),
			...(body !== undefined ? { 'content-type': 'application/json' } : {}),
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
}

test('full invite, accept, collaborative merge, and revoke flow for a task list', async () => {
	const { env } = await setupDb();

	// Alice invites Bob to a custom list.
	const inviteReq = api('/api/shares/invite', 'tok-alice', 'POST', {
		kind: 'list',
		resourceId: 'list-groceries',
		email: 'BOB@example.com',
		document: {
			list: { id: 'list-groceries', name: 'Groceries', createdAt: 100, updatedAt: 100 },
			items: [{ id: 't1', kind: 'todo', listId: 'list-groceries', text: 'Milk', createdAt: 101, updatedAt: 101 }],
			deletedIds: [],
		},
	});
	const inviteRes = await handleShares(inviteReq, new URL(inviteReq.url), env);
	assert.equal(inviteRes?.status, 200);
	const invited = (await inviteRes!.json()) as { resource: { id: string; isOwner: boolean; members: Array<{ email: string; status: string }> } };
	assert.equal(invited.resource.id, 'list-groceries');
	assert.equal(invited.resource.isOwner, true);
	assert.deepEqual(
		invited.resource.members.map((m) => [m.email, m.status]),
		[['bob@example.com', 'pending']],
	);

	// Bob sees pending invite, not yet in resources, and cannot edit before accepting.
	const bobBeforeReq = api('/api/shares', 'tok-bob');
	const bobBefore = (await (await handleShares(bobBeforeReq, new URL(bobBeforeReq.url), env))!.json()) as {
		invites: Array<{ shareId: string; resourceId: string; title: string; ownerEmail: string }>;
		resources: unknown[];
	};
	assert.equal(bobBefore.invites.length, 1);
	assert.equal(bobBefore.invites[0].title, 'Groceries');
	assert.equal(bobBefore.invites[0].ownerEmail, 'alice@example.com');
	assert.equal(bobBefore.resources.length, 0);

	const earlyPut = api('/api/shares/list-groceries', 'tok-bob', 'PUT', {
		document: { list: { id: 'list-groceries', name: 'Groceries', createdAt: 100, updatedAt: 100 }, items: [], deletedIds: [] },
	});
	assert.equal((await handleShares(earlyPut, new URL(earlyPut.url), env))?.status, 403);

	// Bob accepts the invite.
	const acceptReq = api(`/api/shares/invites/${bobBefore.invites[0].shareId}/accept`, 'tok-bob', 'POST');
	const acceptRes = await handleShares(acceptReq, new URL(acceptReq.url), env);
	assert.equal(acceptRes?.status, 200);
	const accepted = (await acceptRes!.json()) as { resource: { isOwner: boolean; document: { items: Array<{ id: string }> } } };
	assert.equal(accepted.resource.isOwner, false);
	assert.equal(accepted.resource.document.items.length, 1);

	// Bob adds a task and tries to rename the list (server keeps owner's name).
	const bobPut = api('/api/shares/list-groceries', 'tok-bob', 'PUT', {
		document: {
			list: { id: 'list-groceries', name: 'Hijacked', createdAt: 100, updatedAt: 200 },
			items: [
				{ id: 't1', kind: 'todo', listId: 'list-groceries', text: 'Milk', createdAt: 101, updatedAt: 150, completedAt: 150 },
				{ id: 't2', kind: 'todo', listId: 'list-groceries', text: 'Eggs', createdAt: 160, updatedAt: 160 },
			],
			deletedIds: [],
		},
	});
	const bobPutRes = await handleShares(bobPut, new URL(bobPut.url), env);
	assert.equal(bobPutRes?.status, 200);
	const afterBob = (await bobPutRes!.json()) as {
		resource: { revision: number; title: string; document: { list: { name: string }; items: Array<{ id: string; completedAt?: number | null }> } };
	};
	assert.equal(afterBob.resource.revision, 2);
	assert.equal(afterBob.resource.title, 'Groceries');
	assert.equal(afterBob.resource.document.list.name, 'Groceries');
	assert.equal(afterBob.resource.document.items.length, 2);

	// Alice syncs and sees Bob's check-off + new task; Alice adds Bread concurrently.
	const alicePut = api('/api/shares/list-groceries', 'tok-alice', 'PUT', {
		document: {
			list: { id: 'list-groceries', name: 'Weekly Groceries', createdAt: 100, updatedAt: 300 },
			items: [{ id: 't3', kind: 'todo', listId: 'list-groceries', text: 'Bread', createdAt: 250, updatedAt: 250 }],
			deletedIds: [],
		},
	});
	const afterAlice = (await (await handleShares(alicePut, new URL(alicePut.url), env))!.json()) as {
		resource: { title: string; document: { items: Array<{ id: string }> } };
	};
	assert.equal(afterAlice.resource.title, 'Weekly Groceries');
	assert.deepEqual(
		afterAlice.resource.document.items.map((i) => i.id).sort(),
		['t1', 't2', 't3'],
	);

	// Bob cannot invite someone else or delete Alice's shared list.
	const bobInvite = api('/api/shares/invite', 'tok-bob', 'POST', {
		kind: 'list',
		resourceId: 'list-groceries',
		email: 'carol@example.com',
		document: { list: { id: 'list-groceries', name: 'Groceries' }, items: [], deletedIds: [] },
	});
	assert.equal((await handleShares(bobInvite, new URL(bobInvite.url), env))?.status, 403);

	const bobDel = api('/api/shares/list-groceries', 'tok-bob', 'DELETE');
	assert.equal((await handleShares(bobDel, new URL(bobDel.url), env))?.status, 403);

	// Alice revokes Bob.
	const revokeReq = api('/api/shares/list-groceries/revoke', 'tok-alice', 'POST', { email: 'bob@example.com' });
	const revokeRes = await handleShares(revokeReq, new URL(revokeReq.url), env);
	assert.equal(revokeRes?.status, 200);
	const revoked = (await revokeRes!.json()) as { resource: { members: unknown[] } };
	assert.equal(revoked.resource.members.length, 0);

	// Bob can no longer edit or see the list.
	const bobAfter = api('/api/shares', 'tok-bob');
	const bobAfterBody = (await (await handleShares(bobAfter, new URL(bobAfter.url), env))!.json()) as {
		invites: unknown[];
		resources: unknown[];
	};
	assert.equal(bobAfterBody.resources.length, 0);
	assert.equal(bobAfterBody.invites.length, 0);
});

test('shared note invite, accept, collaborative edit, decline, leave, and pre-signup invite', async () => {
	const { env, addUser } = await setupDb();

	// Alice shares a note with Carol BEFORE Carol has signed up.
	const inviteCarol = api('/api/shares/invite', 'tok-alice', 'POST', {
		kind: 'note',
		resourceId: 'note-1',
		email: 'carol@example.com',
		document: {
			note: { id: 'note-1', kind: 'note', text: '# Trip Plan\nPack boots', createdAt: 100, updatedAt: 100 },
		},
	});
	assert.equal((await handleShares(inviteCarol, new URL(inviteCarol.url), env))?.status, 200);

	// Alice also invites Bob, who declines.
	const inviteBob = api('/api/shares/invite', 'tok-alice', 'POST', {
		kind: 'note',
		resourceId: 'note-1',
		email: 'bob@example.com',
		document: {
			note: { id: 'note-1', kind: 'note', text: '# Trip Plan\nPack boots', createdAt: 100, updatedAt: 100 },
		},
	});
	assert.equal((await handleShares(inviteBob, new URL(inviteBob.url), env))?.status, 200);

	const bobList = (await (await handleShares(api('/api/shares', 'tok-bob'), new URL('https://builder.cdr.xyz/api/shares'), env))!.json()) as {
		invites: Array<{ shareId: string; title: string }>;
	};
	assert.equal(bobList.invites.length, 1);
	assert.equal(bobList.invites[0].title, 'Trip Plan');

	const declineReq = api(`/api/shares/invites/${bobList.invites[0].shareId}/decline`, 'tok-bob', 'POST');
	assert.equal((await handleShares(declineReq, new URL(declineReq.url), env))?.status, 200);

	// Carol signs up later and immediately sees the pending invite by email!
	await addUser('u3', 'carol@example.com', 'tok-carol');
	const carolList = (await (await handleShares(api('/api/shares', 'tok-carol'), new URL('https://builder.cdr.xyz/api/shares'), env))!.json()) as {
		invites: Array<{ shareId: string; kind: string }>;
	};
	assert.equal(carolList.invites.length, 1);
	assert.equal(carolList.invites[0].kind, 'note');

	const acceptCarol = api(`/api/shares/invites/${carolList.invites[0].shareId}/accept`, 'tok-carol', 'POST');
	assert.equal((await handleShares(acceptCarol, new URL(acceptCarol.url), env))?.status, 200);

	// Carol edits the shared note.
	const editNote = api('/api/shares/note-1', 'tok-carol', 'PUT', {
		document: {
			note: { id: 'note-1', kind: 'note', text: '# Trip Plan\nPack boots and tent', createdAt: 100, updatedAt: 200 },
		},
	});
	const edited = (await (await handleShares(editNote, new URL(editNote.url), env))!.json()) as {
		resource: { document: { note: { text: string } } };
	};
	assert.equal(edited.resource.document.note.text, '# Trip Plan\nPack boots and tent');

	// Carol leaves the shared note.
	const leaveReq = api('/api/shares/note-1/leave', 'tok-carol', 'POST');
	assert.equal((await handleShares(leaveReq, new URL(leaveReq.url), env))?.status, 200);

	const carolAfter = (await (await handleShares(api('/api/shares', 'tok-carol'), new URL('https://builder.cdr.xyz/api/shares'), env))!.json()) as {
		resources: unknown[];
	};
	assert.equal(carolAfter.resources.length, 0);
});

test('validation rejects self-invite, unauthenticated requests, and invalid inputs', async () => {
	const { env } = await setupDb();
	assert.equal((await handleShares(api('/api/shares', ''), new URL('https://builder.cdr.xyz/api/shares'), env))?.status, 401);

	const selfInvite = api('/api/shares/invite', 'tok-alice', 'POST', {
		kind: 'list',
		resourceId: 'l1',
		email: 'alice@example.com',
		document: { list: { id: 'l1', name: 'Work' }, items: [], deletedIds: [] },
	});
	assert.equal((await handleShares(selfInvite, new URL(selfInvite.url), env))?.status, 400);

	const emptyResource = api('/api/shares/invite', 'tok-alice', 'POST', {
		kind: 'list',
		resourceId: '',
		email: 'bob@example.com',
		document: { list: { id: '', name: 'Priorities' }, items: [], deletedIds: [] },
	});
	assert.equal((await handleShares(emptyResource, new URL(emptyResource.url), env))?.status, 400);
});
