/**
 * autopsy_window.js
 * Win95-style Autopsy Tool window for NecroQuery.
 * ES2020+ — no external libraries, no transpilation.
 *
 * Listens for the 'open-autopsy-window' custom event and creates a draggable
 * window that lets the user save named schema snapshots and diff two of them,
 * displaying the AutopsyDiff result in structured tables.
 */

import { createWindow } from './window_manager.js';
import { send, onMessage } from './ws_client.js';

// ─── Constants ───────────────────────────────────────────────────────────────

/** Only ASCII word chars and hyphens, 1–64 characters. */
const SNAPSHOT_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

// ─── Window HTML ─────────────────────────────────────────────────────────────

const autopsyHTML = `
<div style="display:flex;flex-direction:column;height:100%;gap:6px">
  <div class="win95-panel">
    <strong>🔬 Autopsy Tool</strong> — Schema &amp; Log Diff
  </div>
  <!-- Save snapshot -->
  <div class="win95-panel" style="display:flex;gap:4px;align-items:center">
    <input type="text" class="win95-textarea" id="ap-snapshot-name" placeholder="snapshot name" style="width:160px;height:22px;padding:2px 4px">
    <button class="win95-btn" id="ap-save-btn">📸 Save Snapshot</button>
  </div>
  <!-- Diff controls -->
  <div class="win95-panel" style="display:flex;gap:4px;align-items:center">
    <select class="win95-textarea" id="ap-snap-a" style="height:22px;width:140px"><option value="">-- Snap A --</option></select>
    <select class="win95-textarea" id="ap-snap-b" style="height:22px;width:140px"><option value="">-- Snap B --</option></select>
    <button class="win95-btn" id="ap-diff-btn">⚡ Diff</button>
  </div>
  <!-- Error -->
  <div id="ap-error" class="win95-error-banner" style="display:none"></div>
  <!-- Diff results -->
  <div id="ap-diff-results" class="win95-inset" style="flex:1;overflow:auto;font-size:11px;padding:4px">
    <em style="color:#666">Save snapshots then diff to see changes.</em>
  </div>
</div>
`;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Show or hide the error banner inside the autopsy window.
 * @param {HTMLElement} windowEl
 * @param {string|null} message  Pass null/'' to hide.
 */
function setError(windowEl, message) {
  const banner = windowEl.querySelector('#ap-error');
  if (!banner) return;
  if (message) {
    banner.textContent = message;
    banner.style.display = '';
  } else {
    banner.style.display = 'none';
    banner.textContent = '';
  }
}

/**
 * Build an HTML table from a list of DiffEntry-like objects.
 * Each object has { category, item_name, detail } fields.
 *
 * @param {Array<{category:string, item_name:string, detail:string}>} entries
 * @param {boolean} [highlight=false]  Apply red/bold style to every row.
 * @returns {string} HTML string
 */
function buildDiffTable(entries, highlight = false) {
  if (!entries?.length) {
    return '<span style="color:#666">(none)</span>';
  }

  const rowStyle = highlight
    ? ' style="color:#cc0000;font-weight:bold"'
    : '';

  const rows = entries
    .map(
      (e) =>
        `<tr${rowStyle}>` +
        `<td style="padding:1px 4px;border:1px solid #808080">${escapeHtml(e.category ?? '')}</td>` +
        `<td style="padding:1px 4px;border:1px solid #808080">${escapeHtml(e.item_name ?? '')}</td>` +
        `<td style="padding:1px 4px;border:1px solid #808080">${escapeHtml(e.detail ?? '')}</td>` +
        `</tr>`
    )
    .join('');

  return (
    `<table style="border-collapse:collapse;width:100%">` +
    `<thead><tr>` +
    `<th style="padding:1px 4px;border:1px solid #808080;text-align:left">Category</th>` +
    `<th style="padding:1px 4px;border:1px solid #808080;text-align:left">Item</th>` +
    `<th style="padding:1px 4px;border:1px solid #808080;text-align:left">Detail</th>` +
    `</tr></thead>` +
    `<tbody>${rows}</tbody>` +
    `</table>`
  );
}

/**
 * Build a table from the log_deltas dict.
 * Keys are serialised as "[file, severity]" tuples; values are integer deltas.
 *
 * @param {Object} deltas  e.g. { '["app.log","ERROR"]': 3, ... }
 * @returns {string} HTML string
 */
function buildLogDeltasTable(deltas) {
  if (!deltas || !Object.keys(deltas).length) {
    return '<span style="color:#666">(none)</span>';
  }

  const rows = Object.entries(deltas)
    .map(([key, delta]) => {
      let file = '';
      let severity = '';
      try {
        const parsed = JSON.parse(key);
        if (Array.isArray(parsed)) {
          [file, severity] = parsed.map(String);
        } else {
          file = String(key);
        }
      } catch {
        file = String(key);
      }
      const sign = delta > 0 ? '+' : '';
      return (
        `<tr>` +
        `<td style="padding:1px 4px;border:1px solid #808080">${escapeHtml(file)}</td>` +
        `<td style="padding:1px 4px;border:1px solid #808080">${escapeHtml(severity)}</td>` +
        `<td style="padding:1px 4px;border:1px solid #808080">${sign}${delta}</td>` +
        `</tr>`
      );
    })
    .join('');

  return (
    `<table style="border-collapse:collapse;width:100%">` +
    `<thead><tr>` +
    `<th style="padding:1px 4px;border:1px solid #808080;text-align:left">File</th>` +
    `<th style="padding:1px 4px;border:1px solid #808080;text-align:left">Severity</th>` +
    `<th style="padding:1px 4px;border:1px solid #808080;text-align:left">Delta</th>` +
    `</tr></thead>` +
    `<tbody>${rows}</tbody>` +
    `</table>`
  );
}

