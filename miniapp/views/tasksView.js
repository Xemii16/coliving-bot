import { t, esc } from '../i18n.js';

function statusChip(lang, asgn) {
  if (asgn.status === 'done') {
    const label = asgn.completedByAdmin ? t(lang, 'status_done_admin') : t(lang, 'status_done');
    return `<span class="chip chip-success">✅ ${esc(label)}</span>`;
  }
  if (asgn.status === 'redo') {
    return `<span class="chip chip-danger">🔄 ${esc(t(lang, 'status_redo'))}</span>`;
  }
  return `<span class="chip">⬜ ${esc(t(lang, 'status_pending'))}</span>`;
}

export function renderTasksView(state, ctx) {
  const { data, lang } = state;
  const { openModal, closeModal, runAction, toast } = ctx;
  const currentRes = data.currentResident;
  const cycle = data.activeCycle;
  const workItems = cycle ? cycle.assignments.filter((a) => !a.isRest) : [];
  const restItems = cycle ? cycle.assignments.filter((a) => a.isRest) : [];
  const myTasks = currentRes ? workItems.filter((a) => a.residentId === currentRes.id) : [];

  const parts = [];

  // Join banner if viewer is not yet active
  if (!currentRes || currentRes.status !== 'active') {
    parts.push(`
      <div class="card card-banner">
        <h3 class="card-title">🙋 ${esc(t(lang, 'join_banner_title'))}</h3>
        <p class="card-subtitle">${esc(t(lang, 'join_banner_desc'))}</p>
        <div style="margin-top:10px">
          <button class="btn btn-block" data-act="join-roster">${esc(t(lang, 'join_btn'))}</button>
        </div>
      </div>
    `);
  }

  // Incoming swap requests
  if (data.swaps.incoming.length > 0) {
    parts.push(`
      <div class="card card-warn">
        <div class="card-header">
          <h3 class="card-title">🔄 ${esc(t(lang, 'swaps_incoming_title'))}</h3>
          <span class="chip chip-warn">${data.swaps.incoming.length}</span>
        </div>
        <div class="list">
          ${data.swaps.incoming
            .map((sw) => {
              const badge =
                sw.mode === 'trade'
                  ? `<span class="chip chip-accent">${esc(t(lang, 'swap_badge_trade'))}</span>`
                  : `<span class="chip chip-warn">${esc(t(lang, 'swap_badge_cover'))}</span>`;
              const desc =
                sw.mode === 'trade'
                  ? t(lang, 'swap_wants_trade', {
                      from: sw.fromResidentLabel,
                      fromSec: sw.fromSectionTitle,
                      toSec: sw.toSectionTitle || '—',
                    })
                  : t(lang, 'swap_wants_cover', {
                      from: sw.fromResidentLabel,
                      fromSec: sw.fromSectionTitle,
                    });
              return `
                <div class="item-row" style="flex-direction:column;align-items:stretch">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                    <div class="item-title">${esc(desc)}</div>
                    ${badge}
                  </div>
                  ${
                    sw.canRespond
                      ? `<div class="row-actions-below">
                           <button class="btn btn-success btn-sm" data-act="swap-respond" data-id="${sw.id}" data-decision="accept">✅ ${esc(t(lang, 'btn_accept'))}</button>
                           <button class="btn btn-danger btn-sm" data-act="swap-respond" data-id="${sw.id}" data-decision="decline">❌ ${esc(t(lang, 'btn_decline'))}</button>
                         </div>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `);
  }

  // Outgoing swap requests
  if (data.swaps.outgoing.length > 0) {
    parts.push(`
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">📤 ${esc(t(lang, 'swaps_outgoing_title'))}</h3>
        </div>
        <div class="list">
          ${data.swaps.outgoing
            .map((sw) => {
              const desc =
                sw.mode === 'trade'
                  ? t(lang, 'swap_out_trade', {
                      to: sw.toResidentLabel,
                      fromSec: sw.fromSectionTitle,
                      toSec: sw.toSectionTitle || '—',
                    })
                  : t(lang, 'swap_out_cover', {
                      to: sw.toResidentLabel,
                      fromSec: sw.fromSectionTitle,
                    });
              return `
                <div class="item-row item-row-compact">
                  <div class="item-main">
                    <div class="item-title">${esc(desc)}</div>
                  </div>
                  ${
                    sw.canCancel
                      ? `<button class="btn btn-secondary btn-xs" data-act="swap-cancel" data-id="${sw.id}">${esc(t(lang, 'btn_cancel_req'))}</button>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `);
  }

  // My Tasks card
  parts.push(`
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">🧹 ${esc(t(lang, 'my_tasks_title'))}</h3>
        ${myTasks.length ? `<span class="chip">${myTasks.length}</span>` : ''}
      </div>
      ${
        myTasks.length === 0
          ? `<div class="empty-state">${esc(t(lang, 'my_tasks_empty'))}</div>`
          : `<div class="list">
              ${myTasks
                .map(
                  (a) => `
                  <div class="item-row" style="flex-direction:column;align-items:stretch">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                      <div class="item-title">${esc(a.title)}</div>
                      ${statusChip(lang, a)}
                    </div>
                    ${
                      a.status !== 'done'
                        ? `<div class="row-actions-below">
                             <button class="btn btn-success btn-sm" data-act="task-done" data-id="${a.id}">✅ ${esc(t(lang, 'btn_mark_done'))}</button>
                             <button class="btn btn-soft btn-sm" data-act="open-swap" data-id="${a.id}">🔄 ${esc(t(lang, 'btn_swap'))}</button>
                           </div>`
                        : ''
                    }
                  </div>
                `,
                )
                .join('')}
            </div>`
      }
    </div>
  `);

  // Active Cycle Board
  if (!cycle) {
    parts.push(`
      <div class="card">
        <div class="empty-state">📅 ${esc(t(lang, 'cycle_empty'))}</div>
      </div>
    `);
  } else {
    const pct = cycle.progress.total
      ? Math.round((cycle.progress.done / cycle.progress.total) * 100)
      : 0;
    const roomGroups = [];
    const roomIdx = new Map();
    const standalone = [];

    for (const a of workItems) {
      if (a.sectionId == null) {
        standalone.push(a);
        continue;
      }
      const key = a.roomName || '';
      if (!roomIdx.has(key)) {
        roomIdx.set(key, roomGroups.length);
        roomGroups.push({ roomName: a.roomName || null, items: [] });
      }
      roomGroups[roomIdx.get(key)].items.push(a);
    }

    const renderBoardRow = (a) => {
      const extra =
        Array.isArray(a.tasks) && a.tasks.length
          ? `<div class="item-meta">✨ + ${esc(a.tasks.join(', '))}</div>`
          : '';
      return `
        <div class="item-row item-row-compact">
          <div class="item-main">
            <div class="item-title">${esc(a.sectionName)}</div>
            <div class="item-meta">👤 ${esc(a.residentLabel)}</div>
            ${extra}
          </div>
          ${statusChip(lang, a)}
        </div>
      `;
    };

    parts.push(`
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">📋 ${esc(t(lang, 'cycle_title', { num: cycle.cycleNumber }))}</h3>
          <span class="chip chip-accent">${esc(t(lang, 'cycle_progress', cycle.progress))}</span>
        </div>
        <div class="meta-row">
          <span>🔄 ${esc(t(lang, 'cycle_rotation'))}: <b>${esc(t(lang, `mode_${cycle.rotationModeUsed}`))}</b></span>
          ${
            cycle.deadlineFormatted
              ? `<span>⏰ ${esc(t(lang, 'cycle_deadline'))}: <b>${esc(cycle.deadlineFormatted)}</b></span>`
              : ''
          }
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
        <div style="margin-top:10px">
          ${roomGroups
            .map(
              (rg) => `
              <div class="room-group">
                ${rg.roomName ? `<div class="room-heading">🏠 ${esc(rg.roomName)}</div>` : ''}
                <div class="list">${rg.items.map(renderBoardRow).join('')}</div>
              </div>
            `,
            )
            .join('')}
          ${
            standalone.length
              ? `<div class="room-group">
                   <div class="room-heading">✨ ${esc(t(lang, 'cycle_special_group'))}</div>
                   <div class="list">${standalone.map(renderBoardRow).join('')}</div>
                 </div>`
              : ''
          }
          ${
            restItems.length
              ? `<div class="divider"></div>
                 <div class="item-meta">😌 <b>${esc(t(lang, 'cycle_resting'))}:</b> ${esc(restItems.map((r) => r.residentLabel).join(', '))}</div>`
              : ''
          }
        </div>
      </div>
    `);
  }

  return {
    html: parts.join(''),
    bind(root) {
      root.querySelector('[data-act="join-roster"]')?.addEventListener('click', async () => {
        await runAction('residentAction', { action: 'joinRoster' }, t(lang, 'joined_ok'));
      });

      root.querySelectorAll('[data-act="task-done"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await runAction(
            'residentAction',
            { action: 'markTaskDone', assignmentId: Number(btn.dataset.id) },
            t(lang, 'task_done_ok'),
          );
        });
      });

      root.querySelectorAll('[data-act="swap-respond"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const decision = btn.dataset.decision;
          await runAction(
            'residentAction',
            { action: 'respondSwap', swapId: Number(btn.dataset.id), decision },
            decision === 'accept' ? t(lang, 'swap_accepted_ok') : t(lang, 'swap_declined_ok'),
          );
        });
      });

      root.querySelectorAll('[data-act="swap-cancel"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await runAction(
            'residentAction',
            { action: 'cancelSwap', swapId: Number(btn.dataset.id) },
            t(lang, 'swap_cancelled_ok'),
          );
        });
      });

      root.querySelectorAll('[data-act="open-swap"]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const asgn = workItems.find((a) => a.id === Number(btn.dataset.id));
          if (!asgn) return;
          openSwapPickerModal(asgn);
        });
      });
    },
  };

  function openSwapPickerModal(fromAsgn) {
    const others = data.residents.filter(
      (r) => r.status === 'active' && r.id !== fromAsgn.residentId,
    );
    if (others.length === 0) {
      toast(t(lang, 'swap_no_others'), 'error');
      return;
    }

    const body = `
      <p class="card-subtitle" style="margin-bottom:10px">${esc(t(lang, 'swap_pick_person', { sec: fromAsgn.title }))}</p>
      <div class="option-list">
        ${others
          .map((r) => {
            const targetTask = workItems.find((a) => a.status !== 'done' && a.residentId === r.id);
            const tag = targetTask
              ? `<span class="chip chip-accent">${esc(targetTask.title)}</span>`
              : `<span class="chip chip-warn">${esc(t(lang, 'swap_cover_suffix'))}</span>`;
            return `
              <button class="option-btn" data-pick-res="${r.id}" data-has-task="${targetTask ? '1' : '0'}">
                <span>${esc(r.label)}</span>
                ${tag}
              </button>
            `;
          })
          .join('')}
      </div>
    `;

    openModal(t(lang, 'swap_modal_title'), body, (modalEl) => {
      modalEl.querySelectorAll('[data-pick-res]').forEach((el) => {
        el.addEventListener('click', async () => {
          const toResId = Number(el.dataset.pickRes);
          const toRes = others.find((r) => r.id === toResId);
          const targetTask = workItems.find(
            (a) => a.status !== 'done' && a.residentId === toResId,
          );
          if (!targetTask) {
            closeModal();
            await runAction(
              'residentAction',
              {
                action: 'createSwap',
                fromAssignmentId: fromAsgn.id,
                toResidentId: toResId,
                mode: 'cover',
              },
              t(lang, 'swap_sent_ok'),
            );
            return;
          }
          openSwapModeModal(fromAsgn, toRes, targetTask);
        });
      });
    });
  }

  function openSwapModeModal(fromAsgn, toRes, targetTask) {
    const body = `
      <p class="card-subtitle" style="margin-bottom:12px">${esc(t(lang, 'swap_pick_mode', { sec: fromAsgn.title, to: toRes.label }))}</p>
      <div class="option-list">
        <button class="option-btn option-btn-primary" data-mode="trade">
          <span>🔄 ${esc(t(lang, 'swap_mode_trade', { target: targetTask.title }))}</span>
        </button>
        <button class="option-btn" data-mode="cover">
          <span>🤝 ${esc(t(lang, 'swap_mode_cover'))}</span>
        </button>
      </div>
    `;
    openModal(t(lang, 'swap_modal_title'), body, (modalEl) => {
      modalEl.querySelectorAll('[data-mode]').forEach((el) => {
        el.addEventListener('click', async () => {
          const mode = el.dataset.mode;
          closeModal();
          await runAction(
            'residentAction',
            {
              action: 'createSwap',
              fromAssignmentId: fromAsgn.id,
              toResidentId: toRes.id,
              mode,
            },
            t(lang, 'swap_sent_ok'),
          );
        });
      });
    });
  }
}
