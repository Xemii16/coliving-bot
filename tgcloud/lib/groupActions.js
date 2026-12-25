import { api, kv, db } from 'sdk';
import { eq, and, or, ne } from 'sdk/db';
import { swapRequests } from '../schema.js';
import { t } from './i18n.js';
import { isGroupAdmin, getBotUsername } from './auth.js';
import {
  nowUnix,
  getGroupById,
  listResidents,
  getResidentById,
  getResidentByTgUser,
  enrollResident,
  listActiveResidents,
  getResidentsMap,
  getActiveCycle,
  getCycleById,
  getAssignmentById,
  listCycleAssignments,
  updateAssignment,
  listPurchases,
  getSwapRequestById,
  createSwapRequest,
  updateSwapRequest,
} from './dbHelpers.js';
import {
  escHtml,
  formatResidentLabel,
  formatAssignmentTitle,
  mentionResident,
  assignmentStatusIcon,
  safeAnswerCallback,
  sendGroupMessageWithMigration,
  sendOrEditMessage,
  trySendDm,
} from './formatters.js';
import { refreshScheduleMessage } from './scheduleEngine.js';

const DM_PHOTO_TTL_SEC = 1800;

export function groupPromptKey(chatId, tgUserId) {
  return `prompt:${chatId}:${tgUserId}`;
}

export function dmPhotoPromptKey(tgUserId) {
  return `photo_dm:${tgUserId}`;
}

async function dmStartAlertText(lang) {
  const bot = (await getBotUsername()) || 'bot';
  return t(lang, 'dm_start_required_alert', { bot });
}

export async function sendMyTasksToDm(tgUserId, group) {
  const lang = group.lang || 'en';
  const resident = await getResidentByTgUser(group.id, tgUserId);
  if (!resident) {
    return await trySendDm(tgUserId, t(lang, 'my_empty'));
  }

  const cycle = await getActiveCycle(group.id);
  const myCleaning = cycle
    ? (await listCycleAssignments(cycle.id)).filter(
        (a) => !a.isRest && a.residentId === resident.id,
      )
    : [];
  const myPurchases = (await listPurchases(group.id, 'pending')).filter(
    (p) => p.assignedResidentId === resident.id,
  );

  if (myCleaning.length === 0 && myPurchases.length === 0) {
    return await trySendDm(tgUserId, t(lang, 'my_empty'));
  }

  const lines = [t(lang, 'my_header'), `<i>${escHtml(group.title)}</i>`, ''];
  const keyboard = [];
  if (myCleaning.length > 0) {
    lines.push(t(lang, 'my_cleaning_header'));
    for (const a of myCleaning) {
      const title = formatAssignmentTitle(a);
      lines.push(`${assignmentStatusIcon(a)} <b>${escHtml(title)}</b>`);
      if (a.status !== 'done') {
        keyboard.push([
          { text: `${t(lang, 'btn_mark_done')} · ${title.slice(0, 18)}`, callback_data: `g:dn:${a.id}` },
          { text: t(lang, 'btn_attach_photo'), callback_data: `g:ph:${a.id}` },
        ]);
      }
    }
    lines.push('');
  }
  if (myPurchases.length > 0) {
    lines.push(t(lang, 'my_purchases_header'));
    for (const p of myPurchases) {
      lines.push(`🛒 <b>${escHtml(p.itemName)}</b>`);
      keyboard.push([
        { text: `${t(lang, 'btn_mark_bought')} · ${p.itemName.slice(0, 18)}`, callback_data: `p:bg:${p.id}` },
      ]);
    }
  }

  return await trySendDm(tgUserId, lines.join('\n').trim(), {
    reply_markup: keyboard.length ? { inline_keyboard: keyboard } : undefined,
  });
}

async function notifyAdminsForReview(group, text, replyMarkup) {
  const adminTgIds = new Set();
  try {
    const admins = await api.getChatAdministrators({ chat_id: group.chatId });
    if (Array.isArray(admins)) {
      for (const m of admins) {
        if (m?.user && !m.user.is_bot) adminTgIds.add(m.user.id);
      }
    }
  } catch {
    // ignore if unavailable
  }
  const allResidents = await listResidents(group.id);
  for (const r of allResidents) {
    if (r.isBotAdmin && r.tgUserId && r.status !== 'removed') {
      adminTgIds.add(r.tgUserId);
    }
  }

  let delivered = 0;
  for (const adminId of adminTgIds) {
    const res = await trySendDm(adminId, text, { reply_markup: replyMarkup });
    if (res.ok) delivered += 1;
  }
  return delivered > 0;
}

