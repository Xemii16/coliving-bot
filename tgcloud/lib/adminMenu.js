import { api, kv } from 'sdk';
import { t, dayName, cadenceLabel } from './i18n.js';
import { COMMON_TIMEZONES, isValidTimeZone, computeNextRunAt, formatDateTime } from './time.js';
import { isGroupAdmin, getManagedGroupsForUser } from './auth.js';
import {
  nowUnix,
  getGroupById,
  getGroupByChatId,
  updateGroup,
  listResidents,
  listActiveResidents,
  getResidentById,
  getResidentsMap,
  addManualResident,
  updateResident,
  toggleResidentStatus,
  reorderResident,
  removeResident,
  listRooms,
  getRoomById,
  createRoom,
  updateRoom,
  reorderRoom,
  deleteRoom,
  listSections,
  listSectionsByRoom,
  listActiveSectionsWithRooms,
  getSectionById,
  createSection,
  updateSection,
  reorderSection,
  deleteSection,
  listSpecialCleanings,
  createSpecialCleaning,
  deleteSpecialCleaning,
  getActiveCycle,
  getAssignmentById,
  listPurchaseRules,
  createPurchaseRule,
  deletePurchaseRule,
  listPurchases,
  listUnpaidReimbursements,
  getPurchaseById,
  updatePurchase,
  getGroupStats,
} from './dbHelpers.js';
import {
  escHtml,
  formatResidentLabel,
  safeAnswerCallback,
  sendOrEditMessage,
  sendGroupMessageWithMigration,
  renderStatsMessage,
} from './formatters.js';
import { previewNextSchedule, generateAndPostSchedule, refreshScheduleMessage } from './scheduleEngine.js';
import { buildAdminCheckoffMessage, cycleAssignmentAdminStatus } from './groupActions.js';
import { createAndPostPurchase } from './purchaseEngine.js';
import { buildMiniAppUrl } from './miniApp.js';

const DM_STATE_TTL_SEC = 1800;
const PRESET_CURRENCIES = ['UAH', 'EUR', 'USD', 'PLN'];

const ROTATION_SHORT = { s: 'shift', sr: 'smart_random', ab: 'auto_balance' };
const CADENCE_SHORT = { m: 'manual', w: 'weekly', b: 'biweekly', n: 'every_n_days' };

export function dmStateKey(tgUserId) {
  return `dm_state:${tgUserId}`;
}

export async function openGroupPickerInDm(tgUserId) {
  const managed = await getManagedGroupsForUser(tgUserId);
  if (managed.length === 0) {
    await api.sendMessage({
      chat_id: tgUserId,
      text: t('en', 'no_managed_groups'),
      parse_mode: 'HTML',
    });
    return;
  }
  if (managed.length === 1) {
    await renderDashboard(tgUserId, managed[0], null);
    return;
  }
  const keyboard = managed.map((g) => [
    { text: `⚙️ ${g.title}`, callback_data: `a:h:${g.id}` },
  ]);
  await api.sendMessage({
    chat_id: tgUserId,
    text: t('en', 'pick_group'),
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: keyboard },
  });
}

export async function openAdminPanelInDm(tgUserId, chatIdOrGroupId, { byChatId = false, messageId = null } = {}) {
  const group = byChatId
    ? await getGroupByChatId(chatIdOrGroupId)
    : await getGroupById(chatIdOrGroupId);

  if (!group) {
    await api.sendMessage({
      chat_id: tgUserId,
      text: t('en', 'group_not_found'),
      parse_mode: 'HTML',
    });
    return;
  }

  if (!(await isGroupAdmin(group, tgUserId))) {
    await api.sendMessage({
      chat_id: tgUserId,
      text: t(group.lang, 'not_admin'),
      parse_mode: 'HTML',
    });
    return;
  }

  await renderDashboard(tgUserId, group, messageId);
}

