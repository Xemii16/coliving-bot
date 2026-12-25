import { db } from 'sdk';
import { eq } from 'sdk/db';
import { cycles } from '../schema.js';
import { t } from '../lib/i18n.js';
import { formatDateTime, isWithinDaytimeWindow } from '../lib/time.js';
import {
  nowUnix,
  listActiveGroups,
  updateGroup,
  updateGroupChatId,
  getActiveCycle,
  listCycleAssignments,
  getResidentsMap,
} from '../lib/dbHelpers.js';
import {
  escHtml,
  formatAssignmentTitle,
  mentionResident,
  sendGroupMessageWithMigration,
  trySendDm,
} from '../lib/formatters.js';
import { generateAndPostSchedule } from '../lib/scheduleEngine.js';
import { triggerDuePurchaseRulesByTime } from '../lib/purchaseEngine.js';

const MIN_REMINDER_GAP_SEC = 6 * 3600;
const LAST_CALL_BEFORE_SEC = 4 * 3600;
const LAST_CALL_URGENT_SEC = 2 * 3600;
const MIN_CYCLE_FOR_MID_REMINDER_SEC = 48 * 3600;

/**
 * Pure decision helper returning which smart reminder stage should fire now:
 * 'mid_cycle' | 'pre_deadline' | 'last_call' | 'overdue' | null
 */
export function evaluateSmartReminderStage(group, cycle, nowSec) {
  if (!cycle || !cycle.deadlineAt) return null;
  if (!isWithinDaytimeWindow(nowSec, group.timezone, 9, 21)) return null;

  const lastSent = Math.max(
    cycle.midReminderSentAt || 0,
    cycle.reminderSentAt || 0,
    cycle.overdueSentAt || 0,
  );
  const isNextScheduleMode =
    (group.deadlineMode || 'next_schedule') === 'next_schedule' &&
    group.cadenceType !== 'manual';

  // Stage 3 (highest priority): single calm Last-Call (before next cycle) or Overdue group ping
  if (group.overduePingEnabled && !cycle.overdueSentAt) {
    if (isNextScheduleMode) {
      const lastCallAt = cycle.deadlineAt - LAST_CALL_BEFORE_SEC;
      if (nowSec >= lastCallAt && nowSec < cycle.deadlineAt) {
        const urgent = cycle.deadlineAt - nowSec <= LAST_CALL_URGENT_SEC;
        if (lastSent === 0 || nowSec - lastSent >= MIN_REMINDER_GAP_SEC || urgent) {
          return 'last_call';
        }
        return null;
      }
    } else if (nowSec >= cycle.deadlineAt) {
      return 'overdue';
    }
  }

  // Stage 2: Pre-deadline DM-first reminder
  if (group.reminderBeforeHours > 0 && !cycle.reminderSentAt && !cycle.overdueSentAt) {
    const reminderAt = cycle.deadlineAt - group.reminderBeforeHours * 3600;
    if (nowSec >= reminderAt && nowSec < cycle.deadlineAt) {
      if (lastSent === 0 || nowSec - lastSent >= MIN_REMINDER_GAP_SEC) {
        return 'pre_deadline';
      }
      return null;
    }
  }

  // Stage 1: Gentle mid-cycle DM-only reminder (for cycles >= 48h)
  if (
    !cycle.midReminderSentAt &&
    !cycle.reminderSentAt &&
    !cycle.overdueSentAt &&
    cycle.createdAt
  ) {
    const duration = cycle.deadlineAt - cycle.createdAt;
    if (duration >= MIN_CYCLE_FOR_MID_REMINDER_SEC) {
      const midAt = cycle.createdAt + Math.floor(duration / 2);
      const bufferBeforeDeadline = Math.max(group.reminderBeforeHours || 0, 12) * 3600;
      if (
        midAt < cycle.deadlineAt - bufferBeforeDeadline &&
        nowSec >= midAt &&
        nowSec < cycle.deadlineAt
      ) {
        return 'mid_cycle';
      }
    }
  }

  return null;
}

export default async function (input, _ctx) {
  const nowSec = typeof input?.nowSec === 'number' ? input.nowSec : nowUnix();
  const activeGroups = await listActiveGroups();

  for (const group of activeGroups) {
    try {
      await processGroupTick(group, nowSec);
    } catch (e) {
      const migrateId = e?.parameters?.migrate_to_chat_id;
      if (e?.code === 400 && migrateId) {
        await updateGroupChatId(group.id, migrateId);
      } else if (e?.code === 403) {
        // Bot was kicked or blocked
        await updateGroup(group.id, { isActive: false });
      } else {
        console.error(`schedulerTick failed for group ${group.id}:`, e);
      }
    }
  }
}

function groupPendingByResident(pending) {
  const byRes = new Map();
  for (const a of pending) {
    if (!byRes.has(a.residentId)) byRes.set(a.residentId, []);
    byRes.get(a.residentId).push(a);
  }
  return byRes;
}

