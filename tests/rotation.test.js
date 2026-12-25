import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAssignments,
  pickNextPurchaseResident,
  solveHungarian,
} from '../tgcloud/lib/rotation.js';

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const residents3 = [
  { id: 1, displayName: 'Alice' },
  { id: 2, displayName: 'Bob' },
  { id: 3, displayName: 'Cara' },
];

const residents4 = [...residents3, { id: 4, displayName: 'Dan' }];

const sections3 = [
  { id: 10, name: 'Kitchen: Floor & Sink', tasks: ['Sweep floor', 'Scrub sink'], peopleNeeded: 1 },
  { id: 20, name: 'Bathroom', tasks: ['Clean mirror', 'Mop'], peopleNeeded: 1 },
  { id: 30, name: 'Hallway', tasks: ['Vacuum'], peopleNeeded: 1 },
];

test('solveHungarian finds optimal minimum cost assignment', () => {
  const matrix = [
    [10, 2, 8],
    [1, 9, 7],
    [5, 6, 1],
  ];
  const cols = solveHungarian(matrix);
  assert.deepEqual(cols, [1, 0, 2]);
});

test('shift rotation advances deterministically by step 1 and step 2', () => {
  const r1 = generateAssignments({
    mode: 'shift',
    shiftStep: 1,
    rotationOffset: 0,
    residents: residents3,
    sections: sections3,
    rng: makeSeededRng(1),
  });
  assert.equal(r1.nextOffset, 1);
  assert.equal(r1.shortfall, false);
  assert.deepEqual(r1.assignments.map((a) => [a.residentId, a.sectionId]), [
    [1, 10],
    [2, 20],
    [3, 30],
  ]);

  const r2 = generateAssignments({
    mode: 'shift',
    shiftStep: 1,
    rotationOffset: r1.nextOffset,
    residents: residents3,
    sections: sections3,
    rng: makeSeededRng(1),
  });
  assert.equal(r2.nextOffset, 2);
  assert.deepEqual(r2.assignments.map((a) => [a.residentId, a.sectionId]), [
    [1, 20],
    [2, 30],
    [3, 10],
  ]);

  const rStep2 = generateAssignments({
    mode: 'shift',
    shiftStep: 2,
    rotationOffset: 0,
    residents: residents3,
    sections: sections3,
    rng: makeSeededRng(1),
  });
  assert.equal(rStep2.nextOffset, 2);
});

test('shift rotation handles rotating Rest slots when residents > slots', () => {
  const restsSeen = new Set();
  let offset = 0;
  for (let i = 0; i < 4; i++) {
    const res = generateAssignments({
      mode: 'shift',
      shiftStep: 1,
      rotationOffset: offset,
      residents: residents4,
      sections: sections3,
      rng: makeSeededRng(i + 1),
    });
    assert.equal(res.rests.length, 1);
    restsSeen.add(res.rests[0]);
    offset = res.nextOffset;
  }
  assert.equal(restsSeen.size, 4);
});

test('shift rotation wraps fairly when residents < slots (shortfall)', () => {
  const res = generateAssignments({
    mode: 'shift',
    shiftStep: 1,
    rotationOffset: 0,
    residents: residents3.slice(0, 2),
    sections: sections3,
    rng: makeSeededRng(7),
  });
  assert.equal(res.shortfall, true);
  assert.equal(res.assignments.length, 3);
  assert.equal(res.rests.length, 0);
  // Each resident gets at least 1 task (2 + 1 split)
  const counts = new Map();
  for (const a of res.assignments) counts.set(a.residentId, (counts.get(a.residentId) || 0) + 1);
  assert.equal(counts.size, 2);
  assert.ok(Math.max(...counts.values()) <= 2);
});

test('smart_random avoids back-to-back repeats of same section', () => {
  const rng = makeSeededRng(123);
  const first = generateAssignments({
    mode: 'smart_random',
    residents: residents3,
    sections: sections3,
    lastCycleAssignments: [],
    rng,
  });
  const second = generateAssignments({
    mode: 'smart_random',
    residents: residents3,
    sections: sections3,
    lastCycleAssignments: first.assignments,
    rng,
  });

  const prevByRes = new Map(first.assignments.map((a) => [a.residentId, a.sectionId]));
  for (const a of second.assignments) {
    assert.notEqual(a.sectionId, prevByRes.get(a.residentId));
  }
});

test('auto_balance rotates residents through sections they have not cleaned longest', () => {
  const rng = makeSeededRng(99);
  const sectionStats = {};
  const residentTotals = {};
  let lastAssignments = [];

  for (let cycle = 1; cycle <= 3; cycle++) {
    const res = generateAssignments({
      mode: 'auto_balance',
      currentCycleNumber: cycle,
      residents: residents3,
      sections: sections3,
      lastCycleAssignments: lastAssignments,
      historyStats: { sectionStats, residentTotals },
      rng,
    });
    for (const a of res.assignments) {
      const key = `${a.residentId}:${a.sectionId}`;
      sectionStats[key] = {
        count: (sectionStats[key]?.count || 0) + 1,
        lastCycleNumber: cycle,
      };
      residentTotals[a.residentId] = {
        worked: (residentTotals[a.residentId]?.worked || 0) + 1,
        rests: residentTotals[a.residentId]?.rests || 0,
      };
    }
    lastAssignments = res.assignments;
  }

  // After 3 cycles with 3 residents & 3 sections, every resident cleaned every section exactly once!
  for (const r of residents3) {
    for (const s of sections3) {
      assert.equal(sectionStats[`${r.id}:${s.id}`]?.count, 1);
    }
  }
});

test('standalone pinned special cleanings & attached specials are included properly (1 person per section, no checklists)', () => {
  const res = generateAssignments({
    mode: 'auto_balance',
    residents: residents4,
    sections: [
      { id: 10, roomName: 'Kitchen', name: 'Floor & Sink', tasks: ['Ignored legacy checklist'], peopleNeeded: 3 },
      { id: 11, roomName: 'Kitchen', name: 'Stove & Counter', tasks: [] },
    ],
    standaloneSpecials: [
      { id: 99, title: 'Clean fridge', notes: 'Remove expired food', peopleNeeded: 2, pinnedResidentId: 4 },
    ],
    attachedSpecialsBySection: {
      10: [{ id: 100, title: 'Descale kettle' }],
    },
    rng: makeSeededRng(5),
  });

  const fridge = res.assignments.find((a) => a.specialCleaningId === 99);
  assert.ok(fridge);
  assert.equal(fridge.residentId, 4);
  assert.deepEqual(fridge.tasks, []);
  assert.ok(!res.rests.includes(4)); // Pinned resident should not appear in Rest

  // Strictly 1 slot per section even if legacy peopleNeeded > 1
  const sec10Slots = res.assignments.filter((a) => a.sectionId === 10);
  const sec11Slots = res.assignments.filter((a) => a.sectionId === 11);
  assert.equal(sec10Slots.length, 1);
  assert.equal(sec11Slots.length, 1);
  assert.equal(sec10Slots[0].roomName, 'Kitchen');
  assert.deepEqual(sec10Slots[0].tasks, ['✨ Descale kettle']);
  assert.notEqual(sec10Slots[0].residentId, sec11Slots[0].residentId);
});

test('pickNextPurchaseResident chooses lowest count then oldest timestamp', () => {
  const picked = pickNextPurchaseResident(residents3, {
    1: { count: 2, lastAt: 100 },
    2: { count: 1, lastAt: 500 },
    3: { count: 1, lastAt: 200 },
  });
  assert.equal(picked.id, 3);
});
