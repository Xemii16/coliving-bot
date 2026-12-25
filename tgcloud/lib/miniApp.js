import { api } from 'sdk';
import { t } from './i18n.js';

export const MINI_APP_URL = 'https://app8858170962.tgcloud.ai/';

export function buildMiniAppUrl({ groupId = null, tab = null } = {}) {
  const params = [];
  if (groupId != null) params.push(`group=${encodeURIComponent(String(groupId))}`);
  if (tab) params.push(`tab=${encodeURIComponent(String(tab))}`);
  return params.length ? `${MINI_APP_URL}?${params.join('&')}` : MINI_APP_URL;
}

export async function ensureDmMenuButton(tgUserId, lang = 'en') {
  if (!tgUserId) return false;
  try {
    await api.setChatMenuButton({
      chat_id: tgUserId,
      menu_button: {
        type: 'web_app',
        text: t(lang, 'mini_app_menu_btn'),
        web_app: { url: MINI_APP_URL },
      },
    });
    return true;
  } catch (e) {
    console.warn('setChatMenuButton failed:', e?.code, e?.description || e?.message);
    return false;
  }
}
