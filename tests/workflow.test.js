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
import { handleGroupCallback } from '../tgcloud/lib/groupActions.js';
import schedulerTick, { evaluateSmartReminderStage } from '../tgcloud/tasks/schedulerTick.js';
import { zonedDateTimeToUnix } from '../tgcloud/lib/time.js';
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

  // Schedule message keyboard has strictly 1 row with only Done (g:my) and Swap (g:sw) — no admin buttons
  const scheduleCall = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2001).at(-1);
  assert.equal(scheduleCall.params.reply_markup.inline_keyboard.length, 1);
  assert.deepEqual(
    scheduleCall.params.reply_markup.inline_keyboard[0].map((b) => b.callback_data),
    [`g:my:${cycle.id}`, `g:sw:${cycle.id}`],
  );
  assert.ok(scheduleCall.params.reply_markup.inline_keyboard[0].every((b) => !b.url));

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

test('My Tasks shows only Mark Done (no photo button) and marks done directly regardless of legacy verifyMode', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
    },
  });

  const group = await ensureGroup({ id: -2002, title: 'Trust House' });
  await updateGroup(group.id, { verifyMode: 'photo_required' });
  await enrollResident(group.id, { id: 1, first_name: 'Admin' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen' });
  await createSection(group.id, { name: 'Hall' });

  const { cycle, assignments } = await generateAndPostSchedule(group.id);
  const bobAsgn = assignments.find((a) => a.residentId === bob.id);

  // My Tasks in DM has only g:dn (no g:ph photo button)
  await handleGroupCallback(
    { id: 'mt1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: -2002, type: 'supergroup' }, message_id: cycle.messageId } },
    ['g', 'my', String(cycle.id)],
  );
  const dmMy = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 2).at(-1);
  const cbs = dmMy.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(cbs, [`g:dn:${bobAsgn.id}`]);

  // Tapping Done immediately marks task done (no photo prompt, no admin review queue)
  await handleGroupCallback(
    { id: 'p1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 100 } },
    ['g', 'dn', String(bobAsgn.id)],
  );
  const doneAsgn = await getAssignmentById(bobAsgn.id);
  assert.equal(doneAsgn.status, 'done');
  assert.equal(doneAsgn.completedByAdmin, false);
});

test('smart reminders respect quiet hours, send DM-first stages, skip earlier stages, and fire last_call/overdue once', async () => {
  // Pure stage checks
  const sun10 = zonedDateTimeToUnix(2026, 12, 27, 10, 0, 'Europe/Kyiv');
  const nextSun10 = zonedDateTimeToUnix(2027, 1, 3, 10, 0, 'Europe/Kyiv');
  const weeklyGroup = {
    timezone: 'Europe/Kyiv',
    deadlineMode: 'next_schedule',
    cadenceType: 'weekly',
    reminderBeforeHours: 12,
    overduePingEnabled: true,
  };
  const freshCycle = {
    createdAt: sun10,
    deadlineAt: nextSun10,
    midReminderSentAt: null,
    reminderSentAt: null,
    overdueSentAt: null,
  };

  // Quiet hours (03:00 Kyiv) suppress reminders even inside last_call window
  assert.equal(
    evaluateSmartReminderStage(weeklyGroup, freshCycle, nextSun10 - 3 * 3600),
    zonedDateTimeToUnix(2027, 1, 3, 7, 0, 'Europe/Kyiv') === nextSun10 - 3 * 3600 ? null : 'last_call',
  );
  // Anti-spam: if jumped straight to 2h before deadline (08:00 is quiet, so test fixed_hours overdue at 12:00)
  const fixedGroup = {
    timezone: 'Europe/Kyiv',
    deadlineMode: 'fixed_hours',
    cadenceType: 'manual',
    reminderBeforeHours: 12,
    overduePingEnabled: true,
  };
  const overdueNoon = zonedDateTimeToUnix(2026, 12, 29, 12, 0, 'Europe/Kyiv');
  assert.equal(
    evaluateSmartReminderStage(fixedGroup, { ...freshCycle, deadlineAt: overdueNoon - 3600 }, overdueNoon),
    'overdue',
  );

  // Full integration: reachable resident gets DM-only for mid_cycle & pre_deadline; unreachable gets group fallback on pre_deadline
  let bobDmBlocked = true;
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'sendMessage' && params.chat_id === 11 && bobDmBlocked) {
        throw new BotApiError(403, "Forbidden: bot can't initiate conversation");
      }
    },
  });

  const group = await ensureGroup({ id: -2003, title: 'Smart Reminders House' });
  await updateGroup(group.id, {
    timezone: 'Europe/Kyiv',
    deadlineMode: 'next_schedule',
    cadenceType: 'weekly',
    scheduleDow: 0,
    scheduleHour: 10,
    reminderBeforeHours: 16, // 18:00 Sat before Sun 10:00
    overduePingEnabled: true,
  });
  await enrollResident(group.id, { id: 10, first_name: 'Olena' });
  await enrollResident(group.id, { id: 11, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen' });
  await createSection(group.id, { name: 'Bath' });

  const start = zonedDateTimeToUnix(2026, 12, 27, 10, 0, 'Europe/Kyiv');
  const { cycle } = await generateAndPostSchedule(group.id, { nowSec: start });
  // Deadline should equal next Sunday 10:00
  const expectedDeadline = zonedDateTimeToUnix(2027, 1, 3, 10, 0, 'Europe/Kyiv');
  assert.equal(cycle.deadlineAt, expectedDeadline);

  const groupCountAfterPost = getApiCalls('sendMessage').filter((c) => c.params.chat_id === -2003).length;

  // Midpoint is Wed 22:00 (inside quiet hours!) -> must NOT fire at Wed 23:00
  const wed23 = zonedDateTimeToUnix(2026, 12, 30, 23, 0, 'Europe/Kyiv');
  await schedulerTick({ nowSec: wed23 }, {});
  assert.equal((await getCycleById(cycle.id)).midReminderSentAt, null);

  // Stage 1: Next morning (Thu 10:00 Kyiv) -> DM-only, zero group messages
  const thu10 = zonedDateTimeToUnix(2026, 12, 31, 10, 0, 'Europe/Kyiv');
  await schedulerTick({ nowSec: thu10 }, {});
  let c = await getCycleById(cycle.id);
  assert.equal(c.midReminderSentAt, thu10);
  assert.equal(c.reminderSentAt, null);
  assert.equal(getApiCalls('sendMessage').filter((m) => m.params.chat_id === -2003).length, groupCountAfterPost);
  const olenaMidDm = getApiCalls('sendMessage').filter((m) => m.params.chat_id === 10).at(-1);
  assert.ok(olenaMidDm.params.reply_markup.inline_keyboard[0][0].callback_data.startsWith('g:dn:'));

  // Stage 2: Pre-deadline (Sat 19:00 Kyiv) -> Olena gets DM, Bob (403) triggers single group fallback mentioning ONLY Bob
  const sat19 = zonedDateTimeToUnix(2027, 1, 2, 19, 0, 'Europe/Kyiv');
  await schedulerTick({ nowSec: sat19 }, {});
  c = await getCycleById(cycle.id);
  assert.equal(c.reminderSentAt, sat19);
  assert.equal(c.overdueSentAt, null);
  const groupAfterPre = getApiCalls('sendMessage').filter((m) => m.params.chat_id === -2003);
  assert.equal(groupAfterPre.length, groupCountAfterPost + 1);
  assert.ok(groupAfterPre.at(-1).params.text.includes('Bob'));
  assert.ok(!groupAfterPre.at(-1).params.text.includes('Olena'));
  assert.equal(groupAfterPre.at(-1).params.reply_markup.inline_keyboard.length, 1);
  assert.deepEqual(
    groupAfterPre.at(-1).params.reply_markup.inline_keyboard[0].map((b) => b.callback_data),
    [`g:my:${cycle.id}`, `g:sw:${cycle.id}`],
  );
  assert.ok(groupAfterPre.at(-1).params.reply_markup.inline_keyboard[0].every((b) => !b.url));

  // Stage 3: Last-call before next schedule (Sun 09:00 Kyiv is 1h before 10:00 -> urgent, fires even within 6h? No, 14h passed anyway)
  const sun09 = zonedDateTimeToUnix(2027, 1, 3, 9, 0, 'Europe/Kyiv');
  await schedulerTick({ nowSec: sun09 }, {});
  c = await getCycleById(cycle.id);
  assert.equal(c.overdueSentAt, sun09);
  const groupAfterLast = getApiCalls('sendMessage').filter((m) => m.params.chat_id === -2003);
  assert.equal(groupAfterLast.length, groupCountAfterPost + 2);
  assert.ok(groupAfterLast.at(-1).params.text.includes('Final Call'));
  assert.equal(groupAfterLast.at(-1).params.reply_markup.inline_keyboard.length, 1);
  assert.deepEqual(
    groupAfterLast.at(-1).params.reply_markup.inline_keyboard[0].map((b) => b.callback_data),
    [`g:my:${cycle.id}`, `g:sw:${cycle.id}`],
  );
  assert.ok(groupAfterLast.at(-1).params.reply_markup.inline_keyboard[0].every((b) => !b.url));

  // Deduplication: running again at Sun 09:15 sends nothing extra
  await schedulerTick({ nowSec: sun09 + 900 }, {});
  assert.equal(getApiCalls('sendMessage').filter((m) => m.params.chat_id === -2003).length, groupCountAfterPost + 2);
});

