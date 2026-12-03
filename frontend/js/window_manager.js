/**
 * window_manager.js
 * Win95-style draggable window manager.
 * ES2020+ — no external libraries, no transpilation.
 */

// Lazily-imported taskbar module reference.
// Set by taskbar.js via setTaskbar() to avoid circular dependency.
let taskbar = null;

/** Allow taskbar.js to register itself so we can call updateButton(). */
export function setTaskbar(tb) {
  taskbar = tb;
}

// ─── Z-index counter ────────────────────────────────────────────────────────
let topZ = 100;

// ─── Window state map ────────────────────────────────────────────────────────
/** @type {Map<string, {id:string, title:string, el:HTMLElement, zIndex:number, minimised:boolean, position:{x:number,y:number}, size:{w:number,h:number}}>} */
export const windows = new Map();

// ─── Drag state ──────────────────────────────────────────────────────────────
let dragging = null; // { id, offsetX, offsetY }

// Wire document-level drag handlers once.
document.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const state = windows.get(dragging.id);
  if (!state) return;

  const el = state.el;
  const x = clamp(e.clientX - dragging.offsetX, 0, window.innerWidth  - el.offsetWidth);
  const y = clamp(e.clientY - dragging.offsetY, 0, window.innerHeight - 32);

  state.position.x = x;
  state.position.y = y;
  el.style.left = `${x}px`;
  el.style.top  = `${y}px`;
});

document.addEventListener('mouseup', () => {
  dragging = null;
});

// ─── Helpers ─────────────────────────────────────────────────────────────────
function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Create and display a new Win95 window.
 *
 * @param {string}  id          Unique window identifier.
 * @param {string}  title       Text shown in the title bar.
 * @param {string}  contentHTML HTML injected into the window body.
 * @param {object}  [options]
 * @param {number}  [options.width=480]
 * @param {number}  [options.height=360]
 * @param {number}  [options.x]  Override default cascade x position.
 * @param {number}  [options.y]  Override default cascade y position.
 * @returns {HTMLElement} The created window element.
 */
export function createWindow(id, title, contentHTML, options = {}) {
  // If a window with this id already exists, bring it to front and return it.
  if (windows.has(id)) {
    const existing = windows.get(id);
    restoreWindow(id);
    bringToFront(id);
    return existing.el;
  }

  const w = options.width  ?? 480;
  const h = options.height ?? 360;

  // Cascade default position based on number of open windows.
  const cascade = windows.size * 30;
  const x = options.x ?? (60 + cascade);
  const y = options.y ?? (60 + cascade);

  // Build the window DOM.
  const el = document.createElement('div');
  el.className = 'win95-window';
  el.setAttribute('data-window-id', id);
  el.style.position = 'absolute';
  el.style.left   = `${x}px`;
  el.style.top    = `${y}px`;
  el.style.width  = `${w}px`;
  el.style.height = `${h}px`;

  // Title bar
  const titleBar = document.createElement('div');
  titleBar.className = 'win95-title-bar';

  const titleText = document.createElement('span');
  titleText.className = 'title-text';
  titleText.textContent = title;

  const controls = document.createElement('div');
  controls.className = 'win95-title-controls';

  const btnMinimise = document.createElement('button');
  btnMinimise.className = 'win-btn win95-btn-minimise';
  btnMinimise.textContent = '_';
  btnMinimise.setAttribute('aria-label', `Minimise ${title}`);
  btnMinimise.addEventListener('click', (e) => {
    e.stopPropagation();
    minimiseWindow(id);
  });

  const btnClose = document.createElement('button');
  btnClose.className = 'win-btn win95-btn-close';
  btnClose.textContent = '✕';
  btnClose.setAttribute('aria-label', `Close ${title}`);
  btnClose.addEventListener('click', (e) => {
    e.stopPropagation();
    closeWindow(id);
  });

  controls.append(btnMinimise, btnClose);
  titleBar.append(titleText, controls);

  // Body
  const body = document.createElement('div');
  body.className = 'win95-body';
  body.innerHTML = contentHTML;

  el.append(titleBar, body);

  // Register state before wiring events (bringToFront reads the map).
  const state = {
    id,
    title,
    el,
    zIndex: topZ,
    minimised: false,
    position: { x, y },
    size: { w, h },
  };
  windows.set(id, state);

  // Raise on click anywhere in the window.
  el.addEventListener('mousedown', () => bringToFront(id));

  // Drag on title bar.
  titleBar.addEventListener('mousedown', (e) => {
    // Don't initiate drag when clicking control buttons.
    if (e.target === btnMinimise || e.target === btnClose) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    dragging = {
      id,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    bringToFront(id);
  });

  // Add to desktop.
  const desktop = document.getElementById('desktop');
  if (desktop) {
    desktop.appendChild(el);
  } else {
    document.body.appendChild(el);
  }

  // Register with taskbar if available.
  taskbar?.addButton?.(id, title);
  bringToFront(id);

  return el;
}

/**
 * Raise a window to the top of the z-stack.
 * @param {string} id
 */
export function bringToFront(id) {
  const state = windows.get(id);
  if (!state) return;
  topZ++;
  state.zIndex = topZ;
  state.el.style.zIndex = String(topZ);
}

/**
 * Minimise (hide) a window and notify the taskbar.
 * @param {string} id
 */
export function minimiseWindow(id) {
  const state = windows.get(id);
  if (!state) return;
  state.el.style.display = 'none';
  state.minimised = true;
  taskbar?.updateButton(id, true);
}

/**
 * Restore a minimised window and notify the taskbar.
 * @param {string} id
 */
export function restoreWindow(id) {
  const state = windows.get(id);
  if (!state) return;
  state.el.style.display = '';
  state.minimised = false;
  bringToFront(id);
  taskbar?.updateButton(id, false);
}

export function toggleWindow(id) {
  const state = windows.get(id);
  if (!state) return;
  if (state.minimised) {
    restoreWindow(id);
  } else {
    minimiseWindow(id);
  }
}

/**
 * Close and remove a window entirely.
 * @param {string} id
 */
export function closeWindow(id) {
  const state = windows.get(id);
  if (!state) return;
  state.el.remove();
  windows.delete(id);
  taskbar?.removeButton?.(id);
}

/**
 * Retrieve window state by id.
 * @param {string} id
 * @returns {{ id, title, el, zIndex, minimised, position, size } | null}
 */
export function getWindow(id) {
  return windows.get(id) ?? null;
}
