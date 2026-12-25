import test from 'node:test';
import assert from 'node:assert/strict';
import { resetMockState, getApiCalls, seedRawRow } from './mockSdk.js';
import { sections } from '../tgcloud/schema.js';
import {
  ensureGroup,
  enrollResident,
  createRoom,
  listRooms,
  reorderRoom,
  deleteRoom,
  createSection,
  listSections,
  listSectionsByRoom,
  listActiveSectionsWithRooms,
  reorderSectionInRoom,
  createSpecialCleaning,
  getSpecialCleaningById,
  getResidentsMap,
  deduplicateAllData,
} from '../tgcloud/lib/dbHelpers.js';
import { generateAndPostSchedule } from '../tgcloud/lib/scheduleEngine.js';
import {
  formatAssignmentTitle,
  renderScheduleMessage,
} from '../tgcloud/lib/formatters.js';
import { buildAdminCheckoffMessage } from '../tgcloud/lib/groupActions.js';
import { handleAdminCallback, handleDmWizardInput } from '../tgcloud/lib/adminMenu.js';

test('Room CRUD, section ordering, and deleteRoom cascade cleanly', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -5001, title: 'Room House' });
  const kitchen = await createRoom(group.id, { name: 'Kitchen' });
  const bath = await createRoom(group.id, { name: 'Bathroom' });

  const s1 = await createSection(group.id, { roomId: kitchen.id, name: 'Floor & Sink' });
  const s2 = await createSection(group.id, { roomId: kitchen.id, name: 'Stove & Counter' });
  const b1 = await createSection(group.id, { roomId: bath.id, name: 'Shower & Toilet' });

  assert.equal(s1.peopleNeeded, 1);
  assert.deepEqual(s1.tasks, []);

  // Reorder rooms
  await reorderRoom(group.id, bath.id, -1);
  const roomsAfter = await listRooms(group.id);
  assert.deepEqual(roomsAfter.map((r) => r.name), ['Bathroom', 'Kitchen']);

  // Reorder sections inside Kitchen
  await reorderSectionInRoom(kitchen.id, s2.id, -1);
  const kitchenSecs = await listSectionsByRoom(kitchen.id);
  assert.deepEqual(kitchenSecs.map((s) => s.name), ['Stove & Counter', 'Floor & Sink']);

  // Attached special cleaning cleared on deleteRoom
  const sp = await createSpecialCleaning(group.id, { title: 'Clean fridge', attachSectionId: s1.id });
  await deleteRoom(group.id, kitchen.id);

  assert.equal((await listSectionsByRoom(kitchen.id)).length, 0);
  assert.equal((await getSpecialCleaningById(sp.id)).attachSectionId, null);
  const remaining = await listActiveSectionsWithRooms(group.id);
  assert.deepEqual(remaining.map((s) => [s.roomName, s.name]), [['Bathroom', b1.name]]);
});

test('admin wizard creates Room and 1-person Section in a single step each (no checklist/people step)', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') return { status: params.user_id === 1 ? 'creator' : 'member' };
    },
  });

  const group = await ensureGroup({ id: -5002, title: 'Wizard House' });
  await handleAdminCallback(
    { id: 'r1', from: { id: 1 }, message: { chat: { id: 1, type: 'private' }, message_id: 10 } },
    ['a', 'rmn', String(group.id)],
  );
  await handleDmWizardInput(
    { from: { id: 1 }, chat: { id: 1, type: 'private' }, text: 'Kitchen' },
    { step: 'room_add_name', groupId: group.id },
  );

  const [kitchen] = await listRooms(group.id);
  assert.equal(kitchen.name, 'Kitchen');

  // Add section directly inside Kitchen in 1 step
  await handleDmWizardInput(
    { from: { id: 1 }, chat: { id: 1, type: 'private' }, text: 'Floor & Sink' },
    { step: 'sec_add_name', groupId: group.id, roomId: kitchen.id },
  );

  const kitchenSecs = await listSectionsByRoom(kitchen.id);
  assert.equal(kitchenSecs.length, 1);
  assert.equal(kitchenSecs[0].name, 'Floor & Sink');
  assert.equal(kitchenSecs[0].peopleNeeded, 1);
  assert.deepEqual(kitchenSecs[0].tasks, []);

  // Room detail message is shown immediately (no checklist prompt!)
  const lastMsg = getApiCalls('sendMessage').at(-1);
  assert.ok(lastMsg.params.text.includes('Kitchen'));
  assert.ok(lastMsg.params.reply_markup.inline_keyboard.flat().some((b) => b.text.includes('Floor & Sink')));
});

test('schedule groups sections under Rooms with no checklist bullets and shows Room — Section in check-off', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -5003, title: 'Grouped Flat' });
  await enrollResident(group.id, { id: 1, first_name: 'Alice', username: 'alice' });
  await enrollResident(group.id, { id: 2, first_name: 'Bob', username: 'bob' });

  const kitchen = await createRoom(group.id, { name: 'Kitchen' });
  await createSection(group.id, { roomId: kitchen.id, name: 'Floor & Sink' });
  await createSection(group.id, { roomId: kitchen.id, name: 'Stove & Counter' });

  const { cycle, assignments } = await generateAndPostSchedule(group.id, { nowSec: 1700000000 });
  assert.equal(assignments.length, 2);
  assert.notEqual(assignments[0].residentId, assignments[1].residentId);

  const residentsById = await getResidentsMap(group.id);
  const rendered = renderScheduleMessage(group, cycle, assignments, residentsById);
  assert.ok(rendered.includes('🏠 <b>Kitchen</b>'));
  assert.ok(rendered.includes('<b>Floor &amp; Sink</b>'));
  assert.ok(rendered.includes('<b>Stove &amp; Counter</b>'));
  assert.ok(!rendered.includes('▫️')); // no checklist bullets!

  assert.equal(formatAssignmentTitle(assignments[0]), `Kitchen — ${assignments[0].sectionName}`);
  const checkoff = await buildAdminCheckoffMessage(group, cycle);
  assert.ok(checkoff.replyMarkup.inline_keyboard[0][0].text.includes('Kitchen — '));
});

test('deduplicateAllData moves legacy orphan sections into a General room', async () => {
  resetMockState();
  const group = await ensureGroup({ id: -5004, title: 'Legacy House' });
  seedRawRow(sections, {
    groupId: group.id,
    roomId: null,
    name: 'Old Hallway',
    room: null,
    tasks: ['Sweep'],
    peopleNeeded: 1,
    sortOrder: 0,
    isActive: true,
  });

  await deduplicateAllData();

  const roomList = await listRooms(group.id);
  assert.equal(roomList.length, 1);
  assert.equal(roomList[0].name, 'General');
  const secs = await listSections(group.id);
  assert.equal(secs[0].roomId, roomList[0].id);
});