async function renderDashboard(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const activeRes = await listActiveResidents(group.id);
  const activeRooms = await listRooms(group.id, true);
  const activeSec = await listActiveSectionsWithRooms(group.id);
  const specials = await listSpecialCleanings(group.id, true);
  const pendingPurchases = await listPurchases(group.id, 'pending');
  const unpaid = await listUnpaidReimbursements(group.id);

  const text = t(lang, 'adm_title', {
    title: escHtml(group.title),
    residents: activeRes.length,
    rooms: activeRooms.length,
    sections: activeSec.length,
    rotation: t(lang, `mode_${group.rotationMode}`),
    cadence: cadenceLabel(group),
    nextRun: group.nextRunAt ? formatDateTime(group.nextRunAt, group.timezone, lang) : '—',
    specials: specials.length,
    purchases: pendingPurchases.length,
    unpaid: unpaid.length,
  });

  const keyboard = [
    [
      { text: t(lang, 'open_mini_app_btn'), web_app: { url: buildMiniAppUrl({ groupId: group.id, tab: 'admin' }) } },
    ],
    [
      { text: t(lang, 'adm_btn_residents'), callback_data: `a:r:${group.id}` },
      { text: t(lang, 'adm_btn_sections'), callback_data: `a:s:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_btn_rotation'), callback_data: `a:o:${group.id}` },
      { text: t(lang, 'adm_btn_cadence'), callback_data: `a:c:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_btn_specials'), callback_data: `a:q:${group.id}` },
      { text: t(lang, 'adm_btn_purchases'), callback_data: `a:p:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_btn_verify'), callback_data: `a:v:${group.id}` },
      { text: t(lang, 'adm_btn_lang'), callback_data: `a:l:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_btn_preview'), callback_data: `a:pv:${group.id}` },
      { text: t(lang, 'adm_btn_generate'), callback_data: `a:gn:${group.id}` },
    ],
  ];

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

function backRow(lang, targetCallback) {
  return [{ text: t(lang, 'back'), callback_data: targetCallback }];
}

function cancelRow(lang, groupId, targetCallback) {
  return [{ text: t(lang, 'cancel'), callback_data: targetCallback || `a:x:${groupId}` }];
}

export async function handleAdminCallback(cb, parts) {
  const action = parts[1];
  const groupId = Number(parts[2]);
  const userId = cb.from.id;
  const chatId = cb.message?.chat?.id;
  const messageId = cb.message?.message_id;

  const group = await getGroupById(groupId);
  if (!group) return safeAnswerCallback(cb.id, 'Group not found', true);

  if (!(await isGroupAdmin(group, userId))) {
    return safeAnswerCallback(cb.id, t(group.lang, 'not_admin'), true);
  }

  const lang = group.lang || 'en';

  // Cancel wizard
  if (action === 'x') {
    await kv.delete(dmStateKey(userId));
    await safeAnswerCallback(cb.id, t(lang, 'cancelled'), false);
    await renderDashboard(chatId, group, messageId);
    return;
  }

  // Home dashboard
  if (action === 'h') {
    await kv.delete(dmStateKey(userId));
    await safeAnswerCallback(cb.id);
    await renderDashboard(chatId, group, messageId);
    return;
  }

  // Language toggle
  if (action === 'l') {
    const nextLang = lang === 'uk' ? 'en' : 'uk';
    const updated = await updateGroup(group.id, { lang: nextLang });
    await safeAnswerCallback(cb.id, nextLang === 'uk' ? 'Українська' : 'English', false);
    await renderDashboard(chatId, updated, messageId);
    return;
  }

  // Preview next schedule
  if (action === 'pv') {
    const res = await previewNextSchedule(group.id);
    await safeAnswerCallback(cb.id);
    const text = res.error === 'NO_RESIDENTS'
      ? t(lang, 'schedule_no_residents')
      : res.error === 'NO_SECTIONS'
        ? t(lang, 'schedule_no_sections')
        : res.text;
    await sendOrEditMessage(chatId, messageId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: t(lang, 'adm_btn_generate'), callback_data: `a:gn:${group.id}` }],
          backRow(lang, `a:h:${group.id}`),
        ],
      },
    });
    return;
  }

  // Generate & Post schedule
  if (action === 'gn') {
    const res = await generateAndPostSchedule(group.id);
    if (res.error === 'NO_RESIDENTS') {
      return safeAnswerCallback(cb.id, t(lang, 'schedule_no_residents'), true);
    }
    if (res.error === 'NO_SECTIONS') {
      return safeAnswerCallback(cb.id, t(lang, 'schedule_no_sections'), true);
    }
    await safeAnswerCallback(cb.id, t(lang, 'done'), false);
    await sendOrEditMessage(
      chatId,
      messageId,
      t(lang, 'adm_generated_ok', { title: escHtml(group.title) }),
      { reply_markup: { inline_keyboard: [backRow(lang, `a:h:${group.id}`)] } },
    );
    return;
  }

  // ---------- Residents ----------
  if (action === 'r') {
    await safeAnswerCallback(cb.id);
    await renderResidentsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'rdt') {
    await safeAnswerCallback(cb.id);
    await renderResidentDetail(chatId, group, Number(parts[3]), messageId);
    return;
  }
  if (action === 'rt') {
    await toggleResidentStatus(Number(parts[3]));
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderResidentDetail(chatId, group, Number(parts[3]), messageId);
    return;
  }
  if (action === 'ra') {
    await updateResident(Number(parts[3]), { status: 'active' });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderResidentDetail(chatId, group, Number(parts[3]), messageId);
    return;
  }
  if (action === 'ru' || action === 'rd') {
    await reorderResident(group.id, Number(parts[3]), action === 'ru' ? -1 : 1);
    await safeAnswerCallback(cb.id);
    await renderResidentsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'rb') {
    const r = await getResidentById(Number(parts[3]));
    if (r) {
      await updateResident(r.id, { isBotAdmin: !r.isBotAdmin });
    }
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderResidentDetail(chatId, group, Number(parts[3]), messageId);
    return;
  }
  if (action === 'rx') {
    await removeResident(group.id, Number(parts[3]));
    await safeAnswerCallback(cb.id, t(lang, 'deleted'), false);
    await renderResidentsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'rn') {
    await kv.set(dmStateKey(userId), { step: 'res_add_name', groupId: group.id }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_res_name'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:r:${group.id}`)] },
    });
    return;
  }
  if (action === 'rnum') {
    const rid = Number(parts[3]);
    const r = await getResidentById(rid);
    if (!r || r.groupId !== group.id) {
      return renderResidentsMenu(chatId, group, messageId);
    }
    await kv.set(
      dmStateKey(userId),
      { step: 'res_set_number', groupId: group.id, residentId: rid },
      { ttl: DM_STATE_TTL_SEC },
    );
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(
      chatId,
      messageId,
      t(lang, 'adm_wiz_res_number', { name: escHtml(formatResidentLabel(r)) }),
      { reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:rdt:${group.id}:${rid}`)] } },
    );
    return;
  }
  if (action === 'rj') {
    await sendGroupMessageWithMigration(group, t(lang, 'welcome_group'), {
      reply_markup: {
        inline_keyboard: [[
          { text: t(lang, 'join_roster_btn'), callback_data: `g:jn:${group.id}` },
        ]],
      },
    });
    await safeAnswerCallback(cb.id, t(lang, 'adm_res_join_posted'), false);
    return;
  }

  // ---------- Rooms & Sections (Room -> 1-person Sections, no checklists) ----------
  if (action === 's') {
    await safeAnswerCallback(cb.id);
    await renderRoomsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'rmn') {
    await kv.set(dmStateKey(userId), { step: 'room_add_name', groupId: group.id }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_room_name'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:s:${group.id}`)] },
    });
    return;
  }
  if (action === 'rmd') {
    await safeAnswerCallback(cb.id);
    await renderRoomDetail(chatId, group, Number(parts[3]), messageId);
    return;
  }
  if (action === 'rmr') {
    const rid = Number(parts[3]);
    await kv.set(dmStateKey(userId), { step: 'room_rename', groupId: group.id, roomId: rid }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_room_name'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:rmd:${group.id}:${rid}`)] },
    });
    return;
  }
  if (action === 'rma') {
    const rid = Number(parts[3]);
    const room = await getRoomById(rid);
    if (room) await updateRoom(rid, { isActive: !room.isActive });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderRoomDetail(chatId, group, rid, messageId);
    return;
  }
  if (action === 'rmu' || action === 'rmv') {
    await reorderRoom(group.id, Number(parts[3]), action === 'rmu' ? -1 : 1);
    await safeAnswerCallback(cb.id);
    await renderRoomsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'rmx') {
    await deleteRoom(group.id, Number(parts[3]));
    await safeAnswerCallback(cb.id, t(lang, 'deleted'), false);
    await renderRoomsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'sd') {
    await safeAnswerCallback(cb.id);
    await renderSectionDetail(chatId, group, Number(parts[3]), messageId);
    return;
  }
  if (action === 'sn') {
    const roomId = Number(parts[3]) || null;
    await kv.set(
      dmStateKey(userId),
      { step: 'sec_add_name', groupId: group.id, roomId },
      { ttl: DM_STATE_TTL_SEC },
    );
    await safeAnswerCallback(cb.id);
    const backTarget = roomId ? `a:rmd:${group.id}:${roomId}` : `a:s:${group.id}`;
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_sec_name'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, backTarget)] },
    });
    return;
  }
  if (action === 'sr') {
    const sid = Number(parts[3]);
    await kv.set(dmStateKey(userId), { step: 'sec_rename', groupId: group.id, sectionId: sid }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_sec_name'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:sd:${group.id}:${sid}`)] },
    });
    return;
  }
  if (action === 'su' || action === 'sv') {
    const sid = Number(parts[3]);
    const sec = await getSectionById(sid);
    await reorderSection(group.id, sid, action === 'su' ? -1 : 1);
    await safeAnswerCallback(cb.id);
    if (sec?.roomId != null) {
      await renderRoomDetail(chatId, group, sec.roomId, messageId);
    } else {
      await renderRoomsMenu(chatId, group, messageId);
    }
    return;
  }
  if (action === 'sa') {
    const sid = Number(parts[3]);
    const sec = await getSectionById(sid);
    if (sec) await updateSection(sid, { isActive: !sec.isActive });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderSectionDetail(chatId, group, sid, messageId);
    return;
  }
  if (action === 'sx') {
    const sid = Number(parts[3]);
    const sec = await getSectionById(sid);
    await deleteSection(group.id, sid);
    await safeAnswerCallback(cb.id, t(lang, 'deleted'), false);
    if (sec?.roomId != null) {
      await renderRoomDetail(chatId, group, sec.roomId, messageId);
    } else {
      await renderRoomsMenu(chatId, group, messageId);
    }
    return;
  }

  // ---------- Rotation ----------
  if (action === 'o') {
    await safeAnswerCallback(cb.id);
    await renderRotationMenu(chatId, group, messageId);
    return;
  }
  if (action === 'om') {
    const mode = ROTATION_SHORT[parts[3]] || 'auto_balance';
    const updated = await updateGroup(group.id, { rotationMode: mode });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderRotationMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'os') {
    const delta = parts[3] === 'p' ? 1 : -1;
    const nextStep = Math.max(1, Math.min(10, group.shiftStep + delta));
    const updated = await updateGroup(group.id, { shiftStep: nextStep });
    await safeAnswerCallback(cb.id, `${nextStep}`, false);
    await renderRotationMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'or') {
    const updated = await updateGroup(group.id, { rotationOffset: 0 });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderRotationMenu(chatId, updated, messageId);
    return;
  }

  // ---------- Cadence ----------
  if (action === 'c') {
    await safeAnswerCallback(cb.id);
    await renderCadenceMenu(chatId, group, messageId);
    return;
  }
  if (action === 'ct') {
    const nextType = CADENCE_SHORT[parts[3]] || 'manual';
    const draft = { ...group, cadenceType: nextType };
    const nextRunAt = computeNextRunAt(draft, nowUnix());
    const updated = await updateGroup(group.id, { cadenceType: nextType, nextRunAt });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'cd') {
    const nextDow = (group.scheduleDow + 1) % 7;
    const draft = { ...group, scheduleDow: nextDow };
    const nextRunAt = computeNextRunAt(draft, nowUnix());
    const updated = await updateGroup(group.id, { scheduleDow: nextDow, nextRunAt });
    await safeAnswerCallback(cb.id, dayName(lang, nextDow), false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'ch') {
    const delta = parts[3] === 'p' ? 1 : -1;
    const nextHour = (group.scheduleHour + delta + 24) % 24;
    const draft = { ...group, scheduleHour: nextHour };
    const nextRunAt = computeNextRunAt(draft, nowUnix());
    const updated = await updateGroup(group.id, { scheduleHour: nextHour, nextRunAt });
    await safeAnswerCallback(cb.id, `${nextHour}:00`, false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'cn') {
    const delta = parts[3] === 'p' ? 1 : -1;
    const nextDays = Math.max(1, Math.min(90, group.cadenceDays + delta));
    const draft = { ...group, cadenceDays: nextDays };
    const nextRunAt = computeNextRunAt(draft, nowUnix());
    const updated = await updateGroup(group.id, { cadenceDays: nextDays, nextRunAt });
    await safeAnswerCallback(cb.id, `${nextDays}`, false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'dlm') {
    const nextMode = (group.deadlineMode || 'next_schedule') === 'next_schedule'
      ? 'fixed_hours'
      : 'next_schedule';
    const updated = await updateGroup(group.id, { deadlineMode: nextMode });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'dl') {
    const delta = parts[3] === 'p' ? 12 : -12;
    const nextDl = Math.max(12, Math.min(336, group.deadlineHours + delta));
    const updated = await updateGroup(group.id, { deadlineHours: nextDl });
    await safeAnswerCallback(cb.id, `${nextDl}h`, false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'rm') {
    const delta = parts[3] === 'p' ? 4 : -4;
    const nextRem = Math.max(0, Math.min(168, group.reminderBeforeHours + delta));
    const updated = await updateGroup(group.id, { reminderBeforeHours: nextRem });
    await safeAnswerCallback(cb.id, `${nextRem}h`, false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'ov') {
    const updated = await updateGroup(group.id, { overduePingEnabled: !group.overduePingEnabled });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'cz') {
    await safeAnswerCallback(cb.id);
    const keyboard = COMMON_TIMEZONES.map((tz, i) => [
      { text: tz === group.timezone ? `✅ ${tz}` : tz, callback_data: `a:czs:${group.id}:${i}` },
    ]);
    keyboard.push([{ text: t(lang, 'adm_cad_tz_custom'), callback_data: `a:czc:${group.id}` }]);
    keyboard.push(backRow(lang, `a:c:${group.id}`));
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_cad_tz_title'), {
      reply_markup: { inline_keyboard: keyboard },
    });
    return;
  }
  if (action === 'czs') {
    const tz = COMMON_TIMEZONES[Number(parts[3])] || 'UTC';
    const draft = { ...group, timezone: tz };
    const nextRunAt = computeNextRunAt(draft, nowUnix());
    const updated = await updateGroup(group.id, { timezone: tz, nextRunAt });
    await safeAnswerCallback(cb.id, tz, false);
    await renderCadenceMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'czc') {
    await kv.set(dmStateKey(userId), { step: 'tz_custom', groupId: group.id }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_tz'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:c:${group.id}`)] },
    });
    return;
  }

  // ---------- Special Cleanings ----------
  if (action === 'q') {
    await safeAnswerCallback(cb.id);
    await renderSpecialsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'qn') {
    await kv.set(dmStateKey(userId), { step: 'sp_add_title', groupId: group.id }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_sp_title'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:q:${group.id}`)] },
    });
    return;
  }
  if (action === 'qa') {
    const state = await kv.get(dmStateKey(userId));
    if (!state || state.groupId !== group.id) {
      return safeAnswerCallback(cb.id, 'Session expired', true);
    }
    const secId = Number(parts[3]) || null;
    state.attachSectionId = secId;
    state.step = 'sp_pick_repeat';
    await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_sp_repeat', { title: escHtml(state.title) }), {
      reply_markup: {
        inline_keyboard: [
          [{ text: t(lang, 'adm_sp_oneoff'), callback_data: `a:qr:${group.id}:0` }],
          [
            { text: 'Every 2', callback_data: `a:qr:${group.id}:2` },
            { text: 'Every 4', callback_data: `a:qr:${group.id}:4` },
          ],
          [{ text: t(lang, 'adm_wiz_sp_repeat_custom'), callback_data: `a:qr:${group.id}:c` }],
          cancelRow(lang, group.id, `a:q:${group.id}`),
        ],
      },
    });
    return;
  }
  if (action === 'qr') {
    const state = await kv.get(dmStateKey(userId));
    if (!state || state.groupId !== group.id) {
      return safeAnswerCallback(cb.id, 'Session expired', true);
    }
    if (parts[3] === 'c') {
      state.step = 'sp_repeat_num';
      await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
      await safeAnswerCallback(cb.id);
      await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_sp_repeat_num'), {
        reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:q:${group.id}`)] },
      });
      return;
    }
    const repeat = Number(parts[3]) || null;
    state.repeatEveryCycles = repeat;
    await safeAnswerCallback(cb.id);
    await renderSpecialAssigneePicker(chatId, group, userId, state, messageId);
    return;
  }
  if (action === 'qp') {
    const state = await kv.get(dmStateKey(userId));
    if (!state || state.groupId !== group.id) {
      return safeAnswerCallback(cb.id, 'Session expired', true);
    }
    const pinnedResidentId = Number(parts[3]) || null;
    await createSpecialCleaning(group.id, {
      title: state.title,
      attachSectionId: state.attachSectionId ?? null,
      repeatEveryCycles: state.repeatEveryCycles ?? null,
      pinnedResidentId,
      peopleNeeded: 1,
    });
    await kv.delete(dmStateKey(userId));
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderSpecialsMenu(chatId, group, messageId);
    return;
  }
  if (action === 'qx') {
    await deleteSpecialCleaning(group.id, Number(parts[3]));
    await safeAnswerCallback(cb.id, t(lang, 'deleted'), false);
    await renderSpecialsMenu(chatId, group, messageId);
    return;
  }

  // ---------- Purchases & Joint Fund ----------
  if (action === 'p') {
    await safeAnswerCallback(cb.id);
    await renderPurchasesMenu(chatId, group, messageId);
    return;
  }
  if (action === 'pn') {
    await kv.set(dmStateKey(userId), { step: 'pur_add_item', groupId: group.id }, { ttl: DM_STATE_TTL_SEC });
    await safeAnswerCallback(cb.id);
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_pur_item'), {
      reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:p:${group.id}`)] },
    });
    return;
  }
  if (action === 'ptm') {
    const state = await kv.get(dmStateKey(userId));
    if (!state || state.groupId !== group.id) {
      return safeAnswerCallback(cb.id, 'Session expired', true);
    }
    const timing = parts[3]; // n | d
    state.timing = timing;
    if (timing === 'd') {
      state.step = 'pur_interval_days';
      await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
      await safeAnswerCallback(cb.id);
      await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_pur_interval_days'), {
        reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:p:${group.id}`)] },
      });
      return;
    }
    await safeAnswerCallback(cb.id);
    await renderPurchaseAssigneePicker(chatId, group, userId, state, messageId);
    return;
  }
  if (action === 'pas') {
    const state = await kv.get(dmStateKey(userId));
    if (!state || state.groupId !== group.id) {
      return safeAnswerCallback(cb.id, 'Session expired', true);
    }
    const pick = parts[3];
    let assignMode = 'auto_rotate';
    let pinnedResidentId = null;
    if (pick === 'o') {
      assignMode = 'open';
    } else if (pick !== 'a') {
      assignMode = 'pinned';
      pinnedResidentId = Number(pick) || null;
    }

    let feedbackKey = 'adm_pur_added_now';
    if (state.timing === 'n') {
      await createAndPostPurchase(group, {
        itemName: state.itemName,
        assignMode,
        pinnedResidentId,
        createdByTgId: userId,
      });
      feedbackKey = 'adm_pur_added_now';
    } else if (state.timing === 'd') {
      const interval = state.interval || 14;
      await createPurchaseRule(group.id, {
        itemName: state.itemName,
        assignMode,
        pinnedResidentId,
        cadenceType: 'every_n_days',
        cadenceInterval: interval,
        nextDueAt: nowUnix() + interval * 86400,
      });
      feedbackKey = 'adm_pur_added_rule';
    }

    await kv.delete(dmStateKey(userId));
    await safeAnswerCallback(cb.id, t(lang, feedbackKey), false);
    await renderPurchasesMenu(chatId, group, messageId);
    return;
  }
  if (action === 'pl') {
    await safeAnswerCallback(cb.id);
    await renderPendingPurchasesMenu(chatId, group, messageId);
    return;
  }
  if (action === 'ppd') {
    const pid = Number(parts[3]);
    const p = await getPurchaseById(pid);
    if (p && p.groupId === group.id) {
      await updatePurchase(pid, { reimburseStatus: 'compensated', reimbursePaidAt: nowUnix() });
    }
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderPendingPurchasesMenu(chatId, group, messageId);
    return;
  }
  if (action === 'pr') {
    await safeAnswerCallback(cb.id);
    await renderPurchaseRulesMenu(chatId, group, messageId);
    return;
  }
  if (action === 'prx') {
    await deletePurchaseRule(group.id, Number(parts[3]));
    await safeAnswerCallback(cb.id, t(lang, 'deleted'), false);
    await renderPurchaseRulesMenu(chatId, group, messageId);
    return;
  }
  if (action === 'pt') {
    await safeAnswerCallback(cb.id);
    const active = await listActiveResidents(group.id);
    const keyboard = active.map((r) => [
      {
        text: (r.id === group.treasurerResidentId ? `✅ ${formatResidentLabel(r)}` : formatResidentLabel(r)).slice(0, 60),
        callback_data: `a:pts:${group.id}:${r.id}`,
      },
    ]);
    keyboard.push([
      {
        text: !group.treasurerResidentId ? `✅ ${t(lang, 'adm_pur_treasurer_none')}` : t(lang, 'adm_pur_treasurer_none'),
        callback_data: `a:pts:${group.id}:0`,
      },
    ]);
    keyboard.push(backRow(lang, `a:p:${group.id}`));
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_pur_treasurer_title'), {
      reply_markup: { inline_keyboard: keyboard },
    });
    return;
  }
  if (action === 'pts') {
    const tid = Number(parts[3]) || null;
    const updated = await updateGroup(group.id, { treasurerResidentId: tid });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderPurchasesMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'pc') {
    await safeAnswerCallback(cb.id);
    const keyboard = [
      PRESET_CURRENCIES.map((c) => ({
        text: c === group.currency ? `✅ ${c}` : c,
        callback_data: `a:pcs:${group.id}:${c}`,
      })),
      [{ text: t(lang, 'adm_pur_currency_custom'), callback_data: `a:pcs:${group.id}:c` }],
      backRow(lang, `a:p:${group.id}`),
    ];
    await sendOrEditMessage(chatId, messageId, t(lang, 'adm_pur_currency_title'), {
      reply_markup: { inline_keyboard: keyboard },
    });
    return;
  }
  if (action === 'pcs') {
    if (parts[3] === 'c') {
      await kv.set(dmStateKey(userId), { step: 'pur_currency_custom', groupId: group.id }, { ttl: DM_STATE_TTL_SEC });
      await safeAnswerCallback(cb.id);
      await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_currency'), {
        reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:p:${group.id}`)] },
      });
      return;
    }
    const updated = await updateGroup(group.id, { currency: parts[3] });
    await safeAnswerCallback(cb.id, parts[3], false);
    await renderPurchasesMenu(chatId, updated, messageId);
    return;
  }
  if (action === 'pb') {
    const updated = await updateGroup(group.id, { allowResidentPurchases: !group.allowResidentPurchases });
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    await renderPurchasesMenu(chatId, updated, messageId);
    return;
  }

  // ---------- Verify & Check-off ----------
  if (action === 'v') {
    await safeAnswerCallback(cb.id);
    await renderVerifyMenu(chatId, group, messageId);
    return;
  }
  if (action === 'vc') {
    const cycle = await getActiveCycle(group.id);
    if (!cycle) return safeAnswerCallback(cb.id, t(lang, 'no_active_cycle'), true);
    await safeAnswerCallback(cb.id);
    const { text, replyMarkup } = await buildAdminCheckoffMessage(group, cycle);
    const rows = replyMarkup.inline_keyboard.map((row) =>
      row.map((btn) => ({
        text: btn.text,
        callback_data: btn.callback_data.replace('g:at:', `a:vt:${group.id}:`),
      })),
    );
    rows.push(backRow(lang, `a:v:${group.id}`));
    await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: rows } });
    return;
  }
  if (action === 'vt') {
    const asgnId = Number(parts[3]);
    const asgn = await getAssignmentById(asgnId);
    if (!asgn || asgn.groupId !== group.id) {
      return safeAnswerCallback(cb.id, 'Task not found', true);
    }
    await cycleAssignmentAdminStatus(asgn, userId);
    await refreshScheduleMessage(asgn.cycleId);
    await safeAnswerCallback(cb.id, t(lang, 'saved'), false);
    const cycle = await getActiveCycle(group.id);
    if (cycle) {
      const { text, replyMarkup } = await buildAdminCheckoffMessage(group, cycle);
      const rows = replyMarkup.inline_keyboard.map((row) =>
        row.map((btn) => ({
          text: btn.text,
          callback_data: btn.callback_data.replace('g:at:', `a:vt:${group.id}:`),
        })),
      );
      rows.push(backRow(lang, `a:v:${group.id}`));
      await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: rows } });
    }
    return;
  }
  if (action === 'vs') {
    await safeAnswerCallback(cb.id);
    const stats = await getGroupStats(group.id);
    await sendOrEditMessage(chatId, messageId, renderStatsMessage(group, stats), {
      reply_markup: { inline_keyboard: [backRow(lang, `a:v:${group.id}`)] },
    });
    return;
  }

  return safeAnswerCallback(cb.id);
}

