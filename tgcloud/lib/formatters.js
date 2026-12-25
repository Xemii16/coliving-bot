import { api } from 'sdk';
import { t } from './i18n.js';
import { formatDateTime } from './time.js';
import { updateGroupChatId } from './dbHelpers.js';

export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function residentDisambiguatorParts(resident, fallback = 'Resident') {
  const base = String(resident.displayName || fallback).trim() || fallback;
  const extras = [];
  if (resident.username) {
    const handle = `@${String(resident.username).replace(/^@/, '')}`;
    if (base.toLowerCase() !== handle.toLowerCase()) {
      extras.push(handle);
    }
  }
  if (resident.contactNumber) {
    const num = String(resident.contactNumber).trim();
    if (num) extras.push(num);
  }
  if (extras.length === 0 && !base.startsWith('@') && resident.id != null) {
    extras.push(`#${resident.id}`);
  }
  return { base, extras };
}

export function formatResidentLabel(resident, fallback = 'Resident') {
  if (!resident) return fallback;
  const { base, extras } = residentDisambiguatorParts(resident, fallback);
  return extras.length > 0 ? `${base} (${extras.join(' · ')})` : base;
}

export function mentionResident(resident, fallback = 'Resident') {
  if (!resident) return escHtml(fallback);
  const { base, extras } = residentDisambiguatorParts(resident, fallback);
  const name = escHtml(base);
  const baseHtml = resident.tgUserId
    ? `<a href="tg://user?id=${resident.tgUserId}">${name}</a>`
    : `<b>${name}</b>`;
  return extras.length > 0 ? `${baseHtml} (${escHtml(extras.join(' · '))})` : baseHtml;
}

export function assignmentStatusIcon(assignment) {
  if (assignment.status === 'done') {
    return assignment.completedByAdmin ? '✅👑' : '✅';
  }
  if (assignment.status === 'pending_review') return '🕒';
  if (assignment.status === 'redo') return '🔄';
  return '⬜';
}

export async function sendOrEditMessage(chatId, messageId, text, extra = {}) {
  if (messageId) {
    try {
      return await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        ...extra,
      });
    } catch (e) {
      const desc = String(e?.description || '');
      if (e?.code === 400 && desc.includes('message is not modified')) {
        return { message_id: messageId };
      }
      throw e;
    }
  }
  return await api.sendMessage({
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    ...extra,
  });
}

export async function sendGroupMessageWithMigration(group, text, extra = {}) {
  const params = {
    chat_id: group.chatId,
    text,
    parse_mode: 'HTML',
    ...extra,
  };
  if (group.topicId) {
    params.message_thread_id = group.topicId;
  }
  try {
    return await api.sendMessage(params);
  } catch (e) {
    const migrateId = e?.parameters?.migrate_to_chat_id;
    if (e?.code === 400 && migrateId) {
      await updateGroupChatId(group.id, migrateId);
      params.chat_id = migrateId;
      return await api.sendMessage(params);
    }
    throw e;
  }
}

export async function trySendDm(tgUserId, text, extra = {}) {
  if (!tgUserId) return { ok: false, error: new Error('NO_USER_ID') };
  try {
    const message = await api.sendMessage({
      chat_id: tgUserId,
      text,
      parse_mode: 'HTML',
      ...extra,
    });
    return { ok: true, message };
  } catch (e) {
    return { ok: false, error: e };
  }
}

export async function sendDmStartFallbackInGroup(group, botUsername, startParam) {
  const lang = group.lang || 'en';
  const rows = botUsername
    ? [[{ text: t(lang, 'dm_open_bot_btn'), url: `https://t.me/${botUsername}?start=${startParam}` }]]
    : undefined;
  return await sendGroupMessageWithMigration(group, t(lang, 'dm_open_bot_prompt'), {
    reply_markup: rows ? { inline_keyboard: rows } : undefined,
  });
}

export async function safeAnswerCallback(callbackQueryId, text = undefined, showAlert = false) {
  try {
    const params = { callback_query_id: callbackQueryId };
    if (text) params.text = String(text).slice(0, 190);
    if (showAlert) params.show_alert = true;
    await api.answerCallbackQuery(params);
  } catch {
    // ignore expired callback query errors
  }
}

