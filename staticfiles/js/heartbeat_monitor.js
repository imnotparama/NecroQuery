/**
 * heartbeat_monitor.js — Heartbeat Monitor widget
 *
 * Renders an oscilloscope-style line graph on a <canvas> element.
 * On each `heartbeat` WebSocket message:
 *   1. Appends the new last_query_ms value to a circular buffer of length 60.
 *   2. Clears the canvas.
 *   3. Draws the line graph (y-axis origin at bottom, 0 ms at baseline).
 *   4. Points for errored queries are drawn in #ff4444; normal in #00ff00.
 *
 * ES2020+ — no external libraries, no transpilation.
 * type="module" — imported by index.html.
 */

import { createWindow } from './window_manager.js';
import { onMessage } from './ws_client.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const BUFFER_SIZE = 60;

// ─── State ────────────────────────────────────────────────────────────────────

/** @type {{ ms: number, error: boolean }[]} */
let queryHistory = [];

// ─── Window HTML ─────────────────────────────────────────────────────────────

const heartbeatHTML = `
<div style="display:flex;flex-direction:column;height:100%;gap:6px">
  <div class="win95-panel">
    <strong>❤️ Heartbeat Monitor</strong>
  </div>
  <!-- Canvas oscilloscope -->
  <canvas id="hm-canvas" width="440" height="120" style="background:#000;border:2px inset #808080;display:block"></canvas>
  <!-- Stats row -->
  <div class="win95-panel" style="font-size:11px;display:flex;gap:12px;flex-wrap:wrap">
    <span>Last query: <strong id="hm-last-ms">—</strong> ms</span>
    <span>Rows stitched: <strong id="hm-rows">0</strong></span>
    <span>Errors: <strong id="hm-errors">0</strong></span>
    <span>Parser health: <span id="hm-health" class="badge-green">GREEN</span></span>
  </div>
  <div id="hm-history-label" style="font-size:10px;color:#666">Last 60 queries shown above</div>
</div>
`;

// ─── Graph rendering ─────────────────────────────────────────────────────────

/**
 * Redraw the oscilloscope canvas from the current query history.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{ ms: number, error: boolean }[]} history
 */
function updateGraph(canvas, history) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);

  if (history.length < 2) return;

  const maxMs = Math.max(...history.map(h => h.ms), 100);
  const xStep = width / (BUFFER_SIZE - 1);

  ctx.lineWidth = 1.5;
  ctx.beginPath();

  history.forEach((point, i) => {
    const x = i * xStep;
    const y = height - (point.ms / maxMs) * (height - 4);
    ctx.strokeStyle = point.error ? '#ff4444' : '#00ff00';
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y);
    }
    // Draw dot at each data point.
    ctx.fillStyle = point.error ? '#ff4444' : '#00ff00';
    ctx.fillRect(x - 1, y - 1, 3, 3);
  });
  ctx.stroke();

  // Zero baseline — dark green, thin.
  ctx.strokeStyle = '#003300';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(0, height - 2);
  ctx.lineTo(width, height - 2);
  ctx.stroke();
}

// ─── Message handler wiring ───────────────────────────────────────────────────

/**
 * Wire the `heartbeat` WebSocket message handler.
 * Called once after the window is created so the canvas element exists in the DOM.
 */
function wireHeartbeat() {
  onMessage('heartbeat', (msg) => {
    const metrics = msg.metrics ?? {};

    // Update circular buffer.
    queryHistory.push({
      ms: metrics.last_query_ms ?? 0,
      error: (metrics.error_count ?? 0) > 0,
    });
    if (queryHistory.length > BUFFER_SIZE) queryHistory.shift();

    // Redraw canvas.
    const canvas = document.getElementById('hm-canvas');
    if (canvas) updateGraph(canvas, queryHistory);

    // Update stat spans.
    const lastMs = document.getElementById('hm-last-ms');
    if (lastMs) {
      lastMs.textContent = metrics.last_query_ms != null
        ? metrics.last_query_ms.toFixed(1)
        : '—';
    }

    const rows = document.getElementById('hm-rows');
    if (rows) rows.textContent = metrics.rows_stitched ?? 0;

    const errors = document.getElementById('hm-errors');
    if (errors) errors.textContent = metrics.error_count ?? 0;

    const health = document.getElementById('hm-health');
    if (health) {
      health.textContent = metrics.parser_health ?? 'GREEN';
      health.className = metrics.parser_health === 'RED'   ? 'badge-red'
                       : metrics.parser_health === 'AMBER' ? 'badge-amber'
                       :                                      'badge-green';
    }
  });
}

// ─── Open trigger ─────────────────────────────────────────────────────────────

document.addEventListener('open-heartbeat-monitor', () => {
  createWindow('heartbeat', '❤️ Heartbeat Monitor', heartbeatHTML, { width: 480, height: 260 });
  wireHeartbeat();
});
