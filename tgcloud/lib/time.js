export const COMMON_TIMEZONES = [
  'Europe/Kyiv',
  'Europe/Warsaw',
  'Europe/Berlin',
  'Europe/London',
  'UTC',
];

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getZonedParts(unixSec, timeZone = 'UTC') {
  const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const date = new Date(unixSec * 1000);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    weekday: WEEKDAY_MAP[map.weekday] ?? 0,
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/**
 * Convert a local wall-clock date/time in `timeZone` into UTC unix seconds.
 * Iterates once to adjust accurately across DST transitions.
 */
export function zonedDateTimeToUnix(year, month, day, hour, minute = 0, timeZone = 'UTC') {
  const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);

  let guessSec = Math.floor(targetAsUtcMs / 1000);
  for (let i = 0; i < 3; i++) {
    const p = getZonedParts(guessSec, tz);
    const actualAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diffSec = Math.round((targetAsUtcMs - actualAsUtcMs) / 1000);
    if (diffSec === 0) break;
    guessSec += diffSec;
  }
  return guessSec;
}

function addLocalDays(year, month, day, deltaDays) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

/**
 * Compute next scheduled UTC unix timestamp strictly after `fromUnixSec`.
 */
export function computeNextRunAt(group, fromUnixSec) {
  const cadenceType = group.cadenceType || 'manual';
  if (cadenceType === 'manual') return null;

  const tz = isValidTimeZone(group.timezone) ? group.timezone : 'UTC';
  const targetHour = Math.max(0, Math.min(23, Number(group.scheduleHour) || 0));
  const targetDow = ((Number(group.scheduleDow) || 0) % 7 + 7) % 7;

  if (cadenceType === 'weekly') {
    const nowP = getZonedParts(fromUnixSec, tz);
    let delta = (targetDow - nowP.weekday + 7) % 7;
    const candidateDay = addLocalDays(nowP.year, nowP.month, nowP.day, delta);
    let candidate = zonedDateTimeToUnix(candidateDay.year, candidateDay.month, candidateDay.day, targetHour, 0, tz);
    if (candidate <= fromUnixSec) {
      const nextDay = addLocalDays(nowP.year, nowP.month, nowP.day, delta + 7);
      candidate = zonedDateTimeToUnix(nextDay.year, nextDay.month, nextDay.day, targetHour, 0, tz);
    }
    return candidate;
  }

  if (cadenceType === 'biweekly') {
    if (group.nextRunAt && group.nextRunAt <= fromUnixSec) {
      let cur = group.nextRunAt;
      while (cur <= fromUnixSec) {
        const p = getZonedParts(cur, tz);
        const nd = addLocalDays(p.year, p.month, p.day, 14);
        cur = zonedDateTimeToUnix(nd.year, nd.month, nd.day, targetHour, 0, tz);
      }
      return cur;
    }
    const nowP = getZonedParts(fromUnixSec, tz);
    let delta = (targetDow - nowP.weekday + 7) % 7;
    const candidateDay = addLocalDays(nowP.year, nowP.month, nowP.day, delta);
    let candidate = zonedDateTimeToUnix(candidateDay.year, candidateDay.month, candidateDay.day, targetHour, 0, tz);
    if (candidate <= fromUnixSec) {
      const nextDay = addLocalDays(nowP.year, nowP.month, nowP.day, delta + 7);
      candidate = zonedDateTimeToUnix(nextDay.year, nextDay.month, nextDay.day, targetHour, 0, tz);
    }
    return candidate;
  }

  if (cadenceType === 'every_n_days') {
    const days = Math.max(1, Math.floor(Number(group.cadenceDays) || 7));
    const nowP = getZonedParts(fromUnixSec, tz);
    const nd = addLocalDays(nowP.year, nowP.month, nowP.day, days);
    let candidate = zonedDateTimeToUnix(nd.year, nd.month, nd.day, targetHour, 0, tz);
    if (candidate <= fromUnixSec) {
      const nd2 = addLocalDays(nowP.year, nowP.month, nowP.day, days + 1);
      candidate = zonedDateTimeToUnix(nd2.year, nd2.month, nd2.day, targetHour, 0, tz);
    }
    return candidate;
  }

  return null;
}

export function isWithinDaytimeWindow(unixSec, timeZone = 'UTC', startHour = 9, endHour = 21) {
  const { hour } = getZonedParts(unixSec, timeZone);
  return hour >= startHour && hour < endHour;
}

export function computeCycleDeadline(group, nowSec, nextRunAt = null) {
  const mode = group.deadlineMode || 'next_schedule';
  if (mode === 'next_schedule' && group.cadenceType !== 'manual') {
    return nextRunAt ?? computeNextRunAt(group, nowSec);
  }
  return group.deadlineHours > 0 ? nowSec + group.deadlineHours * 3600 : null;
}

export function formatDateTime(unixSec, timeZone = 'UTC', lang = 'en') {
  if (!unixSec) return '—';
  const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const locale = lang === 'uk' ? 'uk-UA' : 'en-GB';
  return new Intl.DateTimeFormat(locale, {
    timeZone: tz,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(unixSec * 1000));
}
