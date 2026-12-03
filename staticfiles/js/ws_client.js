/**
 * ws_client.js — HTTP polling transport (Vercel & local ASGI/WSGI compatible)
 * Supports multiple listeners per message type and automatic session recovery.
 * ES2020+, no external libraries.
 */

/** @type {Map<string, Set<Function>>} */
const handlers = new Map();

export function onMessage(type, handler) {
  if (!handlers.has(type)) {
    handlers.set(type, new Set());
  }
  handlers.get(type).add(handler);
}

let _sessionId = null;
let _polling = false;
let _demoActive = false;

const bootScreen = document.getElementById('boot-screen');
const bootStatus = document.getElementById('boot-status');
const desktop    = document.getElementById('desktop');

function setStatus(text) {
  if (bootStatus) bootStatus.textContent = text;
}

function showDesktop() {
  if (bootScreen) bootScreen.style.display = 'none';
  if (desktop)    desktop.style.display = '';
}

function dispatch(msg) {
  if (!msg || !msg.type) return;
  const set = handlers.get(msg.type);
  if (set && set.size > 0) {
    for (const h of set) {
      try {
        h(msg);
      } catch (err) {
        console.error(`handler error for ${msg.type}:`, err);
      }
    }
  } else {
    console.warn('unhandled message:', msg.type);
  }
}

async function _recreateSession() {
  const res = await fetch('/api/sessions/create/', { method: 'POST' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  _sessionId = data.session_id;
  window.NQ_SESSION_ID = _sessionId;
  if (_demoActive) {
    await fetch(`/api/sessions/${_sessionId}/send/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'demo_mode' }),
    });
  }
}

export async function send(type, payload = {}) {
  if (!_sessionId) return;
  if (type === 'demo_mode') _demoActive = true;
  try {
    let res = await fetch(`/api/sessions/${_sessionId}/send/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, ...payload }),
    });
    if (res.status === 404) {
      await _recreateSession();
      res = await fetch(`/api/sessions/${_sessionId}/send/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, ...payload }),
      });
    }
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.messages) && data.messages.length > 0) {
        for (const msg of data.messages) dispatch(msg);
        return;
      }
    }
    await _poll();
  } catch (e) {
    console.error('send error:', e);
  }
}

async function _poll() {
  if (!_sessionId) return;
  try {
    const res = await fetch(`/api/sessions/${_sessionId}/poll/`);
    if (res.status === 404) {
      await _recreateSession();
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    for (const msg of (data.messages ?? [])) dispatch(msg);
  } catch {
    /* ignore transient poll errors */
  }
}

function _startPolling() {
  if (_polling) return;
  _polling = true;
  (async function loop() {
    if (!_polling) return;
    await _poll();
    setTimeout(loop, 2500);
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
