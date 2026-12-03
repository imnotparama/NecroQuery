/**
 * query_terminal.js — NecroQuery SQL / NL query terminal window.
 *
 * Opens a split-pane Win95 window with:
 *  - Mode toggle: SQL mode / Natural Language mode
 *  - SQL textarea with Run button (also Ctrl+Enter)
 *  - NL textarea with Ask button, editable SQL preview, and Confirm & Run
 *  - Results grid with optional truncation banner
 *  - Export CSV / Export SQL buttons (delegated to window.NQ_exportCSV / NQ_exportSQL)
 *  - Incoming WebSocket messages: result, error, nl_preview, schema_update
 *
 * ES2020+ — no external libraries, no transpilation.
 * type="module" — imported by index.html.
 */

import { createWindow } from './window_manager.js';
import { send, onMessage } from './ws_client.js';

// ─── Terminal HTML ────────────────────────────────────────────────────────────

const terminalHTML = `
<div style="display:flex;flex-direction:column;height:100%;gap:4px">
  <!-- Mode toggle -->
  <div style="display:flex;gap:4px;align-items:center">
    <button class="win95-btn" id="qt-mode-sql" style="font-weight:bold">SQL</button>
    <button class="win95-btn" id="qt-mode-nl">Natural Language</button>
    <span id="qt-schema-info" style="font-size:10px;color:#444;margin-left:8px"></span>
  </div>
  <!-- Input area -->
  <div id="qt-sql-panel">
    <textarea class="win95-textarea" id="qt-sql-input" rows="4" placeholder="SELECT * FROM store.orders LIMIT 10"></textarea>
    <button class="win95-btn" id="qt-run-btn" style="margin-top:4px">&#9654; Run</button>
  </div>
  <div id="qt-nl-panel" style="display:none">
    <textarea class="win95-textarea" id="qt-nl-input" rows="3" placeholder="Show me all failed payments in the last hour"></textarea>
    <button class="win95-btn" id="qt-nl-submit" style="margin-top:4px">Ask</button>
    <div id="qt-nl-preview" style="display:none;margin-top:4px">
      <div class="win95-panel">
        <small>Generated SQL (review before running):</small>
        <div id="qt-nl-sql-preview" contenteditable="true" class="win95-inset" style="font-family:'Courier New';font-size:11px;padding:4px;min-height:40px"></div>
        <button class="win95-btn" id="qt-nl-confirm" style="margin-top:4px">&#9989; Confirm &amp; Run</button>
      </div>
    </div>
  </div>
  <!-- Error banner -->
  <div id="qt-error" class="win95-error-banner" style="display:none"></div>
  <!-- Results -->
  <div id="qt-results-wrap" class="win95-inset" style="flex:1;overflow:auto">
    <div id="qt-truncated-banner" style="display:none;background:#ffffaa;padding:4px;font-size:11px;border-bottom:1px solid #ccc"></div>
    <table class="results-table" id="qt-results-table">
      <thead id="qt-results-head"></thead>
      <tbody id="qt-results-body"></tbody>
    </table>
  </div>
  <!-- Export buttons -->
  <div style="display:flex;gap:4px">
    <button class="win95-btn" id="qt-export-csv">&#128190; Export CSV</button>
    <button class="win95-btn" id="qt-export-sql">&#128203; Export SQL</button>
  </div>
</div>
`;

// ─── Open terminal ────────────────────────────────────────────────────────────

/**
 * Create the terminal window (or restore it if already open) and wire all
 * event listeners and WS message handlers.
 */
function openTerminal() {
  const win = createWindow('query-terminal', '💀 NecroQuery Terminal', terminalHTML, {
    width: 700,
    height: 500,
  });

  // If the window was already open, createWindow restores it; rewiring would
  // double-attach listeners.  Guard with a flag on the element itself.
  if (win.dataset.qtWired === '1') return;
  win.dataset.qtWired = '1';

  wireTerminal();
}

// ─── Wire terminal ────────────────────────────────────────────────────────────