export async function handleGroupCallback(cb, parts) {
  const action = parts[1];
  const user = cb.from;
  const chatId = cb.message?.chat?.id;

  if (action === 'jn') {
    const groupId = Number(parts[2]);
    const group = await getGroupById(groupId);
    if (!group) return safeAnswerCallback(cb.id, 'Group not found', true);
    const existing = await getResidentByTgUser(group.id, user.id);
    if (existing?.status === 'active') {
      return safeAnswerCallback(cb.id, t(group.lang, 'join_already', { name: formatResidentLabel(existing) }), false);
    }
    const enrolled = await enrollResident(group.id, user);
    await safeAnswerCallback(cb.id, t(group.lang, 'join_success', { name: formatResidentLabel(enrolled) }), false);
    return;
  }

  if (action === 'my') {
    const cycleId = Number(parts[2]);
    const cycle = await getCycleById(cycleId);
    if (!cycle) return safeAnswerCallback(cb.id, 'Cycle not found', true);
    const group = await getGroupById(cycle.groupId);
    const resident = await getResidentByTgUser(group.id, user.id);
    const assignments = resident
      ? (await listCycleAssignments(cycle.id)).filter((a) => !a.isRest && a.residentId === resident.id)
      : [];

    if (assignments.length === 0) {
      return safeAnswerCallback(cb.id, t(group.lang, 'my_empty').replace(/<[^>]+>/g, ''), true);
    }

    const lines = [t(group.lang, 'my_header'), `<i>${escHtml(group.title)}</i>`, ''];
    const keyboard = [];
    for (const a of assignments) {
      const title = formatAssignmentTitle(a);
      lines.push(`${assignmentStatusIcon(a)} <b>${escHtml(title)}</b>`);
      if (a.status !== 'done') {
        keyboard.push([
          { text: `${t(group.lang, 'btn_mark_done')} · ${title.slice(0, 20)}`, callback_data: `g:dn:${a.id}` },
          { text: t(group.lang, 'btn_attach_photo'), callback_data: `g:ph:${a.id}` },
        ]);
      }
    }
    const dm = await trySendDm(user.id, lines.join('\n'), {
      reply_markup: keyboard.length ? { inline_keyboard: keyboard } : undefined,
    });
    if (!dm.ok) {
      return safeAnswerCallback(cb.id, await dmStartAlertText(group.lang), true);
    }
    await safeAnswerCallback(cb.id, t(group.lang, 'dm_sent_my'), false);
    return;
  }

  if (action === 'dn') {
    const assignmentId = Number(parts[2]);
    const asgn = await getAssignmentById(assignmentId);
    if (!asgn) return safeAnswerCallback(cb.id, 'Task not found', true);
    const group = await getGroupById(asgn.groupId);
    const resident = await getResidentById(asgn.residentId);
    const isAdmin = await isGroupAdmin(group, user.id);
    const isOwner = resident?.tgUserId === user.id;

    if (!isOwner && !isAdmin) {
      return safeAnswerCallback(cb.id, t(group.lang, 'task_not_yours'), true);
    }

    // Photo required mode (admin override always bypasses)
    if (group.verifyMode === 'photo_required' && !isAdmin && !asgn.proofPhotoFileId) {
      await kv.set(
        dmPhotoPromptKey(user.id),
        { type: 'proof_photo', groupId: group.id, assignmentId: asgn.id },
        { ttl: DM_PHOTO_TTL_SEC },
      );
      const dm = await trySendDm(
        user.id,
        t(group.lang, 'photo_required_prompt_dm', {
          title: escHtml(group.title),
          section: escHtml(formatAssignmentTitle(asgn)),
        }),
      );
      if (!dm.ok) {
        await kv.delete(dmPhotoPromptKey(user.id));
        return safeAnswerCallback(cb.id, await dmStartAlertText(group.lang), true);
      }
      await safeAnswerCallback(cb.id, t(group.lang, 'dm_sent_photo'), false);
      return;
    }

    if (group.verifyMode === 'admin_approve' && !isAdmin) {
      await updateAssignment(asgn.id, {
        status: 'pending_review',
        completedAt: nowUnix(),
        completedByTgId: user.id,
        completedByAdmin: false,
      });
      const reviewText = t(group.lang, 'review_request_msg', {
        name: mentionResident(resident),
        section: escHtml(formatAssignmentTitle(asgn)),
      });
      const reviewMarkup = {
        inline_keyboard: [[
          { text: t(group.lang, 'btn_approve'), callback_data: `g:ap:${asgn.id}` },
          { text: t(group.lang, 'btn_redo'), callback_data: `g:rd:${asgn.id}` },
        ]],
      };
      const reachedAdmin = await notifyAdminsForReview(group, reviewText, reviewMarkup);
      if (!reachedAdmin) {
        await sendGroupMessageWithMigration(group, reviewText, { reply_markup: reviewMarkup });
      }
      await safeAnswerCallback(
        cb.id,
        t(group.lang, 'task_marked_review', { section: formatAssignmentTitle(asgn) }).replace(/<[^>]+>/g, ''),
        false,
      );
      if (cb.message?.chat?.type === 'private' && cb.message?.message_id) {
        await sendOrEditMessage(
          chatId,
          cb.message.message_id,
          t(group.lang, 'task_marked_review', { section: escHtml(formatAssignmentTitle(asgn)) }),
        );
      }
      await refreshScheduleMessage(asgn.cycleId);
      return;
    }

    const byAdmin = !isOwner && isAdmin;
    await updateAssignment(asgn.id, {
      status: 'done',
      completedAt: nowUnix(),
      completedByTgId: user.id,
      completedByAdmin: byAdmin,
    });
    const msgKey = byAdmin ? 'task_marked_done_admin' : 'task_marked_done';
    await safeAnswerCallback(cb.id, t(group.lang, msgKey, { section: formatAssignmentTitle(asgn) }).replace(/<[^>]+>/g, ''), false);
    if (cb.message?.chat?.type === 'private' && cb.message?.message_id) {
      await sendOrEditMessage(
        chatId,
        cb.message.message_id,
        t(group.lang, msgKey, { section: escHtml(formatAssignmentTitle(asgn)) }),
      );
    }
    await refreshScheduleMessage(asgn.cycleId);
    return;
  }

  if (action === 'ph') {
    const assignmentId = Number(parts[2]);
    const asgn = await getAssignmentById(assignmentId);
    if (!asgn) return safeAnswerCallback(cb.id, 'Task not found', true);
    const group = await getGroupById(asgn.groupId);
    const resident = await getResidentById(asgn.residentId);
    const isAdmin = await isGroupAdmin(group, user.id);
    if (resident?.tgUserId !== user.id && !isAdmin) {
      return safeAnswerCallback(cb.id, t(group.lang, 'task_not_yours'), true);
    }
    await kv.set(
      dmPhotoPromptKey(user.id),
      { type: 'proof_photo', groupId: group.id, assignmentId: asgn.id },
      { ttl: DM_PHOTO_TTL_SEC },
    );
    const dm = await trySendDm(
      user.id,
      t(group.lang, 'photo_prompt_dm', {
        title: escHtml(group.title),
        section: escHtml(formatAssignmentTitle(asgn)),
      }),
    );
    if (!dm.ok) {
      await kv.delete(dmPhotoPromptKey(user.id));
      return safeAnswerCallback(cb.id, await dmStartAlertText(group.lang), true);
    }
    await safeAnswerCallback(cb.id, t(group.lang, 'dm_sent_photo'), false);
    return;
  }

  if (action === 'ap' || action === 'rd') {
    const assignmentId = Number(parts[2]);
    const asgn = await getAssignmentById(assignmentId);
    if (!asgn) return safeAnswerCallback(cb.id, 'Task not found', true);
    const group = await getGroupById(asgn.groupId);
    if (!(await isGroupAdmin(group, user.id))) {
      return safeAnswerCallback(cb.id, t(group.lang, 'not_admin'), true);
    }
    const nextStatus = action === 'ap' ? 'done' : 'redo';
    await updateAssignment(asgn.id, {
      status: nextStatus,
      completedAt: nextStatus === 'done' ? nowUnix() : null,
      completedByTgId: user.id,
      completedByAdmin: nextStatus === 'done',
    });
    const msgKey = nextStatus === 'done' ? 'task_marked_done_admin' : 'task_marked_redo';
    await safeAnswerCallback(cb.id, t(group.lang, msgKey, { section: formatAssignmentTitle(asgn) }).replace(/<[^>]+>/g, ''), false);
    if (cb.message?.message_id) {
      await sendOrEditMessage(
        chatId,
        cb.message.message_id,
        t(group.lang, msgKey, { section: escHtml(formatAssignmentTitle(asgn)) }),
      );
    }
    await refreshScheduleMessage(asgn.cycleId);
    return;
  }

  // Admin check-off panel (sent privately to admin's DM)
  if (action === 'ao') {
    const cycleId = Number(parts[2]);
    const cycle = await getCycleById(cycleId);
    if (!cycle) return safeAnswerCallback(cb.id, 'Cycle not found', true);
    const group = await getGroupById(cycle.groupId);
    if (!(await isGroupAdmin(group, user.id))) {
      return safeAnswerCallback(cb.id, t(group.lang, 'not_admin'), true);
    }
    const { text, replyMarkup } = await buildAdminCheckoffMessage(group, cycle);
    const dm = await trySendDm(user.id, text, { reply_markup: replyMarkup });
    if (!dm.ok) {
      return safeAnswerCallback(cb.id, await dmStartAlertText(group.lang), true);
    }
    await safeAnswerCallback(cb.id, t(group.lang, 'dm_sent_checkoff'), false);
    return;
  }

  if (action === 'at') {
    const assignmentId = Number(parts[2]);
    const asgn = await getAssignmentById(assignmentId);
    if (!asgn) return safeAnswerCallback(cb.id, 'Task not found', true);
    const group = await getGroupById(asgn.groupId);
    if (!(await isGroupAdmin(group, user.id))) {
      return safeAnswerCallback(cb.id, t(group.lang, 'not_admin'), true);
    }

    const updated = await cycleAssignmentAdminStatus(asgn, user.id);
    const feedbackKey =
      updated.status === 'done'
        ? 'task_marked_done_admin'
        : updated.status === 'redo'
          ? 'task_marked_redo'
          : 'task_marked_pending';
    await safeAnswerCallback(cb.id, t(group.lang, feedbackKey, { section: formatAssignmentTitle(asgn) }).replace(/<[^>]+>/g, ''), false);

    const cycle = await getCycleById(asgn.cycleId);
    if (cycle && cb.message?.message_id) {
      const { text, replyMarkup } = await buildAdminCheckoffMessage(group, cycle);
      await sendOrEditMessage(chatId, cb.message.message_id, text, { reply_markup: replyMarkup });
    }
    await refreshScheduleMessage(asgn.cycleId);
    return;
  }

  // Duty Swap flow (sent privately to requester's DM)
  if (action === 'sw') {
    const cycleId = Number(parts[2]);
    const cycle = await getCycleById(cycleId);
    if (!cycle) return safeAnswerCallback(cb.id, 'Cycle not found', true);
    const group = await getGroupById(cycle.groupId);
    const resident = await getResidentByTgUser(group.id, user.id);
    const myPending = resident
      ? (await listCycleAssignments(cycle.id)).filter(
          (a) => !a.isRest && a.status !== 'done' && a.residentId === resident.id,
        )
      : [];

    if (myPending.length === 0) {
      return safeAnswerCallback(cb.id, t(group.lang, 'swap_no_tasks'), true);
    }

    let dm;
    if (myPending.length === 1) {
      const { text, replyMarkup } = await buildSwapTargetPicker(group, cycle, myPending[0]);
      dm = await trySendDm(user.id, text, { reply_markup: replyMarkup });
    } else {
      const keyboard = myPending.map((a) => [
        { text: `${formatAssignmentTitle(a)}`.slice(0, 60), callback_data: `g:sf:${a.id}` },
      ]);
      dm = await trySendDm(user.id, t(group.lang, 'swap_pick_from'), {
        reply_markup: { inline_keyboard: keyboard },
      });
    }
    if (!dm.ok) {
      return safeAnswerCallback(cb.id, await dmStartAlertText(group.lang), true);
    }
    await safeAnswerCallback(cb.id, t(group.lang, 'dm_sent_swap'), false);
    return;
  }

  if (action === 'sf') {
    const fromAsgnId = Number(parts[2]);
    const fromAsgn = await getAssignmentById(fromAsgnId);
    if (!fromAsgn) return safeAnswerCallback(cb.id, 'Task not found', true);
    const group = await getGroupById(fromAsgn.groupId);
    const cycle = await getCycleById(fromAsgn.cycleId);
    const resident = await getResidentById(fromAsgn.residentId);
    if (resident?.tgUserId !== user.id) {
      return safeAnswerCallback(cb.id, t(group.lang, 'task_not_yours'), true);
    }
    await safeAnswerCallback(cb.id);
    const { text, replyMarkup } = await buildSwapTargetPicker(group, cycle, fromAsgn);
    await sendOrEditMessage(chatId, cb.message?.message_id, text, { reply_markup: replyMarkup });
    return;
  }

  if (action === 'st') {
    const fromAsgnId = Number(parts[2]);
    const toResId = Number(parts[3]);
    const fromAsgn = await getAssignmentById(fromAsgnId);
    if (!fromAsgn) return safeAnswerCallback(cb.id, 'Task not found', true);
    const group = await getGroupById(fromAsgn.groupId);
    const fromRes = await getResidentById(fromAsgn.residentId);
    if (fromRes?.tgUserId !== user.id) {
      return safeAnswerCallback(cb.id, t(group.lang, 'task_not_yours'), true);
    }
    const toRes = await getResidentById(toResId);
    if (!toRes) return safeAnswerCallback(cb.id, 'Resident not found', true);

    const cycleAssignmentsList = await listCycleAssignments(fromAsgn.cycleId);
    const targetAsgn = cycleAssignmentsList.find(
      (a) => !a.isRest && a.status !== 'done' && a.residentId === toResId,
    );

    // Reuse an existing identical pending swap instead of creating a duplicate
    let swap = await db
      .select()
      .from(swapRequests)
      .where(
        and(
          eq(swapRequests.cycleId, fromAsgn.cycleId),
          eq(swapRequests.fromAssignmentId, fromAsgn.id),
          eq(swapRequests.toResidentId, toRes.id),
          eq(swapRequests.status, 'pending'),
        ),
      )
      .get();

    if (!swap) {
      swap = await createSwapRequest({
        groupId: group.id,
        cycleId: fromAsgn.cycleId,
        fromAssignmentId: fromAsgn.id,
        toAssignmentId: targetAsgn?.id ?? null,
        fromResidentId: fromRes.id,
        toResidentId: toRes.id,
      });
    }

    const targetPart = targetAsgn
      ? t(group.lang, 'swap_target_section_part', { targetSection: escHtml(formatAssignmentTitle(targetAsgn)) })
      : t(group.lang, 'swap_cover_part');

    const swapButtons = {
      inline_keyboard: [[
        { text: t(group.lang, 'btn_accept_swap'), callback_data: `g:sa:${swap.id}` },
        { text: t(group.lang, 'btn_decline_swap'), callback_data: `g:sd:${swap.id}` },
      ]],
    };

    await safeAnswerCallback(cb.id);

    // Try sending swap request privately to target's DM first
    let sent = null;
    if (toRes.tgUserId) {
      const dmText = t(group.lang, 'swap_request_dm_header', {
        title: escHtml(group.title),
        from: mentionResident(fromRes),
        section: escHtml(formatAssignmentTitle(fromAsgn)),
        targetSection: targetPart,
      });
      const dmRes = await trySendDm(toRes.tgUserId, dmText, { reply_markup: swapButtons });
      if (dmRes.ok) {
        sent = dmRes.message;
      }
    }

    // Fallback to group only if target has no Telegram ID or hasn't started bot DM
    if (!sent) {
      const groupText = t(group.lang, 'swap_request_msg', {
        from: mentionResident(fromRes),
        section: escHtml(formatAssignmentTitle(fromAsgn)),
        to: mentionResident(toRes),
        targetSection: targetPart,
      });
      sent = await sendGroupMessageWithMigration(group, groupText, { reply_markup: swapButtons });
    }

    if (sent?.message_id) {
      await updateSwapRequest(swap.id, { messageId: sent.message_id });
    }
    if (cb.message?.message_id) {
      await sendOrEditMessage(
        chatId,
        cb.message.message_id,
        t(group.lang, 'swap_sent_to_target', { to: mentionResident(toRes) }),
      );
    }
    return;
  }

  if (action === 'sa' || action === 'sd') {
    const swapId = Number(parts[2]);
    const swap = await getSwapRequestById(swapId);
    if (!swap) return safeAnswerCallback(cb.id, 'Swap not found', true);
    const group = await getGroupById(swap.groupId);
    if (swap.status !== 'pending') {
      return safeAnswerCallback(cb.id, t(group.lang, 'swap_already_resolved'), true);
    }

    const fromRes = await getResidentById(swap.fromResidentId);
    const toRes = await getResidentById(swap.toResidentId);
    const isAdmin = await isGroupAdmin(group, user.id);
    const isTarget = toRes?.tgUserId === user.id;

    if (!isTarget && !isAdmin) {
      return safeAnswerCallback(
        cb.id,
        t(group.lang, 'swap_only_target', { to: toRes ? formatResidentLabel(toRes) : '' }),
        true,
      );
    }

    if (action === 'sd') {
      const decRes = await db
        .update(swapRequests)
        .set({ status: 'declined' })
        .where(and(eq(swapRequests.id, swap.id), eq(swapRequests.status, 'pending')))
        .run();
      if (decRes.rowsAffected === 0) {
        return safeAnswerCallback(cb.id, t(group.lang, 'swap_already_resolved'), true);
      }
      await safeAnswerCallback(cb.id);
      const declText = t(group.lang, 'swap_declined_msg', { to: mentionResident(toRes) });
      await sendOrEditMessage(chatId, cb.message?.message_id, declText);
      if (cb.message?.chat?.type === 'private' && fromRes?.tgUserId) {
        await trySendDm(fromRes.tgUserId, declText);
      }
      return;
    }

    // Atomically claim the swap so double-accepts can never run twice
    const accRes = await db
      .update(swapRequests)
      .set({ status: 'accepted' })
      .where(and(eq(swapRequests.id, swap.id), eq(swapRequests.status, 'pending')))
      .run();
    if (accRes.rowsAffected === 0) {
      return safeAnswerCallback(cb.id, t(group.lang, 'swap_already_resolved'), true);
    }

    // Accept swap
    const fromAsgn = await getAssignmentById(swap.fromAssignmentId);
    if (fromAsgn) {
      await updateAssignment(fromAsgn.id, { residentId: swap.toResidentId });
    }
    if (swap.toAssignmentId) {
      const toAsgn = await getAssignmentById(swap.toAssignmentId);
      if (toAsgn) {
        await updateAssignment(toAsgn.id, { residentId: swap.fromResidentId });
      }
    } else {
      // Target might have had a Rest record in this cycle — swap Rest to requester
      const cycleAsgns = await listCycleAssignments(swap.cycleId);
      const targetRest = cycleAsgns.find((a) => a.isRest && a.residentId === swap.toResidentId);
      if (targetRest) {
        await updateAssignment(targetRest.id, { residentId: swap.fromResidentId });
      }
    }

    // Cancel any other pending swaps touching the same assignment(s)
    const cancelConds = [
      eq(swapRequests.fromAssignmentId, swap.fromAssignmentId),
      eq(swapRequests.toAssignmentId, swap.fromAssignmentId),
    ];
    if (swap.toAssignmentId) {
      cancelConds.push(eq(swapRequests.fromAssignmentId, swap.toAssignmentId));
      cancelConds.push(eq(swapRequests.toAssignmentId, swap.toAssignmentId));
    }
    await db
      .update(swapRequests)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(swapRequests.cycleId, swap.cycleId),
          eq(swapRequests.status, 'pending'),
          ne(swapRequests.id, swap.id),
          or(...cancelConds),
        ),
      )
      .run();

    await safeAnswerCallback(cb.id);
    const accText = t(group.lang, 'swap_accepted_msg', {
      from: mentionResident(fromRes),
      to: mentionResident(toRes),
    });
    await sendOrEditMessage(chatId, cb.message?.message_id, accText);
    if (cb.message?.chat?.type === 'private' && fromRes?.tgUserId) {
      await trySendDm(fromRes.tgUserId, accText);
    }
    await refreshScheduleMessage(swap.cycleId);
    return;
  }

  return safeAnswerCallback(cb.id);
}