export function renderScheduleMessage(
  group,
  cycle,
  assignments,
  residentsById,
  cyclePurchases = [],
  { isPreview = false, shortfall = false } = {},
) {
  const lang = group.lang || 'en';
  const lines = [];

  lines.push(
    isPreview
      ? t(lang, 'schedule_preview_header', { num: cycle.cycleNumber })
      : t(lang, 'schedule_header', { num: cycle.cycleNumber }),
  );
  lines.push(t(lang, 'schedule_mode_line', { mode: t(lang, `mode_${cycle.rotationModeUsed}`) }));

  if (cycle.deadlineAt) {
    lines.push(
      t(lang, 'schedule_deadline_line', {
        deadline: formatDateTime(cycle.deadlineAt, group.timezone, lang),
      }),
    );
  }

  const workItems = assignments.filter((a) => !a.isRest);
  const restItems = assignments.filter((a) => a.isRest);

  if (!isPreview && workItems.length > 0) {
    const doneCount = workItems.filter((a) => a.status === 'done').length;
    lines.push(
      t(lang, 'schedule_progress_line', {
        done: doneCount,
        total: workItems.length,
      }),
    );
  }

  lines.push('');

  // Group work items by section/special key while preserving order
  const grouped = [];
  const groupIndex = new Map();
  for (const a of workItems) {
    const key = a.sectionId != null ? `s:${a.sectionId}` : `sp:${a.specialCleaningId}:${a.sectionName}`;
    if (!groupIndex.has(key)) {
      groupIndex.set(key, grouped.length);
      grouped.push({
        title: a.sectionName,
        isSpecial: a.sectionId == null,
        tasks: Array.isArray(a.tasks) ? a.tasks : [],
        items: [],
      });
    }
    grouped[groupIndex.get(key)].items.push(a);
  }

  for (const sec of grouped) {
    const badge = sec.isSpecial ? `${t(lang, 'schedule_special_badge')} · ` : '📍 ';
    lines.push(`${badge}<b>${escHtml(sec.title)}</b>`);
    for (const item of sec.items) {
      const res = residentsById.get(item.residentId);
      const who = mentionResident(res, `#${item.residentId}`);
      if (isPreview) {
        lines.push(`   • ${who}`);
      } else {
        const icon = assignmentStatusIcon(item);
        let note = '';
        if (item.status === 'done' && item.completedByAdmin) {
          note = ` <i>(${escHtml(t(lang, 'schedule_done_by_admin'))})</i>`;
        } else if (item.status === 'pending_review') {
          note = ` <i>(${escHtml(t(lang, 'schedule_pending_review'))})</i>`;
        } else if (item.status === 'redo') {
          note = ` <i>(${escHtml(t(lang, 'schedule_redo'))})</i>`;
        }
        lines.push(`   ${icon} ${who}${note}`);
      }
    }
    for (const task of sec.tasks) {
      lines.push(`   ▫️ <i>${escHtml(task)}</i>`);
    }
    lines.push('');
  }

  if (restItems.length > 0) {
    const names = restItems
      .map((a) => mentionResident(residentsById.get(a.residentId), `#${a.residentId}`))
      .join(', ');
    lines.push(t(lang, 'schedule_rest_header', { names }));
  }

  if (shortfall) {
    lines.push(t(lang, 'schedule_shortfall_note'));
  }

  if (cyclePurchases.length > 0) {
    lines.push('');
    lines.push(t(lang, 'schedule_purchases_header'));
    for (const p of cyclePurchases) {
      const assignee = p.assignedResidentId
        ? mentionResident(residentsById.get(p.assignedResidentId))
        : `<i>${escHtml(t(lang, 'assign_open'))}</i>`;
      const icon = p.status === 'bought' ? '✅' : '🛒';
      lines.push(`   ${icon} <b>${escHtml(p.itemName)}</b> — ${assignee}`);
    }
  }

  return lines.join('\n').trim();
}

export function buildScheduleKeyboard(group, cycle, botUsername = null) {
  const lang = group.lang || 'en';
  const rows = [
    [
      { text: t(lang, 'btn_my_tasks'), callback_data: `g:my:${cycle.id}` },
      { text: t(lang, 'btn_swap'), callback_data: `g:sw:${cycle.id}` },
    ],
    [
      { text: t(lang, 'btn_admin_checkoff'), callback_data: `g:ao:${cycle.id}` },
    ],
  ];
  if (botUsername) {
    rows[1].push({
      text: t(lang, 'open_admin_btn'),
      url: `https://t.me/${botUsername}?start=admin_${group.chatId}`,
    });
  }
  return { inline_keyboard: rows };
}

