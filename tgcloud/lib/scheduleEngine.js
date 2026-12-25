import { db } from 'sdk';
import { eq, and } from 'sdk/db';
import { cycles, cycleAssignments, purchases } from '../schema.js';
import {
  nowUnix,
  getGroupById,
  updateGroup,
  listActiveResidents,
  getResidentsMap,
  listSections,
  listSpecialCleanings,
  advanceSpecialCleaningsForCycle,
  getActiveCycle,
  getLatestCycle,
  getCycleById,
  listCycleAssignments,
  getLastCycleAssignments,
  getResidentSectionHistory,
  listNextCyclePendingPurchases,
  listPurchaseRules,
  updatePurchaseRule,
  createPurchase,
  updatePurchase,
  getPurchaseStatsByResident,
} from './dbHelpers.js';
import { generateAssignments, pickNextPurchaseResident } from './rotation.js';
import { computeNextRunAt } from './time.js';
import { getBotUsername } from './auth.js';
import {
  renderScheduleMessage,
  buildScheduleKeyboard,
  sendGroupMessageWithMigration,
  sendOrEditMessage,
} from './formatters.js';

function partitionDueSpecials(specials) {
  const standaloneSpecials = [];
  const attachedSpecialsBySection = {};
  for (const sp of specials) {
    if (!sp.isActive || sp.cyclesUntilDue > 1) continue;
    if (sp.attachSectionId != null) {
      if (!attachedSpecialsBySection[sp.attachSectionId]) {
        attachedSpecialsBySection[sp.attachSectionId] = [];
      }
      attachedSpecialsBySection[sp.attachSectionId].push(sp);
    } else {
      standaloneSpecials.push(sp);
    }
  }
  return { standaloneSpecials, attachedSpecialsBySection };
}

export async function previewNextSchedule(groupId) {
  const group = await getGroupById(groupId);
  if (!group) throw new Error('GROUP_NOT_FOUND');

  const activeResidents = await listActiveResidents(groupId);
  if (activeResidents.length === 0) return { error: 'NO_RESIDENTS' };

  const activeSections = await listSections(groupId, true);
  const specials = await listSpecialCleanings(groupId, true);
  const { standaloneSpecials, attachedSpecialsBySection } = partitionDueSpecials(specials);

  if (activeSections.length === 0 && standaloneSpecials.length === 0) {
    return { error: 'NO_SECTIONS' };
  }

  const latest = await getLatestCycle(groupId);
  const nextCycleNumber = (latest?.cycleNumber || 0) + 1;
  const lastCycleAssignments = await getLastCycleAssignments(groupId);
  const historyStats = await getResidentSectionHistory(groupId);

  const plan = generateAssignments({
    mode: group.rotationMode,
    shiftStep: group.shiftStep,
    rotationOffset: group.rotationOffset,
    currentCycleNumber: nextCycleNumber,
    residents: activeResidents,
    sections: activeSections,
    standaloneSpecials,
    attachedSpecialsBySection,
    lastCycleAssignments,
    historyStats,
  });

  const residentsById = await getResidentsMap(groupId);
  const mockAssignments = [
    ...plan.assignments,
    ...plan.rests.map((rid) => ({
      sectionId: null,
      specialCleaningId: null,
      residentId: rid,
      sectionName: 'Rest',
      tasks: [],
      isRest: true,
      status: 'pending',
    })),
  ];

  const fakeCycle = {
    cycleNumber: nextCycleNumber,
    rotationModeUsed: group.rotationMode,
    deadlineAt: group.deadlineHours ? nowUnix() + group.deadlineHours * 3600 : null,
  };

  const pendingPurchases = await listNextCyclePendingPurchases(groupId);
  const text = renderScheduleMessage(group, fakeCycle, mockAssignments, residentsById, pendingPurchases, {
    isPreview: true,
    shortfall: plan.shortfall,
  });

  return { text, shortfall: plan.shortfall };
}