export async function cycleAssignmentAdminStatus(asgn, adminTgUserId) {
  let nextStatus;
  let completedAt = null;
  let completedByAdmin = false;
  if (asgn.status === 'pending' || asgn.status === 'pending_review') {
    nextStatus = 'done';
    completedAt = nowUnix();
    completedByAdmin = true;
  } else if (asgn.status === 'done') {
    nextStatus = 'redo';
  } else {
    nextStatus = 'pending';
  }
  return await updateAssignment(asgn.id, {
    status: nextStatus,
    completedAt,
    completedByTgId: nextStatus === 'done' ? adminTgUserId : null,
    completedByAdmin,
  });
}

export async function buildAdminCheckoffMessage(group, cycle) {
  const lang = group.lang || 'en';
  const assignments = (await listCycleAssignments(cycle.id)).filter((a) => !a.isRest);
  if (assignments.length === 0) {
    return {
      text: t(lang, 'admin_checkoff_empty'),
      replyMarkup: { inline_keyboard: [] },
    };
  }
  const residentsById = await getResidentsMap(group.id);
  const keyboard = assignments.map((a) => {
    const res = residentsById.get(a.residentId);
    const label = `${assignmentStatusIcon(a)} ${formatAssignmentTitle(a)} — ${res ? formatResidentLabel(res, '?') : '?'}`;
    return [{ text: label.slice(0, 60), callback_data: `g:at:${a.id}` }];
  });
  return {
    text: t(lang, 'admin_checkoff_title', { num: cycle.cycleNumber }),
    replyMarkup: { inline_keyboard: keyboard },
  };
}

