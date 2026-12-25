import { api, kv, db } from 'sdk';
import { eq, and } from 'sdk/db';
import { purchases } from '../schema.js';
import { t } from './i18n.js';
import { isGroupAdmin, getBotUsername } from './auth.js';
import {
  nowUnix,
  getGroupById,
  getResidentById,
  getResidentByTgUser,
  enrollResident,
  listActiveResidents,
  getResidentsMap,
  listPurchaseRules,
  updatePurchaseRule,
  listPurchases,
  listUnpaidReimbursements,
  getPurchaseById,
  createPurchase,
  updatePurchase,
  getPurchaseStatsByResident,
} from './dbHelpers.js';
import { pickNextPurchaseResident } from './rotation.js';
import {
  escHtml,
  formatResidentLabel,
  mentionResident,
  renderPurchaseMessage,
  buildPurchaseKeyboard,
  safeAnswerCallback,
  sendGroupMessageWithMigration,
  sendOrEditMessage,
  trySendDm,
} from './formatters.js';
import { groupPromptKey } from './groupActions.js';
import { refreshScheduleMessage } from './scheduleEngine.js';

const DM_COST_TTL_SEC = 1800;

export function dmCostPromptKey(tgUserId) {
  return `cost_dm:${tgUserId}`;
}

export async function startPurchaseCostInDm(tgUserId, purchaseId) {
  const purchase = await getPurchaseById(purchaseId);
  if (!purchase) {
    await api.sendMessage({
      chat_id: tgUserId,
      text: t('en', 'error_generic'),
      parse_mode: 'HTML',
    });
    return false;
  }
  const group = await getGroupById(purchase.groupId);
  if (!group) {
    await api.sendMessage({
      chat_id: tgUserId,
      text: t('en', 'group_not_found'),
      parse_mode: 'HTML',
    });
    return false;
  }
  const lang = group.lang || 'en';
  const caller = await getResidentByTgUser(group.id, tgUserId);
  const isAdmin = await isGroupAdmin(group, tgUserId);
  const isAllowed =
    isAdmin ||
    (caller && (caller.id === purchase.boughtByResidentId || caller.id === purchase.assignedResidentId));

  if (!isAllowed) {
    await api.sendMessage({
      chat_id: tgUserId,
      text: t(lang, 'purchase_not_allowed'),
      parse_mode: 'HTML',
    });
    return false;
  }

  await kv.set(
    dmCostPromptKey(tgUserId),
    { type: 'purchase_cost', groupId: group.id, purchaseId: purchase.id },
    { ttl: DM_COST_TTL_SEC },
  );

  await api.sendMessage({
    chat_id: tgUserId,
    text: t(lang, 'purchase_cost_prompt_dm', {
      title: escHtml(group.title),
      item: escHtml(purchase.itemName),
      currency: escHtml(purchase.currency || group.currency),
    }),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[{ text: t(lang, 'skip'), callback_data: `p:sk:${purchase.id}` }]],
    },
  });
  return true;
}

export async function createAndPostPurchase(group, opts, { rng = Math.random } = {}) {
  const activeResidents = await listActiveResidents(group.id);
  const assignMode = opts.assignMode || 'auto_rotate';
  let assignedResidentId = opts.pinnedResidentId ?? opts.assignedResidentId ?? null;

  if (assignMode === 'auto_rotate' && !assignedResidentId && activeResidents.length > 0) {
    const stats = await getPurchaseStatsByResident(group.id);
    const picked = pickNextPurchaseResident(activeResidents, stats, rng);
    assignedResidentId = picked?.id ?? null;
  } else if (assignMode === 'open') {
    assignedResidentId = null;
  }

  const purchase = await createPurchase(group.id, {
    ruleId: opts.ruleId ?? null,
    cycleId: opts.cycleId ?? null,
    itemName: opts.itemName,
    notes: opts.notes ?? null,
    assignMode,
    assignedResidentId,
    dueAt: opts.dueAt ?? null,
    scheduleForNextCycle: false,
    currency: group.currency,
    createdByTgId: opts.createdByTgId ?? null,
  });

  const residentsById = await getResidentsMap(group.id);
  const botUsername = await getBotUsername();
  const text = renderPurchaseMessage(group, purchase, residentsById);
  const replyMarkup = buildPurchaseKeyboard(group, purchase, botUsername);
  const sent = await sendGroupMessageWithMigration(group, text, { reply_markup: replyMarkup });
  if (sent?.message_id) {
    return await updatePurchase(purchase.id, { groupMessageId: sent.message_id });
  }
  return purchase;
}