// ---------- Sub-menu renderers ----------

async function renderResidentsMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const list = (await listResidents(group.id)).filter((r) => r.status !== 'removed');
  const lines = [t(lang, 'adm_res_title', { title: escHtml(group.title) })];
  if (list.length === 0) lines.push('', t(lang, 'adm_res_empty'));

  const keyboard = list.map((r) => {
    const icon = r.status === 'active' ? '🟢' : r.status === 'paused' ? '⏸' : '🆕';
    const crown = r.isBotAdmin ? ' 👑' : '';
    return [{ text: `${icon} ${formatResidentLabel(r)}${crown}`.slice(0, 60), callback_data: `a:rdt:${group.id}:${r.id}` }];
  });
  keyboard.push([
    { text: t(lang, 'adm_res_add'), callback_data: `a:rn:${group.id}` },
    { text: t(lang, 'adm_res_post_join'), callback_data: `a:rj:${group.id}` },
  ]);
  keyboard.push(backRow(lang, `a:h:${group.id}`));

  await sendOrEditMessage(chatId, messageId, lines.join('\n'), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderResidentDetail(chatId, group, residentId, messageId) {
  const lang = group.lang || 'en';
  const r = await getResidentById(residentId);
  if (!r || r.groupId !== group.id) {
    return renderResidentsMenu(chatId, group, messageId);
  }
  const tgLabel = r.tgUserId ? (r.username ? `@${r.username}` : `ID ${r.tgUserId}`) : 'Manual';
  const text = t(lang, 'adm_res_detail', {
    name: escHtml(r.displayName),
    id: r.id,
    status: t(lang, `status_${r.status}`),
    tg: escHtml(tgLabel),
    number: r.contactNumber ? escHtml(r.contactNumber) : t(lang, 'none'),
    botAdmin: r.isBotAdmin ? t(lang, 'yes') : t(lang, 'no'),
  });

  const keyboard = [];
  if (r.status === 'discovered') {
    keyboard.push([{ text: t(lang, 'adm_res_approve'), callback_data: `a:ra:${group.id}:${r.id}` }]);
  } else {
    keyboard.push([{ text: t(lang, 'adm_res_toggle_pause'), callback_data: `a:rt:${group.id}:${r.id}` }]);
  }
  keyboard.push([{ text: t(lang, 'adm_res_set_number'), callback_data: `a:rnum:${group.id}:${r.id}` }]);
  keyboard.push([
    { text: t(lang, 'adm_res_up'), callback_data: `a:ru:${group.id}:${r.id}` },
    { text: t(lang, 'adm_res_down'), callback_data: `a:rd:${group.id}:${r.id}` },
  ]);
  if (r.tgUserId) {
    keyboard.push([{ text: t(lang, 'adm_res_toggle_admin'), callback_data: `a:rb:${group.id}:${r.id}` }]);
  }
  keyboard.push([{ text: t(lang, 'adm_res_remove'), callback_data: `a:rx:${group.id}:${r.id}` }]);
  keyboard.push(backRow(lang, `a:r:${group.id}`));

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderRoomsMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const roomList = await listRooms(group.id, false);
  const allSecs = await listSections(group.id, false);
  const countByRoom = new Map();
  const orphanSecs = [];
  for (const s of allSecs) {
    if (s.roomId != null) {
      countByRoom.set(s.roomId, (countByRoom.get(s.roomId) || 0) + 1);
    } else {
      orphanSecs.push(s);
    }
  }

  const lines = [t(lang, 'adm_room_title', { title: escHtml(group.title) })];
  if (roomList.length === 0 && orphanSecs.length === 0) {
    lines.push('', t(lang, 'adm_room_empty'));
  }

  const keyboard = roomList.map((rm) => {
    const icon = rm.isActive ? '🟢' : '⚪';
    const cnt = countByRoom.get(rm.id) || 0;
    return [{ text: `${icon} ${rm.name} (${cnt})`.slice(0, 60), callback_data: `a:rmd:${group.id}:${rm.id}` }];
  });

  // Show any legacy ungrouped sections so they can still be managed
  for (const s of orphanSecs) {
    const icon = s.isActive ? '🟢' : '⚪';
    keyboard.push([{ text: `${icon} ${s.name}`.slice(0, 60), callback_data: `a:sd:${group.id}:${s.id}` }]);
  }

  keyboard.push([{ text: t(lang, 'adm_room_add'), callback_data: `a:rmn:${group.id}` }]);
  keyboard.push(backRow(lang, `a:h:${group.id}`));

  await sendOrEditMessage(chatId, messageId, lines.join('\n'), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderRoomDetail(chatId, group, roomId, messageId) {
  const lang = group.lang || 'en';
  const room = await getRoomById(roomId);
  if (!room || room.groupId !== group.id) {
    return renderRoomsMenu(chatId, group, messageId);
  }
  const secs = await listSectionsByRoom(roomId, false);
  const text = t(lang, 'adm_room_detail', {
    name: escHtml(room.name),
    active: room.isActive ? t(lang, 'yes') : t(lang, 'no'),
    count: secs.length,
  }) + (secs.length === 0 ? `\n\n${t(lang, 'adm_room_no_sections')}` : '');

  const keyboard = secs.map((s) => {
    const icon = s.isActive ? '🟢' : '⚪';
    return [{ text: `${icon} ${s.name}`.slice(0, 60), callback_data: `a:sd:${group.id}:${s.id}` }];
  });
  keyboard.push([{ text: t(lang, 'adm_sec_add'), callback_data: `a:sn:${group.id}:${room.id}` }]);
  keyboard.push([
    { text: t(lang, 'adm_room_rename'), callback_data: `a:rmr:${group.id}:${room.id}` },
    { text: t(lang, 'adm_sec_toggle'), callback_data: `a:rma:${group.id}:${room.id}` },
  ]);
  keyboard.push([
    { text: t(lang, 'adm_sec_up'), callback_data: `a:rmu:${group.id}:${room.id}` },
    { text: t(lang, 'adm_sec_down'), callback_data: `a:rmv:${group.id}:${room.id}` },
  ]);
  keyboard.push([{ text: t(lang, 'adm_room_delete'), callback_data: `a:rmx:${group.id}:${room.id}` }]);
  keyboard.push(backRow(lang, `a:s:${group.id}`));

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderSectionDetail(chatId, group, sectionId, messageId) {
  const lang = group.lang || 'en';
  const sec = await getSectionById(sectionId);
  if (!sec || sec.groupId !== group.id) {
    return renderRoomsMenu(chatId, group, messageId);
  }
  const parentRoom = sec.roomId != null ? await getRoomById(sec.roomId) : null;

  const text = t(lang, 'adm_sec_detail', {
    room: parentRoom ? escHtml(parentRoom.name) : t(lang, 'none'),
    name: escHtml(sec.name),
    active: sec.isActive ? t(lang, 'yes') : t(lang, 'no'),
  });

  const keyboard = [
    [
      { text: t(lang, 'adm_sec_rename'), callback_data: `a:sr:${group.id}:${sec.id}` },
      { text: t(lang, 'adm_sec_toggle'), callback_data: `a:sa:${group.id}:${sec.id}` },
    ],
    [
      { text: t(lang, 'adm_sec_up'), callback_data: `a:su:${group.id}:${sec.id}` },
      { text: t(lang, 'adm_sec_down'), callback_data: `a:sv:${group.id}:${sec.id}` },
    ],
    [{ text: t(lang, 'adm_sec_delete'), callback_data: `a:sx:${group.id}:${sec.id}` }],
    backRow(lang, sec.roomId != null ? `a:rmd:${group.id}:${sec.roomId}` : `a:s:${group.id}`),
  ];

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderRotationMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const text = t(lang, 'adm_rot_title', {
    mode: t(lang, `mode_${group.rotationMode}`),
    step: group.shiftStep,
    offset: group.rotationOffset,
  });

  const mark = (m) => (group.rotationMode === m ? '✅ ' : '');
  const keyboard = [
    [{ text: `${mark('shift')}${t(lang, 'mode_shift')}`, callback_data: `a:om:${group.id}:s` }],
    [{ text: `${mark('smart_random')}${t(lang, 'mode_smart_random')}`, callback_data: `a:om:${group.id}:sr` }],
    [{ text: `${mark('auto_balance')}${t(lang, 'mode_auto_balance')}`, callback_data: `a:om:${group.id}:ab` }],
    [
      { text: t(lang, 'adm_rot_step_minus'), callback_data: `a:os:${group.id}:m` },
      { text: t(lang, 'adm_rot_step_plus'), callback_data: `a:os:${group.id}:p` },
    ],
    [{ text: t(lang, 'adm_rot_reset_offset'), callback_data: `a:or:${group.id}` }],
    backRow(lang, `a:h:${group.id}`),
  ];

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderCadenceMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const deadlineMode = group.deadlineMode || 'next_schedule';
  const deadlineLabel =
    deadlineMode === 'next_schedule'
      ? group.cadenceType !== 'manual'
        ? t(lang, 'deadline_next_schedule')
        : t(lang, 'deadline_next_schedule_fallback', { hours: group.deadlineHours })
      : t(lang, 'deadline_fixed_hours', { hours: group.deadlineHours });

  const text = t(lang, 'adm_cad_title', {
    cadence: cadenceLabel(group),
    dow: dayName(lang, group.scheduleDow),
    hour: String(group.scheduleHour).padStart(2, '0'),
    tz: escHtml(group.timezone),
    nextRun: group.nextRunAt ? formatDateTime(group.nextRunAt, group.timezone, lang) : '—',
    deadline: deadlineLabel,
    reminder: group.reminderBeforeHours,
    overdue: group.overduePingEnabled ? t(lang, 'yes') : t(lang, 'no'),
  });

  const mark = (c) => (group.cadenceType === c ? '✅ ' : '');
  const keyboard = [
    [
      { text: `${mark('manual')}${t(lang, 'cadence_manual')}`, callback_data: `a:ct:${group.id}:m` },
      { text: `${mark('weekly')}${t(lang, 'cadence_weekly')}`, callback_data: `a:ct:${group.id}:w` },
    ],
    [
      { text: `${mark('biweekly')}${t(lang, 'cadence_biweekly')}`, callback_data: `a:ct:${group.id}:b` },
      { text: `${mark('every_n_days')}${t(lang, 'cadence_every_n_days', { days: group.cadenceDays })}`, callback_data: `a:ct:${group.id}:n` },
    ],
    [
      { text: `${t(lang, 'adm_cad_dow')}: ${dayName(lang, group.scheduleDow)}`, callback_data: `a:cd:${group.id}` },
      { text: t(lang, 'adm_cad_tz'), callback_data: `a:cz:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_cad_hour_minus'), callback_data: `a:ch:${group.id}:m` },
      { text: t(lang, 'adm_cad_hour_plus'), callback_data: `a:ch:${group.id}:p` },
    ],
    [
      { text: t(lang, 'adm_cad_days_minus'), callback_data: `a:cn:${group.id}:m` },
      { text: t(lang, 'adm_cad_days_plus'), callback_data: `a:cn:${group.id}:p` },
    ],
    [
      { text: `${t(lang, 'adm_cad_dl_mode')}: ${deadlineMode === 'next_schedule' ? t(lang, 'deadline_next_schedule') : `${group.deadlineHours}h`}`, callback_data: `a:dlm:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_cad_dl_minus'), callback_data: `a:dl:${group.id}:m` },
      { text: t(lang, 'adm_cad_dl_plus'), callback_data: `a:dl:${group.id}:p` },
    ],
    [
      { text: t(lang, 'adm_cad_rem_minus'), callback_data: `a:rm:${group.id}:m` },
      { text: t(lang, 'adm_cad_rem_plus'), callback_data: `a:rm:${group.id}:p` },
    ],
    [{ text: `${t(lang, 'adm_cad_overdue_toggle')}: ${group.overduePingEnabled ? 'ON' : 'OFF'}`, callback_data: `a:ov:${group.id}` }],
    backRow(lang, `a:h:${group.id}`),
  ];

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderSpecialsMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const list = await listSpecialCleanings(group.id, true);
  const secs = await listSections(group.id, false);
  const roomList = await listRooms(group.id, false);
  const roomById = new Map(roomList.map((r) => [r.id, r]));
  const secById = new Map(secs.map((s) => [s.id, s]));
  const resById = await getResidentsMap(group.id);

  const lines = [t(lang, 'adm_sp_title')];
  if (list.length === 0) lines.push('', t(lang, 'adm_sp_empty'));

  const keyboard = [];
  for (const sp of list) {
    let target = t(lang, 'adm_sp_standalone');
    if (sp.attachSectionId && secById.has(sp.attachSectionId)) {
      const sec = secById.get(sp.attachSectionId);
      const rm = sec.roomId != null ? roomById.get(sec.roomId) : null;
      const label = rm ? `${rm.name} — ${sec.name}` : sec.name;
      target = t(lang, 'adm_sp_attached', { name: label });
    }
    const rep = sp.repeatEveryCycles
      ? t(lang, 'adm_sp_repeat', { n: sp.repeatEveryCycles, due: sp.cyclesUntilDue })
      : t(lang, 'adm_sp_oneoff');
    const who = sp.pinnedResidentId && resById.has(sp.pinnedResidentId)
      ? t(lang, 'adm_sp_pinned', { name: formatResidentLabel(resById.get(sp.pinnedResidentId)) })
      : t(lang, 'adm_sp_auto');
    lines.push('', `• <b>${escHtml(sp.title)}</b>\n  ${escHtml(target)} · ${escHtml(rep)} · ${escHtml(who)}`);
    keyboard.push([{ text: `🗑 ${sp.title}`, callback_data: `a:qx:${group.id}:${sp.id}` }]);
  }

  keyboard.push([{ text: t(lang, 'adm_sp_add'), callback_data: `a:qn:${group.id}` }]);
  keyboard.push(backRow(lang, `a:h:${group.id}`));

  await sendOrEditMessage(chatId, messageId, lines.join('\n'), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderSpecialAssigneePicker(chatId, group, userId, state, messageId) {
  const lang = group.lang || 'en';
  state.step = 'sp_pick_assignee';
  await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
  const active = await listActiveResidents(group.id);
  const keyboard = [
    [{ text: `🔄 ${t(lang, 'adm_sp_auto')}`, callback_data: `a:qp:${group.id}:0` }],
    ...active.map((r) => [
      { text: `📌 ${formatResidentLabel(r)}`.slice(0, 60), callback_data: `a:qp:${group.id}:${r.id}` },
    ]),
    cancelRow(lang, group.id, `a:q:${group.id}`),
  ];
  await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_sp_assign', { title: escHtml(state.title) }), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderPurchasesMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const rules = await listPurchaseRules(group.id, true);
  const pending = await listPurchases(group.id, 'pending');
  const unpaid = await listUnpaidReimbursements(group.id);
  const treasurer = group.treasurerResidentId ? await getResidentById(group.treasurerResidentId) : null;

  const text = t(lang, 'adm_pur_title', {
    treasurer: treasurer ? escHtml(formatResidentLabel(treasurer)) : t(lang, 'none'),
    currency: escHtml(group.currency),
    allowBuy: group.allowResidentPurchases ? t(lang, 'yes') : t(lang, 'no'),
    rules: rules.length,
    pending: pending.length,
    unpaid: unpaid.length,
  });

  const keyboard = [
    [
      { text: t(lang, 'adm_pur_add'), callback_data: `a:pn:${group.id}` },
      { text: t(lang, 'adm_pur_list'), callback_data: `a:pl:${group.id}` },
    ],
    [
      { text: t(lang, 'adm_pur_rules'), callback_data: `a:pr:${group.id}` },
      { text: t(lang, 'adm_pur_treasurer'), callback_data: `a:pt:${group.id}` },
    ],
    [
      { text: `${t(lang, 'adm_pur_currency')}: ${group.currency}`, callback_data: `a:pc:${group.id}` },
      { text: `${t(lang, 'adm_pur_toggle_buy')}: ${group.allowResidentPurchases ? 'ON' : 'OFF'}`, callback_data: `a:pb:${group.id}` },
    ],
    backRow(lang, `a:h:${group.id}`),
  ];

  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

async function renderPurchaseAssigneePicker(chatId, group, userId, state, messageId) {
  const lang = group.lang || 'en';
  state.step = 'pur_pick_assign';
  await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
  const active = await listActiveResidents(group.id);
  const keyboard = [
    [
      { text: `🔄 ${t(lang, 'assign_auto_rotate')}`, callback_data: `a:pas:${group.id}:a` },
      { text: `🙋 ${t(lang, 'assign_open')}`, callback_data: `a:pas:${group.id}:o` },
    ],
    ...active.map((r) => [
      { text: `📌 ${formatResidentLabel(r)}`.slice(0, 60), callback_data: `a:pas:${group.id}:${r.id}` },
    ]),
    cancelRow(lang, group.id, `a:p:${group.id}`),
  ];
  await sendOrEditMessage(chatId, messageId, t(lang, 'adm_wiz_pur_assign', { item: escHtml(state.itemName) }), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderPendingPurchasesMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const pending = await listPurchases(group.id, 'pending');
  const unpaid = await listUnpaidReimbursements(group.id);
  const resById = await getResidentsMap(group.id);

  const lines = [t(lang, 'adm_pur_pending_title')];
  const keyboard = [];
  if (pending.length === 0 && unpaid.length === 0) {
    lines.push('', t(lang, 'adm_pur_pending_empty'));
  } else {
    for (const p of pending) {
      const who = p.assignedResidentId ? formatResidentLabel(resById.get(p.assignedResidentId), '?') : t(lang, 'assign_open');
      lines.push(`• 🛒 <b>${escHtml(p.itemName)}</b> — ${escHtml(who)}`);
    }
    if (unpaid.length > 0) {
      lines.push('', t(lang, 'purchase_unpaid_header'));
      for (const p of unpaid) {
        const buyer = formatResidentLabel(resById.get(p.boughtByResidentId ?? p.assignedResidentId), '?');
        lines.push(`• 💰 <b>${escHtml(p.itemName)}</b>: ${p.costAmount ?? '?'} ${escHtml(p.currency || group.currency)} (${escHtml(buyer)})`);
        keyboard.push([{ text: `${t(lang, 'btn_mark_compensated')} · ${p.itemName.slice(0, 18)}`, callback_data: `a:ppd:${group.id}:${p.id}` }]);
      }
    }
  }
  keyboard.push(backRow(lang, `a:p:${group.id}`));
  await sendOrEditMessage(chatId, messageId, lines.join('\n'), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderPurchaseRulesMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const rules = (await listPurchaseRules(group.id, true)).filter(
    (r) => r.cadenceType === 'every_n_days',
  );
  const lines = [t(lang, 'adm_pur_rules_title')];
  if (rules.length === 0) lines.push('', t(lang, 'adm_pur_rules_empty'));
  const keyboard = rules.map((r) => [
    { text: `🗑 ${r.itemName} (/${r.cadenceInterval}d)`, callback_data: `a:prx:${group.id}:${r.id}` },
  ]);
  keyboard.push(backRow(lang, `a:p:${group.id}`));
  await sendOrEditMessage(chatId, messageId, lines.join('\n'), {
    reply_markup: { inline_keyboard: keyboard },
  });
}

async function renderVerifyMenu(chatId, group, messageId) {
  const lang = group.lang || 'en';
  const text = t(lang, 'adm_ver_title');
  const keyboard = [
    [
      { text: t(lang, 'adm_ver_checkoff_now'), callback_data: `a:vc:${group.id}` },
      { text: t(lang, 'adm_ver_stats'), callback_data: `a:vs:${group.id}` },
    ],
    backRow(lang, `a:h:${group.id}`),
  ];
  await sendOrEditMessage(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
}

// ---------- DM Wizard Text Input ----------

export async function handleDmWizardInput(message, state) {
  const userId = message.from.id;
  const chatId = message.chat.id;
  const text = String(message.text || '').trim();
  const group = await getGroupById(state.groupId);
  if (!group) {
    await kv.delete(dmStateKey(userId));
    return;
  }
  const lang = group.lang || 'en';

  if (text === '/cancel') {
    await kv.delete(dmStateKey(userId));
    await api.sendMessage({ chat_id: chatId, text: t(lang, 'cancelled') });
    await renderDashboard(chatId, group, null);
    return;
  }

  if (state.step === 'res_add_name') {
    await kv.delete(dmStateKey(userId));
    const pipeIdx = text.indexOf('|');
    const namePart = pipeIdx >= 0 ? text.slice(0, pipeIdx).trim() : text;
    const numPart = pipeIdx >= 0 ? text.slice(pipeIdx + 1).trim() : null;
    await addManualResident(group.id, namePart || text, numPart || null);
    await renderResidentsMenu(chatId, group, null);
    return;
  }

  if (state.step === 'res_set_number') {
    await kv.delete(dmStateKey(userId));
    const contactNumber = text === '-' ? null : text.slice(0, 32);
    await updateResident(state.residentId, { contactNumber });
    await renderResidentDetail(chatId, group, state.residentId, null);
    return;
  }

  if (state.step === 'room_add_name') {
    await kv.delete(dmStateKey(userId));
    const room = await createRoom(group.id, { name: text });
    await renderRoomDetail(chatId, group, room.id, null);
    return;
  }

  if (state.step === 'room_rename') {
    await kv.delete(dmStateKey(userId));
    await updateRoom(state.roomId, { name: text });
    await renderRoomDetail(chatId, group, state.roomId, null);
    return;
  }

  if (state.step === 'sec_add_name') {
    await kv.delete(dmStateKey(userId));
    const roomId = state.roomId ?? null;
    await createSection(group.id, {
      roomId,
      name: text,
    });
    if (roomId != null) {
      await renderRoomDetail(chatId, group, roomId, null);
    } else {
      await renderRoomsMenu(chatId, group, null);
    }
    return;
  }

  if (state.step === 'sec_rename') {
    await kv.delete(dmStateKey(userId));
    await updateSection(state.sectionId, { name: text });
    await renderSectionDetail(chatId, group, state.sectionId, null);
    return;
  }

  if (state.step === 'tz_custom') {
    if (!isValidTimeZone(text)) {
      await api.sendMessage({
        chat_id: chatId,
        text: t(lang, 'adm_wiz_tz_invalid'),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [cancelRow(lang, group.id, `a:c:${group.id}`)] },
      });
      return;
    }
    await kv.delete(dmStateKey(userId));
    const draft = { ...group, timezone: text };
    const nextRunAt = computeNextRunAt(draft, nowUnix());
    const updated = await updateGroup(group.id, { timezone: text, nextRunAt });
    await renderCadenceMenu(chatId, updated, null);
    return;
  }

  if (state.step === 'sp_add_title') {
    state.title = text.slice(0, 100);
    state.step = 'sp_pick_target';
    await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
    const secs = await listActiveSectionsWithRooms(group.id);
    const keyboard = [
      [{ text: `✨ ${t(lang, 'adm_sp_standalone')}`, callback_data: `a:qa:${group.id}:0` }],
      ...secs.map((s) => [
        { text: `📎 ${s.roomName ? `${s.roomName} — ${s.name}` : s.name}`.slice(0, 60), callback_data: `a:qa:${group.id}:${s.id}` },
      ]),
      cancelRow(lang, group.id, `a:q:${group.id}`),
    ];
    await api.sendMessage({
      chat_id: chatId,
      text: t(lang, 'adm_wiz_sp_target'),
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: keyboard },
    });
    return;
  }

  if (state.step === 'sp_repeat_num') {
    const num = Math.max(1, Math.min(52, parseInt(text, 10) || 1));
    state.repeatEveryCycles = num;
    await renderSpecialAssigneePicker(chatId, group, userId, state, null);
    return;
  }

  if (state.step === 'pur_add_item') {
    state.itemName = text.slice(0, 100);
    state.step = 'pur_pick_timing';
    await kv.set(dmStateKey(userId), state, { ttl: DM_STATE_TTL_SEC });
    await api.sendMessage({
      chat_id: chatId,
      text: t(lang, 'adm_wiz_pur_timing', { item: escHtml(state.itemName) }),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: t(lang, 'adm_pur_t_now'), callback_data: `a:ptm:${group.id}:n` }],
          [{ text: t(lang, 'adm_pur_t_days'), callback_data: `a:ptm:${group.id}:d` }],
          cancelRow(lang, group.id, `a:p:${group.id}`),
        ],
      },
    });
    return;
  }

  if (state.step === 'pur_interval_days') {
    state.interval = Math.max(1, Math.min(365, parseInt(text, 10) || 14));
    await renderPurchaseAssigneePicker(chatId, group, userId, state, null);
    return;
  }

  if (state.step === 'pur_currency_custom') {
    await kv.delete(dmStateKey(userId));
    const code = text.toUpperCase().replace(/[^A-Z€₴$£]/g, '').slice(0, 6) || 'UAH';
    const updated = await updateGroup(group.id, { currency: code });
    await renderPurchasesMenu(chatId, updated, null);
    return;
  }
}
