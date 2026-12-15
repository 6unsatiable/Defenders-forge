'use strict';
/*
 * Replay viewer (extension module, page: web/replay.html).
 *
 * The game side (replay.lua, written separately) records a timeline of key events and writes ForgeMods\replays\<id>.json.
 * This module lists those files, checks and clamps every field of one, computes statistics for a time window and builds a
 * bug-report summary. Formats are described in MODDING.md, section "Profiler and replay files".
 *
 *   GET  /api/replays?build=32|64[&demo=1]                           list (id, map, duration, counts, size)
 *   GET  /api/replay?build&id[&demo=1]                               one checked replay
 *   GET  /api/replay/stats?build&id&from&to&types=a,b&player&q       statistics for the window / filters
 *   GET  /api/replay/summary?build&id[&from&to&types&player&q]       text summary for a bug report (plain text)
 *   POST /api/replay/delete  {build, id}                             deletes one replay file (refused while the game runs)
 *
 * Safety: ids must match /^[A-Za-z0-9_-]{1,64}$/ and only <ForgeMods>\replays\<id>.json is touched; files are parsed as data, never run;
 * every field is clamped. Demo ids start with "demo-" and are generated in memory (labelled demo:true), never written.
 */
const fs = require('fs');
const path = require('path');

const TYPES = ['wave_start', 'wave_end', 'kill', 'death', 'drop', 'mod', 'error'];
const RARITIES = ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary'];
const MAX_EVENTS = 20000, MAX_FILE = 8 * 1024 * 1024, MAX_PLAYERS = 8;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const fail = m => Object.assign(new Error(m), {});
const clamp = (v, lo, hi, def = 0) => { const n = Number(v); return typeof v === 'boolean' || v === null || v === '' || !Number.isFinite(n) ? def : Math.min(hi, Math.max(lo, n)); };
const r1 = n => Math.round(n * 10) / 10;
const str = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

function sanitize(raw, id) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('The replay file is not an object.');
  const players = (Array.isArray(raw.players) ? raw.players : []).slice(0, MAX_PLAYERS).map(p => ({ name: str(p && p.name, 40) || 'Player', hero: str(p && p.hero, 40) }));
  const events = [];
  for (const e of Array.isArray(raw.events) ? raw.events.slice(0, MAX_EVENTS) : []) {
    if (!e || typeof e !== 'object' || !TYPES.includes(e.type)) continue;
    const o = { t: r1(clamp(e.t, 0, 1e6)), type: e.type };
    if (e.wave !== undefined) o.wave = Math.round(clamp(e.wave, 0, 9999));
    for (const k of ['player', 'enemy', 'item', 'mod', 'cause']) if (e[k] !== undefined) o[k] = str(e[k], 60);
    if (e.msg !== undefined) o.msg = str(e.msg, 200);
    if (e.rarity !== undefined) o.rarity = RARITIES.includes(e.rarity) ? e.rarity : 'common';
    if (e.damage !== undefined) o.damage = Math.round(clamp(e.damage, 0, 1e12));
    if (e.enemies !== undefined) o.enemies = Math.round(clamp(e.enemies, 0, 1e6));
    events.push(o);
  }
  events.sort((a, b) => a.t - b.t);
  const last = events.length ? events[events.length - 1].t : 0;
  return {
    version: Math.round(clamp(raw.version, 0, 100, 1)), id: id || str(raw.id, 64), started: clamp(raw.started, 0, 4e9), duration: r1(clamp(raw.duration, 0, 1e6, last)),
    map: str(raw.map, 80), difficulty: str(raw.difficulty, 30), build: str(raw.build, 4), players, events, demo: !!raw.demo,
  };
}