test('1-way cover swap lets target take extra pending task alongside their own', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
    },
  });

  const group = await ensureGroup({ id: -2030, title: 'Cover House' });
  const alice = await enrollResident(group.id, { id: 1, first_name: 'Alice' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen' });
  await createSection(group.id, { name: 'Bathroom' });

  const { cycle, assignments } = await generateAndPostSchedule(group.id);
  const aliceAsgn = assignments.find((a) => a.residentId === alice.id);
  const bobAsgn = assignments.find((a) => a.residentId === bob.id);

  // Alice taps Swap -> picker shows Bob with g:sp (since Bob has a pending task)
  await handleGroupCallback(
    { id: 'cv1', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2030, type: 'supergroup' }, message_id: cycle.messageId } },
    ['g', 'sw', String(cycle.id)],
  );
  const pickerMsg = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 1).at(-1);
  assert.equal(
    pickerMsg.params.reply_markup.inline_keyboard[0][0].callback_data,
    `g:sp:${aliceAsgn.id}:${bob.id}`,
  );

  // Alice selects Bob (g:sp) -> sees Trade (g:st:...:t) and Cover (g:st:...:c) buttons
  await handleGroupCallback(
    { id: 'cv2', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 500 } },
    ['g', 'sp', String(aliceAsgn.id), String(bob.id)],
  );
  const modeMsg = getApiCalls('editMessageText').filter((c) => c.params.chat_id === 1).at(-1);
  const modeCbs = modeMsg.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(modeCbs, [
    `g:st:${aliceAsgn.id}:${bob.id}:t`,
    `g:st:${aliceAsgn.id}:${bob.id}:c`,
  ]);

  // Alice chooses Cover (g:st:...:c) -> Bob receives cover DM
  await handleGroupCallback(
    { id: 'cv3', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 500 } },
    ['g', 'st', String(aliceAsgn.id), String(bob.id), 'c'],
  );
  const bobSwapDm = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 2).at(-1);
  assert.ok(bobSwapDm.params.text.includes('extra task'));
  const acceptCb = bobSwapDm.params.reply_markup.inline_keyboard[0][0].callback_data;

  // Bob accepts cover -> Bob owns BOTH pending assignments, Alice has 0 pending
  await handleGroupCallback(
    { id: 'cv4', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 501 } },
    acceptCb.split(':'),
  );
  const after = await listCycleAssignments(cycle.id);
  assert.equal(after.find((a) => a.id === aliceAsgn.id).residentId, bob.id);
  assert.equal(after.find((a) => a.id === bobAsgn.id).residentId, bob.id);
  assert.equal(after.filter((a) => a.residentId === alice.id && !a.isRest).length, 0);

  // Acceptance message explicitly confirms cover, and group schedule shows Bob twice
  const acceptEdit = getApiCalls('editMessageText').filter((c) => c.params.chat_id === 2).at(-1);
  assert.ok(acceptEdit.params.text.includes('Cover accepted'));
  const schedEdit = getApiCalls('editMessageText').filter((c) => c.params.chat_id === -2030).at(-1);
  const bobMentions = (schedEdit.params.text.match(/tg:\/\/user\?id=2/g) || []).length;
  assert.equal(bobMentions, 2);
});