export async function triggerDuePurchaseRulesByTime(group, nowSec = nowUnix()) {
  const rules = await listPurchaseRules(group.id, true);
  const created = [];
  for (const rule of rules) {
    if (rule.cadenceType !== 'every_n_days') continue;
    if (!rule.nextDueAt || rule.nextDueAt > nowSec) continue;

    const p = await createAndPostPurchase(group, {
      ruleId: rule.id,
      itemName: rule.itemName,
      notes: rule.notes,
      assignMode: rule.assignMode,
      pinnedResidentId: rule.pinnedResidentId,
      dueAt: nowSec + 3 * 86400,
    });
    created.push(p);

    const intervalSec = Math.max(1, rule.cadenceInterval) * 86400;
    let nextDue = rule.nextDueAt;
    while (nextDue <= nowSec) nextDue += intervalSec;
    await updatePurchaseRule(rule.id, { nextDueAt: nextDue });
  }
  return created;
}

export async function sendPurchasesListToDm(tgUserId, group) {
  const pending = await listPurchases(group.id, 'pending');
  const unpaid = await listUnpaidReimbursements(group.id);
  const residentsById = await getResidentsMap(group.id);
  const lang = group.lang || 'en';

  if (pending.length === 0 && unpaid.length === 0) {
    return await trySendDm(tgUserId, t(lang, 'purchase_list_empty'));
  }

  const lines = [t(lang, 'purchase_list_header'), `<i>${escHtml(group.title)}</i>`, ''];
  const keyboard = [];

  for (const p of pending) {
    const assignee = p.assignedResidentId
      ? mentionResident(residentsById.get(p.assignedResidentId))
      : `<i>${escHtml(t(lang, 'assign_open'))}</i>`;
    lines.push(`• <b>${escHtml(p.itemName)}</b> — ${assignee}`);
    const row = [];
    if (!p.assignedResidentId || p.assignMode === 'open') {
      row.push({ text: `${t(lang, 'btn_claim_purchase')} · ${p.itemName.slice(0, 14)}`, callback_data: `p:cl:${p.id}` });
    }
    row.push({ text: `${t(lang, 'btn_mark_bought')} · ${p.itemName.slice(0, 14)}`, callback_data: `p:bg:${p.id}` });
    keyboard.push(row);
    keyboard.push([
      { text: `${t(lang, 'btn_choose_buyer')} · ${p.itemName.slice(0, 14)}`, callback_data: `p:as:${p.id}` },
    ]);
  }

  if (unpaid.length > 0) {
    lines.push('');
    lines.push(t(lang, 'purchase_unpaid_header'));
    for (const p of unpaid) {
      const buyer = mentionResident(residentsById.get(p.boughtByResidentId ?? p.assignedResidentId));
      const payer = p.reimbursePayerResidentId
        ? mentionResident(residentsById.get(p.reimbursePayerResidentId))
        : escHtml(t(lang, 'purchase_reimb_payer_any'));
      lines.push(
        `• <b>${escHtml(p.itemName)}</b>: ${p.costAmount ?? '?'} ${escHtml(p.currency || group.currency)} (${buyer} → ${payer})`,
      );
      keyboard.push([
        { text: `${t(lang, 'btn_mark_compensated')} · ${p.itemName.slice(0, 16)}`, callback_data: `p:pd:${p.id}` },
      ]);
    }
  }

  return await trySendDm(tgUserId, lines.join('\n'), {
    reply_markup: keyboard.length ? { inline_keyboard: keyboard } : undefined,
  });
}

