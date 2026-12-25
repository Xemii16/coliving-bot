import { db } from 'sdk';
import { eq } from 'sdk/db';
import { cycles } from '../schema.js';
import { t } from '../lib/i18n.js';
import { formatDateTime } from '../lib/time.js';
import {
  nowUnix,
  listActiveGroups,
  updateGroup,
  updateGroupChatId,
  getActiveCycle,
  listCycleAssignments,
  getResidentsMap,
} from '../lib/dbHelpers.js';
import { escHtml, formatAssignmentTitle, mentionResident, sendGroupMessageWithMigration } from '../lib/formatters.js';
import { generateAndPostSchedule } from '../lib/scheduleEngine.js';
import { triggerDuePurchaseRulesByTime } from '../lib/purchaseEngine.js';

export default async function (_input, _ctx) {
  const nowSec = nowUnix();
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

async function processGroupTick(group, nowSec) {
  const lang = group.lang || 'en';

  // 1. Auto-generate scheduled cleaning cycle if due
  if (group.cadenceType !== 'manual' && group.nextRunAt && group.nextRunAt <= nowSec) {
    await generateAndPostSchedule(group.id, { nowSec });
  }

  // 2. Reminders & overdue pings for the active cycle
  const cycle = await getActiveCycle(group.id);
  if (cycle && cycle.deadlineAt) {
    const pending = (await listCycleAssignments(cycle.id)).filter(
      (a) => !a.isRest && a.status !== 'done',
    );

    if (pending.length > 0) {
      const residentsById = await getResidentsMap(group.id);
      const formatPendingList = () =>
        pending
          .map((a) => `• ${mentionResident(residentsById.get(a.residentId))} — <b>${escHtml(formatAssignmentTitle(a))}</b>`)
          .join('\n');

      // Pre-deadline reminder
      const reminderAt =
        group.reminderBeforeHours > 0
          ? cycle.deadlineAt - group.reminderBeforeHours * 3600
          : null;
      if (
        reminderAt &&
        nowSec >= reminderAt &&
        nowSec < cycle.deadlineAt &&
        !cycle.reminderSentAt
      ) {
        await sendGroupMessageWithMigration(
          group,
          t(lang, 'reminder_msg', {
            num: cycle.cycleNumber,
            deadline: formatDateTime(cycle.deadlineAt, group.timezone, lang),
            list: formatPendingList(),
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
          .set({ reminderSentAt: nowSec })
          .where(eq(cycles.id, cycle.id))
          .run();
      }

      // Overdue ping
      if (group.overduePingEnabled && nowSec >= cycle.deadlineAt && !cycle.overdueSentAt) {
        await sendGroupMessageWithMigration(
          group,
          t(lang, 'overdue_msg', {
            num: cycle.cycleNumber,
            list: formatPendingList(),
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
          .set({ overdueSentAt: nowSec })
          .where(eq(cycles.id, cycle.id))
          .run();
      }
    }
  }

  // 3. Time-based recurring purchase rules (every_n_days)
  await triggerDuePurchaseRulesByTime(group, nowSec);
}
