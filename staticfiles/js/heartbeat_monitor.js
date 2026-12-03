/**
 * heartbeat_monitor.js — Live oscilloscope telemetry widget
 * ES2020+ — no external libraries, no transpilation.
 */

import { createWindow } from './window_manager.js';
import { onMessage } from './ws_client.js';

const BUFFER_SIZE = 60;

/** @type {{ ms: number, error: boolean }[]} */
let queryHistory = [];
let latestMetrics = null;

const heartbeatHTML = `
<div style="display:flex;flex-direction:column;height:100%;gap:6px">
  <div class="win95-panel">
    <strong>❤️ Heartbeat Monitor</strong>
  </div>
  <canvas id="hm-canvas" width="440" height="120" style="background:#000;border:2px inset #808080;display:block"></canvas>
  <div class="win95-panel" style="font-size:11px;display:flex;gap:12px;flex-wrap:wrap">
    <span>Last query: <strong id="hm-last-ms">—</strong> ms</span>
    <span>Rows stitched: <strong id="hm-rows">0</strong></span>
    <span>Errors: <strong id="hm-errors">0</strong></span>
    <span>Parser health: <span id="hm-health" class="badge-green">GREEN</span></span>
  </div>
  <div id="hm-history-label" style="font-size:10px;color:#666">Last 60 queries shown above</div>
</div>
`;

function updateGraph(canvas, history) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);

  // Zero baseline (flat line at 0 ms when empty)
  ctx.strokeStyle = history.length === 0 ? '#00aa00' : '#003300';
  ctx.lineWidth = history.length === 0 ? 1.5 : 0.5;
  ctx.beginPath();
  ctx.moveTo(0, height - 2);
  ctx.lineTo(width, height - 2);
  ctx.stroke();

  if (history.length === 0) return;

  const maxMs = Math.max(...history.map((h) => h.ms), 100);
  const xStep = width / (BUFFER_SIZE - 1);

  ctx.lineWidth = 1.5;
  for (let i = 0; i < history.length; i++) {
    const point = history[i];
    const x = i * xStep;
    const y = height - 2 - (point.ms / maxMs) * (height - 6);
    if (i > 0) {
      const prev = history[i - 1];
      const px = (i - 1) * xStep;
      const py = height - 2 - (prev.ms / maxMs) * (height - 6);
      ctx.strokeStyle = point.error ? '#ff4444' : '#00ff00';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.fillStyle = point.error ? '#ff4444' : '#00ff00';
    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
  }
}

function applyMetricsToDOM(metrics) {
  if (!metrics) return;
  const canvas = document.getElementById('hm-canvas');
  if (canvas) updateGraph(canvas, queryHistory);

  const lastMs = document.getElementById('hm-last-ms');
  if (lastMs) {
    lastMs.textContent = metrics.last_query_ms != null ? Number(metrics.last_query_ms).toFixed(1) : '—';
  }

  const rows = document.getElementById('hm-rows');
  if (rows) rows.textContent = metrics.rows_stitched ?? 0;

  const errors = document.getElementById('hm-errors');
  if (errors) {
    const errCount = metrics.error_count ?? 0;
    errors.textContent = errCount > 999 ? '999+' : String(errCount);
  }

  const health = document.getElementById('hm-health');
  if (health) {
    const ph = metrics.parser_health ?? 'GREEN';
    health.textContent = ph;
    health.className = ph === 'RED' ? 'badge-red' : ph === 'AMBER' ? 'badge-amber' : 'badge-green';
  }
}

onMessage('heartbeat', (msg) => {
  const metrics = msg.metrics ?? {};
  latestMetrics = metrics;
  queryHistory.push({
    ms: metrics.last_query_ms ?? 0,
    error: Boolean(metrics.had_error),
  });
  if (queryHistory.length > BUFFER_SIZE) queryHistory.shift();
  applyMetricsToDOM(metrics);
});

document.addEventListener('open-heartbeat-monitor', () => {
  const win = createWindow('heartbeat', '❤️ Heartbeat Monitor', heartbeatHTML, { width: 480, height: 270 });
  const canvas = win.querySelector('#hm-canvas');
  if (canvas) updateGraph(canvas, queryHistory);
  applyMetricsToDOM(latestMetrics);
});