function wireTerminal() {
  // ── Mode toggle ──────────────────────────────────────────────────────────
  const btnSql    = document.getElementById('qt-mode-sql');
  const btnNl     = document.getElementById('qt-mode-nl');
  const sqlPanel  = document.getElementById('qt-sql-panel');
  const nlPanel   = document.getElementById('qt-nl-panel');

  function activateSqlMode() {
    sqlPanel.style.display = '';
    nlPanel.style.display  = 'none';
    btnSql.style.fontWeight = 'bold';
    btnNl.style.fontWeight  = '';
  }

  function activateNlMode() {
    sqlPanel.style.display = 'none';
    nlPanel.style.display  = '';
    btnNl.style.fontWeight  = 'bold';
    btnSql.style.fontWeight = '';
  }

  btnSql.addEventListener('click', activateSqlMode);
  btnNl.addEventListener('click', activateNlMode);

  // ── SQL run ──────────────────────────────────────────────────────────────
  const sqlInput  = document.getElementById('qt-sql-input');
  const runBtn    = document.getElementById('qt-run-btn');

  function runQuery() {
    const sql = sqlInput.value.trim();
    if (!sql) return;
    setRunning(runBtn, '⏳ Running…');
    clearError();
    send('query', { sql });
  }

  runBtn.addEventListener('click', runQuery);

  sqlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      runQuery();
    }
  });

  // ── NL submit ────────────────────────────────────────────────────────────
  const nlInput    = document.getElementById('qt-nl-input');
  const nlSubmit   = document.getElementById('qt-nl-submit');
  const nlPreview  = document.getElementById('qt-nl-preview');
  const nlSqlPrev  = document.getElementById('qt-nl-sql-preview');
  const nlConfirm  = document.getElementById('qt-nl-confirm');

  nlSubmit.addEventListener('click', () => {
    const prompt = nlInput.value.trim();
    if (!prompt) return;
    setRunning(nlSubmit, '⏳ Thinking…');
    clearError();
    send('nl_query', { prompt });
  });

  // ── Confirm NL ───────────────────────────────────────────────────────────
  nlConfirm.addEventListener('click', () => {
    const sql = nlSqlPrev.innerText.trim();
    if (!sql) return;
    setRunning(nlConfirm, '⏳ Running…');
    clearError();
    send('confirm_nl', { sql });
  });

  // ── Error banner helpers ─────────────────────────────────────────────────
  const errorBanner = document.getElementById('qt-error');

  function showError(message) {
    errorBanner.textContent = message;
    errorBanner.style.display = '';
  }

  function clearError() {
    errorBanner.style.display = 'none';
    errorBanner.textContent   = '';
  }

  // ── Results rendering ────────────────────────────────────────────────────
  const resultsHead     = document.getElementById('qt-results-head');
  const resultsBody     = document.getElementById('qt-results-body');
  const truncatedBanner = document.getElementById('qt-truncated-banner');

  function renderResult(msg) {
    // Clear previous results.
    resultsHead.innerHTML = '';
    resultsBody.innerHTML = '';

    // Render column headers.
    const headerRow = document.createElement('tr');
    for (const col of (msg.columns ?? [])) {
      const th = document.createElement('th');
      th.textContent = col;
      headerRow.appendChild(th);
    }
    resultsHead.appendChild(headerRow);

    // Render data rows.
    for (const row of (msg.rows ?? [])) {
      const tr = document.createElement('tr');
      for (const cell of row) {
        const td = document.createElement('td');
        // Treat null/undefined as empty string; everything else as string.
        td.textContent = cell == null ? '' : String(cell);
        tr.appendChild(td);
      }
      resultsBody.appendChild(tr);
    }

    // Truncation banner.
    if (msg.truncated) {
      const totalStr = (msg.total_rows ?? 0).toLocaleString();
      truncatedBanner.textContent = `Showing 10,000 of ${totalStr} rows`;
      truncatedBanner.style.display = '';
    } else {
      truncatedBanner.style.display = 'none';
    }
  }

  // ── Schema info ──────────────────────────────────────────────────────────
  const schemaInfo = document.getElementById('qt-schema-info');

  // ── Export buttons ───────────────────────────────────────────────────────
  document.getElementById('qt-export-csv').addEventListener('click', () => {
    window.NQ_exportCSV?.();
  });
  document.getElementById('qt-export-sql').addEventListener('click', () => {
    window.NQ_exportSQL?.();
  });

  // ── Loading-state helpers ────────────────────────────────────────────────
  /**
   * Put a button into a "running" state, storing its original label so we
   * can restore it later.
   *
   * @param {HTMLButtonElement} btn
   * @param {string} label
   */
  function setRunning(btn, label) {
    btn.dataset.originalText = btn.textContent;
    btn.textContent = label;
    btn.disabled = true;
  }

  /** Restore a button to its pre-running state. */
  function restoreButtons() {
    for (const btn of [runBtn, nlSubmit, nlConfirm]) {
      if (btn.dataset.originalText) {
        btn.textContent = btn.dataset.originalText;
        delete btn.dataset.originalText;
      }
      btn.disabled = false;
    }
  }

  // ── WebSocket message handlers ───────────────────────────────────────────

  onMessage('result', (msg) => {
    renderResult(msg);
    restoreButtons();
    clearError();
  });

  onMessage('error', (msg) => {
    showError(msg.message ?? 'An error occurred.');
    restoreButtons();
  });

  onMessage('nl_preview', (msg) => {
    nlSqlPrev.textContent = msg.sql ?? '';
    nlPreview.style.display = '';
    restoreButtons();
  });

  onMessage('schema_update', (msg) => {
    const count = msg.table_count ?? (msg.tables?.length ?? 0);
    schemaInfo.textContent = count === 0
      ? 'No tables loaded'
      : `${count} table${count === 1 ? '' : 's'} loaded`;
  });
}

// ─── Auto-open on WebSocket connect ──────────────────────────────────────────

onMessage('connected', () => openTerminal());

// ─── Open via custom DOM event (e.g. from other windows) ─────────────────────

document.addEventListener('open-query-terminal', () => openTerminal());
