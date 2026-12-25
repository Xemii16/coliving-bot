import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls } from './mockSdk.js';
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
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { cycles } from '../tgcloud/schema.js';

test('onboarding -> generate -> self-check -> admin check-off override -> duty swap', async () => {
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

  const aliceAsgn = assignments.find((a) => a.residentId === alice.id);
  const bobAsgn = assignments.find((a) => a.residentId === bob.id);
  assert.ok(aliceAsgn && bobAsgn);

  // Resident Bob marks own task done (trust_admin default)
  await handleGroupCallback(
    { id: 'c1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: -2001 }, message_id: cycle.messageId } },
    ['g', 'dn', String(bobAsgn.id)],
  );
  let refreshedBob = await getAssignmentById(bobAsgn.id);
  assert.equal(refreshedBob.status, 'done');
  assert.equal(refreshedBob.completedByAdmin, false);

  // Admin checks off Alice's task (toggles pending -> done by admin -> redo -> pending)
  await handleGroupCallback(
    { id: 'c2', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2001 }, message_id: 200 } },
    ['g', 'at', String(aliceAsgn.id)],
  );
  let refreshedAlice = await getAssignmentById(aliceAsgn.id);
  assert.equal(refreshedAlice.status, 'done');
  assert.equal(refreshedAlice.completedByAdmin, true);

  await handleGroupCallback(
    { id: 'c3', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2001 }, message_id: 200 } },
    ['g', 'at', String(aliceAsgn.id)],
  );
  refreshedAlice = await getAssignmentById(aliceAsgn.id);
  assert.equal(refreshedAlice.status, 'redo');

  // Duty swap between Alice and Bob
  await handleGroupCallback(
    { id: 'c4', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2001 }, message_id: 201 } },
    ['g', 'st', String(aliceAsgn.id), String(bob.id)],
  );
  // Find created swap accept button
  const swapMsgCall = getApiCalls('editMessageText').find((c) =>
    c.params.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('g:sa:'),
  );
  assert.ok(swapMsgCall);
  const swapCbData = swapMsgCall.params.reply_markup.inline_keyboard[0][0].callback_data;

  // Bob accepts swap
  await handleGroupCallback(
    { id: 'c5', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: -2001 }, message_id: 201 } },
    swapCbData.split(':'),
  );
  const afterSwap = await listCycleAssignments(cycle.id);
  const movedAliceAsgn = afterSwap.find((a) => a.id === aliceAsgn.id);
  assert.equal(movedAliceAsgn.residentId, bob.id);
});

test('photo_required mode enforces photo proof for non-admins', async () => {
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

  // Tapping Done without photo should NOT mark done
  await handleGroupCallback(
    { id: 'p1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: -2002 }, message_id: 100 } },
    ['g', 'dn', String(bobAsgn.id)],
  );
  assert.equal((await getAssignmentById(bobAsgn.id)).status, 'pending');

  // Sending photo completes it
  await handleProofPhotoInput(
    {
      chat: { id: -2002 },
      from: { id: 2, first_name: 'Bob' },
      message_id: 300,
      photo: [{ file_id: 'thumb' }, { file_id: 'proof_full' }],
    },
    { type: 'proof_photo', groupId: group.id, assignmentId: bobAsgn.id },
  );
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
