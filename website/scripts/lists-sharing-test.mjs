import assert from 'node:assert/strict';
import test from 'node:test';
import {
	PRIORITIES_LIST_ID,
	displayOpenTodos,
	moveOpenItems,
	moveTodoToList,
	openTodos,
	orderedTaskLists,
} from '../public/web/items.js';
import { mergeDocs, mergeSharedListDoc, mergeSharedNoteDoc } from '../public/web/merge.js';
import { allTaskLists, mergeOwnedSharesIntoDoc } from '../public/web/shares.js';

test('Priorities stays isolated from custom lists and moving tasks resets order cleanly', () => {
	const items = [
		{ id: 't1', kind: 'todo', text: 'Ship release', createdAt: 10, updatedAt: 10, order: 100, orderedAt: 10 },
		{ id: 't2', kind: 'todo', text: 'Buy milk', listId: 'groceries', createdAt: 20, updatedAt: 20, order: 200, orderedAt: 20 },
		{ id: 't3', kind: 'todo', text: 'Call mom', listId: '', createdAt: 30, updatedAt: 30, order: 50, orderedAt: 10 },
	];
	assert.deepEqual(
		openTodos(items, PRIORITIES_LIST_ID).map((t) => t.id),
		['t1', 't3'],
	);
	assert.deepEqual(
		displayOpenTodos(items, null, PRIORITIES_LIST_ID).map((t) => t.id),
		['t1', 't3'],
	);
	assert.deepEqual(
		openTodos(items, 'groceries').map((t) => t.id),
		['t2'],
	);

	// Reordering Priorities does not touch groceries.
	const reordered = moveOpenItems(items, 0, 1, 500, PRIORITIES_LIST_ID);
	assert.deepEqual(
		openTodos(reordered, PRIORITIES_LIST_ID).map((t) => t.id),
		['t3', 't1'],
	);
	assert.equal(reordered.find((i) => i.id === 't2')?.order, 200);

	// Moving t1 from Priorities to groceries updates listId and clears stale order.
	const moved = moveTodoToList(reordered, 't1', 'groceries', 600);
	assert.deepEqual(
		openTodos(moved, PRIORITIES_LIST_ID).map((t) => t.id),
		['t3'],
	);
	const t1 = moved.find((i) => i.id === 't1');
	assert.equal(t1?.listId, 'groceries');
	assert.equal(t1?.order, 0);
	assert.equal(t1?.orderedAt, 0);
	assert.equal(t1?.updatedAt, 600);
});

test('mergeDocs merges custom task lists and drops deleted lists + their tasks', () => {
	const a = {
		exportedAt: 200,
		taskLists: [
			{ id: 'l1', name: 'Work', createdAt: 10, updatedAt: 100 },
			{ id: 'l2', name: 'Old', createdAt: 20, updatedAt: 20 },
		],
		deletedTaskListIds: ['l2'],
		items: [
			{ id: 'p1', kind: 'todo', text: 'Priority', createdAt: 10, updatedAt: 10 },
			{ id: 'w1', kind: 'todo', listId: 'l1', text: 'PR review', createdAt: 15, updatedAt: 15 },
		],
	};
	const b = {
		exportedAt: 150,
		taskLists: [
			{ id: 'l1', name: 'Work & Ops', createdAt: 10, updatedAt: 120 },
			{ id: 'l2', name: 'Old', createdAt: 20, updatedAt: 30 },
		],
		items: [
			{ id: 'o1', kind: 'todo', listId: 'l2', text: 'Stale', createdAt: 25, updatedAt: 25 },
		],
	};
	const merged = mergeDocs(a, b);
	assert.deepEqual(merged.taskLists.map((l) => [l.id, l.name]), [['l1', 'Work & Ops']]);
	assert.deepEqual(merged.items.map((i) => i.id).sort(), ['p1', 'w1']);
	assert.deepEqual(orderedTaskLists(merged.taskLists).map((l) => l.id), ['l1']);
});

test('mergeOwnedSharesIntoDoc merges collaborator list & note edits into owner vault', () => {
	const doc = {
		taskLists: [{ id: 'l1', name: 'Groceries', createdAt: 10, updatedAt: 10 }],
		deletedTaskListIds: [],
		items: [
			{ id: 't1', kind: 'todo', listId: 'l1', text: 'Milk', createdAt: 10, updatedAt: 10 },
			{ id: 'n1', kind: 'note', text: '# Plan\nDraft', createdAt: 10, updatedAt: 10 },
		],
		deletedIds: [],
	};
	const shares = {
		invites: [],
		resources: [
			{
				id: 'l1',
				kind: 'list',
				isOwner: true,
				ownerEmail: 'alice@example.com',
				members: [{ email: 'bob@example.com', status: 'accepted' }],
				document: mergeSharedListDoc(null, {
					list: { id: 'l1', name: 'Groceries', createdAt: 10, updatedAt: 10 },
					items: [
						{ id: 't1', kind: 'todo', listId: 'l1', text: 'Milk', createdAt: 10, updatedAt: 50, completedAt: 50 },
						{ id: 't2', kind: 'todo', listId: 'l1', text: 'Eggs', createdAt: 60, updatedAt: 60 },
					],
					deletedIds: [],
				}, 'l1'),
			},
			{
				id: 'n1',
				kind: 'note',
				isOwner: true,
				ownerEmail: 'alice@example.com',
				members: [{ email: 'bob@example.com', status: 'accepted' }],
				document: mergeSharedNoteDoc(null, {
					note: { id: 'n1', kind: 'note', text: '# Plan\nUpdated by Bob', createdAt: 10, updatedAt: 80 },
				}, 'n1'),
			},
			{
				id: 'ext-1',
				kind: 'list',
				isOwner: false,
				ownerEmail: 'bob@example.com',
				members: [{ email: 'alice@example.com', status: 'accepted' }],
				document: { list: { id: 'ext-1', name: 'Bob List', createdAt: 5, updatedAt: 5 }, items: [], deletedIds: [] },
			},
		],
	};

	const { doc: next, changed } = mergeOwnedSharesIntoDoc(doc, shares);
	assert.equal(changed, true);
	assert.equal(next.items.find((i) => i.id === 't1')?.completedAt, 50);
	assert.equal(next.items.find((i) => i.id === 't2')?.text, 'Eggs');
	assert.equal(next.items.find((i) => i.id === 'n1')?.text, '# Plan\nUpdated by Bob');

	const combinedLists = allTaskLists(next, shares);
	assert.deepEqual(
		combinedLists.map((l) => [l.id, l.isOwner, l.shared]),
		[
			['l1', true, true],
			['ext-1', false, true],
		],
	);
});
