import { db } from 'sdk';
import { eq, and, ne, or, asc, desc } from 'sdk/db';
import {
  groups,
  residents,
  sections,
  specialCleanings,
  cycles,
  cycleAssignments,
  swapRequests,
  purchaseRules,
  purchases,
} from '../schema.js';

export function nowUnix() {
  return Math.floor(Date.now() / 1000);
}

export function formatTgUserName(tgUser) {
  if (!tgUser) return 'Resident';
  const full = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim();
  if (full) return full;
  if (tgUser.username) return `@${tgUser.username}`;
  return `User ${tgUser.id}`;
}

// ---------- Groups ----------

export async function getGroupById(groupId) {
  return await db.select().from(groups).where(eq(groups.id, groupId)).get();
}

export async function getGroupByChatId(chatId) {
  return await db.select().from(groups).where(eq(groups.chatId, chatId)).get();
}

export async function listActiveGroups() {
  return await db.select().from(groups).where(eq(groups.isActive, true)).all();
}

export async function ensureGroup(chat, topicId = undefined) {
  const existing = await getGroupByChatId(chat.id);
  const title = chat.title || existing?.title || 'Coliving';
  if (existing) {
    const patch = {};
    if (existing.title !== title) patch.title = title;
    if (!existing.isActive) patch.isActive = true;
    if (topicId !== undefined && existing.topicId !== topicId) patch.topicId = topicId;
    if (Object.keys(patch).length > 0) {
      await db.update(groups).set(patch).where(eq(groups.id, existing.id)).run();
      return { ...existing, ...patch };
    }
    return existing;
  }

  const inserted = await db
    .insert(groups)
    .values({
      chatId: chat.id,
      title,
      topicId: topicId ?? null,
      isActive: true,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0] ?? await getGroupByChatId(chat.id);
}

export async function updateGroup(groupId, patch) {
  await db.update(groups).set(patch).where(eq(groups.id, groupId)).run();
  return await getGroupById(groupId);
}

export async function updateGroupChatId(groupId, newChatId) {
  const existingTarget = await getGroupByChatId(newChatId);
  if (existingTarget && existingTarget.id !== groupId) {
    await db.update(groups).set({ isActive: false }).where(eq(groups.id, existingTarget.id)).run();
  }
  await db.update(groups).set({ chatId: newChatId }).where(eq(groups.id, groupId)).run();
  return await getGroupById(groupId);
}

// ---------- Residents ----------

export async function getResidentById(residentId) {
  return await db.select().from(residents).where(eq(residents.id, residentId)).get();
}

export async function getResidentByTgUser(groupId, tgUserId) {
  return await db
    .select()
    .from(residents)
    .where(and(eq(residents.groupId, groupId), eq(residents.tgUserId, tgUserId)))
    .get();
}

export async function listResidents(groupId, statusFilter = null) {
  const cond = statusFilter
    ? and(eq(residents.groupId, groupId), eq(residents.status, statusFilter))
    : eq(residents.groupId, groupId);
  return await db
    .select()
    .from(residents)
    .where(cond)
    .orderBy(asc(residents.sortOrder), asc(residents.id))
    .all();
}

export async function listActiveResidents(groupId) {
  return await listResidents(groupId, 'active');
}

export async function getResidentsMap(groupId) {
  const all = await listResidents(groupId);
  const map = new Map();
  for (const r of all) map.set(r.id, r);
  return map;
}

async function getNextResidentSortOrder(groupId) {
  const rows = await listResidents(groupId);
  let maxOrder = -1;
  for (const r of rows) {
    if (r.sortOrder > maxOrder) maxOrder = r.sortOrder;
  }
  return maxOrder + 1;
}

export async function upsertDiscoveredResident(groupId, tgUser) {
  if (!tgUser || tgUser.is_bot) return null;
  const displayName = formatTgUserName(tgUser);
  const username = tgUser.username || null;
  const existing = await getResidentByTgUser(groupId, tgUser.id);
  if (existing) {
    if (existing.displayName !== displayName || existing.username !== username) {
      await db
        .update(residents)
        .set({ displayName, username })
        .where(eq(residents.id, existing.id))
        .run();
      return { ...existing, displayName, username };
    }
    return existing;
  }

  const sortOrder = await getNextResidentSortOrder(groupId);
  const inserted = await db
    .insert(residents)
    .values({
      groupId,
      tgUserId: tgUser.id,
      username,
      displayName,
      status: 'discovered',
      isBotAdmin: false,
      sortOrder,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0] ?? await getResidentByTgUser(groupId, tgUser.id);
}

export async function enrollResident(groupId, tgUser) {
  if (!tgUser || tgUser.is_bot) return null;
  const displayName = formatTgUserName(tgUser);
  const username = tgUser.username || null;
  const existing = await getResidentByTgUser(groupId, tgUser.id);
  if (existing) {
    await db
      .update(residents)
      .set({ displayName, username, status: 'active' })
      .where(eq(residents.id, existing.id))
      .run();
    return { ...existing, displayName, username, status: 'active' };
  }

  const sortOrder = await getNextResidentSortOrder(groupId);
  const inserted = await db
    .insert(residents)
    .values({
      groupId,
      tgUserId: tgUser.id,
      username,
      displayName,
      status: 'active',
      isBotAdmin: false,
      sortOrder,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0] ?? await getResidentByTgUser(groupId, tgUser.id);
}

export async function addManualResident(groupId, displayName, contactNumber = null) {
  const clean = String(displayName || '').trim().slice(0, 64);
  if (!clean) return null;
  const cleanNumber = contactNumber ? String(contactNumber).trim().slice(0, 32) : null;
  const sortOrder = await getNextResidentSortOrder(groupId);
  const inserted = await db
    .insert(residents)
    .values({
      groupId,
      tgUserId: null,
      username: null,
      contactNumber: cleanNumber || null,
      displayName: clean,
      status: 'active',
      isBotAdmin: false,
      sortOrder,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0];
}

export async function updateResident(residentId, patch) {
  await db.update(residents).set(patch).where(eq(residents.id, residentId)).run();
  return await getResidentById(residentId);
}

export async function toggleResidentStatus(residentId) {
  const r = await getResidentById(residentId);
  if (!r) return null;
  const nextStatus = r.status === 'active' ? 'paused' : 'active';
  return await updateResident(residentId, { status: nextStatus });
}

export async function reorderResident(groupId, residentId, direction) {
  const rows = await db
    .select()
    .from(residents)
    .where(and(eq(residents.groupId, groupId), ne(residents.status, 'removed')))
    .orderBy(asc(residents.sortOrder), asc(residents.id))
    .all();

  const idx = rows.findIndex((r) => r.id === residentId);
  if (idx === -1) return false;
  const targetIdx = direction < 0 ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= rows.length) return false;

  const temp = rows[idx];
  rows[idx] = rows[targetIdx];
  rows[targetIdx] = temp;

  for (let i = 0; i < rows.length; i++) {
    if (rows[i].sortOrder !== i) {
      await db.update(residents).set({ sortOrder: i }).where(eq(residents.id, rows[i].id)).run();
    }
  }
  return true;
}

export async function removeResident(groupId, residentId) {
  const r = await getResidentById(residentId);
  if (!r || r.groupId !== groupId) return false;

  await db
    .update(residents)
    .set({ status: 'removed', isBotAdmin: false })
    .where(eq(residents.id, residentId))
    .run();

  // Enforce referential integrity in app code
  const group = await getGroupById(groupId);
  if (group && group.treasurerResidentId === residentId) {
    await db.update(groups).set({ treasurerResidentId: null }).where(eq(groups.id, groupId)).run();
  }

  await db
    .update(specialCleanings)
    .set({ pinnedResidentId: null })
    .where(and(eq(specialCleanings.groupId, groupId), eq(specialCleanings.pinnedResidentId, residentId)))
    .run();

  await db
    .update(purchaseRules)
    .set({ pinnedResidentId: null, assignMode: 'auto_rotate' })
    .where(and(eq(purchaseRules.groupId, groupId), eq(purchaseRules.pinnedResidentId, residentId)))
    .run();

  await db
    .update(swapRequests)
    .set({ status: 'cancelled' })
    .where(
      and(
        eq(swapRequests.groupId, groupId),
        eq(swapRequests.status, 'pending'),
        or(eq(swapRequests.fromResidentId, residentId), eq(swapRequests.toResidentId, residentId)),
      ),
    )
    .run();

  return true;
}

// ---------- Sections ----------

export async function getSectionById(sectionId) {
  return await db.select().from(sections).where(eq(sections.id, sectionId)).get();
}

export async function listSections(groupId, onlyActive = false) {
  const cond = onlyActive
    ? and(eq(sections.groupId, groupId), eq(sections.isActive, true))
    : eq(sections.groupId, groupId);
  return await db
    .select()
    .from(sections)
    .where(cond)
    .orderBy(asc(sections.sortOrder), asc(sections.id))
    .all();
}

export async function createSection(groupId, { name, room = null, tasks = [], peopleNeeded = 1 }) {
  const all = await listSections(groupId);
  let maxOrder = -1;
  for (const s of all) {
    if (s.sortOrder > maxOrder) maxOrder = s.sortOrder;
  }
  const inserted = await db
    .insert(sections)
    .values({
      groupId,
      name: String(name).trim().slice(0, 80),
      room: room ? String(room).trim().slice(0, 80) : null,
      tasks: Array.isArray(tasks) ? tasks.map((t) => String(t).trim()).filter(Boolean) : [],
      peopleNeeded: Math.max(1, Math.min(20, Math.floor(Number(peopleNeeded) || 1))),
      sortOrder: maxOrder + 1,
      isActive: true,
    })
    .returning()
    .run();
  return inserted[0];
}

export async function updateSection(sectionId, patch) {
  const clean = { ...patch };
  if (clean.peopleNeeded !== undefined) {
    clean.peopleNeeded = Math.max(1, Math.min(20, Math.floor(Number(clean.peopleNeeded) || 1)));
  }
  if (clean.name !== undefined) {
    clean.name = String(clean.name).trim().slice(0, 80);
  }
  if (clean.tasks !== undefined) {
    clean.tasks = Array.isArray(clean.tasks)
      ? clean.tasks.map((t) => String(t).trim()).filter(Boolean)
      : [];
  }
  await db.update(sections).set(clean).where(eq(sections.id, sectionId)).run();
  return await getSectionById(sectionId);
}

export async function reorderSection(groupId, sectionId, direction) {
  const rows = await listSections(groupId);
  const idx = rows.findIndex((s) => s.id === sectionId);
  if (idx === -1) return false;
  const targetIdx = direction < 0 ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= rows.length) return false;

  const temp = rows[idx];
  rows[idx] = rows[targetIdx];
  rows[targetIdx] = temp;

  for (let i = 0; i < rows.length; i++) {
    if (rows[i].sortOrder !== i) {
      await db.update(sections).set({ sortOrder: i }).where(eq(sections.id, rows[i].id)).run();
    }
  }
  return true;
}

export async function deleteSection(groupId, sectionId) {
  await db
    .update(specialCleanings)
    .set({ attachSectionId: null })
    .where(and(eq(specialCleanings.groupId, groupId), eq(specialCleanings.attachSectionId, sectionId)))
    .run();
  await db
    .delete(sections)
    .where(and(eq(sections.id, sectionId), eq(sections.groupId, groupId)))
    .run();
  return true;
}

// ---------- Special Cleanings ----------

export async function getSpecialCleaningById(id) {
  return await db.select().from(specialCleanings).where(eq(specialCleanings.id, id)).get();
}

export async function listSpecialCleanings(groupId, onlyActive = true) {
  const cond = onlyActive
    ? and(eq(specialCleanings.groupId, groupId), eq(specialCleanings.isActive, true))
    : eq(specialCleanings.groupId, groupId);
  return await db
    .select()
    .from(specialCleanings)
    .where(cond)
    .orderBy(asc(specialCleanings.id))
    .all();
}

export async function createSpecialCleaning(groupId, opts) {
  const repeatEvery = opts.repeatEveryCycles ? Math.max(1, Math.floor(opts.repeatEveryCycles)) : null;
  const inserted = await db
    .insert(specialCleanings)
    .values({
      groupId,
      title: String(opts.title).trim().slice(0, 100),
      notes: opts.notes ? String(opts.notes).trim().slice(0, 200) : null,
      attachSectionId: opts.attachSectionId ?? null,
      peopleNeeded: Math.max(1, Math.min(20, Math.floor(Number(opts.peopleNeeded) || 1))),
      pinnedResidentId: opts.pinnedResidentId ?? null,
      repeatEveryCycles: repeatEvery,
      cyclesUntilDue: opts.cyclesUntilDue ? Math.max(1, Math.floor(opts.cyclesUntilDue)) : 1,
      isActive: true,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0];
}

export async function deleteSpecialCleaning(groupId, id) {
  await db
    .delete(specialCleanings)
    .where(and(eq(specialCleanings.id, id), eq(specialCleanings.groupId, groupId)))
    .run();
  return true;
}

export async function advanceSpecialCleaningsForCycle(groupId) {
  const list = await listSpecialCleanings(groupId, true);
  for (const sp of list) {
    if (sp.cyclesUntilDue <= 1) {
      if (sp.repeatEveryCycles && sp.repeatEveryCycles >= 1) {
        await db
          .update(specialCleanings)
          .set({ cyclesUntilDue: sp.repeatEveryCycles })
          .where(eq(specialCleanings.id, sp.id))
          .run();
      } else {
        await db
          .update(specialCleanings)
          .set({ isActive: false, cyclesUntilDue: 0 })
          .where(eq(specialCleanings.id, sp.id))
          .run();
      }
    } else {
      await db
        .update(specialCleanings)
        .set({ cyclesUntilDue: sp.cyclesUntilDue - 1 })
        .where(eq(specialCleanings.id, sp.id))
        .run();
    }
  }
}

// ---------- Cycles & Assignments ----------

export async function getCycleById(cycleId) {
  return await db.select().from(cycles).where(eq(cycles.id, cycleId)).get();
}

export async function getActiveCycle(groupId) {
  return await db
    .select()
    .from(cycles)
    .where(and(eq(cycles.groupId, groupId), eq(cycles.status, 'active')))
    .orderBy(desc(cycles.id))
    .get();
}

export async function getLatestCycle(groupId) {
  return await db
    .select()
    .from(cycles)
    .where(eq(cycles.groupId, groupId))
    .orderBy(desc(cycles.cycleNumber), desc(cycles.id))
    .get();
}

export async function getAssignmentById(assignmentId) {
  return await db
    .select()
    .from(cycleAssignments)
    .where(eq(cycleAssignments.id, assignmentId))
    .get();
}

export async function listCycleAssignments(cycleId) {
  return await db
    .select()
    .from(cycleAssignments)
    .where(eq(cycleAssignments.cycleId, cycleId))
    .orderBy(asc(cycleAssignments.id))
    .all();
}

export async function getLastCycleAssignments(groupId) {
  const latest = await getLatestCycle(groupId);
  if (!latest) return [];
  return await listCycleAssignments(latest.id);
}

export async function getResidentSectionHistory(groupId) {
  const allCycles = await db
    .select()
    .from(cycles)
    .where(and(eq(cycles.groupId, groupId), ne(cycles.status, 'cancelled')))
    .all();
  const cycleNumById = new Map();
  for (const c of allCycles) cycleNumById.set(c.id, c.cycleNumber);

  const allAssignments = await db
    .select()
    .from(cycleAssignments)
    .where(eq(cycleAssignments.groupId, groupId))
    .all();

  // Key format for sectionStats: `${residentId}:${sectionId}`
  const sectionStats = {};
  const residentTotals = {}; // residentId -> { worked, rests }

  for (const a of allAssignments) {
    const cycleNum = cycleNumById.get(a.cycleId);
    if (cycleNum === undefined) continue;

    if (!residentTotals[a.residentId]) {
      residentTotals[a.residentId] = { worked: 0, rests: 0 };
    }
    if (a.isRest) {
      residentTotals[a.residentId].rests += 1;
      continue;
    }

    residentTotals[a.residentId].worked += 1;
    if (a.sectionId != null) {
      const key = `${a.residentId}:${a.sectionId}`;
      const prev = sectionStats[key] || { count: 0, lastCycleNumber: 0 };
      prev.count += 1;
      if (cycleNum > prev.lastCycleNumber) prev.lastCycleNumber = cycleNum;
      sectionStats[key] = prev;
    }
  }

  return { sectionStats, residentTotals };
}

export async function updateAssignment(assignmentId, patch) {
  await db.update(cycleAssignments).set(patch).where(eq(cycleAssignments.id, assignmentId)).run();
  return await getAssignmentById(assignmentId);
}

// ---------- Swap Requests ----------

export async function getSwapRequestById(swapId) {
  return await db.select().from(swapRequests).where(eq(swapRequests.id, swapId)).get();
}

export async function createSwapRequest(data) {
  const inserted = await db
    .insert(swapRequests)
    .values({ ...data, status: 'pending', createdAt: nowUnix() })
    .returning()
    .run();
  return inserted[0];
}

export async function updateSwapRequest(swapId, patch) {
  await db.update(swapRequests).set(patch).where(eq(swapRequests.id, swapId)).run();
  return await getSwapRequestById(swapId);
}

// ---------- Purchase Rules & Purchases ----------

export async function getPurchaseRuleById(ruleId) {
  return await db.select().from(purchaseRules).where(eq(purchaseRules.id, ruleId)).get();
}

export async function listPurchaseRules(groupId, onlyActive = true) {
  const cond = onlyActive
    ? and(eq(purchaseRules.groupId, groupId), eq(purchaseRules.isActive, true))
    : eq(purchaseRules.groupId, groupId);
  return await db
    .select()
    .from(purchaseRules)
    .where(cond)
    .orderBy(asc(purchaseRules.id))
    .all();
}

export async function createPurchaseRule(groupId, opts) {
  const inserted = await db
    .insert(purchaseRules)
    .values({
      groupId,
      itemName: String(opts.itemName).trim().slice(0, 100),
      notes: opts.notes ? String(opts.notes).trim().slice(0, 200) : null,
      assignMode: opts.assignMode || 'auto_rotate',
      pinnedResidentId: opts.pinnedResidentId ?? null,
      cadenceType: opts.cadenceType || 'every_n_days',
      cadenceInterval: Math.max(1, Math.floor(Number(opts.cadenceInterval) || 14)),
      cyclesUntilDue: opts.cyclesUntilDue ? Math.max(1, Math.floor(opts.cyclesUntilDue)) : 1,
      nextDueAt: opts.nextDueAt ?? null,
      isActive: true,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0];
}

export async function updatePurchaseRule(ruleId, patch) {
  await db.update(purchaseRules).set(patch).where(eq(purchaseRules.id, ruleId)).run();
  return await getPurchaseRuleById(ruleId);
}

export async function deletePurchaseRule(groupId, ruleId) {
  await db
    .delete(purchaseRules)
    .where(and(eq(purchaseRules.id, ruleId), eq(purchaseRules.groupId, groupId)))
    .run();
  return true;
}

export async function getPurchaseById(purchaseId) {
  return await db.select().from(purchases).where(eq(purchases.id, purchaseId)).get();
}

export async function listPurchases(groupId, statusFilter = null) {
  const cond = statusFilter
    ? and(eq(purchases.groupId, groupId), eq(purchases.status, statusFilter))
    : eq(purchases.groupId, groupId);
  return await db
    .select()
    .from(purchases)
    .where(cond)
    .orderBy(desc(purchases.id))
    .all();
}

export async function listUnpaidReimbursements(groupId) {
  return await db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.groupId, groupId),
        eq(purchases.status, 'bought'),
        eq(purchases.reimburseStatus, 'requested'),
      ),
    )
    .orderBy(asc(purchases.id))
    .all();
}

export async function listNextCyclePendingPurchases(groupId) {
  return await db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.groupId, groupId),
        eq(purchases.status, 'pending'),
        eq(purchases.scheduleForNextCycle, true),
      ),
    )
    .orderBy(asc(purchases.id))
    .all();
}

