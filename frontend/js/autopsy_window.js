/**
 * autopsy_window.js
 * Win95-style Autopsy Tool window for NecroQuery.
 * ES2020+ — no external libraries, no transpilation.
 */

import { createWindow } from './window_manager.js';
import { send, onMessage } from './ws_client.js';

const SNAPSHOT_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

const autopsyHTML = `
<div style="display:flex;flex-direction:column;height:100%;gap:6px">
  <div class="win95-panel">
    <strong>🔬 Autopsy Tool</strong> — Schema &amp; Log Diff
  </div>
  <div class="win95-panel" style="display:flex;gap:4px;align-items:center">
    <input type="text" class="win95-textarea" id="ap-snapshot-name" placeholder="snapshot name" style="width:160px;height:22px;padding:2px 4px">
    <button class="win95-btn" id="ap-save-btn">📸 Save Snapshot</button>
  </div>
  <div class="win95-panel" style="display:flex;gap:4px;align-items:center">
    <select class="win95-textarea" id="ap-snap-a" style="height:22px;width:140px"><option value="">-- Snap A --</option></select>
    <select class="win95-textarea" id="ap-snap-b" style="height:22px;width:140px"><option value="">-- Snap B --</option></select>
    <button class="win95-btn" id="ap-diff-btn">⚡ Diff</button>
  </div>
  <div id="ap-error" class="win95-error-banner" style="display:none"></div>
  <div id="ap-diff-results" class="win95-inset" style="flex:1;overflow:auto;font-size:11px;padding:4px">
    <em style="color:#666">Save snapshots then diff to see changes.</em>
  </div>
</div>
`;

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

function rowBgForEntry(entry, forceRed = false) {
  if (forceRed || entry.is_spike) return 'background:#f8d7da;color:#721c24;font-weight:bold;';
  const kind = entry.kind ?? '';
  if (kind === 'added_table' || kind === 'added_column') return 'background:#d4edda;color:#155724;';
  if (kind === 'removed_table' || kind === 'removed_column') return 'background:#f8d7da;color:#721c24;';
  if (kind === 'type_changed') return 'background:#fff3cd;color:#856404;';
  return '';
}

function buildDiffTable(entries, forceRed = false) {
  if (!entries?.length) {
    return '<span style="color:#666">(none)</span>';
  }
  const rows = entries
    .map((e) => {
      const style = rowBgForEntry(e, forceRed);
      const label = e.label ?? e.item_name ?? '';
      const kind = e.kind ?? e.category ?? '';
      const detail = e.detail ?? '';
      return (
        `<tr style="${style}">` +
        `<td style="padding:2px 4px;border:1px solid #808080">${escapeHtml(kind)}</td>` +
        `<td style="padding:2px 4px;border:1px solid #808080">${escapeHtml(label)}</td>` +
        `<td style="padding:2px 4px;border:1px solid #808080">${escapeHtml(detail)}</td>` +
        `</tr>`
      );
    })
    .join('');

  return (
    `<table style="border-collapse:collapse;width:100%">` +
    `<thead><tr>` +
    `<th style="padding:2px 4px;border:1px solid #808080;text-align:left">Kind</th>` +
    `<th style="padding:2px 4px;border:1px solid #808080;text-align:left">Item</th>` +
    `<th style="padding:2px 4px;border:1px solid #808080;text-align:left">Detail</th>` +
    `</tr></thead>` +
    `<tbody>${rows}</tbody>` +
    `</table>`
  );
}

function renderDiff(windowEl, msg) {
  const resultsEl = windowEl.querySelector('#ap-diff-results');
  if (!resultsEl) return;

  const diff = msg.diff ?? msg;
  const a = escapeHtml(msg.snapshot_a_name ?? 'Snap A');
  const b = escapeHtml(msg.snapshot_b_name ?? 'Snap B');

  const sections = [];
  if (diff.error_spikes?.length) {
    sections.push({
      heading: '🚨 Error Spikes (delta > +10)',
      html: buildDiffTable(diff.error_spikes, true),
    });
  }
  sections.push(
    { heading: '➕ Added Tables', html: buildDiffTable(diff.added_tables) },
    { heading: '➖ Removed Tables', html: buildDiffTable(diff.removed_tables) },
    { heading: '✏️ Column Changes', html: buildDiffTable(diff.column_changes) },
    { heading: '📊 Log Deltas', html: buildDiffTable(diff.log_deltas) }
  );

  const sectionsHtml = sections
    .map(
      ({ heading, html }) =>
        `<div style="margin-bottom:6px"><strong>${heading}</strong><br>${html}</div>`
    )
    .join('');

  resultsEl.innerHTML =
    `<div style="margin-bottom:4px;color:#000080"><strong>Diff:</strong> ${a} → ${b}</div>` +
    sectionsHtml;
}

function wireAutopsy(windowEl) {
  const nameInput   = windowEl.querySelector('#ap-snapshot-name');
  const saveBtn     = windowEl.querySelector('#ap-save-btn');
  const snapASelect = windowEl.querySelector('#ap-snap-a');
  const snapBSelect = windowEl.querySelector('#ap-snap-b');
  const diffBtn     = windowEl.querySelector('#ap-diff-btn');

  saveBtn?.addEventListener('click', () => {
    setError(windowEl, null);
    const name = nameInput?.value?.trim() ?? '';
    if (!SNAPSHOT_NAME_RE.test(name)) {
      setError(windowEl, 'Snapshot name must be 1–64 characters: letters, digits, underscores, or hyphens only.');
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = '⏳ Saving…';
    send('save_snapshot', { name });
  });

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

  onMessage('snapshot_saved', (msg) => {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '📸 Save Snapshot';
    }
    const name = msg.name ?? '';
    for (const select of [snapASelect, snapBSelect]) {
      if (!select) continue;
      if (!Array.from(select.options).some((opt) => opt.value === name)) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        select.appendChild(opt);
      }
    }
    if (nameInput) nameInput.value = '';
    const resultsEl = windowEl.querySelector('#ap-diff-results');
    if (resultsEl) {
      resultsEl.innerHTML = `<span style="color:#007700">✅ Snapshot saved: ${escapeHtml(name)}</span>`;
    }
  });

  onMessage('diff_result', (msg) => {
    if (diffBtn) {
      diffBtn.disabled = false;
      diffBtn.textContent = '⚡ Diff';
    }
    setError(windowEl, null);
    renderDiff(windowEl, msg);
  });

  onMessage('error', (msg) => {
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

document.addEventListener('open-autopsy-window', () => {
  const windowEl = createWindow('autopsy', '🔬 Autopsy Tool', autopsyHTML, {
    width: 520,
    height: 460,
  });

  if (windowEl.dataset.autopsyWired) return;
  windowEl.dataset.autopsyWired = 'true';

  wireAutopsy(windowEl);
});
