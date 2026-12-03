/**
 * upload_window.js
 * Win95-style file upload window for NecroQuery.
 * ES2020+ — no external libraries, no transpilation.
 *
 * Listens for the 'open-upload-window' custom event (dispatched by taskbar.js
 * when "📁 Upload Files" is clicked) and creates a draggable window that lets
 * the user upload .sqlite, .db, or .log files via POST /api/upload/.
 */

import { createWindow } from './window_manager.js';

// ─── Constants ───────────────────────────────────────────────────────────────

const ALLOWED_EXTENSIONS = new Set(['.sqlite', '.db', '.log']);
const MAX_BYTES = 100 * 1024 * 1024; // 100 MB

// ─── Window HTML ─────────────────────────────────────────────────────────────

const uploadHTML = `
<div class="win95-panel" style="margin-bottom:6px">
  <strong>Stitch Upload</strong><br>
  <small>Accepts: .sqlite, .db, .log — max 100 MB each</small>
</div>
<div id="upload-drop-zone" class="win95-inset" style="min-height:80px;text-align:center;padding:16px;cursor:pointer">
  Drop files here or click to browse
</div>
<input type="file" id="upload-file-input" multiple accept=".sqlite,.db,.log" style="display:none">
<div id="upload-status" style="margin-top:6px;font-size:11px"></div>
<div style="margin-top:6px;display:flex;gap:4px">
  <button class="win95-btn" id="btn-browse-files">Browse…</button>
</div>
`;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Return the lowercased file extension including the leading dot,
 * e.g. "photo.DB" → ".db".
 * @param {string} name
 * @returns {string}
 */
function getExtension(name) {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

/**
 * Append a status line to the #upload-status element inside the window.
 * @param {HTMLElement} statusEl
 * @param {string} html
 */
function appendStatus(statusEl, html) {
  const line = document.createElement('div');
  line.innerHTML = html;
  statusEl.appendChild(line);
}

// ─── Upload logic ─────────────────────────────────────────────────────────────

/**
 * Validate and upload each file in the FileList.
 * Writes per-file feedback into the #upload-status element found
 * inside the containing window body.
 *
 * @param {FileList|File[]} files
 * @param {HTMLElement}     windowEl  The window root element returned by createWindow.
 */
async function uploadFiles(files, windowEl) {
  const statusEl = windowEl.querySelector('#upload-status');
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
        `❌ <em>${file.name}</em>: unsupported file type "${ext}" (allowed: .sqlite, .db, .log)`
      );
      continue;
    }

    if (file.size > MAX_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(1);
      appendStatus(
        statusEl,
        `❌ <em>${file.name}</em>: file is ${mb} MB — maximum is 100 MB`
      );
      continue;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('session_id', sessionId);

    appendStatus(statusEl, `⏳ Uploading <em>${file.name}</em>…`);

    try {
      const response = await fetch('/api/upload/', {
        method: 'POST',
        body: formData,
      });

      // Remove the "uploading…" line we just added.
      statusEl.lastElementChild?.remove();

      if (response.ok) {
        appendStatus(statusEl, `✅ <em>${file.name}</em> loaded`);
        document.dispatchEvent(new CustomEvent('schema-updated'));
      } else {
        let reason = `HTTP ${response.status}`;
        try {
          const json = await response.json();
          reason = json?.error ?? json?.detail ?? reason;
        } catch {
          // Response body was not JSON — keep the HTTP status text.
        }
        appendStatus(statusEl, `❌ <em>${file.name}</em>: ${reason}`);
      }
    } catch (err) {
      statusEl.lastElementChild?.remove();
      appendStatus(statusEl, `❌ <em>${file.name}</em>: network error — ${err.message}`);
    }
  }
}

// ─── Event: open-upload-window ────────────────────────────────────────────────

document.addEventListener('open-upload-window', () => {
  const windowEl = createWindow('upload', '📁 Stitch Upload', uploadHTML, {
    width: 400,
    height: 300,
  });

  // Wire interactions only on a fresh window (createWindow returns the
  // existing element when the window is already open, with its listeners
  // already attached).
  if (windowEl.dataset.uploadWired) return;
  windowEl.dataset.uploadWired = 'true';

  const dropZone  = windowEl.querySelector('#upload-drop-zone');
  const fileInput = windowEl.querySelector('#upload-file-input');
  const btnBrowse = windowEl.querySelector('#btn-browse-files');

  // ── Click drop-zone → open file picker ──────────────────────────────────
  dropZone?.addEventListener('click', () => fileInput?.click());

  // ── Browse button → open file picker ───────────────────────────────────
  btnBrowse?.addEventListener('click', () => fileInput?.click());

  // ── Drag-over highlight ─────────────────────────────────────────────────
  dropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.style.outline = '2px dashed #000080';
    dropZone.style.background = '#d4d0c8';
  });

  dropZone?.addEventListener('dragleave', () => {
    dropZone.style.outline = '';
    dropZone.style.background = '';
  });

  // ── Drop files ──────────────────────────────────────────────────────────
  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.style.outline = '';
    dropZone.style.background = '';
    const files = e.dataTransfer?.files;
    if (files?.length) uploadFiles(files, windowEl);
  });

  // ── File input change ───────────────────────────────────────────────────
  fileInput?.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files?.length) uploadFiles(files, windowEl);
    // Reset so the same file can be re-selected if needed.
    fileInput.value = '';
  });
});