export async function createPurchase(groupId, opts) {
  const inserted = await db
    .insert(purchases)
    .values({
      groupId,
      ruleId: opts.ruleId ?? null,
      cycleId: opts.cycleId ?? null,
      itemName: String(opts.itemName).trim().slice(0, 100),
      notes: opts.notes ? String(opts.notes).trim().slice(0, 200) : null,
      assignMode: opts.assignMode || 'auto_rotate',
      assignedResidentId: opts.assignedResidentId ?? null,
      dueAt: opts.dueAt ?? null,
      scheduleForNextCycle: Boolean(opts.scheduleForNextCycle),
      status: 'pending',
      currency: opts.currency ?? null,
      reimburseStatus: 'none',
      createdByTgId: opts.createdByTgId ?? null,
      createdAt: nowUnix(),
    })
    .returning()
    .run();
  return inserted[0];
}

export async function updatePurchase(purchaseId, patch) {
  await db.update(purchases).set(patch).where(eq(purchases.id, purchaseId)).run();
  return await getPurchaseById(purchaseId);
}

export async function getPurchaseStatsByResident(groupId) {
  const all = await listPurchases(groupId);
  const stats = {}; // residentId -> { count, lastAt }
  for (const p of all) {
    if (p.status === 'cancelled') continue;
    const rid = p.boughtByResidentId ?? p.assignedResidentId;
    if (!rid) continue;
    const ts = p.boughtAt ?? p.createdAt ?? 0;
    const prev = stats[rid] || { count: 0, lastAt: 0 };
    prev.count += 1;
    if (ts > prev.lastAt) prev.lastAt = ts;
    stats[rid] = prev;
  }
  return stats;
}

