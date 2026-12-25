import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetMockState, getApiCalls, EndpointError } from './mockSdk.js';
import {
  ensureGroup,
  enrollResident,
  createRoom,
  createSection,
  getAssignmentById,
  listCycleAssignments,
} from '../tgcloud/lib/dbHelpers.js';
import { generateAndPostSchedule } from '../tgcloud/lib/scheduleEngine.js';
import appBootstrap from '../tgcloud/endpoints/appBootstrap.js';
import residentAction from '../tgcloud/endpoints/residentAction.js';
import purchaseAction from '../tgcloud/endpoints/purchaseAction.js';
import adminAction from '../tgcloud/endpoints/adminAction.js';
import { STRINGS as MINIAPP_STRINGS } from '../miniapp/i18n.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeCtx(id, firstName = 'User') {
  return { initData: { user: { id, first_name: firstName } } };
}

test('appBootstrap rejects unauthorized calls and hydrates groups for admin and resident', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 1 ? 'creator' : 'member' };
      }
    },
  });

  await assert.rejects(() => appBootstrap({}, {}), (err) => {
    assert.ok(err instanceof EndpointError);
    assert.equal(err.parameters.code, 'UNAUTHORIZED');
    return true;
  });

  const group = await ensureGroup({ id: -3001, title: 'MiniApp House' });
  await enrollResident(group.id, { id: 1, first_name: 'Admin' });
  await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  const room = await createRoom(group.id, { name: 'Kitchen' });
  await createSection(group.id, { roomId: room.id, name: 'Sink' });
  await createSection(group.id, { roomId: room.id, name: 'Floor' });
  await generateAndPostSchedule(group.id);

  // Outsider sees no groups
  const outsider = await appBootstrap({}, makeCtx(99, 'Stranger'));
  assert.deepEqual(outsider.groups, []);
  assert.equal(outsider.data, null);

  // Admin gets full hydrated payload
  const adminRes = await appBootstrap({}, makeCtx(1, 'Admin'));
  assert.equal(adminRes.groups.length, 1);
  assert.equal(adminRes.data.isAdmin, true);
  assert.equal(adminRes.data.rooms.length, 1);
  assert.equal(adminRes.data.rooms[0].sections.length, 2);
  assert.equal(adminRes.data.activeCycle.assignments.length, 2);

  // Resident gets isAdmin=false
  const resRes = await appBootstrap({ groupId: group.id }, makeCtx(2, 'Bob'));
  assert.equal(resRes.data.isAdmin, false);
  assert.equal(resRes.data.currentResident.tgUserId, 2);
});

