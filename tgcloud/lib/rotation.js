// Pure rotation & fairness engine (no SDK imports)

/**
 * Hungarian algorithm for minimum-cost assignment on an N x N matrix (or N x M with N <= M).
 * Returns array `colForRow` of length N where colForRow[r] is the assigned column index.
 */
export function solveHungarian(costMatrix) {
  const n = costMatrix.length;
  if (n === 0) return [];
  const m = costMatrix[0].length;
  if (m === 0) return new Array(n).fill(-1);

  const transposed = n > m;
  const rows = transposed ? m : n;
  const cols = transposed ? n : m;

  const u = new Array(rows + 1).fill(0);
  const v = new Array(cols + 1).fill(0);
  const p = new Array(cols + 1).fill(0);
  const way = new Array(cols + 1).fill(0);

  for (let i = 1; i <= rows; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(cols + 1).fill(Infinity);
    const used = new Array(cols + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;

      for (let j = 1; j <= cols; j++) {
        if (!used[j]) {
          const val = transposed
            ? costMatrix[j - 1][i0 - 1]
            : costMatrix[i0 - 1][j - 1];
          const cur = val - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      }

      for (let j = 0; j <= cols; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const colForRow = new Array(n).fill(-1);
  for (let j = 1; j <= cols; j++) {
    if (p[j] !== 0) {
      if (transposed) {
        colForRow[j - 1] = p[j] - 1;
      } else {
        colForRow[p[j] - 1] = j - 1;
      }
    }
  }
  return colForRow;
}

function shuffleArray(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function buildLastCycleMap(lastCycleAssignments) {
  const sectionByRes = new Map(); // residentId -> Set<slotKey>
  const restedSet = new Set();
  for (const a of lastCycleAssignments || []) {
    if (a.isRest) {
      restedSet.add(a.residentId);
      continue;
    }
    const key = a.sectionId != null ? `s:${a.sectionId}` : `sp:${a.specialCleaningId}`;
    if (!sectionByRes.has(a.residentId)) sectionByRes.set(a.residentId, new Set());
    sectionByRes.get(a.residentId).add(key);
  }
  return { sectionByRes, restedSet };
}

function makeSlotKey(slot) {
  if (slot.isRest) return 'REST';
  return slot.sectionId != null ? `s:${slot.sectionId}` : `sp:${slot.specialCleaningId}`;
}

function assignShift(residents, poolSlots, offset, shiftStep, rng) {
  const nRes = residents.length;
  const nSlots = poolSlots.length;
  const ringSize = Math.max(nRes, nSlots);
  const normOffset = ((Number(offset) || 0) % ringSize + ringSize) % ringSize;
  const step = Math.max(1, Math.floor(Number(shiftStep) || 1));

  // Build ring of slots + virtual Rest slots
  const ring = poolSlots.slice();
  while (ring.length < ringSize) {
    ring.push({ isRest: true });
  }

  const assignments = [];
  const rests = [];
  const loadByRes = new Map();
  const keysByRes = new Map();
  for (const r of residents) {
    loadByRes.set(r.id, 0);
    keysByRes.set(r.id, new Set());
  }

  // First pass: assign each resident one item from the ring
  const assignedRingIdx = new Set();
  for (let i = 0; i < nRes; i++) {
    const r = residents[i];
    const slotIdx = (i + normOffset) % ringSize;
    assignedRingIdx.add(slotIdx);
    const slot = ring[slotIdx];
    if (slot.isRest) {
      rests.push(r.id);
    } else {
      assignments.push({ ...slot, residentId: r.id });
      loadByRes.set(r.id, (loadByRes.get(r.id) || 0) + 1);
      keysByRes.get(r.id).add(makeSlotKey(slot));
    }
  }

  // Overflow pass: if more real slots than residents, wrap fairly
  const leftoverSlots = [];
  for (let j = 0; j < ring.length; j++) {
    if (!assignedRingIdx.has(j) && !ring[j].isRest) {
      leftoverSlots.push(ring[j]);
    }
  }

  for (const slot of leftoverSlots) {
    const key = makeSlotKey(slot);
    let bestRes = residents[0];
    let bestScore = Infinity;
    for (const r of residents) {
      const load = loadByRes.get(r.id) || 0;
      const dupPenalty = keysByRes.get(r.id).has(key) ? 10 : 0;
      const score = load + dupPenalty + rng() * 0.001;
      if (score < bestScore) {
        bestScore = score;
        bestRes = r;
      }
    }
    assignments.push({ ...slot, residentId: bestRes.id });
    loadByRes.set(bestRes.id, (loadByRes.get(bestRes.id) || 0) + 1);
    keysByRes.get(bestRes.id).add(key);
  }

  const nextOffset = (normOffset + step) % ringSize;
  return { assignments, rests, nextOffset };
}

function assignSmartRandom(residents, poolSlots, lastCycleAssignments, rng) {
  const nRes = residents.length;
  const nSlots = poolSlots.length;
  const { sectionByRes, restedSet } = buildLastCycleMap(lastCycleAssignments);

  const ring = poolSlots.slice();
  while (ring.length < nRes) {
    ring.push({ isRest: true });
  }

  let best = null;
  let bestPenalty = Infinity;
  const attempts = 64;

  for (let t = 0; t < attempts; t++) {
    const shuffledRes = shuffleArray(residents, rng);
    const assignments = [];
    const rests = [];
    const loadByRes = new Map();
    const keysByRes = new Map();
    for (const r of residents) {
      loadByRes.set(r.id, 0);
      keysByRes.set(r.id, new Set());
    }

    let penalty = 0;
    const leftover = [];

    for (let j = 0; j < ring.length; j++) {
      const slot = ring[j];
      if (j < nRes) {
        const r = shuffledRes[j];
        if (slot.isRest) {
          rests.push(r.id);
          if (restedSet.has(r.id)) penalty += 25;
        } else {
          const key = makeSlotKey(slot);
          assignments.push({ ...slot, residentId: r.id });
          loadByRes.set(r.id, (loadByRes.get(r.id) || 0) + 1);
          keysByRes.get(r.id).add(key);
          if (sectionByRes.get(r.id)?.has(key)) penalty += 100;
        }
      } else if (!slot.isRest) {
        leftover.push(slot);
      }
    }

    for (const slot of leftover) {
      const key = makeSlotKey(slot);
      let chosen = shuffledRes[0];
      let chosenScore = Infinity;
      for (const r of shuffledRes) {
        const load = loadByRes.get(r.id) || 0;
        const dup = keysByRes.get(r.id).has(key) ? 50 : 0;
        const rep = sectionByRes.get(r.id)?.has(key) ? 100 : 0;
        const score = load * 20 + dup + rep + rng() * 0.01;
        if (score < chosenScore) {
          chosenScore = score;
          chosen = r;
        }
      }
      assignments.push({ ...slot, residentId: chosen.id });
      if (keysByRes.get(chosen.id).has(key)) penalty += 50;
      if (sectionByRes.get(chosen.id)?.has(key)) penalty += 100;
      loadByRes.set(chosen.id, (loadByRes.get(chosen.id) || 0) + 1);
      keysByRes.get(chosen.id).add(key);
    }

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      best = { assignments, rests };
      if (penalty === 0) break;
    }
  }

  return { assignments: best.assignments, rests: best.rests, nextOffset: 0 };
}

function assignAutoBalance(residents, poolSlots, currentCycleNumber, lastCycleAssignments, historyStats, rng) {
  const nRes = residents.length;
  const sectionStats = historyStats?.sectionStats || {};
  const residentTotals = historyStats?.residentTotals || {};
  const { sectionByRes, restedSet } = buildLastCycleMap(lastCycleAssignments);

  // Average historical worked count for workload fairness
  let totalWorkedSum = 0;
  for (const r of residents) {
    totalWorkedSum += residentTotals[r.id]?.worked || 0;
  }
  const avgWorked = nRes > 0 ? totalWorkedSum / nRes : 0;

  function computeSlotCost(r, slot, currentLoad, currentKeys) {
    const totals = residentTotals[r.id] || { worked: 0, rests: 0 };
    const workloadDelta = totals.worked - avgWorked;

    if (slot.isRest) {
      let cost = totals.rests * 150 - totals.worked * 40;
      if (restedSet.has(r.id)) cost += 500;
      return cost + rng() * 0.01;
    }

    const key = makeSlotKey(slot);
    let cost = 0;

    if (slot.sectionId != null) {
      const st = sectionStats[`${r.id}:${slot.sectionId}`];
      if (!st || st.count === 0) {
        // Never cleaned this section — top priority!
        cost += 0;
      } else {
        const cyclesSince = Math.max(0, currentCycleNumber - st.lastCycleNumber);
        // Longer ago = lower cost
        const recencyCost = Math.max(10, 1000 - cyclesSince * 80);
        cost += recencyCost + st.count * 120;
      }
    } else {
      // Special cleaning without a base section
      cost += workloadDelta * 60;
    }

    // Strongly avoid repeating the exact same section back-to-back
    if (sectionByRes.get(r.id)?.has(key)) cost += 800;
    // Avoid giving the same person two slots of the same section in one cycle
    if (currentKeys.has(key)) cost += 600;
    // Balance total workload & current cycle load
    cost += workloadDelta * 30 + currentLoad * 250;
    // Tiny tie-breaker
    return cost + rng() * 0.01;
  }

  const assignments = [];
  const rests = [];
  const loadByRes = new Map();
  const keysByRes = new Map();
  for (const r of residents) {
    loadByRes.set(r.id, 0);
    keysByRes.set(r.id, new Set());
  }

  let remainingSlots = poolSlots.slice();

  // First round: assign min(nRes, nSlots) slots (+ virtual Rest slots if nRes > nSlots)
  const firstBatch = remainingSlots.slice(0, nRes);
  remainingSlots = remainingSlots.slice(nRes);

  const cols = firstBatch.slice();
  while (cols.length < nRes) {
    cols.push({ isRest: true });
  }

  const matrix = residents.map((r) =>
    cols.map((slot) => computeSlotCost(r, slot, 0, keysByRes.get(r.id))),
  );
  const colForRow = solveHungarian(matrix);

  for (let i = 0; i < nRes; i++) {
    const r = residents[i];
    const colIdx = colForRow[i];
    const slot = cols[colIdx];
    if (slot.isRest) {
      rests.push(r.id);
    } else {
      assignments.push({ ...slot, residentId: r.id });
      loadByRes.set(r.id, (loadByRes.get(r.id) || 0) + 1);
      keysByRes.get(r.id).add(makeSlotKey(slot));
    }
  }

  // Overflow rounds if poolSlots.length > residents.length
  while (remainingSlots.length > 0) {
    const batch = remainingSlots.slice(0, nRes);
    remainingSlots = remainingSlots.slice(nRes);

    const overflowMatrix = residents.map((r) =>
      batch.map((slot) =>
        computeSlotCost(r, slot, loadByRes.get(r.id) || 0, keysByRes.get(r.id)),
      ),
    );
    const assigned = solveHungarian(overflowMatrix);
    for (let i = 0; i < nRes; i++) {
      const colIdx = assigned[i];
      if (colIdx === -1) continue;
      const r = residents[i];
      const slot = batch[colIdx];
      assignments.push({ ...slot, residentId: r.id });
      loadByRes.set(r.id, (loadByRes.get(r.id) || 0) + 1);
      keysByRes.get(r.id).add(makeSlotKey(slot));
    }
  }

  return { assignments, rests, nextOffset: 0 };
}

/**
 * Compute cleaning schedule assignments for a cycle.
 */
export function generateAssignments({
  mode = 'auto_balance',
  shiftStep = 1,
  rotationOffset = 0,
  currentCycleNumber = 1,
  residents = [],
  sections = [],
  standaloneSpecials = [],
  attachedSpecialsBySection = {},
  lastCycleAssignments = [],
  historyStats = { sectionStats: {}, residentTotals: {} },
  rng = Math.random,
}) {
  if (!residents.length) {
    return { assignments: [], rests: [], nextOffset: rotationOffset, shortfall: false };
  }

  const activeResIds = new Set(residents.map((r) => r.id));
  const poolSlots = [];
  const pinnedAssignments = [];

  for (const sec of sections) {
    const baseTasks = Array.isArray(sec.tasks) ? sec.tasks.slice() : [];
    const attached = attachedSpecialsBySection[sec.id] || [];
    for (const sp of attached) {
      baseTasks.push(`✨ ${sp.title}`);
    }
    const count = Math.max(1, Math.floor(Number(sec.peopleNeeded) || 1));
    for (let i = 0; i < count; i++) {
      poolSlots.push({
        sectionId: sec.id,
        specialCleaningId: null,
        sectionName: sec.name,
        tasks: baseTasks.slice(),
        isRest: false,
      });
    }
  }

  for (const sp of standaloneSpecials) {
    const spTasks = sp.notes ? [sp.notes] : [];
    const count = Math.max(1, Math.floor(Number(sp.peopleNeeded) || 1));
    const slotBase = {
      sectionId: null,
      specialCleaningId: sp.id,
      sectionName: sp.title,
      tasks: spTasks,
      isRest: false,
    };

    if (sp.pinnedResidentId && activeResIds.has(sp.pinnedResidentId)) {
      pinnedAssignments.push({ ...slotBase, residentId: sp.pinnedResidentId });
      for (let i = 1; i < count; i++) {
        poolSlots.push({ ...slotBase, tasks: spTasks.slice() });
      }
    } else {
      for (let i = 0; i < count; i++) {
        poolSlots.push({ ...slotBase, tasks: spTasks.slice() });
      }
    }
  }

  const shortfall = poolSlots.length > residents.length;

  let result;
  if (poolSlots.length === 0) {
    result = {
      assignments: [],
      rests: residents
        .filter((r) => !pinnedAssignments.some((p) => p.residentId === r.id))
        .map((r) => r.id),
      nextOffset: rotationOffset,
    };
  } else if (mode === 'shift') {
    result = assignShift(residents, poolSlots, rotationOffset, shiftStep, rng);
  } else if (mode === 'smart_random') {
    result = assignSmartRandom(residents, poolSlots, lastCycleAssignments, rng);
  } else {
    result = assignAutoBalance(
      residents,
      poolSlots,
      currentCycleNumber,
      lastCycleAssignments,
      historyStats,
      rng,
    );
  }

  const pinnedResIds = new Set(pinnedAssignments.map((p) => p.residentId));
  const filteredRests = result.rests.filter((rid) => !pinnedResIds.has(rid));

  return {
    assignments: [...result.assignments, ...pinnedAssignments],
    rests: filteredRests,
    nextOffset: result.nextOffset,
    shortfall,
  };
}

/**
 * Pick the fairest active resident for an auto-rotated purchase.
 */
export function pickNextPurchaseResident(residents, purchaseStats = {}, rng = Math.random) {
  if (!residents || residents.length === 0) return null;
  let best = residents[0];
  let bestCount = Infinity;
  let bestLastAt = Infinity;
  let bestTie = Infinity;

  for (const r of residents) {
    const st = purchaseStats[r.id] || { count: 0, lastAt: 0 };
    const tie = rng();
    if (
      st.count < bestCount ||
      (st.count === bestCount && st.lastAt < bestLastAt) ||
      (st.count === bestCount && st.lastAt === bestLastAt && tie < bestTie)
    ) {
      best = r;
      bestCount = st.count;
      bestLastAt = st.lastAt;
      bestTie = tie;
    }
  }
  return best;
}
