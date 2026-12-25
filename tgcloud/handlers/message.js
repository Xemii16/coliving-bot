import { api, kv } from 'sdk';
import { t } from '../lib/i18n.js';
import { isGroupAdmin, syncTelegramAdmins, getBotUsername } from '../lib/auth.js';
import {
  ensureGroup,
  getGroupById,
  upsertDiscoveredResident,
  enrollResident,
  getResidentByTgUser,
  updateResident,
  getGroupStats,
} from '../lib/dbHelpers.js';
import {
  mentionResident,
  sendGroupMessageWithMigration,
  renderStatsMessage,
  trySendDm,
  sendDmStartFallbackInGroup,
} from '../lib/formatters.js';
import { postCurrentSchedule } from '../lib/scheduleEngine.js';
import {
  groupPromptKey,
  dmPhotoPromptKey,
  sendMyTasksToDm,
  handleProofPhotoInput,
} from '../lib/groupActions.js';
import {
  dmCostPromptKey,
  startPurchaseCostInDm,
  createAndPostPurchase,
  sendPurchasesListToDm,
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
      await kv.delete(dmPhotoPromptKey(user.id));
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
      if (parsed.args.startsWith('my_')) {
        const group = await getGroupById(Number(parsed.args.slice('my_'.length)));
        if (group) {
          await sendMyTasksToDm(user.id, group);
          return;
        }
      }
      if (parsed.args.startsWith('purchases_')) {
        const group = await getGroupById(Number(parsed.args.slice('purchases_'.length)));
        if (group) {
          await sendPurchasesListToDm(user.id, group);
          return;
        }
      }
      if (parsed.args.startsWith('stats_')) {
        const group = await getGroupById(Number(parsed.args.slice('stats_'.length)));
        if (group) {
          const stats = await getGroupStats(group.id);
          await trySendDm(user.id, renderStatsMessage(group, stats));
          return;
        }
      }
      if (parsed.args.startsWith('help_')) {
        const group = await getGroupById(Number(parsed.args.slice('help_'.length)));
        await trySendDm(user.id, t(group?.lang || 'en', 'help_text'));
        return;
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
      await kv.delete(dmPhotoPromptKey(user.id));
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

    const photoState = await kv.get(dmPhotoPromptKey(user.id));
    if (photoState) {
      if (message.text?.trim() === '/cancel') {
        await kv.delete(dmPhotoPromptKey(user.id));
        await api.sendMessage({
          chat_id: chat.id,
          reply_to_message_id: message.message_id,
          text: t('en', 'cancelled'),
        });
        return;
      }
      if (Array.isArray(message.photo) && message.photo.length > 0) {
        await handleProofPhotoInput(message, photoState);
        return;
      }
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
        if (user) await trySendDm(user.id, t(lang, 'not_admin'));
        return;
      }
      try {
        await openAdminPanelInDm(user.id, group.id);
      } catch {
        const bot = await getBotUsername();
        await sendDmStartFallbackInGroup(group, bot, `admin_${group.chatId}`);
      }
      return;
    }

    case 'join': {
      if (!user || user.is_bot) return;
      const existing = await getResidentByTgUser(group.id, user.id);
      if (existing?.status === 'active') {
        await trySendDm(user.id, t(lang, 'join_already', { name: mentionResident(existing) }));
        return;
      }
      const enrolled = await enrollResident(group.id, user);
      const dm = await trySendDm(user.id, t(lang, 'join_success', { name: mentionResident(enrolled) }));
      if (!dm.ok) {
        await sendGroupMessageWithMigration(
          group,
          t(lang, 'join_success', { name: mentionResident(enrolled) }),
        );
      }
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
      const dm = await sendMyTasksToDm(user.id, group);
      if (!dm.ok) {
        const bot = await getBotUsername();
        await sendDmStartFallbackInGroup(group, bot, `my_${group.id}`);
      }
      return;
    }

    case 'buy': {
      const isAdmin = user ? await isGroupAdmin(group, user.id) : false;
      if (!group.allowResidentPurchases && !isAdmin) {
        if (user) await trySendDm(user.id, t(lang, 'purchase_disabled'));
        return;
      }
      if (!parsed.args) {
        const dm = user ? await trySendDm(user.id, t(lang, 'purchase_usage')) : { ok: false };
        if (!dm.ok) {
          await sendGroupMessageWithMigration(group, t(lang, 'purchase_usage'));
        }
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
      if (!user) return;
      const dm = await sendPurchasesListToDm(user.id, group);
      if (!dm.ok) {
        const bot = await getBotUsername();
        await sendDmStartFallbackInGroup(group, bot, `purchases_${group.id}`);
      }
      return;
    }

    case 'stats': {
      if (!user) return;
      const stats = await getGroupStats(group.id);
      const dm = await trySendDm(user.id, renderStatsMessage(group, stats));
      if (!dm.ok) {
        const bot = await getBotUsername();
        await sendDmStartFallbackInGroup(group, bot, `stats_${group.id}`);
      }
      return;
    }

    case 'help': {
      if (!user) return;
      const dm = await trySendDm(user.id, t(lang, 'help_text'));
      if (!dm.ok) {
        const bot = await getBotUsername();
        await sendDmStartFallbackInGroup(group, bot, `help_${group.id}`);
      }
      return;
    }

    default:
      // Ignore unknown commands cleanly
      return;
  }
}
