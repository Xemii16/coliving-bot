import { api, kv } from 'sdk';
import { t } from '../lib/i18n.js';
import { isGroupAdmin, syncTelegramAdmins, buildAdminDeepLink } from '../lib/auth.js';
import {
  ensureGroup,
  upsertDiscoveredResident,
  enrollResident,
  getResidentByTgUser,
  updateResident,
  getActiveCycle,
  listCycleAssignments,
  listPurchases,
  getGroupStats,
} from '../lib/dbHelpers.js';
import {
  escHtml,
  mentionResident,
  assignmentStatusIcon,
  sendGroupMessageWithMigration,
  renderStatsMessage,
} from '../lib/formatters.js';
import { postCurrentSchedule } from '../lib/scheduleEngine.js';
import { groupPromptKey, handleProofPhotoInput } from '../lib/groupActions.js';
import {
  dmCostPromptKey,
  startPurchaseCostInDm,
  createAndPostPurchase,
  postPurchasesList,
  handlePurchaseCostReply,
} from '../lib/purchaseEngine.js';
import {
  dmStateKey,
  openAdminPanelInDm,
  openGroupPickerInDm,
  handleDmWizardInput,
} from '../lib/adminMenu.js';

function parseCommand(text) {
  if (!text || typeof text !== 'string' || !text.startsWith('/')) return null;
  const match = text.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  return { cmd: match[1].toLowerCase(), args: (match[2] || '').trim() };
}

function isGroupChat(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup';
}

