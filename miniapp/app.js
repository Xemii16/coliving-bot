import { initTelegramApp, callEndpoint, haptic } from './api.js';
import { t, esc } from './i18n.js';
import { renderTasksView } from './views/tasksView.js';
import { renderPurchasesView } from './views/purchasesView.js';
import { renderStatsView } from './views/statsView.js';
import { renderAdminView } from './views/adminView.js';

const appEl = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');

const params = new URLSearchParams(window.location.search);
const initialGroupParam = params.get('group') ? Number(params.get('group')) : null;
const initialTabParam = params.get('tab');

const state = {
  loading: true,
  busy: false,
  error: null,
  groups: [],
  activeGroupId: initialGroupParam,
  data: null,
  lang: 'en',
  tab: ['tasks', 'purchases', 'stats', 'admin'].includes(initialTabParam) ? initialTabParam : 'tasks',
  adminSubTab: 'overview',
};

function toast(msg, kind = 'info') {
  if (!msg) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 2600);
}

function closeModal() {
  modalRoot.classList.remove('open');
  modalRoot.setAttribute('aria-hidden', 'true');
  modalRoot.innerHTML = '';
}

function openModal(title, bodyHtml, onBind) {
  modalRoot.innerHTML = `
    <div class="modal-backdrop" data-close-modal="1"></div>
    <div class="modal-sheet" role="dialog" aria-modal="true">
      <div class="modal-handle"></div>
      <div class="modal-header">
        <h3 class="modal-title">${esc(title)}</h3>
        <button class="btn btn-ghost btn-xs" data-close-modal="1" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  modalRoot.classList.add('open');
  modalRoot.setAttribute('aria-hidden', 'false');
  modalRoot.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', closeModal);
  });
  if (typeof onBind === 'function') {
    onBind(modalRoot);
  }
}

async function bootstrap(groupId = state.activeGroupId) {
  state.loading = true;
  state.error = null;
  render();
  try {
    const res = await callEndpoint('appBootstrap', groupId ? { groupId } : {});
    state.groups = res.groups || [];
    state.activeGroupId = res.activeGroupId ?? null;
    state.data = res.data || null;
    if (state.data?.group?.lang) {
      state.lang = state.data.group.lang;
    } else if (res.user?.language_code?.startsWith('uk')) {
      state.lang = 'uk';
    }
    if (state.tab === 'admin' && !state.data?.isAdmin) {
      state.tab = 'tasks';
    }
  } catch (e) {
    state.error = e?.message || 'Failed to load data';
  } finally {
    state.loading = false;
    render();
  }
}

async function runAction(endpoint, payload, successMsg = null, { rawResult = false } = {}) {
  if (state.busy || !state.activeGroupId) return null;
  state.busy = true;
  haptic('light');
  try {
    const res = await callEndpoint(endpoint, { groupId: state.activeGroupId, ...payload });
    if (res?.data) {
      state.data = res.data;
      state.lang = state.data.group?.lang || state.lang;
      const gEntry = state.groups.find((g) => g.id === state.activeGroupId);
      if (gEntry) gEntry.lang = state.lang;
    }
    if (successMsg) {
      haptic('success');
      toast(successMsg, 'success');
    }
    render();
    return rawResult ? res : res?.data;
  } catch (e) {
    haptic('error');
    toast(e?.message || t(state.lang, 'error_prefix'), 'error');
    return null;
  } finally {
    state.busy = false;
  }
}

function setAdminSubTab(subTab) {
  state.adminSubTab = subTab;
  render();
}

const ctx = {
  openModal,
  closeModal,
  runAction,
  toast,
  setAdminSubTab,
};

function render() {
  if (state.loading) {
    appEl.innerHTML = `
      <div class="loading-screen">
        <div class="spinner"></div>
        <div>${esc(t(state.lang, 'loading'))}</div>
      </div>
    `;
    return;
  }

  if (state.error) {
    appEl.innerHTML = `
      <div class="loading-screen" style="padding:24px;text-align:center">
        <div style="font-size:32px">⚠️</div>
        <div style="font-weight:700">${esc(t(state.lang, 'error_prefix'))}</div>
        <div class="card-subtitle">${esc(state.error)}</div>
        <button class="btn" id="retry-btn">${esc(t(state.lang, 'refresh'))}</button>
      </div>
    `;
    document.getElementById('retry-btn')?.addEventListener('click', () => bootstrap());
    return;
  }

  if (!state.data || state.groups.length === 0) {
    appEl.innerHTML = `
      <div class="loading-screen" style="padding:24px;text-align:center">
        <div style="font-size:38px">🏠</div>
        <div style="font-weight:700;font-size:17px">${esc(t(state.lang, 'no_groups_title'))}</div>
        <div class="card-subtitle">${esc(t(state.lang, 'no_groups_desc'))}</div>
        <button class="btn" id="retry-btn">${esc(t(state.lang, 'refresh'))}</button>
      </div>
    `;
    document.getElementById('retry-btn')?.addEventListener('click', () => bootstrap());
    return;
  }

  const lang = state.lang;
  const swapBadgeCount = state.data.swaps.incoming.length;
  const purBadgeCount =
    state.data.purchases.pending.length + state.data.purchases.unpaid.length;

  let view = { html: '', bind() {} };
  if (state.tab === 'tasks') view = renderTasksView(state, ctx);
  else if (state.tab === 'purchases') view = renderPurchasesView(state, ctx);
  else if (state.tab === 'stats') view = renderStatsView(state);
  else if (state.tab === 'admin' && state.data.isAdmin) view = renderAdminView(state, ctx);

  const headerTitle =
    state.groups.length > 1
      ? `<select class="group-select" id="group-switcher">
           ${state.groups
             .map(
               (g) =>
                 `<option value="${g.id}" ${g.id === state.activeGroupId ? 'selected' : ''}>${esc(g.title)}</option>`,
             )
             .join('')}
         </select>`
      : `<div class="group-title-single">🏠 ${esc(state.data.group.title)}</div>`;

  appEl.innerHTML = `
    <header class="topbar">
      <div class="group-select-wrap">${headerTitle}</div>
      <button class="lang-pill" id="lang-toggle">${lang === 'uk' ? 'UA' : 'EN'}</button>
      <button class="icon-pill" id="refresh-btn" title="${esc(t(lang, 'refresh'))}">↻</button>
    </header>
    <main class="main-content" id="main-view">${view.html}</main>
    <nav class="tabbar">
      <button class="tab-btn ${state.tab === 'tasks' ? 'active' : ''}" data-tab="tasks">
        <span class="tab-icon">🧹</span>
        <span>${esc(t(lang, 'tab_tasks'))}</span>
        ${swapBadgeCount > 0 ? `<span class="tab-badge">${swapBadgeCount}</span>` : ''}
      </button>
      <button class="tab-btn ${state.tab === 'purchases' ? 'active' : ''}" data-tab="purchases">
        <span class="tab-icon">🛒</span>
        <span>${esc(t(lang, 'tab_purchases'))}</span>
        ${purBadgeCount > 0 ? `<span class="tab-badge">${purBadgeCount}</span>` : ''}
      </button>
      <button class="tab-btn ${state.tab === 'stats' ? 'active' : ''}" data-tab="stats">
        <span class="tab-icon">📊</span>
        <span>${esc(t(lang, 'tab_stats'))}</span>
      </button>
      ${
        state.data.isAdmin
          ? `<button class="tab-btn ${state.tab === 'admin' ? 'active' : ''}" data-tab="admin">
               <span class="tab-icon">⚙️</span>
               <span>${esc(t(lang, 'tab_admin'))}</span>
             </button>`
          : ''
      }
    </nav>
  `;

  document.getElementById('group-switcher')?.addEventListener('change', (e) => {
    bootstrap(Number(e.target.value));
  });

  document.getElementById('lang-toggle')?.addEventListener('click', () => {
    state.lang = state.lang === 'uk' ? 'en' : 'uk';
    render();
  });

  document.getElementById('refresh-btn')?.addEventListener('click', () => {
    bootstrap(state.activeGroupId);
  });

  appEl.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.tab;
      haptic('light');
      render();
    });
  });

  const mainView = document.getElementById('main-view');
  if (mainView) view.bind(mainView);
}

initTelegramApp();
bootstrap();
