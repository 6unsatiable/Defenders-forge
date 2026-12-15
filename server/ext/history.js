'use strict';
// Save history & setup: snapshot timeline of the hero saves (both builds), diff and restore, a stat tracker,
// game-rules presets, whole-setup export/import, an offline update checker and the first-run setup wizard.
//
// Routes: GET/POST /api/history/*   Page: web/history.html
// Everything this module writes lives in <data>/history, except two things, both refused while the game runs:
//   * restoring a save (the current save is backed up first through SaveFile.backup, so Undo still works)
//   * installing the loader dll in the wizard (the dll that is replaced is copied to <data>/history/loader-backup first)
// Mod and package changes go through the existing mods / packages managers.
const fs = require('fs');
const path = require('path');
const http = require('http');
const safe = require('../safe');
const saveLib = require('../save');
const packInternals = require('../modpack').internals;

const BUILDS = ['32', '64'];
const WIN = { '32': 'Win32', '64': 'Win64' };
const fail = (m, extra) => Object.assign(new Error(m), extra);
const plain = o => !!o && typeof o === 'object' && !Array.isArray(o);
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/;
const MOD_NAME_RE = /^[A-Za-z0-9_-]{1,100}$/;
const PKG_ID_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const FORGE_KEYS = { SkipLauncher: 1, SkipIntro: 1, Bridge: 0 };
const DEFAULT_SETTINGS = { autoSnapshot: true, minIntervalMin: 10, keepAuto: 40 };
const LIMITS = { minIntervalMin: [1, 1440], keepAuto: [5, 500] };
const MAX_SAVE_BYTES = 2 * 1024 * 1024;

// ---- the game-rules catalogue (mirrors server/rules.js, which does not export it) ----
const RULES = [
  ['jump', 'Jump height', 'num'], ['dmg', 'Hero weapon damage', 'num'], ['loot', 'Loot quality', 'num'], ['ehp', 'Enemy health', 'num'],
  ['edmg', 'Enemy damage', 'num'], ['ecount', 'Enemy count', 'num'], ['thp', 'Defense health', 'num'], ['tdmg', 'Defense damage', 'num'],
  ['players', 'Players per game', 'int'], ['friendly', 'Friendly fire', 'bool'],
];
const RULE_IDS = new Set(RULES.map(r => r[0]));
function checkRule(id, v) {
  if (!RULE_IDS.has(id)) throw fail('Unknown rule: ' + String(id).slice(0, 30));
  v = String(v).trim();
  const kind = RULES.find(r => r[0] === id)[2];
  if (kind === 'bool' ? !/^(true|false)$/i.test(v) : kind === 'int' ? !/^[1-9]\d?$/.test(v) : !/^\d{1,6}(\.\d{1,4})?$/.test(v)) throw fail(`Invalid value for ${id}: ${v.slice(0, 20)}`);
  return kind === 'bool' ? v.toLowerCase() : v;
}
const BUILTIN_PRESETS = {
  Vanilla: { note: 'Everything at the normal game value.', values: { jump: '1', dmg: '1', loot: '1', ehp: '1', edmg: '1', ecount: '1', thp: '1', tdmg: '1', players: '4', friendly: 'false' } },
  Easy: { note: 'Stronger heroes and defenses, weaker and fewer enemies, better loot.', values: { dmg: '1.5', loot: '1.5', ehp: '0.7', edmg: '0.7', ecount: '0.8', thp: '1.3', tdmg: '1.3' } },
  Brutal: { note: 'Tougher, harder-hitting and more numerous enemies, weaker defenses, friendly fire on.', values: { ehp: '2', edmg: '1.5', ecount: '1.5', thp: '0.8', tdmg: '0.9', loot: '1.5', friendly: 'true' } },
};