export async function postPurchasesList(group) {
  const pending = await listPurchases(group.id, 'pending');
  const unpaid = await listUnpaidReimbursements(group.id);
  const residentsById = await getResidentsMap(group.id);
  const lang = group.lang || 'en';

  if (pending.length === 0 && unpaid.length === 0) {
    await sendGroupMessageWithMigration(group, t(lang, 'purchase_list_empty'));
    return;
  }

  const lines = [t(lang, 'purchase_list_header'), ''];
  const keyboard = [];

  for (const p of pending) {
    const assignee = p.assignedResidentId
      ? mentionResident(residentsById.get(p.assignedResidentId))
      : `<i>${escHtml(t(lang, 'assign_open'))}</i>`;
    lines.push(`• <b>${escHtml(p.itemName)}</b> — ${assignee}`);
    const row = [];
    if (!p.assignedResidentId || p.assignMode === 'open') {
      row.push({ text: `${t(lang, 'btn_claim_purchase')} · ${p.itemName.slice(0, 14)}`, callback_data: `p:cl:${p.id}` });
    }
    row.push({ text: `${t(lang, 'btn_mark_bought')} · ${p.itemName.slice(0, 14)}`, callback_data: `p:bg:${p.id}` });
    keyboard.push(row);
    keyboard.push([
      { text: `${t(lang, 'btn_choose_buyer')} · ${p.itemName.slice(0, 14)}`, callback_data: `p:as:${p.id}` },
    ]);
  }

  if (unpaid.length > 0) {
    lines.push('');
    lines.push(t(lang, 'purchase_unpaid_header'));
    for (const p of unpaid) {
      const buyer = mentionResident(residentsById.get(p.boughtByResidentId ?? p.assignedResidentId));
      const payer = p.reimbursePayerResidentId
        ? mentionResident(residentsById.get(p.reimbursePayerResidentId))
        : escHtml(t(lang, 'purchase_reimb_payer_any'));
      lines.push(
        `• <b>${escHtml(p.itemName)}</b>: ${p.costAmount ?? '?'} ${escHtml(p.currency || group.currency)} (${buyer} → ${payer})`,
      );
      keyboard.push([
        { text: `${t(lang, 'btn_mark_compensated')} · ${p.itemName.slice(0, 16)}`, callback_data: `p:pd:${p.id}` },
      ]);
    }
  }

  await sendGroupMessageWithMigration(group, lines.join('\n'), {
    reply_markup: keyboard.length ? { inline_keyboard: keyboard } : undefined,
  });
}

export async function refreshPurchaseCard(group, purchase) {
  if (!purchase.groupMessageId) return;
  const residentsById = await getResidentsMap(group.id);
  const botUsername = await getBotUsername();
  const text = renderPurchaseMessage(group, purchase, residentsById);
  const replyMarkup = buildPurchaseKeyboard(group, purchase, botUsername);
  try {
    await sendOrEditMessage(group.chatId, purchase.groupMessageId, text, { reply_markup: replyMarkup });
  } catch (e) {
    console.warn('refreshPurchaseCard failed:', e?.description || e?.message);
  }
}

