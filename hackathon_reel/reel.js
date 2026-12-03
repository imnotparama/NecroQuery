(() => {
  'use strict';

  const TOTAL_DURATION = 135; // 2:15 (under 3 min)

  const SCENES = [
    {
      id: 'hook',
      label: '1. Hook (0:00)',
      start: 0,
      end: 18,
      caption: '2:00 AM. Checkout crashed. User records live in SQLite—crash evidence is buried in raw .log files.',
      tts: "It's two a.m. Production checkout just crashed. Your user records live inside a structured SQLite database, while the failure evidence is buried in unstructured Unix server logs. Two incompatible formats. Zero shared query layer. Until you stitch them back to life."
    },
    {
      id: 'demo',
      label: '2. Win95 + Demo (0:18)',
      start: 18,
      end: 38,
      caption: 'Meet NecroQuery: a browser data time-machine in a Win95 CRT terminal. 1-click Demo Mode mounts SQLite + .log into DuckDB.',
      tts: "Meet NecroQuery, our Kiroween Frankenstein entry. It's a browser-based data time-machine wrapped in a nostalgic Windows 95 CRT terminal. With one click, or drag-and-drop upload, NecroQuery mounts SQLite databases and raw dot-log files into an isolated, in-process DuckDB session."
    },
    {
      id: 'stitch',
      label: '3. Stitch Engine (0:38)',
      start: 38,
      end: 62,
      caption: 'Log_Parser + DuckDB_Connector let you run a single cross-source SQL JOIN across store.users and payment_gateway.log_entries.',
      tts: "Under the hood, Log_Parser turns unstructured log lines into a typed tabular view, preserving malformed lines as UNPARSED so nothing is ever lost. DuckDB_Connector attaches SQLite files read-only under clean namespaces, letting you run a single cross-source SQL JOIN in milliseconds."
    },
    {
      id: 'security_mcp',
      label: '4. Sandbox + MCP (1:02)',
      start: 62,
      end: 88,
      caption: 'Query_Sanitizer blocks DROP/DELETE & path traversal. NL_Translator + MCP Bridge expose safe SELECT queries to AI agents.',
      tts: "Every query passes through Query_Sanitizer first, blocking write keywords like DROP, DELETE, or ATTACH, rejecting path traversal tokens, and enforcing a thirty-second timeout and ten-thousand row cap inside an in-memory DuckDB sandbox. Prefer plain English? NL_Translator produces editable SELECT previews and exposes an MCP endpoint for AI agents."
    },
    {
      id: 'autopsy_hb',
      label: '5. Autopsy + Heartbeat (1:28)',
      start: 88,
      end: 110,
      caption: 'Autopsy_Tool diffs snapshots & flags ERROR spikes > +10. Heartbeat_Monitor streams latency & parser health over WebSockets.',
      tts: "To pinpoint what changed between a healthy deploy and a crash, the Autopsy Tool diffs two session snapshots, surfacing schema mutations and flagging log error spikes above plus ten. Meanwhile, the Heartbeat Monitor streams query latency, stitched row counts, and parser health live over Django Channels WebSockets."
    },
    {
      id: 'kiro_outro',
      label: '6. Built with Kiro (1:50)',
      start: 110,
      end: 135,
      caption: 'Engineered with Kiro: 16 specs, steering standards, sql-security-auditor agent & Hypothesis P1–P5 property tests.',
      tts: "NecroQuery was engineered with Kiro from spec to code: sixteen formal requirements, strict steering standards, a dedicated SQL security auditor subagent, automated test hooks, and Hypothesis property-based tests proving log round-trip fidelity and one hundred percent sanitizer coverage. NecroQuery: stitch dead logs and live databases back together."
    }
  ];

  // --- DOM refs ---
  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const playBtn = document.getElementById('playBtn');
  const restartBtn = document.getElementById('restartBtn');
  const aspectSelect = document.getElementById('aspectSelect');
  const sfxBtn = document.getElementById('sfxBtn');
  const ttsBtn = document.getElementById('ttsBtn');
  const captionBtn = document.getElementById('captionBtn');
  const exportBtn = document.getElementById('exportBtn');
  const scrubber = document.getElementById('scrubber');
  const timeLabel = document.getElementById('timeLabel');
  const recBadge = document.getElementById('recBadge');
  const statusText = document.getElementById('statusText');
  const scenePills = document.getElementById('scenePills');

  // --- Assets ---
  const assets = { hook: new Image(), stitch: new Image() };
  let assetsLoaded = 0;
  function loadAsset(img, src) {
    img.onload = () => { assetsLoaded++; render(currentTime); };
    img.onerror = () => { render(currentTime); };
    img.src = src;
  }
  loadAsset(assets.hook, 'assets/hook_art.jpg');
  loadAsset(assets.stitch, 'assets/stitch_art.jpg');

  // --- Playback state ---
  let currentTime = 0;
  let playing = false;
  let lastFrameTs = null;
  let sfxEnabled = true;
  let ttsEnabled = false;
  let captionsEnabled = true;
  let aspect = '16:9';
  let lastCueScene = -1;
  let lastTickStep = -1;

  // --- Web Audio API Synth SFX (also routed to MediaRecorder destination) ---
  let audioCtx = null;
  let audioDest = null;
  let masterGain = null;

  function ensureAudio() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.25;
    masterGain.connect(audioCtx.destination);
    audioDest = audioCtx.createMediaStreamDestination();
    masterGain.connect(audioDest);
  }

  function playTone(freq, dur, type = 'square', gainVal = 0.2, delay = 0) {
    if (!sfxEnabled || !audioCtx) return;
    const t0 = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gainVal, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function playSceneCue(idx) {
    if (!sfxEnabled) return;
    ensureAudio();
    if (idx === 0) {
      // CRT power-on hum + zap
      playTone(110, 0.35, 'sawtooth', 0.14, 0);
      playTone(440, 0.15, 'triangle', 0.16, 0.12);
    } else if (idx === 1) {
      // Retro Win95 boot chime
      playTone(523.25, 0.18, 'triangle', 0.22, 0.0);
      playTone(659.25, 0.18, 'triangle', 0.22, 0.11);
      playTone(783.99, 0.26, 'triangle', 0.24, 0.22);
      playTone(1046.5, 0.38, 'sine', 0.22, 0.34);
    } else if (idx === 2) {
      playTone(330, 0.12, 'square', 0.12, 0);
      playTone(660, 0.18, 'triangle', 0.18, 0.08);
    } else if (idx === 3) {
      // Security alert blip
      playTone(220, 0.14, 'sawtooth', 0.18, 0);
      playTone(185, 0.20, 'sawtooth', 0.18, 0.14);
    } else if (idx === 4) {
      // Heartbeat double-pulse
      playTone(150, 0.09, 'sine', 0.28, 0);
      playTone(120, 0.12, 'sine', 0.22, 0.14);
    } else if (idx === 5) {
      // Kiro PBT pass chord
      playTone(440, 0.25, 'triangle', 0.18, 0);
      playTone(554.37, 0.25, 'triangle', 0.18, 0.08);
      playTone(659.25, 0.40, 'triangle', 0.20, 0.16);
    }
  }

  function speakScene(idx) {
    if (!ttsEnabled || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(SCENES[idx].tts);
    u.rate = 1.05;
    u.pitch = 0.95;
    window.speechSynthesis.speak(u);
  }

  // --- Scene pills ---
  SCENES.forEach((sc, i) => {
    const btn = document.createElement('button');
    btn.className = 'scene-pill';
    btn.textContent = sc.label;
    btn.onclick = () => {
      seekTo(sc.start + 0.05);
    };
    scenePills.appendChild(btn);
  });

  function updatePills(t) {
    const idx = getSceneIndex(t);
    const children = scenePills.children;
    for (let i = 0; i < children.length; i++) {
      children[i].classList.toggle('active', i === idx);
    }
  }

  function getSceneIndex(t) {
    for (let i = 0; i < SCENES.length; i++) {
      if (t >= SCENES[i].start && t < SCENES[i].end) return i;
    }
    return SCENES.length - 1;
  }

  // --- Helpers ---
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
  const easeInOut = (t) => {
    const x = clamp(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
  const progress = (t, a, b) => clamp((t - a) / Math.max(0.001, b - a));

  function formatTime(s) {
    const sec = Math.floor(s);
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const r = String(sec % 60).padStart(2, '0');
    return `${m}:${r}`;
  }

  function drawImageCover(img, x, y, w, h, zoom = 1.0, alpha = 1.0) {
    if (!img.complete || !img.naturalWidth) return false;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const ir = img.naturalWidth / img.naturalHeight;
    const tr = w / h;
    let dw, dh;
    if (ir > tr) {
      dh = h * zoom;
      dw = dh * ir;
    } else {
      dw = w * zoom;
      dh = dw / ir;
    }
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    ctx.restore();
    return true;
  }

  function drawWin95Window(x, y, w, h, title, opts = {}) {
    const titleH = opts.titleH || 34;
    ctx.save();
    // Outer drop shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x + 8, y + 8, w, h);

    // Classic #c0c0c0 body
    ctx.fillStyle = opts.bg || '#c0c0c0';
    ctx.fillRect(x, y, w, h);

    // Beveled borders
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + h); ctx.lineTo(x, y); ctx.lineTo(x + w, y);
    ctx.stroke();

    ctx.strokeStyle = '#404040';
    ctx.beginPath();
    ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h);
    ctx.stroke();

    // Title bar gradient
    const grad = ctx.createLinearGradient(x + 4, y + 4, x + w - 4, y + 4);
    grad.addColorStop(0, opts.titleColor1 || '#000080');
    grad.addColorStop(1, opts.titleColor2 || '#1084d0');
    ctx.fillStyle = grad;
    ctx.fillRect(x + 4, y + 4, w - 8, titleH);

    // Title text
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(titleH * 0.5)}px "Courier New", monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText(title, x + 14, y + 4 + titleH / 2);

    // Minimize & close buttons
    const btnSize = titleH - 8;
    const bx = x + w - 8 - btnSize;
    const by = y + 8;
    [bx - btnSize - 4, bx].forEach((cx, idx) => {
      ctx.fillStyle = '#c0c0c0';
      ctx.fillRect(cx, by, btnSize, btnSize);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, by, btnSize, btnSize);
      ctx.fillStyle = '#000000';
      ctx.font = `bold ${Math.round(btnSize * 0.7)}px "Courier New", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(idx === 0 ? '_' : '×', cx + btnSize / 2, by + btnSize / 2 + 1);
    });
    ctx.textAlign = 'left';
    ctx.restore();
  }

  function drawWin95Button(x, y, w, h, label, active = false, bg = '#c0c0c0', fg = '#000000') {
    ctx.save();
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = active ? '#404040' : '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + h); ctx.lineTo(x, y); ctx.lineTo(x + w, y);
    ctx.stroke();
    ctx.strokeStyle = active ? '#ffffff' : '#404040';
    ctx.beginPath();
    ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h);
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.font = `bold ${Math.round(h * 0.44)}px "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + (active ? 1 : 0));
    ctx.restore();
  }

  function drawPill(x, y, text, borderColor = '#00ff66', fillColor = 'rgba(5, 16, 12, 0.85)', textColor = '#00ff66', fontSize = 20) {
    ctx.save();
    ctx.font = `bold ${fontSize}px "Courier New", monospace`;
    const m = ctx.measureText(text);
    const pw = m.width + 28;
    const ph = fontSize + 18;
    ctx.fillStyle = fillColor;
    ctx.fillRect(x, y, pw, ph);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, pw, ph);
    ctx.fillStyle = textColor;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 14, y + ph / 2);
    ctx.restore();
    return pw;
  }

  function drawTaskbar(W, H, windows, t) {
    const barH = aspect === '16:9' ? 46 : 56;
    const y = H - barH;
    ctx.save();
    ctx.fillStyle = '#c0c0c0';
    ctx.fillRect(0, y, W, barH);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();

    drawWin95Button(8, y + 6, 120, barH - 12, 'Start', false, '#c0c0c0', '#000');
    let cx = 138;
    windows.forEach((title, i) => {
      const bw = aspect === '16:9' ? 230 : 210;
      if (cx + bw < W - 130) {
        drawWin95Button(cx, y + 6, bw, barH - 12, title, i === 0, i === 0 ? '#dfdfdf' : '#c0c0c0', '#000');
        cx += bw + 8;
      }
    });

    // Clock tray
    ctx.fillStyle = '#b0b0b0';
    ctx.fillRect(W - 120, y + 6, 110, barH - 12);
    ctx.strokeStyle = '#808080';
    ctx.strokeRect(W - 120, y + 6, 110, barH - 12);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 16px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('02:04 AM', W - 65, y + barH / 2);
    ctx.restore();
  }

  function drawCRTScanlines(W, H, t) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    for (let y = 0; y < H; y += 4) {
      ctx.fillRect(0, y, W, 2);
    }
    // Subtle phosphor vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  function drawLightningArc(x1, y1, x2, y2, t, color = '#00ff66') {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    const steps = 10;
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      const j = Math.sin(t * 28 + i * 3.7) * 18;
      ctx.lineTo(lerp(x1, x2, f), lerp(y1, y2, f) + j);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  function drawCursor(x, y, clicking = false) {
    ctx.save();
    ctx.translate(x, y);
    if (clicking) {
      ctx.strokeStyle = '#00ff66';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 28);
    ctx.lineTo(8, 21);
    ctx.lineTo(14, 34);
    ctx.lineTo(19, 31);
    ctx.lineTo(13, 19);
    ctx.lineTo(22, 19);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawWrappedText(text, x, y, maxW, lineH) {
    const words = text.split(' ');
    let line = '';
    let cy = y;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, cy);
        line = w;
        cy += lineH;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, x, cy);
  }

  // --- SCENE RENDERERS ---

  // SCENE 1: 0 - 18s (The 2 AM Crash Hook)
  function renderScene1(t, W, H) {
    const lt = t - SCENES[0].start;
    const isPortrait = aspect === '9:16';

    // Background AI Hook Art with slow zoom
    const zoom = 1.0 + 0.08 * progress(lt, 0, 18);
    if (!drawImageCover(assets.hook, 0, 0, W, H, zoom, 0.72)) {
      ctx.fillStyle = '#06100c';
      ctx.fillRect(0, 0, W, H);
    }

    // Dark gradient overlay for crisp typography
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(4, 10, 8, 0.85)');
    grad.addColorStop(0.5, 'rgba(4, 10, 8, 0.35)');
    grad.addColorStop(1, 'rgba(4, 10, 8, 0.92)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Top Hackathon Badge
    const badgeAlpha = easeOut(progress(lt, 0.2, 1.0));
    ctx.save();
    ctx.globalAlpha = badgeAlpha;
    drawPill(isPortrait ? 70 : 90, isPortrait ? 110 : 64, 'KIROWEEN 2026 HACKATHON · FRANKENSTEIN CATEGORY', '#00ff66', 'rgba(0,20,12,0.9)', '#00ff66', isPortrait ? 22 : 22);
    ctx.restore();

    // Big Hero Title
    const titleIn = easeOut(progress(lt, 0.0, 1.2));
    ctx.save();
    ctx.globalAlpha = titleIn;
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${isPortrait ? 112 : 124}px "Courier New", monospace`;
    ctx.shadowColor = '#00ff66';
    ctx.shadowBlur = 24;
    ctx.fillText('NECROQUERY', isPortrait ? 70 : 90, isPortrait ? 280 : 215);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#b9f6ca';
    ctx.font = `bold ${isPortrait ? 34 : 36}px "Courier New", monospace`;
    ctx.fillText('A Browser-Based Data Time-Machine', isPortrait ? 72 : 92, isPortrait ? 345 : 275);
    ctx.restore();

    // Split cards: SQLite vs .log stitched together
    const cardIn = easeOut(progress(lt, 3.0, 4.4));
    if (cardIn > 0) {
      ctx.save();
      ctx.globalAlpha = cardIn;
      const cw = isPortrait ? 430 : 540;
      const ch = isPortrait ? 270 : 240;
      const leftX = isPortrait ? 70 : 90;
      const rightX = isPortrait ? W - cw - 70 : W - cw - 90;
      const topY = isPortrait ? H - 680 : H - 410;
      const rightY = isPortrait ? H - 360 : H - 410;

      // Left card: SQLite
      drawWin95Window(leftX, topY, cw, ch, 'store.sqlite [RELATIONAL]', { titleColor1: '#003366', titleColor2: '#1a75ff' });
      ctx.fillStyle = '#0d1520';
      ctx.fillRect(leftX + 12, topY + 46, cw - 24, ch - 58);
      ctx.fillStyle = '#66d9ff';
      ctx.font = 'bold 20px "Courier New", monospace';
      ctx.fillText('TABLE users (id, email, created_at)', leftX + 24, topY + 84);
      ctx.fillText('TABLE orders (id, user_id, status)', leftX + 24, topY + 120);
      ctx.fillStyle = '#99e6ff';
      ctx.font = '18px "Courier New", monospace';
      ctx.fillText('user_id=14 | status="failed" | $149.00', leftX + 24, topY + 168);

      // Right card: .log
      drawWin95Window(rightX, rightY, cw, ch, 'payment_gateway.log [UNSTRUCTURED]', { titleColor1: '#660000', titleColor2: '#cc3300' });
      ctx.fillStyle = '#140808';
      ctx.fillRect(rightX + 12, rightY + 46, cw - 24, ch - 58);
      ctx.fillStyle = '#ff6b6b';
      ctx.font = '18px "Courier New", monospace';
      ctx.fillText('2026-10-31T02:01:14Z [ERROR]', rightX + 24, rightY + 84);
      ctx.fillText('user_id=14 Gateway timeout 504', rightX + 24, rightY + 114);
      ctx.fillStyle = '#ffb86c';
      ctx.fillText('2026-10-31T02:01:15Z [FATAL] ...', rightX + 24, rightY + 154);

      // Electric stitch arc once lt > 7s
      if (lt > 6.5) {
        const ax1 = isPortrait ? leftX + cw / 2 : leftX + cw;
        const ay1 = isPortrait ? topY + ch : topY + ch / 2;
        const ax2 = isPortrait ? rightX + cw / 2 : rightX;
        const ay2 = isPortrait ? rightY : rightY + ch / 2;
        drawLightningArc(ax1, ay1, ax2, ay2, lt, '#00ff66');
        drawPill((ax1 + ax2) / 2 - 120, (ay1 + ay2) / 2 - 22, '⚡ STITCHED VIA DUCKDB', '#00ff66', '#041a0d', '#00ff66', 18);
      }
      ctx.restore();
    }
  }

  // SCENE 2: 18 - 38s (Win95 Desktop & Demo Mode)
  function renderScene2(t, W, H) {
    const lt = t - SCENES[1].start;
    const isPortrait = aspect === '9:16';

    // Classic Win95 Teal Desktop
    ctx.fillStyle = '#008080';
    ctx.fillRect(0, 0, W, H);

    // Desktop shortcut icons on left
    const icons = ['My Computer', 'Demo Mode', 'DuckDB Core', 'MCP Bridge'];
    icons.forEach((name, i) => {
      const iy = 40 + i * 105;
      ctx.fillStyle = '#c0c0c0';
      ctx.fillRect(42, iy, 52, 52);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(42, iy, 52, 52);
      ctx.fillStyle = i === 1 ? '#00ff66' : '#000080';
      ctx.fillRect(50, iy + 8, 36, 36);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillText(name, 26, iy + 72);
    });

    // Stitch_Upload_Window
    const winW = isPortrait ? W - 120 : 1220;
    const winH = isPortrait ? 1150 : 760;
    const winX = isPortrait ? 60 : 280;
    const winY = isPortrait ? 180 : 110;

    drawWin95Window(winX, winY, winW, winH, 'Stitch_Upload_Window — Session [UUID4 Isolated]');

    // Demo Mode button inside window
    const btnX = winX + 28;
    const btnY = winY + 56;
    const demoClicked = lt > 4.2;
    drawWin95Button(btnX, btnY, 270, 52, demoClicked ? '✓ DEMO MODE ACTIVE' : '⚡ Launch Demo Mode', demoClicked, demoClicked ? '#005500' : '#c0c0c0', demoClicked ? '#00ff66' : '#000');
    drawPill(btnX + 290, btnY + 6, '1-CLICK CRASH SCENARIO · < 3s LOAD', '#000080', '#dfdfdf', '#000080', 17);

    // Schema tree box (CRT black terminal inside Win95 window)
    const boxX = winX + 28;
    const boxY = btnY + 74;
    const boxW = winW - 56;
    const boxH = winH - 160;
    ctx.fillStyle = '#060c08';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = '#404040';
    ctx.lineWidth = 3;
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    // Animated tree reveal after click
    const treeP = progress(lt, 4.6, 10.5);
    const lines = [
      { c: '#00ff66', text: '[SESSION] Created isolated :memory: DuckDB connection (read_only=True)' },
      { c: '#00ff66', text: '[UPLOAD]  store.sqlite attached as namespace "store" (100 users, 300 orders)' },
      { c: '#66d9ff', text: '  ├── store.users   (id INTEGER, email VARCHAR, created_at TEXT)' },
      { c: '#66d9ff', text: '  └── store.orders  (id INTEGER, user_id INTEGER, status VARCHAR, amount REAL)' },
      { c: '#00ff66', text: '[UPLOAD]  payment_gateway.log parsed -> 60 LogRecords (0 UNPARSED)' },
      { c: '#ffb86c', text: '  └── payment_gateway.log_entries (timestamp, severity, user_id, message)' },
      { c: '#ff6b6b', text: '      • INFO: 20 | WARN: 15 | ERROR: 20 (user_id 11..20) | FATAL: 5' },
      { c: '#00ff66', text: '[READY]   Cross-source namespaces mounted. Ready to stitch!' }
    ];

    const visibleCount = Math.floor(treeP * lines.length + (demoClicked ? 1 : 0));
    ctx.font = `bold ${isPortrait ? 20 : 23}px "Courier New", monospace`;
    for (let i = 0; i < Math.min(visibleCount, lines.length); i++) {
      ctx.fillStyle = lines[i].c;
      ctx.fillText(lines[i].text, boxX + 24, boxY + 56 + i * (isPortrait ? 64 : 58));
    }

    // Animated cursor moving to Demo Mode button
    if (lt < 5.5) {
      const cp = easeInOut(progress(lt, 1.0, 4.0));
      const cx = lerp(winX + winW - 100, btnX + 135, cp);
      const cy = lerp(winY + winH - 100, btnY + 26, cp);
      drawCursor(cx, cy, lt > 4.0 && lt < 4.5);
    }

    drawTaskbar(W, H, ['Stitch_Upload_Window', 'Query_Terminal', 'Heartbeat_Monitor'], t);
  }

  // SCENE 3: 38 - 62s (The Stitch Engine Under the Hood)
  function renderScene3(t, W, H) {
    const lt = t - SCENES[2].start;
    const isPortrait = aspect === '9:16';

    // AI Stitch Art Backdrop
    if (!drawImageCover(assets.stitch, 0, 0, W, H, 1.0 + 0.05 * progress(lt, 0, 24), 0.42)) {
      ctx.fillStyle = '#080c12';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.fillStyle = 'rgba(5, 8, 12, 0.70)';
    ctx.fillRect(0, 0, W, H);

    // Top Header
    drawPill(isPortrait ? 60 : 80, 44, 'STITCH_ENGINE · LOG_PARSER + DUCKDB_CONNECTOR', '#00ff66', '#04120c', '#00ff66', 22);

    // Query_Terminal Win95 Split-Pane Window
    const wx = isPortrait ? 50 : 80;
    const wy = 110;
    const ww = W - (isPortrait ? 100 : 160);
    const wh = H - (isPortrait ? 240 : 185);
    drawWin95Window(wx, wy, ww, wh, 'Query_Terminal — Cross-Source SQL Execution');

    // Top SQL editor pane
    const sqlX = wx + 24;
    const sqlY = wy + 52;
    const sqlW = ww - 48;
    const sqlH = isPortrait ? 320 : 230;
    ctx.fillStyle = '#07110a';
    ctx.fillRect(sqlX, sqlY, sqlW, sqlH);
    ctx.strokeStyle = '#808080';
    ctx.strokeRect(sqlX, sqlY, sqlW, sqlH);

    const fullSQL =
      "SELECT u.id, u.email, o.status, l.severity, l.message\n" +
      "FROM store.users u\n" +
      "JOIN store.orders o ON u.id = o.user_id\n" +
      "JOIN payment_gateway.log_entries l ON CAST(u.id AS VARCHAR) = l.user_id\n" +
      "WHERE l.severity IN ('ERROR', 'FATAL') AND o.status = 'failed';";

    const typedLen = Math.floor(progress(lt, 1.5, 9.5) * fullSQL.length);
    const shownSQL = fullSQL.slice(0, typedLen) + (Math.floor(lt * 2) % 2 === 0 ? '█' : '');
    ctx.fillStyle = '#00ff66';
    ctx.font = `bold ${isPortrait ? 20 : 24}px "Courier New", monospace`;
    shownSQL.split('\n').forEach((line, idx) => {
      ctx.fillText(line, sqlX + 20, sqlY + 42 + idx * 36);
    });

    // Execute button
    const ran = lt > 10.2;
    drawWin95Button(sqlX, sqlY + sqlH + 12, 230, 44, ran ? '✓ EXECUTED (4.2 ms)' : '▶ Run SQL Query', ran, ran ? '#004d00' : '#c0c0c0', ran ? '#00ff66' : '#000');
    drawWin95Button(sqlX + 246, sqlY + sqlH + 12, 200, 44, '⬇ Export CSV', false);
    drawWin95Button(sqlX + 462, sqlY + sqlH + 12, 260, 44, '⬇ Export Rollback SQL', false);

    // Bottom Results Grid
    const gridX = sqlX;
    const gridY = sqlY + sqlH + 72;
    const gridW = sqlW;
    const gridH = wh - (gridY - wy) - 24;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(gridX, gridY, gridW, gridH);
    ctx.strokeStyle = '#404040';
    ctx.strokeRect(gridX, gridY, gridW, gridH);

    if (ran) {
      const rows = [
        ['id', 'email', 'status', 'severity', 'message'],
        ['11', 'alice.chen@shop.io', 'failed', 'ERROR', 'Gateway timeout 504 on /charge'],
        ['14', 'marcus.v@shop.io', 'failed', 'ERROR', 'Card token expired during capture'],
        ['17', 'priya.k@shop.io', 'failed', 'FATAL', 'Payment processor socket reset'],
        ['19', 'devon.r@shop.io', 'failed', 'ERROR', 'Retry limit exceeded (attempt=3)'],
        ['20', 'elena.m@shop.io', 'failed', 'ERROR', 'Upstream TLS handshake aborted']
      ];
      const colWidths = isPortrait
        ? [70, 260, 120, 130, 340]
        : [100, 370, 170, 180, 820];
      const rowH = isPortrait ? 64 : 58;
      const revealRows = Math.min(rows.length, 1 + Math.floor(progress(lt, 10.4, 14.5) * (rows.length - 1)));

      for (let r = 0; r < revealRows; r++) {
        const ry = gridY + r * rowH;
        ctx.fillStyle = r === 0 ? '#000080' : (r % 2 === 0 ? '#efefef' : '#ffffff');
        ctx.fillRect(gridX, ry, gridW, rowH);
        let cx = gridX + 14;
        for (let c = 0; c < rows[r].length; c++) {
          ctx.fillStyle = r === 0 ? '#ffffff' : (c === 3 ? '#b00000' : '#111111');
          ctx.font = `${r === 0 || c === 3 ? 'bold ' : ''}${isPortrait ? 17 : 21}px "Courier New", monospace`;
          ctx.fillText(rows[r][c], cx, ry + rowH * 0.62);
          cx += colWidths[c];
        }
      }
    } else {
      ctx.fillStyle = '#555';
      ctx.font = 'bold 22px "Courier New", monospace';
      ctx.fillText('Awaiting DuckDB execution... (Log_Parser preserves UNPARSED rows)', gridX + 24, gridY + 60);
    }

    drawTaskbar(W, H, ['Query_Terminal', 'Stitch_Upload_Window'], t);
  }

  // SCENE 4: 62 - 88s (Query_Sanitizer + NL_Translator + MCP Bridge)
  function renderScene4(t, W, H) {
    const lt = t - SCENES[3].start;
    const isPortrait = aspect === '9:16';

    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, W, H);

    // Phase A (0 - 13s): Query_Sanitizer blocks injection & traversal
    // Phase B (13 - 26s): NL_Translator + MCP Bridge
    const isPhaseB = lt >= 13;

    if (!isPhaseB) {
      drawPill(isPortrait ? 60 : 80, 44, 'SECURITY SANDBOX · QUERY_SANITIZER + READ-ONLY DUCKDB', '#ff5555', '#1f0808', '#ff7777', 22);

      const wx = isPortrait ? 50 : 120;
      const wy = 120;
      const ww = W - (isPortrait ? 100 : 240);
      const wh = isPortrait ? 980 : 680;
      drawWin95Window(wx, wy, ww, wh, 'Query_Sanitizer — Security Gate Interception', { titleColor1: '#660000', titleColor2: '#b30000' });

      // Adversarial input box
      ctx.fillStyle = '#0b0b0b';
      ctx.fillRect(wx + 28, wy + 60, ww - 56, 140);
      ctx.fillStyle = '#ff6b6b';
      ctx.font = `bold ${isPortrait ? 22 : 26}px "Courier New", monospace`;
      ctx.fillText('DROP TABLE store.users; -- ../../etc/passwd', wx + 48, wy + 120);
      ctx.fillStyle = '#ffb86c';
      ctx.font = `bold ${isPortrait ? 18 : 20}px "Courier New", monospace`;
      ctx.fillText('LOAD httpfs; COPY orders TO \'/tmp/leak.csv\';', wx + 48, wy + 165);

      // Red Win95 Error Banner
      const bannerIn = easeOut(progress(lt, 2.2, 3.2));
      ctx.save();
      ctx.globalAlpha = bannerIn;
      ctx.fillStyle = '#ffd6d6';
      ctx.fillRect(wx + 28, wy + 225, ww - 56, 175);
      ctx.strokeStyle = '#cc0000';
      ctx.lineWidth = 4;
      ctx.strokeRect(wx + 28, wy + 225, ww - 56, 175);
      ctx.fillStyle = '#990000';
      ctx.font = `bold ${isPortrait ? 24 : 28}px "Courier New", monospace`;
      ctx.fillText('⛔ REJECTED BY QUERY_SANITIZER (0 queries executed)', wx + 48, wy + 275);
      ctx.fillStyle = '#330000';
      ctx.font = `bold ${isPortrait ? 18 : 21}px "Courier New", monospace`;
      ctx.fillText('• Disallowed keyword: DROP (blocked: DROP/DELETE/ATTACH/COPY/INSERT/UPDATE/CREATE/ALTER)', wx + 48, wy + 322);
      ctx.fillText('• Path traversal token detected & logged as [REDACTED] at WARNING level', wx + 48, wy + 362);
      ctx.restore();

      // Hardened guarantees grid
      const guards = [
        [':memory: DuckDB', 'Zero persistent disk writes'],
        ['Extension Allowlist', 'Blocks httpfs, fts, excel'],
        ['30s Query Timeout', 'Thread-guarded execution'],
        ['10,000 Row Cap', 'Truncated flag + total_rows']
      ];
      const cols = isPortrait ? 1 : 2;
      guards.forEach(([title, sub], i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const gx = wx + 28 + col * ((ww - 80) / cols + 24);
        const gy = wy + 435 + row * 120;
        const gw = (ww - 80) / cols;
        ctx.fillStyle = '#141c24';
        ctx.fillRect(gx, gy, gw, 98);
        ctx.strokeStyle = '#00ff66';
        ctx.lineWidth = 2;
        ctx.strokeRect(gx, gy, gw, 98);
        ctx.fillStyle = '#00ff66';
        ctx.font = 'bold 22px "Courier New", monospace';
        ctx.fillText(`✓ ${title}`, gx + 20, gy + 38);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '18px "Courier New", monospace';
        ctx.fillText(sub, gx + 20, gy + 72);
      });
    } else {
      // Phase B: NL_Translator + MCP Bridge
      const pt = lt - 13;
      drawPill(isPortrait ? 60 : 80, 44, 'NL_TRANSLATOR + MCP BRIDGE (/api/mcp/query)', '#66d9ff', '#071824', '#66d9ff', 22);

      const wx = isPortrait ? 50 : 100;
      const wy = 120;
      const ww = W - (isPortrait ? 100 : 200);
      const wh = isPortrait ? 1080 : 720;
      drawWin95Window(wx, wy, ww, wh, 'Query_Terminal [NL Mode] & MCP Agent Endpoint');

      // Plain-English input
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(wx + 28, wy + 60, ww - 56, 86);
      ctx.strokeStyle = '#000080';
      ctx.lineWidth = 3;
      ctx.strokeRect(wx + 28, wy + 60, ww - 56, 86);
      ctx.fillStyle = '#000080';
      ctx.font = `bold ${isPortrait ? 20 : 24}px "Courier New", monospace`;
      ctx.fillText('NL Prompt: "Show failed orders with gateway ERROR logs"', wx + 48, wy + 110);

      // Editable SQL Preview
      const prevIn = easeOut(progress(pt, 1.0, 2.5));
      ctx.save();
      ctx.globalAlpha = prevIn;
      ctx.fillStyle = '#07140d';
      ctx.fillRect(wx + 28, wy + 170, ww - 56, 175);
      ctx.strokeStyle = '#00ff66';
      ctx.strokeRect(wx + 28, wy + 170, ww - 56, 175);
      ctx.fillStyle = '#00ff66';
      ctx.font = `bold ${isPortrait ? 19 : 22}px "Courier New", monospace`;
      ctx.fillText('-- Editable NL_Translator SELECT Preview (re-sanitized on Confirm):', wx + 46, wy + 212);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText('SELECT o.id, o.amount, l.timestamp, l.message FROM store.orders o', wx + 46, wy + 258);
      ctx.fillText("JOIN payment_gateway.log_entries l ON CAST(o.user_id AS VARCHAR) = l.user_id", wx + 46, wy + 294);
      ctx.fillText("WHERE o.status = 'failed' AND l.severity = 'ERROR';", wx + 46, wy + 330);
      ctx.restore();

      // MCP Bridge Card
      const mcpIn = easeOut(progress(pt, 4.0, 5.5));
      ctx.save();
      ctx.globalAlpha = mcpIn;
      ctx.fillStyle = '#111827';
      ctx.fillRect(wx + 28, wy + 370, ww - 56, wh - 405);
      ctx.strokeStyle = '#66d9ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(wx + 28, wy + 370, ww - 56, wh - 405);
      ctx.fillStyle = '#66d9ff';
      ctx.font = 'bold 24px "Courier New", monospace';
      ctx.fillText('MCP-Compatible Bridge for Automated AI Agents', wx + 48, wy + 414);
      ctx.fillStyle = '#f8fafc';
      ctx.font = `${isPortrait ? 18 : 21}px "Courier New", monospace`;
      ctx.fillText('GET  /api/mcp/tool-schema  →  necroquery_nl_to_sql JSON schema', wx + 48, wy + 466);
      ctx.fillText('POST /api/mcp/query        →  NL_Translator → Query_Sanitizer → DuckDB', wx + 48, wy + 508);
      ctx.fillStyle = '#00ff66';
      ctx.fillText('HTTP 200 {"sql": "...", "result": {"columns": [...], "rows": [...]}}', wx + 48, wy + 560);
      ctx.restore();
    }

    drawTaskbar(W, H, ['Query_Sanitizer', 'NL_Translator', 'MCP_Bridge'], t);
  }

  // SCENE 5: 88 - 110s (Autopsy Diff & Live Heartbeat Monitor)
  function renderScene5(t, W, H) {
    const lt = t - SCENES[4].start;
    const isPortrait = aspect === '9:16';

    ctx.fillStyle = '#005555';
    ctx.fillRect(0, 0, W, H);

    // Window 1: Autopsy_Window
    const awX = isPortrait ? 50 : 60;
    const awY = isPortrait ? 70 : 75;
    const awW = isPortrait ? W - 100 : 940;
    const awH = isPortrait ? 760 : 860;
    drawWin95Window(awX, awY, awW, awH, 'Autopsy_Window — Snapshot Diff (healthy_v1 vs crash_v2)');

    // Error Spikes banner (Requirement 8.5: delta > +10)
    ctx.fillStyle = '#5c0000';
    ctx.fillRect(awX + 22, awY + 56, awW - 44, 118);
    ctx.strokeStyle = '#ff4444';
    ctx.lineWidth = 3;
    ctx.strokeRect(awX + 22, awY + 56, awW - 44, 118);
    ctx.fillStyle = '#ff6666';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText('⚠ ERROR SPIKES DETECTED (DELTA > +10)', awX + 40, awY + 98);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 21px "Courier New", monospace';
    ctx.fillText('payment_gateway.log [ERROR]: +14  |  [FATAL]: +4', awX + 40, awY + 142);

    // Diff entries (Green added, Red removed, Amber type-changed)
    const diffs = [
      { bg: '#c8f7c5', fg: '#0a4d0a', tag: '+ ADDED COLUMN', text: 'store.orders.retry_count (INTEGER)' },
      { bg: '#ffeaa7', fg: '#7a4f00', tag: '~ TYPE CHANGED', text: 'store.orders.amount: INTEGER -> DECIMAL(10,2)' },
      { bg: '#ffd6d6', fg: '#7a0000', tag: '- REMOVED TABLE', text: 'store.legacy_tokens (dropped in crash_v2)' },
      { bg: '#d9edf7', fg: '#0c3b5e', tag: 'Δ LOG SEVERITY', text: 'payment_gateway.log [WARN]: +6 (within threshold)' }
    ];
    diffs.forEach((d, i) => {
      const dy = awY + 200 + i * (isPortrait ? 120 : 145);
      const dh = isPortrait ? 102 : 122;
      if (lt > i * 1.2) {
        ctx.fillStyle = d.bg;
        ctx.fillRect(awX + 22, dy, awW - 44, dh);
        ctx.strokeStyle = '#404040';
        ctx.lineWidth = 2;
        ctx.strokeRect(awX + 22, dy, awW - 44, dh);
        ctx.fillStyle = d.fg;
        ctx.font = 'bold 21px "Courier New", monospace';
        ctx.fillText(d.tag, awX + 40, dy + 40);
        ctx.font = 'bold 20px "Courier New", monospace';
        ctx.fillText(d.text, awX + 40, dy + 82);
      }
    });

    // Window 2: Heartbeat_Monitor
    const hwX = isPortrait ? 50 : 1030;
    const hwY = isPortrait ? 865 : 75;
    const hwW = isPortrait ? W - 100 : 830;
    const hwH = isPortrait ? 780 : 860;
    drawWin95Window(hwX, hwY, hwW, hwH, 'Heartbeat_Monitor — WebSocket Live Telemetry');

    // Oscilloscope Canvas Screen
    const oscX = hwX + 24;
    const oscY = hwY + 58;
    const oscW = hwW - 48;
    const oscH = isPortrait ? 390 : 460;
    ctx.fillStyle = '#030b06';
    ctx.fillRect(oscX, oscY, oscW, oscH);
    ctx.strokeStyle = '#14532d';
    ctx.lineWidth = 2;
    for (let gx = 0; gx < oscW; gx += 60) {
      ctx.beginPath(); ctx.moveTo(oscX + gx, oscY); ctx.lineTo(oscX + gx, oscY + oscH); ctx.stroke();
    }
    for (let gy = 0; gy < oscH; gy += 60) {
      ctx.beginPath(); ctx.moveTo(oscX, oscY + gy); ctx.lineTo(oscX + oscW, oscY + gy); ctx.stroke();
    }

    // Scrolling 60-sample query latency waveform
    ctx.save();
    ctx.strokeStyle = '#00ff66';
    ctx.lineWidth = 3.5;
    ctx.shadowColor = '#00ff66';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    const samples = 60;
    for (let i = 0; i < samples; i++) {
      const px = oscX + (i / (samples - 1)) * oscW;
      const phase = i * 0.45 - lt * 4.5;
      const spike = (i === 42) ? 0.85 : 0;
      const val = 0.18 + 0.14 * Math.sin(phase) + 0.09 * Math.cos(phase * 2.3) + spike * 0.55;
      const py = oscY + oscH - clamp(val, 0.05, 0.92) * (oscH - 40);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Red error sample dot
    const errX = oscX + (42 / (samples - 1)) * oscW;
    const errY = oscY + oscH - 0.85 * (oscH - 40);
    ctx.fillStyle = '#ff4444';
    ctx.beginPath();
    ctx.arc(errX, errY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Live counters
    const rowsStitched = Math.floor(320 + lt * 84);
    const msNow = (3.8 + Math.abs(Math.sin(lt * 2.5)) * 4.1).toFixed(1);
    const statY = oscY + oscH + 28;
    ctx.fillStyle = '#0a140e';
    ctx.fillRect(oscX, statY, oscW, hwH - (statY - hwY) - 24);
    ctx.fillStyle = '#00ff66';
    ctx.font = 'bold 26px "Courier New", monospace';
    ctx.fillText(`LAST QUERY:   ${msNow} ms`, oscX + 24, statY + 52);
    ctx.fillText(`ROWS STITCHED: ${rowsStitched.toLocaleString()}`, oscX + 24, statY + 104);
    ctx.fillStyle = '#ff6b6b';
    ctx.fillText('QUERY ERRORS:  1 (Sanitizer Blocked)', oscX + 24, statY + 156);

    // Parser Health Badge: GREEN
    ctx.fillStyle = '#00aa00';
    ctx.fillRect(oscX + 24, statY + 195, oscW - 48, 56);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText('PARSER HEALTH: GREEN (0.0% UNPARSED)', oscX + 44, statY + 230);

    drawTaskbar(W, H, ['Autopsy_Window', 'Heartbeat_Monitor', 'ws://session/'], t);
  }

  // SCENE 6: 110 - 135s (Built with Kiro & Outro)
  function renderScene6(t, W, H) {
    const lt = t - SCENES[5].start;
    const isPortrait = aspect === '9:16';

    if (!drawImageCover(assets.hook, 0, 0, W, H, 1.05, 0.28)) {
      ctx.fillStyle = '#05080d';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.fillStyle = 'rgba(6, 10, 14, 0.80)';
    ctx.fillRect(0, 0, W, H);

    drawPill(isPortrait ? 60 : 80, 44, 'BUILT WITH KIRO · SPEC-DRIVEN ENGINEERING', '#00ff66', '#04120c', '#00ff66', 22);

    // Two side-by-side / stacked panels: Kiro Spec Stack & Hypothesis PBT Pass
    const leftX = isPortrait ? 50 : 80;
    const leftY = 110;
    const leftW = isPortrait ? W - 100 : 840;
    const leftH = isPortrait ? 600 : 540;

    drawWin95Window(leftX, leftY, leftW, leftH, '.kiro/ — Spec, Steering & Agent Architecture');
    ctx.fillStyle = '#0a0f14';
    ctx.fillRect(leftX + 18, leftY + 52, leftW - 36, leftH - 70);

    const kiroItems = [
      ['requirements.md', '16 formal EARS requirements'],
      ['design.md', 'Full architecture + 6 correctness properties'],
      ['tech-standards.md', 'Strict relative imports + zero-CDN UI'],
      ['sql-security-auditor', 'Dedicated subagent for injection & traversal'],
      ['auto-test & doc-sync', 'Kiro hooks enforcing pytest on save']
    ];
    kiroItems.forEach(([k, v], i) => {
      const ky = leftY + 90 + i * 90;
      ctx.fillStyle = '#00ff66';
      ctx.font = 'bold 22px "Courier New", monospace';
      ctx.fillText(`▸ ${k}`, leftX + 40, ky);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '19px "Courier New", monospace';
      ctx.fillText(`  ${v}`, leftX + 40, ky + 32);
    });

    const rightX = isPortrait ? 50 : 960;
    const rightY = isPortrait ? 740 : 110;
    const rightW = isPortrait ? W - 100 : 880;
    const rightH = isPortrait ? 600 : 540;

    drawWin95Window(rightX, rightY, rightW, rightH, 'pytest + Hypothesis — Property-Based Verification');
    ctx.fillStyle = '#061108';
    ctx.fillRect(rightX + 18, rightY + 52, rightW - 36, rightH - 70);

    const tests = [
      'P1: Log_Parser 1-record-per-line invariant    [PASSED · 100 ex]',
      'P2: Log_Parser <-> Pretty_Printer round-trip  [PASSED · 100 ex]',
      'P3: Query_Sanitizer strict binary contract    [PASSED · 100 ex]',
      'P4: 100% rejection of disallowed SQL keywords [PASSED · 100 ex]',
      'P5: Zero false positives on safe SELECTs      [PASSED · 100 ex]',
      'Unit: DuckDB namespace isolation & 10k cap    [PASSED]'
    ];
    ctx.font = `bold ${isPortrait ? 18 : 20}px "Courier New", monospace`;
    tests.forEach((line, i) => {
      if (lt > i * 0.7) {
        ctx.fillStyle = '#00ff66';
        ctx.fillText(`✓ ${line}`, rightX + 36, rightY + 100 + i * 68);
      }
    });

    // Bottom Closing CTA Banner (kept well above caption bar)
    const ctaY = isPortrait ? 1380 : 685;
    const ctaIn = easeOut(progress(lt, 4.5, 6.0));
    ctx.save();
    ctx.globalAlpha = ctaIn;
    ctx.fillStyle = 'rgba(0, 20, 12, 0.92)';
    ctx.fillRect(leftX, ctaY, W - leftX * 2, isPortrait ? 250 : 195);
    ctx.strokeStyle = '#00ff66';
    ctx.lineWidth = 3;
    ctx.strokeRect(leftX, ctaY, W - leftX * 2, isPortrait ? 260 : 195);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${isPortrait ? 52 : 58}px "Courier New", monospace`;
    ctx.fillText('NECROQUERY', leftX + 36, ctaY + 72);
    ctx.fillStyle = '#00ff66';
    ctx.font = `bold ${isPortrait ? 24 : 28}px "Courier New", monospace`;
    ctx.fillText('Stitch dead logs & live databases back together.', leftX + 36, ctaY + 128);
    ctx.fillStyle = '#9fb0c3';
    ctx.font = `bold ${isPortrait ? 20 : 22}px "Courier New", monospace`;
    ctx.fillText('Live: https://necro-query.vercel.app  ·  Kiroween 2026 Hackathon (Frankenstein)', leftX + 36, ctaY + 170);
    ctx.restore();
  }

  // --- Master Render ---
  function render(t) {
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const idx = getSceneIndex(t);
    if (idx === 0) renderScene1(t, W, H);
    else if (idx === 1) renderScene2(t, W, H);
    else if (idx === 2) renderScene3(t, W, H);
    else if (idx === 3) renderScene4(t, W, H);
    else if (idx === 4) renderScene5(t, W, H);
    else renderScene6(t, W, H);

    // Subtitles / Captions
    if (captionsEnabled) {
      const cap = SCENES[idx].caption;
      const pad = aspect === '16:9' ? 140 : 60;
      const boxW = W - pad * 2;
      const boxH = aspect === '16:9' ? 76 : 120;
      const boxY = H - (aspect === '16:9' ? 132 : 190);
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fillRect(pad, boxY, boxW, boxH);
      ctx.strokeStyle = 'rgba(0, 255, 102, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(pad, boxY, boxW, boxH);
      ctx.fillStyle = '#f8fafc';
      ctx.font = `bold ${aspect === '16:9' ? 22 : 24}px "Courier New", monospace`;
      drawWrappedText(cap, pad + 24, boxY + 32, boxW - 48, 30);
      ctx.restore();
    }

    // CRT Scanlines over everything
    drawCRTScanlines(W, H, t);

    // Top-right progress clock badge
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(W - 180, 20, 156, 36);
    ctx.strokeStyle = '#00ff66';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(W - 180, 20, 156, 36);
    ctx.fillStyle = '#00ff66';
    ctx.font = 'bold 18px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${formatTime(t)} / 02:15`, W - 102, 38);
    ctx.restore();

    scrubber.value = t.toFixed(1);
    timeLabel.textContent = `${formatTime(t)} / 02:15`;
    updatePills(t);
  }

  function loop(ts) {
    if (!playing) {
      lastFrameTs = null;
      return;
    }
    if (lastFrameTs === null) lastFrameTs = ts;
    const dt = Math.min(0.1, (ts - lastFrameTs) / 1000);
    lastFrameTs = ts;
    currentTime += dt;

    const idx = getSceneIndex(currentTime);
    if (idx !== lastCueScene) {
      lastCueScene = idx;
      playSceneCue(idx);
      speakScene(idx);
    }

    // Subtle mechanical key click during SQL typing in Scene 3
    if (idx === 2 && currentTime > 39.5 && currentTime < 47.5) {
      const step = Math.floor(currentTime * 10);
      if (step !== lastTickStep) {
        lastTickStep = step;
        playTone(880 + (step % 3) * 120, 0.025, 'square', 0.04, 0);
      }
    }

    if (currentTime >= TOTAL_DURATION) {
      currentTime = TOTAL_DURATION;
      playing = false;
      playBtn.textContent = '▶ Play';
      render(currentTime);
      if (activeRecorder && activeRecorder.state === 'recording') {
        activeRecorder.stop();
      }
      return;
    }

    render(currentTime);
    requestAnimationFrame(loop);
  }

  function seekTo(t) {
    currentTime = clamp(t, 0, TOTAL_DURATION);
    lastCueScene = getSceneIndex(currentTime);
    render(currentTime);
  }

  // --- Controls ---
  playBtn.onclick = () => {
    ensureAudio();
    if (playing) {
      playing = false;
      playBtn.textContent = '▶ Play';
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } else {
      if (currentTime >= TOTAL_DURATION - 0.1) currentTime = 0;
      playing = true;
      lastCueScene = -1;
      playBtn.textContent = '⏸ Pause';
      requestAnimationFrame(loop);
    }
  };

  restartBtn.onclick = () => {
    ensureAudio();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    currentTime = 0;
    lastCueScene = -1;
    render(0);
    if (!playing) {
      playing = true;
      playBtn.textContent = '⏸ Pause';
      requestAnimationFrame(loop);
    }
  };

  aspectSelect.onchange = () => {
    aspect = aspectSelect.value;
    if (aspect === '16:9') {
      canvas.width = 1920;
      canvas.height = 1080;
    } else {
      canvas.width = 1080;
      canvas.height = 1920;
    }
    render(currentTime);
  };

  sfxBtn.onclick = () => {
    sfxEnabled = !sfxEnabled;
    sfxBtn.textContent = sfxEnabled ? '🔊 SFX: ON' : '🔇 SFX: OFF';
  };

  ttsBtn.onclick = () => {
    ttsEnabled = !ttsEnabled;
    ttsBtn.textContent = ttsEnabled ? '🗣 Voiceover: ON' : '🗣 Voiceover: OFF';
    if (!ttsEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  };

  captionBtn.onclick = () => {
    captionsEnabled = !captionsEnabled;
    captionBtn.textContent = captionsEnabled ? '💬 Captions: ON' : '💬 Captions: OFF';
    render(currentTime);
  };

  scrubber.oninput = () => {
    seekTo(parseFloat(scrubber.value));
  };

  // --- Built-in Browser MediaRecorder Export (.webm) ---
  let activeRecorder = null;
  exportBtn.onclick = () => {
    if (activeRecorder && activeRecorder.state === 'recording') {
      activeRecorder.stop();
      return;
    }
    ensureAudio();
    try {
      const videoStream = canvas.captureStream(60);
      const tracks = [...videoStream.getVideoTracks()];
      if (audioDest) {
        tracks.push(...audioDest.stream.getAudioTracks());
      }
      const combined = new MediaStream(tracks);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';

      const chunks = [];
      activeRecorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 8_000_000 });
      activeRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      activeRecorder.onstop = () => {
        exportBtn.textContent = '⬇ Export Video (.webm)';
        recBadge.textContent = 'READY · 135s';
        if (!chunks.length) return;
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `necroquery-kiroween-reel-${aspect === '16:9' ? '16x9' : '9x16'}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        statusText.textContent = 'Export complete! Downloaded .webm reel (plays cleanly in VLC, Chrome, or upload directly to YouTube/Devpost).';
      };

      currentTime = 0;
      lastCueScene = -1;
      playing = true;
      playBtn.textContent = '⏸ Pause';
      exportBtn.textContent = '⏹ Stop & Save Export';
      recBadge.textContent = '● RECORDING...';
      statusText.textContent = 'Recording full 2:15 reel in real time... leave this tab visible until 02:15 completes (or click Stop anytime).';
      activeRecorder.start(250);
      requestAnimationFrame(loop);
    } catch (err) {
      statusText.textContent = `Export blocked (${err.message}). Serve via "python -m http.server 8099" inside hackathon_reel/ and retry.`;
    }
  };

  // Expose deterministic frame hooks for headless MP4 rendering
  window.__renderAt = (t) => {
    currentTime = clamp(t, 0, TOTAL_DURATION);
    render(currentTime);
    return currentTime;
  };
  window.__setAspect = (a) => {
    aspect = a === '9:16' ? '9:16' : '16:9';
    aspectSelect.value = aspect;
    if (aspect === '16:9') {
      canvas.width = 1920;
      canvas.height = 1080;
    } else {
      canvas.width = 1080;
      canvas.height = 1920;
    }
    render(currentTime);
  };
  window.__getFramePngDataUrl = () => canvas.toDataURL('image/jpeg', 0.92);

  // Initial frame
  render(0);
})();
