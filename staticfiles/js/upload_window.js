/**
 * upload_window.js
 * Win95-style file upload & schema tree window for NecroQuery.
 * ES2020+ — no external libraries, no transpilation.
 */

import { createWindow } from './window_manager.js';
import { onMessage } from './ws_client.js';

const ALLOWED_EXTENSIONS = new Set(['.sqlite', '.db', '.log']);
const MAX_BYTES = 100 * 1024 * 1024; // 100 MB

let latestSchema = { schema: [], log_views: [] };

const uploadHTML = `
<div class="win95-panel" style="margin-bottom:6px">
  <strong>Stitch Upload</strong><br>
  <small>Accepts: .sqlite, .db, .log — max 100 MB each (up to 5 per type)</small>
</div>
<div id="upload-drop-zone" class="win95-inset" style="min-height:64px;text-align:center;padding:12px;cursor:pointer">
  Drop files here or click to browse
</div>
<input type="file" id="upload-file-input" multiple accept=".sqlite,.db,.log" style="display:none">
<div style="margin-top:6px;display:flex;gap:4px">
  <button class="win95-btn" id="btn-browse-files">Browse…</button>
</div>
<div id="upload-status" style="margin-top:6px;font-size:11px"></div>
<div class="win95-panel" style="margin-top:6px">
  <strong>Mounted Schemas &amp; Logs</strong>
  <div id="upload-schema-tree" class="win95-inset" style="margin-top:4px;max-height:140px;overflow:auto;font-size:11px">
    <em style="color:#666">No files mounted yet.</em>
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

function getExtension(name) {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

function appendStatus(statusEl, html) {
  const line = document.createElement('div');
  line.innerHTML = html;
  statusEl.appendChild(line);
}

function renderSchemaTree(treeEl, data) {
  if (!treeEl) return;
  const schemas = data?.schema ?? [];
  const logViews = data?.log_views ?? [];

  if (!schemas.length && !logViews.length) {
    treeEl.innerHTML = '<em style="color:#666">No files mounted yet.</em>';
    return;
  }

  const parts = [];
  for (const ns of schemas) {
    if (!ns.tables?.length) {
      parts.push(
        `<div><strong>🗄 ${escapeHtml(ns.namespace)}</strong> <em style="color:#666">(no tables)</em></div>`
      );
      continue;
    }
    const tablesHtml = ns.tables
      .map((t) => {
        const colsHtml = (t.columns ?? [])
          .map((c) => `<li><code>${escapeHtml(c.name)}</code> <span style="color:#555">(${escapeHtml(c.type)})</span></li>`)
          .join('');
        return `<details open style="margin-left:12px"><summary>📋 ${escapeHtml(ns.namespace)}.${escapeHtml(t.name)}</summary><ul style="margin-left:16px;list-style:none">${colsHtml}</ul></details>`;
      })
      .join('');
    parts.push(`<details open><summary><strong>🗄 ${escapeHtml(ns.namespace)}</strong></summary>${tablesHtml}</details>`);
  }

  for (const lv of logViews) {
    parts.push(
      `<details open><summary><strong>📜 ${escapeHtml(lv)}.log_entries</strong></summary>` +
      `<ul style="margin-left:16px;list-style:none">` +
      `<li><code>timestamp</code> <span style="color:#555">(VARCHAR)</span></li>` +
      `<li><code>severity</code> <span style="color:#555">(VARCHAR)</span></li>` +
      `<li><code>user_id</code> <span style="color:#555">(VARCHAR)</span></li>` +
      `<li><code>message</code> <span style="color:#555">(VARCHAR)</span></li>` +
      `</ul></details>`
    );
  }

  treeEl.innerHTML = parts.join('');
}

async function uploadFiles(files, windowEl) {
  const statusEl = windowEl.querySelector('#upload-status');
  const treeEl   = windowEl.querySelector('#upload-schema-tree');
  if (!statusEl) return;

  const sessionId = window.NQ_SESSION_ID ?? null;
  if (!sessionId) {
    appendStatus(statusEl, '❌ No active session — please wait for connection');
    return;
  }

  for (const file of files) {
    const ext = getExtension(file.name);

    if (!ALLOWED_EXTENSIONS.has(ext)) {
      appendStatus(
        statusEl,
        `❌ <em>${escapeHtml(file.name)}</em>: unsupported file type "${escapeHtml(ext)}" (allowed: .sqlite, .db, .log)`
      );
      continue;
    }

    if (file.size > MAX_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(1);
      appendStatus(
        statusEl,
        `❌ <em>${escapeHtml(file.name)}</em>: file is ${mb} MB — maximum is 100 MB`
      );
      continue;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('session_id', sessionId);

    appendStatus(statusEl, `⏳ Uploading <em>${escapeHtml(file.name)}</em>…`);

    try {
      const response = await fetch('/api/upload/', {
        method: 'POST',
        body: formData,
      });

      statusEl.lastElementChild?.remove();

      if (response.ok) {
        const json = await response.json();
        if (json.warning) {
          appendStatus(statusEl, `⚠️ <em>${escapeHtml(file.name)}</em>: ${escapeHtml(json.warning)}`);
        } else {
          appendStatus(statusEl, `✅ <em>${escapeHtml(file.name)}</em> loaded`);
        }
        latestSchema = {
          schema: json.schema ?? latestSchema.schema,
          log_views: json.log_views ?? latestSchema.log_views,
        };
        renderSchemaTree(treeEl, latestSchema);
        document.dispatchEvent(new CustomEvent('schema-updated', { detail: latestSchema }));
      } else {
        let reason = `HTTP ${response.status}`;
        try {
          const json = await response.json();
          reason = json?.error ?? json?.detail ?? reason;
        } catch {
          // Non-JSON response
        }
        appendStatus(statusEl, `❌ <em>${escapeHtml(file.name)}</em>: ${escapeHtml(reason)}`);
      }
    } catch (err) {
      statusEl.lastElementChild?.remove();
      appendStatus(statusEl, `❌ <em>${escapeHtml(file.name)}</em>: network error — ${escapeHtml(err.message)}`);
    }
  }
}

onMessage('schema_update', (msg) => {
  latestSchema = {
    schema: msg.schema ?? [],
    log_views: msg.log_views ?? [],
  };
  const treeEl = document.getElementById('upload-schema-tree');
  renderSchemaTree(treeEl, latestSchema);
});

document.addEventListener('open-upload-window', () => {
  const windowEl = createWindow('upload', '📁 Stitch Upload', uploadHTML, {
    width: 440,
    height: 400,
  });

  renderSchemaTree(windowEl.querySelector('#upload-schema-tree'), latestSchema);

  if (windowEl.dataset.uploadWired) return;
  windowEl.dataset.uploadWired = 'true';

  const dropZone  = windowEl.querySelector('#upload-drop-zone');
  const fileInput = windowEl.querySelector('#upload-file-input');
  const btnBrowse = windowEl.querySelector('#btn-browse-files');

  dropZone?.addEventListener('click', () => fileInput?.click());
  btnBrowse?.addEventListener('click', () => fileInput?.click());

  dropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.style.outline = '2px dashed #000080';
    dropZone.style.background = '#d4d0c8';
  });

  dropZone?.addEventListener('dragleave', () => {
    dropZone.style.outline = '';
    dropZone.style.background = '';
  });

  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.style.outline = '';
    dropZone.style.background = '';
    const files = e.dataTransfer?.files;
    if (files?.length) uploadFiles(files, windowEl);
  });

  fileInput?.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files?.length) uploadFiles(files, windowEl);
    fileInput.value = '';
  });
});
