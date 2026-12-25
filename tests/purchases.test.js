import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls } from './mockSdk.js';
import {
  ensureGroup,
  enrollResident,
  updateGroup,
  getPurchaseById,
} from '../tgcloud/lib/dbHelpers.js';
import {
  createAndPostPurchase,
  handlePurchaseCallback,
  handlePurchaseCostReply,
  parseCostAmount,
} from '../tgcloud/lib/purchaseEngine.js';

test('parseCostAmount accepts integer, decimal dot, and decimal comma', () => {
  assert.equal(parseCostAmount('250'), 250);
  assert.equal(parseCostAmount('99.50 UAH'), 99.5);
  assert.equal(parseCostAmount('120,75'), 120.75);
  assert.equal(parseCostAmount('abc'), null);
  assert.equal(parseCostAmount('0'), null);
});

test('open purchase claim -> bought -> cost+receipt -> joint fund Treasurer -> compensated', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 101 ? 'creator' : 'member' };
      }
    },
  });

  const group = await ensureGroup({ id: -1001, title: 'Sunny Coliving' });
  const alice = await enrollResident(group.id, { id: 101, first_name: 'Alice' });
  const bob = await enrollResident(group.id, { id: 102, first_name: 'Bob' });
  const updatedGroup = await updateGroup(group.id, { treasurerResidentId: alice.id, currency: 'UAH' });

  // 1. Create open purchase
  const p = await createAndPostPurchase(updatedGroup, { itemName: 'Dish soap', assignMode: 'open' });
  assert.equal(p.assignedResidentId, null);

  // 2. Bob claims it
  await handlePurchaseCallback(
    { id: 'cb1', from: { id: 102, first_name: 'Bob' }, message: { chat: { id: -1001 }, message_id: p.groupMessageId } },
    ['p', 'cl', String(p.id)],
  );
  let cur = await getPurchaseById(p.id);
  assert.equal(cur.assignedResidentId, bob.id);

  // 3. Bob marks it Bought
  await handlePurchaseCallback(
    { id: 'cb2', from: { id: 102, first_name: 'Bob' }, message: { chat: { id: -1001 }, message_id: p.groupMessageId } },
    ['p', 'bg', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.status, 'bought');

  // 4. Bob replies with cost & receipt photo
  await handlePurchaseCostReply(
    {
      chat: { id: -1001 },
      from: { id: 102, first_name: 'Bob' },
      message_id: 555,
      caption: '185,50',
      photo: [{ file_id: 'small' }, { file_id: 'receipt_big' }],
    },
    { type: 'purchase_cost', groupId: group.id, purchaseId: p.id },
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.costAmount, 185.5);
  assert.equal(cur.receiptFileId, 'receipt_big');

  // 5. Bob requests reimbursement from Joint Fund (defaults to Treasurer Alice)
  await handlePurchaseCallback(
    { id: 'cb3', from: { id: 102, first_name: 'Bob' }, message: { chat: { id: -1001 }, message_id: 556 } },
    ['p', 'rf', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'requested');
  assert.equal(cur.reimbursePayerResidentId, alice.id);

  // 6. Treasurer Alice marks it compensated
  await handlePurchaseCallback(
    { id: 'cb4', from: { id: 101, first_name: 'Alice' }, message: { chat: { id: -1001 }, message_id: 556 } },
    ['p', 'pd', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'compensated');
  assert.ok(cur.reimbursePaidAt > 0);
  assert.ok(getApiCalls('sendMessage').length >= 1);
});

test('buyer can suggest a specific roommate to compensate from joint fund', async () => {
  resetMockState({
    apiHandler: (method) => {
      if (method === 'getChatMember') return { status: 'member' };
    },
  });

  const group = await ensureGroup({ id: -1002, title: 'Loft' });
  const bob = await enrollResident(group.id, { id: 201, first_name: 'Bob' });
  const cara = await enrollResident(group.id, { id: 202, first_name: 'Cara' });
  const p = await createAndPostPurchase(group, { itemName: 'Toilet paper', assignMode: 'pinned', pinnedResidentId: bob.id });

  await handlePurchaseCallback(
    { id: 'c1', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: -1002 }, message_id: p.groupMessageId } },
    ['p', 'bg', String(p.id)],
  );
  await handlePurchaseCostReply(
    { chat: { id: -1002 }, from: { id: 201, first_name: 'Bob' }, message_id: 10, text: '320' },
    { type: 'purchase_cost', groupId: group.id, purchaseId: p.id },
  );

  // Suggest Cara specifically
  await handlePurchaseCallback(
    { id: 'c2', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: -1002 }, message_id: 11 } },
    ['p', 'pp', String(p.id), String(cara.id)],
  );
  let cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'requested');
  assert.equal(cur.reimbursePayerResidentId, cara.id);

  // Non-admin/non-buyer/non-payer cannot mark compensated
  await handlePurchaseCallback(
    { id: 'c3', from: { id: 999, first_name: 'Stranger' }, message: { chat: { id: -1002 }, message_id: 11 } },
    ['p', 'pd', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'requested');

  // Cara marks compensated
  await handlePurchaseCallback(
    { id: 'c4', from: { id: 202, first_name: 'Cara' }, message: { chat: { id: -1002 }, message_id: 11 } },
    ['p', 'pd', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'compensated');
});
