import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidTimeZone,
  getZonedParts,
  zonedDateTimeToUnix,
  computeNextRunAt,
  isWithinDaytimeWindow,
  computeCycleDeadline,
} from '../tgcloud/lib/time.js';

test('isValidTimeZone validates IANA timezones', () => {
  assert.equal(isValidTimeZone('Europe/Kyiv'), true);
  assert.equal(isValidTimeZone('UTC'), true);
  assert.equal(isValidTimeZone('Mars/Olympus_Mons'), false);
  assert.equal(isValidTimeZone(''), false);
});

test('zonedDateTimeToUnix round-trips cleanly in Europe/Kyiv (summer & winter)', () => {
  const winter = zonedDateTimeToUnix(2026, 1, 15, 10, 0, 'Europe/Kyiv');
  const wp = getZonedParts(winter, 'Europe/Kyiv');
  assert.equal(wp.year, 2026);
  assert.equal(wp.month, 1);
  assert.equal(wp.day, 15);
  assert.equal(wp.hour, 10);
  // Winter in Kyiv is UTC+2
  assert.equal(getZonedParts(winter, 'UTC').hour, 8);

  const summer = zonedDateTimeToUnix(2026, 7, 15, 10, 0, 'Europe/Kyiv');
  const sp = getZonedParts(summer, 'Europe/Kyiv');
  assert.equal(sp.hour, 10);
  // Summer in Kyiv is UTC+3
  assert.equal(getZonedParts(summer, 'UTC').hour, 7);
});

test('computeNextRunAt returns null for manual cadence', () => {
  assert.equal(computeNextRunAt({ cadenceType: 'manual' }, 1700000000), null);
});

test('computeNextRunAt computes next weekly Sunday 10:00 strictly in future', () => {
  // 2026-12-25 is Friday
  const fridayNoonUtc = Math.floor(Date.UTC(2026, 11, 25, 12, 0, 0) / 1000);
  const next = computeNextRunAt(
    { cadenceType: 'weekly', scheduleDow: 0, scheduleHour: 10, timezone: 'Europe/Kyiv' },
    fridayNoonUtc,
  );
  const p = getZonedParts(next, 'Europe/Kyiv');
  assert.equal(p.weekday, 0); // Sunday
  assert.equal(p.day, 27);
  assert.equal(p.hour, 10);
});

test('computeNextRunAt advances biweekly by 14 local days when previous run is reached', () => {
  const sun10 = zonedDateTimeToUnix(2026, 12, 27, 10, 0, 'Europe/Kyiv');
  const next = computeNextRunAt(
    {
      cadenceType: 'biweekly',
      scheduleDow: 0,
      scheduleHour: 10,
      timezone: 'Europe/Kyiv',
      nextRunAt: sun10,
    },
    sun10,
  );
  const p = getZonedParts(next, 'Europe/Kyiv');
  assert.equal(p.year, 2027);
  assert.equal(p.month, 1);
  assert.equal(p.day, 10);
  assert.equal(p.hour, 10);
});

test('computeNextRunAt handles every_n_days cadence', () => {
  const start = zonedDateTimeToUnix(2026, 12, 25, 9, 0, 'UTC');
  const next = computeNextRunAt(
    { cadenceType: 'every_n_days', cadenceDays: 5, scheduleHour: 18, timezone: 'UTC' },
    start,
  );
  const p = getZonedParts(next, 'UTC');
  assert.equal(p.day, 30);
  assert.equal(p.hour, 18);
});

test('isWithinDaytimeWindow checks 09:00-21:00 in local timezone', () => {
  const night = zonedDateTimeToUnix(2026, 12, 25, 3, 0, 'Europe/Kyiv');
  const morningStart = zonedDateTimeToUnix(2026, 12, 25, 9, 0, 'Europe/Kyiv');
  const afternoon = zonedDateTimeToUnix(2026, 12, 25, 15, 0, 'Europe/Kyiv');
  const eveningEnd = zonedDateTimeToUnix(2026, 12, 25, 21, 0, 'Europe/Kyiv');

  assert.equal(isWithinDaytimeWindow(night, 'Europe/Kyiv'), false);
  assert.equal(isWithinDaytimeWindow(morningStart, 'Europe/Kyiv'), true);
  assert.equal(isWithinDaytimeWindow(afternoon, 'Europe/Kyiv'), true);
  assert.equal(isWithinDaytimeWindow(eveningEnd, 'Europe/Kyiv'), false);
});

test('computeCycleDeadline supports next_schedule, manual fallback, and fixed_hours', () => {
  const start = zonedDateTimeToUnix(2026, 12, 25, 12, 0, 'Europe/Kyiv');
  const nextRun = zonedDateTimeToUnix(2026, 12, 27, 10, 0, 'Europe/Kyiv');

  // next_schedule with weekly cadence uses next scheduled run
  assert.equal(
    computeCycleDeadline(
      { deadlineMode: 'next_schedule', cadenceType: 'weekly', deadlineHours: 72 },
      start,
      nextRun,
    ),
    nextRun,
  );

  // next_schedule with manual cadence falls back to deadlineHours
  assert.equal(
    computeCycleDeadline(
      { deadlineMode: 'next_schedule', cadenceType: 'manual', deadlineHours: 48 },
      start,
      null,
    ),
    start + 48 * 3600,
  );

  // fixed_hours ignores nextRun
  assert.equal(
    computeCycleDeadline(
      { deadlineMode: 'fixed_hours', cadenceType: 'weekly', deadlineHours: 24 },
      start,
      nextRun,
    ),
    start + 24 * 3600,
  );
});