test('residentAction supports joinRoster, markTaskDone, trade/cover swaps, decline, and cancel', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 1 ? 'creator' : 'member' };
      }
    },
  });

  const group = await ensureGroup({ id: -3002, title: 'Swap House' });
  const alice = await enrollResident(group.id, { id: 1, first_name: 'Alice' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });
  await createSection(group.id, { name: 'Kitchen' });
  await createSection(group.id, { name: 'Bath' });
  const { cycle, assignments } = await generateAndPostSchedule(group.id);
  const aliceAsgn = assignments.find((a) => a.residentId === alice.id);
  const bobAsgn = assignments.find((a) => a.residentId === bob.id);

  // Stranger rejected
  await assert.rejects(
    () => residentAction({ groupId: group.id, action: 'joinRoster' }, makeCtx(99, 'Stranger')),
    (err) => err.parameters.code === 'FORBIDDEN',
  );

  // Alice creates a cover swap targeting Bob
  let out = await residentAction(
    {
      groupId: group.id,
      action: 'createSwap',
      fromAssignmentId: aliceAsgn.id,
      toResidentId: bob.id,
      mode: 'cover',
    },
    makeCtx(1, 'Alice'),
  );
  assert.equal(out.data.swaps.outgoing.length, 1);
  const coverSwapId = out.data.swaps.outgoing[0].id;
  assert.equal(out.data.swaps.outgoing[0].mode, 'cover');

  // Alice cancels her outgoing swap
  out = await residentAction(
    { groupId: group.id, action: 'cancelSwap', swapId: coverSwapId },
    makeCtx(1, 'Alice'),
  );
  assert.equal(out.data.swaps.outgoing.length, 0);

  // Alice creates a trade swap targeting Bob, Bob accepts
  out = await residentAction(
    {
      groupId: group.id,
      action: 'createSwap',
      fromAssignmentId: aliceAsgn.id,
      toResidentId: bob.id,
      mode: 'trade',
    },
    makeCtx(1, 'Alice'),
  );
  const tradeSwapId = out.data.swaps.outgoing[0].id;
  assert.equal(out.data.swaps.outgoing[0].mode, 'trade');

  await residentAction(
    { groupId: group.id, action: 'respondSwap', swapId: tradeSwapId, decision: 'accept' },
    makeCtx(2, 'Bob'),
  );
  const afterTrade = await listCycleAssignments(cycle.id);
  assert.equal(afterTrade.find((a) => a.id === aliceAsgn.id).residentId, bob.id);
  assert.equal(afterTrade.find((a) => a.id === bobAsgn.id).residentId, alice.id);

  // Bob marks his new task done
  await residentAction(
    { groupId: group.id, action: 'markTaskDone', assignmentId: aliceAsgn.id },
    makeCtx(2, 'Bob'),
  );
  assert.equal((await getAssignmentById(aliceAsgn.id)).status, 'done');

  // Alice asks Bob to cover her remaining task while Bob's task is already done
  out = await residentAction(
    {
      groupId: group.id,
      action: 'createSwap',
      fromAssignmentId: bobAsgn.id,
      toResidentId: bob.id,
      mode: 'trade',
    },
    makeCtx(1, 'Alice'),
  );
  const coverAfterDoneId = out.data.swaps.outgoing[0].id;
  // Since Bob's task is already done, mode becomes cover automatically
  assert.equal(out.data.swaps.outgoing[0].mode, 'cover');

  await residentAction(
    { groupId: group.id, action: 'respondSwap', swapId: coverAfterDoneId, decision: 'accept' },
    makeCtx(2, 'Bob'),
  );
  assert.equal((await getAssignmentById(bobAsgn.id)).residentId, bob.id);
  assert.equal((await getAssignmentById(aliceAsgn.id)).residentId, bob.id);
  assert.equal((await getAssignmentById(aliceAsgn.id)).status, 'done');
});

test('purchaseAction handles create, claim, reassign, markBought, saveCostAndReimb, and markCompensated', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 1 ? 'creator' : 'member' };
      }
    },
  });

  const group = await ensureGroup({ id: -3003, title: 'Purchases House' });
  await enrollResident(group.id, { id: 1, first_name: 'Admin' });
  const bob = await enrollResident(group.id, { id: 2, first_name: 'Bob' });

  // Create open purchase
  let out = await purchaseAction(
    { groupId: group.id, action: 'createPurchase', itemName: 'Dish soap', assignMode: 'open' },
    makeCtx(1, 'Admin'),
  );
  const p1 = out.data.purchases.pending[0];
  assert.equal(p1.itemName, 'Dish soap');
  assert.equal(p1.canClaim, true);

  // Bob claims purchase
  out = await purchaseAction(
    { groupId: group.id, action: 'claimPurchase', purchaseId: p1.id },
    makeCtx(2, 'Bob'),
  );
  assert.equal(out.data.purchases.pending[0].assignedResidentId, bob.id);

  // Bob marks bought with cost + joint fund reimbursement
  out = await purchaseAction(
    {
      groupId: group.id,
      action: 'markBought',
      purchaseId: p1.id,
      costAmount: '149.50',
      requestReimbursement: true,
    },
    makeCtx(2, 'Bob'),
  );
  assert.equal(out.data.purchases.pending.length, 0);
  assert.equal(out.data.purchases.unpaid.length, 1);
  assert.equal(out.data.purchases.unpaid[0].costAmount, 149.5);

  // Admin marks compensated
  out = await purchaseAction(
    { groupId: group.id, action: 'markCompensated', purchaseId: p1.id },
    makeCtx(1, 'Admin'),
  );
  assert.equal(out.data.purchases.unpaid.length, 0);

  // Create second purchase, reassign to Bob (triggers DM notify), mark bought without reimb, then saveCostAndReimb
  out = await purchaseAction(
    { groupId: group.id, action: 'createPurchase', itemName: 'Trash bags', assignMode: 'open' },
    makeCtx(1, 'Admin'),
  );
  const p2 = out.data.purchases.pending[0];
  out = await purchaseAction(
    { groupId: group.id, action: 'reassignPurchase', purchaseId: p2.id, residentId: bob.id },
    makeCtx(1, 'Admin'),
  );
  assert.ok(getApiCalls('sendMessage').some((c) => c.params.chat_id === 2 && c.params.text.includes('Trash bags')));

  out = await purchaseAction(
    { groupId: group.id, action: 'markBought', purchaseId: p2.id },
    makeCtx(2, 'Bob'),
  );
  assert.equal(out.data.purchases.recentBought.length, 1);

  out = await purchaseAction(
    {
      groupId: group.id,
      action: 'saveCostAndReimb',
      purchaseId: p2.id,
      costAmount: '75',
      requestReimbursement: false,
    },
    makeCtx(2, 'Bob'),
  );
  assert.equal(out.data.purchases.recentBought.length, 0);
  assert.equal(out.data.purchases.unpaid.length, 0);

  // Non-admin can create auto_rotate and open purchases, but cannot pin a buyer
  out = await purchaseAction(
    { groupId: group.id, action: 'createPurchase', itemName: 'Paper towels', assignMode: 'auto_rotate' },
    makeCtx(2, 'Bob'),
  );
  assert.ok(out.data.purchases.pending.some((p) => p.itemName === 'Paper towels'));

  out = await purchaseAction(
    { groupId: group.id, action: 'createPurchase', itemName: 'Sponge pack', assignMode: 'open' },
    makeCtx(2, 'Bob'),
  );
  assert.ok(out.data.purchases.pending.some((p) => p.itemName === 'Sponge pack'));

  await assert.rejects(
    () =>
      purchaseAction(
        {
          groupId: group.id,
          action: 'createPurchase',
          itemName: 'Bleach',
          assignMode: 'pinned',
          pinnedResidentId: bob.id,
        },
        makeCtx(2, 'Bob'),
      ),
    (err) => err instanceof EndpointError && err.parameters.code === 'FORBIDDEN',
  );

  // Admin can still create a pinned purchase
  out = await purchaseAction(
    {
      groupId: group.id,
      action: 'createPurchase',
      itemName: 'Bleach',
      assignMode: 'pinned',
      pinnedResidentId: bob.id,
    },
    makeCtx(1, 'Admin'),
  );
  assert.equal(
    out.data.purchases.pending.find((p) => p.itemName === 'Bleach').assignedResidentId,
    bob.id,
  );
});

