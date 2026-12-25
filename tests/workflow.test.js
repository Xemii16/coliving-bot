import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls, BotApiError } from './mockSdk.js';
import {
  ensureGroup,
  enrollResident,
  createSection,
  updateGroup,
  getAssignmentById,
  listCycleAssignments,
  getCycleById,
} from '../tgcloud/lib/dbHelpers.js';
import { generateAndPostSchedule } from '../tgcloud/lib/scheduleEngine.js';
import { handleGroupCallback, handleProofPhotoInput } from '../tgcloud/lib/groupActions.js';
import schedulerTick from '../tgcloud/tasks/schedulerTick.js';
import myChatMemberHandler from '../tgcloud/handlers/my_chat_member.js';
import messageHandler from '../tgcloud/handlers/message.js';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { cycles } from '../tgcloud/schema.js';

test('onboarding -> generate -> self-check -> admin check-off override -> duty swap (zero group spam)', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 1 ? 'creator' : 'member' };
      }
    },
  });

  // Bot added to group
  await myChatMemberHandler({
    chat: { id: -2001, type: 'supergroup', title: 'Kyiv Flat' },
    old_chat_member: { status: 'left' },
    new_chat_member: { status: 'member' },
  });
  assert.ok(getApiCalls('sendMessage').length >= 1);

  const group = await ensureGroup({ id: -2001, title: 'Kyiv Flat' });
  const alice = await enrollResident(group.id, { id: 1, first_name: 'Alice' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen: Floor & Sink', tasks: ['Floor', 'Sink'], peopleNeeded: 1 });
  await createSection(group.id, { name: 'Bathroom', tasks: ['Shower', 'Toilet'], peopleNeeded: 1 });

  const { cycle, assignments } = await generateAndPostSchedule(group.id, { nowSec: 1700000000 });
  assert.equal(assignments.length, 2);

  const groupSendsAfterSchedule = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2001).length;

  // Join button toast only — zero group spam
  await handleGroupCallback(
    { id: 'cj', from: { id: 3, first_name: 'Cara' }, message: { chat: { id: -2001, type: 'supergroup' }, message_id: cycle.messageId } },
    ['g', 'jn', String(group.id)],
  );

  // My Tasks -> sent to DM (2), zero group messages
  await handleGroupCallback(
    { id: 'cm', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: -2001, type: 'supergroup' }, message_id: cycle.messageId } },
    ['g', 'my', String(cycle.id)],
  );
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === 2));

  // Admin check-off menu -> sent to admin DM (1), zero group messages
  await handleGroupCallback(
    { id: 'cao', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2001, type: 'supergroup' }, message_id: cycle.messageId } },
    ['g', 'ao', String(cycle.id)],
  );
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === 1));

  // Swap menu -> sent to requester DM (1), zero group messages
  await handleGroupCallback(
    { id: 'csw', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2001, type: 'supergroup' }, message_id: cycle.messageId } },
    ['g', 'sw', String(cycle.id)],
  );

  const aliceAsgn = assignments.find((a) => a.residentId === alice.id);
  const bobAsgn = assignments.find((a) => a.residentId === bob.id);
  assert.ok(aliceAsgn && bobAsgn);

  // Resident Bob marks own task done (trust_admin default)
  await handleGroupCallback(
    { id: 'c1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 199 } },
    ['g', 'dn', String(bobAsgn.id)],
  );
  let refreshedBob = await getAssignmentById(bobAsgn.id);
  assert.equal(refreshedBob.status, 'done');
  assert.equal(refreshedBob.completedByAdmin, false);

  // Admin checks off Alice's task in DM (toggles pending -> done by admin -> redo)
  await handleGroupCallback(
    { id: 'c2', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 200 } },
    ['g', 'at', String(aliceAsgn.id)],
  );
  let refreshedAlice = await getAssignmentById(aliceAsgn.id);
  assert.equal(refreshedAlice.status, 'done');
  assert.equal(refreshedAlice.completedByAdmin, true);

  await handleGroupCallback(
    { id: 'c3', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 200 } },
    ['g', 'at', String(aliceAsgn.id)],
  );
  refreshedAlice = await getAssignmentById(aliceAsgn.id);
  assert.equal(refreshedAlice.status, 'redo');

  // Duty swap request sent privately to Bob's DM (2)
  await handleGroupCallback(
    { id: 'c4', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 201 } },
    ['g', 'st', String(aliceAsgn.id), String(bob.id)],
  );
  const swapDmCall = getApiCalls('sendMessage').find(
    (c) => c.params.chat_id === 2 && c.params.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('g:sa:'),
  );
  assert.ok(swapDmCall, 'Swap request should be sent to Bob DM');
  const swapCbData = swapDmCall.params.reply_markup.inline_keyboard[0][0].callback_data;

  // Bob accepts swap in DM
  await handleGroupCallback(
    { id: 'c5', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 202 } },
    swapCbData.split(':'),
  );
  const afterSwap = await listCycleAssignments(cycle.id);
  const movedAliceAsgn = afterSwap.find((a) => a.id === aliceAsgn.id);
  assert.equal(movedAliceAsgn.residentId, bob.id);

  // Confirm ZERO extra messages were spammed into the group chat!
  const groupSendsFinal = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2001).length;
  assert.equal(groupSendsFinal, groupSendsAfterSchedule);
});

