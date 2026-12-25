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

test('cost entry offers only Request Joint Fund or No reimbursement needed, and p:nr clears buttons', async () => {
  resetMockState({
    apiHandler: (method) => {
      if (method === 'getChatMember') return { status: 'member' };
    },
  });

  const group = await ensureGroup({ id: -1002, title: 'Loft' });
  const bob = await enrollResident(group.id, { id: 201, first_name: 'Bob' });
  const p = await createAndPostPurchase(group, { itemName: 'Toilet paper', assignMode: 'pinned', pinnedResidentId: bob.id });

  await handlePurchaseCallback(
    { id: 'c1', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: -1002, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'bg', String(p.id)],
  );
  await handlePurchaseCostReply(
    { chat: { id: 201, type: 'private' }, from: { id: 201, first_name: 'Bob' }, message_id: 10, text: '320' },
    { type: 'purchase_cost', groupId: group.id, purchaseId: p.id },
  );

  const savedDm = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 201).at(-1);
  const cbs = savedDm.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(cbs, [`p:rf:${p.id}`, `p:nr:${p.id}`]);

  // Clicking "No reimbursement needed" sets reimburseStatus = 'skipped' and clears buttons on group card
  await handlePurchaseCallback(
    { id: 'c2', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: 201, type: 'private' }, message_id: 11 } },
    ['p', 'nr', String(p.id)],
  );
  const cur = await getPurchaseById(p.id);
  assert.equal(cur.reimburseStatus, 'skipped');
  const cardEdit = getApiCalls('editMessageText').filter((c) => c.params.message_id === p.groupMessageId).at(-1);
  assert.deepEqual(cardEdit.params.reply_markup.inline_keyboard, []);
});

test('Choose Buyer (p:as) opens DM picker (zero group spam), reassigns purchase, and notifies new buyer', async () => {
  resetMockState({
    apiHandler: (method) => {
      if (method === 'getChatMember') return { status: 'member' };
    },
  });

  const group = await ensureGroup({ id: -1004, title: 'Share House' });
  const bob = await enrollResident(group.id, { id: 201, first_name: 'Bob' });
  const cara = await enrollResident(group.id, { id: 202, first_name: 'Cara', username: 'cara_ok' });
  const p = await createAndPostPurchase(group, { itemName: 'Dish tabs', assignMode: 'pinned', pinnedResidentId: bob.id });
  const groupSendsBefore = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1004).length;

  // Bob taps Choose Buyer on the group card -> picker goes to Bob's DM
  await handlePurchaseCallback(
    { id: 'as1', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: -1004, type: 'supergroup' }, message_id: p.groupMessageId } },
    ['p', 'as', String(p.id)],
  );
  assert.equal(getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1004).length, groupSendsBefore);

  const pickerMsg = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 201).at(-1);
  assert.ok(pickerMsg);
  const caraBtn = pickerMsg.params.reply_markup.inline_keyboard.flat().find((b) => b.callback_data === `p:ab:${p.id}:${cara.id}`);
  assert.ok(caraBtn);
  assert.ok(caraBtn.text.includes('Cara (@cara_ok)'));

  // Bob picks Cara -> updates purchase, edits group card in-place, notifies Cara in DM
  await handlePurchaseCallback(
    { id: 'ab1', from: { id: 201, first_name: 'Bob' }, message: { chat: { id: 201, type: 'private' }, message_id: 20 } },
    ['p', 'ab', String(p.id), String(cara.id)],
  );
  const updated = await getPurchaseById(p.id);
  assert.equal(updated.assignedResidentId, cara.id);
  assert.equal(updated.assignMode, 'pinned');
  assert.equal(getApiCalls('sendMessage').filter((c) => c.params.chat_id === -1004).length, groupSendsBefore);
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === 202 && c.params.text.includes('Dish tabs')));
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