export default async function (message, _ctx) {
  if (!message || !message.chat) return;
  const chat = message.chat;
  const user = message.from;

  // Handle private chat (DM Admin Panel & wizards)
  if (chat.type === 'private') {
    if (!user || user.is_bot) return;
    const parsed = parseCommand(message.text);

    if (parsed?.cmd === 'start') {
      await kv.delete(dmStateKey(user.id));
      await kv.delete(dmCostPromptKey(user.id));
      if (parsed.args.startsWith('admin_')) {
        const targetChatId = Number(parsed.args.slice('admin_'.length));
        if (Number.isFinite(targetChatId)) {
          await openAdminPanelInDm(user.id, targetChatId, { byChatId: true });
          return;
        }
      }
      if (parsed.args.startsWith('cost_')) {
        const purchaseId = Number(parsed.args.slice('cost_'.length));
        if (Number.isFinite(purchaseId)) {
          await startPurchaseCostInDm(user.id, purchaseId);
          return;
        }
      }
      await api.sendMessage({
        chat_id: chat.id,
        text: t('en', 'welcome_dm'),
        parse_mode: 'HTML',
      });
      await openGroupPickerInDm(user.id);
      return;
    }

    if (parsed?.cmd === 'admin') {
      await kv.delete(dmStateKey(user.id));
      await kv.delete(dmCostPromptKey(user.id));
      await openGroupPickerInDm(user.id);
      return;
    }

    if (parsed?.cmd === 'help') {
      await api.sendMessage({
        chat_id: chat.id,
        text: t('en', 'help_text'),
        parse_mode: 'HTML',
      });
      return;
    }

    const costState = await kv.get(dmCostPromptKey(user.id));
    if (costState && (message.text || message.caption || message.photo)) {
      if (message.text?.trim() === '/cancel') {
        await kv.delete(dmCostPromptKey(user.id));
        await api.sendMessage({
          chat_id: chat.id,
          reply_to_message_id: message.message_id,
          text: t('en', 'cancelled'),
        });
        return;
      }
      await handlePurchaseCostReply(message, costState);
      return;
    }

    const dmState = await kv.get(dmStateKey(user.id));
    if (dmState && message.text) {
      await handleDmWizardInput(message, dmState);
      return;
    }

    return;
  }

  // Only handle groups & supergroups beyond this point
  if (!isGroupChat(chat)) return;

  const topicId = message.is_topic_message ? message.message_thread_id : undefined;
  const group = await ensureGroup(chat, topicId);

  // Member join / leave events
  if (Array.isArray(message.new_chat_members)) {
    for (const m of message.new_chat_members) {
      if (!m.is_bot) {
        await upsertDiscoveredResident(group.id, m);
      }
    }
  }
  if (message.left_chat_member && !message.left_chat_member.is_bot) {
    const existing = await getResidentByTgUser(group.id, message.left_chat_member.id);
    if (existing && existing.status === 'active') {
      await updateResident(existing.id, { status: 'paused' });
    }
  }

  // Passive discovery of speaker
  if (user && !user.is_bot) {
    await upsertDiscoveredResident(group.id, user);
  }

  // Check active group reply prompts (photo proof / purchase cost)
  if (user && !user.is_bot) {
    const promptState = await kv.get(groupPromptKey(chat.id, user.id));
    if (promptState) {
      if (message.text?.trim() === '/cancel') {
        await kv.delete(groupPromptKey(chat.id, user.id));
        await api.sendMessage({
          chat_id: chat.id,
          reply_to_message_id: message.message_id,
          text: t(group.lang, 'cancelled'),
        });
        return;
      }
      if (promptState.type === 'proof_photo' && Array.isArray(message.photo) && message.photo.length > 0) {
        await handleProofPhotoInput(message, promptState);
        return;
      }
      if (promptState.type === 'purchase_cost' && (message.text || message.caption || message.photo)) {
        await handlePurchaseCostReply(message, promptState);
        return;
      }
    }
  }

  const parsed = parseCommand(message.text);
  if (!parsed) return;
  const lang = group.lang || 'en';

  switch (parsed.cmd) {
    case 'setup':
    case 'admin': {
      await syncTelegramAdmins(group);
      const isAdmin = user ? await isGroupAdmin(group, user.id) : false;
      if (!isAdmin) {
        await sendGroupMessageWithMigration(group, t(lang, 'not_admin'));
        return;
      }
      const deepLink = await buildAdminDeepLink(group.chatId);
      const keyboard = deepLink
        ? { inline_keyboard: [[{ text: t(lang, 'open_admin_btn'), url: deepLink }]] }
        : undefined;
      await sendGroupMessageWithMigration(group, t(lang, 'open_admin_prompt'), {
        reply_markup: keyboard,
      });
      return;
    }

    case 'join': {
      if (!user || user.is_bot) return;
      const existing = await getResidentByTgUser(group.id, user.id);
      if (existing?.status === 'active') {
        await sendGroupMessageWithMigration(
          group,
          t(lang, 'join_already', { name: mentionResident(existing) }),
        );
        return;
      }
      const enrolled = await enrollResident(group.id, user);
      await sendGroupMessageWithMigration(
        group,
        t(lang, 'join_success', { name: mentionResident(enrolled) }),
      );
      return;
    }

    case 'schedule': {
      const sent = await postCurrentSchedule(group);
      if (!sent) {
        await sendGroupMessageWithMigration(group, t(lang, 'schedule_no_active'));
      }
      return;
    }

    case 'my': {
      if (!user) return;
      const resident = await getResidentByTgUser(group.id, user.id);
      if (!resident) {
        await sendGroupMessageWithMigration(group, t(lang, 'my_empty'));
        return;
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
        await sendGroupMessageWithMigration(group, t(lang, 'my_empty'));
        return;
      }

      const lines = [t(lang, 'my_header'), ''];
      const keyboard = [];
      if (myCleaning.length > 0) {
        lines.push(t(lang, 'my_cleaning_header'));
        for (const a of myCleaning) {
          lines.push(`${assignmentStatusIcon(a)} <b>${escHtml(a.sectionName)}</b>`);
          if (a.status !== 'done') {
            keyboard.push([
              { text: `${t(lang, 'btn_mark_done')} · ${a.sectionName.slice(0, 18)}`, callback_data: `g:dn:${a.id}` },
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

      await sendGroupMessageWithMigration(group, lines.join('\n').trim(), {
        reply_markup: keyboard.length ? { inline_keyboard: keyboard } : undefined,
      });
      return;
    }

    case 'buy': {
      const isAdmin = user ? await isGroupAdmin(group, user.id) : false;
      if (!group.allowResidentPurchases && !isAdmin) {
        await sendGroupMessageWithMigration(group, t(lang, 'purchase_disabled'));
        return;
      }
      if (!parsed.args) {
        await sendGroupMessageWithMigration(group, t(lang, 'purchase_usage'));
        return;
      }
      await createAndPostPurchase(group, {
        itemName: parsed.args,
        assignMode: 'open',
        createdByTgId: user?.id ?? null,
      });
      return;
    }

    case 'purchases': {
      await postPurchasesList(group);
      return;
    }

    case 'stats': {
      const stats = await getGroupStats(group.id);
      await sendGroupMessageWithMigration(group, renderStatsMessage(group, stats));
      return;
    }

    case 'help': {
      await sendGroupMessageWithMigration(group, t(lang, 'help_text'));
      return;
    }

    default:
      // Ignore unknown commands cleanly
      return;
  }
}