test('swap request falls back to group when target DM is blocked (403)', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'sendMessage' && params.chat_id === 2) {
        throw new BotApiError(403, "Forbidden: bot can't initiate conversation");
      }
    },
  });

  const group = await ensureGroup({ id: -2010, title: 'Fallback House' });
  const alice = await enrollResident(group.id, { id: 1, first_name: 'Alice' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen', tasks: ['Floor'], peopleNeeded: 1 });
  await createSection(group.id, { name: 'Bath', tasks: ['Sink'], peopleNeeded: 1 });

  const { assignments } = await generateAndPostSchedule(group.id);
  const aliceAsgn = assignments.find((a) => a.residentId === alice.id);
  const groupBefore = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2010).length;

  await handleGroupCallback(
    { id: 'fb1', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 300 } },
    ['g', 'st', String(aliceAsgn.id), String(bob.id)],
  );

  const groupAfter = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2010);
  assert.equal(groupAfter.length, groupBefore + 1);
  assert.ok(groupAfter.at(-1).params.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('g:sa:'));
});

test('group slash commands route replies to DM and fall back to compact link when blocked', async () => {
  let dmBlocked = false;
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
      if (method === 'sendMessage' && params.chat_id === 1 && dmBlocked) {
        throw new BotApiError(403, "Forbidden: bot can't initiate conversation");
      }
    },
  });

  const group = await ensureGroup({ id: -2020, title: 'Quiet Group' });
  await enrollResident(group.id, { id: 1, first_name: 'Alice' });
  await createSection(group.id, { name: 'Kitchen', tasks: ['Clean'], peopleNeeded: 1 });
  await generateAndPostSchedule(group.id);

  const groupBefore = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2020).length;

  for (const cmd of ['/my', '/purchases', '/stats', '/help', '/admin']) {
    await messageHandler({
      chat: { id: -2020, type: 'supergroup', title: 'Quiet Group' },
      from: { id: 1, first_name: 'Alice' },
      message_id: 10,
      text: cmd,
    });
  }

  // Zero group messages while DM is open!
  assert.equal(
    getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2020).length,
    groupBefore,
  );
  assert.ok(getApiCalls('sendMessage').filter((c) => c.params.chat_id === 1).length >= 5);

  // When DM is blocked, /stats posts compact deep-link fallback in group
  dmBlocked = true;
  await messageHandler({
    chat: { id: -2020, type: 'supergroup', title: 'Quiet Group' },
    from: { id: 1, first_name: 'Alice' },
    message_id: 11,
    text: '/stats',
  });
  const fallbackCall = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2020).at(-1);
  assert.equal(
    fallbackCall.params.reply_markup?.inline_keyboard?.[0]?.[0]?.url,
    `https://t.me/test_coliving_bot?start=stats_${group.id}`,
  );

  // Deep link /start stats_<gid> delivers stats in DM once opened
  dmBlocked = false;
  await messageHandler({
    chat: { id: 1, type: 'private' },
    from: { id: 1, first_name: 'Alice' },
    message_id: 12,
    text: `/start stats_${group.id}`,
  });
  const lastDm = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 1).at(-1);
  assert.ok(lastDm.params.text.includes('Coliving Stats'));
});

