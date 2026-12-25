import { db, EndpointError } from 'sdk';
import { eq, and } from 'sdk/db';
import { purchases } from '../schema.js';
import { t } from '../lib/i18n.js';
import {
  nowUnix,
  enrollResident,
  getResidentById,
  getResidentsMap,
  getPurchaseById,
  updatePurchase,
} from '../lib/dbHelpers.js';
import {
  escHtml,
  mentionResident,
  renderPurchaseMessage,
  sendOrEditMessage,
  trySendDm,
} from '../lib/formatters.js';
import {
  createAndPostPurchase,
  refreshPurchaseCard,
  sendOrUpdateReimbursementMessage,
} from '../lib/purchaseEngine.js';
import { refreshScheduleMessage } from '../lib/scheduleEngine.js';
import { requireUser, requireGroupAccess, buildGroupPayload } from '../lib/endpointHelpers.js';

function parseOptionalCost(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000) {
    throw new EndpointError('Please enter a valid positive cost amount', { code: 'INVALID_AMOUNT' });
  }
  return Math.round(num * 100) / 100;
}

export default async function (input, ctx) {
  const user = requireUser(ctx);
  const { group, isAdmin, resident } = await requireGroupAccess(input?.groupId, user);
  const action = String(input?.action || '');
  let activeResident = resident;
  const lang = group.lang || 'en';

  if (action === 'createPurchase') {
    if (!group.allowResidentPurchases && !isAdmin) {
      throw new EndpointError('Resident purchase requests are disabled', { code: 'FORBIDDEN' });
    }
    const itemName = String(input?.itemName || '').trim().slice(0, 120);
    if (!itemName) {
      throw new EndpointError('Item name is required', { code: 'INVALID_INPUT' });
    }
    const notes = input?.notes ? String(input.notes).trim().slice(0, 300) : null;
    const assignMode = ['auto_rotate', 'pinned', 'open'].includes(input?.assignMode)
      ? input.assignMode
      : 'auto_rotate';
    if (!isAdmin && assignMode === 'pinned') {
      throw new EndpointError('Only admins can pin a specific buyer when adding a purchase', {
        code: 'FORBIDDEN',
      });
    }
    let pinnedResidentId = null;
    if (assignMode === 'pinned') {
      const pid = Number(input?.pinnedResidentId);
      const target = Number.isFinite(pid) ? await getResidentById(pid) : null;
      if (!target || target.groupId !== group.id || target.status !== 'active') {
        throw new EndpointError('Selected buyer not found', { code: 'INVALID_TARGET' });
      }
      pinnedResidentId = target.id;
    }
    await createAndPostPurchase(group, {
      itemName,
      notes,
      assignMode,
      pinnedResidentId,
      createdByTgId: user.id,
    });
  } else if (action === 'claimPurchase') {
    const p = await getPurchaseById(Number(input?.purchaseId));
    if (!p || p.groupId !== group.id) {
      throw new EndpointError('Purchase not found', { code: 'NOT_FOUND' });
    }
    if (p.status !== 'pending') {
      throw new EndpointError('This purchase is already bought', { code: 'ALREADY_BOUGHT' });
    }
    if (!activeResident || activeResident.status === 'discovered') {
      activeResident = await enrollResident(group.id, user);
    }
    const updated = await updatePurchase(p.id, {
      assignedResidentId: activeResident.id,
      assignMode: 'open',
    });
    await refreshPurchaseCard(group, updated);
    if (updated.cycleId) await refreshScheduleMessage(updated.cycleId);
  } else if (action === 'reassignPurchase') {
    const p = await getPurchaseById(Number(input?.purchaseId));
    if (!p || p.groupId !== group.id) {
      throw new EndpointError('Purchase not found', { code: 'NOT_FOUND' });
    }
    if (p.status !== 'pending') {
      throw new EndpointError('This purchase is already bought', { code: 'ALREADY_BOUGHT' });
    }
    const targetResId =
      input?.residentId === null || input?.residentId === undefined || input?.residentId === ''
        ? null
        : Number(input.residentId);
    let target = null;
    if (targetResId !== null) {
      target = Number.isFinite(targetResId) ? await getResidentById(targetResId) : null;
      if (!target || target.groupId !== group.id || target.status !== 'active') {
        throw new EndpointError('Target resident not found', { code: 'INVALID_TARGET' });
      }
    }
    const updated = await updatePurchase(p.id, {
      assignedResidentId: target ? target.id : null,
      assignMode: target ? 'pinned' : 'open',
    });
    await refreshPurchaseCard(group, updated);
    if (updated.cycleId) await refreshScheduleMessage(updated.cycleId);

    if (target?.tgUserId && target.tgUserId !== user.id) {
      const byLabel = activeResident
        ? mentionResident(activeResident)
        : escHtml(user.first_name || 'Resident');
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
  } else if (action === 'markBought') {
    const p = await getPurchaseById(Number(input?.purchaseId));
    if (!p || p.groupId !== group.id) {
      throw new EndpointError('Purchase not found', { code: 'NOT_FOUND' });
    }
    if (p.status !== 'pending') {
      throw new EndpointError('This purchase is already bought', { code: 'ALREADY_BOUGHT' });
    }
    if (!activeResident || activeResident.status === 'discovered') {
      activeResident = await enrollResident(group.id, user);
    }
    const isAllowed =
      isAdmin ||
      !p.assignedResidentId ||
      p.assignedResidentId === activeResident.id ||
      p.assignMode === 'open';
    if (!isAllowed) {
      throw new EndpointError('Only the assigned buyer or an admin can do this', {
        code: 'FORBIDDEN',
      });
    }
    const costAmount = parseOptionalCost(input?.costAmount);
    const patch = {
      status: 'bought',
      boughtAt: nowUnix(),
      boughtByResidentId:
        p.assignedResidentId && isAdmin && p.assignedResidentId !== activeResident.id
          ? p.assignedResidentId
          : activeResident.id,
      currency: p.currency || group.currency,
    };
    if (costAmount !== null) patch.costAmount = costAmount;

    const boughtRes = await db
      .update(purchases)
      .set(patch)
      .where(and(eq(purchases.id, p.id), eq(purchases.status, 'pending')))
      .run();
    if (boughtRes.rowsAffected === 0) {
      throw new EndpointError('This purchase is already bought', { code: 'ALREADY_BOUGHT' });
    }

    let updated = await getPurchaseById(p.id);
    if (input?.requestReimbursement === true) {
      await db
        .update(purchases)
        .set({
          reimburseStatus: 'requested',
          reimbursePayerResidentId: group.treasurerResidentId ?? null,
          reimburseRequestedAt: nowUnix(),
        })
        .where(and(eq(purchases.id, updated.id), eq(purchases.reimburseStatus, 'none')))
        .run();
      updated = await getPurchaseById(p.id);
      await sendOrUpdateReimbursementMessage(group, updated, null, null, { fromDm: true });
    } else if (input?.requestReimbursement === false) {
      updated = await updatePurchase(updated.id, { reimburseStatus: 'skipped' });
    }

    await refreshPurchaseCard(group, updated);
    if (updated.cycleId) await refreshScheduleMessage(updated.cycleId);
  } else if (action === 'saveCostAndReimb') {
    const p = await getPurchaseById(Number(input?.purchaseId));
    if (!p || p.groupId !== group.id) {
      throw new EndpointError('Purchase not found', { code: 'NOT_FOUND' });
    }
    if (p.status !== 'bought') {
      throw new EndpointError('Mark this purchase as bought first', { code: 'NOT_BOUGHT' });
    }
    const buyerId = p.boughtByResidentId ?? p.assignedResidentId;
    const isAllowed =
      isAdmin ||
      (activeResident && (activeResident.id === buyerId || activeResident.id === p.assignedResidentId));
    if (!isAllowed) {
      throw new EndpointError('Only the buyer or an admin can update cost', { code: 'FORBIDDEN' });
    }

    const costAmount = parseOptionalCost(input?.costAmount);
    const patch = {
      currency: p.currency || group.currency,
    };
    if (costAmount !== null) patch.costAmount = costAmount;

    let updated = await updatePurchase(p.id, patch);

    if (input?.requestReimbursement === true) {
      const reqRes = await db
        .update(purchases)
        .set({
          reimburseStatus: 'requested',
          reimbursePayerResidentId: group.treasurerResidentId ?? null,
          reimburseRequestedAt: nowUnix(),
        })
        .where(and(eq(purchases.id, p.id), eq(purchases.reimburseStatus, 'none')))
        .run();
      updated = await getPurchaseById(p.id);
      if (reqRes.rowsAffected > 0) {
        await sendOrUpdateReimbursementMessage(group, updated, null, null, { fromDm: true });
      }
    } else if (input?.requestReimbursement === false && updated.reimburseStatus === 'none') {
      updated = await updatePurchase(p.id, { reimburseStatus: 'skipped' });
    }

    await refreshPurchaseCard(group, updated);
  } else if (action === 'markCompensated') {
    const p = await getPurchaseById(Number(input?.purchaseId));
    if (!p || p.groupId !== group.id) {
      throw new EndpointError('Purchase not found', { code: 'NOT_FOUND' });
    }
    const buyerId = p.boughtByResidentId ?? p.assignedResidentId;
    const isBuyer = activeResident && buyerId === activeResident.id;
    const isPayer = activeResident && p.reimbursePayerResidentId === activeResident.id;
    const isTreasurer = activeResident && group.treasurerResidentId === activeResident.id;
    if (!isAdmin && !isBuyer && !isPayer && !isTreasurer) {
      throw new EndpointError('Not allowed to mark as compensated', { code: 'FORBIDDEN' });
    }
    const paidRes = await db
      .update(purchases)
      .set({
        reimburseStatus: 'compensated',
        reimbursePaidAt: nowUnix(),
      })
      .where(and(eq(purchases.id, p.id), eq(purchases.reimburseStatus, 'requested')))
      .run();
    if (paidRes.rowsAffected === 0) {
      throw new EndpointError('Already compensated or not requested', { code: 'ALREADY_RESOLVED' });
    }
    const updated = await getPurchaseById(p.id);
    if (updated.reimburseMessageId) {
      const residentsById = await getResidentsMap(group.id);
      const text = renderPurchaseMessage(group, updated, residentsById);
      try {
        await sendOrEditMessage(group.chatId, updated.reimburseMessageId, text);
      } catch (e) {
        console.warn('reimburseMessage edit failed:', e?.description || e?.message);
      }
    }
    if (updated.groupMessageId && updated.groupMessageId !== updated.reimburseMessageId) {
      await refreshPurchaseCard(group, updated);
    }
  } else {
    throw new EndpointError(`Unknown purchase action: ${action}`, { code: 'UNKNOWN_ACTION' });
  }

  return {
    ok: true,
    data: await buildGroupPayload(group, user, isAdmin, activeResident),
  };
}
