import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls, BotApiError } from './mockSdk.js';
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
import messageHandler from '../tgcloud/handlers/message.js';
import { handleDmWizardInput } from '../tgcloud/lib/adminMenu.js';

test('parseCostAmount accepts integer, decimal dot, and decimal comma', () => {
  assert.equal(parseCostAmount('250'), 250);
  assert.equal(parseCostAmount('99.50 UAH'), 99.5);
  assert.equal(parseCostAmount('120,75'), 120.75);
  assert.equal(parseCostAmount('abc'), null);
  assert.equal(parseCostAmount('0'), null);
});

test('bought sends cost prompt to DM (not group) -> reply in DM -> request joint fund posts to group -> compensated', async () => {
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
    { id: 'cb1', from: { id: 102, first_name: 'Bob' }, message: { chat: { id: -1001, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'cl', String(p.id)],
  );
  let cur = await getPurchaseById(p.id);
  assert.equal(cur.assignedResidentId, bob.id);

  // 3. Bob marks it Bought -> prompt goes to DM (102), NOT group (-1001)
  const groupSendsBefore = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1001).length;
  await handlePurchaseCallback(
    { id: 'cb2', from: { id: 102, first_name: 'Bob' }, message: { chat: { id: -1001, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'bg', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.status, 'bought');
  const groupSendsAfter = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1001).length;
  assert.equal(groupSendsAfter, groupSendsBefore, 'No cost prompt should be sent to group chat');
  const dmPrompts = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 102);
  assert.equal(dmPrompts.length, 1);

  // 4. Bob replies in DM with cost & receipt photo
  await messageHandler({
    chat: { id: 102, type: 'private' },
    from: { id: 102, first_name: 'Bob' },
    message_id: 555,
    caption: '185,50',
    photo: [{ file_id: 'small' }, { file_id: 'receipt_big' }],
  });
  cur = await getPurchaseById(p.id);
  assert.equal(cur.costAmount, 185.5);
  assert.equal(cur.receiptFileId, 'receipt_big');

  // 5. Bob requests reimbursement from DM -> notice posts to group chat (-1001) and confirms in DM
  await handlePurchaseCallback(
    { id: 'cb3', from: { id: 102, first_name: 'Bob' }, message: { chat: { id: 102, type: 'private' }, message_id: 556 } },
    ['p', 'rf', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'requested');
  assert.equal(cur.reimbursePayerResidentId, alice.id);
  const groupReimbSends = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1001);
  assert.equal(groupReimbSends.length, groupSendsBefore + 1);
  assert.ok(groupReimbSends[groupReimbSends.length - 1].params.text.includes('185.5'));

  const dmConfirmEdits = getApiCalls('editMessageText').filter((c) => c.params.chat_id === 102);
  assert.ok(dmConfirmEdits.some((c) => c.params.text.includes('Sunny Coliving')));

  // 6. Treasurer Alice marks it compensated in group
  await handlePurchaseCallback(
    { id: 'cb4', from: { id: 101, first_name: 'Alice' }, message: { chat: { id: -1001, type: 'supergroup' }, message_id: cur.reimburseMessageId } },
    ['p', 'pd', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'compensated');
  assert.ok(cur.reimbursePaidAt > 0);
});

test('when DM is blocked (403), no group prompt is sent and /start cost_<id> opens DM flow', async () => {
  let dmBlocked = true;
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: 'member' };
      if (method === 'sendMessage' && params.chat_id === 301 && dmBlocked) {
        throw new BotApiError(403, "Forbidden: bot can't initiate conversation with a user");
      }
    },
  });

  const group = await ensureGroup({ id: -1003, title: 'Blocked DM House' });
  const bob = await enrollResident(group.id, { id: 301, first_name: 'Bob' });
  const p = await createAndPostPurchase(group, { itemName: 'Trash bags', assignMode: 'pinned', pinnedResidentId: bob.id });
  const groupSendsBefore = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1003).length;

  await handlePurchaseCallback(
    { id: 'cb_blk', from: { id: 301, first_name: 'Bob' }, message: { chat: { id: -1003, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'bg', String(p.id)],
  );

  // No prompt spam in group
  const groupSendsAfter = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1003).length;
  assert.equal(groupSendsAfter, groupSendsBefore);

  // Group card edit contains deep-link button to enter cost in DM
  const cardEdit = getApiCalls('editMessageText').find((c) => c.params.message_id === p.groupMessageId);
  assert.ok(cardEdit);
  const url = cardEdit.params.reply_markup?.inline_keyboard?.[0]?.[0]?.url;
  assert.equal(url, `https://t.me/test_coliving_bot?start=cost_${p.id}`);

  // Alert toast instructs user to open DM button
  const ans = getApiCalls('answerCallbackQuery').at(-1);
  assert.equal(ans.params.show_alert, true);

  // User clicks deep-link (/start cost_<id>) in DM
  dmBlocked = false;
  await messageHandler({
    chat: { id: 301, type: 'private' },
    from: { id: 301, first_name: 'Bob' },
    message_id: 90,
    text: `/start cost_${p.id}`,
  });
  const dmPrompt = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 301).at(-1);
  assert.ok(dmPrompt);
  assert.ok(dmPrompt.params.text.includes('Trash bags'));
});