// ---- filters and statistics ----
function parseFilter(q) {
  const get = k => (typeof q.get === 'function' ? q.get(k) : q[k]);
  const rawTypes = String(get('types') || ''), types = rawTypes.split(',').filter(t => TYPES.includes(t));
  const to = get('to');
  return { typesSet: rawTypes !== '', from: clamp(get('from'), 0, 1e6), to: to === null || to === undefined || to === '' ? Infinity : clamp(to, 0, 1e6, Infinity), types, player: str(get('player'), 60), q: str(get('q'), 60).toLowerCase() };
}
function applyFilter(events, f) {
  return events.filter(e => e.t >= f.from && e.t <= f.to && (!f.typesSet || f.types.includes(e.type)) && (!f.player || e.player === f.player) &&
    (!f.q || [e.player, e.enemy, e.item, e.mod, e.msg, e.cause, e.type].some(s => s && s.toLowerCase().includes(f.q))));
}
function stats(rep, f) {
  const N = () => Object.create(null);   // names come from files: a player called "__proto__" must not touch Object.prototype
  const ev = applyFilter(rep.events, f), byType = N(), players = N(), enemies = N(), mods = N(), waves = N(), errors = [];
  const P = n => players[n] || (players[n] = { name: n, kills: 0, deaths: 0, drops: 0, damage: 0, best: 0 });
  for (const p of rep.players) P(p.name);
  for (const e of ev) {
    byType[e.type] = (byType[e.type] || 0) + 1;
    const w = e.wave === undefined ? null : (waves[e.wave] || (waves[e.wave] = { wave: e.wave, start: null, end: null, kills: 0, deaths: 0, drops: 0 }));
    if (e.type === 'wave_start' && w) w.start = e.t;
    if (e.type === 'wave_end' && w) w.end = e.t;
    if (e.type === 'kill') {
      if (e.player) { const p = P(e.player); p.kills++; p.damage += e.damage || 0; p.best = Math.max(p.best, e.damage || 0); }
      const en = enemies[e.enemy || '?'] || (enemies[e.enemy || '?'] = { name: e.enemy || '?', kills: 0, damage: 0 });
      en.kills++; en.damage += e.damage || 0;
      if (w) w.kills++;
    }
    if (e.type === 'death') { if (e.player) P(e.player).deaths++; if (w) w.deaths++; }
    if (e.type === 'drop') { if (e.player) P(e.player).drops++; if (w) w.drops++; }
    if (e.type === 'mod' || e.type === 'error') { const m = mods[e.mod || '?'] || (mods[e.mod || '?'] = { name: e.mod || '?', events: 0, errors: 0 }); m.events++; if (e.type === 'error') { m.errors++; errors.push({ t: e.t, mod: e.mod || '?', msg: e.msg || '' }); } }
  }
  const dur = Math.max(0, (Number.isFinite(f.to) ? Math.min(f.to, rep.duration) : rep.duration) - f.from);
  const list = o => Object.values(o);
  return {
    matched: ev.length, total: rep.events.length, windowSeconds: r1(dur), byType,
    players: list(players).sort((a, b) => b.kills - a.kills || b.damage - a.damage), enemies: list(enemies).sort((a, b) => b.kills - a.kills),
    mods: list(mods).sort((a, b) => b.errors - a.errors || b.events - a.events), waves: list(waves).sort((a, b) => a.wave - b.wave),
    errors: errors.slice(0, 50), killsPerMinute: dur > 0 ? r1((byType.kill || 0) / (dur / 60)) : 0,
  };
}
const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function summary(rep, f, opts = {}) {
  const s = stats(rep, f), L = [];
  L.push(`# Replay summary: ${rep.id}${rep.demo ? ' (DEMO data, not a real game)' : ''}`, '');
  L.push(`- Map: ${rep.map || '?'}   Difficulty: ${rep.difficulty || '?'}   Build: ${rep.build || '?'}-bit`);
  L.push(`- Length: ${clock(rep.duration)}   Players: ${rep.players.map(p => p.name + (p.hero ? ' (' + p.hero + ')' : '')).join(', ') || '?'}`);
  if (f.from > 0 || Number.isFinite(f.to) || f.typesSet || f.player || f.q)
    L.push(`- Filter: ${clock(f.from)} to ${Number.isFinite(f.to) ? clock(f.to) : 'end'}${f.typesSet ? ', types ' + (f.types.join('/') || 'none') : ''}${f.player ? ', player ' + f.player : ''}${f.q ? ', text "' + f.q + '"' : ''}; ${s.matched} of ${s.total} events`);
  L.push(`- Counts: ${TYPES.map(t => `${t} ${s.byType[t] || 0}`).join(', ')}`, '', '## Players', '');
  for (const p of s.players) L.push(`- ${p.name}: ${p.kills} kills, ${p.deaths} deaths, ${p.drops} drops, ${p.damage} damage in kills (best hit ${p.best})`);
  L.push('', '## Waves', '');
  for (const w of s.waves) L.push(`- Wave ${w.wave}: ${w.start === null ? '?' : clock(w.start)} to ${w.end === null ? '?' : clock(w.end)}, ${w.kills} kills, ${w.deaths} deaths, ${w.drops} drops`);
  L.push('', '## Enemies', '');
  for (const e of s.enemies.slice(0, 15)) L.push(`- ${e.name}: ${e.kills} killed, ${e.damage} damage`);
  L.push('', '## Mods', '');
  for (const m of s.mods) L.push(`- ${m.name}: ${m.events} events, ${m.errors} errors`);
  if (s.errors.length) { L.push('', '## Errors', ''); for (const e of s.errors) L.push(`- ${clock(e.t)} ${e.mod}: ${e.msg}`); }
  const max = Math.round(clamp(opts.maxEvents, 0, 500, 40));
  const ev = applyFilter(rep.events, f).filter(e => e.type !== 'kill' || opts.kills);
  if (max && ev.length) { L.push('', `## Events (first ${Math.min(max, ev.length)} of ${ev.length}${opts.kills ? '' : ', kills left out'})`, ''); for (const e of ev.slice(0, max)) L.push(`- ${clock(e.t)} ${e.type}${e.wave !== undefined ? ' w' + e.wave : ''}${e.player ? ' ' + e.player : ''}${e.enemy ? ' ' + e.enemy : ''}${e.item ? ' ' + e.item : ''}${e.mod ? ' [' + e.mod + ']' : ''}${e.msg ? ': ' + e.msg : ''}`); }
  L.push('', 'Please add what you saw in the game and which mods and version were installed.');
  return L.join('\n');
}

