/**
 * ws_client.js — HTTP polling client (Vercel-compatible)
 * Replaces WebSocket with /api/sessions/create/ + /poll/ + /send/
 * Same public API: send(type, payload) and onMessage(type, handler)
 * ES2020+, no external libraries.
 */

const handlers = new Map();

export function onMessage(type, handler) {
  handlers.set(type, handler);
}

let _sessionId = null;
let _polling = false;

const bootScreen = document.getElementById('boot-screen');
const bootStatus = document.getElementById('boot-status');
const desktop    = document.getElementById('desktop');

function setStatus(text) { if (bootStatus) bootStatus.textContent = text; }

function showDesktop() {
  if (bootScreen) bootScreen.style.display = 'none';
  if (desktop)    desktop.style.display = '';
}

function dispatch(msg) {
  const h = handlers.get(msg.type);
  if (h) h(msg);
  else console.warn('unhandled message:', msg.type);
}

export async function send(type, payload = {}) {
  if (!_sessionId) return;
  try {
    await fetch(`/api/sessions/${_sessionId}/send/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, ...payload }),
    });
    await _poll();  // immediate poll to get response
  } catch (e) { console.error('send error:', e); }
}

async function _poll() {
  if (!_sessionId) return;
  try {
    const res = await fetch(`/api/sessions/${_sessionId}/poll/`);
    if (!res.ok) return;
    const data = await res.json();
    for (const msg of (data.messages ?? [])) dispatch(msg);
  } catch (e) { /* ignore network errors */ }
}

function _startPolling() {
  if (_polling) return;
  _polling = true;
  (async function loop() {
    if (!_polling) return;
    await _poll();
    setTimeout(loop, 500);
  })();
}

async function connect() {
  setStatus('Connecting…');
  try {
    const res = await fetch('/api/sessions/create/', { method: 'POST' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    _sessionId = data.session_id;
    window.NQ_SESSION_ID = _sessionId;
    showDesktop();
    _startPolling();
    dispatch({ type: 'connected', session_id: _sessionId });
  } catch (e) {
    setStatus(`Connection failed: ${e.message} — retrying…`);
    setTimeout(connect, 3000);
  }
}

onMessage('connected', (msg) => {
  if (msg.session_id) window.NQ_SESSION_ID = msg.session_id;
  document.dispatchEvent(new CustomEvent('open-query-terminal'));
});

connect();