export async function generateAndPostSchedule(groupId, { nowSec = nowUnix(), rng = Math.random } = {}) {
  const group = await getGroupById(groupId);
  if (!group) throw new Error('GROUP_NOT_FOUND');

  const activeResidents = await listActiveResidents(groupId);
  if (activeResidents.length === 0) return { error: 'NO_RESIDENTS' };

  const activeSections = await listSections(groupId, true);
  const specials = await listSpecialCleanings(groupId, true);
  const { standaloneSpecials, attachedSpecialsBySection } = partitionDueSpecials(specials);

  if (activeSections.length === 0 && standaloneSpecials.length === 0) {
    return { error: 'NO_SECTIONS' };
  }

  // Complete previous active cycle and flag unfinished overdue tasks
  const prevActive = await getActiveCycle(groupId);
  if (prevActive) {
    const prevAssignments = await listCycleAssignments(prevActive.id);
    const wasPastDeadline = prevActive.deadlineAt ? nowSec >= prevActive.deadlineAt : false;
    if (wasPastDeadline) {
      for (const a of prevAssignments) {
        if (!a.isRest && a.status !== 'done') {
          await db
            .update(cycleAssignments)
            .set({ wasOverdue: true })
            .where(eq(cycleAssignments.id, a.id))
            .run();
        }
      }
    }
    await db
      .update(cycles)
      .set({ status: 'completed' })
      .where(eq(cycles.id, prevActive.id))
      .run();
  }

  const latest = await getLatestCycle(groupId);
  const nextCycleNumber = (latest?.cycleNumber || 0) + 1;
  const lastCycleAssignments = await getLastCycleAssignments(groupId);
  const historyStats = await getResidentSectionHistory(groupId);

  const plan = generateAssignments({
    mode: group.rotationMode,
    shiftStep: group.shiftStep,
    rotationOffset: group.rotationOffset,
    currentCycleNumber: nextCycleNumber,
    residents: activeResidents,
    sections: activeSections,
    standaloneSpecials,
    attachedSpecialsBySection,
    lastCycleAssignments,
    historyStats,
    rng,
  });

  const deadlineAt = group.deadlineHours > 0 ? nowSec + group.deadlineHours * 3600 : null;
  const insertedCycles = await db
    .insert(cycles)
    .values({
      groupId,
      cycleNumber: nextCycleNumber,
      rotationModeUsed: group.rotationMode,
      status: 'active',
      messageId: null,
      deadlineAt,
      createdAt: nowSec,
    })
    .returning()
    .run();
  const newCycle = insertedCycles[0];

  const rowsToInsert = [
    ...plan.assignments.map((a) => ({
      cycleId: newCycle.id,
      groupId,
      sectionId: a.sectionId ?? null,
      specialCleaningId: a.specialCleaningId ?? null,
      residentId: a.residentId,
      sectionName: a.sectionName,
      tasks: a.tasks || [],
      isRest: false,
      status: 'pending',
      completedByAdmin: false,
      wasOverdue: false,
    })),
    ...plan.rests.map((rid) => ({
      cycleId: newCycle.id,
      groupId,
      sectionId: null,
      specialCleaningId: null,
      residentId: rid,
      sectionName: 'Rest',
      tasks: [],
      isRest: true,
      status: 'done',
      completedByAdmin: false,
      wasOverdue: false,
    })),
  ];

  let savedAssignments = [];
  if (rowsToInsert.length > 0) {
    savedAssignments = await db
      .insert(cycleAssignments)
      .values(rowsToInsert)
      .returning()
      .run();
  }

  // Advance rotation offset & next scheduled auto-run
  const nextRunAt = computeNextRunAt(group, nowSec);
  const updatedGroup = await updateGroup(groupId, {
    rotationOffset: plan.nextOffset,
    nextRunAt,
  });

  // Consume / reschedule due special cleanings
  await advanceSpecialCleaningsForCycle(groupId);

  // Activate queued next-cycle purchases & cycle-based recurring purchase rules
  const cyclePurchases = await activatePurchasesForCycle(updatedGroup, newCycle, activeResidents, rng);

  const residentsById = await getResidentsMap(groupId);
  const botUsername = await getBotUsername();
  const text = renderScheduleMessage(updatedGroup, newCycle, savedAssignments, residentsById, cyclePurchases, {
    isPreview: false,
    shortfall: plan.shortfall,
  });
  const replyMarkup = buildScheduleKeyboard(updatedGroup, newCycle, botUsername);

  const sent = await sendGroupMessageWithMigration(updatedGroup, text, {
    reply_markup: replyMarkup,
  });

  if (sent?.message_id) {
    await db
      .update(cycles)
      .set({ messageId: sent.message_id })
      .where(eq(cycles.id, newCycle.id))
      .run();
    newCycle.messageId = sent.message_id;
  }

  return { cycle: newCycle, assignments: savedAssignments, purchases: cyclePurchases };
}