async function buildSwapTargetPicker(group, cycle, fromAsgn) {
  const lang = group.lang || 'en';
  const activeRes = await listActiveResidents(group.id);
  const others = activeRes.filter((r) => r.id !== fromAsgn.residentId);
  if (others.length === 0) {
    return { text: t(lang, 'swap_no_targets'), replyMarkup: { inline_keyboard: [] } };
  }
  const cycleAsgns = await listCycleAssignments(cycle.id);
  const keyboard = others.map((r) => {
    const targetTask = cycleAsgns.find((a) => !a.isRest && a.residentId === r.id);
    const suffix = targetTask ? ` (${formatAssignmentTitle(targetTask)})` : '';
    return [{ text: `${formatResidentLabel(r)}${suffix}`.slice(0, 60), callback_data: `g:st:${fromAsgn.id}:${r.id}` }];
  });
  return {
    text: t(lang, 'swap_pick_to', { section: escHtml(formatAssignmentTitle(fromAsgn)) }),
    replyMarkup: { inline_keyboard: keyboard },
  };
}

export async function handleProofPhotoInput(message, promptState) {
  const isPrivate = message.chat?.type === 'private';
  const promptKey = isPrivate
    ? dmPhotoPromptKey(message.from.id)
    : groupPromptKey(message.chat.id, message.from.id);

  const photos = message.photo;
  if (!Array.isArray(photos) || photos.length === 0) return false;
  const bestPhoto = photos[photos.length - 1];
  const asgn = await getAssignmentById(promptState.assignmentId);
  if (!asgn) {
    await kv.delete(promptKey);
    return true;
  }
  const group = await getGroupById(asgn.groupId);
  const resident = await getResidentById(asgn.residentId);
  const isAdmin = await isGroupAdmin(group, message.from.id);
  const needsReview = group.verifyMode === 'admin_approve' && !isAdmin;

  await updateAssignment(asgn.id, {
    proofPhotoFileId: bestPhoto.file_id,
    status: needsReview ? 'pending_review' : 'done',
    completedAt: nowUnix(),
    completedByTgId: message.from.id,
    completedByAdmin: false,
  });

  await kv.delete(promptKey);

  const replyText = t(group.lang, needsReview ? 'photo_saved_review' : 'photo_saved_done', {
    section: escHtml(formatAssignmentTitle(asgn)),
  });

  if (needsReview) {
    const reviewText = t(group.lang, 'review_request_msg', {
      name: mentionResident(resident),
      section: escHtml(formatAssignmentTitle(asgn)),
    });
    const reviewMarkup = {
      inline_keyboard: [[
        { text: t(group.lang, 'btn_approve'), callback_data: `g:ap:${asgn.id}` },
        { text: t(group.lang, 'btn_redo'), callback_data: `g:rd:${asgn.id}` },
      ]],
    };
    const reachedAdmin = await notifyAdminsForReview(group, reviewText, reviewMarkup);
    if (!reachedAdmin) {
      await sendGroupMessageWithMigration(group, reviewText, { reply_markup: reviewMarkup });
    }
  }

  await api.sendMessage({
    chat_id: message.chat.id,
    reply_to_message_id: message.message_id,
    text: replyText,
    parse_mode: 'HTML',
  });

  await refreshScheduleMessage(asgn.cycleId);
  return true;
}