test('cover swap handles target already done before request and done between request and accept', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
    },
  });

  // Case A: target marks done BEFORE requester opens Swap picker
  const groupA = await ensureGroup({ id: -2031, title: 'Done Before House' });
  const aliceA = await enrollResident(groupA.id, { id: 1, first_name: 'Alice' });
  const bobA = await enrollResident(groupA.id, { id: 2, first_name: 'Bob' });
  await createSection(groupA.id, { name: 'Kitchen' });
  await createSection(groupA.id, { name: 'Hall' });

  const { cycle: cycleA, assignments: asgnsA } = await generateAndPostSchedule(groupA.id);
  const aliceAsgnA = asgnsA.find((a) => a.residentId === aliceA.id);
  const bobAsgnA = asgnsA.find((a) => a.residentId === bobA.id);

  await handleGroupCallback(
    { id: 'da1', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 600 } },
    ['g', 'dn', String(bobAsgnA.id)],
  );

  await handleGroupCallback(
    { id: 'da2', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: -2031, type: 'supergroup' }, message_id: cycleA.messageId } },
    ['g', 'sw', String(cycleA.id)],
  );
  const pickerA = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 1).at(-1);
  assert.ok(pickerA.params.reply_markup.inline_keyboard[0][0].text.includes('(cover)'));
  assert.equal(
    pickerA.params.reply_markup.inline_keyboard[0][0].callback_data,
    `g:st:${aliceAsgnA.id}:${bobA.id}:c`,
  );

  await handleGroupCallback(
    { id: 'da3', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 601 } },
    ['g', 'st', String(aliceAsgnA.id), String(bobA.id), 'c'],
  );
  const bobDmA = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 2).at(-1);
  await handleGroupCallback(
    { id: 'da4', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 602 } },
    bobDmA.params.reply_markup.inline_keyboard[0][0].callback_data.split(':'),
  );
  assert.equal((await getAssignmentById(aliceAsgnA.id)).residentId, bobA.id);
  assert.equal((await getAssignmentById(bobAsgnA.id)).residentId, bobA.id);
  assert.equal((await getAssignmentById(bobAsgnA.id)).status, 'done');
  const schedEditA = getApiCalls('editMessageText').filter((c) => c.params.chat_id === -2031).at(-1);
  assert.equal((schedEditA.params.text.match(/tg:\/\/user\?id=2/g) || []).length, 2);

  // Case B: requester asks for 1-for-1 trade, target marks their task done BEFORE accepting
  const groupB = await ensureGroup({ id: -2032, title: 'Done Mid Swap House' });
  const aliceB = await enrollResident(groupB.id, { id: 1, first_name: 'Alice' });
  const bobB = await enrollResident(groupB.id, { id: 2, first_name: 'Bob' });
  await createSection(groupB.id, { name: 'Kitchen' });
  await createSection(groupB.id, { name: 'Bath' });

  const { assignments: asgnsB } = await generateAndPostSchedule(groupB.id);
  const aliceAsgnB = asgnsB.find((a) => a.residentId === aliceB.id);
  const bobAsgnB = asgnsB.find((a) => a.residentId === bobB.id);

  await handleGroupCallback(
    { id: 'db1', from: { id: 1, first_name: 'Alice' }, message: { chat: { id: 1, type: 'private' }, message_id: 700 } },
    ['g', 'st', String(aliceAsgnB.id), String(bobB.id), 't'],
  );
  const bobDmB = getApiCalls('sendMessage').filter((c) => c.params.chat_id === 2).at(-1);

  // Bob marks his own task done BEFORE accepting the trade request
  await handleGroupCallback(
    { id: 'db2', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 701 } },
    ['g', 'dn', String(bobAsgnB.id)],
  );

  // Bob accepts the pending trade request -> Bob keeps his done task AND receives Alice's pending task
  await handleGroupCallback(
    { id: 'db3', from: { id: 2, first_name: 'Bob' }, message: { chat: { id: 2, type: 'private' }, message_id: 702 } },
    bobDmB.params.reply_markup.inline_keyboard[0][0].callback_data.split(':'),
  );
  assert.equal((await getAssignmentById(aliceAsgnB.id)).residentId, bobB.id);
  assert.equal((await getAssignmentById(bobAsgnB.id)).residentId, bobB.id);
  assert.equal((await getAssignmentById(bobAsgnB.id)).status, 'done');
  const acceptEditB = getApiCalls('editMessageText').filter((c) => c.params.chat_id === 2).at(-1);
  assert.ok(acceptEditB.params.text.includes('Cover accepted'));
  const schedEditB = getApiCalls('editMessageText').filter((c) => c.params.chat_id === -2032).at(-1);
  assert.equal((schedEditB.params.text.match(/tg:\/\/user\?id=2/g) || []).length, 2);
});