async function activatePurchasesForCycle(group, cycle, activeResidents, rng) {
  const activated = [];
  const purchaseStats = await getPurchaseStatsByResident(group.id);
  const activeResIds = new Set(activeResidents.map((r) => r.id));

  // 1. One-off purchases queued for next cycle
  const queued = await listNextCyclePendingPurchases(group.id);
  for (const p of queued) {
    let assignedResidentId = p.assignedResidentId;
    if (!assignedResidentId && p.assignMode === 'auto_rotate' && activeResidents.length > 0) {
      const picked = pickNextPurchaseResident(activeResidents, purchaseStats, rng);
      assignedResidentId = picked.id;
      purchaseStats[picked.id] = {
        count: (purchaseStats[picked.id]?.count || 0) + 1,
        lastAt: nowUnix(),
      };
    }
    const updated = await updatePurchase(p.id, {
      cycleId: cycle.id,
      assignedResidentId,
      scheduleForNextCycle: false,
      dueAt: cycle.deadlineAt ?? null,
    });
    activated.push(updated);
  }

  // 2. Cycle-based recurring purchase rules
  const rules = await listPurchaseRules(group.id, true);
  for (const rule of rules) {
    if (rule.cadenceType !== 'every_n_cycles') continue;
    if (rule.cyclesUntilDue <= 1) {
      let assignedResidentId = null;
      if (rule.assignMode === 'pinned' && rule.pinnedResidentId && activeResIds.has(rule.pinnedResidentId)) {
        assignedResidentId = rule.pinnedResidentId;
      } else if (rule.assignMode === 'auto_rotate' && activeResidents.length > 0) {
        const picked = pickNextPurchaseResident(activeResidents, purchaseStats, rng);
        assignedResidentId = picked.id;
        purchaseStats[picked.id] = {
          count: (purchaseStats[picked.id]?.count || 0) + 1,
          lastAt: nowUnix(),
        };
      }
      const created = await createPurchase(group.id, {
        ruleId: rule.id,
        cycleId: cycle.id,
        itemName: rule.itemName,
        notes: rule.notes,
        assignMode: rule.assignMode,
        assignedResidentId,
        dueAt: cycle.deadlineAt ?? null,
        scheduleForNextCycle: false,
        currency: group.currency,
      });
      activated.push(created);
      await updatePurchaseRule(rule.id, { cyclesUntilDue: Math.max(1, rule.cadenceInterval) });
    } else {
      await updatePurchaseRule(rule.id, { cyclesUntilDue: rule.cyclesUntilDue - 1 });
    }
  }

  return activated;
}

export async function refreshScheduleMessage(cycleId) {
  const cycle = await getCycleById(cycleId);
  if (!cycle || !cycle.messageId) return false;
  const group = await getGroupById(cycle.groupId);
  if (!group) return false;

  const assignments = await listCycleAssignments(cycle.id);
  const residentsById = await getResidentsMap(group.id);
  const botUsername = await getBotUsername();

  const cyclePurchases = await db
    .select()
    .from(purchases)
    .where(and(eq(purchases.groupId, group.id), eq(purchases.cycleId, cycle.id)))
    .all();

  const text = renderScheduleMessage(group, cycle, assignments, residentsById, cyclePurchases, {
    isPreview: false,
  });
  const replyMarkup = buildScheduleKeyboard(group, cycle, botUsername);

  await sendOrEditMessage(group.chatId, cycle.messageId, text, { reply_markup: replyMarkup });
  return true;
}

export async function postCurrentSchedule(group) {
  const cycle = await getActiveCycle(group.id);
  if (!cycle) return null;
  const assignments = await listCycleAssignments(cycle.id);
  const residentsById = await getResidentsMap(group.id);
  const botUsername = await getBotUsername();

  const cyclePurchases = await db
    .select()
    .from(purchases)
    .where(and(eq(purchases.groupId, group.id), eq(purchases.cycleId, cycle.id)))
    .all();

  const text = renderScheduleMessage(group, cycle, assignments, residentsById, cyclePurchases, {
    isPreview: false,
  });
  const replyMarkup = buildScheduleKeyboard(group, cycle, botUsername);
  const sent = await sendGroupMessageWithMigration(group, text, { reply_markup: replyMarkup });
  if (sent?.message_id) {
    await db
      .update(cycles)
      .set({ messageId: sent.message_id })
      .where(eq(cycles.id, cycle.id))
      .run();
  }
  return sent;
}
