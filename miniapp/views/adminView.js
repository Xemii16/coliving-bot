import { t, esc } from '../i18n.js';
import { confirmDialog } from '../api.js';

const SUBTABS = ['overview', 'checkoff', 'residents', 'rooms', 'schedule', 'specials', 'purchases'];

function safePreviewText(htmlStr) {
  return String(htmlStr || '')
    .replace(/<a[^>]*>(.*?)<\/a>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:b|i|code|strong|em)>/gi, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');
}

export function renderAdminView(state, ctx) {
  const { data, lang, adminSubTab } = state;
  const { openModal, closeModal, runAction, setAdminSubTab } = ctx;

  const subNav = `
    <div class="subtabs">
      ${SUBTABS.map(
        (tab) =>
          `<button class="subtab-pill ${adminSubTab === tab ? 'active' : ''}" data-subtab="${tab}">${esc(t(lang, `adm_tab_${tab}`))}</button>`,
      ).join('')}
    </div>
  `;

  let bodyView = { html: '', bind() {} };
  if (adminSubTab === 'overview') bodyView = renderOverview();
  else if (adminSubTab === 'checkoff') bodyView = renderCheckoff();
  else if (adminSubTab === 'residents') bodyView = renderResidents();
  else if (adminSubTab === 'rooms') bodyView = renderRooms();
  else if (adminSubTab === 'schedule') bodyView = renderSchedule();
  else if (adminSubTab === 'specials') bodyView = renderSpecials();
  else if (adminSubTab === 'purchases') bodyView = renderAdminPurchases();

  return {
    html: subNav + bodyView.html,
    bind(root) {
      root.querySelectorAll('[data-subtab]').forEach((btn) => {
        btn.addEventListener('click', () => setAdminSubTab(btn.dataset.subtab));
      });
      bodyView.bind(root);
    },
  };

  function renderOverview() {
    const activeRes = data.residents.filter((r) => r.status === 'active').length;
    const activeRooms = data.rooms.filter((r) => r.isActive).length;
    const activeSecs = data.rooms.reduce(
      (sum, r) => sum + (r.isActive ? r.sections.filter((s) => s.isActive).length : 0),
      0,
    );

    return {
      html: `
        <div class="card">
          <div class="kpi-grid kpi-grid-3">
            <div class="kpi-box"><div class="kpi-val">${activeRes}</div><div class="kpi-label">${esc(t(lang, 'adm_residents'))}</div></div>
            <div class="kpi-box"><div class="kpi-val">${activeRooms}</div><div class="kpi-label">${esc(t(lang, 'adm_rooms'))}</div></div>
            <div class="kpi-box"><div class="kpi-val">${activeSecs}</div><div class="kpi-label">${esc(t(lang, 'adm_sections'))}</div></div>
            <div class="kpi-box"><div class="kpi-val">${data.specialCleanings.length}</div><div class="kpi-label">${esc(t(lang, 'adm_specials'))}</div></div>
            <div class="kpi-box"><div class="kpi-val">${data.purchases.pending.length}</div><div class="kpi-label">${esc(t(lang, 'adm_pending_pur'))}</div></div>
            <div class="kpi-box"><div class="kpi-val">${data.purchases.unpaid.length}</div><div class="kpi-label">${esc(t(lang, 'adm_unpaid'))}</div></div>
          </div>
          <div class="divider"></div>
          <div class="list">
            <button class="btn btn-secondary btn-block" data-act="preview-sched">👀 ${esc(t(lang, 'btn_preview_schedule'))}</button>
            <button class="btn btn-block" data-act="generate-sched">🚀 ${esc(t(lang, 'btn_generate_schedule'))}</button>
          </div>
        </div>
        <div class="card">
          <div class="card-header" style="margin-bottom:0">
            <h3 class="card-title">🌐 ${esc(t(lang, 'adm_language'))}</h3>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm ${data.group.lang === 'en' ? '' : 'btn-secondary'}" data-act="set-lang" data-lang="en">EN</button>
              <button class="btn btn-sm ${data.group.lang === 'uk' ? '' : 'btn-secondary'}" data-act="set-lang" data-lang="uk">UK</button>
            </div>
          </div>
        </div>
      `,
      bind(root) {
        root.querySelector('[data-act="preview-sched"]')?.addEventListener('click', async () => {
          const res = await runAction('adminAction', { action: 'previewSchedule' }, null, { rawResult: true });
          if (res?.preview) {
            openModal(
              t(lang, 'preview_modal_title'),
              `<div class="preview-box">${esc(safePreviewText(res.preview))}</div>`,
            );
          }
        });
        root.querySelector('[data-act="generate-sched"]')?.addEventListener('click', async () => {
          if (!(await confirmDialog(t(lang, 'confirm_generate')))) return;
          await runAction('adminAction', { action: 'generateSchedule' }, t(lang, 'schedule_generated_ok'));
        });
        root.querySelectorAll('[data-act="set-lang"]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await runAction('adminAction', { action: 'setLanguage', lang: btn.dataset.lang }, t(lang, 'saved_ok'));
          });
        });
      },
    };
  }

  function renderCheckoff() {
    const items = data.activeCycle ? data.activeCycle.assignments.filter((a) => !a.isRest) : [];
    return {
      html: `
        <div class="card">
          <p class="card-subtitle" style="margin-bottom:10px">${esc(t(lang, 'checkoff_hint'))}</p>
          ${
            items.length === 0
              ? `<div class="empty-state">${esc(t(lang, 'checkoff_empty'))}</div>`
              : `<div class="list">
                  ${items
                    .map((a) => {
                      const icon = a.status === 'done' ? '✅' : a.status === 'redo' ? '🔄' : '⬜';
                      const cls =
                        a.status === 'done' ? 'chip-success' : a.status === 'redo' ? 'chip-danger' : '';
                      return `
                        <button class="option-btn" data-act="checkoff" data-id="${a.id}">
                          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis">
                            ${icon} ${esc(a.title)}<br />
                            <span style="font-size:12px;color:var(--hint);font-weight:500">${esc(a.residentLabel)}</span>
                          </span>
                          <span class="chip ${cls}">${esc(t(lang, a.status === 'done' ? (a.completedByAdmin ? 'status_done_admin' : 'status_done') : a.status === 'redo' ? 'status_redo' : 'status_pending'))}</span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      `,
      bind(root) {
        root.querySelectorAll('[data-act="checkoff"]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await runAction(
              'adminAction',
              { action: 'adminCheckoff', assignmentId: Number(btn.dataset.id) },
              t(lang, 'saved_ok'),
            );
          });
        });
      },
    };
  }

  function renderResidents() {
    return {
      html: `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button class="btn" data-act="add-res">➕ ${esc(t(lang, 'btn_add_resident'))}</button>
          <button class="btn btn-secondary" data-act="post-join">📣 ${esc(t(lang, 'btn_post_join'))}</button>
        </div>
        <div class="card">
          ${
            data.residents.length === 0
              ? `<div class="empty-state">${esc(t(lang, 'residents_empty'))}</div>`
              : `<div class="list">
                  ${data.residents
                    .map((r) => {
                      const stChip =
                        r.status === 'active'
                          ? `<span class="chip chip-success">🟢 ${esc(t(lang, 'active'))}</span>`
                          : r.status === 'paused'
                            ? `<span class="chip chip-warn">⏸ ${esc(t(lang, 'paused'))}</span>`
                            : `<span class="chip chip-accent">🆕 ${esc(t(lang, 'discovered'))}</span>`;
                      return `
                        <div class="item-row" style="flex-direction:column;align-items:stretch">
                          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                            <div class="item-title">${esc(r.label)}${r.isBotAdmin ? ' 👑' : ''}</div>
                            ${stChip}
                          </div>
                          <div class="row-actions-below">
                            ${
                              r.status === 'discovered'
                                ? `<button class="btn btn-success btn-xs" data-act="res-approve" data-id="${r.id}">✅ ${esc(t(lang, 'btn_approve'))}</button>`
                                : `<button class="btn btn-secondary btn-xs" data-act="res-pause" data-id="${r.id}">${r.status === 'active' ? `⏸ ${esc(t(lang, 'btn_pause'))}` : `▶️ ${esc(t(lang, 'btn_resume'))}`}</button>`
                            }
                            <button class="btn btn-secondary btn-xs" data-act="res-num" data-id="${r.id}">🔢 ${esc(t(lang, 'btn_set_number'))}</button>
                            <button class="btn btn-secondary btn-xs" data-act="res-move" data-id="${r.id}" data-dir="-1">↑</button>
                            <button class="btn btn-secondary btn-xs" data-act="res-move" data-id="${r.id}" data-dir="1">↓</button>
                            ${r.tgUserId ? `<button class="btn btn-secondary btn-xs" data-act="res-admin" data-id="${r.id}">👑 ${r.isBotAdmin ? 'ON' : 'OFF'}</button>` : ''}
                            <button class="btn btn-danger btn-xs" data-act="res-del" data-id="${r.id}">🗑 ${esc(t(lang, 'btn_remove'))}</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      `,
      bind(root) {
        root.querySelector('[data-act="post-join"]')?.addEventListener('click', async () => {
          await runAction('adminAction', { action: 'postJoinButton' }, t(lang, 'join_posted_ok'));
        });
        root.querySelector('[data-act="add-res"]')?.addEventListener('click', () => {
          openModal(
            t(lang, 'modal_add_res_title'),
            `
              <form id="add-res-form">
                <div class="field">
                  <label>${esc(t(lang, 'field_res_name'))}</label>
                  <input type="text" name="displayName" required maxlength="80" />
                </div>
                <div class="field">
                  <label>${esc(t(lang, 'field_res_number'))}</label>
                  <input type="text" name="contactNumber" maxlength="32" />
                </div>
                <button type="submit" class="btn btn-block">${esc(t(lang, 'add'))}</button>
              </form>
            `,
            (m) => {
              m.querySelector('#add-res-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                closeModal();
                await runAction(
                  'adminAction',
                  {
                    action: 'addResident',
                    displayName: String(fd.get('displayName') || '').trim(),
                    contactNumber: String(fd.get('contactNumber') || '').trim() || null,
                  },
                  t(lang, 'saved_ok'),
                );
              });
            },
          );
        });
        root.querySelectorAll('[data-act="res-approve"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'approveResident', residentId: Number(b.dataset.id) }, t(lang, 'saved_ok')),
          ),
        );
        root.querySelectorAll('[data-act="res-pause"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'toggleResidentPause', residentId: Number(b.dataset.id) }, t(lang, 'saved_ok')),
          ),
        );
        root.querySelectorAll('[data-act="res-move"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'reorderResident', residentId: Number(b.dataset.id), direction: Number(b.dataset.dir) }),
          ),
        );
        root.querySelectorAll('[data-act="res-admin"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'toggleBotAdmin', residentId: Number(b.dataset.id) }, t(lang, 'saved_ok')),
          ),
        );
        root.querySelectorAll('[data-act="res-num"]').forEach((b) =>
          b.addEventListener('click', () => {
            const r = data.residents.find((x) => x.id === Number(b.dataset.id));
            if (!r) return;
            openModal(
              t(lang, 'modal_res_num_title'),
              `
                <p class="card-subtitle" style="margin-bottom:8px">${esc(r.label)}</p>
                <form id="res-num-form">
                  <div class="field">
                    <label>${esc(t(lang, 'field_clear_hint'))}</label>
                    <input type="text" name="contactNumber" maxlength="32" value="${esc(r.contactNumber || '')}" />
                  </div>
                  <button type="submit" class="btn btn-block">${esc(t(lang, 'save'))}</button>
                </form>
              `,
              (m) => {
                m.querySelector('#res-num-form').addEventListener('submit', async (e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  closeModal();
                  await runAction(
                    'adminAction',
                    {
                      action: 'setResidentNumber',
                      residentId: r.id,
                      contactNumber: String(fd.get('contactNumber') || '').trim() || null,
                    },
                    t(lang, 'saved_ok'),
                  );
                });
              },
            );
          }),
        );
        root.querySelectorAll('[data-act="res-del"]').forEach((b) =>
          b.addEventListener('click', async () => {
            if (!(await confirmDialog(t(lang, 'confirm_remove_res')))) return;
            await runAction('adminAction', { action: 'removeResident', residentId: Number(b.dataset.id) }, t(lang, 'deleted_ok'));
          }),
        );
      },
    };
  }

  function renderRooms() {
    const renderSecRow = (s) => `
      <div class="nested-section-row">
        <div class="item-main">
          <div class="item-title" style="font-size:13.5px">${s.isActive ? '🟢' : '⚪'} ${esc(s.name)}</div>
        </div>
        <div class="item-actions">
          <button class="btn btn-ghost btn-xs" data-act="sec-move" data-id="${s.id}" data-dir="-1">↑</button>
          <button class="btn btn-ghost btn-xs" data-act="sec-move" data-id="${s.id}" data-dir="1">↓</button>
          <button class="btn btn-secondary btn-xs" data-act="sec-ren" data-id="${s.id}">✏️</button>
          <button class="btn btn-secondary btn-xs" data-act="sec-tog" data-id="${s.id}">${s.isActive ? '⏸' : '▶️'}</button>
          <button class="btn btn-danger btn-xs" data-act="sec-del" data-id="${s.id}">🗑</button>
        </div>
      </div>
    `;

    return {
      html: `
        <button class="btn btn-block" data-act="add-room">➕ ${esc(t(lang, 'btn_add_room'))}</button>
        ${
          data.rooms.length === 0 && data.orphanSections.length === 0
            ? `<div class="card"><div class="empty-state">${esc(t(lang, 'rooms_empty'))}</div></div>`
            : data.rooms
                .map(
                  (rm) => `
                  <div class="card">
                    <div class="card-header" style="margin-bottom:6px">
                      <h3 class="card-title">🏠 ${esc(rm.name)} ${rm.isActive ? '' : `<span class="chip chip-warn">${esc(t(lang, 'room_inactive'))}</span>`}</h3>
                      <div class="item-actions">
                        <button class="btn btn-ghost btn-xs" data-act="rm-move" data-id="${rm.id}" data-dir="-1">↑</button>
                        <button class="btn btn-ghost btn-xs" data-act="rm-move" data-id="${rm.id}" data-dir="1">↓</button>
                        <button class="btn btn-secondary btn-xs" data-act="rm-ren" data-id="${rm.id}">✏️</button>
                        <button class="btn btn-secondary btn-xs" data-act="rm-tog" data-id="${rm.id}">${rm.isActive ? '⏸' : '▶️'}</button>
                        <button class="btn btn-danger btn-xs" data-act="rm-del" data-id="${rm.id}">🗑</button>
                      </div>
                    </div>
                    <div class="nested-sections">
                      ${
                        rm.sections.length === 0
                          ? `<div class="item-meta" style="padding:4px 2px">${esc(t(lang, 'room_no_sections'))}</div>`
                          : rm.sections.map(renderSecRow).join('')
                      }
                      <button class="btn btn-soft btn-sm btn-block" data-act="add-sec" data-room="${rm.id}">➕ ${esc(t(lang, 'btn_add_section'))}</button>
                    </div>
                  </div>
                `,
                )
                .join('')
        }
        ${
          data.orphanSections.length
            ? `<div class="card">
                 <div class="card-header"><h3 class="card-title">${esc(t(lang, 'room_orphan_title'))}</h3></div>
                 <div class="list">${data.orphanSections.map(renderSecRow).join('')}</div>
               </div>`
            : ''
        }
      `,
      bind(root) {
        const promptNameModal = (title, label, initial, onSave) => {
          openModal(
            title,
            `
              <form id="name-form">
                <div class="field">
                  <label>${esc(label)}</label>
                  <input type="text" name="name" required maxlength="80" value="${esc(initial || '')}" />
                </div>
                <button type="submit" class="btn btn-block">${esc(t(lang, 'save'))}</button>
              </form>
            `,
            (m) => {
              m.querySelector('#name-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                const val = String(new FormData(e.currentTarget).get('name') || '').trim();
                closeModal();
                await onSave(val);
              });
            },
          );
        };

        root.querySelector('[data-act="add-room"]')?.addEventListener('click', () =>
          promptNameModal(t(lang, 'modal_add_room_title'), t(lang, 'field_room_name'), '', (name) =>
            runAction('adminAction', { action: 'addRoom', name }, t(lang, 'saved_ok')),
          ),
        );
        root.querySelectorAll('[data-act="rm-ren"]').forEach((b) =>
          b.addEventListener('click', () => {
            const rm = data.rooms.find((x) => x.id === Number(b.dataset.id));
            if (!rm) return;
            promptNameModal(t(lang, 'modal_rename_room_title'), t(lang, 'field_room_name'), rm.name, (name) =>
              runAction('adminAction', { action: 'renameRoom', roomId: rm.id, name }, t(lang, 'saved_ok')),
            );
          }),
        );
        root.querySelectorAll('[data-act="rm-tog"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'toggleRoomActive', roomId: Number(b.dataset.id) }, t(lang, 'saved_ok')),
          ),
        );
        root.querySelectorAll('[data-act="rm-move"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'reorderRoom', roomId: Number(b.dataset.id), direction: Number(b.dataset.dir) }),
          ),
        );
        root.querySelectorAll('[data-act="rm-del"]').forEach((b) =>
          b.addEventListener('click', async () => {
            if (!(await confirmDialog(t(lang, 'confirm_delete_room')))) return;
            await runAction('adminAction', { action: 'deleteRoom', roomId: Number(b.dataset.id) }, t(lang, 'deleted_ok'));
          }),
        );

        root.querySelectorAll('[data-act="add-sec"]').forEach((b) =>
          b.addEventListener('click', () => {
            const roomId = Number(b.dataset.room);
            promptNameModal(t(lang, 'modal_add_sec_title'), t(lang, 'field_sec_name'), '', (name) =>
              runAction('adminAction', { action: 'addSection', roomId, name }, t(lang, 'saved_ok')),
            );
          }),
        );
        root.querySelectorAll('[data-act="sec-ren"]').forEach((b) =>
          b.addEventListener('click', () => {
            const sid = Number(b.dataset.id);
            const allSecs = [...data.rooms.flatMap((r) => r.sections), ...data.orphanSections];
            const sec = allSecs.find((x) => x.id === sid);
            if (!sec) return;
            promptNameModal(t(lang, 'modal_rename_sec_title'), t(lang, 'field_sec_name'), sec.name, (name) =>
              runAction('adminAction', { action: 'renameSection', sectionId: sid, name }, t(lang, 'saved_ok')),
            );
          }),
        );
        root.querySelectorAll('[data-act="sec-tog"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'toggleSectionActive', sectionId: Number(b.dataset.id) }, t(lang, 'saved_ok')),
          ),
        );
        root.querySelectorAll('[data-act="sec-move"]').forEach((b) =>
          b.addEventListener('click', () =>
            runAction('adminAction', { action: 'reorderSection', sectionId: Number(b.dataset.id), direction: Number(b.dataset.dir) }),
          ),
        );
        root.querySelectorAll('[data-act="sec-del"]').forEach((b) =>
          b.addEventListener('click', async () => {
            if (!(await confirmDialog(t(lang, 'confirm_delete_section')))) return;
            await runAction('adminAction', { action: 'deleteSection', sectionId: Number(b.dataset.id) }, t(lang, 'deleted_ok'));
          }),
        );
      },
    };
  }

  function renderSchedule() {
    const g = data.group;
    const tzInPresets = data.timezones.includes(g.timezone);
    return {
      html: `
        <div class="card">
          <h3 class="card-title" style="margin-bottom:10px">🔄 ${esc(t(lang, 'sec_rotation'))}</h3>
          <form id="rot-form">
            <div class="field">
              <label>${esc(t(lang, 'sec_rotation'))}</label>
              <select name="rotationMode">
                <option value="auto_balance" ${g.rotationMode === 'auto_balance' ? 'selected' : ''}>${esc(t(lang, 'mode_auto_balance'))}</option>
                <option value="shift" ${g.rotationMode === 'shift' ? 'selected' : ''}>${esc(t(lang, 'mode_shift'))}</option>
                <option value="smart_random" ${g.rotationMode === 'smart_random' ? 'selected' : ''}>${esc(t(lang, 'mode_smart_random'))}</option>
              </select>
            </div>
            <div class="field">
              <label>${esc(t(lang, 'field_shift_step'))}</label>
              <input type="number" name="shiftStep" min="1" max="10" value="${esc(g.shiftStep)}" />
            </div>
            <div class="item-meta" style="margin-bottom:10px">${esc(t(lang, 'offset_label', { offset: g.rotationOffset }))}</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              <button type="submit" class="btn">${esc(t(lang, 'save'))}</button>
              <button type="button" class="btn btn-secondary" data-act="reset-offset">${esc(t(lang, 'btn_reset_offset'))}</button>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">⏰ ${esc(t(lang, 'sec_cadence'))}</h3>
          </div>
          ${g.nextRunFormatted ? `<div class="chip chip-accent" style="margin-bottom:10px">${esc(t(lang, 'next_run_label'))}: ${esc(g.nextRunFormatted)}</div>` : ''}
          <form id="cad-form">
            <div class="field">
              <label>${esc(t(lang, 'field_cadence_type'))}</label>
              <select name="cadenceType">
                <option value="manual" ${g.cadenceType === 'manual' ? 'selected' : ''}>${esc(t(lang, 'cadence_manual'))}</option>
                <option value="weekly" ${g.cadenceType === 'weekly' ? 'selected' : ''}>${esc(t(lang, 'cadence_weekly'))}</option>
                <option value="biweekly" ${g.cadenceType === 'biweekly' ? 'selected' : ''}>${esc(t(lang, 'cadence_biweekly'))}</option>
                <option value="every_n_days" ${g.cadenceType === 'every_n_days' ? 'selected' : ''}>${esc(t(lang, 'cadence_every_n_days'))}</option>
              </select>
            </div>
            <div class="field-row">
              <div class="field">
                <label>${esc(t(lang, 'field_day_of_week'))}</label>
                <select name="scheduleDow">
                  ${[0, 1, 2, 3, 4, 5, 6]
                    .map((d) => `<option value="${d}" ${g.scheduleDow === d ? 'selected' : ''}>${esc(t(lang, `dow_${d}`))}</option>`)
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label>${esc(t(lang, 'field_hour'))}</label>
                <input type="number" name="scheduleHour" min="0" max="23" value="${esc(g.scheduleHour)}" />
              </div>
            </div>
            <div class="field">
              <label>${esc(t(lang, 'field_interval_days'))}</label>
              <input type="number" name="cadenceDays" min="1" max="90" value="${esc(g.cadenceDays)}" />
            </div>
            <div class="field">
              <label>${esc(t(lang, 'field_timezone'))}</label>
              <select name="timezonePreset">
                ${data.timezones.map((tz) => `<option value="${esc(tz)}" ${g.timezone === tz ? 'selected' : ''}>${esc(tz)}</option>`).join('')}
                ${!tzInPresets ? `<option value="${esc(g.timezone)}" selected>${esc(g.timezone)}</option>` : ''}
              </select>
            </div>
            <div class="field">
              <label>${esc(t(lang, 'field_timezone_custom'))}</label>
              <input type="text" name="timezoneCustom" placeholder="e.g. Europe/Warsaw" />
            </div>
            <div class="field">
              <label>${esc(t(lang, 'field_deadline_mode'))}</label>
              <select name="deadlineMode">
                <option value="next_schedule" ${(g.deadlineMode || 'next_schedule') === 'next_schedule' ? 'selected' : ''}>${esc(t(lang, 'dl_next_schedule'))}</option>
                <option value="fixed_hours" ${g.deadlineMode === 'fixed_hours' ? 'selected' : ''}>${esc(t(lang, 'dl_fixed_hours'))}</option>
              </select>
            </div>
            <div class="field-row">
              <div class="field">
                <label>${esc(t(lang, 'field_deadline_hours'))}</label>
                <input type="number" name="deadlineHours" min="12" max="336" value="${esc(g.deadlineHours)}" />
              </div>
              <div class="field">
                <label>${esc(t(lang, 'field_reminder_hours'))}</label>
                <input type="number" name="reminderBeforeHours" min="0" max="168" value="${esc(g.reminderBeforeHours)}" />
              </div>
            </div>
            <div class="switch-row">
              <div class="label-wrap">
                <div class="switch-title">${esc(t(lang, 'toggle_overdue_ping'))}</div>
                <div class="switch-desc">${esc(t(lang, 'toggle_overdue_desc'))}</div>
              </div>
              <input type="checkbox" class="toggle" name="overduePingEnabled" ${g.overduePingEnabled ? 'checked' : ''} />
            </div>
            <button type="submit" class="btn btn-block">${esc(t(lang, 'save'))}</button>
          </form>
        </div>
      `,
      bind(root) {
        root.querySelector('#rot-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          await runAction(
            'adminAction',
            {
              action: 'updateRotation',
              rotationMode: String(fd.get('rotationMode')),
              shiftStep: Number(fd.get('shiftStep')),
            },
            t(lang, 'saved_ok'),
          );
        });
        root.querySelector('[data-act="reset-offset"]')?.addEventListener('click', () =>
          runAction('adminAction', { action: 'updateRotation', resetOffset: true }, t(lang, 'saved_ok')),
        );
        root.querySelector('#cad-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const customTz = String(fd.get('timezoneCustom') || '').trim();
          await runAction(
            'adminAction',
            {
              action: 'updateCadence',
              cadenceType: String(fd.get('cadenceType')),
              scheduleDow: Number(fd.get('scheduleDow')),
              scheduleHour: Number(fd.get('scheduleHour')),
              cadenceDays: Number(fd.get('cadenceDays')),
              timezone: customTz || String(fd.get('timezonePreset')),
              deadlineMode: String(fd.get('deadlineMode')),
              deadlineHours: Number(fd.get('deadlineHours')),
              reminderBeforeHours: Number(fd.get('reminderBeforeHours')),
              overduePingEnabled: Boolean(fd.get('overduePingEnabled')),
            },
            t(lang, 'saved_ok'),
          );
        });
      },
    };
  }

  function renderSpecials() {
    const allSecs = [
      ...data.rooms.flatMap((r) => r.sections.map((s) => ({ ...s, label: `${r.name} — ${s.name}` }))),
      ...data.orphanSections.map((s) => ({ ...s, label: s.name })),
    ];
    const activeRes = data.residents.filter((r) => r.status === 'active');

    return {
      html: `
        <button class="btn btn-block" data-act="add-sp">➕ ${esc(t(lang, 'btn_add_special'))}</button>
        <div class="card">
          ${
            data.specialCleanings.length === 0
              ? `<div class="empty-state">${esc(t(lang, 'specials_empty'))}</div>`
              : `<div class="list">
                  ${data.specialCleanings
                    .map(
                      (sp) => `
                      <div class="item-row item-row-compact">
                        <div class="item-main">
                          <div class="item-title">✨ ${esc(sp.title)}</div>
                          <div class="item-meta">
                            ${esc(sp.attachSectionTitle || t(lang, 'sp_standalone'))} ·
                            ${esc(sp.repeatEveryCycles ? t(lang, 'sp_repeat', { n: sp.repeatEveryCycles }) : t(lang, 'sp_oneoff'))} ·
                            ${esc(sp.pinnedResidentLabel || t(lang, 'auto_rotate'))}
                          </div>
                        </div>
                        <button class="btn btn-danger btn-xs" data-act="del-sp" data-id="${sp.id}">🗑</button>
                      </div>
                    `,
                    )
                    .join('')}
                </div>`
          }
        </div>
      `,
      bind(root) {
        root.querySelector('[data-act="add-sp"]')?.addEventListener('click', () => {
          openModal(
            t(lang, 'modal_add_special_title'),
            `
              <form id="sp-form">
                <div class="field">
                  <label>${esc(t(lang, 'field_sp_title'))}</label>
                  <input type="text" name="title" required maxlength="120" />
                </div>
                <div class="field">
                  <label>${esc(t(lang, 'field_sp_attach'))}</label>
                  <select name="attachSectionId">
                    <option value="">${esc(t(lang, 'sp_standalone'))}</option>
                    ${allSecs.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label>${esc(t(lang, 'field_sp_repeat'))}</label>
                  <input type="number" name="repeatEveryCycles" min="0" max="52" value="0" />
                </div>
                <div class="field">
                  <label>${esc(t(lang, 'field_sp_assignee'))}</label>
                  <select name="pinnedResidentId">
                    <option value="">${esc(t(lang, 'auto_rotate'))}</option>
                    ${activeRes.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join('')}
                  </select>
                </div>
                <button type="submit" class="btn btn-block">${esc(t(lang, 'add'))}</button>
              </form>
            `,
            (m) => {
              m.querySelector('#sp-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const rep = Number(fd.get('repeatEveryCycles'));
                closeModal();
                await runAction(
                  'adminAction',
                  {
                    action: 'addSpecial',
                    title: String(fd.get('title') || '').trim(),
                    attachSectionId: fd.get('attachSectionId') ? Number(fd.get('attachSectionId')) : null,
                    repeatEveryCycles: rep > 0 ? rep : null,
                    pinnedResidentId: fd.get('pinnedResidentId') ? Number(fd.get('pinnedResidentId')) : null,
                  },
                  t(lang, 'saved_ok'),
                );
              });
            },
          );
        });
        root.querySelectorAll('[data-act="del-sp"]').forEach((b) =>
          b.addEventListener('click', async () => {
            if (!(await confirmDialog(t(lang, 'confirm_delete_special')))) return;
            await runAction('adminAction', { action: 'deleteSpecial', specialId: Number(b.dataset.id) }, t(lang, 'deleted_ok'));
          }),
        );
      },
    };
  }

  function renderAdminPurchases() {
    const g = data.group;
    const activeRes = data.residents.filter((r) => r.status === 'active');
    const curInPresets = data.currencies.includes(g.currency);

    return {
      html: `
        <div class="card">
          <h3 class="card-title" style="margin-bottom:10px">💰 ${esc(t(lang, 'sec_purchase_settings'))}</h3>
          <form id="pur-set-form">
            <div class="field">
              <label>${esc(t(lang, 'field_treasurer'))}</label>
              <select name="treasurerResidentId">
                <option value="">${esc(t(lang, 'none'))}</option>
                ${activeRes
                  .map((r) => `<option value="${r.id}" ${g.treasurerResidentId === r.id ? 'selected' : ''}>${esc(r.label)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="field-row">
              <div class="field">
                <label>${esc(t(lang, 'field_currency'))}</label>
                <select name="currencyPreset">
                  ${data.currencies.map((c) => `<option value="${esc(c)}" ${g.currency === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
                  ${!curInPresets ? `<option value="${esc(g.currency)}" selected>${esc(g.currency)}</option>` : ''}
                </select>
              </div>
              <div class="field">
                <label>${esc(t(lang, 'field_currency_custom'))}</label>
                <input type="text" name="currencyCustom" maxlength="8" placeholder="GBP" />
              </div>
            </div>
            <div class="switch-row">
              <div class="label-wrap">
                <div class="switch-title">${esc(t(lang, 'toggle_allow_res_buy'))}</div>
              </div>
              <input type="checkbox" class="toggle" name="allowResidentPurchases" ${g.allowResidentPurchases ? 'checked' : ''} />
            </div>
            <button type="submit" class="btn btn-block">${esc(t(lang, 'save'))}</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🔁 ${esc(t(lang, 'sec_purchase_rules'))}</h3>
            <button class="btn btn-sm" data-act="add-rule">➕ ${esc(t(lang, 'add'))}</button>
          </div>
          ${
            data.purchaseRules.length === 0
              ? `<div class="empty-state">${esc(t(lang, 'rules_empty'))}</div>`
              : `<div class="list">
                  ${data.purchaseRules
                    .map(
                      (rule) => `
                      <div class="item-row item-row-compact">
                        <div class="item-main">
                          <div class="item-title">${esc(rule.itemName)}</div>
                          <div class="item-meta">
                            ${esc(t(lang, 'rule_every_n', { n: rule.cadenceInterval }))} ·
                            ${esc(rule.assignMode === 'pinned' ? rule.pinnedResidentLabel || t(lang, 'pinned') : t(lang, rule.assignMode))}
                            ${rule.nextDueFormatted ? ` · ${esc(t(lang, 'rule_next_due'))}: ${esc(rule.nextDueFormatted)}` : ''}
                          </div>
                        </div>
                        <button class="btn btn-danger btn-xs" data-act="del-rule" data-id="${rule.id}">🗑</button>
                      </div>
                    `,
                    )
                    .join('')}
                </div>`
          }
        </div>
      `,
      bind(root) {
        root.querySelector('#pur-set-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const customCur = String(fd.get('currencyCustom') || '').trim();
          await runAction(
            'adminAction',
            {
              action: 'updatePurchaseSettings',
              treasurerResidentId: fd.get('treasurerResidentId') ? Number(fd.get('treasurerResidentId')) : null,
              currency: customCur || String(fd.get('currencyPreset')),
              allowResidentPurchases: Boolean(fd.get('allowResidentPurchases')),
            },
            t(lang, 'saved_ok'),
          );
        });

        root.querySelector('[data-act="add-rule"]')?.addEventListener('click', () => {
          openModal(
            t(lang, 'modal_add_rule_title'),
            `
              <form id="rule-form">
                <div class="field">
                  <label>${esc(t(lang, 'field_item_name'))}</label>
                  <input type="text" name="itemName" required maxlength="120" />
                </div>
                <div class="field">
                  <label>${esc(t(lang, 'field_rule_days'))}</label>
                  <input type="number" name="cadenceInterval" min="1" max="365" value="14" required />
                </div>
                <div class="field">
                  <label>${esc(t(lang, 'field_assign_mode'))}</label>
                  <select name="assignMode" id="rule-assign-mode">
                    <option value="auto_rotate">🔄 ${esc(t(lang, 'auto_rotate'))}</option>
                    <option value="open">🙋 ${esc(t(lang, 'open'))}</option>
                    <option value="pinned">📌 ${esc(t(lang, 'pinned'))}</option>
                  </select>
                </div>
                <div class="field" id="rule-buyer-wrap" style="display:none">
                  <label>${esc(t(lang, 'field_buyer'))}</label>
                  <select name="pinnedResidentId">
                    ${activeRes.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join('')}
                  </select>
                </div>
                <button type="submit" class="btn btn-block">${esc(t(lang, 'add'))}</button>
              </form>
            `,
            (m) => {
              const modeSel = m.querySelector('#rule-assign-mode');
              const wrap = m.querySelector('#rule-buyer-wrap');
              modeSel.addEventListener('change', () => {
                wrap.style.display = modeSel.value === 'pinned' ? 'flex' : 'none';
              });
              m.querySelector('#rule-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const assignMode = String(fd.get('assignMode'));
                closeModal();
                await runAction(
                  'adminAction',
                  {
                    action: 'addPurchaseRule',
                    itemName: String(fd.get('itemName') || '').trim(),
                    cadenceInterval: Number(fd.get('cadenceInterval')),
                    assignMode,
                    pinnedResidentId: assignMode === 'pinned' ? Number(fd.get('pinnedResidentId')) : null,
                  },
                  t(lang, 'saved_ok'),
                );
              });
            },
          );
        });

        root.querySelectorAll('[data-act="del-rule"]').forEach((b) =>
          b.addEventListener('click', async () => {
            if (!(await confirmDialog(t(lang, 'confirm_delete_rule')))) return;
            await runAction('adminAction', { action: 'deletePurchaseRule', ruleId: Number(b.dataset.id) }, t(lang, 'deleted_ok'));
          }),
        );
      },
    };
  }
}