async function sendPersonalReminders(group, cycle, pending, msgKey, residentsById) {
  const lang = group.lang || 'en';
  const deadline = formatDateTime(cycle.deadlineAt, group.timezone, lang);
  const byRes = groupPendingByResident(pending);
  const unreachable = [];

  for (const [residentId, items] of byRes.entries()) {
    const res = residentsById.get(residentId);
    const listText = items.map((a) => `• <b>${escHtml(formatAssignmentTitle(a))}</b>`).join('\n');
    const keyboard = items.map((a) => [
      {
        text: `${t(lang, 'btn_mark_done')} · ${formatAssignmentTitle(a).slice(0, 24)}`,
        callback_data: `g:dn:${a.id}`,
      },
    ]);

    if (!res?.tgUserId) {
      unreachable.push(...items);
      continue;
    }

    const dm = await trySendDm(
      res.tgUserId,
      t(lang, msgKey, {
        title: escHtml(group.title),
        num: cycle.cycleNumber,
        deadline,
        list: listText,
      }),
      { reply_markup: { inline_keyboard: keyboard } },
    );

    if (!dm.ok) {
      unreachable.push(...items);
    }
  }

  return unreachable;
}

async function processGroupTick(group, nowSec) {
  const lang = group.lang || 'en';

  // 1. Auto-generate scheduled cleaning cycle if due
  if (group.cadenceType !== 'manual' && group.nextRunAt && group.nextRunAt <= nowSec) {
    await generateAndPostSchedule(group.id, { nowSec });
  }

  // 2. Smart daytime DM-first reminders for the active cycle
  const cycle = await getActiveCycle(group.id);
  if (cycle && cycle.deadlineAt) {
    const stage = evaluateSmartReminderStage(group, cycle, nowSec);
    if (stage) {
      const pending = (await listCycleAssignments(cycle.id)).filter(
        (a) => !a.isRest && a.status !== 'done',
      );

      if (pending.length > 0) {
        const residentsById = await getResidentsMap(group.id);
        const formatPendingList = (items) =>
          items
            .map((a) => `• ${mentionResident(residentsById.get(a.residentId))} — <b>${escHtml(formatAssignmentTitle(a))}</b>`)
            .join('\n');

        if (stage === 'mid_cycle') {
          await sendPersonalReminders(group, cycle, pending, 'mid_reminder_dm', residentsById);
          await db
            .update(cycles)
            .set({ midReminderSentAt: nowSec })
            .where(eq(cycles.id, cycle.id))
            .run();
        } else if (stage === 'pre_deadline') {
          const unreachable = await sendPersonalReminders(
            group,
            cycle,
            pending,
            'pre_reminder_dm',
            residentsById,
          );
          if (unreachable.length > 0) {
            await sendGroupMessageWithMigration(
              group,
              t(lang, 'reminder_msg', {
                num: cycle.cycleNumber,
                deadline: formatDateTime(cycle.deadlineAt, group.timezone, lang),
                list: formatPendingList(unreachable),
              }),
              {
                reply_markup: {
                  inline_keyboard: [[
                    { text: t(lang, 'btn_my_tasks'), callback_data: `g:my:${cycle.id}` },
                    { text: t(lang, 'btn_admin_checkoff'), callback_data: `g:ao:${cycle.id}` },
                  ]],
                },
              },
            );
          }
          await db
            .update(cycles)
            .set({
              reminderSentAt: nowSec,
              midReminderSentAt: cycle.midReminderSentAt || nowSec,
            })
            .where(eq(cycles.id, cycle.id))
            .run();
        } else if (stage === 'last_call' || stage === 'overdue') {
          const msgKey = stage === 'last_call' ? 'last_call_msg' : 'overdue_msg';
          await sendGroupMessageWithMigration(
            group,
            t(lang, msgKey, {
              num: cycle.cycleNumber,
              deadline: formatDateTime(cycle.deadlineAt, group.timezone, lang),
              list: formatPendingList(pending),
            }),
            {
              reply_markup: {
                inline_keyboard: [[
                  { text: t(lang, 'btn_my_tasks'), callback_data: `g:my:${cycle.id}` },
                  { text: t(lang, 'btn_admin_checkoff'), callback_data: `g:ao:${cycle.id}` },
                ]],
              },
            },
          );
          await db
            .update(cycles)
            .set({
              overdueSentAt: nowSec,
              reminderSentAt: cycle.reminderSentAt || nowSec,
              midReminderSentAt: cycle.midReminderSentAt || nowSec,
            })
            .where(eq(cycles.id, cycle.id))
            .run();
        }
      }
    }
  }

  // 3. Time-based recurring purchase rules (every_n_days)
  await triggerDuePurchaseRulesByTime(group, nowSec);
}
