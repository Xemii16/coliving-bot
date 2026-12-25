import { db, EndpointError } from 'sdk';
import { eq, and } from 'sdk/db';
import { swapRequests, purchases } from '../schema.js';
import { isGroupAdmin } from './auth.js';
import { COMMON_TIMEZONES, formatDateTime } from './time.js';
import {
  getGroupById,
  getResidentByTgUser,
  listResidents,
  getResidentsMap,
  listRooms,
  listSections,
  listSpecialCleanings,
  getActiveCycle,
  listCycleAssignments,
  listPurchaseRules,
  getGroupStats,
} from './dbHelpers.js';
import { formatResidentLabel, formatAssignmentTitle } from './formatters.js';

export const PRESET_CURRENCIES = ['UAH', 'EUR', 'USD', 'PLN'];

export function requireUser(ctx) {
  const user = ctx?.initData?.user;
  if (!user || !user.id) {
    throw new EndpointError('Unauthorized', { code: 'UNAUTHORIZED' });
  }
  return user;
}

export async function requireGroupAccess(groupId, user, { requireAdmin = false } = {}) {
  const gid = Number(groupId);
  if (!Number.isFinite(gid) || gid <= 0) {
    throw new EndpointError('Invalid group ID', { code: 'INVALID_GROUP_ID' });
  }
  const group = await getGroupById(gid);
  if (!group) {
    throw new EndpointError('Group not found', { code: 'GROUP_NOT_FOUND' });
  }
  const [isAdmin, resident] = await Promise.all([
    isGroupAdmin(group, user.id),
    getResidentByTgUser(group.id, user.id),
  ]);
  if (requireAdmin && !isAdmin) {
    throw new EndpointError('Admin access required', { code: 'FORBIDDEN' });
  }
  if (!isAdmin && (!resident || resident.status === 'removed')) {
    throw new EndpointError('Group access denied', { code: 'FORBIDDEN' });
  }
  return {
    group,
    isAdmin,
    resident: resident && resident.status !== 'removed' ? resident : null,
  };
}