// ---- realistic fake replays for demo mode and tests (deterministic for one seed) ----
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const ENEMIES = ['Goblin', 'Orc', 'Kobold', 'Ogre', 'DarkElf', 'DarkElfMage', 'Skeleton', 'Wyvern'];
const ITEMS = ['Rusty Sword', 'Ember Staff', 'Oak Bow', 'Knight Helm', 'Iron Boots', 'Mana Ring', 'Spiked Gauntlet', 'Pet Egg'];
const MAPS = ['The Summit', 'Mistymire Forest', 'Throne Room', 'Lava Mines'];
function generateReplay(seed = 1, opts = {}) {
  const rnd = rng(seed * 7919), pick = a => a[Math.floor(rnd() * a.length)];
  const waves = opts.waves || 4 + Math.floor(rnd() * 4);
  const players = [{ name: 'Aliz', hero: 'Apprentice' }, { name: 'Brom', hero: 'Squire' }, { name: 'Cleo', hero: 'Huntress' }].slice(0, 1 + Math.floor(rnd() * 3));
  const modsList = ['lootfilter', 'combathud', 'chaos', 'bossevents', 'damagemeter'];
  const events = [];
  let t = 20;
  for (let w = 1; w <= waves; w++) {
    const n = 8 + w * 5 + Math.floor(rnd() * 6);
    events.push({ t: r1(t), type: 'wave_start', wave: w, enemies: n });
    if (rnd() < 0.5) events.push({ t: r1(t + 0.2), type: 'mod', mod: pick(modsList), msg: 'wave ' + w + ' modifier armed' });
    const span = 40 + rnd() * 40;
    for (let k = 0; k < n; k++) {
      const kt = t + 1 + (k / n) * span + rnd() * 2, pl = pick(players).name, en = pick(ENEMIES);
      events.push({ t: r1(kt), type: 'kill', wave: w, player: pl, enemy: en, damage: Math.round(40 + rnd() * 400 * (1 + w / 3)) });
      if (rnd() < 0.18) events.push({ t: r1(kt + 0.1), type: 'drop', wave: w, player: pl, item: pick(ITEMS), rarity: RARITIES[Math.min(5, Math.floor(rnd() * rnd() * 6 + w / 5))] });
    }
    if (rnd() < 0.3) events.push({ t: r1(t + span * rnd()), type: 'death', wave: w, player: pick(players).name, cause: pick(ENEMIES) });
    if (rnd() < 0.2) events.push({ t: r1(t + span * rnd()), type: 'error', mod: pick(modsList), msg: 'attempt to index a nil value (field "hero")' });
    t += span + 4;
    events.push({ t: r1(t), type: 'wave_end', wave: w });
    t += 25 + rnd() * 20;   // build phase
  }
  const id = opts.id || 'demo-' + seed;
  return sanitize({ version: 1, id, started: 1800000000 + seed * 3600, duration: r1(t), map: 'Dungeon Defenders - ' + MAPS[seed % MAPS.length], difficulty: pick(['Easy', 'Medium', 'Hard', 'Insane']), build: '32', players, events, demo: !!opts.demo }, id);
}
const DEMO_SEEDS = [1, 2, 3, 4];