/**
 * Minimal HTML escaping to prevent XSS from server-supplied diff data.
 * @param {string} str
 * @returns {string}
 */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render an AutopsyDiff message into the results div.
 * @param {HTMLElement} windowEl
 * @param {object}      msg  The diff_result WebSocket message.
 */
function renderDiff(windowEl, msg) {
  const resultsEl = windowEl.querySelector('#ap-diff-results');
  if (!resultsEl) return;

  const a = escapeHtml(msg.snapshot_a_name ?? 'A');
  const b = escapeHtml(msg.snapshot_b_name ?? 'B');

  const sections = [
    {
      heading: '🔴 Error Spikes',
      html: buildDiffTable(msg.error_spikes, true),
    },
    {
      heading: '➕ Added Tables',
      html: buildDiffTable(msg.added_items),
    },
    {
      heading: '➖ Removed Tables',
      html: buildDiffTable(msg.removed_items),
    },
    {
      heading: '✏️ Column Changes',
      html: buildDiffTable(msg.changed_items),
    },
    {
      heading: '📊 Log Deltas',
      html: buildLogDeltasTable(msg.log_deltas),
    },
  ];

  const sectionsHtml = sections
    .map(
      ({ heading, html }) =>
        `<div style="margin-bottom:6px">` +
        `<strong>${heading}</strong><br>` +
        html +
        `</div>`
    )
    .join('');

  resultsEl.innerHTML =
    `<div style="margin-bottom:4px;color:#000080">` +
    `<strong>Diff:</strong> ${a} → ${b}` +
    `</div>` +
    sectionsHtml;
}

// ─── Wire interactions ────────────────────────────────────────────────────────

/**
 * Attach button handlers and WebSocket message listeners for the autopsy
 * window. Called once per window creation.
 *
 * @param {HTMLElement} windowEl
 */
function wireAutopsy(windowEl) {
  const nameInput  = windowEl.querySelector('#ap-snapshot-name');
  const saveBtn    = windowEl.querySelector('#ap-save-btn');
  const snapASelect = windowEl.querySelector('#ap-snap-a');
  const snapBSelect = windowEl.querySelector('#ap-snap-b');
  const diffBtn    = windowEl.querySelector('#ap-diff-btn');

  // ── Save snapshot ─────────────────────────────────────────────────────────
  saveBtn?.addEventListener('click', () => {
    setError(windowEl, null);
    const name = nameInput?.value?.trim() ?? '';

    if (!SNAPSHOT_NAME_RE.test(name)) {
      setError(
        windowEl,
        'Snapshot name must be 1–64 characters: letters, digits, underscores, or hyphens only.'
      );
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = '⏳ Saving…';
    send('save_snapshot', { name });
  });

  // ── Diff snapshots ────────────────────────────────────────────────────────
  diffBtn?.addEventListener('click', () => {
    setError(windowEl, null);
    const a = snapASelect?.value ?? '';
    const b = snapBSelect?.value ?? '';

    if (!a || !b) {
      setError(windowEl, 'Select both Snap A and Snap B before diffing.');
      return;
    }

    diffBtn.disabled = true;
    diffBtn.textContent = '⏳ Diffing…';
    send('diff_snapshots', { a, b });
  });

  // ── Incoming: snapshot_saved ──────────────────────────────────────────────
  onMessage('snapshot_saved', (msg) => {
    // Reset save button.
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '📸 Save Snapshot';
    }

    const name = msg.name ?? '';

    // Add option to both selects (avoid duplicates).
    for (const select of [snapASelect, snapBSelect]) {
      if (!select) continue;
      const exists = Array.from(select.options).some((opt) => opt.value === name);
      if (!exists) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        select.appendChild(opt);
      }
    }

    // Clear name input.
    if (nameInput) nameInput.value = '';

    // Show confirmation in results div.
    const resultsEl = windowEl.querySelector('#ap-diff-results');
    if (resultsEl) {
      resultsEl.innerHTML = `<span style="color:#007700">✅ Snapshot saved: ${escapeHtml(name)}</span>`;
    }
  });

  // ── Incoming: diff_result ─────────────────────────────────────────────────
  onMessage('diff_result', (msg) => {
    if (diffBtn) {
      diffBtn.disabled = false;
      diffBtn.textContent = '⚡ Diff';
    }
    setError(windowEl, null);
    renderDiff(windowEl, msg);
  });

  // ── Incoming: error ───────────────────────────────────────────────────────
  onMessage('error', (msg) => {
    // Reset any in-progress buttons.
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '📸 Save Snapshot';
    }
    if (diffBtn) {
      diffBtn.disabled = false;
      diffBtn.textContent = '⚡ Diff';
    }
    setError(windowEl, msg.message ?? msg.error ?? 'An unknown error occurred.');
  });
}

// ─── Event: open-autopsy-window ───────────────────────────────────────────────

document.addEventListener('open-autopsy-window', () => {
  const windowEl = createWindow('autopsy', '🔬 Autopsy Tool', autopsyHTML, {
    width: 500,
    height: 450,
  });

  // Guard: only wire once per window (createWindow returns the same element
  // when the window is already open).
  if (windowEl.dataset.autopsyWired) return;
  windowEl.dataset.autopsyWired = 'true';

  wireAutopsy(windowEl);
});