export async function buildGroupPayload(group, user, isAdmin, currentResident) {
  const lang = group.lang || 'en';
  const [
    allResidents,
    residentsById,
    allRooms,
    allSections,
    activeCycle,
    specials,
    allPurchases,
    rules,
    stats,
  ] = await Promise.all([
    listResidents(group.id),
    getResidentsMap(group.id),
    listRooms(group.id, false),
    listSections(group.id, false),
    getActiveCycle(group.id),
    listSpecialCleanings(group.id, true),
    db.select().from(purchases).where(eq(purchases.groupId, group.id)).all(),
    listPurchaseRules(group.id, true),
    getGroupStats(group.id),
  ]);

  const residents = allResidents
    .filter((r) => r.status !== 'removed')
    .map((r) => ({
      ...r,
      label: formatResidentLabel(r),
    }));

  const sectionById = new Map(allSections.map((s) => [s.id, s]));
  const roomById = new Map(allRooms.map((rm) => [rm.id, rm]));
  const sectionsByRoom = new Map();
  const orphanSections = [];

  for (const s of allSections) {
    if (s.roomId != null && roomById.has(s.roomId)) {
      if (!sectionsByRoom.has(s.roomId)) sectionsByRoom.set(s.roomId, []);
      sectionsByRoom.get(s.roomId).push(s);
    } else {
      orphanSections.push(s);
    }
  }

  const rooms = allRooms.map((rm) => ({
    ...rm,
    sections: sectionsByRoom.get(rm.id) || [],
  }));

  let hydratedCycle = null;
  const incomingSwaps = [];
  const outgoingSwaps = [];

  if (activeCycle) {
    const [rawAssignments, pendingSwaps] = await Promise.all([
      listCycleAssignments(activeCycle.id),
      db
        .select()
        .from(swapRequests)
        .where(and(eq(swapRequests.cycleId, activeCycle.id), eq(swapRequests.status, 'pending')))
        .all(),
    ]);

    const assignments = rawAssignments.map((a) => {
      const res = residentsById.get(a.residentId);
      return {
        ...a,
        title: formatAssignmentTitle(a),
        residentLabel: res ? formatResidentLabel(res, `#${a.residentId}`) : `#${a.residentId}`,
      };
    });

    const assignmentById = new Map(assignments.map((a) => [a.id, a]));
    const workItems = assignments.filter((a) => !a.isRest);
    const doneCount = workItems.filter((a) => a.status === 'done').length;

    hydratedCycle = {
      ...activeCycle,
      deadlineFormatted: activeCycle.deadlineAt
        ? formatDateTime(activeCycle.deadlineAt, group.timezone, lang)
        : null,
      progress: { done: doneCount, total: workItems.length },
      assignments,
    };

    for (const sw of pendingSwaps) {
      const fromAsgn = assignmentById.get(sw.fromAssignmentId);
      const toAsgn = sw.toAssignmentId != null ? assignmentById.get(sw.toAssignmentId) : null;
      const fromRes = residentsById.get(sw.fromResidentId);
      const toRes = residentsById.get(sw.toResidentId);
      const enriched = {
        ...sw,
        mode: sw.toAssignmentId != null ? 'trade' : 'cover',
        fromSectionTitle: fromAsgn ? fromAsgn.title : `#${sw.fromAssignmentId}`,
        toSectionTitle: toAsgn ? toAsgn.title : null,
        fromResidentLabel: fromRes ? formatResidentLabel(fromRes) : `#${sw.fromResidentId}`,
        toResidentLabel: toRes ? formatResidentLabel(toRes) : `#${sw.toResidentId}`,
        canRespond: Boolean(isAdmin || (currentResident && sw.toResidentId === currentResident.id)),
        canCancel: Boolean(isAdmin || (currentResident && sw.fromResidentId === currentResident.id)),
      };
      if (currentResident && sw.toResidentId === currentResident.id) {
        incomingSwaps.push(enriched);
      } else if (isAdmin && !(currentResident && sw.fromResidentId === currentResident.id)) {
        incomingSwaps.push(enriched);
      }
      if (currentResident && sw.fromResidentId === currentResident.id) {
        outgoingSwaps.push(enriched);
      }
    }
  }

  const specialCleanings = specials.map((sp) => {
    let attachSectionTitle = null;
    if (sp.attachSectionId != null && sectionById.has(sp.attachSectionId)) {
      const sec = sectionById.get(sp.attachSectionId);
      const rm = sec.roomId != null ? roomById.get(sec.roomId) : null;
      attachSectionTitle = rm ? `${rm.name} — ${sec.name}` : sec.name;
    }
    const pinnedRes = sp.pinnedResidentId != null ? residentsById.get(sp.pinnedResidentId) : null;
    return {
      ...sp,
      attachSectionTitle,
      pinnedResidentLabel: pinnedRes ? formatResidentLabel(pinnedRes) : null,
    };
  });

  const enrichPurchase = (p) => {
    const assigned = p.assignedResidentId != null ? residentsById.get(p.assignedResidentId) : null;
    const boughtBy =
      (p.boughtByResidentId ?? p.assignedResidentId) != null
        ? residentsById.get(p.boughtByResidentId ?? p.assignedResidentId)
        : null;
    const payer =
      p.reimbursePayerResidentId != null ? residentsById.get(p.reimbursePayerResidentId) : null;
    const buyerId = p.boughtByResidentId ?? p.assignedResidentId;
    const callerId = currentResident?.id ?? null;

    const isPending = p.status === 'pending';
    const isBought = p.status === 'bought';
    const isBuyer = callerId != null && buyerId === callerId;
    const isAssigned = callerId != null && p.assignedResidentId === callerId;
    const isPayer = callerId != null && p.reimbursePayerResidentId === callerId;
    const isTreasurer = callerId != null && group.treasurerResidentId === callerId;

    return {
      ...p,
      assignedLabel: assigned ? formatResidentLabel(assigned) : null,
      boughtByLabel: boughtBy ? formatResidentLabel(boughtBy) : null,
      payerLabel: payer ? formatResidentLabel(payer) : null,
      dueFormatted: p.dueAt ? formatDateTime(p.dueAt, group.timezone, lang) : null,
      canClaim: isPending && (!p.assignedResidentId || p.assignMode === 'open'),
      canMarkBought:
        isPending && (isAdmin || isAssigned || !p.assignedResidentId || p.assignMode === 'open'),
      canEnterCost: isBought && p.reimburseStatus === 'none' && (isAdmin || isBuyer || isAssigned),
      canCompensate:
        isBought &&
        p.reimburseStatus === 'requested' &&
        (isAdmin || isBuyer || isPayer || isTreasurer),
    };
  };

  const pendingPurchases = allPurchases
    .filter((p) => p.status === 'pending')
    .sort((a, b) => a.id - b.id)
    .map(enrichPurchase);

  const unpaidPurchases = allPurchases
    .filter((p) => p.status === 'bought' && p.reimburseStatus === 'requested')
    .sort((a, b) => a.id - b.id)
    .map(enrichPurchase);

  const recentBoughtPurchases = allPurchases
    .filter((p) => p.status === 'bought' && p.reimburseStatus === 'none')
    .sort((a, b) => (b.boughtAt || 0) - (a.boughtAt || 0) || b.id - a.id)
    .slice(0, 15)
    .map(enrichPurchase);

  const purchaseRules = rules.map((r) => {
    const pinnedRes = r.pinnedResidentId != null ? residentsById.get(r.pinnedResidentId) : null;
    return {
      ...r,
      pinnedResidentLabel: pinnedRes ? formatResidentLabel(pinnedRes) : null,
      nextDueFormatted: r.nextDueAt ? formatDateTime(r.nextDueAt, group.timezone, lang) : null,
    };
  });

  const hydratedCurrentResident = currentResident
    ? { ...currentResident, label: formatResidentLabel(currentResident) }
    : null;

  return {
    group: {
      ...group,
      nextRunFormatted: group.nextRunAt
        ? formatDateTime(group.nextRunAt, group.timezone, lang)
        : null,
    },
    isAdmin,
    currentResident: hydratedCurrentResident,
    residents,
    rooms,
    orphanSections,
    activeCycle: hydratedCycle,
    swaps: {
      incoming: incomingSwaps,
      outgoing: outgoingSwaps,
    },
    specialCleanings,
    purchases: {
      pending: pendingPurchases,
      unpaid: unpaidPurchases,
      recentBought: recentBoughtPurchases,
    },
    purchaseRules,
    stats,
    timezones: COMMON_TIMEZONES,
    currencies: PRESET_CURRENCIES,
    viewerTgUserId: user.id,
  };
}