module.exports = function create(ctx) {
  const norm = b => ctx.builds.normBuild(b);
  const M = b => ctx.builds.modsFor(norm(b));
  const dirOf = b => path.join(M(b).paths.FORGE, 'replays');
  const demoReplay = id => { const m = /^demo-(\d{1,3})$/.exec(id); return m && DEMO_SEEDS.includes(+m[1]) ? generateReplay(+m[1], { demo: true }) : null; };
  const checkId = id => { if (typeof id !== 'string' || !ID_RE.test(id)) throw fail('That is not a replay name.'); return id; };

  function load(b, id, demo) {
    checkId(id);
    if (demo) { const r = demoReplay(id); if (!r) throw fail('No such demo replay.'); return r; }
    const f = path.join(dirOf(b), id + '.json');
    let st;
    try { st = fs.statSync(f); } catch { throw fail('No such replay.'); }
    if (st.size > MAX_FILE) throw fail('That replay file is too large (over 8 MB).');
    try { return sanitize(JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), id); } catch (e) { throw fail('That replay could not be read: ' + e.message); }
  }
  const head = (r, size) => ({
    id: r.id, started: r.started, duration: r.duration, map: r.map, difficulty: r.difficulty, players: r.players.map(p => p.name), demo: r.demo, size: size || 0,
    kills: r.events.filter(e => e.type === 'kill').length, deaths: r.events.filter(e => e.type === 'death').length, errors: r.events.filter(e => e.type === 'error').length,
    waves: r.events.filter(e => e.type === 'wave_start').length,
  });
  function list(b, demo) {
    if (demo) return { demo: true, build: b, replays: DEMO_SEEDS.map(s => head(generateReplay(s, { demo: true }))), skipped: 0 };
    let names = [];
    try { names = fs.readdirSync(dirOf(b)); } catch { /* no folder yet */ }
    const out = []; let skipped = 0;
    for (const n of names.filter(n => /\.json$/.test(n) && ID_RE.test(n.slice(0, -5))).slice(0, 500)) {
      try { const f = path.join(dirOf(b), n), st = fs.statSync(f); if (st.size > MAX_FILE) throw 0; out.push(head(sanitize(JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), n.slice(0, -5)), st.size)); } catch { skipped++; }
    }
    out.sort((a, c) => c.started - a.started || (a.id < c.id ? 1 : -1));
    return { demo: false, build: b, replays: out, skipped, gameRunning: !!ctx.gameRunning(), folderExists: fs.existsSync(dirOf(b)), modInstalled: fs.existsSync(path.join(M(b).paths.MODS, 'replay.lua')) };
  }

  return {
    get(p, q) {
      if (!p.startsWith('/api/replay')) return;
      const b = norm(q.get('build')), demo = q.get('demo') === '1';
      if (p === '/api/replays') return list(b, demo);
      if (p === '/api/replay') return { replay: load(b, q.get('id'), demo), types: TYPES };
      if (p === '/api/replay/stats') return stats(load(b, q.get('id'), demo), parseFilter(q));
      if (p === '/api/replay/summary') return { __raw: true, type: 'text/plain; charset=utf-8', body: summary(load(b, q.get('id'), demo), parseFilter(q), { kills: q.get('kills') === '1', maxEvents: q.get('max') }) };
    },
    post(p, body) {
      if (p !== '/api/replay/delete') return;
      body = body && typeof body === 'object' ? body : {};
      if (typeof body.id === 'string' && body.id.startsWith('demo-')) throw fail('Demo replays are generated, there is nothing to delete.');
      const b = norm(body.build), id = checkId(body.id);
      if (ctx.gameRunning()) throw fail('Close the game first; replays are only deleted while it is not running.');
      const f = path.join(dirOf(b), id + '.json');
      if (!fs.existsSync(f)) throw fail('No such replay.');
      fs.unlinkSync(f);
      return { ok: true, id };
    },
  };
};
module.exports.internals = { sanitize, generateReplay, stats, summary, parseFilter, TYPES, ID_RE, DEMO_SEEDS };
