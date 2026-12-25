import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls } from './mockSdk.js';
import {
  formatResidentLabel,
  mentionResident,
  renderScheduleMessage,
} from '../tgcloud/lib/formatters.js';
import {
  ensureGroup,
  enrollResident,
  addManualResident,
  getResidentById,
  createSection,
  getResidentsMap,
} from '../tgcloud/lib/dbHelpers.js';
import { handleAdminCallback, handleDmWizardInput } from '../tgcloud/lib/adminMenu.js';
import { generateAndPostSchedule } from '../tgcloud/lib/scheduleEngine.js';
import { buildAdminCheckoffMessage } from '../tgcloud/lib/groupActions.js';

test('formatResidentLabel and mentionResident disambiguate all 5 identifier cases', () => {
  const withUsername = { id: 2, tgUserId: 200, displayName: 'Alex', username: 'alex_k' };
  assert.equal(formatResidentLabel(withUsername), 'Alex (@alex_k)');
  assert.equal(
    mentionResident(withUsername),
    '<a href="tg://user?id=200">Alex</a> (@alex_k)',
  );

  const withNumber = { id: 3, tgUserId: null, displayName: 'Alex', contactNumber: '+380991112233' };
  assert.equal(formatResidentLabel(withNumber), 'Alex (+380991112233)');
  assert.equal(
    mentionResident(withNumber),
    '<b>Alex</b> (+380991112233)',
  );

  const withBoth = { id: 4, tgUserId: 400, displayName: 'Alex', username: 'alex_m', contactNumber: 'Room 3' };
  assert.equal(formatResidentLabel(withBoth), 'Alex (@alex_m · Room 3)');
  assert.equal(
    mentionResident(withBoth),
    '<a href="tg://user?id=400">Alex</a> (@alex_m · Room 3)',
  );

  const fallbackId = { id: 5, tgUserId: 500, displayName: 'Alex' };
  assert.equal(formatResidentLabel(fallbackId), 'Alex (#5)');
  assert.equal(
    mentionResident(fallbackId),
    '<a href="tg://user?id=500">Alex</a> (#5)',
  );

  const usernameOnly = { id: 6, tgUserId: 600, displayName: '@solo_alex', username: 'solo_alex' };
  assert.equal(formatResidentLabel(usernameOnly), '@solo_alex');
  assert.equal(
    mentionResident(usernameOnly),
    '<a href="tg://user?id=600">@solo_alex</a>',
  );
});

test('admin panel supports manual "Name | number" entry and rnum set/clear wizard', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 1 ? 'creator' : 'member' };
      }
    },
  });

  const group = await ensureGroup({ id: -3001, title: 'Podil House' });
  await handleDmWizardInput(
    { from: { id: 1 }, chat: { id: 1 }, text: 'Olena | Room 4' },
    { step: 'res_add_name', groupId: group.id },
  );

  const residentsMap = await getResidentsMap(group.id);
  assert.equal(residentsMap.size, 1);
  const olena = Array.from(residentsMap.values())[0];
  assert.equal(olena.displayName, 'Olena');
  assert.equal(olena.contactNumber, 'Room 4');

  // Trigger rnum callback to start wizard
  await handleAdminCallback(
    { id: 'cb1', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 50 } },
    ['a', 'rnum', String(group.id), String(olena.id)],
  );

  // Update contact number
  await handleDmWizardInput(
    { from: { id: 1 }, chat: { id: 1 }, text: '+380991112233' },
    { step: 'res_set_number', groupId: group.id, residentId: olena.id },
  );
  let updated = await getResidentById(olena.id);
  assert.equal(updated.contactNumber, '+380991112233');

  // Clear contact number with '-'
  await handleDmWizardInput(
    { from: { id: 1 }, chat: { id: 1 }, text: '-' },
    { step: 'res_set_number', groupId: group.id, residentId: olena.id },
  );
  updated = await getResidentById(olena.id);
  assert.equal(updated.contactNumber, null);
});

test('schedule rendering and admin check-off buttons disambiguate duplicate names', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -3002, title: 'Same Name Flat' });
  const alexTg = await enrollResident(group.id, { id: 10, first_name: 'Alex', username: 'alex_tg' });
  const alexManual = await addManualResident(group.id, 'Alex', 'Room 2');
  const alexPlain = await enrollResident(group.id, { id: 11, first_name: 'Alex' });

  await createSection(group.id, { name: 'Kitchen', tasks: ['Floor'], peopleNeeded: 1 });
  await createSection(group.id, { name: 'Bath', tasks: ['Sink'], peopleNeeded: 1 });
  await createSection(group.id, { name: 'Hall', tasks: ['Sweep'], peopleNeeded: 1 });

  const { cycle, assignments } = await generateAndPostSchedule(group.id, { nowSec: 1700000000 });
  const residentsById = await getResidentsMap(group.id);
  const rendered = renderScheduleMessage(group, cycle, assignments, residentsById);

  assert.ok(rendered.includes('(@alex_tg)'));
  assert.ok(rendered.includes('(Room 2)'));
  assert.ok(rendered.includes(`(#${alexPlain.id})`));

  const checkoff = await buildAdminCheckoffMessage(group, cycle);
  const labels = checkoff.replyMarkup.inline_keyboard.map((row) => row[0].text);
  assert.ok(labels.some((l) => l.includes('Alex (@alex_tg)')));
  assert.ok(labels.some((l) => l.includes('Alex (Room 2)')));
  assert.ok(labels.some((l) => l.includes(`Alex (#${alexPlain.id})`)));

  assert.ok(getApiCalls('sendMessage').length >= 1);
  assert.notEqual(alexTg.id, alexManual.id);
});
