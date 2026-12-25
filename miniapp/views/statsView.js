import { t, esc } from '../i18n.js';

export function renderStatsView(state) {
  const { data, lang } = state;
  const stats = data.stats || { totalCycles: 0, unpaidReimbursements: 0, rows: [] };
  const residentsById = new Map(data.residents.map((r) => [r.id, r]));

  const html = `
    <div class="kpi-grid">
      <div class="card kpi-box" style="margin:0">
        <div class="kpi-val">${esc(stats.totalCycles)}</div>
        <div class="kpi-label">${esc(t(lang, 'stats_cycles'))}</div>
      </div>
      <div class="card kpi-box" style="margin:0">
        <div class="kpi-val">${esc(stats.unpaidReimbursements)}</div>
        <div class="kpi-label">${esc(t(lang, 'stats_unpaid'))}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">📊 ${esc(t(lang, 'stats_leaderboard'))}</h3>
      </div>
      ${
        !stats.rows || stats.rows.length === 0
          ? `<div class="empty-state">${esc(t(lang, 'stats_empty'))}</div>`
          : `<div class="list">
              ${stats.rows
                .map((row) => {
                  const res = residentsById.get(row.residentId) || { displayName: row.displayName, id: row.residentId };
                  const label = res.label || row.displayName;
                  return `
                    <div class="item-row item-row-compact">
                      <div class="item-main">
                        <div class="item-title">${esc(label)}</div>
                        <div class="item-meta">${esc(t(lang, 'stats_line', row))}</div>
                      </div>
                      <span class="chip chip-success">${esc(row.done)}/${esc(row.assigned)}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
  `;

  return { html, bind() {} };
}
