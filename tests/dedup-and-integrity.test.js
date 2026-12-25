import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls, seedRawRow } from './mockSdk.js';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import {
  residents,
  cycles,
  cycleAssignments,
  swapRequests,
  purchases,
} from '../tgcloud/schema.js';
import {
  ensureGroup,
  upsertDiscoveredResident,
  enrollResident,
  addManualResident,
  listResidents,
  createSection,
  getGroupById,
  deduplicateAllData,
} from '../tgcloud/lib/dbHelpers.js';
import { generateAndPostSchedule } from '../tgcloud/lib/scheduleEngine.js';
import {
  createAndPostPurchase,
  handlePurchaseCallback,
  handlePurchaseCostReply,
} from '../tgcloud/lib/purchaseEngine.js';
import { handleGroupCallback } from '../tgcloud/lib/groupActions.js';
import dedupTask from '../tgcloud/tasks/dedupData.js';

test('atomic upserts prevent duplicate residents and preserve active status', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -4001, title: 'No Dupes House' });

  // Concurrent discovery + enrollment for the same Telegram user
  await Promise.all([
    upsertDiscoveredResident(group.id, { id: 777, first_name: 'Макс', username: 'IStarred' }),
    enrollResident(group.id, { id: 777, first_name: 'Макс', username: 'IStarred' }),
    upsertDiscoveredResident(group.id, { id: 777, first_name: 'Макс', username: 'IStarred' }),
  ]);

  const list = await listResidents(group.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'active');
  assert.equal(list[0].username, 'IStarred');

  // Calling upsertDiscoveredResident with a new name updates name but keeps active status
  const updated = await upsertDiscoveredResident(group.id, { id: 777, first_name: 'Maksym', username: 'IStarred' });
  assert.equal(updated.status, 'active');
  assert.equal(updated.displayName, 'Maksym');

  // Multiple manual residents with NULL tgUserId are still allowed
  await addManualResident(group.id, 'Guest 1');
  await addManualResident(group.id, 'Guest 2');
  assert.equal((await listResidents(group.id)).length, 3);
});

test('ensureGroup handles concurrent calls without duplicating or throwing', async () => {
  resetMockState();
  const results = await Promise.all([
    ensureGroup({ id: -4002, title: 'Concurrent Flat' }),
    ensureGroup({ id: -4002, title: 'Concurrent Flat' }),
  ]);
  assert.equal(results[0].id, results[1].id);
});

test('deduplicateAllData merges duplicate residents, remaps references, and fixes duplicate cycles', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -4003, title: 'Legacy Dupes' });

  // Seed duplicate resident rows directly (bypassing unique index as legacy DB state would have)
  const dupDiscovered = seedRawRow(residents, {
    groupId: group.id,
    tgUserId: 500,
    username: 'IStarred',
    contactNumber: 'Room 5',
    displayName: 'Макс',
    status: 'discovered',
    isBotAdmin: true,
    sortOrder: 0,
    createdAt: 100,
  });
  const activeWinner = seedRawRow(residents, {
    groupId: group.id,
    tgUserId: 500,
    username: null,
    contactNumber: null,
    displayName: 'Макс',
    status: 'active',
    isBotAdmin: false,
    sortOrder: 1,
    createdAt: 200,
  });

  // Point treasurer & records at the losing duplicate row
  await db.update(groupsRef()).set({ treasurerResidentId: dupDiscovered.id }).where(eq(groupsRef().id, group.id)).run();
  const c1 = seedRawRow(cycles, {
    groupId: group.id,
    cycleNumber: 1,
    rotationModeUsed: 'shift',
    status: 'active',
    messageId: null,
    createdAt: 100,
  });
  const c1Dup = seedRawRow(cycles, {
    groupId: group.id,
    cycleNumber: 1,
    rotationModeUsed: 'shift',
    status: 'active',
    messageId: 999,
    createdAt: 101,
  });
  seedRawRow(cycleAssignments, {
    cycleId: c1Dup.id,
    groupId: group.id,
    sectionId: 1,
    residentId: dupDiscovered.id,
    sectionName: 'Kitchen',
    tasks: [],
    isRest: false,
    status: 'pending',
    completedByAdmin: false,
    wasOverdue: false,
  });
  seedRawRow(purchases, {
    groupId: group.id,
    itemName: 'Soap',
    assignMode: 'pinned',
    assignedResidentId: dupDiscovered.id,
    boughtByResidentId: dupDiscovered.id,
    reimbursePayerResidentId: dupDiscovered.id,
    scheduleForNextCycle: false,
    status: 'pending',
    reimburseStatus: 'none',
    createdAt: 100,
  });
  seedRawRow(swapRequests, {
    groupId: group.id,
    cycleId: c1Dup.id,
    fromAssignmentId: 1,
    toAssignmentId: null,
    fromResidentId: dupDiscovered.id,
    toResidentId: activeWinner.id,
    status: 'pending',
    createdAt: 100,
  });
  // Also an extra active cycle with a higher cycleNumber
  seedRawRow(cycles, {
    groupId: group.id,
    cycleNumber: 2,
    rotationModeUsed: 'shift',
    status: 'active',
    messageId: 1000,
    createdAt: 200,
  });

  await dedupTask({}, {});

  const remainingRes = await listResidents(group.id);
  assert.equal(remainingRes.length, 1);
  assert.equal(remainingRes[0].id, activeWinner.id);
  assert.equal(remainingRes[0].status, 'active');
  assert.equal(remainingRes[0].contactNumber, 'Room 5');
  assert.equal(remainingRes[0].username, 'IStarred');
  assert.equal(remainingRes[0].isBotAdmin, true);

  const gAfter = await getGroupById(group.id);
  assert.equal(gAfter.treasurerResidentId, activeWinner.id);

  const asgnsAfter = await db.select().from(cycleAssignments).where(eq(cycleAssignments.groupId, group.id)).all();
  assert.equal(asgnsAfter[0].residentId, activeWinner.id);

  const purchasesAfter = await db.select().from(purchases).where(eq(purchases.groupId, group.id)).all();
  assert.equal(purchasesAfter[0].assignedResidentId, activeWinner.id);
  assert.equal(purchasesAfter[0].boughtByResidentId, activeWinner.id);
  assert.equal(purchasesAfter[0].reimbursePayerResidentId, activeWinner.id);

  const swapsAfter = await db.select().from(swapRequests).where(eq(swapRequests.groupId, group.id)).all();
  assert.equal(swapsAfter[0].fromResidentId, activeWinner.id);

  // Cycle #1 duplicate (without messageId) removed; only Cycle #2 remains active
  const cyclesAfter = await db.select().from(cycles).where(eq(cycles.groupId, group.id)).all();
  assert.equal(cyclesAfter.length, 2);
  const activeAfter = cyclesAfter.filter((c) => c.status === 'active');
  assert.equal(activeAfter.length, 1);
  assert.equal(activeAfter[0].cycleNumber, 2);
  assert.ok(c1.id !== c1Dup.id);
});

