import { EndpointError } from 'sdk';
import { t } from '../lib/i18n.js';
import { isValidTimeZone, computeNextRunAt } from '../lib/time.js';
import {
  nowUnix,
  updateGroup,
  getResidentById,
  addManualResident,
  updateResident,
  toggleResidentStatus,
  reorderResident,
  removeResident,
  getRoomById,
  createRoom,
  updateRoom,
  reorderRoom,
  deleteRoom,
  getSectionById,
  createSection,
  updateSection,
  reorderSection,
  deleteSection,
  createSpecialCleaning,
  deleteSpecialCleaning,
  getAssignmentById,
  updateAssignment,
  createPurchaseRule,
  deletePurchaseRule,
} from '../lib/dbHelpers.js';
import { sendGroupMessageWithMigration } from '../lib/formatters.js';
import {
  previewNextSchedule,
  generateAndPostSchedule,
  refreshScheduleMessage,
} from '../lib/scheduleEngine.js';
import { cycleAssignmentAdminStatus } from '../lib/groupActions.js';
import { requireUser, requireGroupAccess, buildGroupPayload } from '../lib/endpointHelpers.js';

export default async function (input, ctx) {
  const user = requireUser(ctx);
  const { group: initialGroup, isAdmin, resident } = await requireGroupAccess(
    input?.groupId,
    user,
    { requireAdmin: true },
  );
  let group = initialGroup;
  const action = String(input?.action || '');

  if (action === 'previewSchedule') {
    const res = await previewNextSchedule(group.id);
    if (res.error === 'NO_RESIDENTS') {
      throw new EndpointError('Add at least one active resident first', { code: 'NO_RESIDENTS' });
    }
    if (res.error === 'NO_SECTIONS') {
      throw new EndpointError('Add at least one active cleaning section first', { code: 'NO_SECTIONS' });
    }
    return {
      ok: true,
      preview: res.text,
      shortfall: Boolean(res.shortfall),
      data: await buildGroupPayload(group, user, isAdmin, resident),
    };
  }

  if (action === 'generateSchedule') {
    const res = await generateAndPostSchedule(group.id);
    if (res.error === 'NO_RESIDENTS') {
      throw new EndpointError('Add at least one active resident first', { code: 'NO_RESIDENTS' });
    }
    if (res.error === 'NO_SECTIONS') {
      throw new EndpointError('Add at least one active cleaning section first', { code: 'NO_SECTIONS' });
    }
    if (res.error === 'BUSY') {
      throw new EndpointError('Schedule generation already in progress', { code: 'BUSY' });
    }
    group = (await requireGroupAccess(group.id, user, { requireAdmin: true })).group;
  } else if (action === 'adminCheckoff') {
    const asgn = await getAssignmentById(Number(input?.assignmentId));
    if (!asgn || asgn.groupId !== group.id || asgn.isRest) {
      throw new EndpointError('Assignment not found', { code: 'NOT_FOUND' });
    }
    if (['pending', 'done', 'redo'].includes(input?.status)) {
      await updateAssignment(asgn.id, {
        status: input.status,
        completedAt: input.status === 'done' ? nowUnix() : null,
        completedByTgId: input.status === 'done' ? user.id : null,
        completedByAdmin: input.status === 'done',
      });
    } else {
      await cycleAssignmentAdminStatus(asgn, user.id);
    }
    await refreshScheduleMessage(asgn.cycleId);
  } else if (action === 'setLanguage') {
    const lang = input?.lang === 'uk' ? 'uk' : 'en';
    group = await updateGroup(group.id, { lang });
  } else if (action === 'addResident') {
    const name = String(input?.displayName || '').trim().slice(0, 80);
    if (!name) throw new EndpointError('Resident name is required', { code: 'INVALID_INPUT' });
    const contactNumber = input?.contactNumber ? String(input.contactNumber).trim().slice(0, 32) : null;
    await addManualResident(group.id, name, contactNumber);
  } else if (action === 'approveResident') {
    const r = await getResidentById(Number(input?.residentId));
    if (!r || r.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
    await updateResident(r.id, { status: 'active' });
  } else if (action === 'toggleResidentPause') {
    const r = await getResidentById(Number(input?.residentId));
    if (!r || r.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
    await toggleResidentStatus(r.id);
  } else if (action === 'setResidentNumber') {
    const r = await getResidentById(Number(input?.residentId));
    if (!r || r.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
    const num = input?.contactNumber ? String(input.contactNumber).trim().slice(0, 32) : null;
    await updateResident(r.id, { contactNumber: num });
  } else if (action === 'reorderResident') {
    const dir = Number(input?.direction) < 0 ? -1 : 1;
    await reorderResident(group.id, Number(input?.residentId), dir);
  } else if (action === 'toggleBotAdmin') {
    const r = await getResidentById(Number(input?.residentId));
    if (!r || r.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
    if (!r.tgUserId) {
      throw new EndpointError('Only Telegram users can be bot admins', { code: 'INVALID_INPUT' });
    }
    await updateResident(r.id, { isBotAdmin: !r.isBotAdmin });
  } else if (action === 'removeResident') {
    const ok = await removeResident(group.id, Number(input?.residentId));
    if (!ok) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
    group = (await requireGroupAccess(group.id, user, { requireAdmin: true })).group;
  } else if (action === 'postJoinButton') {
    await sendGroupMessageWithMigration(group, t(group.lang || 'en', 'welcome_group'), {
      reply_markup: {
        inline_keyboard: [[
          { text: t(group.lang || 'en', 'join_roster_btn'), callback_data: `g:jn:${group.id}` },
        ]],
      },
    });
  } else if (action === 'addRoom') {
    const name = String(input?.name || '').trim().slice(0, 80);
    if (!name) throw new EndpointError('Room name is required', { code: 'INVALID_INPUT' });
    await createRoom(group.id, { name });
  } else if (action === 'renameRoom') {
    const room = await getRoomById(Number(input?.roomId));
    if (!room || room.groupId !== group.id) throw new EndpointError('Room not found', { code: 'NOT_FOUND' });
    const name = String(input?.name || '').trim().slice(0, 80);
    if (!name) throw new EndpointError('Room name is required', { code: 'INVALID_INPUT' });
    await updateRoom(room.id, { name });
  } else if (action === 'toggleRoomActive') {
    const room = await getRoomById(Number(input?.roomId));
    if (!room || room.groupId !== group.id) throw new EndpointError('Room not found', { code: 'NOT_FOUND' });
    await updateRoom(room.id, { isActive: !room.isActive });
  } else if (action === 'reorderRoom') {
    const dir = Number(input?.direction) < 0 ? -1 : 1;
    await reorderRoom(group.id, Number(input?.roomId), dir);
  } else if (action === 'deleteRoom') {
    const ok = await deleteRoom(group.id, Number(input?.roomId));
    if (!ok) throw new EndpointError('Room not found', { code: 'NOT_FOUND' });
  } else if (action === 'addSection') {
    const name = String(input?.name || '').trim().slice(0, 80);
    if (!name) throw new EndpointError('Section name is required', { code: 'INVALID_INPUT' });
    const roomId = input?.roomId != null ? Number(input.roomId) : null;
    if (roomId != null) {
      const room = await getRoomById(roomId);
      if (!room || room.groupId !== group.id) throw new EndpointError('Room not found', { code: 'NOT_FOUND' });
    }
    await createSection(group.id, { roomId, name });
  } else if (action === 'renameSection') {
    const sec = await getSectionById(Number(input?.sectionId));
    if (!sec || sec.groupId !== group.id) throw new EndpointError('Section not found', { code: 'NOT_FOUND' });
    const name = String(input?.name || '').trim().slice(0, 80);
    if (!name) throw new EndpointError('Section name is required', { code: 'INVALID_INPUT' });
    await updateSection(sec.id, { name });
  } else if (action === 'toggleSectionActive') {
    const sec = await getSectionById(Number(input?.sectionId));
    if (!sec || sec.groupId !== group.id) throw new EndpointError('Section not found', { code: 'NOT_FOUND' });
    await updateSection(sec.id, { isActive: !sec.isActive });
  } else if (action === 'reorderSection') {
    const dir = Number(input?.direction) < 0 ? -1 : 1;
    await reorderSection(group.id, Number(input?.sectionId), dir);
  } else if (action === 'deleteSection') {
    const ok = await deleteSection(group.id, Number(input?.sectionId));
    if (!ok) throw new EndpointError('Section not found', { code: 'NOT_FOUND' });
  } else if (action === 'updateRotation') {
    const patch = {};
    if (['shift', 'smart_random', 'auto_balance'].includes(input?.rotationMode)) {
      patch.rotationMode = input.rotationMode;
    }
    if (input?.shiftStep !== undefined) {
      const step = Math.round(Number(input.shiftStep));
      if (!Number.isFinite(step) || step < 1 || step > 10) {
        throw new EndpointError('Shift step must be between 1 and 10', { code: 'INVALID_INPUT' });
      }
      patch.shiftStep = step;
    }
    if (input?.resetOffset) {
      patch.rotationOffset = 0;
    }
    if (Object.keys(patch).length > 0) {
      group = await updateGroup(group.id, patch);
    }
  } else if (action === 'updateCadence') {
    const patch = {};
    if (['manual', 'weekly', 'biweekly', 'every_n_days'].includes(input?.cadenceType)) {
      patch.cadenceType = input.cadenceType;
    }
    if (input?.scheduleDow !== undefined) {
      const dow = Math.round(Number(input.scheduleDow));
      if (!Number.isFinite(dow) || dow < 0 || dow > 6) {
        throw new EndpointError('Day of week must be 0–6', { code: 'INVALID_INPUT' });
      }
      patch.scheduleDow = dow;
    }
    if (input?.scheduleHour !== undefined) {
      const hour = Math.round(Number(input.scheduleHour));
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) {
        throw new EndpointError('Hour must be 0–23', { code: 'INVALID_INPUT' });
      }
      patch.scheduleHour = hour;
    }
    if (input?.cadenceDays !== undefined) {
      const days = Math.round(Number(input.cadenceDays));
      if (!Number.isFinite(days) || days < 1 || days > 90) {
        throw new EndpointError('Interval days must be 1–90', { code: 'INVALID_INPUT' });
      }
      patch.cadenceDays = days;
    }
    if (input?.timezone !== undefined) {
      const tz = String(input.timezone).trim();
      if (!isValidTimeZone(tz)) {
        throw new EndpointError(`Invalid IANA timezone: ${tz}`, { code: 'INVALID_TIMEZONE' });
      }
      patch.timezone = tz;
    }
    if (['next_schedule', 'fixed_hours'].includes(input?.deadlineMode)) {
      patch.deadlineMode = input.deadlineMode;
    }
    if (input?.deadlineHours !== undefined) {
      const dl = Math.round(Number(input.deadlineHours));
      if (!Number.isFinite(dl) || dl < 12 || dl > 336) {
        throw new EndpointError('Deadline hours must be 12–336', { code: 'INVALID_INPUT' });
      }
      patch.deadlineHours = dl;
    }
    if (input?.reminderBeforeHours !== undefined) {
      const rem = Math.round(Number(input.reminderBeforeHours));
      if (!Number.isFinite(rem) || rem < 0 || rem > 168) {
        throw new EndpointError('Reminder hours must be 0–168', { code: 'INVALID_INPUT' });
      }
      patch.reminderBeforeHours = rem;
    }
    if (typeof input?.overduePingEnabled === 'boolean') {
      patch.overduePingEnabled = input.overduePingEnabled;
    }
    const draft = { ...group, ...patch };
    patch.nextRunAt = computeNextRunAt(draft, nowUnix());
    group = await updateGroup(group.id, patch);
  } else if (action === 'addSpecial') {
    const title = String(input?.title || '').trim().slice(0, 120);
    if (!title) throw new EndpointError('Special cleaning title is required', { code: 'INVALID_INPUT' });
    const attachSectionId = input?.attachSectionId ? Number(input.attachSectionId) : null;
    if (attachSectionId != null) {
      const sec = await getSectionById(attachSectionId);
      if (!sec || sec.groupId !== group.id) throw new EndpointError('Section not found', { code: 'NOT_FOUND' });
    }
    const repeatEveryCycles = input?.repeatEveryCycles ? Math.round(Number(input.repeatEveryCycles)) : null;
    if (repeatEveryCycles !== null && (!Number.isFinite(repeatEveryCycles) || repeatEveryCycles < 1 || repeatEveryCycles > 52)) {
      throw new EndpointError('Repeat cycles must be 1–52', { code: 'INVALID_INPUT' });
    }
    const pinnedResidentId = input?.pinnedResidentId ? Number(input.pinnedResidentId) : null;
    if (pinnedResidentId != null) {
      const res = await getResidentById(pinnedResidentId);
      if (!res || res.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
    }
    await createSpecialCleaning(group.id, {
      title,
      attachSectionId,
      repeatEveryCycles,
      pinnedResidentId,
      peopleNeeded: 1,
    });
  } else if (action === 'deleteSpecial') {
    await deleteSpecialCleaning(group.id, Number(input?.specialId));
  } else if (action === 'updatePurchaseSettings') {
    const patch = {};
    if (input?.treasurerResidentId !== undefined) {
      if (input.treasurerResidentId === null || input.treasurerResidentId === '' || input.treasurerResidentId === 0) {
        patch.treasurerResidentId = null;
      } else {
        const res = await getResidentById(Number(input.treasurerResidentId));
        if (!res || res.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
        patch.treasurerResidentId = res.id;
      }
    }
    if (input?.currency !== undefined) {
      const currency = String(input.currency).trim().toUpperCase().slice(0, 8);
      if (!currency) throw new EndpointError('Currency cannot be empty', { code: 'INVALID_INPUT' });
      patch.currency = currency;
    }
    if (typeof input?.allowResidentPurchases === 'boolean') {
      patch.allowResidentPurchases = input.allowResidentPurchases;
    }
    if (Object.keys(patch).length > 0) {
      group = await updateGroup(group.id, patch);
    }
  } else if (action === 'addPurchaseRule') {
    const itemName = String(input?.itemName || '').trim().slice(0, 120);
    if (!itemName) throw new EndpointError('Item name is required', { code: 'INVALID_INPUT' });
    const interval = Math.round(Number(input?.cadenceInterval));
    if (!Number.isFinite(interval) || interval < 1 || interval > 365) {
      throw new EndpointError('Interval days must be 1–365', { code: 'INVALID_INPUT' });
    }
    const assignMode = ['auto_rotate', 'pinned', 'open'].includes(input?.assignMode)
      ? input.assignMode
      : 'auto_rotate';
    let pinnedResidentId = null;
    if (assignMode === 'pinned') {
      const res = await getResidentById(Number(input?.pinnedResidentId));
      if (!res || res.groupId !== group.id) throw new EndpointError('Resident not found', { code: 'NOT_FOUND' });
      pinnedResidentId = res.id;
    }
    await createPurchaseRule(group.id, {
      itemName,
      notes: input?.notes ? String(input.notes).trim().slice(0, 300) : null,
      assignMode,
      pinnedResidentId,
      cadenceType: 'every_n_days',
      cadenceInterval: interval,
      nextDueAt: nowUnix() + interval * 86400,
    });
  } else if (action === 'deletePurchaseRule') {
    await deletePurchaseRule(group.id, Number(input?.ruleId));
  } else {
    throw new EndpointError(`Unknown admin action: ${action}`, { code: 'UNKNOWN_ACTION' });
  }

  return {
    ok: true,
    data: await buildGroupPayload(group, user, isAdmin, resident),
  };
}