test('photo_required mode prompts in DM and enforces photo proof for non-admins', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
    },
  });

  const group = await ensureGroup({ id: -2002, title: 'Strict House' });
  await updateGroup(group.id, { verifyMode: 'photo_required' });
  await enrollResident(group.id, { id: 1, first_name: 'Admin' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen', tasks: ['Floor'], peopleNeeded: 1 });
  await createSection(group.id, { name: 'Hall', tasks: ['Sweep'], peopleNeeded: 1 });

  const { assignments } = await generateAndPostSchedule(group.id);
  const bobAsgn = assignments.find((a) => a.residentId === bob.id);
  const groupBefore = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2002).length;

  // Tapping Done without photo prompts in Bob's DM (zero group spam) and does NOT mark done
  await handleGroupCallback(
    { id: 'p1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: -2002, type: 'supergroup' }, message_id: 100 } },
    ['g', 'dn', String(bobAsgn.id)],
  );
  assert.equal((await getAssignmentById(bobAsgn.id)).status, 'pending');
  assert.equal(getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2002).length, groupBefore);
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === 2));

  // Sending photo in DM completes it
  await messageHandler({
    chat: { id: 2, type: 'private' },
    from: { id: 2, first_name: 'Bob' },
    message_id: 300,
    photo: [{ file_id: 'thumb' }, { file_id: 'proof_full' }],
  });
  const doneAsgn = await getAssignmentById(bobAsgn.id);
  assert.equal(doneAsgn.status, 'done');
  assert.equal(doneAsgn.proofPhotoFileId, 'proof_full');
});

test('schedulerTick sends pre-deadline reminder and overdue ping once each', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -2003, title: 'Cron House' });
  await updateGroup(group.id, {
    deadlineHours: 24,
    reminderBeforeHours: 6,
    overduePingEnabled: true,
    cadenceType: 'manual',
  });
  await enrollResident(group.id, { id: 10, first_name: 'Olena' });
  await createSection(group.id, { name: 'Kitchen', tasks: ['Clean'], peopleNeeded: 1 });

  const now = Math.floor(Date.now() / 1000);
  const { cycle } = await generateAndPostSchedule(group.id, { nowSec: now });

  // Move deadline to 2h from now -> inside reminder window
  await db.update(cycles).set({ deadlineAt: now + 2 * 3600 }).where(eq(cycles.id, cycle.id)).run();
  await schedulerTick({}, {});
  let c = await getCycleById(cycle.id);
  assert.ok(c.reminderSentAt > 0);
  assert.equal(c.overdueSentAt, null);

  // Move deadline to 1h ago -> triggers overdue ping
  await db.update(cycles).set({ deadlineAt: now - 3600 }).where(eq(cycles.id, cycle.id)).run();
  await schedulerTick({}, {});
  c = await getCycleById(cycle.id);
  assert.ok(c.overdueSentAt > 0);

  const sendsBefore = getApiCalls('sendMessage').length;
  // Running again should not duplicate overdue ping
  await schedulerTick({}, {});
  assert.equal(getApiCalls('sendMessage').length, sendsBefore);
});