export async function handlePurchaseCallback(cb, parts) {
  const action = parts[1];
  const purchaseId = Number(parts[2]);
  const user = cb.from;
  const chatId = cb.message?.chat?.id;

  const purchase = await getPurchaseById(purchaseId);
  if (!purchase) return safeAnswerCallback(cb.id, 'Purchase not found', true);
  const group = await getGroupById(purchase.groupId);
  if (!group) return safeAnswerCallback(cb.id, 'Group not found', true);
  const lang = group.lang || 'en';

  // Claim open purchase
  if (action === 'cl') {
    if (purchase.status === 'bought') {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_already_bought'), true);
    }
    let resident = await getResidentByTgUser(group.id, user.id);
    if (!resident || resident.status === 'discovered') {
      resident = await enrollResident(group.id, user);
    }
    const updated = await updatePurchase(purchase.id, {
      assignedResidentId: resident.id,
      assignMode: 'open',
    });
    await safeAnswerCallback(
      cb.id,
      t(lang, 'purchase_claimed', { name: formatResidentLabel(resident), item: purchase.itemName }).replace(/<[^>]+>/g, ''),
      false,
    );
    await refreshPurchaseCard(group, updated);
    if (updated.cycleId) await refreshScheduleMessage(updated.cycleId);
    return;
  }

  // Mark bought
  if (action === 'bg') {
    if (purchase.status === 'bought') {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_already_bought'), true);
    }
    let buyer = await getResidentByTgUser(group.id, user.id);
    const isAdmin = await isGroupAdmin(group, user.id);
    if (!buyer || buyer.status === 'discovered') {
      buyer = await enrollResident(group.id, user);
    }
    // Allow assigned resident, any resident if open, or admin
    if (
      purchase.assignedResidentId &&
      purchase.assignedResidentId !== buyer.id &&
      !isAdmin &&
      purchase.assignMode !== 'open'
    ) {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_not_allowed'), true);
    }

    const boughtRes = await db
      .update(purchases)
      .set({
        status: 'bought',
        boughtAt: nowUnix(),
        boughtByResidentId: purchase.assignedResidentId && isAdmin && purchase.assignedResidentId !== buyer.id
          ? purchase.assignedResidentId
          : buyer.id,
        currency: purchase.currency || group.currency,
      })
      .where(and(eq(purchases.id, purchase.id), eq(purchases.status, 'pending')))
      .run();
    if (boughtRes.rowsAffected === 0) {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_already_bought'), true);
    }
    const updated = await getPurchaseById(purchase.id);

    await refreshPurchaseCard(group, updated);
    if (updated.cycleId) await refreshScheduleMessage(updated.cycleId);

    // Prompt for optional cost & receipt photo privately in bot DM
    try {
      await startPurchaseCostInDm(user.id, updated.id);
      await safeAnswerCallback(cb.id, t(lang, 'purchase_bought_check_dm'), false);
    } catch (e) {
      console.warn('startPurchaseCostInDm failed:', e?.code, e?.description || e?.message);
      await kv.delete(dmCostPromptKey(user.id));
      await safeAnswerCallback(cb.id, t(lang, 'purchase_bought_open_dm_btn'), true);
    }
    return;
  }

  // Skip cost prompt / no reimbursement needed
  if (action === 'sk' || action === 'nr') {
    await kv.delete(dmCostPromptKey(user.id));
    await kv.delete(groupPromptKey(group.chatId, user.id));
    const isPrivate = cb.message?.chat?.type === 'private';
    if (action === 'nr' && purchase.reimburseStatus === 'none') {
      const updated = await updatePurchase(purchase.id, { reimburseStatus: 'skipped' });
      await refreshPurchaseCard(group, updated);
    }
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    if (isPrivate && cb.message?.message_id) {
      await sendOrEditMessage(chatId, cb.message.message_id, t(lang, 'done'));
    }
    return;
  }

  // Choose/reassign buyer (picker sent to DM)
  if (action === 'as') {
    if (purchase.status === 'bought') {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_already_bought'), true);
    }
    const activeRes = await listActiveResidents(group.id);
    const keyboard = activeRes.map((r) => [
      {
        text: (r.id === purchase.assignedResidentId ? `✅ ${formatResidentLabel(r)}` : formatResidentLabel(r)).slice(0, 60),
        callback_data: `p:ab:${purchase.id}:${r.id}`,
      },
    ]);
    keyboard.push([
      { text: `🙋 ${t(lang, 'assign_open')}`, callback_data: `p:ab:${purchase.id}:0` },
    ]);
    keyboard.push([
      { text: t(lang, 'cancel'), callback_data: `p:sk:${purchase.id}` },
    ]);

    const text = t(lang, 'purchase_pick_buyer', {
      title: escHtml(group.title),
      item: escHtml(purchase.itemName),
    });

    const isPrivate = cb.message?.chat?.type === 'private';
    if (isPrivate) {
      await safeAnswerCallback(cb.id);
      await sendOrEditMessage(chatId, cb.message?.message_id, text, {
        reply_markup: { inline_keyboard: keyboard },
      });
    } else {
      const dm = await trySendDm(user.id, text, {
        reply_markup: { inline_keyboard: keyboard },
      });
      if (!dm.ok) {
        const bot = (await getBotUsername()) || 'bot';
        return safeAnswerCallback(cb.id, t(lang, 'dm_start_required_alert', { bot }), true);
      }
      await safeAnswerCallback(cb.id, t(lang, 'dm_sent_buyer_picker'), false);
    }
    return;
  }

  // Apply chosen buyer
  if (action === 'ab') {
    if (purchase.status === 'bought') {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_already_bought'), true);
    }
    const targetResidentId = Number(parts[3]) || null;
    const updated = await updatePurchase(purchase.id, {
      assignedResidentId: targetResidentId,
      assignMode: targetResidentId ? 'pinned' : 'open',
    });

    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await refreshPurchaseCard(group, updated);
    if (updated.cycleId) await refreshScheduleMessage(updated.cycleId);

    const residentsById = await getResidentsMap(group.id);
    const target = targetResidentId ? residentsById.get(targetResidentId) : null;
    const confirmText = target
      ? t(lang, 'purchase_reassigned_ok', {
          item: escHtml(updated.itemName),
          name: mentionResident(target),
        })
      : t(lang, 'purchase_reassigned_open', {
          item: escHtml(updated.itemName),
        });

    if (cb.message?.message_id) {
      await sendOrEditMessage(chatId, cb.message.message_id, confirmText);
    }

    // Best-effort DM notification to the newly assigned buyer
    if (target?.tgUserId && target.tgUserId !== user.id) {
      const callerRes = await getResidentByTgUser(group.id, user.id);
      const byLabel = callerRes ? mentionResident(callerRes) : escHtml(user.first_name || 'Resident');
      await trySendDm(
        target.tgUserId,
        t(lang, 'purchase_assigned_dm_notify', {
          title: escHtml(group.title),
          by: byLabel,
          item: escHtml(updated.itemName),
        }),
        {
          reply_markup: {
            inline_keyboard: [[
              { text: t(lang, 'btn_mark_bought'), callback_data: `p:bg:${updated.id}` },
              { text: t(lang, 'btn_choose_buyer'), callback_data: `p:as:${updated.id}` },
            ]],
          },
        },
      );
    }
    return;
  }

  // Request compensation from Joint Fund (defaulting to Treasurer)
  if (action === 'rf') {
    const payerId = group.treasurerResidentId ?? null;
    const reqRes = await db
      .update(purchases)
      .set({
        reimburseStatus: 'requested',
        reimbursePayerResidentId: payerId,
        reimburseRequestedAt: nowUnix(),
      })
      .where(and(eq(purchases.id, purchase.id), eq(purchases.reimburseStatus, 'none')))
      .run();
    if (reqRes.rowsAffected === 0) {
      return safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    }
    const updated = await getPurchaseById(purchase.id);
    const isPrivate = cb.message?.chat?.type === 'private';
    await safeAnswerCallback(cb.id);
    await sendOrUpdateReimbursementMessage(group, updated, chatId, cb.message?.message_id, {
      fromDm: isPrivate,
    });
    await refreshPurchaseCard(group, updated);
    return;
  }

  // Mark compensated
  if (action === 'pd') {
    const isAdmin = await isGroupAdmin(group, user.id);
    const callerRes = await getResidentByTgUser(group.id, user.id);
    const buyerId = purchase.boughtByResidentId ?? purchase.assignedResidentId;
    const isBuyer = callerRes && buyerId === callerRes.id;
    const isPayer = callerRes && purchase.reimbursePayerResidentId === callerRes.id;
    const isTreasurer = callerRes && group.treasurerResidentId === callerRes.id;

    if (!isAdmin && !isBuyer && !isPayer && !isTreasurer) {
      return safeAnswerCallback(cb.id, t(lang, 'purchase_not_allowed'), true);
    }

    const paidRes = await db
      .update(purchases)
      .set({
        reimburseStatus: 'compensated',
        reimbursePaidAt: nowUnix(),
      })
      .where(and(eq(purchases.id, purchase.id), eq(purchases.reimburseStatus, 'requested')))
      .run();
    if (paidRes.rowsAffected === 0) {
      return safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    }
    const updated = await getPurchaseById(purchase.id);

    await safeAnswerCallback(
      cb.id,
      t(lang, 'purchase_compensated_done', { item: purchase.itemName }).replace(/<[^>]+>/g, ''),
      false,
    );
    const residentsById = await getResidentsMap(group.id);
    if (cb.message?.message_id) {
      const text = renderPurchaseMessage(group, updated, residentsById);
      await sendOrEditMessage(chatId, cb.message.message_id, text);
    }
    if (updated.groupMessageId && updated.groupMessageId !== cb.message?.message_id) {
      await refreshPurchaseCard(group, updated);
    }
    return;
  }

  return safeAnswerCallback(cb.id);
}

