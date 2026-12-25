import { db, EndpointError } from 'sdk';
import { eq, and, or, ne } from 'sdk/db';
import { swapRequests } from '../schema.js';
import { t } from '../lib/i18n.js';
import {
  nowUnix,
  enrollResident,
  getResidentById,
  getAssignmentById,
  listCycleAssignments,
  updateAssignment,
  getSwapRequestById,
  createSwapRequest,
  updateSwapRequest,
} from '../lib/dbHelpers.js';
import {
  escHtml,
  formatAssignmentTitle,
  mentionResident,
  sendGroupMessageWithMigration,
  trySendDm,
} from '../lib/formatters.js';
import { refreshScheduleMessage } from '../lib/scheduleEngine.js';
import { requireUser, requireGroupAccess, buildGroupPayload } from '../lib/endpointHelpers.js';

export default async function (input, ctx) {
  const user = requireUser(ctx);
  const { group, isAdmin, resident } = await requireGroupAccess(input?.groupId, user);
  const action = String(input?.action || '');
  let activeResident = resident;

  if (action === 'joinRoster') {
    activeResident = await enrollResident(group.id, user);
  } else if (action === 'markTaskDone') {
    const asgnId = Number(input?.assignmentId);
    const asgn = Number.isFinite(asgnId) ? await getAssignmentById(asgnId) : null;
    if (!asgn || asgn.groupId !== group.id || asgn.isRest) {
      throw new EndpointError('Task not found', { code: 'NOT_FOUND' });
    }
    const owner = await getResidentById(asgn.residentId);
    const isOwner = owner?.tgUserId === user.id;
    if (!isOwner && !isAdmin) {
      throw new EndpointError('This task is not assigned to you', { code: 'FORBIDDEN' });
    }
    await updateAssignment(asgn.id, {
      status: 'done',
      completedAt: nowUnix(),
      completedByTgId: user.id,
      completedByAdmin: !isOwner && isAdmin,
    });
    await refreshScheduleMessage(asgn.cycleId);
  } else if (action === 'createSwap') {
    const fromAsgnId = Number(input?.fromAssignmentId);
    const toResId = Number(input?.toResidentId);
    const mode = input?.mode === 'cover' ? 'cover' : 'trade';

    const fromAsgn = Number.isFinite(fromAsgnId) ? await getAssignmentById(fromAsgnId) : null;
    if (!fromAsgn || fromAsgn.groupId !== group.id || fromAsgn.isRest) {
      throw new EndpointError('Task not found', { code: 'NOT_FOUND' });
    }
    if (fromAsgn.status === 'done') {
      throw new EndpointError('This task is already marked done', { code: 'ALREADY_DONE' });
    }
    const fromRes = await getResidentById(fromAsgn.residentId);
    if (!fromRes || fromRes.tgUserId !== user.id) {
      throw new EndpointError('This task is not assigned to you', { code: 'FORBIDDEN' });
    }
    const toRes = Number.isFinite(toResId) ? await getResidentById(toResId) : null;
    if (!toRes || toRes.groupId !== group.id || toRes.status !== 'active' || toRes.id === fromRes.id) {
      throw new EndpointError('Invalid target resident', { code: 'INVALID_TARGET' });
    }

    const cycleAsgns = await listCycleAssignments(fromAsgn.cycleId);
    const targetAsgn =
      mode === 'cover'
        ? null
        : cycleAsgns.find((a) => !a.isRest && a.status !== 'done' && a.residentId === toRes.id) || null;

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

    const desiredToAsgnId = targetAsgn?.id ?? null;
    if (!swap) {
      swap = await createSwapRequest({
        groupId: group.id,
        cycleId: fromAsgn.cycleId,
        fromAssignmentId: fromAsgn.id,
        toAssignmentId: desiredToAsgnId,
        fromResidentId: fromRes.id,
        toResidentId: toRes.id,
      });
    } else if ((swap.toAssignmentId ?? null) !== desiredToAsgnId) {
      swap = await updateSwapRequest(swap.id, { toAssignmentId: desiredToAsgnId });
    }

    const targetPart = targetAsgn
      ? t(group.lang, 'swap_target_section_part', {
          targetSection: escHtml(formatAssignmentTitle(targetAsgn)),
        })
      : t(group.lang, 'swap_cover_part');

    const swapButtons = {
      inline_keyboard: [[
        { text: t(group.lang, 'btn_accept_swap'), callback_data: `g:sa:${swap.id}` },
        { text: t(group.lang, 'btn_decline_swap'), callback_data: `g:sd:${swap.id}` },
      ]],
    };

    let sent = null;
    if (toRes.tgUserId) {
      const dmText = t(group.lang, 'swap_request_dm_header', {
        title: escHtml(group.title),
        from: mentionResident(fromRes),
        section: escHtml(formatAssignmentTitle(fromAsgn)),
        targetSection: targetPart,
      });
      const dmRes = await trySendDm(toRes.tgUserId, dmText, { reply_markup: swapButtons });
      if (dmRes.ok) sent = dmRes.message;
    }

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
  } else if (action === 'respondSwap') {
    const swapId = Number(input?.swapId);
    const decision = input?.decision === 'decline' ? 'decline' : 'accept';
    const swap = Number.isFinite(swapId) ? await getSwapRequestById(swapId) : null;
    if (!swap || swap.groupId !== group.id) {
      throw new EndpointError('Swap request not found', { code: 'NOT_FOUND' });
    }
    if (swap.status !== 'pending') {
      throw new EndpointError('Swap request is already resolved', { code: 'ALREADY_RESOLVED' });
    }

    const fromRes = await getResidentById(swap.fromResidentId);
    const toRes = await getResidentById(swap.toResidentId);
    const isTarget = toRes?.tgUserId === user.id;
    if (!isTarget && !isAdmin) {
      throw new EndpointError('Only the target resident or an admin can respond', { code: 'FORBIDDEN' });
    }

    if (decision === 'decline') {
      const decRes = await db
        .update(swapRequests)
        .set({ status: 'declined' })
        .where(and(eq(swapRequests.id, swap.id), eq(swapRequests.status, 'pending')))
        .run();
      if (decRes.rowsAffected === 0) {
        throw new EndpointError('Swap request is already resolved', { code: 'ALREADY_RESOLVED' });
      }
      if (fromRes?.tgUserId) {
        await trySendDm(fromRes.tgUserId, t(group.lang, 'swap_declined_msg', { to: mentionResident(toRes) }));
      }
    } else {
      const fromAsgn = await getAssignmentById(swap.fromAssignmentId);
      if (!fromAsgn || fromAsgn.status === 'done' || fromAsgn.residentId !== swap.fromResidentId) {
        await db
          .update(swapRequests)
          .set({ status: 'cancelled' })
          .where(and(eq(swapRequests.id, swap.id), eq(swapRequests.status, 'pending')))
          .run();
        throw new EndpointError('Swap request is no longer valid', { code: 'ALREADY_RESOLVED' });
      }

      const accRes = await db
        .update(swapRequests)
        .set({ status: 'accepted' })
        .where(and(eq(swapRequests.id, swap.id), eq(swapRequests.status, 'pending')))
        .run();
      if (accRes.rowsAffected === 0) {
        throw new EndpointError('Swap request is already resolved', { code: 'ALREADY_RESOLVED' });
      }

      await updateAssignment(fromAsgn.id, { residentId: swap.toResidentId });

      let tradedToAsgn = null;
      if (swap.toAssignmentId != null) {
        const toAsgn = await getAssignmentById(swap.toAssignmentId);
        if (
          toAsgn &&
          !toAsgn.isRest &&
          toAsgn.status !== 'done' &&
          toAsgn.residentId === swap.toResidentId
        ) {
          await updateAssignment(toAsgn.id, { residentId: swap.fromResidentId });
          tradedToAsgn = toAsgn;
        }
      } else {
        const cycleAsgns = await listCycleAssignments(swap.cycleId);
        const targetRest = cycleAsgns.find((a) => a.isRest && a.residentId === swap.toResidentId);
        if (targetRest) {
          await updateAssignment(targetRest.id, { residentId: swap.fromResidentId });
        }
      }

      const cancelConds = [
        eq(swapRequests.fromAssignmentId, swap.fromAssignmentId),
        eq(swapRequests.toAssignmentId, swap.fromAssignmentId),
      ];
      if (tradedToAsgn) {
        cancelConds.push(eq(swapRequests.fromAssignmentId, tradedToAsgn.id));
        cancelConds.push(eq(swapRequests.toAssignmentId, tradedToAsgn.id));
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

      const accText = tradedToAsgn
        ? t(group.lang, 'swap_accepted_trade_msg', {
            from: mentionResident(fromRes),
            to: mentionResident(toRes),
            fromSection: escHtml(formatAssignmentTitle(fromAsgn)),
            toSection: escHtml(formatAssignmentTitle(tradedToAsgn)),
          })
        : t(group.lang, 'swap_accepted_cover_msg', {
            from: mentionResident(fromRes),
            to: mentionResident(toRes),
            fromSection: escHtml(formatAssignmentTitle(fromAsgn)),
          });
      if (fromRes?.tgUserId) {
        await trySendDm(fromRes.tgUserId, accText);
      }
      await refreshScheduleMessage(swap.cycleId);
    }
  } else if (action === 'cancelSwap') {
    const swapId = Number(input?.swapId);
    const swap = Number.isFinite(swapId) ? await getSwapRequestById(swapId) : null;
    if (!swap || swap.groupId !== group.id) {
      throw new EndpointError('Swap request not found', { code: 'NOT_FOUND' });
    }
    if (swap.status !== 'pending') {
      throw new EndpointError('Swap request is already resolved', { code: 'ALREADY_RESOLVED' });
    }
    const isRequester = activeResident && swap.fromResidentId === activeResident.id;
    if (!isRequester && !isAdmin) {
      throw new EndpointError('Only the requester or an admin can cancel', { code: 'FORBIDDEN' });
    }
    await db
      .update(swapRequests)
      .set({ status: 'cancelled' })
      .where(and(eq(swapRequests.id, swap.id), eq(swapRequests.status, 'pending')))
      .run();
  } else {
    throw new EndpointError(`Unknown resident action: ${action}`, { code: 'UNKNOWN_ACTION' });
  }

  return {
    ok: true,
    data: await buildGroupPayload(group, user, isAdmin, activeResident),
  };
}
