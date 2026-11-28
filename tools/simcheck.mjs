/*
 * simcheck.mjs - drive js/app.js headlessly with stub canvas/DOM and report physics facts.
 *
 *   node tools/simcheck.mjs [--w=1440] [--h=900] [--frames=900] [--gravity=30000]
 *
 * Used to answer questions like "is gravity doing anything" with numbers instead of
 * an opinion: acceleration seen per frame, speed distribution, spawn spread, and whether
 * any trail ember is ever born inside a bubble.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);
const W = Number(args.w ?? 1440);
const H = Number(args.h ?? 900);
const FRAMES = Number(args.frames ?? 900);
const GRAVITY = Number(args.gravity ?? 30000);

const names = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'data/names.json'), 'utf8')
).slice(0, 400);

/* ---- stub ctx ---- */
const ctxStub = new Proxy(
  {
    font: '16px Philosopher',
    measureText(text) {
      const size = parseFloat(this.font) || 16;
      return { width: text.length * size * 0.52 };
    },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  },
  {
    get(t, k) {
      if (k in t) return t[k];
      t[k] = typeof k === 'string' ? () => {} : undefined;
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; },
  }
);

const canvasStub = {
  width: 0, height: 0, style: {},
  getContext: () => ctxStub,
  addEventListener() {},
};

const el = (extra = {}) => ({ textContent: '', classList: { add() {}, remove() {} }, remove() {}, ...extra });

globalThis.window = {
  innerWidth: W,
  innerHeight: H,
  devicePixelRatio: 1,
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  __driftDebug: true,
};
globalThis.document = {
  getElementById: (id) => (id === 'stage' ? canvasStub : el()),
  fonts: { load: async () => [], ready: Promise.resolve() },
};
globalThis.fetch = async () => ({ ok: true, json: async () => names });

let rafCb = null;
globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };

await import(pathToFileURL(path.join(process.cwd(), 'js/app.js')).href);
await new Promise((r) => setTimeout(r, 20));

const drift = globalThis.window.__drift;
if (!drift) throw new Error('app did not expose __drift');
const { CFG, state, targetCount, layoutText } = drift;
CFG.gravity = GRAVITY;

/* ---- drive frames ---- */
let t = performance.now();
let maxSpeedSeen = 0;
const accels = [];
for (let i = 0; i < FRAMES; i++) {
  t += 16.7;
  const cb = rafCb;
  rafCb = null;
  cb(t);
  accels.push(state.stats.accelMean);
  for (const b of state.bubbles) {
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > maxSpeedSeen) maxSpeedSeen = sp;
  }
}

/* ---- report ---- */
const bs = state.bubbles;
const cx = W / 2, cy = H / 2;
const quads = [0, 0, 0, 0];
let distSum = 0;
for (const b of bs) {
  const q = (b.x >= cx ? 1 : 0) + (b.y >= cy ? 2 : 0);
  quads[q]++;
  distSum += Math.hypot(b.x - cx, b.y - cy);
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const speeds = bs.map((b) => Math.hypot(b.vx, b.vy));

let insideViolations = 0;
for (const p of state.spawnLog ?? []) {
  const nx = (p.x - p.cx) / p.a;
  const ny = (p.y - p.cy) / p.e;
  if (nx * nx + ny * ny < 1) insideViolations++;
}

// layout sanity across the real pool
let wide = 0, threePlus = 0, shrunk = 0;
const lineCounts = { 1: 0, 2: 0, 3: 0 };
const aspects = [];
for (const n of names) {
  const lay = layoutText(n);
  if (lay.lines.length > 3) threePlus++;
  if (lay.w > CFG.maxTextWidth + 42) wide++;
  if (lay.size < CFG.fontMax) shrunk++;
  lineCounts[lay.lines.length] = (lineCounts[lay.lines.length] ?? 0) + 1;
  aspects.push(Math.max(lay.w / lay.h, lay.h / lay.w));
}
aspects.sort((a, b) => a - b);

console.log(JSON.stringify({
  viewport: `${W}x${H}`,
  targetCount: targetCount(),
  gravity: CFG.gravity,
  bubbles: bs.length,
  quadrants: quads,
  meanDistFromCentre: +distSum / (bs.length || 1),
  accelMeanOfFrameMeans: +mean(accels.slice(60)).toFixed(2),
  accelMaxSeen: +state.stats.accelMax.toFixed(2),
  speedMean: +mean(speeds).toFixed(1),
  speedP10: +speeds.slice().sort((a, b) => a - b)[Math.floor(speeds.length * 0.1)].toFixed(1),
  speedP90: +speeds.slice().sort((a, b) => a - b)[Math.floor(speeds.length * 0.9)].toFixed(1),
  speedMaxSeen: +maxSpeedSeen.toFixed(1),
  particles: state.particles.length,
  particleSpawnSamples: state.spawnLog?.length ?? 0,
  particlesBornInside: insideViolations,
  embersBornInsideCounter: state.stats.insideSpawns,
  layout: {
    sampled: names.length,
    oneLine: lineCounts[1] ?? 0,
    twoLine: lineCounts[2] ?? 0,
    threeLine: lineCounts[3] ?? 0,
    widerThanWrap: wide,
    fontShrunk: shrunk,
    aspectP50: +aspects[Math.floor(aspects.length * 0.5)].toFixed(2),
    aspectP90: +aspects[Math.floor(aspects.length * 0.9)].toFixed(2),
    aspectMax: +aspects[aspects.length - 1].toFixed(2),
  },
}, null, 2));
