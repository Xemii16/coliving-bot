import { t, esc } from '../i18n.js';

export function renderPurchasesView(state, ctx) {
  const { data, lang } = state;
  const { openModal, closeModal, runAction } = ctx;
  const { pending, unpaid, recentBought } = data.purchases;
  const canAdd = Boolean(data.isAdmin || data.group.allowResidentPurchases);
  const currency = data.group.currency || 'UAH';

  const parts = [];

  if (canAdd) {
    parts.push(`
      <button class="btn btn-block" data-act="open-add-purchase">➕ ${esc(t(lang, 'btn_add_purchase'))}</button>
    `);
  }

  // Pending purchases
  parts.push(`
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">🛒 ${esc(t(lang, 'purchases_pending_title'))}</h3>
        ${pending.length ? `<span class="chip chip-accent">${pending.length}</span>` : ''}
      </div>
      ${
        pending.length === 0
          ? `<div class="empty-state">${esc(t(lang, 'purchases_pending_empty'))}</div>`
          : `<div class="list">
              ${pending
                .map((p) => {
                  const buyerText = p.assignedLabel
                    ? esc(p.assignedLabel)
                    : `<i>${esc(t(lang, 'open'))}</i>`;
                  return `
                    <div class="item-row" style="flex-direction:column;align-items:stretch">
                      <div class="item-title">${esc(p.itemName)}</div>
                      ${p.notes ? `<div class="item-meta">📝 ${esc(p.notes)}</div>` : ''}
                      <div class="item-meta">👤 ${esc(t(lang, 'purchase_assigned_to'))}: ${buyerText}</div>
                      <div class="row-actions-below">
                        ${p.canClaim ? `<button class="btn btn-soft btn-sm" data-act="claim" data-id="${p.id}">🙋 ${esc(t(lang, 'btn_claim'))}</button>` : ''}
                        ${p.canMarkBought ? `<button class="btn btn-success btn-sm" data-act="open-bought" data-id="${p.id}">✅ ${esc(t(lang, 'btn_mark_bought'))}</button>` : ''}
                        <button class="btn btn-secondary btn-sm" data-act="open-buyer" data-id="${p.id}">👤 ${esc(t(lang, 'btn_choose_buyer'))}</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
  `);

  // Recently bought items awaiting cost/reimbursement decision
  const awaiting = recentBought.filter((p) => p.canEnterCost);
  if (awaiting.length > 0) {
    parts.push(`
      <div class="card card-warn">
        <div class="card-header">
          <h3 class="card-title">💵 ${esc(t(lang, 'purchases_awaiting_cost_title'))}</h3>
          <span class="chip chip-warn">${awaiting.length}</span>
        </div>
        <div class="list">
          ${awaiting
            .map(
              (p) => `
              <div class="item-row item-row-compact">
                <div class="item-main">
                  <div class="item-title">${esc(p.itemName)}</div>
                  <div class="item-meta">✅ ${esc(t(lang, 'purchase_bought_by'))}: ${esc(p.boughtByLabel || '—')}${p.costAmount != null ? ` · ${p.costAmount} ${esc(p.currency || currency)}` : ''}</div>
                </div>
                <button class="btn btn-sm" data-act="open-cost" data-id="${p.id}">💵 ${esc(t(lang, 'btn_enter_cost'))}</button>
              </div>
            `,
            )
            .join('')}
        </div>
      </div>
    `);
  }

  // Unpaid Joint Fund reimbursements
  parts.push(`
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">💰 ${esc(t(lang, 'purchases_unpaid_title'))}</h3>
        ${unpaid.length ? `<span class="chip chip-danger">${unpaid.length}</span>` : ''}
      </div>
      ${
        unpaid.length === 0
          ? `<div class="empty-state">${esc(t(lang, 'purchases_unpaid_empty'))}</div>`
          : `<div class="list">
              ${unpaid
                .map((p) => {
                  const payer = p.payerLabel || t(lang, 'purchase_payer_any');
                  return `
                    <div class="item-row" style="flex-direction:column;align-items:stretch">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                        <div class="item-title">${esc(p.itemName)}</div>
                        <span class="chip chip-warn">${p.costAmount != null ? `${esc(p.costAmount)} ${esc(p.currency || currency)}` : '—'}</span>
                      </div>
                      <div class="item-meta">${esc(p.boughtByLabel || '—')} → ${esc(payer)}</div>
                      ${
                        p.canCompensate
                          ? `<div class="row-actions-below">
                               <button class="btn btn-success btn-sm" data-act="compensate" data-id="${p.id}">💸 ${esc(t(lang, 'btn_mark_compensated'))}</button>
                             </div>`
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
  `);

  return {
    html: parts.join(''),
    bind(root) {
      root.querySelector('[data-act="open-add-purchase"]')?.addEventListener('click', openAddPurchaseModal);

      root.querySelectorAll('[data-act="claim"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await runAction(
            'purchaseAction',
            { action: 'claimPurchase', purchaseId: Number(btn.dataset.id) },
            t(lang, 'purchase_claimed_ok'),
          );
        });
      });

      root.querySelectorAll('[data-act="open-buyer"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = pending.find((x) => x.id === Number(btn.dataset.id));
          if (p) openChooseBuyerModal(p);
        });
      });

      root.querySelectorAll('[data-act="open-bought"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = pending.find((x) => x.id === Number(btn.dataset.id));
          if (p) openBoughtModal(p);
        });
      });

      root.querySelectorAll('[data-act="open-cost"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = recentBought.find((x) => x.id === Number(btn.dataset.id));
          if (p) openCostModal(p);
        });
      });

      root.querySelectorAll('[data-act="compensate"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await runAction(
            'purchaseAction',
            { action: 'markCompensated', purchaseId: Number(btn.dataset.id) },
            t(lang, 'purchase_compensated_ok'),
          );
        });
      });
    },
  };

  function openAddPurchaseModal() {
    const activeRes = data.residents.filter((r) => r.status === 'active');
    const body = `
      <form id="add-pur-form">
        <div class="field">
          <label>${esc(t(lang, 'field_item_name'))}</label>
          <input type="text" name="itemName" required maxlength="120" placeholder="${esc(t(lang, 'field_item_placeholder'))}" />
        </div>
        <div class="field">
          <label>${esc(t(lang, 'field_notes'))}</label>
          <input type="text" name="notes" maxlength="300" />
        </div>
        <div class="field">
          <label>${esc(t(lang, 'field_assign_mode'))}</label>
          <select name="assignMode" id="pur-assign-mode">
            <option value="auto_rotate">🔄 ${esc(t(lang, 'auto_rotate'))}</option>
            <option value="open">🙋 ${esc(t(lang, 'open'))}</option>
            ${data.isAdmin ? `<option value="pinned">📌 ${esc(t(lang, 'pinned'))}</option>` : ''}
          </select>
        </div>
        ${
          data.isAdmin
            ? `<div class="field" id="pur-buyer-wrap" style="display:none">
                 <label>${esc(t(lang, 'field_buyer'))}</label>
                 <select name="pinnedResidentId">
                   ${activeRes.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join('')}
                 </select>
               </div>`
            : ''
        }
        <button type="submit" class="btn btn-block">${esc(t(lang, 'add'))}</button>
      </form>
    `;

    openModal(t(lang, 'modal_add_purchase_title'), body, (modalEl) => {
      const modeSel = modalEl.querySelector('#pur-assign-mode');
      const wrap = modalEl.querySelector('#pur-buyer-wrap');
      if (wrap) {
        modeSel.addEventListener('change', () => {
          wrap.style.display = modeSel.value === 'pinned' ? 'flex' : 'none';
        });
      }
      modalEl.querySelector('#add-pur-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const assignMode = String(fd.get('assignMode'));
        closeModal();
        await runAction(
          'purchaseAction',
          {
            action: 'createPurchase',
            itemName: String(fd.get('itemName') || '').trim(),
            notes: String(fd.get('notes') || '').trim() || undefined,
            assignMode,
            pinnedResidentId: assignMode === 'pinned' ? Number(fd.get('pinnedResidentId')) : null,
          },
          t(lang, 'purchase_created_ok'),
        );
      });
    });
  }

  function openChooseBuyerModal(purchase) {
    const activeRes = data.residents.filter((r) => r.status === 'active');
    const body = `
      <p class="card-subtitle" style="margin-bottom:10px"><b>${esc(purchase.itemName)}</b></p>
      <div class="option-list">
        ${activeRes
          .map(
            (r) => `
            <button class="option-btn ${r.id === purchase.assignedResidentId ? 'option-btn-primary' : ''}" data-buyer-id="${r.id}">
              <span>${r.id === purchase.assignedResidentId ? '✅ ' : ''}${esc(r.label)}</span>
            </button>
          `,
          )
          .join('')}
        <button class="option-btn" data-buyer-id="0">
          <span>🙋 ${esc(t(lang, 'open'))}</span>
        </button>
      </div>
    `;

    openModal(t(lang, 'modal_choose_buyer_title'), body, (modalEl) => {
      modalEl.querySelectorAll('[data-buyer-id]').forEach((el) => {
        el.addEventListener('click', async () => {
          const rid = Number(el.dataset.buyerId);
          closeModal();
          await runAction(
            'purchaseAction',
            { action: 'reassignPurchase', purchaseId: purchase.id, residentId: rid || null },
            t(lang, 'purchase_reassigned_ok'),
          );
        });
      });
    });
  }

  function openBoughtModal(purchase) {
    const cur = purchase.currency || currency;
    const body = `
      <p class="card-subtitle" style="margin-bottom:10px"><b>${esc(purchase.itemName)}</b></p>
      <div class="field">
        <label>${esc(t(lang, 'field_cost_optional', { currency: cur }))}</label>
        <input type="text" inputmode="decimal" id="bought-cost-input" placeholder="250" />
      </div>
      <div class="list">
        <button class="btn btn-block" data-reimb="true">💰 ${esc(t(lang, 'btn_bought_reimb'))}</button>
        <button class="btn btn-secondary btn-block" data-reimb="false">✅ ${esc(t(lang, 'btn_no_reimb'))}</button>
      </div>
    `;

    openModal(t(lang, 'modal_bought_title'), body, (modalEl) => {
      modalEl.querySelectorAll('[data-reimb]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const costRaw = modalEl.querySelector('#bought-cost-input').value.trim();
          const requestReimbursement = btn.dataset.reimb === 'true';
          closeModal();
          await runAction(
            'purchaseAction',
            {
              action: 'markBought',
              purchaseId: purchase.id,
              costAmount: costRaw || null,
              requestReimbursement,
            },
            t(lang, 'purchase_bought_ok'),
          );
        });
      });
    });
  }

  function openCostModal(purchase) {
    const cur = purchase.currency || currency;
    const body = `
      <p class="card-subtitle" style="margin-bottom:10px"><b>${esc(purchase.itemName)}</b></p>
      <div class="field">
        <label>${esc(t(lang, 'field_cost_optional', { currency: cur }))}</label>
        <input type="text" inputmode="decimal" id="cost-edit-input" value="${purchase.costAmount != null ? esc(purchase.costAmount) : ''}" placeholder="250" />
      </div>
      <div class="list">
        <button class="btn btn-block" data-reimb="true">💰 ${esc(t(lang, 'btn_bought_reimb'))}</button>
        <button class="btn btn-secondary btn-block" data-reimb="false">✅ ${esc(t(lang, 'btn_no_reimb'))}</button>
      </div>
    `;

    openModal(t(lang, 'modal_cost_title'), body, (modalEl) => {
      modalEl.querySelectorAll('[data-reimb]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const costRaw = modalEl.querySelector('#cost-edit-input').value.trim();
          const requestReimbursement = btn.dataset.reimb === 'true';
          closeModal();
          await runAction(
            'purchaseAction',
            {
              action: 'saveCostAndReimb',
              purchaseId: purchase.id,
              costAmount: costRaw || null,
              requestReimbursement,
            },
            t(lang, 'purchase_cost_saved_ok'),
          );
        });
      });
    });
  }
}
