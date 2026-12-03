/**
 * ws_client.js — WebSocket client for NecroQuery
 *
 * Responsibilities:
 *  - Connect to ws(s)://<host>/ws/session/ on page load
 *  - Auto-reconnect with exponential backoff (1 s → 2 s → 4 s → 8 s, max 30 s)
 *  - Dispatch incoming JSON messages to registered handlers by `type`
 *  - Expose send(type, payload) and onMessage(type, handler)
 *  - Hide #boot-screen / show desktop on first successful connect
 *  - Update #boot-status text to reflect connection state
 *
 * ES2020+ — no external libraries, no transpilation.
 * type="module" — imported by index.html.
 */

// ─── WebSocket URL ────────────────────────────────────────────────────────────
const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${location.host}/ws/session/`;

// ─── Handler registry ────────────────────────────────────────────────────────
/** @type {Map<string, function>} */
const handlers = new Map();

// ─── Reconnect state ─────────────────────────────────────────────────────────
let ws = null;
let reconnectDelay = 1000; // milliseconds; doubles on each failure, capped at 30 s
let reconnectTimer = null;

// ─── DOM references ──────────────────────────────────────────────────────────
const bootScreen  = document.getElementById('boot-screen');
const bootStatus  = document.getElementById('boot-status');
const desktop     = document.getElementById('desktop');

// ─── Internal helpers ────────────────────────────────────────────────────────

function setStatus(text) {
  if (bootStatus) bootStatus.textContent = text;
}

function showDesktop() {
  if (bootScreen) bootScreen.style.display = 'none';
  if (desktop)    desktop.style.display = '';
}

function showBootScreen(message) {
  if (bootScreen) bootScreen.style.display = '';
  if (desktop)    desktop.style.display = 'none';
  setStatus(message);
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  clearReconnectTimer();
  showBootScreen(`Reconnecting in ${Math.round(reconnectDelay / 1000)} s…`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, reconnectDelay);

  // Exponential backoff: double delay, cap at 30 s.
  reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
}

// ─── Connection ───────────────────────────────────────────────────────────────

function connect() {
  setStatus('Connecting…');

  ws = new WebSocket(wsUrl);

  ws.addEventListener('open', () => {
    // Reset backoff on successful connection.
    clearReconnectTimer();
    reconnectDelay = 1000;

    showDesktop();
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      console.warn('ws_client: received non-JSON message:', event.data);
      return;
    }

    const handler = handlers.get(msg.type);
    if (handler) {
      handler(msg);
    } else {
      console.warn('unhandled ws message:', msg.type);
    }
  });

  ws.addEventListener('close', () => {
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    // 'error' is always followed by 'close'; close handler drives reconnect.
    // Update the status text so the user sees something meaningful.
    setStatus('Connection error — reconnecting…');
  });
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Register a handler for a specific incoming message type.
 * Only one handler per type; a second call replaces the first.
 *
 * @param {string}   type    - The `type` field of the incoming JSON message.
 * @param {function} handler - Called with the full parsed message object.
 */
export function onMessage(type, handler) {
  handlers.set(type, handler);
}

/**
 * Send a typed message to the server.
 * Silently drops the message if the WebSocket is not currently OPEN.
 *
 * @param {string} type    - The message type key.
 * @param {object} [payload={}] - Additional fields merged into the envelope.
 */
export function send(type, payload = {}) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

// Store session_id from server's 'connected' message and open the terminal
onMessage('connected', (msg) => {
  if (msg.session_id) {
    window.NQ_SESSION_ID = msg.session_id;
  }
  document.dispatchEvent(new CustomEvent('open-query-terminal'));
});

// ─── Initialise on module load ────────────────────────────────────────────────
connect();
