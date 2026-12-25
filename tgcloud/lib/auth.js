import { api, cache } from 'sdk';
import {
  getResidentByTgUser,
  listActiveGroups,
  upsertDiscoveredResident,
} from './dbHelpers.js';

const BOT_USERNAME_CACHE_KEY = 'bot_username';
const ADMIN_CACHE_TTL_SEC = 120;

export async function getBotUsername() {
  try {
    const cached = await cache.get(BOT_USERNAME_CACHE_KEY);
    if (cached && typeof cached === 'string') return cached;
  } catch {
    // cache is optional
  }

  try {
    const me = await api.getMe();
    if (me?.username) {
      try {
        await cache.set(BOT_USERNAME_CACHE_KEY, me.username, { ttl: 3600 });
      } catch {
        // ignore cache failure
      }
      return me.username;
    }
  } catch (e) {
    console.warn('getMe failed:', e?.description || e?.message);
  }
  return null;
}

export async function isGroupAdmin(group, tgUserId) {
  if (!group || !tgUserId) return false;

  // Check delegated bot-admin flag first
  const resident = await getResidentByTgUser(group.id, tgUserId);
  if (resident?.isBotAdmin && resident.status !== 'removed') {
    return true;
  }

  const cacheKey = `adm:${group.chatId}:${tgUserId}`;
  try {
    const cached = await cache.get(cacheKey);
    if (cached === true || cached === false) return cached;
  } catch {
    // ignore cache miss
  }

  let isAdmin = false;
  try {
    const member = await api.getChatMember({
      chat_id: group.chatId,
      user_id: tgUserId,
    });
    isAdmin = member?.status === 'creator' || member?.status === 'administrator';
  } catch (e) {
    // Bot might not be in chat or user left
    console.warn('getChatMember failed:', e?.code, e?.description || e?.message);
    isAdmin = false;
  }

  try {
    await cache.set(cacheKey, isAdmin, { ttl: ADMIN_CACHE_TTL_SEC });
  } catch {
    // ignore
  }
  return isAdmin;
}

export async function syncTelegramAdmins(group) {
  try {
    const admins = await api.getChatAdministrators({ chat_id: group.chatId });
    if (!Array.isArray(admins)) return;
    for (const member of admins) {
      if (member?.user && !member.user.is_bot) {
        await upsertDiscoveredResident(group.id, member.user);
      }
    }
  } catch (e) {
    console.warn('getChatAdministrators failed:', e?.code, e?.description || e?.message);
  }
}

export async function getManagedGroupsForUser(tgUserId) {
  const active = await listActiveGroups();
  const managed = [];
  for (const g of active) {
    if (await isGroupAdmin(g, tgUserId)) {
      managed.push(g);
    }
  }
  return managed;
}

export async function getAccessibleGroupsForUser(tgUserId) {
  if (!tgUserId) return [];
  const active = await listActiveGroups();
  const result = [];
  for (const group of active) {
    const [resident, isAdmin] = await Promise.all([
      getResidentByTgUser(group.id, tgUserId),
      isGroupAdmin(group, tgUserId),
    ]);
    if (isAdmin || (resident && resident.status !== 'removed')) {
      result.push({
        group,
        isAdmin,
        resident: resident && resident.status !== 'removed' ? resident : null,
      });
    }
  }
  return result;
}

export async function buildAdminDeepLink(chatId) {
  const username = await getBotUsername();
  if (!username) return null;
  return `https://t.me/${username}?start=admin_${chatId}`;
}
