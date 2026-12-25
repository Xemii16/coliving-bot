import { handleAdminCallback } from '../lib/adminMenu.js';
import { handleGroupCallback } from '../lib/groupActions.js';
import { handlePurchaseCallback } from '../lib/purchaseEngine.js';
import { safeAnswerCallback } from '../lib/formatters.js';

export default async function (cb, _ctx) {
  if (!cb || !cb.data) return;
  const parts = String(cb.data).split(':');
  const prefix = parts[0];

  try {
    if (prefix === 'a') {
      await handleAdminCallback(cb, parts);
    } else if (prefix === 'g') {
      await handleGroupCallback(cb, parts);
    } else if (prefix === 'p') {
      await handlePurchaseCallback(cb, parts);
    } else {
      await safeAnswerCallback(cb.id);
    }
  } catch (e) {
    console.error('callback_query error:', cb.data, e);
    await safeAnswerCallback(cb.id, 'Error occurred. Please try again.', true);
  }
}
