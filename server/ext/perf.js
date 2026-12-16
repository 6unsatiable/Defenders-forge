'use strict';
/*
 * Performance profiler (extension module, page: web/perf.html).
 *
 * The game side (the mod perfprobe.lua) writes ForgeMods\bridge\perf.json about once a second while Bridge=1 in forge.ini.
 * This module reads that file (data only, never executed), checks and clamps every field, keeps a short in-memory history per build
 * and serves it. Formats are described in MODDING.md, section "Profiler and replay files".
 *
 *   GET /api/perf?build=32|64[&demo=1][&n=120]   live numbers, history, state of game / bridge / file
 *   GET /api/perf/defaults                       default thresholds and limits (the page keeps its own saved copy in the browser)
 *
 * Nothing here writes to the game folder. Demo mode (demo=1) never touches the game folder either: it returns generated numbers
 * that are labelled demo:true. Thresholds are kept by the page in the browser (localStorage), so there is nothing to save here.
 */
const fs = require('fs');
const path = require('path');
const { iniGet } = require('../mods').internals;

const MAX_MODS = 200, MAX_HISTORY = 600, MAX_FILE = 512 * 1024;
const DEFAULTS = { warnMs: 0.5, critMs: 2, totalWarnMs: 4, frameWarnMs: 20, hookWarn: 12, drawWarn: 200, historyLen: 120, refreshMs: 1000 };
const LIMITS = {
  warnMs: [0.01, 50], critMs: [0.01, 100], totalWarnMs: [0.1, 200], frameWarnMs: [1, 500], hookWarn: [1, 1000], drawWarn: [1, 100000],
  historyLen: [10, MAX_HISTORY], refreshMs: [500, 10000],
};

const clamp = (v, lo, hi, def = 0) => { const n = Number(v); return typeof v === 'boolean' || v === null || v === '' || !Number.isFinite(n) ? def : Math.min(hi, Math.max(lo, n)); };
const r3 = n => Math.round(n * 1000) / 1000;
const str = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

// ---- check a parsed perf.json; anything odd is clamped or dropped, never trusted ----
function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('perf.json is not an object.');
  const mods = [];
  for (const m of Array.isArray(raw.mods) ? raw.mods.slice(0, MAX_MODS) : []) {
    if (!m || typeof m !== 'object') continue;
    const name = str(m.name, 40).trim();
    if (!name) continue;
    mods.push({
      name, avgMs: r3(clamp(m.avgMs, 0, 10000)), maxMs: r3(clamp(m.maxMs, 0, 10000)), hooks: Math.round(clamp(m.hooks, 0, 1e6)),
      calls: Math.round(clamp(m.calls, 0, 1e9)), drawCalls: Math.round(clamp(m.drawCalls, 0, 1e9)), errors: Math.round(clamp(m.errors, 0, 1e9)),
    });
  }
  const sum = r3(mods.reduce((a, m) => a + m.avgMs, 0));
  return {
    version: Math.round(clamp(raw.version, 0, 100, 1)), time: clamp(raw.time, 0, 4e9), uptime: clamp(raw.uptime, 0, 1e8),
    window: clamp(raw.window, 0, 3600, 1), frameMs: r3(clamp(raw.frameMs, 0, 10000)), fps: r3(clamp(raw.fps, 0, 10000)),
    totalMs: raw.totalMs === undefined ? sum : r3(clamp(raw.totalMs, 0, 100000, sum)), mods,
  };
}

// ---- realistic fake numbers for demo mode and tests (deterministic: same seed and step give the same file) ----
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const DEMO_MODS = [   // name, typical avg ms, hooks, draws per frame
  ['combathud', 0.42, 4, 60], ['damagemeter', 0.18, 3, 12], ['hud', 0.12, 2, 8], ['lootfilter', 0.31, 3, 25], ['dashboard', 0.09, 1, 0],
  ['forgemenu', 0.05, 2, 40], ['bossevents', 0.07, 2, 6], ['chaos', 0.04, 2, 0], ['runmods', 0.06, 3, 0], ['forgemult', 0.02, 1, 0],
  ['layout', 0.03, 1, 0], ['hostpanel', 0.11, 2, 14], ['godmode', 0.01, 1, 0], ['loot', 0.08, 2, 0],
];
function generatePerf(seed = 1, step = 0, opts = {}) {
  const rnd = rng((seed * 2654435761 + step * 40503) >>> 0), spike = opts.spike === undefined ? rnd() < 0.05 : opts.spike;
  const mods = DEMO_MODS.map(([name, base, hooks, draws], i) => {
    const wave = 1 + 0.35 * Math.sin((step + i * 3) / 9);
    let avg = base * wave * (0.85 + rnd() * 0.3);
    if (name === 'combathud' && spike) avg *= 4.5;          // an occasional heavy frame so the warnings can be seen
    if (name === 'lootfilter' && step % 40 > 28) avg *= 3;
    const calls = Math.round(60 * (hooks + 1) * (0.9 + rnd() * 0.2));
    return { name, avgMs: r3(avg), maxMs: r3(avg * (2 + rnd() * 3)), hooks, calls, drawCalls: Math.round(draws * (0.8 + rnd() * 0.4)), errors: name === 'forgemenu' && step % 97 === 96 ? 1 : 0 };
  });
  const totalMs = r3(mods.reduce((a, m) => a + m.avgMs, 0));
  const frameMs = r3(8 + totalMs + rnd() * 3);
  return { version: 1, time: 1800000000 + step, uptime: step, window: 1, frameMs, fps: r3(1000 / frameMs), totalMs, mods, demo: true };
}