export async function sendOrUpdateReimbursementMessage(group, purchase, chatId, messageId, { fromDm = false } = {}) {
  const lang = group.lang || 'en';
  const residentsById = await getResidentsMap(group.id);
  const buyer = residentsById.get(purchase.boughtByResidentId ?? purchase.assignedResidentId);
  const payer = purchase.reimbursePayerResidentId
    ? mentionResident(residentsById.get(purchase.reimbursePayerResidentId))
    : escHtml(t(lang, 'purchase_reimb_payer_any'));

  const text = t(lang, 'purchase_reimb_sent', {
    item: escHtml(purchase.itemName),
    buyer: mentionResident(buyer),
    amount: purchase.costAmount ?? '?',
    currency: escHtml(purchase.currency || group.currency),
    payer,
  });

  const replyMarkup = {
    inline_keyboard: [[
      { text: t(lang, 'btn_mark_compensated'), callback_data: `p:pd:${purchase.id}` },
    ]],
  };

  if (fromDm) {
    let sent;
    if (purchase.reimburseMessageId) {
      sent = await sendOrEditMessage(group.chatId, purchase.reimburseMessageId, text, {
        reply_markup: replyMarkup,
      });
    } else {
      sent = await sendGroupMessageWithMigration(group, text, { reply_markup: replyMarkup });
    }
    if (sent?.message_id) {
      await updatePurchase(purchase.id, { reimburseMessageId: sent.message_id });
    }
    if (messageId) {
      await sendOrEditMessage(
        chatId,
        messageId,
        t(lang, 'purchase_reimb_posted_group', { title: escHtml(group.title) }),
      );
    }
    return;
  }

  const sent = await sendOrEditMessage(chatId, messageId, text, { reply_markup: replyMarkup });
  if (sent?.message_id) {
    await updatePurchase(purchase.id, { reimburseMessageId: sent.message_id });
  }
}