// ---------- Stats ----------

export async function getGroupStats(groupId) {
  const resList = await listResidents(groupId);
  const allCycles = await db
    .select()
    .from(cycles)
    .where(and(eq(cycles.groupId, groupId), ne(cycles.status, 'cancelled')))
    .all();
  const validCycleIds = new Set(allCycles.map((c) => c.id));

  const allAssignments = await db
    .select()
    .from(cycleAssignments)
    .where(eq(cycleAssignments.groupId, groupId))
    .all();

  const allPurchases = await listPurchases(groupId);

  const byResident = new Map();
  for (const r of resList) {
    if (r.status === 'discovered' || r.status === 'removed') continue;
    byResident.set(r.id, {
      resident: r,
      assigned: 0,
      done: 0,
      overdue: 0,
      rests: 0,
      purchasesBought: 0,
      totalSpent: 0,
    });
  }

  for (const a of allAssignments) {
    if (!validCycleIds.has(a.cycleId)) continue;
    const row = byResident.get(a.residentId);
    if (!row) continue;
    if (a.isRest) {
      row.rests += 1;
    } else {
      row.assigned += 1;
      if (a.status === 'done') row.done += 1;
      if (a.wasOverdue) row.overdue += 1;
    }
  }

  let unpaidReimbursements = 0;
  for (const p of allPurchases) {
    if (p.status === 'bought') {
      const rid = p.boughtByResidentId ?? p.assignedResidentId;
      const row = rid ? byResident.get(rid) : null;
      if (row) {
        row.purchasesBought += 1;
        if (typeof p.costAmount === 'number') row.totalSpent += p.costAmount;
      }
      if (p.reimburseStatus === 'requested') unpaidReimbursements += 1;
    }
  }

  return {
    totalCycles: allCycles.length,
    unpaidReimbursements,
    rows: Array.from(byResident.values()),
  };
}
