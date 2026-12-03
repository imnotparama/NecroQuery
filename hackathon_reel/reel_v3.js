(() => {
  'use strict';

  // Default timeline (automatically overridden with exact gapless TTS durations by render_mp4_v3.py)
  let SCENES = [
    { id: 'mystery',      title: '1. Mystery',  start: 0.0,  end: 13.5, caption: '2 AM: Sneaker checkout crashes! Clue 1 is a neat notebook, Clue 2 is a messy diary.' },
    { id: 'frankenstein', title: '2. Stitch',   start: 13.5, end: 27.5, caption: 'NecroQuery (Kiroween Frankenstein) stitches your database & log file into ONE smart table!' },
    { id: 'ask',          title: '3. Ask',      start: 27.5, end: 41.0, caption: 'Click Demo Mode, ask "Why did Leo\'s order fail?", and get the answer in 4 milliseconds!' },
    { id: 'shield',       title: '4. Shield',   start: 41.0, end: 53.5, caption: 'Dangerous commands like "DELETE ALL" bounce right off our Read-Only Bodyguard Shield!' },
    { id: 'compare',      title: '5. Compare',  start: 53.5, end: 68.0, caption: 'Autopsy spots differences (Yesterday vs Crash) while Heartbeat Monitor tracks live health.' },
    { id: 'finale',       title: '6. Try Live', start: 68.0, end: 81.5, caption: 'Built spec-first with Kiro & robot-tested safety proofs. Try necro-query.vercel.app!' }
  ];
  let TOTAL_DURATION = 81.5;

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const playBtn = document.getElementById('playBtn');
  const restartBtn = document.getElementById('restartBtn');
  const aspectSelect = document.getElementById('aspectSelect');
  const capBtn = document.getElementById('capBtn');
  const exportBtn = document.getElementById('exportBtn');
  const scrubber = document.getElementById('scrubber');
  const timeLabel = document.getElementById('timeLabel');

  let currentTime = 0;
  let playing = false;
  let lastTs = null;
  let aspect = '16:9';
  let capOn = true;

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const prog = (u, a, b) => clamp((u - a) / Math.max(0.001, b - a));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const easeInOut = (x) => {
    const t = clamp(x);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };
  const easeBack = (x) => {
    const t = clamp(x);
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  function rr(x, y, w, h, r = 20) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function card(x, y, w, h, bg = '#ffffff', border = '#e2e8f0', r = 24, lw = 3) {
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = bg;
    rr(x, y, w, h, r);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
    ctx.restore();
  }

  function pill(x, y, text, bg, fg, border, size = 21) {
    ctx.save();
    ctx.font = `800 ${size}px "Segoe UI", Arial, sans-serif`;
    const w = ctx.measureText(text).width + 36;
    const h = size + 22;
    ctx.fillStyle = bg;
    rr(x, y, w, h, 999);
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 18, y + h / 2 + 1);
    ctx.restore();
    return w;
  }

  function drawBrightBackdrop(W, H, t, topCol, botCol, blobCol1, blobCol2) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, topCol);
    g.addColorStop(1, botCol);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Subtle moving dot pattern
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.045)';
    const step = 64;
    const ox = (t * 16) % step;
    for (let x = -step + ox; x < W; x += step) {
      for (let y = 32; y < H; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Soft floating pastel blobs
    ctx.save();
    ctx.fillStyle = blobCol1;
    ctx.beginPath();
    ctx.arc(W * 0.14 + Math.sin(t * 0.7) * 45, H * 0.25 + Math.cos(t * 0.6) * 35, Math.min(W, H) * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = blobCol2;
    ctx.beginPath();
    ctx.arc(W * 0.85 + Math.cos(t * 0.65) * 45, H * 0.72 + Math.sin(t * 0.75) * 35, Math.min(W, H) * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawChapterBar(W, activeIdx, u) {
    const P = aspect === '9:16';
    const x0 = P ? 40 : 90;
    const y0 = 28;
    const totalW = W - (P ? 220 : 310);
    const gap = 10;
    const bw = (totalW - gap * (SCENES.length - 1)) / SCENES.length;
    ctx.save();
    SCENES.forEach((sc, i) => {
      const bx = x0 + i * (bw + gap);
      const done = i < activeIdx;
      const cur = i === activeIdx;
      ctx.fillStyle = done ? '#10b981' : cur ? '#dbeafe' : 'rgba(15,23,42,0.08)';
      rr(bx, y0, bw, 10, 999);
      ctx.fill();
      if (cur) {
        ctx.fillStyle = '#2563eb';
        rr(bx, y0, Math.max(12, bw * u), 10, 999);
        ctx.fill();
      }
      ctx.fillStyle = cur ? '#1e3a8a' : done ? '#065f46' : '#64748b';
      ctx.font = `800 ${P ? 15 : 17}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText(sc.title, bx + 4, y0 + 30);
    });
    ctx.restore();
  }

  function drawCursor(x, y, clicking) {
    ctx.save();
    ctx.translate(x, y);
    if (clicking) {
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, 34); ctx.lineTo(10, 25);
    ctx.lineTo(17, 41); ctx.lineTo(24, 37); ctx.lineTo(17, 22); ctx.lineTo(28, 22);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawLightning(x1, y1, x2, y2, t, col = '#10b981') {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 16;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < 11; i++) {
      const f = i / 11;
      ctx.lineTo(lerp(x1, x2, f), lerp(y1, y2, f) + Math.sin(t * 36 + i * 3.8) * 20);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  function drawWrapped(text, x, y, maxW, lineH) {
    const words = text.split(' ');
    let line = '', cy = y;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, cy);
        line = w;
        cy += lineH;
      } else line = test;
    }
    if (line) ctx.fillText(line, x, cy);
  }

  // ---------------- SCENE 1: 2 AM SNEAKER MYSTERY ----------------
  function renderScene1(t, u, W, H) {
    const P = aspect === '9:16';
    drawBrightBackdrop(W, H, t, '#f0f9ff', '#fff7ed', 'rgba(56,189,248,0.16)', 'rgba(251,146,60,0.16)');

    pill(P ? 50 : 90, 76, '🎃 KIROWEEN 2026 · REAL-LIFE MYSTERY', '#dbeafe', '#1d4ed8', '#93c5fd', 20);

    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 56 : 68}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('2:00 AM. You buy sneakers online...', P ? 50 : 90, P ? 185 : 185);

    const crashed = u >= 0.22;
    const shake = (u >= 0.22 && u < 0.29) ? Math.sin(t * 75) * 14 : 0;
    const pop = easeBack(prog(u, 0.0, 0.09));
    const cw = P ? W - 100 : 590;
    const cx = (P ? 50 : 90) + shake;
    const cy = P ? 235 : 230;

    ctx.save();
    ctx.translate(cx + cw / 2, cy + 145);
    ctx.scale(pop, pop);
    ctx.translate(-(cx + cw / 2), -(cy + 145));
    card(cx, cy, cw, 290, '#ffffff', crashed ? '#ef4444' : '#3b82f6', 24, 4);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
    ctx.fillText('👟  Air Kiro Sneakers — $149', cx + 30, cy + 68);
    ctx.fillStyle = '#475569';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Buyer: Leo (User #14)', cx + 30, cy + 118);

    card(cx + 30, cy + 165, cw - 60, 82, crashed ? '#ef4444' : '#2563eb', null, 16, 0);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(crashed ? '💥 OOPS! CHECKOUT CRASHED!' : '💳 CLICK TO PAY NOW', cx + cw / 2, cy + 216);
    ctx.textAlign = 'left';
    ctx.restore();

    // Two Clue Cards fly in cleanly
    const c1 = easeBack(prog(u, 0.34, 0.48));
    const c2 = easeBack(prog(u, 0.48, 0.62));
    const floatY = Math.sin(t * 3.0) * 8;
    const bx1 = P ? 50 : 750;
    const by1 = (P ? 570 : 230) + floatY;
    const bx2 = P ? 50 : 1320;
    const by2 = (P ? 880 : 230) - floatY;
    const bw = P ? W - 100 : 500;

    if (c1 > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(c1);
      card(bx1, by1, bw, 270, '#ffffff', '#2563eb', 24, 4);
      pill(bx1 + 26, by1 + 26, '📘 CLUE 1: SHOP NOTEBOOK', '#dbeafe', '#1e40af', null, 20);
      ctx.fillStyle = '#334155';
      ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText('Organized SQLite Database', bx1 + 26, by1 + 108);
      card(bx1 + 26, by1 + 132, bw - 52, 108, '#eff6ff', '#bfdbfe', 14, 2);
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 21px "Courier New", monospace';
      ctx.fillText('User #14  | Leo', bx1 + 44, by1 + 174);
      ctx.fillStyle = '#dc2626';
      ctx.fillText('Order     | FAILED', bx1 + 44, by1 + 212);
      ctx.restore();
    }

    if (c2 > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(c2);
      card(bx2, by2, bw, 270, '#ffffff', '#f97316', 24, 4);
      pill(bx2 + 26, by2 + 26, '📙 CLUE 2: GUARD DIARY', '#ffedd5', '#c2410c', null, 20);
      ctx.fillStyle = '#334155';
      ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText('Messy Server .log File', bx2 + 26, by2 + 108);
      card(bx2 + 26, by2 + 132, bw - 52, 108, '#fff7ed', '#fed7aa', 14, 2);
      ctx.fillStyle = '#9a3412';
      ctx.font = 'bold 20px "Courier New", monospace';
      ctx.fillText('02:01 [ERR] user=14', bx2 + 44, by2 + 174);
      ctx.fillText('Card gateway timed out!', bx2 + 44, by2 + 212);
      ctx.restore();

      // Bouncing != badge
      const midX = P ? W / 2 : (bx1 + bw + bx2) / 2;
      const midY = P ? (by1 + 270 + by2) / 2 : by1 + 135;
      const p = 1 + 0.1 * Math.sin(t * 7);
      ctx.save();
      ctx.translate(midX, midY);
      ctx.scale(p, p);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 34px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('≠', 0, 2);
      ctx.restore();

      // Problem callout bar
      const py = P ? 1190 : 570;
      const pin = easeOut(prog(u, 0.65, 0.78));
      ctx.save();
      ctx.globalAlpha = pin;
      card(P ? 50 : 90, py, W - (P ? 100 : 180), 175, '#fef2f2', '#ef4444', 22, 3);
      ctx.fillStyle = '#b91c1c';
      ctx.font = `900 ${P ? 30 : 38}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('THE PROBLEM: These two files CANNOT talk to each other!', P ? 84 : 132, py + 72);
      ctx.fillStyle = '#475569';
      ctx.font = `700 ${P ? 22 : 26}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('Engineers get stuck scrolling both files separately for hours.', P ? 84 : 132, py + 126);
      ctx.restore();
    }
  }

  // ---------------- SCENE 2: FRANKENSTEIN STITCHING (BRIGHT!) ----------------
  function renderScene2(t, u, W, H) {
    const P = aspect === '9:16';
    drawBrightBackdrop(W, H, t, '#ecfdf5', '#eff6ff', 'rgba(16,185,129,0.18)', 'rgba(59,130,246,0.15)');

    pill(P ? 50 : 90, 76, '⚡ FRANKENSTEIN CATEGORY · THE STITCH ENGINE', '#d1fae5', '#047857', '#34d399', 20);

    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 58 : 72}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('Meet NECROQUERY!', P ? 50 : 90, P ? 185 : 185);

    const fly = easeInOut(prog(u, 0.05, 0.42));
    const cw = P ? 430 : 540;
    const ch = 265;
    const lx = lerp(P ? -220 : 60, P ? 50 : W / 2 - cw - 26, fly);
    const rx = lerp(P ? W : W - cw - 60, P ? W - cw - 50 : W / 2 + 26, fly);
    const cy = 240;

    card(lx, cy, cw, ch, '#ffffff', '#2563eb', 24, 4);
    pill(lx + 26, cy + 26, '📘 Neat Database', '#dbeafe', '#1d4ed8', null, 20);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText('store.sqlite', lx + 28, cy + 115);
    ctx.fillStyle = '#475569';
    ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Users, Orders, Prices', lx + 28, cy + 168);

    card(rx, cy, cw, ch, '#ffffff', '#f97316', 24, 4);
    pill(rx + 26, cy + 26, '📙 Messy Log File', '#ffedd5', '#c2410c', null, 20);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText('payment_gateway.log', rx + 28, cy + 115);
    ctx.fillStyle = '#475569';
    ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Timestamps & Errors', rx + 28, cy + 168);

    // Electric green stitch + confetti burst!
    if (u >= 0.36) {
      drawLightning(lx + cw - 8, cy + 38, rx + 8, cy + ch - 38, t, '#10b981');
      drawLightning(rx + 8, cy + 38, lx + cw - 8, cy + ch - 38, t + 1.1, '#059669');

      // Confetti dots radiating from seam
      const burst = prog(u, 0.38, 0.75);
      const colors = ['#10b981', '#2563eb', '#f59e0b', '#ec4899'];
      ctx.save();
      for (let i = 0; i < 18; i++) {
        const ang = (i / 18) * Math.PI * 2 + 0.2;
        const r = burst * (160 + (i % 3) * 70);
        ctx.globalAlpha = 1 - burst * 0.85;
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath();
        ctx.arc(W / 2 + Math.cos(ang) * r, cy + ch / 2 + Math.sin(ang) * r, 8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      const pop = easeBack(prog(u, 0.40, 0.54));
      ctx.save();
      ctx.translate(W / 2, cy + ch / 2);
      ctx.scale(pop, pop);
      card(-175, -42, 350, 84, '#059669', '#ffffff', 999, 4);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 25px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('⚡ STITCHED TOGETHER!', 0, 2);
      ctx.restore();
    }

    // Unified cheerful result banner
    const rIn = easeBack(prog(u, 0.58, 0.72));
    if (rIn > 0) {
      const by = P ? 580 : 565;
      ctx.save();
      ctx.globalAlpha = clamp(rIn);
      card(P ? 50 : 140, by, W - (P ? 100 : 280), 210, '#ffffff', '#10b981', 26, 4);
      ctx.fillStyle = '#059669';
      ctx.font = `900 ${P ? 32 : 40}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('One Super-Smart Living Table Inside Your Browser!', P ? 84 : 184, by + 84);
      ctx.fillStyle = '#475569';
      ctx.font = `700 ${P ? 22 : 26}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('Drag, drop, or click Demo Mode — powered by an isolated DuckDB engine.', P ? 84 : 184, by + 144);
      ctx.restore();
    }
  }

  // ---------------- SCENE 3: JUST ASK LIKE A TEXT MESSAGE! ----------------
  function renderScene3(t, u, W, H) {
    const P = aspect === '9:16';
    drawBrightBackdrop(W, H, t, '#eff6ff', '#f5f3ff', 'rgba(59,130,246,0.15)', 'rgba(139,92,246,0.15)');

    pill(P ? 50 : 90, 76, '💬 NO CODING NEEDED · PLAIN ENGLISH MODE', '#e0e7ff', '#4338ca', '#a5b4fc', 20);

    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 56 : 66}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('Just Ask Like a Text Message!', P ? 50 : 90, P ? 185 : 185);

    const wx = P ? 50 : 90;
    const ww = W - wx * 2;
    const clicked = u >= 0.16;

    // Demo Mode button
    card(wx, 220, 390, 72, clicked ? '#10b981' : '#2563eb', '#ffffff', 16, 3);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 25px "Segoe UI", Arial, sans-serif';
    ctx.fillText(clicked ? '✓ Demo Mode Ready!' : '⚡ 1-Click Demo Mode', wx + 32, 265);

    // Search/Question bar
    card(wx, 320, ww, 132, '#ffffff', '#2563eb', 22, 3.5);
    const q = 'Why did Leo\'s order fail?';
    const typed = q.slice(0, Math.floor(prog(u, 0.20, 0.48) * q.length));
    ctx.fillStyle = '#64748b';
    ctx.font = '800 20px "Segoe UI", Arial, sans-serif';
    ctx.fillText('YOU ASK:', wx + 32, 362);
    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 32 : 42}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText(`"${typed}${Math.floor(t * 3) % 2 === 0 ? '|' : ''}"`, wx + 32, 418);

    // Lightning Speed indicator
    if (u >= 0.50) {
      const aIn = easeOut(prog(u, 0.50, 0.58));
      ctx.save();
      ctx.globalAlpha = aIn;
      pill(W / 2 - 285, 476, '⚡ Instant Answer in 4.2 Milliseconds!', '#d1fae5', '#065f46', '#10b981', 22);
      ctx.restore();
    }

    // 3 Pop-up Answer Cards
    const ansStart = 0.55;
    if (u >= ansStart) {
      const cards = [
        { icon: '👤', title: 'WHO?', val: 'Leo (User #14)', sub: 'Found in Database', col: '#2563eb', bg: '#eff6ff' },
        { icon: '👟', title: 'WHAT?', val: 'Order Failed ($149)', sub: 'Found in Database', col: '#f97316', bg: '#fff7ed' },
        { icon: '⚡', title: 'WHY?', val: 'Card Timed Out!', sub: 'Found in Server Log', col: '#10b981', bg: '#ecfdf5' }
      ];
      const cols = P ? 1 : 3;
      const gap = 28;
      const cw = (ww - gap * (cols - 1)) / cols;
      const ch = P ? 150 : 285;
      cards.forEach((c, i) => {
        const pop = easeBack(prog(u, ansStart + i * 0.08, ansStart + i * 0.08 + 0.12));
        if (pop <= 0) return;
        const col = i % cols, row = Math.floor(i / cols);
        const cx = wx + col * (cw + gap);
        const cy = 550 + row * (ch + 20);
        ctx.save();
        ctx.translate(cx + cw / 2, cy + ch / 2);
        ctx.scale(pop, pop);
        ctx.translate(-(cx + cw / 2), -(cy + ch / 2));
        card(cx, cy, cw, ch, c.bg, c.col, 24, 4);
        ctx.fillStyle = c.col;
        ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
        ctx.fillText(`${c.icon}  ${c.title}`, cx + 30, cy + 56);
        ctx.fillStyle = '#0f172a';
        ctx.font = `900 ${P ? 30 : 34}px "Segoe UI", Arial, sans-serif`;
        ctx.fillText(c.val, cx + 30, cy + (P ? 105 : 145));
        ctx.fillStyle = '#475569';
        ctx.font = '700 20px "Segoe UI", Arial, sans-serif';
        ctx.fillText(c.sub, cx + 30, cy + (P ? 135 : 225));
        ctx.restore();
      });
    }

    if (u < 0.22) {
      const cp = easeInOut(prog(u, 0.04, 0.15));
      drawCursor(lerp(W * 0.65, wx + 200, cp), lerp(H * 0.72, 256, cp), u > 0.14 && u < 0.18);
    }
  }

  // ---------------- SCENE 4: BODYGUARD SHIELD ----------------
  function renderScene4(t, u, W, H) {
    const P = aspect === '9:16';
    drawBrightBackdrop(W, H, t, '#fef2f2', '#ecfdf5', 'rgba(239,68,68,0.12)', 'rgba(16,185,129,0.16)');

    pill(P ? 50 : 90, 76, '🛡️ 100% SAFE · READ-ONLY BODYGUARD SHIELD', '#fee2e2', '#b91c1c', '#fca5a5', 20);

    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 54 : 66}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('What if someone tries to break it?', P ? 50 : 90, P ? 185 : 185);

    // Safe Vault on right
    const vx = P ? W / 2 - 220 : W - 520;
    const vy = P ? 940 : 275;
    card(vx, vy, 430, 380, '#ffffff', '#10b981', 28, 5);
    ctx.fillStyle = '#059669';
    ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🔒 YOUR SAFE VAULT', vx + 215, vy + 95);
    ctx.fillStyle = '#334155';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Read-Only Memory Box', vx + 215, vy + 165);
    ctx.fillText('Zero Real File Edits', vx + 215, vy + 215);
    ctx.fillText('30s Timeout Guard', vx + 215, vy + 265);
    ctx.textAlign = 'left';

    const sx = P ? W / 2 : W / 2 + 80;
    const sy = P ? 650 : 465;

    // Attack bubble flies in -> bounces off at u=0.45!
    let ax, ay, rot = 0;
    if (u < 0.45) {
      const f = easeInOut(prog(u, 0.05, 0.45));
      ax = lerp(80, sx - 250, f);
      ay = P ? lerp(280, sy - 120, f) : 405;
    } else {
      const b = easeOut(prog(u, 0.45, 0.72));
      ax = lerp(sx - 250, -560, b);
      ay = (P ? sy - 120 : 405) + b * 240;
      rot = -b * 0.85;
    }

    ctx.save();
    ctx.translate(ax + 195, ay + 60);
    ctx.rotate(rot);
    card(-195, -60, 390, 120, '#ef4444', '#ffffff', 20, 4);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 27px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('💣 DELETE ALL USERS!', 0, -4);
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillText('DROP TABLE / ../../etc/passwd', 0, 34);
    ctx.restore();

    // Shiny Emerald Shield
    const spop = easeBack(prog(u, 0.22, 0.38));
    if (spop > 0) {
      const hit = (u >= 0.44 && u < 0.53) ? 1.15 : 1.0;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(spop * hit, spop * hit);
      ctx.shadowColor = 'rgba(16,185,129,0.45)';
      ctx.shadowBlur = 30;
      ctx.fillStyle = '#10b981';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, -145); ctx.lineTo(130, -90); ctx.lineTo(110, 55);
      ctx.lineTo(0, 145); ctx.lineTo(-110, 55); ctx.lineTo(-130, -90);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🛡️ SHIELD', 0, -12);
      ctx.font = '900 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText('BLOCKED!', 0, 30);
      ctx.restore();
    }

    // Green Checkmark Banner
    if (u >= 0.56) {
      const st = easeBack(prog(u, 0.56, 0.68));
      const by = P ? 1380 : 715;
      ctx.save();
      ctx.globalAlpha = clamp(st);
      card(P ? 50 : 90, by, W - (P ? 100 : 180), 125, '#ecfdf5', '#10b981', 20, 3.5);
      ctx.fillStyle = '#065f46';
      ctx.font = `900 ${P ? 28 : 34}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('✓ Dangerous commands bounce right off—your real data stays 100% safe!', P ? 84 : 132, by + 74);
      ctx.restore();
    }
  }

  // ---------------- SCENE 5: SPOT THE DIFFERENCE + HEARTBEAT ----------------
  function renderScene5(t, u, W, H) {
    const P = aspect === '9:16';
    drawBrightBackdrop(W, H, t, '#fefce8', '#ecfdf5', 'rgba(250,204,21,0.18)', 'rgba(16,185,129,0.16)');

    pill(P ? 50 : 90, 76, '🔍 SPOT THE DIFFERENCE + LIVE HEARTBEAT', '#fef3c7', '#b45309', '#fcd34d', 20);

    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 52 : 62}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('Compare Yesterday vs. Today in Seconds!', P ? 50 : 90, P ? 185 : 185);

    const lx = P ? 50 : 90;
    const ly = 230;
    const lw = P ? W - 100 : 880;
    const lh = 610;
    card(lx, ly, lw, lh, '#ffffff', '#f59e0b', 24, 4);

    const sw = (lw - 72) / 2;
    card(lx + 24, ly + 26, sw, 185, '#ecfdf5', '#10b981', 18, 3);
    ctx.fillStyle = '#047857';
    ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('😊 YESTERDAY', lx + 46, ly + 78);
    ctx.fillStyle = '#334155';
    ctx.font = '700 23px "Segoe UI", Arial, sans-serif';
    ctx.fillText('0 Errors · Smooth sailing!', lx + 46, ly + 132);

    card(lx + 48 + sw, ly + 26, sw, 185, '#fef2f2', '#ef4444', 18, 3);
    ctx.fillStyle = '#b91c1c';
    ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('🔥 TODAY (CRASH)', lx + 70 + sw, ly + 78);
    ctx.fillStyle = '#7f1d1d';
    ctx.font = '800 23px "Segoe UI", Arial, sans-serif';
    ctx.fillText('+14 Error Spike!', lx + 70 + sw, ly + 132);

    const diffs = [
      { bg: '#fee2e2', br: '#ef4444', fg: '#991b1b', txt: '🚨 BIG SPIKE FOUND: +14 Checkout Errors!' },
      { bg: '#dcfce7', br: '#10b981', fg: '#065f46', txt: '🟢 NEW COLUMN: retry_count added' },
      { bg: '#fef3c7', br: '#f59e0b', fg: '#92400e', txt: '🟡 CHANGED: amount INT → DECIMAL' }
    ];
    diffs.forEach((d, i) => {
      const pop = easeBack(prog(u, 0.16 + i * 0.14, 0.28 + i * 0.14));
      if (pop <= 0) return;
      const iy = ly + 245 + i * 114;
      ctx.save();
      ctx.globalAlpha = clamp(pop);
      card(lx + 24, iy, lw - 48, 92, d.bg, d.br, 16, 3);
      ctx.fillStyle = d.fg;
      ctx.font = `900 ${P ? 23 : 26}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText(d.txt, lx + 48, iy + 55);
      ctx.restore();
    });

    // Animated scanning magnifying glass
    const mx = lx + lw / 2 + Math.sin(t * 2.8) * (lw * 0.25);
    const my = ly + 125 + Math.cos(t * 2.3) * 28;
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(mx, my, 42, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(mx + 30, my + 30); ctx.lineTo(mx + 62, my + 62); ctx.stroke();
    ctx.restore();

    // Right panel: Bright Live Heartbeat Monitor
    const rx = P ? 50 : 1010;
    const ry = P ? 875 : 230;
    const rw = P ? W - 100 : 820;
    const rh = P ? 650 : 610;
    card(rx, ry, rw, rh, '#ffffff', '#10b981', 24, 4);

    ctx.fillStyle = '#047857';
    ctx.font = '900 30px "Segoe UI", Arial, sans-serif';
    ctx.fillText('💚 LIVE HEARTBEAT MONITOR', rx + 32, ry + 56);

    const ex = rx + 28, ey = ry + 90, ew = rw - 56, eh = 270;
    card(ex, ey, ew, eh, '#ecfdf5', '#a7f3d0', 18, 2);

    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    for (let i = 0; i <= 120; i++) {
      const f = i / 120;
      const px = ex + f * ew;
      const cyc = ((f * 3.0 - t * 0.95) % 1 + 1) % 1;
      let pulse = 0;
      if (cyc > 0.42 && cyc < 0.47) pulse = -0.35;
      else if (cyc >= 0.47 && cyc < 0.52) pulse = 0.95;
      else if (cyc >= 0.52 && cyc < 0.57) pulse = -0.5;
      const py = ey + eh * 0.58 - pulse * (eh * 0.36);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    const stitched = Math.floor(420 + u * 980);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
    ctx.fillText('⚡ Speed: 4.2 ms', rx + 36, ry + 425);
    ctx.fillStyle = '#2563eb';
    ctx.fillText(`🔗 Clues Stitched: ${stitched.toLocaleString()}`, rx + 36, ry + 480);

    card(rx + 32, ry + 515, rw - 64, 68, '#10b981', null, 16, 0);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 25px "Segoe UI", Arial, sans-serif';
    ctx.fillText('SYSTEM HEALTH: ALL GREEN (100% READY)', rx + 58, ry + 558);
  }

  // ---------------- SCENE 6: KIROWEEN 2026 FINALE ----------------
  function renderScene6(t, u, W, H) {
    const P = aspect === '9:16';
    drawBrightBackdrop(W, H, t, '#ecfdf5', '#eff6ff', 'rgba(16,185,129,0.22)', 'rgba(37,99,235,0.16)');

    pill(P ? 50 : 90, 76, '🏆 KIROWEEN 2026 HACKATHON · FRANKENSTEIN', '#d1fae5', '#065f46', '#34d399', 20);

    const pulse = 1 + 0.025 * Math.sin(t * 4.5);
    ctx.save();
    ctx.translate(W / 2, P ? 260 : 215);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = '#0f172a';
    ctx.font = `900 ${P ? 94 : 114}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('NECROQUERY', 0, 0);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = '#059669';
    ctx.font = `800 ${P ? 32 : 38}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('Stitch dead logs & live databases back to life!', W / 2, P ? 330 : 282);
    ctx.restore();

    const pillars = [
      { icon: '⚡', title: 'Built with Kiro', sub: '16 Specs + Auto Hooks', br: '#2563eb' },
      { icon: '🤖', title: 'Robot-Tested Safety', sub: '100% Read-Only Sandbox', br: '#10b981' },
      { icon: '🎮', title: '1-Click Demo Mode', sub: 'Try in 3 Seconds', br: '#7c3aed' }
    ];
    const cols = P ? 1 : 3;
    const margin = P ? 50 : 90;
    const gap = 28;
    const pw = (W - margin * 2 - gap * (cols - 1)) / cols;
    const ph = P ? 165 : 220;

    pillars.forEach((p, i) => {
      const pop = easeBack(prog(u, 0.08 + i * 0.10, 0.22 + i * 0.10));
      if (pop <= 0) return;
      const col = i % cols, row = Math.floor(i / cols);
      const px = margin + col * (pw + gap);
      const py = (P ? 400 : 340) + row * (ph + 22);
      ctx.save();
      ctx.translate(px + pw / 2, py + ph / 2);
      ctx.scale(pop, pop);
      ctx.translate(-(px + pw / 2), -(py + ph / 2));
      card(px, py, pw, ph, '#ffffff', p.br, 24, 4);
      ctx.fillStyle = p.br;
      ctx.font = '900 30px "Segoe UI", Arial, sans-serif';
      ctx.fillText(`${p.icon}  ${p.title}`, px + 30, py + 74);
      ctx.fillStyle = '#334155';
      ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText(p.sub, px + 30, py + 132);
      ctx.restore();
    });

    // Bright Live URL CTA Card
    const ctaIn = easeBack(prog(u, 0.35, 0.52));
    if (ctaIn > 0) {
      const cy = P ? 1020 : 620;
      ctx.save();
      ctx.globalAlpha = clamp(ctaIn);
      card(margin, cy, W - margin * 2, 200, '#059669', '#ffffff', 26, 4);
      ctx.fillStyle = '#d1fae5';
      ctx.font = '800 26px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('TRY THE LIVE APP RIGHT NOW:', W / 2, cy + 66);
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${P ? 40 : 52}px "Courier New", monospace`;
      ctx.fillText('https://necro-query.vercel.app', W / 2, cy + 136);
      ctx.restore();
    }
  }

  function getSceneIdx(t) {
    for (let i = 0; i < SCENES.length; i++) {
      if (t >= SCENES[i].start && t < SCENES[i].end) return i;
    }
    return SCENES.length - 1;
  }

  function render(t) {
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const idx = getSceneIdx(t);
    const sc = SCENES[idx];
    const u = clamp((t - sc.start) / Math.max(0.001, sc.end - sc.start));

    if (idx === 0) renderScene1(t, u, W, H);
    else if (idx === 1) renderScene2(t, u, W, H);
    else if (idx === 2) renderScene3(t, u, W, H);
    else if (idx === 3) renderScene4(t, u, W, H);
    else if (idx === 4) renderScene5(t, u, W, H);
    else renderScene6(t, u, W, H);

    // Top 6-chapter progress bar & timer pill
    drawChapterBar(W, idx, u);
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(Math.floor(t % 60)).padStart(2, '0');
    const tm = String(Math.floor(TOTAL_DURATION / 60)).padStart(2, '0');
    const ts = String(Math.floor(TOTAL_DURATION % 60)).padStart(2, '0');
    pill(W - 185, 20, `${mm}:${ss} / ${tm}:${ts}`, '#ffffff', '#0f172a', '#cbd5e1', 17);

    // Clean bright captions bar
    if (capOn) {
      const pad = aspect === '16:9' ? 120 : 48;
      const bw = W - pad * 2;
      const bh = aspect === '16:9' ? 90 : 134;
      const by = H - (aspect === '16:9' ? 114 : 164);
      card(pad, by, bw, bh, 'rgba(255, 255, 255, 0.94)', '#10b981', 18, 2.5);
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 ${aspect === '16:9' ? 25 : 26}px "Segoe UI", Arial, sans-serif`;
      drawWrapped(sc.caption, pad + 28, by + 38, bw - 56, 34);
    }

    scrubber.max = TOTAL_DURATION.toFixed(1);
    scrubber.value = t.toFixed(1);
    timeLabel.textContent = `${mm}:${ss} / ${tm}:${ts}`;
  }

  function loop(ts) {
    if (!playing) { lastTs = null; return; }
    if (lastTs === null) lastTs = ts;
    currentTime += Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    if (currentTime >= TOTAL_DURATION) {
      currentTime = TOTAL_DURATION;
      playing = false;
      playBtn.textContent = '▶ Play';
      render(currentTime);
      if (recorder && recorder.state === 'recording') recorder.stop();
      return;
    }
    render(currentTime);
    requestAnimationFrame(loop);
  }

  playBtn.onclick = () => {
    if (playing) { playing = false; playBtn.textContent = '▶ Play'; }
    else {
      if (currentTime >= TOTAL_DURATION - 0.1) currentTime = 0;
      playing = true; playBtn.textContent = '⏸ Pause';
      requestAnimationFrame(loop);
    }
  };
  restartBtn.onclick = () => {
    currentTime = 0; render(0);
    if (!playing) { playing = true; playBtn.textContent = '⏸ Pause'; requestAnimationFrame(loop); }
  };
  aspectSelect.onchange = () => {
    aspect = aspectSelect.value;
    canvas.width = aspect === '16:9' ? 1920 : 1080;
    canvas.height = aspect === '16:9' ? 1080 : 1920;
    render(currentTime);
  };
  capBtn.onclick = () => { capOn = !capOn; capBtn.textContent = capOn ? '💬 Captions: ON' : '💬 Captions: OFF'; render(currentTime); };
  scrubber.oninput = () => { currentTime = clamp(parseFloat(scrubber.value), 0, TOTAL_DURATION); render(currentTime); };

  let recorder = null;
  exportBtn.onclick = () => {
    if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
    const chunks = [];
    recorder = new MediaRecorder(canvas.captureStream(60), { mimeType: 'video/webm', videoBitsPerSecond: 8_000_000 });
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      exportBtn.textContent = '⬇ Export .webm';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      a.download = `necroquery-v3-bright-${aspect}.webm`;
      a.click();
    };
    currentTime = 0; playing = true; playBtn.textContent = '⏸ Pause'; exportBtn.textContent = '⏹ Stop';
    recorder.start(250);
    requestAnimationFrame(loop);
  };

  // Hooks for gapless MP4 renderer
  window.__setTimeline = (ranges, totalDur) => {
    for (let i = 0; i < Math.min(ranges.length, SCENES.length); i++) {
      SCENES[i].start = ranges[i][0];
      SCENES[i].end = ranges[i][1];
    }
    TOTAL_DURATION = totalDur;
    render(currentTime);
  };
  window.__renderAt = (t) => { currentTime = clamp(t, 0, TOTAL_DURATION); render(currentTime); return currentTime; };
  window.__setAspect = (a) => {
    aspect = a === '9:16' ? '9:16' : '16:9';
    aspectSelect.value = aspect;
    canvas.width = aspect === '16:9' ? 1920 : 1080;
    canvas.height = aspect === '16:9' ? 1080 : 1920;
    render(currentTime);
  };
  window.__getFramePngDataUrl = () => canvas.toDataURL('image/jpeg', 0.92);

  render(0);
})();
