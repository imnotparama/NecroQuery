/**
 * taskbar.js — Win95-style taskbar manager
 *
 * Responsibilities:
 *  - Drive the #taskbar-clock (updates every second)
 *  - Manage window buttons inside #taskbar-buttons
 *  - Wire #btn-upload and #btn-demo to custom document events
 */

import { restoreWindow } from './window_manager.js';

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

function updateClock() {
  const now = new Date();
  document.getElementById('taskbar-clock').textContent =
    now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

setInterval(updateClock, 1000);
updateClock();

// ---------------------------------------------------------------------------
// Window buttons
// ---------------------------------------------------------------------------

/**
 * Add a taskbar button for a window.
 * @param {string} windowId - The window's id attribute.
 * @param {string} title    - Label shown on the button.
 */
function addButton(windowId, title) {
  const container = document.getElementById('taskbar-buttons');
  if (!container) return;

  // Avoid duplicates
  if (container.querySelector(`[data-window-id="${windowId}"]`)) return;

  const btn = document.createElement('button');
  btn.className = 'taskbar-btn';
  btn.dataset.windowId = windowId;
  btn.textContent = title;
  btn.addEventListener('click', () => restoreWindow(windowId));
  container.appendChild(btn);
}

/**
 * Remove the taskbar button associated with a window.
 * @param {string} windowId
 */
function removeButton(windowId) {
  const btn = document.querySelector(
    `#taskbar-buttons [data-window-id="${windowId}"]`
  );
  btn?.remove();
}

/**
 * Toggle the visual "active/depressed" state of a taskbar button.
 * @param {string}  windowId
 * @param {boolean} minimised - true while the window is minimised.
 */
function updateButton(windowId, minimised) {
  const btn = document.querySelector(
    `#taskbar-buttons [data-window-id="${windowId}"]`
  );
  if (!btn) return;
  btn.classList.toggle('active', minimised);
}

// ---------------------------------------------------------------------------
// Upload & Demo buttons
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

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export { addButton, removeButton, updateButton };