module.exports = function createHistory(ctx) {
  const GAME = ctx.game, DATA = ctx.data, ROOT = ctx.root;
  const H = path.join(DATA, 'history');
  const SNAPS = path.join(H, 'snaps');
  const F = { timeline: path.join(H, 'timeline.json'), summaries: path.join(H, 'summaries.json'), notes: path.join(H, 'notes.json'),
    presets: path.join(H, 'presets.json'), settings: path.join(H, 'settings.json'), setup: path.join(H, 'setup.json') };
  const saves = ctx.saves;
  const backupsDir = saves.backups;
  const running = () => { try { return !!ctx.gameRunning(); } catch { return false; } };
  const needClosed = what => { if (running()) throw fail('Close Dungeon Defenders first. ' + what); };
  const mods = b => ctx.builds.modsFor(b), packs = b => ctx.builds.packsFor(b);
  const normBuild = b => { b = String(b ?? '32'); if (!BUILDS.includes(b)) throw fail('Unknown build; use 32 or 64.'); return b; };
  const liveSave = b => path.join(GAME, 'Binaries', WIN[b], 'DunDefHeroes.dun');
  const readJ = (f, d) => { try { return safe.readJson(f, d); } catch { return d; } };
  const writeJ = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); safe.write(f, JSON.stringify(v, null, 1)); };

  // ---- settings ----
  function getSettings() {
    const s = readJ(F.settings, {});
    return { ...DEFAULT_SETTINGS, ...(plain(s) ? Object.fromEntries(Object.entries(s).filter(([k]) => Object.hasOwn(DEFAULT_SETTINGS, k))) : {}) };
  }
  function setSettings(b) {
    if (!plain(b)) throw fail('Settings must be an object.');
    const cur = getSettings(), out = { ...cur };
    for (const [k, v] of Object.entries(b)) {
      if (!Object.hasOwn(DEFAULT_SETTINGS, k)) throw fail('Unknown setting: ' + k.slice(0, 30));
      if (typeof DEFAULT_SETTINGS[k] === 'boolean') { if (typeof v !== 'boolean') throw fail(k + ' must be on or off.'); out[k] = v; }
      else {
        const [lo, hi] = LIMITS[k];
        if (!Number.isInteger(v) || v < lo || v > hi) throw fail(`${k} must be a whole number from ${lo} to ${hi}.`);
        out[k] = v;
      }
    }
    writeJ(F.settings, out);
    return out;
  }

  // ---- summaries of a save file ----
  const powerOf = v => Array.isArray(v.StatModifiers) ? v.StatModifiers.reduce((a, x) => a + (x - 127), 0) : 0;
  const shortName = t => String(t || '').split('.').pop().replace(/^EquipmentTemplate_?|^Equipment_?/i, '');
  const itemName = v => (v.UserEquipmentName && String(v.UserEquipmentName).trim()) || shortName(v.EquipmentTemplate);
  const itemKey = v => [v.EquipmentTemplate, v.Level, v.MaxEquipmentLevel, powerOf(v), v.WeaponDamageBonus, v.UserEquipmentName || ''].join('|');
  const HERO_NUM = ['HeroLevel', 'HeroExperience', 'ManaPower', 'HeroHealthModifier', 'HeroSpeedModifier', 'HeroDamageModifier', 'HeroCastingModifier',
    'HeroAbilityOneModifier', 'HeroAbilityTwoModifier', 'HeroDefenseHealthModifier', 'HeroDefenseAttackRateModifier', 'HeroDefenseDamageModifier', 'HeroDefenseAreaOfEffectModifier'];

  function readSave(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 40 || buf.length > MAX_SAVE_BYTES) throw fail('That is not a hero save file.');
    const { raw } = saveLib.unpack(buf);
    return saveLib.parse(raw);
  }
  function summarize(buf) {
    const d = readSave(buf);
    const heroes = d.heroes.map(h => ({ name: String(h.values.HeroName), template: shortName(h.values.HeroTemplate), level: h.values.HeroLevel, exp: h.values.HeroExperience }));
    const kinds = { box: 0, equipped: 0, shop: 0 };
    let best = null;
    for (const it of d.items) {
      const k = it.group.kind; kinds[k] = (kinds[k] || 0) + 1;
      if (k === 'shop') continue;
      const p = powerOf(it.values);
      if (!best || p > best.power) best = { power: p, name: itemName(it.values), level: it.values.Level, max: it.values.MaxEquipmentLevel };
    }
    return { heroes, items: d.items.length - (kinds.shop || 0), box: kinds.box, equipped: kinds.equipped, best,
      totalLevels: heroes.reduce((a, h) => a + h.level, 0), maxLevel: heroes.reduce((a, h) => Math.max(a, h.level), 0), size: buf.length, hash: safe.hash(buf) };
  }

  // ---- diff of two saves, hero by hero ----
  const describeItem = v => `${itemName(v)} (level ${v.Level}${v.MaxEquipmentLevel ? '/' + v.MaxEquipmentLevel : ''}, power ${powerOf(v)})`;
  function multiset(list) {
    const m = new Map();
    for (const v of list) { const k = itemKey(v); (m.get(k) || m.set(k, { v, n: 0 }).get(k)).n++; }
    return m;
  }
  function multiDiff(a, b) {
    const A = multiset(a), B = multiset(b), added = [], removed = [];
    for (const [k, { v, n }] of B) { const d = n - (A.get(k)?.n || 0); if (d > 0) added.push({ text: describeItem(v), count: d, power: powerOf(v) }); }
    for (const [k, { v, n }] of A) { const d = n - (B.get(k)?.n || 0); if (d > 0) removed.push({ text: describeItem(v), count: d, power: powerOf(v) }); }
    const byPower = (x, y) => y.power - x.power;
    return { added: added.sort(byPower), removed: removed.sort(byPower) };
  }
  const heroKey = h => h.values.HeroName + '|' + shortName(h.values.HeroTemplate);
  function diffSaves(bufA, bufB) {
    const A = readSave(bufA), B = readSave(bufB);
    const used = new Set(), heroes = [];
    const equipOf = (d, i) => d.items.filter(it => it.group.kind === 'equipped' && it.group.hero === i).map(it => it.values);
    A.heroes.forEach((ha, ia) => {
      const ib = B.heroes.findIndex((hb, i) => !used.has(i) && heroKey(hb) === heroKey(ha));
      if (ib < 0) { heroes.push({ name: ha.values.HeroName, status: 'removed', level: ha.values.HeroLevel, changes: [] }); return; }
      used.add(ib);
      const hb = B.heroes[ib], changes = [];
      for (const f of HERO_NUM) if (ha.values[f] !== hb.values[f]) changes.push({ field: f, from: ha.values[f], to: hb.values[f] });
      const eq = multiDiff(equipOf(A, ia), equipOf(B, ib));
      heroes.push({ name: ha.values.HeroName, status: changes.length || eq.added.length || eq.removed.length ? 'changed' : 'same', level: hb.values.HeroLevel, changes, equipped: eq });
    });
    B.heroes.forEach((hb, i) => { if (!used.has(i)) heroes.push({ name: hb.values.HeroName, status: 'added', level: hb.values.HeroLevel, changes: [] }); });
    const boxA = A.items.filter(i => i.group.kind === 'box').map(i => i.values), boxB = B.items.filter(i => i.group.kind === 'box').map(i => i.values);
    const box = multiDiff(boxA, boxB);
    return { heroes, box, boxCount: [boxA.length, boxB.length], summary: { a: summarize(bufA), b: summarize(bufB) } };
  }

  // ---- timeline: backups made by the save editor + our own snapshots ----
  const readNotes = () => { const n = readJ(F.notes, {}); return plain(n) ? n : {}; };
  const readTimeline = () => { const t = readJ(F.timeline, []); return Array.isArray(t) ? t : []; };
  const summaryCache = () => { const s = readJ(F.summaries, {}); return plain(s) ? s : {}; };
  const stampMs = name => {
    let m = /^(\d{13})/.exec(name); if (m) return +m[1];
    m = /^manual-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)/.exec(name); if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
    return 0;
  };
  function backupLabel(name) {
    if (/^\d+$/.test(name)) return 'Backup before a save change';
    if (/-restored$/.test(name)) return 'Backup that was undone';
    if (/-before-undo$/.test(name)) return 'Before an undo';
    if (/-before-restore$/.test(name)) return 'Before a restore';
    if (/^manual-/.test(name)) return 'Manual copy: ' + name.replace(/^manual-\d{8}-\d{4}-?/, '').replace(/-/g, ' ');
    return name;
  }
  function listBackups() {
    const out = [];
    if (!fs.existsSync(backupsDir)) return out;
    for (const name of fs.readdirSync(backupsDir)) {
      if (name.endsWith('.partial') || !/^[A-Za-z0-9._-]+$/.test(name)) continue;
      const dir = path.join(backupsDir, name);
      let st; try { st = fs.statSync(dir); } catch { continue; }
      if (!st.isDirectory()) continue;
      const files = {};
      const list = readJ(path.join(dir, 'files.json'), null);
      if (Array.isArray(list)) {
        list.forEach((f, i) => {
          const m = typeof f === 'string' && /[\\/]Win(32|64)[\\/]DunDefHeroes\.dun$/i.exec(f);
          if (m && !/SteamData/i.test(f) && fs.existsSync(path.join(dir, String(i)))) files[m[1]] = path.join(dir, String(i));
        });
      } else if (fs.existsSync(path.join(dir, 'DunDefHeroes.dun'))) files[/win64|64/i.test(name) ? '64' : '32'] = path.join(dir, 'DunDefHeroes.dun');
      if (!Object.keys(files).length) continue;
      out.push({ id: 'b:' + name, kind: 'backup', ts: stampMs(name) || st.mtimeMs, label: backupLabel(name), files });
    }
    return out;
  }
  function snapFiles(id) {
    const files = {};
    for (const b of BUILDS) { const f = path.join(SNAPS, id, b + '.dun'); if (fs.existsSync(f)) files[b] = f; }
    return files;
  }
  function listSnapshots() {
    return readTimeline().filter(e => plain(e) && /^s-\d+$/.test(e.id)).map(e => ({ ...e, kind: e.kind === 'auto' ? 'auto' : 'manual', label: e.kind === 'auto' ? 'Automatic snapshot' : 'Snapshot', files: snapFiles(e.id) })).filter(e => Object.keys(e.files).length);
  }
  const entryOf = id => {
    if (id === 'current') {
      const files = {}; for (const b of BUILDS) if (fs.existsSync(liveSave(b))) files[b] = liveSave(b);
      return { id, kind: 'current', ts: Date.now(), label: 'Your save right now', files };
    }
    const e = [...listSnapshots(), ...listBackups()].find(x => x.id === id);
    if (!e) throw fail('No such snapshot.');
    return e;
  };
  function summaryFor(entry, b) {
    const f = entry.files[b]; if (!f) return null;
    if (entry.kind === 'current') { try { return summarize(fs.readFileSync(f)); } catch (e) { return { error: e.message }; } }
    const cache = summaryCache(), key = entry.id + ':' + b;
    if (cache[key]) return cache[key];
    let s; try { s = summarize(fs.readFileSync(f)); } catch (e) { s = { error: e.message }; }
    if (!s.error) { cache[key] = s; try { writeJ(F.summaries, cache); } catch { /* cache only */ } }
    return s;
  }
  function timeline() {
    maybeAuto();
    const notes = readNotes(), snaps = listSnapshots();
    const entries = [...snaps, ...listBackups()].map(e => ({
      id: e.id, kind: e.kind, ts: e.ts, label: e.label, note: e.note || notes[e.id] || '', builds: Object.keys(e.files),
      summary: Object.fromEntries(Object.keys(e.files).map(b => [b, summaryFor(e, b)])),
    })).sort((a, b) => b.ts - a.ts);
    const cur = entryOf('current');
    return { entries, current: { builds: Object.keys(cur.files), summary: Object.fromEntries(Object.keys(cur.files).map(b => [b, summaryFor(cur, b)])) }, settings: getSettings(), defaults: DEFAULT_SETTINGS, limits: LIMITS, running: running() };
  }

  let lastAuto = 0;
  function takeSnapshot(note, kind) {
    const files = {};
    for (const b of BUILDS) {
      if (!fs.existsSync(liveSave(b))) continue;
      const buf = fs.readFileSync(liveSave(b));
      try { summarize(buf); } catch { continue; } // a save being written right now fails its checksum; skip it
      files[b] = buf;
    }
    if (!Object.keys(files).length) throw fail('No readable save file was found to snapshot.');
    const tl = readTimeline();
    let id = 's-' + Date.now();
    for (let n = 1; tl.some(e => e.id === id) || fs.existsSync(path.join(SNAPS, id)); n++) id = 's-' + (Date.now() + n);
    const dir = path.join(SNAPS, id);
    fs.mkdirSync(dir, { recursive: true });
    const hashes = {};
    for (const [b, buf] of Object.entries(files)) { safe.write(path.join(dir, b + '.dun'), buf); hashes[b] = safe.hash(buf); }
    tl.push({ id, ts: Date.now(), kind, note: String(note || '').slice(0, 200), hashes });
    // keep only the newest automatic snapshots
    const keep = getSettings().keepAuto, autos = tl.filter(e => e.kind === 'auto').sort((a, b) => a.ts - b.ts);
    for (const old of autos.slice(0, Math.max(0, autos.length - keep))) {
      tl.splice(tl.indexOf(old), 1);
      fs.rmSync(path.join(SNAPS, old.id), { recursive: true, force: true });
    }
    writeJ(F.timeline, tl);
    lastAuto = Date.now();
    return { id, builds: Object.keys(files) };
  }
  function maybeAuto() {
    const s = getSettings();
    if (!s.autoSnapshot) return null;
    const tl = readTimeline().filter(e => e.hashes).sort((a, b) => b.ts - a.ts);
    const last = tl[0];
    const changed = BUILDS.some(b => {
      if (!fs.existsSync(liveSave(b))) return false;
      let h; try { h = safe.hash(fs.readFileSync(liveSave(b))); } catch { return false; }
      return !last || last.hashes[b] !== h;
    });
    if (!changed || (last && Date.now() - last.ts < s.minIntervalMin * 60000)) return null;
    try { return takeSnapshot('', 'auto'); } catch { return null; }
  }

  function setNote(b) {
    const id = String(b.id || '');
    const e = entryOf(id);
    if (e.kind === 'current') throw fail('Pick a snapshot.');
    const note = String(b.note || '').slice(0, 200);
    if (e.kind === 'manual' || e.kind === 'auto') {
      const tl = readTimeline(); const x = tl.find(t => t.id === id); if (x) x.note = note; writeJ(F.timeline, tl);
    } else { const n = readNotes(); if (note) n[id] = note; else delete n[id]; writeJ(F.notes, n); }
    return { id, note };
  }
  function deleteSnapshot(b) {
    const id = String(b.id || '');
    if (!/^s-\d+$/.test(id)) throw fail('Only snapshots made here can be deleted. Save-editor backups are kept.');
    const tl = readTimeline(), i = tl.findIndex(e => e.id === id);
    if (i < 0) throw fail('No such snapshot.');
    tl.splice(i, 1); writeJ(F.timeline, tl);
    fs.rmSync(path.join(SNAPS, id), { recursive: true, force: true });
    return { id };
  }

  // Writes save bytes to a build's save files (backing up what is there first).
  function writeSave(b, buf) {
    summarize(buf); // refuses damaged files
    const file = liveSave(b);
    const copies = saves.copies(file);
    for (const c of copies) if (!ctxInside(c)) throw fail('Refusing to write outside the game folder.');
    return { file, copies: copies.length ? copies : [] };
  }
  const ctxInside = f => { const r = path.relative(GAME, path.resolve(f)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  function applySaves(items, noteText) {
    // items: [{build, buf}]
    const plan = items.map(({ build, buf }) => ({ build, buf, ...writeSave(build, buf) }));
    const all = [...new Set(plan.flatMap(p => p.copies))];
    let backup = null;
    if (all.length) { saves.backup(all, String(Date.now())); backup = saves.list().at(-1); if (backup && noteText) { const n = readNotes(); n['b:' + backup] = noteText; writeJ(F.notes, n); } }
    for (const p of plan) {
      const targets = p.copies.length ? p.copies : [p.file];
      fs.mkdirSync(path.dirname(p.file), { recursive: true });
      for (const t of targets) safe.write(t, p.buf);
    }
    return { builds: plan.map(p => p.build), backup };
  }
  function restore(b) {
    needClosed('The game would overwrite the restored save.');
    const e = entryOf(String(b.id || ''));
    if (e.kind === 'current') throw fail('That is your current save.');
    const want = Array.isArray(b.builds) && b.builds.length ? b.builds.map(normBuild) : Object.keys(e.files);
    const items = want.map(x => { if (!e.files[x]) throw fail(`That snapshot has no ${x}-bit save.`); return { build: x, buf: fs.readFileSync(e.files[x]) }; });
    const r = applySaves(items, 'Before restoring ' + e.label + ' (' + new Date(e.ts).toLocaleString() + ')');
    return { restored: r.builds, backup: r.backup };
  }

  // ---- stats ----
  function stats(b) {
    b = normBuild(b);
    const entries = [...listSnapshots(), ...listBackups()].filter(e => e.files[b]).sort((x, y) => x.ts - y.ts);
    const points = [];
    for (const e of entries) {
      const s = summaryFor(e, b);
      if (!s || s.error) continue;
      points.push({ id: e.id, ts: e.ts, label: e.label, totalLevels: s.totalLevels, maxLevel: s.maxLevel, items: s.items, bestPower: s.best ? s.best.power : 0, best: s.best ? s.best.name : '',
        heroes: Object.fromEntries(s.heroes.map(h => [h.name, h.level])) });
    }
    const cur = entryOf('current');
    if (cur.files[b]) { const s = summaryFor(cur, b); if (s && !s.error) points.push({ id: 'current', ts: Date.now(), label: 'Now', totalLevels: s.totalLevels, maxLevel: s.maxLevel, items: s.items, bestPower: s.best ? s.best.power : 0, best: s.best ? s.best.name : '', heroes: Object.fromEntries(s.heroes.map(h => [h.name, h.level])) }); }
    return { build: b, points };
  }

  // ---- rule presets ----
  function userPresets() {
    const p = readJ(F.presets, {}); const out = Object.create(null);
    if (plain(p)) for (const [n, v] of Object.entries(p)) if (NAME_RE.test(n) && plain(v) && plain(v.values)) out[n] = { note: String(v.note || '').slice(0, 120), values: v.values };
    return out;
  }
  function cleanValues(values) {
    if (!plain(values)) throw fail('Preset values must be an object.');
    const out = {};
    for (const [id, v] of Object.entries(values)) if (RULE_IDS.has(id)) out[id] = checkRule(id, v); else throw fail('Unknown rule: ' + id.slice(0, 30));
    if (!Object.keys(out).length) throw fail('A preset needs at least one setting.');
    return out;
  }
  const checkPresetName = n => { if (typeof n !== 'string' || !NAME_RE.test(n) || /^(__proto__|constructor|prototype)$/i.test(n)) throw fail('Preset names use letters, digits, spaces, - _ . (up to 40).'); return n; };
  function loopback(method, p, body) {
    return new Promise((res, rej) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = http.request({ host: '127.0.0.1', port: ctx.port, path: p, method, headers: { Host: 'localhost:' + ctx.port, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) }, timeout: 8000 }, r => {
        let s = ''; r.setEncoding('utf8'); r.on('data', c => s += c);
        r.on('end', () => { let j = {}; try { j = JSON.parse(s || '{}'); } catch { /* not json */ } r.statusCode < 300 ? res(j) : rej(fail(j.error || 'HTTP ' + r.statusCode)); });
      });
      req.on('error', rej); req.on('timeout', () => { req.destroy(); rej(fail('The rules service did not answer.')); });
      if (data) req.write(data); req.end();
    });
  }
  async function currentRules() {
    let list = []; try { list = await loopback('GET', '/api/rules'); } catch { /* server not listening (tests) */ }
    const wanted = readJ(path.join(DATA, 'rules.json'), {}).values || {};
    return { list: Array.isArray(list) ? list : [], wanted: plain(wanted) ? wanted : {} };
  }
  async function presetList() {
    const user = userPresets();
    const cur = await currentRules();
    const presets = [
      ...Object.entries(BUILTIN_PRESETS).map(([name, p]) => ({ name, builtin: true, note: p.note, values: p.values })),
      ...Object.entries(user).map(([name, p]) => ({ name, builtin: false, note: p.note, values: p.values })),
    ];
    const live = Object.fromEntries(cur.list.map(r => [r.id, r.value]));
    for (const id of Object.keys(cur.wanted)) live[id] ??= cur.wanted[id];
    return { rules: RULES.map(([id, label, kind]) => ({ id, label, kind, current: live[id] ?? null, shown: cur.list.some(r => r.id === id), dead: cur.list.find(r => r.id === id)?.dead ?? true })), presets, wanted: cur.wanted, running: running() };
  }
  async function presetApply(b) {
    needClosed('');
    const list = await presetList(), p = list.presets.find(x => x.name === b.name);
    if (!p) throw fail('No such preset.');
    const applied = [], noEffect = [], failed = [];
    for (const id of RULE_IDS) {
      const v = p.values[id] ?? null;
      try { await loopback('POST', '/api/rules', { id, value: v }); if (v !== null) applied.push(id); }
      catch (e) { if (/no effect/i.test(e.message)) noEffect.push(id); else failed.push({ id, error: e.message }); }
    }
    return { name: p.name, applied, noEffect, failed };
  }
  function presetSave(b) {
    const name = checkPresetName(b.name);
    if (Object.hasOwn(BUILTIN_PRESETS, name)) throw fail('That name belongs to a built-in preset. Choose another name.');
    const user = userPresets(), values = cleanValues(b.values);
    if (name in user && b.overwrite !== true) throw fail('A preset called ' + name + ' already exists.', { overridable: 'overwrite' });
    if (Object.keys(user).length >= 100 && !(name in user)) throw fail('That is a lot of presets; delete some first.');
    user[name] = { note: String(b.note || '').slice(0, 120), values };
    writeJ(F.presets, { ...user });
    return { name };
  }
  function presetDelete(b) {
    const name = checkPresetName(b.name);
    if (Object.hasOwn(BUILTIN_PRESETS, name)) throw fail('Built-in presets cannot be deleted.');
    const user = userPresets();
    if (!(name in user)) throw fail('No such preset.');
    delete user[name]; writeJ(F.presets, { ...user });
    return { name };
  }
  function presetImport(b) {
    const d = b.data;
    if (!plain(d) || d.format !== 'forge-rules-preset' || !plain(d.presets)) throw fail('That is not a rules preset file.');
    const user = userPresets(), added = [], skipped = [];
    for (const [n, p] of Object.entries(d.presets)) {
      checkPresetName(n);
      if (!plain(p)) throw fail('Bad preset ' + n);
      const values = cleanValues(p.values);
      if (Object.hasOwn(BUILTIN_PRESETS, n) || (n in user && b.overwrite !== true)) { skipped.push(n); continue; }
      user[n] = { note: String(p.note || '').slice(0, 120), values }; added.push(n);
    }
    writeJ(F.presets, { ...user });
    return { added, skipped };
  }
  function presetExport(names) {
    const all = { ...BUILTIN_PRESETS, ...userPresets() };
    const pick = names && names.length ? names : Object.keys(userPresets());
    const presets = {};
    for (const n of pick) if (Object.hasOwn(all, n)) presets[n] = { note: all[n].note || '', values: all[n].values };
    return { format: 'forge-rules-preset', version: 1, presets };
  }

  // ---- packages: installed vs available (offline) ----
  const cmpVer = packInternals.cmpVer;
  const manifestCache = new Map();
  function readManifest(file) {
    const st = fs.statSync(file), key = st.mtimeMs + ':' + st.size, hit = manifestCache.get(file);
    if (hit && hit.key === key) return hit.m;
    let m = null;
    try {
      if (st.size <= 3 * 1024 * 1024) {
        const e = packInternals.zipRead(fs.readFileSync(file)).find(x => x.name === 'mod.json');
        const j = e && JSON.parse(e.data.toString('utf8'));
        if (j && PKG_ID_RE.test(j.id || '') && VER_RE.test(j.version || '')) m = { id: j.id, name: String(j.name || j.id).slice(0, 80), version: j.version, description: String(j.description || '').slice(0, 200) };
      }
    } catch { m = null; }
    manifestCache.set(file, { key, m });
    return m;
  }
  function availablePackages() {
    const out = [];
    const scan = (dir, source) => {
      if (!fs.existsSync(dir)) return;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!ent.isFile() || !/^[A-Za-z0-9._ -]+\.forgemod$/i.test(ent.name)) continue;
        const f = path.join(dir, ent.name), m = readManifest(f);
        if (m) out.push({ ...m, source, file: ent.name, installable: true });
      }
    };
    scan(path.join(ROOT, 'packages'), 'packages');
    const W = path.join(DATA, 'workshop');
    scan(W, 'workshop'); scan(path.join(W, 'packages'), 'workshop');
    // index entries without a local file are only listed
    for (const name of ['index.json', 'workshop.json']) {
      const idx = readJ(path.join(W, name), null);
      const arr = Array.isArray(idx) ? idx : idx && Array.isArray(idx.packages) ? idx.packages : idx && plain(idx.packages) ? Object.entries(idx.packages).map(([id, v]) => ({ id, ...(plain(v) ? v : { version: v }) })) : idx && plain(idx) ? Object.entries(idx).map(([id, v]) => ({ id, ...(plain(v) ? v : { version: v }) })) : [];
      for (const e of arr) {
        if (!plain(e) || !PKG_ID_RE.test(String(e.id || '')) || !VER_RE.test(String(e.version || ''))) continue;
        if (out.some(o => o.id === e.id && o.version === String(e.version))) continue;
        out.push({ id: e.id, name: String(e.name || e.id).slice(0, 80), version: String(e.version), description: String(e.description || '').slice(0, 200), source: 'workshop index', file: null, installable: false });
      }
    }
    return out;
  }
  function updates() {
    const avail = availablePackages(), rows = [];
    for (const b of BUILDS) {
      let installed = []; try { installed = packs(b).list().packages; } catch { /* no folder yet */ }
      for (const p of installed) {
        const cands = avail.filter(a => a.id === p.id).sort((x, y) => cmpVer(y.version, x.version));
        const best = cands[0], newer = best && cmpVer(best.version, p.version) > 0;
        rows.push({ build: b, id: p.id, name: p.name, installed: p.version, latest: best ? best.version : null, status: !best ? 'unknown' : newer ? 'update' : 'current',
          candidate: newer ? { source: best.source, file: best.file, installable: best.installable, version: best.version } : null });
      }
    }
    const installedIds = new Set(rows.map(r => r.id));
    const newest = avail.filter(a => !avail.some(o => o.id === a.id && (cmpVer(o.version, a.version) > 0 || (cmpVer(o.version, a.version) === 0 && o.installable && !a.installable))));
    const notInstalled = newest.filter(a => !installedIds.has(a.id) || BUILDS.some(b => !rows.some(r => r.id === a.id && r.build === b)))
      .map(a => ({ ...a, missingIn: BUILDS.filter(b => !rows.some(r => r.id === a.id && r.build === b)) })).filter(a => a.missingIn.length);
    return { rows, available: notInstalled, scanned: avail.length, running: running() };
  }
  function packageBytes(source, file, id) {
    if (typeof file !== 'string' || !/^[A-Za-z0-9._ -]+\.forgemod$/i.test(file)) throw fail('Bad package file name.');
    const dirs = source === 'packages' ? [path.join(ROOT, 'packages')] : source === 'workshop' ? [path.join(DATA, 'workshop'), path.join(DATA, 'workshop', 'packages')] : [];
    for (const d of dirs) {
      const f = path.join(d, file);
      if (fs.existsSync(f) && fs.statSync(f).isFile()) {
        const m = readManifest(f);
        if (!m || m.id !== id) throw fail('That file is not the package ' + id + '.');
        return fs.readFileSync(f);
      }
    }
    throw fail('That package file is not available.');
  }
  function updateInstall(b) {
    needClosed('');
    const build = normBuild(b.build);
    if (!PKG_ID_RE.test(String(b.id || ''))) throw fail('Bad package id.');
    const buf = packageBytes(b.source, b.file, b.id);
    const r = packs(build).install({ data: buf.toString('base64'), acceptRisk: b.acceptRisk === true, acceptConflicts: b.acceptConflicts === true, overwrite: b.overwrite === true, acceptDowngrade: false });
    return { build, ...r };
  }

  // ---- whole-setup export / import ----
  function exportSetup(opt) {
    const out = { format: 'forge-setup', version: 1, created: new Date().toISOString(), presets: {}, builds: {} };
    for (const [n, p] of Object.entries(userPresets())) out.presets[n] = { note: p.note, values: p.values };
    for (const b of BUILDS) {
      const m = mods(b); let l; try { l = m.list(); } catch { l = { mods: [], game: { settings: {} } }; }
      let installed = []; try { installed = packs(b).list().packages; } catch { /* none */ }
      out.builds[b] = {
        mods: Object.fromEntries(l.mods.filter(x => x.manageable).map(x => [x.name, x.enabled])),
        forge: Object.fromEntries(Object.keys(FORGE_KEYS).map(k => [k, l.game.settings?.[k] ?? FORGE_KEYS[k]])),
        packages: installed.map(p => ({ id: p.id, name: p.name, version: p.version })),
      };
    }
    if (opt.saves) {
      out.saves = {};
      for (const b of BUILDS) if (fs.existsSync(liveSave(b))) { const buf = fs.readFileSync(liveSave(b)); try { summarize(buf); out.saves[b] = buf.toString('base64'); } catch { /* damaged */ } }
    }
    return out;
  }
  function checkBundle(d) {
    if (!plain(d) || d.format !== 'forge-setup' || d.version !== 1) throw fail('That is not a Defender\'s Forge setup file.');
    const clean = { presets: {}, builds: {}, saves: {} };
    if (d.presets !== undefined) {
      if (!plain(d.presets)) throw fail('Bad presets section.');
      for (const [n, p] of Object.entries(d.presets)) { checkPresetName(n); if (!plain(p)) throw fail('Bad preset ' + n); clean.presets[n] = { note: String(p.note || '').slice(0, 120), values: cleanValues(p.values) }; }
    }
    if (d.builds !== undefined) {
      if (!plain(d.builds)) throw fail('Bad builds section.');
      for (const [b, x] of Object.entries(d.builds)) {
        if (!BUILDS.includes(b) || !plain(x)) throw fail('Bad build entry.');
        const c = { mods: {}, forge: {}, packages: [] };
        if (plain(x.mods)) for (const [n, v] of Object.entries(x.mods)) { if (!MOD_NAME_RE.test(n) || typeof v !== 'boolean') throw fail('Bad mod entry ' + n.slice(0, 30)); c.mods[n] = v; }
        if (plain(x.forge)) for (const [k, v] of Object.entries(x.forge)) { if (!Object.hasOwn(FORGE_KEYS, k) || (v !== 0 && v !== 1)) throw fail('Bad setting ' + k.slice(0, 30)); c.forge[k] = v; }
        if (Array.isArray(x.packages)) for (const p of x.packages.slice(0, 200)) { if (!plain(p) || !PKG_ID_RE.test(String(p.id)) || !VER_RE.test(String(p.version))) throw fail('Bad package entry.'); c.packages.push({ id: p.id, name: String(p.name || p.id).slice(0, 80), version: p.version }); }
        clean.builds[b] = c;
      }
    }
    if (d.saves !== undefined) {
      if (!plain(d.saves)) throw fail('Bad saves section.');
      for (const [b, s] of Object.entries(d.saves)) {
        if (!BUILDS.includes(b) || typeof s !== 'string') throw fail('Bad save entry.');
        const buf = Buffer.from(s, 'base64'); summarize(buf); clean.saves[b] = buf; // throws when damaged
      }
    }
    return clean;
  }
  function previewSetup(b) {
    const c = checkBundle(b.bundle), avail = availablePackages();
    const user = userPresets();
    const out = { presets: [], builds: {}, saves: {} };
    for (const [n, p] of Object.entries(c.presets)) out.presets.push({ name: n, status: Object.hasOwn(BUILTIN_PRESETS, n) ? 'builtin' : !(n in user) ? 'new' : JSON.stringify(user[n].values) === JSON.stringify(p.values) ? 'same' : 'differs' });
    for (const [bd, x] of Object.entries(c.builds)) {
      const l = mods(bd).list(), have = new Map(l.mods.map(m => [m.name, m.enabled]));
      let instPk = []; try { instPk = packs(bd).list().packages; } catch { /* none */ }
      out.builds[bd] = {
        mods: Object.entries(x.mods).map(([n, v]) => ({ name: n, wanted: v, now: have.has(n) ? have.get(n) : null, status: !have.has(n) ? 'missing' : have.get(n) === v ? 'same' : 'change' })),
        forge: Object.entries(x.forge).map(([k, v]) => ({ key: k, wanted: v, now: l.game.settings?.[k] ?? FORGE_KEYS[k], status: (l.game.settings?.[k] ?? FORGE_KEYS[k]) === v ? 'same' : 'change' })),
        packages: x.packages.map(p => {
          const have2 = instPk.find(i => i.id === p.id), a = avail.filter(z => z.id === p.id && z.installable).sort((s, t) => cmpVer(t.version, s.version))[0];
          return { id: p.id, version: p.version, status: have2 && cmpVer(have2.version, p.version) >= 0 ? 'same' : a && cmpVer(a.version, p.version) >= 0 ? 'installable' : 'unavailable', installed: have2 ? have2.version : null };
        }),
      };
    }
    for (const [bd, buf] of Object.entries(c.saves)) out.saves[bd] = { summary: summarize(buf), now: fs.existsSync(liveSave(bd)) ? (() => { try { return summarize(fs.readFileSync(liveSave(bd))); } catch { return null; } })() : null };
    return out;
  }
  async function importSetup(b) {
    needClosed('');
    const c = checkBundle(b.bundle), parts = plain(b.parts) ? b.parts : {}, done = { presets: [], mods: 0, settings: 0, packages: [], saves: [], skipped: [] };
    if (parts.saves && Object.keys(c.saves).length) {
      const r = applySaves(Object.entries(c.saves).map(([build, buf]) => ({ build, buf })), 'Before importing a setup file');
      done.saves = r.builds;
    }
    if (parts.presets) {
      const user = userPresets();
      for (const [n, p] of Object.entries(c.presets)) {
        if (Object.hasOwn(BUILTIN_PRESETS, n)) { done.skipped.push('preset ' + n + ' (built-in name)'); continue; }
        if (n in user && b.overwritePresets !== true && JSON.stringify(user[n].values) !== JSON.stringify(p.values)) { done.skipped.push('preset ' + n + ' (already exists)'); continue; }
        user[n] = p; done.presets.push(n);
      }
      writeJ(F.presets, { ...user });
    }
    for (const [bd, x] of Object.entries(c.builds)) {
      if (parts.packages) {
        const avail = availablePackages();
        let instPk = []; try { instPk = packs(bd).list().packages; } catch { /* none */ }
        for (const p of x.packages) {
          const have = instPk.find(i => i.id === p.id);
          if (have && cmpVer(have.version, p.version) >= 0) continue;
          const a = avail.filter(z => z.id === p.id && z.installable && cmpVer(z.version, p.version) >= 0).sort((s, t) => cmpVer(t.version, s.version))[0];
          if (!a) { done.skipped.push(`package ${p.id} ${p.version} (${bd}-bit): not available offline`); continue; }
          try { packs(bd).install({ data: packageBytes(a.source, a.file, a.id).toString('base64') }); done.packages.push(`${p.id} ${a.version} (${bd}-bit)`); }
          catch (e) { done.skipped.push(`package ${p.id} (${bd}-bit): ${e.message}`); }
        }
      }
      if (parts.mods) {
        const have = new Map(mods(bd).list().mods.map(m => [m.name, m.enabled]));
        for (const [n, v] of Object.entries(x.mods)) {
          if (!have.has(n)) { done.skipped.push(`mod ${n} (${bd}-bit): not installed`); continue; }
          if (have.get(n) !== v) { mods(bd).toggle({ name: n, enabled: v }); done.mods++; }
        }
      }
      if (parts.settings) for (const [k, v] of Object.entries(x.forge)) { mods(bd).setting({ key: k, value: v }); done.settings++; }
    }
    return done;
  }

  // ---- first run wizard & health ----
  const sha = f => { try { return safe.hash(fs.readFileSync(f)); } catch { return null; } };
  const bundledLoader = b => { const f = b === '64' ? 'dinput8_x64.dll' : 'dinput8.dll'; const a = path.join(ROOT, 'loader', 'build', f), p = path.join(ROOT, 'loader', 'prebuilt', f), c = path.join(ROOT, 'loader', f); return fs.existsSync(a) ? a : fs.existsSync(p) ? p : fs.existsSync(c) ? c : a; }; // source tree: loader/build, else loader/prebuilt; packed exe: loader/
  function buildState(b) {
    const dir = path.join(GAME, 'Binaries', WIN[b]), m = mods(b);
    const exe = fs.existsSync(path.join(dir, 'DunDefGame.exe'));
    const dll = path.join(dir, 'dinput8.dll'), bundled = bundledLoader(b);
    const has = fs.existsSync(dll), bundledHas = fs.existsSync(bundled);
    let loader = 'missing';
    if (has) { const a = sha(dll), z = bundledHas ? sha(bundled) : null; loader = !bundledHas ? 'installed' : a === z ? 'current' : fs.statSync(bundled).mtimeMs > fs.statSync(dll).mtimeMs ? 'older' : 'different'; }
    let info = null, list = null; try { list = m.list(); info = list.game; } catch { /* no forge folder */ }
    let installedPk = []; try { installedPk = packs(b).list().packages; } catch { /* none */ }
    const starter = availablePackages().filter(a => /^forge-starter/.test(a.id) && a.installable).sort((x, y) => cmpVer(y.version, x.version))[0] || null;
    const failed = list ? list.mods.filter(x => x.status.state === 'failed').map(x => x.name) : [];
    return {
      build: b, exe, loader, loaderDll: has ? { size: fs.statSync(dll).size, modified: fs.statSync(dll).mtimeMs } : null, bundledLoader: bundledHas, loaderCanInstall: exe && bundledHas && !running(),
      forgeFolder: !!info?.forgeFolder, iniExists: !!info?.iniExists, settings: info?.settings || null, mods: list ? list.mods.length : 0, failedMods: failed,
      save: fs.existsSync(liveSave(b)), packages: installedPk.map(p => ({ id: p.id, version: p.version })),
      starter: starter ? { id: starter.id, version: starter.version, file: starter.file, installed: installedPk.some(p => p.id === starter.id) } : null,
    };
  }
  function health() {
    const builds = Object.fromEntries(BUILDS.map(b => [b, buildState(b)]));
    const c = []; // {id,label,status:ok|warn|bad,detail,fix?}
    const add = (id, label, status, detail, fix) => c.push({ id, label, status, detail, fix });
    const cooked = path.join(GAME, 'UDKGame', 'CookedPCConsole');
    add('game', 'Game folder found', fs.existsSync(path.join(GAME, 'UDKGame')) ? 'ok' : 'bad', GAME);
    add('upk', 'Game data present', fs.existsSync(cooked) ? 'ok' : 'bad', fs.existsSync(cooked) ? 'UDKGame\\CookedPCConsole' : 'CookedPCConsole is missing');
    add('exes', 'Game builds', BUILDS.some(b => builds[b].exe) ? 'ok' : 'bad', BUILDS.filter(b => builds[b].exe).map(b => b + '-bit').join(' and ') || 'No DunDefGame.exe found in Binaries\\Win32 or Win64');
    for (const b of BUILDS) {
      const s = builds[b]; if (!s.exe) continue;
      add('loader' + b, `${b}-bit loader`, s.loader === 'missing' ? 'bad' : s.loader === 'current' || s.loader === 'installed' ? 'ok' : 'warn',
        s.loader === 'missing' ? 'Not installed (dinput8.dll)' : s.loader === 'current' ? 'Installed, matches the bundled build' : s.loader === 'installed' ? 'Installed' : s.loader === 'older' ? 'Installed, but the bundled build is newer' : 'Installed, differs from the bundled build', s.loaderCanInstall ? { action: 'loader', build: b } : undefined);
      add('forge' + b, `${b}-bit mods folder and forge.ini`, s.forgeFolder && s.iniExists ? 'ok' : 'warn', s.forgeFolder ? (s.iniExists ? `${s.mods} mod(s)` : 'forge.ini does not exist yet; it is created when you change a switch') : 'ForgeMods folder not created yet');
      if (s.settings) add('bridge' + b, `${b}-bit test bridge off`, s.settings.Bridge === 0 ? 'ok' : 'warn', s.settings.Bridge === 0 ? 'Bridge=0' : 'Bridge=1 lets test scripts run; keep it off unless you are testing', { action: 'defaults', build: b });
      add('starter' + b, `${b}-bit starter package`, !s.starter ? 'warn' : s.starter.installed ? 'ok' : 'warn', !s.starter ? 'No starter package found in packages\\' : s.starter.installed ? s.starter.id + ' installed' : s.starter.id + ' ' + s.starter.version + ' is available', s.starter && !s.starter.installed ? { action: 'starter', build: b } : undefined);
      if (s.failedMods.length) add('failed' + b, `${b}-bit mods that failed to load`, 'bad', s.failedMods.join(', '));
      add('save' + b, `${b}-bit hero save`, s.save ? 'ok' : 'warn', s.save ? 'DunDefHeroes.dun found' : 'No save yet; start the game once and create a hero');
    }
    let writable = true; try { fs.mkdirSync(H, { recursive: true }); fs.accessSync(H, fs.constants.W_OK); } catch { writable = false; }
    add('data', 'Tool data folder writable', writable ? 'ok' : 'bad', DATA);
    add('running', 'Game not running', running() ? 'warn' : 'ok', running() ? 'Close the game before installing or restoring' : 'Safe to change files');
    return { checks: c, builds };
  }
  const setupFlag = () => { const s = readJ(F.setup, {}); return { done: !!(plain(s) && s.done), at: plain(s) ? s.at || null : null }; };
  function wizardLoader(b) {
    needClosed('');
    const build = normBuild(b.build), dir = path.join(GAME, 'Binaries', WIN[build]), src = bundledLoader(build), dll = path.join(dir, 'dinput8.dll');
    if (!fs.existsSync(path.join(dir, 'DunDefGame.exe'))) throw fail(`There is no ${build}-bit game here.`);
    if (!fs.existsSync(src)) throw fail('The bundled loader build was not found in loader\\build or loader\\prebuilt.');
    if (fs.existsSync(dll)) {
      if (sha(dll) === sha(src)) return { build, action: 'already current' };
      if (b.replace !== true) throw fail('A different dinput8.dll is already installed.', { overridable: 'replace' });
      const keep = path.join(H, 'loader-backup'); fs.mkdirSync(keep, { recursive: true });
      safe.copy(dll, path.join(keep, `${WIN[build]}-${Date.now()}-dinput8.dll`));
    }
    safe.copy(src, dll);
    return { build, action: 'installed' };
  }
  function wizardStarter(b) {
    needClosed('');
    const build = normBuild(b.build), s = buildState(build).starter;
    if (!s) throw fail('No starter package was found in the packages folder.');
    return { build, ...packs(build).install({ data: packageBytes('packages', s.file, s.id).toString('base64'), acceptRisk: b.acceptRisk === true, overwrite: b.overwrite === true, acceptConflicts: b.acceptConflicts === true }) };
  }
  function wizardDefaults(b) {
    needClosed('');
    const build = normBuild(b.build), keys = Array.isArray(b.keys) && b.keys.length ? b.keys : Object.keys(FORGE_KEYS), set = [];
    for (const k of keys) { if (typeof k !== 'string' || !Object.hasOwn(FORGE_KEYS, k)) throw fail('Unknown setting.'); mods(build).setting({ key: k, value: FORGE_KEYS[k] }); set.push(k); }
    return { build, set };
  }

  // ---- first-run hook: the main page gets a small script that offers the wizard once ----
  let indexCache = null;
  function indexWithFirstRun() {
    const f = path.join(ROOT, 'web', 'index.html');
    const html = fs.readFileSync(f, 'utf8');
    if (indexCache && indexCache.src === html) return indexCache.out;
    const out = html.includes('history-first-run.js') ? html : html.replace('</body>', '<script src="history-first-run.js"></script>\n</body>');
    indexCache = { src: html, out };
    return out;
  }

  // ---- routes ----
  const q1 = (q, k) => q.get(k) ?? '';
  if (!ctx.noTimers) { const t = setInterval(() => { try { maybeAuto(); } catch { /* try again later */ } }, 60000); t.unref?.(); }

  return {
    async get(p, q) {
      if (p === '/' && !setupFlag().done && fs.existsSync(path.join(ROOT, 'web', 'index.html'))) return { __raw: true, body: indexWithFirstRun(), type: 'text/html; charset=utf-8' };
      if (!p.startsWith('/api/history/')) return;
      if (p === '/api/history/timeline') return timeline();
      if (p === '/api/history/diff') {
        const b = normBuild(q1(q, 'build')), A = entryOf(q1(q, 'a')), B = entryOf(q1(q, 'b'));
        if (!A.files[b] || !B.files[b]) throw fail(`Both snapshots need a ${b}-bit save to compare.`);
        return { build: b, a: { id: A.id, label: A.label, ts: A.ts }, b: { id: B.id, label: B.label, ts: B.ts }, ...diffSaves(fs.readFileSync(A.files[b]), fs.readFileSync(B.files[b])) };
      }
      if (p === '/api/history/stats') return stats(q1(q, 'build'));
      if (p === '/api/history/settings') return { settings: getSettings(), defaults: DEFAULT_SETTINGS, limits: LIMITS };
      if (p === '/api/history/presets') return presetList();
      if (p === '/api/history/presets/export') return presetExport(q1(q, 'names') ? q1(q, 'names').split(',').filter(n => NAME_RE.test(n)) : null);
      if (p === '/api/history/updates') return updates();
      if (p === '/api/history/setup/export') return exportSetup({ saves: q1(q, 'saves') === '1' });
      if (p === '/api/history/setup/status') return { first: !setupFlag().done, ...setupFlag(), ...health(), running: running(), game: GAME };
      throw fail('Unknown history route.');
    },
    async post(p, b) {
      if (!p.startsWith('/api/history/')) return;
      b = plain(b) ? b : {};
      switch (p) {
        case '/api/history/snapshot': return takeSnapshot(b.note, 'manual');
        case '/api/history/note': return setNote(b);
        case '/api/history/delete': return deleteSnapshot(b);
        case '/api/history/restore': return restore(b);
        case '/api/history/settings': return { settings: setSettings(b) };
        case '/api/history/settings/reset': writeJ(F.settings, DEFAULT_SETTINGS); return { settings: { ...DEFAULT_SETTINGS } };
        case '/api/history/presets/save': return presetSave(b);
        case '/api/history/presets/delete': return presetDelete(b);
        case '/api/history/presets/apply': return presetApply(b);
        case '/api/history/presets/import': return presetImport(b);
        case '/api/history/updates/install': return updateInstall(b);
        case '/api/history/setup/preview': return previewSetup(b);
        case '/api/history/setup/import': return importSetup(b);
        case '/api/history/wizard/loader': return wizardLoader(b);
        case '/api/history/wizard/starter': return wizardStarter(b);
        case '/api/history/wizard/defaults': return wizardDefaults(b);
        case '/api/history/wizard/done': writeJ(F.setup, b.done === false ? { done: false } : { done: true, at: new Date().toISOString() }); return setupFlag();
        default: throw fail('Unknown history route.');
      }
    },
    _internal: { summarize, diffSaves, takeSnapshot, maybeAuto, listBackups, checkBundle, cleanValues, availablePackages, health },
  };
};