module.exports = function create(ctx) {
  const norm = b => ctx.builds.normBuild(b);
  const M = b => ctx.builds.modsFor(norm(b));
  const hist = { 32: [], 64: [] }, lastTime = { 32: -1, 64: -1 };
  let demoStep = 0, demoHist = [];
  const iniCache = {};

  function bridgeOn(b) {
    const c = iniCache[b];
    if (c && Date.now() - c.at < 2000) return c.v;
    let v = false;
    try { v = !!iniGet(fs.readFileSync(M(b).paths.INI, 'utf8'), 'Forge', 'Bridge'); } catch { /* no ini yet */ }
    iniCache[b] = { at: Date.now(), v };
    return v;
  }
  const perfFile = b => path.join(M(b).paths.FORGE, 'bridge', 'perf.json');
  const point = p => ({ t: p.time, frameMs: p.frameMs, totalMs: p.totalMs, m: Object.fromEntries(p.mods.map(m => [m.name, m.avgMs])) });
  const push = (arr, p) => { arr.push(point(p)); while (arr.length > MAX_HISTORY) arr.shift(); };

  function readFile(b) {
    let st;
    try { st = fs.statSync(perfFile(b)); } catch { return null; }
    if (st.size > MAX_FILE) return { error: 'perf.json is too large (over 512 KB).', ageMs: Date.now() - st.mtimeMs };
    try { return { data: sanitize(JSON.parse(fs.readFileSync(perfFile(b), 'utf8').replace(/^\uFEFF/, ''))), ageMs: Date.now() - st.mtimeMs }; }
    catch (e) { return { error: 'perf.json could not be read: ' + e.message, ageMs: Date.now() - st.mtimeMs }; }
  }

  function state(q) {
    const b = norm(q.get('build')), n = Math.round(clamp(q.get('n'), 10, MAX_HISTORY, DEFAULTS.historyLen));
    if (q.get('demo') === '1') {          // generated numbers, one new sample per call (the page polls about once a second)
      const p = generatePerf(7, demoStep++);
      push(demoHist, p);
      return { demo: true, build: b, gameRunning: true, bridge: true, modInstalled: true, fresh: true, ageMs: 0, perf: p, history: demoHist.slice(-n), error: null, defaults: DEFAULTS, limits: LIMITS };
    }
    demoHist = []; demoStep = 0;
    const running = !!ctx.gameRunning(), bridge = bridgeOn(b);
    const f = readFile(b);
    if (f && f.data && f.data.time !== lastTime[b]) { lastTime[b] = f.data.time; push(hist[b], f.data); }
    return {
      demo: false, build: b, gameRunning: running, bridge, modInstalled: ['perfprobe.lua', 'perf.lua'].some(n => fs.existsSync(path.join(M(b).paths.MODS, n))),   // the shipped mod is perfprobe.lua
      loaderInstalled: fs.existsSync(M(b).paths.LOADER),
      perf: f && f.data ? f.data : null, ageMs: f ? f.ageMs : null, fresh: !!(f && f.data && f.ageMs < 3500 && running && bridge),
      history: hist[b].slice(-n), error: f && f.error ? f.error : null, defaults: DEFAULTS, limits: LIMITS,
    };
  }

  return {
    get(p, q) {
      if (p === '/api/perf') return state(q);
      if (p === '/api/perf/defaults') return { defaults: DEFAULTS, limits: LIMITS };
    },
  };
};
module.exports.internals = { sanitize, generatePerf, DEFAULTS, LIMITS, MAX_HISTORY };