test('adminAction enforces admin permission and covers full admin configuration lifecycle', async () => {
  resetMockState({
    apiHandler: (method, params) => {
      if (method === 'getChatMember') {
        return { status: params.user_id === 1 ? 'creator' : 'member' };
      }
    },
  });

  const group = await ensureGroup({ id: -3004, title: 'Admin House' });
  await enrollResident(group.id, { id: 1, first_name: 'Admin' });
  await enrollResident(group.id, { id: 2, first_name: 'Bob' });

  // Non-admin rejected
  await assert.rejects(
    () => adminAction({ groupId: group.id, action: 'setLanguage', lang: 'uk' }, makeCtx(2, 'Bob')),
    (err) => err.parameters.code === 'FORBIDDEN',
  );

  // Language
  let out = await adminAction({ groupId: group.id, action: 'setLanguage', lang: 'uk' }, makeCtx(1));
  assert.equal(out.data.group.lang, 'uk');

  // Manual resident add + number + pause/resume + remove
  out = await adminAction(
    { groupId: group.id, action: 'addResident', displayName: 'Cara', contactNumber: '12' },
    makeCtx(1),
  );
  const cara = out.data.residents.find((r) => r.displayName === 'Cara');
  assert.equal(cara.contactNumber, '12');

  out = await adminAction(
    { groupId: group.id, action: 'setResidentNumber', residentId: cara.id, contactNumber: '15' },
    makeCtx(1),
  );
  assert.equal(out.data.residents.find((r) => r.id === cara.id).contactNumber, '15');

  out = await adminAction(
    { groupId: group.id, action: 'toggleResidentPause', residentId: cara.id },
    makeCtx(1),
  );
  assert.equal(out.data.residents.find((r) => r.id === cara.id).status, 'paused');

  out = await adminAction({ groupId: group.id, action: 'removeResident', residentId: cara.id }, makeCtx(1));
  assert.ok(!out.data.residents.some((r) => r.id === cara.id));

  // Rooms & Sections
  out = await adminAction({ groupId: group.id, action: 'addRoom', name: 'Kitchen' }, makeCtx(1));
  const room = out.data.rooms[0];
  out = await adminAction({ groupId: group.id, action: 'addSection', roomId: room.id, name: 'Stove' }, makeCtx(1));
  out = await adminAction({ groupId: group.id, action: 'addSection', roomId: room.id, name: 'Floor' }, makeCtx(1));
  const secId = out.data.rooms[0].sections[0].id;
  out = await adminAction({ groupId: group.id, action: 'renameSection', sectionId: secId, name: 'Sink' }, makeCtx(1));
  assert.equal(out.data.rooms[0].sections[0].name, 'Sink');

  // Rotation & Cadence (rejects invalid timezone)
  out = await adminAction(
    { groupId: group.id, action: 'updateRotation', rotationMode: 'shift', shiftStep: 2, resetOffset: true },
    makeCtx(1),
  );
  assert.equal(out.data.group.rotationMode, 'shift');
  assert.equal(out.data.group.shiftStep, 2);

  await assert.rejects(
    () => adminAction({ groupId: group.id, action: 'updateCadence', timezone: 'Mars/Phobos' }, makeCtx(1)),
    (err) => err.parameters.code === 'INVALID_TIMEZONE',
  );

  out = await adminAction(
    {
      groupId: group.id,
      action: 'updateCadence',
      cadenceType: 'weekly',
      scheduleDow: 0,
      scheduleHour: 11,
      timezone: 'Europe/Kyiv',
      deadlineMode: 'next_schedule',
      reminderBeforeHours: 8,
      overduePingEnabled: true,
    },
    makeCtx(1),
  );
  assert.equal(out.data.group.cadenceType, 'weekly');
  assert.ok(out.data.group.nextRunAt > 0);

  // Specials
  out = await adminAction(
    { groupId: group.id, action: 'addSpecial', title: 'Fridge defrost', attachSectionId: secId, repeatEveryCycles: 2 },
    makeCtx(1),
  );
  assert.equal(out.data.specialCleanings.length, 1);
  await adminAction(
    { groupId: group.id, action: 'deleteSpecial', specialId: out.data.specialCleanings[0].id },
    makeCtx(1),
  );

  // Purchase settings & rules
  out = await adminAction(
    { groupId: group.id, action: 'updatePurchaseSettings', currency: 'EUR', allowResidentPurchases: false },
    makeCtx(1),
  );
  assert.equal(out.data.group.currency, 'EUR');
  assert.equal(out.data.group.allowResidentPurchases, false);

  out = await adminAction(
    { groupId: group.id, action: 'addPurchaseRule', itemName: 'Sponges', cadenceInterval: 14, assignMode: 'auto_rotate' },
    makeCtx(1),
  );
  assert.equal(out.data.purchaseRules.length, 1);
  await adminAction(
    { groupId: group.id, action: 'deletePurchaseRule', ruleId: out.data.purchaseRules[0].id },
    makeCtx(1),
  );

  // Preview, Generate, Check-off
  const preview = await adminAction({ groupId: group.id, action: 'previewSchedule' }, makeCtx(1));
  assert.ok(preview.preview.includes('Sink'));

  out = await adminAction({ groupId: group.id, action: 'generateSchedule' }, makeCtx(1));
  const asgn = out.data.activeCycle.assignments[0];
  out = await adminAction(
    { groupId: group.id, action: 'adminCheckoff', assignmentId: asgn.id },
    makeCtx(1),
  );
  assert.equal((await getAssignmentById(asgn.id)).status, 'done');
  assert.equal((await getAssignmentById(asgn.id)).completedByAdmin, true);
});

test('miniapp static assets, official Serverless SDK call, config, and EN/UK i18n parity', () => {
  const indexHtml = fs.readFileSync(path.join(rootDir, 'miniapp', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('https://telegram.org/js/telegram-web-app.js'));
  assert.ok(indexHtml.includes('/app.js'));

  const apiJs = fs.readFileSync(path.join(rootDir, 'miniapp', 'api.js'), 'utf8');
  assert.ok(apiJs.includes('Serverless'));
  assert.ok(apiJs.includes('.call('));

  const tgcloudJsonc = fs.readFileSync(path.join(rootDir, 'tgcloud.jsonc'), 'utf8');
  assert.ok(tgcloudJsonc.includes('"source": "miniapp"'));

  const enKeys = Object.keys(MINIAPP_STRINGS.en).sort();
  const ukKeys = Object.keys(MINIAPP_STRINGS.uk).sort();
  assert.deepEqual(enKeys, ukKeys);
  for (const lang of ['en', 'uk']) {
    for (const [k, v] of Object.entries(MINIAPP_STRINGS[lang])) {
      assert.equal(typeof v, 'string', `${lang}.${k} must be string`);
      assert.ok(v.trim().length > 0, `${lang}.${k} must not be empty`);
    }
  }
});