export function renderPurchaseMessage(group, purchase, residentsById) {
  const lang = group.lang || 'en';
  const lines = [t(lang, 'purchase_header', { item: escHtml(purchase.itemName) })];

  if (purchase.notes) {
    lines.push(t(lang, 'purchase_notes', { notes: escHtml(purchase.notes) }));
  }

  if (purchase.status === 'bought') {
    const buyer = residentsById.get(purchase.boughtByResidentId ?? purchase.assignedResidentId);
    lines.push(t(lang, 'purchase_bought', { name: mentionResident(buyer) }));
    if (typeof purchase.costAmount === 'number') {
      lines.push(
        t(lang, 'purchase_cost', {
          amount: purchase.costAmount,
          currency: escHtml(purchase.currency || group.currency),
        }),
      );
    }
    if (purchase.receiptFileId) {
      lines.push(t(lang, 'purchase_receipt_yes'));
    }
    if (purchase.reimburseStatus === 'requested') {
      const payer = purchase.reimbursePayerResidentId
        ? mentionResident(residentsById.get(purchase.reimbursePayerResidentId))
        : escHtml(t(lang, 'purchase_reimb_payer_any'));
      lines.push(t(lang, 'purchase_reimb_requested', { payer }));
    } else if (purchase.reimburseStatus === 'compensated') {
      lines.push(
        t(lang, 'purchase_reimb_compensated', {
          amount: purchase.costAmount ?? '?',
          currency: escHtml(purchase.currency || group.currency),
        }),
      );
    }
  } else {
    if (purchase.assignedResidentId) {
      const res = residentsById.get(purchase.assignedResidentId);
      lines.push(t(lang, 'purchase_assigned', { name: mentionResident(res) }));
    } else {
      lines.push(t(lang, 'purchase_open'));
    }
    if (purchase.dueAt) {
      lines.push(
        t(lang, 'purchase_due', {
          due: formatDateTime(purchase.dueAt, group.timezone, lang),
        }),
      );
    } else if (purchase.scheduleForNextCycle) {
      lines.push(t(lang, 'purchase_next_cycle'));
    }
  }

  return lines.join('\n');
}

export function buildPurchaseKeyboard(group, purchase, botUsername = null) {
  const lang = group.lang || 'en';
  const rows = [];

  if (purchase.status === 'pending') {
    const row = [];
    if (!purchase.assignedResidentId || purchase.assignMode === 'open') {
      row.push({ text: t(lang, 'btn_claim_purchase'), callback_data: `p:cl:${purchase.id}` });
    }
    row.push({ text: t(lang, 'btn_mark_bought'), callback_data: `p:bg:${purchase.id}` });
    rows.push(row);
  } else if (purchase.status === 'bought') {
    if (typeof purchase.costAmount !== 'number' && botUsername) {
      rows.push([
        {
          text: t(lang, 'btn_enter_cost_dm'),
          url: `https://t.me/${botUsername}?start=cost_${purchase.id}`,
        },
      ]);
    } else if (purchase.reimburseStatus === 'none' && typeof purchase.costAmount === 'number') {
      rows.push([
        { text: t(lang, 'btn_request_reimb'), callback_data: `p:rf:${purchase.id}` },
        { text: t(lang, 'btn_suggest_payer'), callback_data: `p:sp:${purchase.id}` },
      ]);
    } else if (purchase.reimburseStatus === 'requested') {
      rows.push([
        { text: t(lang, 'btn_mark_compensated'), callback_data: `p:pd:${purchase.id}` },
        { text: t(lang, 'btn_suggest_payer'), callback_data: `p:sp:${purchase.id}` },
      ]);
    }
  }

  return { inline_keyboard: rows };
}

export function renderStatsMessage(group, stats) {
  const lang = group.lang || 'en';
  const lines = [
    t(lang, 'stats_header', {
      cycles: stats.totalCycles,
      unpaid: stats.unpaidReimbursements,
    }),
    '',
  ];

  if (!stats.rows.length) {
    lines.push(t(lang, 'stats_empty'));
    return lines.join('\n');
  }

  for (const row of stats.rows) {
    lines.push(
      t(lang, 'stats_row', {
        name: escHtml(formatResidentLabel(row.resident)),
        done: row.done,
        assigned: row.assigned,
        rests: row.rests,
        overdue: row.overdue,
        bought: row.purchasesBought,
      }),
    );
  }
  return lines.join('\n');
}