import { groups } from '../tgcloud/schema.js';
function groupsRef() {
  return groups;
}

test('double-tapping p:bg and p:rf only triggers one DM prompt and one reimbursement notice', async () => {
  resetMockState({
    apiHandler: (method) => {
      if (method === 'getChatMember') return { status: 'member' };
    },
  });

  const group = await ensureGroup({ id: -4004, title: 'Double Tap House' });
  const bob = await enrollResident(group.id, { id: 801, first_name: 'Bob' });
  const p = await createAndPostPurchase(group, { itemName: 'Detergent', assignMode: 'pinned', pinnedResidentId: bob.id });

  await Promise.all([
    handlePurchaseCallback(
      { id: 'bg1', from: { id: 801, first_name: 'Bob' }, message: { chat: { id: -4004, type: 'supergroup' }, message_id: p.groupMessageId } },
      ['p', 'bg', String(p.id)],
    ),
    handlePurchaseCallback(
      { id: 'bg2', from: { id: 801, first_name: 'Bob' }, message: { chat: { id: -4004, type: 'supergroup' }, message_id: p.groupMessageId } },
      ['p', 'bg', String(p.id)],
    ),
  ]);
  const dmPrompts = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 801);
  assert.equal(dmPrompts.length, 1);

  await handlePurchaseCostReply(
    { chat: { id: 801, type: 'private' }, from: { id: 801, first_name: 'Bob' }, message_id: 10, text: '100' },
    { type: 'purchase_cost', groupId: group.id, purchaseId: p.id },
  );

  const groupBeforeRf = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -4004).length;
  await Promise.all([
    handlePurchaseCallback(
      { id: 'rf1', from: { id: 801, first_name: 'Bob' }, message: { chat: { id: 801, type: 'private' }, message_id: 11 } },
      ['p', 'rf', String(p.id)],
    ),
    handlePurchaseCallback(
      { id: 'rf2', from: { id: 801, first_name: 'Bob' }, message: { chat: { id: 801, type: 'private' }, message_id: 11 } },
      ['p', 'rf', String(p.id)],
    ),
  ]);
  const groupAfterRf = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -4004).length;
  assert.equal(groupAfterRf, groupBeforeRf + 1);
});

test('double-tapping g:st reuses pending swap and double-tapping g:sa executes swap only once', async () => {
  resetMockState({
    apiHandler: (method) => {
      if (method === 'getChatMember') return { status: 'member' };
    },
  });

  const group = await ensureGroup({ id: -4005, title: 'Swap Race House' });
  const alice = await enrollResident(group.id, { id: 901, first_name: 'Alice' });
  const bob = await enrollResident(group.id, { id: 902, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen', tasks: ['Floor'], peopleNeeded: 1 });
  await createSection(group.id, { name: 'Bath', tasks: ['Sink'], peopleNeeded: 1 });

  const { assignments } = await generateAndPostSchedule(group.id);
  const aliceAsgn = assignments.find((a) => a.residentId === alice.id);

  await handleGroupCallback(
    { id: 'st1', from: { id: 901, first_name: 'Alice' }, message: { chat: { id: 901, type: 'private' }, message_id: 10 } },
    ['g', 'st', String(aliceAsgn.id), String(bob.id)],
  );
  await handleGroupCallback(
    { id: 'st2', from: { id: 901, first_name: 'Alice' }, message: { chat: { id: 901, type: 'private' }, message_id: 10 } },
    ['g', 'st', String(aliceAsgn.id), String(bob.id)],
  );

  const pendingSwaps = await db.select().from(swapRequests).where(eq(swapRequests.groupId, group.id)).all();
  assert.equal(pendingSwaps.length, 1);

  const swapId = pendingSwaps[0].id;
  await Promise.all([
    handleGroupCallback(
      { id: 'sa1', from: { id: 902, first_name: 'Bob' }, message: { chat: { id: 902, type: 'private' }, message_id: 20 } },
      ['g', 'sa', String(swapId)],
    ),
    handleGroupCallback(
      { id: 'sa2', from: { id: 902, first_name: 'Bob' }, message: { chat: { id: 902, type: 'private' }, message_id: 20 } },
      ['g', 'sa', String(swapId)],
    ),
  ]);

  // Verify swap message was only accepted once
  const acceptNotifications = getApiCalls('sendMessage').filter(
    (c) => c.params.chat_id === 901 && c.params.text.includes('accepted'),
  );
  assert.equal(acceptNotifications.length, 1);
  assert.ok(deduplicateAllData);
});
