// Wrapper around the official Telegram.WebApp.Serverless API.

export function getWebApp() {
  return window.Telegram?.WebApp || null;
}

export function initTelegramApp() {
  const tg = getWebApp();
  if (!tg) return null;
  try {
    tg.ready();
    tg.expand();
  } catch {
    // ignore outside Telegram
  }
  return tg;
}

export function callEndpoint(name, input = {}) {
  return new Promise((resolve, reject) => {
    const serverless = getWebApp()?.Serverless;
    if (!serverless || typeof serverless.call !== 'function') {
      reject(new Error('Telegram WebApp Serverless API is unavailable. Open this app inside Telegram.'));
      return;
    }
    serverless.call(name, input, (err, result) => {
      if (err) {
        const error = new Error(err.message || err.description || 'Request failed');
        error.type = err.type || 'ERROR';
        error.parameters = err.parameters || {};
        reject(error);
        return;
      }
      resolve(result);
    });
  });
}

export function haptic(type = 'light') {
  const hf = getWebApp()?.HapticFeedback;
  if (!hf) return;
  try {
    if (type === 'success' || type === 'error' || type === 'warning') {
      hf.notificationOccurred(type);
    } else {
      hf.impactOccurred(type);
    }
  } catch {
    // ignore
  }
}

export function confirmDialog(message) {
  return new Promise((resolve) => {
    const tg = getWebApp();
    if (tg && typeof tg.showConfirm === 'function') {
      try {
        tg.showConfirm(message, (ok) => resolve(Boolean(ok)));
        return;
      } catch {
        // fallback below
      }
    }
    resolve(window.confirm(message));
  });
}
