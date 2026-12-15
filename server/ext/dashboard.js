'use strict';
/*
 * Live dashboard (extension module, page: web/dashboard.html).
 *
 * The game side is the Lua mod dashboard.lua. While the page is open this module sends it a tiny heartbeat script through the test bridge
 * (ForgeMods\bridge, needs Bridge=1 in forge.ini), and the mod then writes its numbers twice a second to ForgeMods\data\dashboard-live.lua
 * (forge.store). This module reads that file (a plain Lua table literal, parsed here by a strict reader, never executed) and serves it as JSON.
 * A copy is also written to ForgeMods\bridge\dashboard.json for other tools.
 *
 *   GET  /api/dashboard?build=32|64      live numbers + state (game running, bridge on, mod installed, how old the numbers are)
 *   POST /api/dashboard/command          {build, cmd, value}  one of the whitelisted controls below
 *
 * Safety
 *  - the browser can only name a command from CMDS; every value is checked here (type, range, list of words) and again in dashboard.lua;
 *  - the Lua text sent to the game is built here from those checked values only (numbers, true/false, and words from fixed lists);
 *    nothing from the request is ever pasted into code as text, so there is no way to run Lua of the browser's choosing through this page;
 *  - commands are refused when the bridge is off or the game is not running; at most 8 commands per second;
 *  - the server only answers localhost pages (server.js checks Host and Origin), like every other route.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { iniGet } = require('../mods').internals;

const fail = (m, extra) => Object.assign(new Error(m), extra);
const ENEMIES = ['Orc', 'Goblin', 'Kobold', 'Ogre', 'DarkElf', 'DarkElfMage', 'DarkElfWarrior', 'Skeleton', 'Wyvern'];
const RARITIES = ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary'];
const KINDS = ['random', 'weapon', 'sword', 'staff', 'crossbow', 'spear', 'armor', 'boots', 'gauntlet', 'helmet', 'torso', 'mask', 'pet'];
const BOSS_EVENTS = ['rush', 'elite', 'double', 'mini'];

// name -> checker(value) returning the Lua literal text (built only from checked pieces)
const num = (lo, hi, int) => v => {
  const n = Number(v);
  if (typeof v === 'boolean' || v === null || v === '' || !Number.isFinite(n) || n < lo || n > hi) throw fail(`The value must be a number from ${lo} to ${hi}.`);
  return String(int ? Math.round(n) : +n.toPrecision(6));
};
const slug = v => { if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,60}$/.test(v)) throw fail('That is not a build name.'); return JSON.stringify(v); };
const bool = v => { if (typeof v !== 'boolean') throw fail('The value must be true or false.'); return v ? 'true' : 'false'; };
const none = v => { if (v !== undefined && v !== null) throw fail('This command takes no value.'); return 'nil'; };
const oneOf = list => v => { if (!list.includes(v)) throw fail('That is not one of: ' + list.join(', ') + '.'); return JSON.stringify(v); };
const record = shape => v => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('The value must be an object.');
  const parts = [];
  for (const [k, check] of Object.entries(shape)) {
    if (v[k] === undefined) { if (k === 'count') continue; throw fail(`Missing ${k}.`); }
    parts.push(`${k}=${check(v[k])}`);
  }
  for (const k of Object.keys(v)) if (!(k in shape)) throw fail(`Unknown field ${k}.`);
  return '{' + parts.join(',') + '}';
};
const CMDS = {
  god: { value: bool, label: 'God mode' },
  mana_refill: { value: none, label: 'Refill mana' },
  mana_set: { value: num(100, 99999, true), label: 'Set max mana' },
  heal: { value: none, label: 'Heal hero' },
  speed: { value: num(0.5, 4), label: 'Hero speed' },
  enemy_health: { value: num(0.1, 10), label: 'Enemy health x' },
  enemy_damage: { value: num(0.1, 10), label: 'Enemy damage x' },
  spawn: { value: record({ enemy: oneOf(ENEMIES), count: num(1, 10, true) }), label: 'Spawn enemies' },
  wave_start: { value: none, label: 'Start the wave' },
  chaos: { value: bool, label: 'Chaos waves' },
  chaos_roll: { value: none, label: 'Roll a chaos modifier' },
  boss: { value: bool, label: 'Boss events' },
  boss_now: { value: oneOf(BOSS_EVENTS), label: 'Start a boss event' },
  give: { value: record({ rarity: oneOf(RARITIES), kind: oneOf(KINDS), count: num(1, 10, true) }), label: 'Give items' },
  build_apply: { value: slug, label: 'Apply a saved build' },
  junk_sell: { value: none, label: 'Sell junk' },
  reroll_last: { value: none, label: 'Re-roll last item' },
  upgrade_last: { value: none, label: 'Max-level last item' },
};

// ---- strict reader for the table literal forge.store writes: return {["k"]=v,...}  (numbers, text, booleans, nested tables) ----
function parseLua(text) {
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const err = () => { throw fail('The live file is not in the expected format.'); };
  function value(depth) {
    if (depth > 8) err();
    ws();
    const c = text[i];
    if (c === '{') return table(depth);
    if (c === '"') return str();
    const m = /^(true|false|nil|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|-?inf|-?nan)/.exec(text.slice(i, i + 40));
    if (!m) err();
    i += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    if (m[0] === 'nil') return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : 0;
  }
  function str() {
    i++; // opening quote
    const bytes = [];
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') {
        i++;
        if (/\d/.test(text[i])) { let d = ''; while (d.length < 3 && /\d/.test(text[i])) d += text[i++]; bytes.push(+d & 255); continue; }
        bytes.push(text.charCodeAt(i++) & 255); continue;
      }
      bytes.push(text.charCodeAt(i++) & 255);
    }
    if (text[i] !== '"') err();
    i++;
    return Buffer.from(bytes).toString('utf8');
  }
  function table(depth) {
    i++; // {
    const obj = Object.create(null);
    let arrayLike = true, n = 0;
    for (;;) {
      ws();
      if (text[i] === '}') { i++; break; }
      let k;
      if (text[i] === '[') {
        i++;
        k = value(depth + 1);
        ws(); if (text[i] !== ']') err(); i++;
        ws(); if (text[i] !== '=') err(); i++;
      } else k = n + 1;                // a positional item {1,2,3} (written by buildsync.js, not by forge.store)
      const v = value(depth + 1);
      obj[k] = v;
      if (typeof k !== 'number' || k !== ++n) arrayLike = false;
      ws(); if (text[i] === ',') i++;
      if (Object.keys(obj).length > 2000) err();
    }
    return arrayLike && n > 0 ? Object.keys(obj).sort((a, b) => a - b).map(k => obj[k]) : obj;
  }
  ws();
  if (!text.startsWith('return', i)) err();
  i += 6;
  const v = value(0);
  ws();
  if (i < text.length) err();
  return v;
}

module.exports = function create(ctx) {
  const norm = b => ctx.builds.normBuild(b);
  const M = b => ctx.builds.modsFor(norm(b));
  const heartbeat = { 32: 0, 64: 0 };
  const mirrored = { 32: 0, 64: 0 };
  const stamps = [];     // command times, for the rate limit
  const iniCache = {};

  function bridgeOn(b) {
    const m = M(b), c = iniCache[b];
    if (c && Date.now() - c.at < 2000) return c.v;
    let v = false;
    try { v = !!iniGet(fs.readFileSync(m.paths.INI, 'utf8'), 'Forge', 'Bridge'); } catch { /* no ini yet */ }
    iniCache[b] = { at: Date.now(), v };
    return v;
  }
  const bridgeDir = b => path.join(M(b).paths.FORGE, 'bridge');
  const liveFile = b => path.join(M(b).paths.FORGE, 'data', 'dashboard-live.lua');
  const modFile = b => path.join(M(b).paths.MODS, 'dashboard.lua');

  // drops a script into the bridge folder; the loader only looks at *.lua there and answers in <name>.out
  function dropScript(b, code) {
    const dir = bridgeDir(b);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, 'dash-' + crypto.randomBytes(6).toString('hex'));
    fs.writeFileSync(base + '.part', code);
    fs.renameSync(base + '.part', base + '.lua');
    return base;
  }
  function sweep(b) {
    const dir = bridgeDir(b);
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) if (/^dash-[a-f0-9]{12}\.(out|part|tmp|lua)$/.test(n)) {
      try { if (Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 20000) fs.unlinkSync(path.join(dir, n)); } catch { /* ignore */ }
    }
  }

  function readLive(b) {
    const f = liveFile(b);
    let st;
    try { st = fs.statSync(f); } catch { return null; }
    let data;
    try { if (st.size > 1024 * 1024) throw fail('The live file is too large.'); data = parseLua(fs.readFileSync(f, 'latin1')); } catch (e) { return { error: e.message, ageMs: Date.now() - st.mtimeMs }; }
    return { data, ageMs: Date.now() - st.mtimeMs, mtime: st.mtimeMs };
  }

  function state(b) {
    b = norm(b);
    const running = !!ctx.gameRunning();
    const bridge = bridgeOn(b), installed = fs.existsSync(modFile(b));
    let armed = false;
    if (running && bridge && installed && Date.now() - heartbeat[b] > 4000) {
      heartbeat[b] = Date.now();
      try { dropScript(b, 'return Dashboard and Dashboard.arm(15) or "dashboard mod missing"'); sweep(b); armed = true; } catch { /* folder missing */ }
    }
    const live = readLive(b);
    if (live && live.data && live.mtime !== mirrored[b]) {   // readable copy for other tools
      mirrored[b] = live.mtime;
      try { const f = path.join(bridgeDir(b), 'dashboard.json'); fs.writeFileSync(f + '.tmp', JSON.stringify(live.data)); fs.renameSync(f + '.tmp', f); } catch { /* ignore */ }
    }
    return {
      build: b, gameRunning: running, bridge, modInstalled: installed, loaderInstalled: fs.existsSync(M(b).paths.LOADER), heartbeatSent: armed,
      live: live && live.data ? live.data : null, ageMs: live ? live.ageMs : null, fresh: !!(live && live.data && live.ageMs < 3000 && running),
      error: live && live.error ? live.error : null,
      commands: Object.fromEntries(Object.entries(CMDS).map(([k, v]) => [k, v.label])),
      lists: { enemies: ENEMIES, rarities: RARITIES, kinds: KINDS, bossEvents: BOSS_EVENTS },
    };
  }

  async function command(body) {
    body = body && typeof body === 'object' ? body : {};
    const b = norm(body.build);
    const spec = typeof body.cmd === 'string' && Object.prototype.hasOwnProperty.call(CMDS, body.cmd) ? CMDS[body.cmd] : null;
    if (!spec) throw fail('Unknown command.');
    const literal = spec.value(body.value);          // throws on anything outside the whitelist
    if (!ctx.gameRunning()) throw fail('The game is not running.');
    if (!bridgeOn(b)) throw fail('The bridge is off (Bridge=0 in forge.ini). Switch it on in Dev tools > Lua console, then restart the game.');
    if (!fs.existsSync(modFile(b))) throw fail('The dashboard mod is not installed for the ' + b + '-bit game.');
    const now = Date.now();
    while (stamps.length && now - stamps[0] > 1000) stamps.shift();
    if (stamps.length >= 8) throw fail('Too many commands at once; wait a second.');
    stamps.push(now);
    const base = dropScript(b, `return Dashboard.command(${JSON.stringify(body.cmd)}, ${literal})`);
    const t0 = Date.now();
    let out = null;
    while (Date.now() - t0 < 4000) {
      if (fs.existsSync(base + '.out')) {
        await new Promise(r => setTimeout(r, 30));
        out = fs.readFileSync(base + '.out', 'utf8').replace(/\n$/, '');
        try { fs.unlinkSync(base + '.out'); } catch { /* ignore */ }
        break;
      }
      await new Promise(r => setTimeout(r, 60));
    }
    if (out === null) {
      let cancelled = false;
      try { fs.unlinkSync(base + '.lua'); cancelled = true; } catch { /* already picked up */ }
      return { done: false, cancelled, hint: 'No answer from the game. It only runs bridge scripts while its window is in the foreground.' };
    }
    return { done: true, ok: !/^ERROR:/.test(out), result: out.replace(/^ERROR:\s*/, '') };
  }

  return {
    get(p, q) { if (p === '/api/dashboard') return state(q.get('build')); },
    post(p, body) { if (p === '/api/dashboard/command') return command(body); },
  };
};
module.exports.internals = { parseLua, CMDS, ENEMIES, RARITIES, KINDS, BOSS_EVENTS };
