/*
 * anagram drift - glass bubbles that float, attract, collide and leave comet trails.
 * Plain canvas 2D. No dependencies.
 *
 * Layout: text wraps to at most two lines inside a squircle, so bubbles read as round
 * rather than as long pills. Physics is a capped Newtonian pull (see step()) with a soft
 * anti-crowding band and axis-aligned separation so labels never overlap.
 */
(() => {
  'use strict';

  const FONT = 'Philosopher, Georgia, serif';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const CFG = {
    poolUrl: 'data/names.json',

    // count = viewport area / areaPerBubble (1440x900 -> 30)
    areaPerBubble: 43200,
    minBubbles: 8,
    maxBubbles: 90,

    maxSpeed: 60,            // px/s readability ceiling
    minSpeed: 26,
    gravity: 30000,          // G in a = G*m/d^2
    maxAccel: 8,             // cap on the summed pull, not per pair
    repelRadius: 190,        // soft anti-crowding band
    repelForce: 11,
    damping: 0.9997,
    restitution: 0.92,
    gap: 16,

    particleRate: 32,        // trail embers per second per bubble
    particleLife: [2.0, 3.8],
    particleCap: 3200,
    trailSpread: 0.40,       // radians either side of the backward vector
    trailSpeed: [4, 20],

    life: [15, 20],
    fadeIn: 1.0,
    fadeOut: 1.6,
    pinGrace: 8,

    maxTextWidth: 150,       // wrap point; wider text wraps, then shrinks
    fontMax: 16,
    fontMin: 10,

    hues: [190, 200, 212, 224, 256, 276, 292],
  };

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const counterEl = document.getElementById('counter');
  const loaderEl = document.getElementById('loader');
  const hintEl = document.getElementById('hint');

  let W = 0, H = 0, DPR = 1;

  const state = {
    bubbles: [],
    particles: [],
    stars: [],
    deck: [],
    cursor: 0,
    pinned: null,
    mouse: { x: -999, y: -999 },
    time: 0,
    lastSpawn: 0,
    hudTime: 0,
    ready: false,
    stats: { accelMax: 0, accelMean: 0, insideSpawns: 0 },
  };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const rand = (a, b) => a + Math.random() * (b - a);

  /* ---------- viewport ---------- */

  function targetCount() {
    return clamp(Math.round((W * H) / CFG.areaPerBubble), CFG.minBubbles, CFG.maxBubbles);
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    makeStars();
    for (const b of state.bubbles) {
      b.x = clamp(b.x, b.w / 2 + 6, W - b.w / 2 - 6);
      b.y = clamp(b.y, b.h / 2 + 6, H - b.h / 2 - 6);
    }
  }

  function makeStars() {
    const n = Math.round((W * H) / 9000);
    state.stars = Array.from({ length: n }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 0.35 + Math.random() * 1.1,
      phase: Math.random() * Math.PI * 2,
      speed: 0.15 + Math.random() * 0.5,
      tint: Math.random() < 0.15 ? 210 : 0,
    }));
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function nextName() {
    if (state.cursor >= state.deck.length) {
      state.deck = shuffle(state.deck);
      state.cursor = 0;
    }
    return state.deck[state.cursor++];
  }

  /* ---------- text layout ---------- */

  function measureAt(text, size) {
    ctx.font = `${size}px ${FONT}`;
    return ctx.measureText(text).width;
  }

  /** All ways to cut `words` into k contiguous lines, keeping the widest line minimal. */
  function bestSplit(words, k, size) {
    const n = words.length;
    let best = null;
    let bestWidth = Infinity;
    const cuts = [];

    const walk = (start, left) => {
      if (left === 1) {
        const groups = [];
        let p = 0;
        for (const c of cuts) { groups.push(words.slice(p, c).join(' ')); p = c; }
        groups.push(words.slice(p).join(' '));
        const width = Math.max(...groups.map((g) => measureAt(g, size)));
        if (width < bestWidth) { bestWidth = width; best = groups; }
        return;
      }
      for (let i = start; i <= n - left + 1; i++) {
        cuts.push(i);
        walk(i + 1, left - 1);
        cuts.pop();
      }
    };
    walk(1, k);
    return { lines: best, width: bestWidth };
  }

  /**
   * Choose the line count that makes the bubble roundest: compare w/h for one, two and
   * three lines, with a small penalty on three so short phrases stay two-line ovals.
   */
  function layoutText(text) {
    const words = text.split(' ');
    let size = CFG.fontMax;
    let pick = null;

    const chooseAt = (s) => {
      let best = null;
      const maxK = Math.min(3, words.length);
      for (let k = 1; k <= maxK; k++) {
        const cand = bestSplit(words, k, s);
        const w = Math.ceil(cand.width + 40);
        const h = Math.ceil(k * s * 1.18 + 26);
        const aspect = Math.max(w / h, h / w) + (k === 3 ? 0.5 : 0);
        if (!best || aspect < best.aspect) {
          best = { k, lines: cand.lines, width: cand.width, w, h, aspect };
        }
      }
      return best;
    };

    pick = chooseAt(size);
    while (pick.w > CFG.maxTextWidth + 40 && size > CFG.fontMin) {
      size -= 0.5;
      pick = chooseAt(size);
    }

    const lineH = size * 1.18;
    return {
      lines: pick.lines,
      size,
      lineH,
      w: pick.w,
      h: Math.ceil(pick.lines.length * lineH + 26),
    };
  }

  /* ---------- bubbles ---------- */

  function makeBubble(text) {
    const lay = layoutText(text);
    const speed = rand(CFG.minSpeed, CFG.maxSpeed) * (reduceMotion ? 0.5 : 1);
    const angle = Math.random() * Math.PI * 2;

    let x = 0, y = 0;
    for (let attempt = 0; attempt < 16; attempt++) {
      x = rand(lay.w / 2 + 8, Math.max(lay.w / 2 + 9, W - lay.w / 2 - 8));
      y = rand(lay.h / 2 + 8, Math.max(lay.h / 2 + 9, H - lay.h / 2 - 8));
      const free = state.bubbles.every(
        (o) => Math.abs(o.x - x) > (o.w + lay.w) / 2 + 2 ||
               Math.abs(o.y - y) > (o.h + lay.h) / 2 + 2
      );
      if (free) break;
    }

    return {
      text,
      lines: lay.lines,
      size: lay.size,
      lineH: lay.lineH,
      w: lay.w,
      h: lay.h,
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      mass: (lay.w * lay.h) / 3200,
      hue: CFG.hues[Math.floor(Math.random() * CFG.hues.length)],
      phase: Math.random() * Math.PI * 2,
      age: 0,
      life: rand(CFG.life[0], CFG.life[1]),
      emit: 0,
      pinned: false,
      hover: false,
    };
  }

  function spawn(now) {
    if (state.bubbles.length >= targetCount()) return;
    state.bubbles.push(makeBubble(nextName()));
    state.lastSpawn = now;
  }

  /* ---------- physics ---------- */

  function step(dt) {
    const bs = state.bubbles;
    let accelSum = 0;
    let accelMax = 0;

    for (const b of bs) {
      if (b.pinned) continue;
      let ax = 0, ay = 0;

      for (const o of bs) {
        if (o === b) continue;
        const dx = o.x - b.x;
        const dy = o.y - b.y;
        const d2 = Math.max(dx * dx + dy * dy, 1600);
        const d = Math.sqrt(d2);
        const a = Math.min((CFG.gravity * o.mass) / d2, CFG.maxAccel);
        ax += (a * dx) / d;
        ay += (a * dy) / d;
        if (d < CFG.repelRadius) {
          const push = (1 - d / CFG.repelRadius) * CFG.repelForce;
          ax -= (push * dx) / d;
          ay -= (push * dy) / d;
        }
      }

      const am = Math.hypot(ax, ay);
      accelSum += am;
      if (am > accelMax) accelMax = am;
      if (am > CFG.maxAccel) {
        ax = (ax / am) * CFG.maxAccel;
        ay = (ay / am) * CFG.maxAccel;
      }

      b.vx += ax * dt;
      b.vy += ay * dt;
      b.vx += (Math.random() - 0.5) * 7 * dt;
      b.vy += (Math.random() - 0.5) * 7 * dt;

      const damp = Math.pow(CFG.damping, dt * 60);
      b.vx *= damp;
      b.vy *= damp;

      const sp = Math.hypot(b.vx, b.vy);
      if (sp > CFG.maxSpeed) {
        b.vx = (b.vx / sp) * CFG.maxSpeed;
        b.vy = (b.vy / sp) * CFG.maxSpeed;
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }

    state.stats.accelMax = accelMax;
    state.stats.accelMean = bs.length ? accelSum / bs.length : 0;

    // keep pills off each other
    for (let i = 0; i < bs.length; i++) {
      for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i], b = bs[j];
        const dx = b.x - a.x;
        const px = (a.w + b.w) / 2 + CFG.gap - Math.abs(dx);
        if (px <= 0) continue;
        const dy = b.y - a.y;
        const py = (a.h + b.h) / 2 + CFG.gap - Math.abs(dy);
        if (py <= 0) continue;

        const sx = dx === 0 ? 1 : Math.sign(dx);
        const sy = dy === 0 ? 1 : Math.sign(dy);

        if (px < py) {
          const push = px / (a.pinned || b.pinned ? 1 : 2);
          if (!a.pinned) a.x -= sx * push;
          if (!b.pinned) b.x += sx * push;
          const swap = (a.vx - b.vx) * 0.5;
          if (!a.pinned) a.vx -= swap * 0.35;
          if (!b.pinned) b.vx += swap * 0.35;
        } else {
          const push = py / (a.pinned || b.pinned ? 1 : 2);
          if (!a.pinned) a.y -= sy * push;
          if (!b.pinned) b.y += sy * push;
          const swap = (a.vy - b.vy) * 0.5;
          if (!a.pinned) a.vy -= swap * 0.35;
          if (!b.pinned) b.vy += swap * 0.35;
        }
      }
    }

    for (const b of bs) {
      const hw = b.w / 2, hh = b.h / 2;
      if (b.x < hw) { b.x = hw; b.vx = Math.abs(b.vx) * CFG.restitution; }
      else if (b.x > W - hw) { b.x = W - hw; b.vx = -Math.abs(b.vx) * CFG.restitution; }
      if (b.y < hh) { b.y = hh; b.vy = Math.abs(b.vy) * CFG.restitution; }
      else if (b.y > H - hh) { b.y = H - hh; b.vy = -Math.abs(b.vy) * CFG.restitution; }
    }
  }

  /* ---------- trails ---------- */

  function emitParticles(dt) {
    for (const b of state.bubbles) {
      const rate = b.pinned ? CFG.particleRate * 0.10 : CFG.particleRate;
      b.emit += rate * dt;

      const sp = Math.hypot(b.vx, b.vy) || 1;
      const bx = -b.vx / sp;
      const by = -b.vy / sp;
      const back = Math.atan2(by, bx);
      const a = b.w / 2;
      const e = b.h / 2;

      while (b.emit >= 1) {
        b.emit -= 1;

        // start on the rim, never inside the glass
        const denom = Math.hypot(bx / a, by / e) || 1;
        const rim = 1 / denom;
        let px = b.x + bx * (rim + rand(2, 9)) - by * rand(-10, 10);
        let py = b.y + by * (rim + rand(2, 9)) + bx * rand(-10, 10);
        const nx = (px - b.x) / a;
        const ny = (py - b.y) / e;
        let d = nx * nx + ny * ny;
        if (d < 1) {                       // tangential jitter pulled it back inside
          const k = 1 / Math.sqrt(d || 1e-6);
          px = b.x + (px - b.x) * k * 1.04;
          py = b.y + (py - b.y) * k * 1.04;
          const mx = (px - b.x) / a;
          const my = (py - b.y) / e;
          d = mx * mx + my * my;
        }
        if (d < 1) state.stats.insideSpawns++;   // must stay 0: no ember born inside glass
        if (window.__driftDebug) {
          (state.spawnLog = state.spawnLog || []).push({ x: px, y: py, cx: b.x, cy: b.y, a, e });
          if (state.spawnLog.length > 400) state.spawnLog.shift();
        }

        const ang = back + rand(-CFG.trailSpread, CFG.trailSpread);
        const spd = rand(CFG.trailSpeed[0], CFG.trailSpeed[1]);
        const soft = Math.random() < 0.16;

        state.particles.push({
          x: px,
          y: py,
          vx: Math.cos(ang) * spd + b.vx * 0.10,
          vy: Math.sin(ang) * spd + b.vy * 0.10,
          r: soft ? rand(2.4, 4.2) : rand(0.7, 2.0),
          a: soft ? 0.16 : 0.62,
          hue: b.hue + rand(-14, 14),
          t: 0,
          life: soft ? rand(3.4, 5.4) : rand(CFG.particleLife[0], CFG.particleLife[1]),
        });
      }
    }
    if (state.particles.length > CFG.particleCap) {
      state.particles.splice(0, state.particles.length - CFG.particleCap);
    }
  }

  function stepParticles(dt) {
    for (const p of state.particles) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const drag = Math.pow(0.994, dt * 60);
      p.vx *= drag;
      p.vy *= drag;
    }
    state.particles = state.particles.filter((p) => p.t < p.life);
  }

  /* ---------- drawing ---------- */

  function bubblePath(cx, cy, rx, ry, n = 3.0) {
    const steps = 52;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI * 2;
      const ct = Math.cos(t), st = Math.sin(t);
      const x = cx + Math.sign(ct) * Math.pow(Math.abs(ct), 2 / n) * rx;
      const y = cy + Math.sign(st) * Math.pow(Math.abs(st), 2 / n) * ry;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawBackground() {
    const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.42, Math.max(W, H) * 0.75);
    g.addColorStop(0, '#0a111b');
    g.addColorStop(0.55, '#060a12');
    g.addColorStop(1, '#03050a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function drawStars(t) {
    for (const s of state.stars) {
      const a = 0.12 + 0.22 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      ctx.fillStyle = s.tint ? `rgba(160, 200, 255, ${a * 0.9})` : `rgba(225, 235, 255, ${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawParticles() {
    ctx.globalCompositeOperation = 'lighter';
    for (const p of state.particles) {
      const k = 1 - p.t / p.life;
      const a = Math.pow(k, 1.5) * p.a;
      const r = p.r * (0.3 + 0.7 * k);
      ctx.fillStyle = `hsla(${p.hue}, 85%, 72%, ${a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function bubbleAlpha(b) {
    if (b.pinned) return 1;
    const inA = Math.min(1, b.age / CFG.fadeIn);
    const outA = Math.min(1, (b.life - b.age) / CFG.fadeOut);
    const blink = 0.86 + 0.14 * Math.sin(b.age * 1.1 + b.phase);
    return clamp(Math.min(inA, outA) * blink, 0, 1);
  }

  function drawBubble(b) {
    const a = bubbleAlpha(b);
    if (a <= 0.01) return;

    const rx = b.w / 2;
    const ry = b.h / 2;

    ctx.save();
    ctx.globalAlpha = a;

    ctx.shadowColor = `hsla(${b.hue}, 90%, 65%, ${b.hover ? 0.55 : 0.35})`;
    ctx.shadowBlur = b.hover ? 26 : 18;
    bubblePath(b.x, b.y, rx, ry);

    const g = ctx.createLinearGradient(0, b.y - ry, 0, b.y + ry);
    g.addColorStop(0, `hsla(${b.hue}, 85%, 82%, 0.22)`);
    g.addColorStop(0.45, `hsla(${b.hue}, 60%, 62%, 0.10)`);
    g.addColorStop(1, `hsla(${b.hue}, 70%, 55%, 0.05)`);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = 1;
    ctx.strokeStyle = `hsla(${b.hue}, 85%, 88%, ${b.pinned ? 0.55 : 0.30})`;
    ctx.stroke();

    // top specular sliver
    ctx.save();
    bubblePath(b.x, b.y, rx, ry);
    ctx.clip();
    const hg = ctx.createLinearGradient(0, b.y - ry, 0, b.y - ry * 0.1);
    hg.addColorStop(0, 'rgba(255,255,255,0.16)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hg;
    ctx.fillRect(b.x - rx, b.y - ry, b.w, ry * 1.2);
    ctx.restore();

    if (b.pinned) {
      ctx.beginPath();
      bubblePath(b.x, b.y, rx + 4, ry + 4);
      ctx.strokeStyle = `hsla(${b.hue}, 95%, 80%, 0.65)`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.font = `${b.size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgba(236, 245, 255, ${b.pinned ? 0.98 : 0.9})`;

    const total = b.lines.length * b.lineH;
    let ty = b.y - total / 2 + b.lineH / 2;
    for (const line of b.lines) {
      ctx.fillText(line, b.x, ty + b.size * 0.04);
      ty += b.lineH;
    }

    ctx.restore();
  }

  /* ---------- loop ---------- */

  let last = performance.now();

  function frame(now) {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    state.time += dt;

    if (state.ready) {
      const interval = 0.30 + Math.random() * 0.25;
      if (now - state.lastSpawn > interval * 1000) spawn(now);

      step(dt);
      emitParticles(dt);
      stepParticles(dt);

      for (const b of state.bubbles) {
        if (!b.pinned) b.age += dt;
      }
      state.bubbles = state.bubbles.filter((b) => b.pinned || b.age < b.life);

      state.hudTime += dt;
      if (state.hudTime > 0.4) {
        state.hudTime = 0;
        counterEl.textContent =
          `${state.bubbles.length} / ${targetCount()} live · 10,000 in the pool`;
      }
    }

    drawBackground();
    drawStars(state.time);
    drawParticles();
    for (const b of state.bubbles) drawBubble(b);

    requestAnimationFrame(frame);
  }

  /* ---------- interaction ---------- */

  function hit(x, y) {
    for (let i = state.bubbles.length - 1; i >= 0; i--) {
      const b = state.bubbles[i];
      if (Math.abs(x - b.x) <= b.w / 2 && Math.abs(y - b.y) <= b.h / 2) return b;
    }
    return null;
  }

  canvas.addEventListener('pointermove', (e) => {
    state.mouse.x = e.clientX;
    state.mouse.y = e.clientY;
    const b = hit(e.clientX, e.clientY);
    for (const o of state.bubbles) o.hover = o === b;
    canvas.style.cursor = b ? 'pointer' : 'default';
  });

  canvas.addEventListener('pointerdown', (e) => {
    const b = hit(e.clientX, e.clientY);
    if (!b) {
      if (state.pinned) {
        state.pinned.pinned = false;
        state.pinned.life = state.pinned.age + CFG.pinGrace;
        state.pinned = null;
      }
      return;
    }
    if (b === state.pinned) {
      b.pinned = false;
      b.life = b.age + CFG.pinGrace;
      state.pinned = null;
      hintEl.classList.add('faded');
      return;
    }
    if (state.pinned) {
      state.pinned.pinned = false;
      state.pinned.life = state.pinned.age + CFG.pinGrace;
    }
    b.pinned = true;
    b.vx = 0;
    b.vy = 0;
    state.pinned = b;
    hintEl.classList.add('faded');
  });

  /* ---------- boot ---------- */

  resize();
  window.addEventListener('resize', resize);
  requestAnimationFrame(frame);

  Promise.all([
    fetch(CFG.poolUrl).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }),
    document.fonts.load('16px Philosopher'),
    document.fonts.load('700 16px Philosopher'),
  ])
    .then(([names]) => {
      state.deck = shuffle(names.slice());
      state.cursor = 0;
      state.ready = true;
      state.lastSpawn = 0;
      loaderEl.classList.add('hidden');
      setTimeout(() => loaderEl.remove(), 900);
      setTimeout(() => hintEl.classList.add('faded'), 9000);
    })
    .catch((err) => {
      loaderEl.textContent = `could not load ${CFG.poolUrl}: ${err.message}`;
      console.error(err);
    });

  // handy for tuning from the console
  window.__drift = { CFG, state, targetCount, layoutText };
})();
