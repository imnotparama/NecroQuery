(() => {
  'use strict';

  const TOTAL_DURATION = 110.0; // 1:50 punchy hackathon pitch

  const SCENES = [
    {
      id: 'mystery',
      start: 0,
      end: 16,
      caption: 'Imagine buying sneakers at 2 AM... checkout crashes! Clue 1 is in a neat notebook, Clue 2 is in a messy diary.'
    },
    {
      id: 'frankenstein',
      start: 16,
      end: 34,
      caption: 'Meet NecroQuery (Kiroween Frankenstein): it stitches your neat database and messy log file into ONE living answer.'
    },
    {
      id: 'ask',
      start: 34,
      end: 54,
      caption: 'No database wizardry needed—click Demo Mode, ask "Why did Leo\'s order fail?", and get the answer in milliseconds!'
    },
    {
      id: 'shield',
      start: 54,
      end: 72,
      caption: 'What if someone types "DELETE ALL USERS"? An unbreakable Read-Only Bodyguard Shield blocks it instantly.'
    },
    {
      id: 'timemachine',
      start: 72,
      end: 92,
      caption: 'Autopsy works like Spot-the-Difference (Yesterday vs Crash), while a live Heartbeat Monitor tracks speed & health.'
    },
    {
      id: 'finale',
      start: 92,
      end: 110,
      caption: 'Built spec-first with Kiro & robot-tested safety proofs. Try NecroQuery live at necro-query.vercel.app!'
    }
  ];

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const playBtn = document.getElementById('playBtn');
  const restartBtn = document.getElementById('restartBtn');
  const aspectSelect = document.getElementById('aspectSelect');
  const sfxBtn = document.getElementById('sfxBtn');
  const capBtn = document.getElementById('capBtn');
  const exportBtn = document.getElementById('exportBtn');
  const scrubber = document.getElementById('scrubber');
  const timeLabel = document.getElementById('timeLabel');
  const badge = document.getElementById('badge');

  const assets = { hook: new Image(), stitch: new Image() };
  assets.hook.onload = () => render(currentTime);
  assets.stitch.onload = () => render(currentTime);
  assets.hook.src = 'assets/hook_art.jpg';
  assets.stitch.src = 'assets/stitch_art.jpg';

  let currentTime = 0;
  let playing = false;
  let lastTs = null;
  let aspect = '16:9';
  let sfxOn = true;
  let capOn = true;

  // Math & easing helpers
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const prog = (t, a, b) => clamp((t - a) / Math.max(0.001, b - a));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const easeInOut = (x) => {
    const t = clamp(x);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };
  const easeBack = (x) => {
    const t = clamp(x);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  function roundRect(x, y, w, h, r = 18) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function fillCard(x, y, w, h, bg, border, r = 20, lineW = 3) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = bg;
    roundRect(x, y, w, h, r);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = lineW;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBadge(x, y, text, border = '#00ff88', bg = 'rgba(0,30,18,0.9)', fg = '#00ff88', size = 22) {
    ctx.save();
    ctx.font = `800 ${size}px "Segoe UI", Arial, sans-serif`;
    const w = ctx.measureText(text).width + 38;
    const h = size + 22;
    ctx.fillStyle = bg;
    roundRect(x, y, w, h, 999);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 19, y + h / 2 + 1);
    ctx.restore();
    return w;
  }

  function drawParticles(W, H, t, color = 'rgba(0, 255, 136, 0.28)') {
    ctx.save();
    for (let i = 0; i < 24; i++) {
      const seed = i * 137.5;
      const px = ((seed * 31 + t * (18 + (i % 5) * 7)) % (W + 40)) - 20;
      const py = ((seed * 19 - t * (12 + (i % 4) * 9)) % (H + 40) + H + 40) % (H + 40) - 20;
      const rad = 2 + (i % 4) * 1.6;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawAnimatedGrid(W, H, t, accent = 'rgba(0,255,136,0.06)') {
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    const step = 80;
    const off = (t * 22) % step;
    for (let x = -step + off; x < W; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = -step + off; y < H; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.restore();
  }

  function drawCoverArt(img, W, H, zoom, alpha) {
    if (!img.complete || !img.naturalWidth) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const ir = img.naturalWidth / img.naturalHeight;
    const tr = W / H;
    let dw, dh;
    if (ir > tr) { dh = H * zoom; dw = dh * ir; }
    else { dw = W * zoom; dh = dw / ir; }
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
  }

  function drawCursor(x, y, clicking) {
    ctx.save();
    ctx.translate(x, y);
    if (clicking) {
      ctx.strokeStyle = '#00ff88';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 34);
    ctx.lineTo(10, 25);
    ctx.lineTo(17, 41);
    ctx.lineTo(24, 37);
    ctx.lineTo(17, 22);
    ctx.lineTo(28, 22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawLightning(x1, y1, x2, y2, t, color = '#00ff88') {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    const segs = 12;
    for (let i = 1; i < segs; i++) {
      const f = i / segs;
      const jitter = Math.sin(t * 34 + i * 4.1) * 24;
      ctx.lineTo(lerp(x1, x2, f), lerp(y1, y2, f) + jitter);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  function drawWrapped(text, x, y, maxW, lineH) {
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

  // ---------------- SCENE 1 (0 - 16s): THE 2 AM SNEAKER MYSTERY ----------------
  function renderScene1(t, W, H) {
    const lt = t;
    const P = aspect === '9:16';

    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, W, H);
    drawCoverArt(assets.hook, W, H, 1.0 + 0.06 * prog(lt, 0, 16), 0.22);
    drawAnimatedGrid(W, H, lt, 'rgba(56, 189, 248, 0.06)');
    drawParticles(W, H, lt, 'rgba(248, 113, 113, 0.28)');

    // Top Tag
    drawBadge(P ? 60 : 90, 48, '🎃 KIROWEEN 2026 · REAL-LIFE STORY', '#00ff88', 'rgba(0,30,18,0.9)', '#00ff88', 22);

    // Big simple hook headline
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${P ? 62 : 70}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('2:00 AM. You buy sneakers online...', P ? 60 : 90, P ? 175 : 165);
    ctx.restore();

    // Animated Checkout Card -> crashes at t=3.2s!
    const crashed = lt >= 3.2;
    const shakeX = (lt >= 3.2 && lt < 4.0) ? Math.sin(lt * 70) * 14 : 0;
    const cardScale = easeBack(prog(lt, 0.2, 1.1));
    const cw = P ? W - 120 : 620;
    const ch = 260;
    const cx = (P ? 60 : 90) + shakeX;
    const cy = P ? 230 : 215;

    ctx.save();
    ctx.translate(cx + cw / 2, cy + ch / 2);
    ctx.scale(cardScale, cardScale);
    ctx.translate(-(cx + cw / 2), -(cy + ch / 2));
    fillCard(cx, cy, cw, ch, crashed ? '#240b0e' : '#0f1b2d', crashed ? '#ff4444' : '#38bdf8', 24, 4);

    ctx.font = '800 32px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('👟  Air Kiro Sneakers — $149', cx + 32, cy + 72);
    ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Buyer: Leo (User #14)', cx + 32, cy + 120);

    // Pay button -> flashes ERROR!
    fillCard(cx + 32, cy + 158, cw - 64, 68, crashed ? '#dc2626' : '#0284c7', '#fff', 14, 2);
    ctx.fillStyle = '#fff';
    ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(crashed ? '💥 PAYMENT CRASHED! (WHY?!)' : '💳 PAY NOW →', cx + cw / 2, cy + 202);
    ctx.textAlign = 'left';
    ctx.restore();

    // Right / Bottom: Two separated clues appear at t=5.0s!
    const clueIn = easeBack(prog(lt, 5.0, 6.4));
    if (clueIn > 0) {
      const floatY = Math.sin(lt * 2.5) * 10;
      const boxW = P ? W - 120 : 470;
      const boxH = P ? 250 : 280;
      const b1X = P ? 60 : 790;
      const b1Y = (P ? 540 : 215) + floatY;
      const b2X = P ? 60 : 1350;
      const b2Y = (P ? 835 : 215) - floatY;

      ctx.save();
      ctx.globalAlpha = clamp(clueIn);

      // Clue 1: Neat Notebook (Database)
      fillCard(b1X, b1Y, boxW, boxH, '#0d1f36', '#38bdf8', 20, 3);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '900 26px "Segoe UI", Arial, sans-serif';
      ctx.fillText('📓 CLUE 1: SHOP NOTEBOOK', b1X + 26, b1Y + 52);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 21px "Segoe UI", Arial, sans-serif';
      ctx.fillText('(Neat SQLite Database)', b1X + 26, b1Y + 86);
      ctx.fillStyle = '#e0f2fe';
      ctx.font = 'bold 21px "Courier New", monospace';
      ctx.fillText('User #14 | Leo', b1X + 26, b1Y + 150);
      ctx.fillStyle = '#fca5a5';
      ctx.fillText('Order    | FAILED', b1X + 26, b1Y + 190);

      // Clue 2: Messy Guard Diary (Server Log)
      fillCard(b2X, b2Y, boxW, boxH, '#261015', '#fb923c', 20, 3);
      ctx.fillStyle = '#fb923c';
      ctx.font = '900 26px "Segoe UI", Arial, sans-serif';
      ctx.fillText('📜 CLUE 2: GUARD DIARY', b2X + 26, b2Y + 52);
      ctx.fillStyle = '#fed7aa';
      ctx.font = '600 21px "Segoe UI", Arial, sans-serif';
      ctx.fillText('(Messy Server .log File)', b2X + 26, b2Y + 86);
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 19px "Courier New", monospace';
      ctx.fillText('02:01 [ERR] user=14', b2X + 26, b2Y + 150);
      ctx.fillText('Card gateway timeout!', b2X + 26, b2Y + 190);

      // Bouncing "Can't talk!" badge between them
      const midX = P ? W / 2 : (b1X + boxW + b2X) / 2;
      const midY = P ? (b1Y + boxH + b2Y) / 2 : b1Y + boxH / 2;
      const pulse = 1 + 0.1 * Math.sin(lt * 6);
      ctx.translate(midX, midY);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath(); ctx.arc(0, 0, 40, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '900 36px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('≠', 0, 2);
      ctx.restore();

      // Bottom summary callout above captions
      const sumY = P ? 1150 : 565;
      fillCard(P ? 60 : 90, sumY, W - (P ? 120 : 180), 170, 'rgba(15, 23, 42, 0.92)', '#ef4444', 20, 2.5);
      ctx.fillStyle = '#fca5a5';
      ctx.font = `900 ${P ? 30 : 38}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('PROBLEM: Two different files that CANNOT talk to each other!', P ? 95 : 130, sumY + 68);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = `600 ${P ? 22 : 26}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('Developers waste hours jumping between tools just to connect the dots.', P ? 95 : 130, sumY + 122);
    }
  }

  // ---------------- SCENE 2 (16 - 34s): FRANKENSTEIN STITCHING! ----------------
  function renderScene2(t, W, H) {
    const lt = t - SCENES[1].start;
    const P = aspect === '9:16';

    ctx.fillStyle = '#04100b';
    ctx.fillRect(0, 0, W, H);
    drawCoverArt(assets.stitch, W, H, 1.02 + 0.08 * prog(lt, 0, 18), 0.32);
    drawAnimatedGrid(W, H, lt, 'rgba(0, 255, 136, 0.08)');
    drawParticles(W, H, lt, 'rgba(0, 255, 136, 0.38)');

    drawBadge(P ? 60 : 90, 48, '⚡ FRANKENSTEIN CATEGORY · THE STITCH ENGINE', '#00ff88', 'rgba(0,30,18,0.9)', '#00ff88', 22);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${P ? 62 : 76}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('Enter NECROQUERY', P ? 60 : 90, P ? 175 : 170);

    // Two cards flying inward and getting stitched together!
    const fly = easeInOut(prog(lt, 1.0, 5.5));
    const cw = P ? 420 : 520;
    const ch = 290;
    const leftX = lerp(P ? -200 : 60, P ? 60 : W / 2 - cw - 30, fly);
    const rightX = lerp(P ? W : W - cw - 60, P ? W - cw - 60 : W / 2 + 30, fly);
    const cardY = P ? 260 : 250;

    fillCard(leftX, cardY, cw, ch, '#0c2340', '#38bdf8', 22, 3.5);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '900 30px "Segoe UI", Arial, sans-serif';
    ctx.fillText('📓 Neat Database', leftX + 28, cardY + 60);
    ctx.fillStyle = '#bae6fd';
    ctx.font = 'bold 22px "Courier New", monospace';
    ctx.fillText('store.sqlite', leftX + 28, cardY + 115);
    ctx.fillStyle = '#fff';
    ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('• Customers & Orders', leftX + 28, cardY + 175);
    ctx.fillText('• Prices & Statuses', leftX + 28, cardY + 215);

    fillCard(rightX, cardY, cw, ch, '#2b1116', '#fb923c', 22, 3.5);
    ctx.fillStyle = '#fb923c';
    ctx.font = '900 30px "Segoe UI", Arial, sans-serif';
    ctx.fillText('📜 Messy Log File', rightX + 28, cardY + 60);
    ctx.fillStyle = '#fed7aa';
    ctx.font = 'bold 22px "Courier New", monospace';
    ctx.fillText('payment_gateway.log', rightX + 28, cardY + 115);
    ctx.fillStyle = '#fff';
    ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('• Raw timestamps', rightX + 28, cardY + 175);
    ctx.fillText('• Error messages', rightX + 28, cardY + 215);

    // Lightning Stitch across the seam!
    if (lt > 4.2) {
      const seamX1 = leftX + cw - 10;
      const seamX2 = rightX + 10;
      drawLightning(seamX1, cardY + 40, seamX2, cardY + ch - 40, lt, '#00ff88');
      drawLightning(seamX2, cardY + 40, seamX1, cardY + ch - 40, lt + 1.5, '#a7f3d0');

      // Glowing stitched center badge
      const pop = easeBack(prog(lt, 4.8, 6.2));
      ctx.save();
      ctx.translate(W / 2, cardY + ch / 2);
      ctx.scale(pop, pop);
      fillCard(-175, -44, 350, 88, '#022c22', '#00ff88', 999, 4);
      ctx.fillStyle = '#00ff88';
      ctx.font = '900 26px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('⚡ STITCHED IN DUCKDB', 0, 2);
      ctx.restore();
    }

    // Result Banner pops up below
    const resIn = easeBack(prog(lt, 7.2, 8.8));
    if (resIn > 0) {
      const by = P ? 640 : 600;
      ctx.save();
      ctx.globalAlpha = clamp(resIn);
      fillCard(P ? 60 : 180, by, W - (P ? 120 : 360), 230, '#c0c0c0', '#ffffff', 12, 4);
      // Win95 mini title bar
      ctx.fillStyle = '#000080';
      ctx.fillRect((P ? 60 : 180) + 6, by + 6, W - (P ? 120 : 360) - 12, 42);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 22px "Courier New", monospace';
      ctx.fillText('NecroQuery Win95 Terminal — Alive & Connected!', (P ? 60 : 180) + 22, by + 33);

      ctx.fillStyle = '#0b1510';
      ctx.fillRect((P ? 60 : 180) + 18, by + 60, W - (P ? 120 : 360) - 36, 150);
      ctx.fillStyle = '#00ff88';
      ctx.font = `bold ${P ? 24 : 32}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('Two dead clues → Stitched into ONE living, searchable brain!', (P ? 60 : 180) + 42, by + 122);
      ctx.fillStyle = '#a7f3d0';
      ctx.font = `600 ${P ? 20 : 23}px "Courier New", monospace`;
      ctx.fillText('Works right in your browser · Isolated per user · Zero setup', (P ? 60 : 180) + 42, by + 174);
      ctx.restore();
    }
  }

  // ---------------- SCENE 3 (34 - 54s): JUST ASK IN PLAIN ENGLISH! ----------------
  function renderScene3(t, W, H) {
    const lt = t - SCENES[2].start;
    const P = aspect === '9:16';

    ctx.fillStyle = '#071018';
    ctx.fillRect(0, 0, W, H);
    drawAnimatedGrid(W, H, lt, 'rgba(56, 189, 248, 0.06)');
    drawParticles(W, H, lt, 'rgba(56, 189, 248, 0.25)');

    drawBadge(P ? 60 : 90, 48, '💬 SUPER EASY · PLAIN ENGLISH MODE', '#38bdf8', 'rgba(7,28,44,0.9)', '#38bdf8', 22);

    ctx.fillStyle = '#fff';
    ctx.font = `900 ${P ? 56 : 64}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('Just Ask Like a Human!', P ? 60 : 90, P ? 168 : 162);

    // Step 1: 1-Click Demo Mode button
    const wx = P ? 60 : 90;
    const ww = W - wx * 2;
    const btnY = 200;
    const clicked = lt >= 3.0;
    fillCard(wx, btnY, 370, 74, clicked ? '#059669' : '#0284c7', '#fff', 16, 3);
    ctx.fillStyle = '#fff';
    ctx.font = '900 26px "Segoe UI", Arial, sans-serif';
    ctx.fillText(clicked ? '✓ Demo Data Loaded!' : '⚡ 1-Click Demo Mode', wx + 32, btnY + 46);

    // Step 2: Big Plain-English Question Box
    const qY = 305;
    fillCard(wx, qY, ww, 130, '#0f172a', '#38bdf8', 20, 3);
    const question = 'Why did Leo\'s sneaker order fail?';
    const typed = question.slice(0, Math.floor(prog(lt, 3.6, 7.6) * question.length));
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
    ctx.fillText('YOU TYPE:', wx + 30, qY + 42);
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${P ? 30 : 40}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText(`"${typed}${Math.floor(lt * 2.5) % 2 === 0 ? '|' : ''}"`, wx + 30, qY + 96);

    // Animated Magic Bridge Arrow
    const arrowIn = easeOut(prog(lt, 8.0, 9.2));
    if (arrowIn > 0) {
      ctx.save();
      ctx.globalAlpha = arrowIn;
      ctx.fillStyle = '#00ff88';
      ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⬇  NecroQuery stitches Notebook + Log automatically (4.2 ms!)  ⬇', W / 2, 485);
      ctx.restore();
    }

    // Step 3: Three crystal-clear bouncing Answer Cards!
    const ansStart = 9.4;
    if (lt >= ansStart) {
      const cards = [
        { icon: '👤', title: 'WHO?', val: 'Leo (User #14)', sub: 'From store.sqlite', col: '#38bdf8' },
        { icon: '👟', title: 'ORDER?', val: 'FAILED · $149', sub: 'From store.sqlite', col: '#fbbf24' },
        { icon: '⚡', title: 'WHY?', val: 'Card Timeout 504', sub: 'From payment.log', col: '#00ff88' }
      ];
      const cols = P ? 1 : 3;
      const gap = 28;
      const cw = (ww - gap * (cols - 1)) / cols;
      const ch = P ? 140 : 320;
      cards.forEach((c, i) => {
        const pop = easeBack(prog(lt, ansStart + i * 0.45, ansStart + i * 0.45 + 0.7));
        if (pop <= 0) return;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cx = wx + col * (cw + gap);
        const cy = 530 + row * (ch + 20);
        ctx.save();
        ctx.translate(cx + cw / 2, cy + ch / 2);
        ctx.scale(pop, pop);
        ctx.translate(-(cx + cw / 2), -(cy + ch / 2));
        fillCard(cx, cy, cw, ch, '#0b1926', c.col, 24, 4);
        ctx.fillStyle = c.col;
        ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
        ctx.fillText(`${c.icon}  ${c.title}`, cx + 30, cy + 58);
        ctx.fillStyle = '#ffffff';
        ctx.font = `900 ${P ? 30 : 34}px "Segoe UI", Arial, sans-serif`;
        ctx.fillText(c.val, cx + 30, cy + (P ? 105 : 155));
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 20px "Courier New", monospace';
        ctx.fillText(c.sub, cx + 30, cy + (P ? 132 : 240));
        ctx.restore();
      });
    }

    // Cursor clicks Demo button early
    if (lt < 3.6) {
      const cp = easeInOut(prog(lt, 0.8, 2.8));
      drawCursor(lerp(W * 0.65, wx + 190, cp), lerp(H * 0.7, btnY + 38, cp), lt > 2.8 && lt < 3.2);
    }
  }

  // ---------------- SCENE 4 (54 - 72s): BODYGUARD SHIELD ----------------
  function renderScene4(t, W, H) {
    const lt = t - SCENES[3].start;
    const P = aspect === '9:16';

    ctx.fillStyle = '#12080c';
    ctx.fillRect(0, 0, W, H);
    drawAnimatedGrid(W, H, lt, 'rgba(239, 68, 68, 0.06)');
    drawParticles(W, H, lt, 'rgba(239, 68, 68, 0.25)');

    drawBadge(P ? 60 : 90, 48, '🛡️ 100% SAFE · READ-ONLY BODYGUARD SHIELD', '#ff5555', 'rgba(45,10,15,0.9)', '#ff7777', 22);

    ctx.fillStyle = '#fff';
    ctx.font = `900 ${P ? 54 : 64}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('What if someone tries to break it?', P ? 60 : 90, P ? 168 : 162);

    // Safe Vault on right
    const vaultX = P ? W / 2 - 220 : W - 520;
    const vaultY = P ? 950 : 280;
    fillCard(vaultX, vaultY, 430, 380, '#07241a', '#00ff88', 28, 4);
    ctx.fillStyle = '#00ff88';
    ctx.font = '900 34px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🔒 YOUR DATA VAULT', vaultX + 215, vaultY + 110);
    ctx.fillStyle = '#d1fae5';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Read-Only Memory Box', vaultX + 215, vaultY + 175);
    ctx.fillText('Zero Disk Writes', vaultX + 215, vaultY + 220);
    ctx.fillText('30s Timeout Guard', vaultX + 215, vaultY + 265);
    ctx.textAlign = 'left';

    // Attack Rocket flying in from left and bouncing off Shield!
    const shieldX = P ? W / 2 : W / 2 + 80;
    const shieldY = P ? 660 : 470;
    let atkX, atkY, atkRot = 0;
    if (lt < 5.0) {
      const f = easeInOut(prog(lt, 1.0, 5.0));
      atkX = lerp(90, shieldX - 240, f);
      atkY = P ? lerp(320, shieldY - 120, f) : 410;
    } else {
      const b = easeOut(prog(lt, 5.0, 7.5));
      atkX = lerp(shieldX - 240, -520, b);
      atkY = (P ? shieldY - 120 : 410) + b * 240;
      atkRot = -b * 0.9;
    }

    // Draw Evil Attack Card
    ctx.save();
    ctx.translate(atkX + 190, atkY + 60);
    ctx.rotate(atkRot);
    fillCard(-190, -60, 380, 120, '#450a0a', '#ef4444', 18, 4);
    ctx.fillStyle = '#fca5a5';
    ctx.font = '900 26px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('💣 DROP / DELETE ALL!', 0, -6);
    ctx.fillStyle = '#fecaca';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillText('../../etc/passwd', 0, 32);
    ctx.restore();

    // Glowing Bodyguard Shield slams in!
    const shieldPop = easeBack(prog(lt, 3.2, 4.6));
    if (shieldPop > 0) {
      const hitPulse = (lt >= 4.9 && lt < 5.6) ? 1.15 : 1.0;
      ctx.save();
      ctx.translate(shieldX, shieldY);
      ctx.scale(shieldPop * hitPulse, shieldPop * hitPulse);
      ctx.shadowColor = '#00ff88';
      ctx.shadowBlur = 35;
      ctx.fillStyle = '#064e3b';
      ctx.strokeStyle = '#00ff88';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, -145);
      ctx.lineTo(130, -90);
      ctx.lineTo(110, 55);
      ctx.lineTo(0, 145);
      ctx.lineTo(-110, 55);
      ctx.lineTo(-130, -90);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.fillStyle = '#fff';
      ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SHIELD', 0, -15);
      ctx.fillStyle = '#00ff88';
      ctx.font = '900 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText('BLOCKED!', 0, 28);
      ctx.restore();
    }

    // Impact sparks at t=5s
    if (lt >= 4.9 && lt < 6.4) {
      const sp = prog(lt, 4.9, 6.4);
      ctx.save();
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const dist = sp * 180;
        ctx.fillStyle = i % 2 === 0 ? '#00ff88' : '#ef4444';
        ctx.beginPath();
        ctx.arc(shieldX - 60 + Math.cos(ang) * dist, shieldY + Math.sin(ang) * dist, 8 * (1 - sp), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Stamp Banner below
    if (lt >= 6.0) {
      const stIn = easeBack(prog(lt, 6.0, 7.0));
      const by = P ? 1400 : 720;
      ctx.save();
      ctx.globalAlpha = clamp(stIn);
      fillCard(P ? 60 : 90, by, W - (P ? 120 : 180), 130, '#052e16', '#00ff88', 18, 3);
      ctx.fillStyle = '#00ff88';
      ctx.font = `900 ${P ? 28 : 34}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('✓ Dangerous commands bounce right off—zero harm to your data!', P ? 90 : 130, by + 76);
      ctx.restore();
    }
  }

  // ---------------- SCENE 5 (72 - 92s): SPOT THE DIFFERENCE + HEARTBEAT ----------------
  function renderScene5(t, W, H) {
    const lt = t - SCENES[4].start;
    const P = aspect === '9:16';

    ctx.fillStyle = '#070e17';
    ctx.fillRect(0, 0, W, H);
    drawAnimatedGrid(W, H, lt, 'rgba(250, 204, 21, 0.05)');
    drawParticles(W, H, lt, 'rgba(0, 255, 136, 0.22)');

    drawBadge(P ? 60 : 90, 48, '🕰️ TIME MACHINE · SPOT THE DIFFERENCE + LIVE HEARTBEAT', '#facc15', 'rgba(40,30,5,0.9)', '#fde047', 21);

    ctx.fillStyle = '#fff';
    ctx.font = `900 ${P ? 52 : 60}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText('What changed between Yesterday & Today?', P ? 60 : 90, P ? 165 : 160);

    // Left panel: Autopsy Spot-the-Difference
    const lx = P ? 60 : 90;
    const ly = 215;
    const lw = P ? W - 120 : 880;
    const lh = 640;
    fillCard(lx, ly, lw, lh, '#0f172a', '#facc15', 24, 3);

    // Before vs After sub-cards
    const subW = (lw - 72) / 2;
    fillCard(lx + 24, ly + 28, subW, 190, '#052e16', '#22c55e', 16, 3);
    ctx.fillStyle = '#4ade80';
    ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('😊 YESTERDAY', lx + 46, ly + 82);
    ctx.fillStyle = '#dcfce7';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Errors: 0', lx + 46, ly + 135);
    ctx.fillText('Everything healthy!', lx + 46, ly + 175);

    fillCard(lx + 48 + subW, ly + 28, subW, 190, '#450a0a', '#ef4444', 16, 3);
    ctx.fillStyle = '#f87171';
    ctx.font = '900 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('🔥 TODAY (CRASH)', lx + 70 + subW, ly + 82);
    ctx.fillStyle = '#fee2e2';
    ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Errors: +14 SPIKE!', lx + 70 + subW, ly + 135);
    ctx.fillText('Price column changed', lx + 70 + subW, ly + 175);

    // Diff results
    const items = [
      { bg: '#7f1d1d', br: '#ef4444', txt: '🚨 BIG ERROR SPIKE: +14 checkout errors!' },
      { bg: '#14532d', br: '#22c55e', txt: '🟢 NEW COLUMN ADDED: retry_count' },
      { bg: '#78350f', br: '#f59e0b', txt: '🟡 TYPE CHANGED: amount INT → DECIMAL' }
    ];
    items.forEach((it, i) => {
      const pop = easeBack(prog(lt, 2.0 + i * 1.4, 3.0 + i * 1.4));
      if (pop <= 0) return;
      const iy = ly + 255 + i * 118;
      ctx.save();
      ctx.globalAlpha = clamp(pop);
      fillCard(lx + 24, iy, lw - 48, 92, it.bg, it.br, 14, 3);
      ctx.fillStyle = '#fff';
      ctx.font = `800 ${P ? 24 : 26}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText(it.txt, lx + 48, iy + 55);
      ctx.restore();
    });

    // Animated scanning magnifying glass
    const magX = lx + lw / 2 + Math.sin(lt * 2.2) * (lw * 0.25);
    const magY = ly + 130 + Math.cos(lt * 1.8) * 35;
    ctx.save();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(magX, magY, 44, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(magX + 31, magY + 31); ctx.lineTo(magX + 64, magY + 64); ctx.stroke();
    ctx.restore();

    // Right panel: Live Hospital Heartbeat Monitor
    const rx = P ? 60 : 1010;
    const ry = P ? 890 : 215;
    const rw = P ? W - 120 : 820;
    const rh = P ? 690 : 640;
    fillCard(rx, ry, rw, rh, '#04120c', '#00ff88', 24, 3.5);

    ctx.fillStyle = '#00ff88';
    ctx.font = '900 30px "Segoe UI", Arial, sans-serif';
    ctx.fillText('💚 LIVE HEARTBEAT MONITOR', rx + 32, ry + 58);

    // ECG Waveform
    const ecgX = rx + 28;
    const ecgY = ry + 95;
    const ecgW = rw - 56;
    const ecgH = 290;
    ctx.fillStyle = '#020906';
    roundRect(ecgX, ecgY, ecgW, ecgH, 16);
    ctx.fill();
    ctx.strokeStyle = '#065f46';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    ctx.strokeStyle = '#00ff88';
    ctx.shadowColor = '#00ff88';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    for (let i = 0; i <= 120; i++) {
      const f = i / 120;
      const px = ecgX + f * ecgW;
      const cycle = ((f * 3.0 - lt * 0.85) % 1 + 1) % 1;
      let pulse = 0;
      if (cycle > 0.42 && cycle < 0.47) pulse = -0.35;
      else if (cycle >= 0.47 && cycle < 0.52) pulse = 0.95;
      else if (cycle >= 0.52 && cycle < 0.57) pulse = -0.5;
      const py = ecgY + ecgH * 0.58 - pulse * (ecgH * 0.36);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    // Big friendly metrics
    const stitched = Math.floor(420 + lt * 95);
    ctx.fillStyle = '#fff';
    ctx.font = '900 34px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`⚡ Speed: 4.2 ms`, rx + 36, ry + 455);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`🔗 Clues Stitched: ${stitched.toLocaleString()}`, rx + 36, ry + 512);
    fillCard(rx + 32, ry + 545, rw - 64, 68, '#059669', '#6ee7b7', 14, 2);
    ctx.fillStyle = '#fff';
    ctx.font = '900 26px "Segoe UI", Arial, sans-serif';
    ctx.fillText('SYSTEM HEALTH: GREEN (100% PARSED)', rx + 58, ry + 588);
  }

  // ---------------- SCENE 6 (92 - 110s): KIROWEEN FINALE ----------------
  function renderScene6(t, W, H) {
    const lt = t - SCENES[5].start;
    const P = aspect === '9:16';

    ctx.fillStyle = '#04090e';
    ctx.fillRect(0, 0, W, H);
    drawCoverArt(assets.hook, W, H, 1.05, 0.25);
    drawAnimatedGrid(W, H, lt, 'rgba(0, 255, 136, 0.08)');
    drawParticles(W, H, lt, 'rgba(0, 255, 136, 0.35)');

    drawBadge(P ? 60 : 90, 48, '🏆 KIROWEEN 2026 HACKATHON · FRANKENSTEIN', '#00ff88', 'rgba(0,30,18,0.9)', '#00ff88', 22);

    // Big Hero Title
    const pulse = 1 + 0.025 * Math.sin(lt * 4);
    ctx.save();
    ctx.translate(W / 2, P ? 260 : 210);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#00ff88';
    ctx.shadowBlur = 32;
    ctx.font = `900 ${P ? 96 : 118}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('NECROQUERY', 0, 0);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = '#6ee7b7';
    ctx.font = `800 ${P ? 32 : 38}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('Stitch dead logs & live databases back to life!', W / 2, P ? 330 : 280);
    ctx.restore();

    // 3 Pop-in Feature Pillars
    const pillars = [
      { icon: '⚡', title: 'Built with Kiro', sub: '16 Specs + Auto Hooks' },
      { icon: '🤖', title: 'Robot-Tested Safety', sub: '100% Read-Only Sandbox' },
      { icon: '🎮', title: '1-Click Demo Mode', sub: 'Anyone can try in 3 secs' }
    ];
    const cols = P ? 1 : 3;
    const margin = P ? 60 : 90;
    const gap = 30;
    const pw = (W - margin * 2 - gap * (cols - 1)) / cols;
    const ph = P ? 170 : 230;

    pillars.forEach((p, i) => {
      const pop = easeBack(prog(lt, 0.8 + i * 0.7, 1.8 + i * 0.7));
      if (pop <= 0) return;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const px = margin + col * (pw + gap);
      const py = (P ? 400 : 350) + row * (ph + 24);
      ctx.save();
      ctx.translate(px + pw / 2, py + ph / 2);
      ctx.scale(pop, pop);
      ctx.translate(-(px + pw / 2), -(py + ph / 2));
      fillCard(px, py, pw, ph, '#0c1b26', '#00ff88', 24, 3.5);
      ctx.fillStyle = '#00ff88';
      ctx.font = '900 32px "Segoe UI", Arial, sans-serif';
      ctx.fillText(`${p.icon}  ${p.title}`, px + 32, py + 76);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText(p.sub, px + 32, py + 135);
      ctx.restore();
    });

    // Live URL Call-To-Action Box (cleanly above captions)
    const ctaIn = easeBack(prog(lt, 3.2, 4.4));
    if (ctaIn > 0) {
      const cy = P ? 1050 : 645;
      ctx.save();
      ctx.globalAlpha = clamp(ctaIn);
      fillCard(margin, cy, W - margin * 2, 190, '#022c22', '#00ff88', 24, 4);
      ctx.fillStyle = '#a7f3d0';
      ctx.font = '800 26px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('TRY THE LIVE APP NOW:', W / 2, cy + 62);
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${P ? 40 : 52}px "Courier New", monospace`;
      ctx.fillText('https://necro-query.vercel.app', W / 2, cy + 132);
      ctx.restore();
    }
  }

  // ---------------- MASTER RENDER ----------------
  function getSceneIdx(t) {
    for (let i = 0; i < SCENES.length; i++) {
      if (t >= SCENES[i].start && t < SCENES[i].end) return i;
    }
    return SCENES.length - 1;
  }

  function render(t) {
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const idx = getSceneIdx(t);
    if (idx === 0) renderScene1(t, W, H);
    else if (idx === 1) renderScene2(t, W, H);
    else if (idx === 2) renderScene3(t, W, H);
    else if (idx === 3) renderScene4(t, W, H);
    else if (idx === 4) renderScene5(t, W, H);
    else renderScene6(t, W, H);

    // Captions bar
    if (capOn) {
      const cap = SCENES[idx].caption;
      const pad = aspect === '16:9' ? 120 : 50;
      const bw = W - pad * 2;
      const bh = aspect === '16:9' ? 88 : 130;
      const by = H - (aspect === '16:9' ? 114 : 165);
      fillCard(pad, by, bw, bh, 'rgba(4, 9, 14, 0.88)', 'rgba(0, 255, 136, 0.65)', 16, 2);
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${aspect === '16:9' ? 25 : 26}px "Segoe UI", Arial, sans-serif`;
      drawWrapped(cap, pad + 28, by + 36, bw - 56, 34);
    }

    // Subtle CRT scanlines
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.09)';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 2);
    ctx.restore();

    // Time pill top-right
    const m = String(Math.floor(t / 60)).padStart(2, '0');
    const s = String(Math.floor(t % 60)).padStart(2, '0');
    drawBadge(W - 190, 28, `${m}:${s} / 01:50`, '#00ff88', 'rgba(0,0,0,0.75)', '#00ff88', 18);

    scrubber.value = t.toFixed(1);
    timeLabel.textContent = `${m}:${s} / 01:50`;
  }

  // Audio SFX (lightweight Web Audio)
  let audioCtx = null, audioDest = null, masterGain = null, lastScene = -1;
  function ensureAudio() {
    if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.22;
    masterGain.connect(audioCtx.destination);
    audioDest = audioCtx.createMediaStreamDestination();
    masterGain.connect(audioDest);
  }
  function popTone(freq, dur = 0.16, type = 'triangle', delay = 0) {
    if (!sfxOn || !audioCtx) return;
    const t0 = audioCtx.currentTime + delay;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.001, t0);
    g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(masterGain);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  function loop(ts) {
    if (!playing) { lastTs = null; return; }
    if (lastTs === null) lastTs = ts;
    currentTime += Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    const idx = getSceneIdx(currentTime);
    if (idx !== lastScene) {
      lastScene = idx;
      popTone(440 + idx * 55, 0.18, 'triangle', 0);
      popTone(660 + idx * 55, 0.22, 'triangle', 0.09);
    }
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
    ensureAudio();
    if (playing) { playing = false; playBtn.textContent = '▶ Play'; }
    else {
      if (currentTime >= TOTAL_DURATION - 0.1) currentTime = 0;
      playing = true; lastScene = -1; playBtn.textContent = '⏸ Pause';
      requestAnimationFrame(loop);
    }
  };
  restartBtn.onclick = () => {
    ensureAudio(); currentTime = 0; lastScene = -1; render(0);
    if (!playing) { playing = true; playBtn.textContent = '⏸ Pause'; requestAnimationFrame(loop); }
  };
  aspectSelect.onchange = () => {
    aspect = aspectSelect.value;
    canvas.width = aspect === '16:9' ? 1920 : 1080;
    canvas.height = aspect === '16:9' ? 1080 : 1920;
    render(currentTime);
  };
  sfxBtn.onclick = () => { sfxOn = !sfxOn; sfxBtn.textContent = sfxOn ? '🔊 SFX: ON' : '🔇 SFX: OFF'; };
  capBtn.onclick = () => { capOn = !capOn; capBtn.textContent = capOn ? '💬 Captions: ON' : '💬 Captions: OFF'; render(currentTime); };
  scrubber.oninput = () => { currentTime = clamp(parseFloat(scrubber.value), 0, TOTAL_DURATION); render(currentTime); };

  let recorder = null;
  exportBtn.onclick = () => {
    if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
    ensureAudio();
    const vs = canvas.captureStream(60);
    const tracks = [...vs.getVideoTracks(), ...(audioDest ? audioDest.stream.getAudioTracks() : [])];
    const chunks = [];
    recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: 'video/webm', videoBitsPerSecond: 8_000_000 });
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      exportBtn.textContent = '⬇ Export .webm';
      badge.textContent = 'READY · 110s';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      a.download = `necroquery-story-v2-${aspect}.webm`;
      a.click();
    };
    currentTime = 0; lastScene = -1; playing = true;
    playBtn.textContent = '⏸ Pause'; exportBtn.textContent = '⏹ Stop';
    badge.textContent = '● RECORDING';
    recorder.start(250);
    requestAnimationFrame(loop);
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