test('buyer can suggest a specific roommate from DM to compensate from joint fund', async () => {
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
    { id: 'c1', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: -1002, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'bg', String(p.id)],
  );
  await handlePurchaseCostReply(
    { chat: { id: 201, type: 'private' }, from: { id: 201, first_name: 'Bob' }, message_id: 10, text: '320' },
    { type: 'purchase_cost', groupId: group.id, purchaseId: p.id },
  );

  // Suggest Cara specifically from DM -> posts reimbursement request to group (-1002)
  await handlePurchaseCallback(
    { id: 'c2', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: 201, type: 'private' }, message_id: 11 } },
    ['p', 'pp', String(p.id), String(cara.id)],
  );
  let cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'requested');
  assert.equal(cur.reimbursePayerResidentId, cara.id);
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === -1002 && c.params.text.includes('320')));

  // Non-admin/non-buyer/non-payer cannot mark compensated
  await handlePurchaseCallback(
    { id: 'c3', from: { id: 999, first_name: 'Stranger' }, message: { chat: { id: -1002, type: 'supergroup' }, message_id: cur.reimburseMessageId } },
    ['p', 'pd', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'requested');

  // Cara marks compensated
  await handlePurchaseCallback(
    { id: 'c4', from: { id: 202, first_name: 'Cara' }, message: { chat: { id: -1002, type: 'supergroup' }, message_id: cur.reimburseMessageId } },
    ['p', 'pd', String(p.id)],
  );
  cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'compensated');

  // Tapping Suggest Person (p:sp) in group sends picker to DM, NOT editing group card
  const editsBefore = getApiCalls('editMessageText').filter((c) => c.params.chat_id === -1002).length;
  await handlePurchaseCallback(
    { id: 'c5', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: -1002, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'sp', String(p.id)],
  );
  assert.equal(
    getApiCalls('editMessageText').filter((c) => c.params.chat_id === -1002).length,
    editsBefore,
  );
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === 201 && c.params.reply_markup?.inline_keyboard?.length > 0));
});

test('admin purchase wizard only offers immediate (now) or recurring every N days', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
    },
  });

  const group = await ensureGroup({ id: -1009, title: 'Simple Purchases' });
  await handleDmWizardInput(
    { from: { id: 1 }, chat: { id: 1, type: 'private' }, text: 'Sponges' },
    { step: 'pur_add_item', groupId: group.id },
  );

  const prompt = getApiCalls('sendMessage').at(-1);
  const rows = prompt.params.reply_markup.inline_keyboard;
  const callbacks = rows.map((r) => r[0].callback_data);
  assert.deepEqual(callbacks, [
    `a:ptm:${group.id}:n`,
    `a:ptm:${group.id}:d`,
    `a:p:${group.id}`,
  ]);
});