export function parseCostAmount(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText.trim().replace(',', '.');
  const match = cleaned.match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0 || num > 10000000) return null;
  return Math.round(num * 100) / 100;
}

export async function handlePurchaseCostReply(message, promptState) {
  const isPrivate = message.chat?.type === 'private';
  const promptKey = isPrivate
    ? dmCostPromptKey(message.from.id)
    : groupPromptKey(message.chat.id, message.from.id);

  const purchase = await getPurchaseById(promptState.purchaseId);
  if (!purchase) {
    await kv.delete(promptKey);
    return true;
  }
  const group = await getGroupById(purchase.groupId);
  const lang = group.lang || 'en';

  const textInput = message.text || message.caption || '';
  const amount = parseCostAmount(textInput);
  if (amount === null) {
    await api.sendMessage({
      chat_id: message.chat.id,
      reply_to_message_id: message.message_id,
      text: t(lang, 'purchase_cost_invalid'),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: t(lang, 'skip'), callback_data: `p:sk:${purchase.id}` }]],
      },
    });
    return true;
  }

  const photos = message.photo;
  const receiptFileId =
    Array.isArray(photos) && photos.length > 0 ? photos[photos.length - 1].file_id : null;

  const updated = await updatePurchase(purchase.id, {
    costAmount: amount,
    currency: purchase.currency || group.currency,
    ...(receiptFileId ? { receiptFileId } : {}),
  });

  await kv.delete(promptKey);
  await refreshPurchaseCard(group, updated);

  await api.sendMessage({
    chat_id: message.chat.id,
    reply_to_message_id: message.message_id,
    text: t(lang, 'purchase_cost_saved', {
      amount: updated.costAmount,
      currency: escHtml(updated.currency || group.currency),
      item: escHtml(updated.itemName),
    }),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          { text: t(lang, 'btn_request_reimb'), callback_data: `p:rf:${updated.id}` },
        ],
        [
          { text: t(lang, 'btn_no_reimb_needed'), callback_data: `p:nr:${updated.id}` },
        ],
      ],
    },
  });
  return true;
}
