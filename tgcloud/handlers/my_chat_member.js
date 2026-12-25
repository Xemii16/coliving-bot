import { t } from '../lib/i18n.js';
import { syncTelegramAdmins, buildAdminDeepLink } from '../lib/auth.js';
import { ensureGroup, getGroupByChatId, updateGroup } from '../lib/dbHelpers.js';
import { sendGroupMessageWithMigration } from '../lib/formatters.js';

export default async function (event, _ctx) {
  const chat = event?.chat;
  if (!chat || (chat.type !== 'group' && chat.type !== 'supergroup')) return;

  const newStatus = event.new_chat_member?.status;
  const oldStatus = event.old_chat_member?.status;

  if (newStatus === 'left' || newStatus === 'kicked') {
    const existing = await getGroupByChatId(chat.id);
    if (existing) {
      await updateGroup(existing.id, { isActive: false });
    }
    return;
  }

  const becameMember =
    (newStatus === 'member' || newStatus === 'administrator') &&
    oldStatus !== 'member' &&
    oldStatus !== 'administrator';

  if (becameMember) {
    const group = await ensureGroup(chat);
    await syncTelegramAdmins(group);
    const deepLink = await buildAdminDeepLink(group.chatId);
    const rows = [
      [{ text: t(group.lang, 'join_roster_btn'), callback_data: `g:jn:${group.id}` }],
    ];
    if (deepLink) {
      rows.push([{ text: t(group.lang, 'open_admin_btn'), url: deepLink }]);
    }
    await sendGroupMessageWithMigration(group, t(group.lang, 'welcome_group'), {
      reply_markup: { inline_keyboard: rows },
    });
  }
}
