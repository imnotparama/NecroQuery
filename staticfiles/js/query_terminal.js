/**
 * query_terminal.js — NecroQuery SQL / NL query terminal window.
 * ES2020+ — no external libraries, no transpilation.
 */

import { createWindow } from './window_manager.js';
import { send, onMessage } from './ws_client.js';

let lastColumns = [];
let lastRows = [];
let lastSql = '';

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
    <textarea class="win95-textarea" id="qt-nl-input" rows="3" placeholder="Show me failed orders with payment gateway errors"></textarea>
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
    <button class="win95-btn" id="qt-export-csv" disabled title="No data to export">&#128190; Export CSV</button>
    <button class="win95-btn" id="qt-export-sql" disabled title="No data to export">&#128203; Export Rollback SQL</button>
  </div>
</div>
`;

function extractPrimaryTable(sql) {
  const m = /\bFROM\s+([A-Za-z_][A-Za-z0-9_."]*)/i.exec(sql || '');
  return m ? m[1].replace(/"/g, '') : 'exported_data';
}

function updateExportButtons() {
  const btnCsv = document.getElementById('qt-export-csv');
  const btnSql = document.getElementById('qt-export-sql');
  const hasData = lastColumns.length > 0 && lastRows.length > 0;
  for (const btn of [btnCsv, btnSql]) {
    if (!btn) continue;
    btn.disabled = !hasData;
    btn.title = hasData ? '' : 'No data to export';
  }
}

function updateSchemaCount(data) {
  const schemaInfo = document.getElementById('qt-schema-info');
  if (!schemaInfo) return;
  const schemas = data?.schema ?? [];
  const logViews = data?.log_views ?? [];
  let tableCount = 0;
  for (const s of schemas) tableCount += (s.tables?.length ?? 0);
  tableCount += logViews.length;
  schemaInfo.textContent = tableCount === 0
    ? 'No tables loaded'
    : `${tableCount} source${tableCount === 1 ? '' : 's'} loaded`;
}

function openTerminal() {
  const win = createWindow('query-terminal', '💀 NecroQuery Terminal', terminalHTML, {
    width: 720,
    height: 510,
  });

  if (win.dataset.qtWired === '1') return;
  win.dataset.qtWired = '1';

  wireTerminal();
}

function wireTerminal() {
  const btnSql    = document.getElementById('qt-mode-sql');
  const btnNl     = document.getElementById('qt-mode-nl');
  const sqlPanel  = document.getElementById('qt-sql-panel');
  const nlPanel   = document.getElementById('qt-nl-panel');

  btnSql.addEventListener('click', () => {
    sqlPanel.style.display = '';
    nlPanel.style.display  = 'none';
    btnSql.style.fontWeight = 'bold';
    btnNl.style.fontWeight  = '';
  });

  btnNl.addEventListener('click', () => {
    sqlPanel.style.display = 'none';
    nlPanel.style.display  = '';
    btnNl.style.fontWeight  = 'bold';
    btnSql.style.fontWeight = '';
  });

  const sqlInput  = document.getElementById('qt-sql-input');
  const runBtn    = document.getElementById('qt-run-btn');
  const nlInput   = document.getElementById('qt-nl-input');
  const nlSubmit  = document.getElementById('qt-nl-submit');
  const nlPreview = document.getElementById('qt-nl-preview');
  const nlSqlPrev = document.getElementById('qt-nl-sql-preview');
  const nlConfirm = document.getElementById('qt-nl-confirm');
  const errorBanner = document.getElementById('qt-error');
  const resultsHead = document.getElementById('qt-results-head');
  const resultsBody = document.getElementById('qt-results-body');
  const truncatedBanner = document.getElementById('qt-truncated-banner');

  function showError(message) {
    errorBanner.textContent = message;
    errorBanner.style.display = '';
  }

  function clearError() {
    errorBanner.style.display = 'none';
    errorBanner.textContent   = '';
  }

  function setRunning(btn, label) {
    if (!btn.dataset.originalText) btn.dataset.originalText = btn.textContent;
    btn.textContent = label;
    btn.disabled = true;
  }

  function restoreButtons() {
    for (const btn of [runBtn, nlSubmit, nlConfirm]) {
      if (btn.dataset.originalText) {
        btn.textContent = btn.dataset.originalText;
        delete btn.dataset.originalText;
      }
      btn.disabled = false;
    }
  }

  function runQuery() {
    const sql = sqlInput.value.trim();
    if (!sql) return;
    lastSql = sql;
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

  nlSubmit.addEventListener('click', () => {
    const prompt = nlInput.value.trim();
    if (!prompt) return;
    setRunning(nlSubmit, '⏳ Thinking…');
    clearError();
    send('nl_query', { prompt });
  });

  nlConfirm.addEventListener('click', () => {
    const sql = nlSqlPrev.innerText.trim();
    if (!sql) return;
    lastSql = sql;
    setRunning(nlConfirm, '⏳ Running…');
    clearError();
    send('confirm_nl', { sql });
  });

  function renderResult(msg) {
    resultsHead.innerHTML = '';
    resultsBody.innerHTML = '';

    lastColumns = msg.columns ?? [];
    lastRows = msg.rows ?? [];

    const headerRow = document.createElement('tr');
    for (const col of lastColumns) {
      const th = document.createElement('th');
      th.textContent = col;
      headerRow.appendChild(th);
    }
    resultsHead.appendChild(headerRow);

    for (const row of lastRows) {
      const tr = document.createElement('tr');
      for (const cell of row) {
        const td = document.createElement('td');
        td.textContent = cell == null ? '' : String(cell);
        tr.appendChild(td);
      }
      resultsBody.appendChild(tr);
    }

    if (msg.truncated) {
      const totalStr = (msg.total_rows ?? 0).toLocaleString();
      truncatedBanner.textContent = `Showing 10,000 of ${totalStr} rows (truncated)`;
      truncatedBanner.style.display = '';
    } else {
      truncatedBanner.style.display = 'none';
    }
    updateExportButtons();
  }

  document.getElementById('qt-export-csv').addEventListener('click', () => {
    if (lastColumns.length && lastRows.length) {
      window.NQ_exportCSV?.(lastColumns, lastRows);
    }
  });
  document.getElementById('qt-export-sql').addEventListener('click', () => {
    if (lastColumns.length && lastRows.length) {
      window.NQ_exportSQL?.(lastColumns, lastRows, extractPrimaryTable(lastSql));
    }
  });

  onMessage('result', (msg) => {
    renderResult(msg);
    restoreButtons();
    clearError();
  });

  onMessage('demo_query', (msg) => {
    if (msg.sql) {
      sqlInput.value = msg.sql;
      lastSql = msg.sql;
    }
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
    updateSchemaCount(msg);
  });

  document.addEventListener('schema-updated', (e) => {
    updateSchemaCount(e.detail ?? {});
  });
}

onMessage('connected', () => openTerminal());
document.addEventListener('open-query-terminal', () => openTerminal());
document.addEventListener('demo-mode-requested', () => {
  openTerminal();
  send('demo_mode');
});
