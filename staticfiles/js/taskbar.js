/**
 * taskbar.js — Win95-style taskbar manager
 *
 * Responsibilities:
 *  - Drive the #taskbar-clock (updates every second)
 *  - Manage window buttons inside #taskbar-buttons
 *  - Wire #btn-upload, #btn-demo, #btn-autopsy, #btn-monitor to custom events
 */

import { setTaskbar, toggleWindow } from './window_manager.js';

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

function updateClock() {
  const el = document.getElementById('taskbar-clock');
  if (!el) return;
  el.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

setInterval(updateClock, 1000);
updateClock();

// ---------------------------------------------------------------------------
// Window buttons
// ---------------------------------------------------------------------------

function addButton(windowId, title) {
  const container = document.getElementById('taskbar-buttons');
  if (!container) return;
  if (container.querySelector(`[data-window-id="${windowId}"]`)) return;

  const btn = document.createElement('button');
  btn.className = 'taskbar-btn';
  btn.dataset.windowId = windowId;
  btn.textContent = title;
  btn.addEventListener('click', () => toggleWindow(windowId));
  container.appendChild(btn);
}

function removeButton(windowId) {
  const btn = document.querySelector(`#taskbar-buttons [data-window-id="${windowId}"]`);
  btn?.remove();
}

function updateButton(windowId, minimised) {
  const btn = document.querySelector(`#taskbar-buttons [data-window-id="${windowId}"]`);
  if (!btn) return;
  btn.classList.toggle('active', !minimised);
}

// Register taskbar callbacks with window_manager to avoid circular imports.
setTaskbar({ addButton, removeButton, updateButton });

// ---------------------------------------------------------------------------
// Action buttons
// ---------------------------------------------------------------------------

document.getElementById('btn-upload')?.addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('open-upload-window'));
});

document.getElementById('btn-demo')?.addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('demo-mode-requested'));
});

document.getElementById('btn-autopsy')?.addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('open-autopsy-window'));
});

document.getElementById('btn-monitor')?.addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('open-heartbeat-monitor'));
});

export { addButton, removeButton, updateButton };
