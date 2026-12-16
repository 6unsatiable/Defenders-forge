'use strict';
// Custom missions: extra CampaignLevelEntries appended to DunDefPlayers.heroManager in Startup_<LANG>.upk.
//
// The live mission list is the array property CampaignLevelEntries on that export (the ini lines are inert).
// A custom mission is a clone of a stock entry with some typed fields overridden. The records live in
// data/missions.json; they are written into the package by server.js buildPackage() together with the
// normal template edits, so Restore (which copies the untouched backup back) removes them completely.
//
// Nothing here writes to the game folder. Nothing from the game is stored in the repo: the stock entries are
// parsed from the user's own package at run time.
const fs = require('fs');
const path = require('path');
const safe = require('./safe');

const HERO_MANAGER = 'DunDefPlayers.heroManager';
const ARRAY = 'CampaignLevelEntries';
const MAX_CUSTOM = 64;

// Editable fields: type, group, label. Anything else is refused. Order is the order shown in the form.
const F = (type, group, label, extra = {}) => ({ type, group, label, ...extra });
const FIELDS = {
  EntryIdentifierTag: F('str', 'Identity', 'Tag', { help: 'Unique id, 3-8 characters, A-Z and 0-9, starting with a letter.' }),
  LevelFriendlyName: F('str', 'Identity', 'Mission name', { max: 80 }),
  LevelDescription: F('str', 'Identity', 'Description', { max: 400, multiline: true }),
  LevelFileName: F('str', 'Map', 'Map file', { help: 'Must be a map that exists, written as name.udk.' }),
  GameInfoClassOverride: F('str', 'Map', 'Game mode class', { help: 'Blank = normal campaign. Otherwise a class that a stock mission already uses.' }),
  KismetSwitch: F('int', 'Map', 'Kismet switch', { min: 0, max: 64, help: 'Value the map script reads (stock special missions use 1).' }),
  AlwaysUnlocked: F('bool', 'Availability', 'Always unlocked', { help: 'Off = stays locked unless another mission unlocks it.' }),
  ProceedsToNextLevel: F('bool', 'Availability', 'Goes on to the next campaign level'),
  IsSpecialMission: F('bool', 'Availability', 'Special (challenge) mission'),
  IsHidden: F('bool', 'Availability', 'Hidden'),
  bHiddenIfLocked: F('bool', 'Availability', 'Hidden while locked'),
  ForceShowInMissionSetup: F('bool', 'Availability', 'Force show in mission setup'),
  bForceDisplayAtEndOfList: F('bool', 'Availability', 'Show at end of list'),
  bMultiplayerOnly: F('bool', 'Availability', 'Multiplayer only'),
  NoLeaderboard: F('bool', 'Availability', 'No leaderboard'),
  bDisableHardcoreMode: F('bool', 'Availability', 'Disable hardcore mode'),
  AllowFlawlessVictory: F('bool', 'Availability', 'Allow flawless victory'),
  RecommendedHeroLevel: F('int', 'Waves', 'Recommended hero level', { min: 0, max: 500 }),
  StartWaveOverride: F('int', 'Waves', 'Start wave (-1 = normal)', { min: -1, max: 1000 }),
  MaxWaveOverride: F('int', 'Waves', 'Last wave (-1 = normal)', { min: -1, max: 1000 }),
  RuthlessMaxWaveOverride: F('int', 'Waves', 'Last wave, Ruthless (-1 = normal)', { min: -1, max: 1000 }),
  TowerUnitsOverride: F('int', 'Waves', 'Tower units (-1 = normal)', { min: -1, max: 100000 }),
  DunDefMaxPlayers: F('int', 'Waves', 'Max players', { min: 1, max: 16 }),
  ExperienceMultiplier: F('float', 'Rewards', 'XP multiplier', { min: 0, max: 1000 }),
  RuthlessExperienceMultiplier: F('float', 'Rewards', 'XP multiplier, Ruthless', { min: 0, max: 1000 }),
  EquipmentQualityMultiplier: F('float', 'Rewards', 'Loot quality multiplier', { min: 0, max: 1000 }),
  RuthlessEquipmentQualityMultiplier: F('float', 'Rewards', 'Loot quality, Ruthless', { min: 0, max: 1000 }),
  EquipmentWeightingMultiplier: F('float', 'Rewards', 'Loot weighting multiplier', { min: 0, max: 1000 }),
  EquipmentRandomizerMultiplier: F('float', 'Rewards', 'Loot randomizer multiplier', { min: 0, max: 1000 }),
  MapAdditiveDroppedEquipmentQuality: F('float', 'Rewards', 'Map loot bonus', { min: -1000, max: 1000 }),
  RuthlessMapAdditiveDroppedEquipmentQuality: F('float', 'Rewards', 'Map loot bonus, Ruthless', { min: -1000, max: 1000 }),
  TreasureManaDropMultiplier: F('float', 'Rewards', 'Mana drop multiplier', { min: 0, max: 1000 }),
  ExtraBuildTimeMultiplier: F('float', 'Rewards', 'Build time multiplier', { min: 0, max: 1000 }),
  NotableDropsDescription: F('str', 'Identity', 'Notable drops text', { max: 200 }),
};
// Written on every clone whatever the base had (a stock premium/locked flag must not leak into a free mission).
const FORCED_BOOL = { IsPremiumLevel: false, IsRestrictedPremiumLevel: false, IsDLC: false };
const TYPE_OF = { str: 'StrProperty', int: 'IntProperty', float: 'FloatProperty', bool: 'BoolProperty' };
const TAG_RE = /^[A-Z][A-Z0-9]{2,7}$/;

const fstr = s => {
  if (/[^\x00-\x7f]/.test(s)) { // UE3 FString: negative length = UTF-16 incl. terminator
    const b = Buffer.alloc(4 + (s.length + 1) * 2);
    b.writeInt32LE(-(s.length + 1), 0); b.write(s, 4, 'utf16le');
    return b;
  }
  const b = Buffer.alloc(4 + s.length + 1);
  b.writeInt32LE(s.length + 1, 0); b.write(s, 4, 'latin1');
  return b;
};
const readFstr = (b) => {
  const n = b.readInt32LE(0);
  if (n === 0) return '';
  return n < 0 ? b.toString('utf16le', 4, 4 + (-n - 1) * 2) : b.toString('latin1', 4, 4 + n - 1);
};

/**
 * Custom campaign missions: stored in data/, patched into the hero manager object when the package is built (see server.js buildPackage),
 * and written to the localisation files. Needs the package only when listing or patching.
 * @param {{pkg: import('./upk').Package, data: string, cooked: string}} o
 */
module.exports = function missions({ pkg, data, cooked }) {
  const FILE = path.join(data, 'missions.json');
  let state = safe.readJson(FILE, { custom: [], applied: '' });
  if (!Array.isArray(state.custom)) state = { custom: [], applied: '' };
  const save = () => safe.write(FILE, JSON.stringify(state, null, 1));

  // ---- stock entries, parsed once from the original package ----
  let parsed = null;
  function stockParse() {
    if (parsed) return parsed;
    const ref = pkg.findPath(HERO_MANAGER);
    if (ref <= 0) throw new Error('This game package has no ' + HERO_MANAGER + ' (not a Startup file?)');
    const x = pkg.parseExport(ref);
    const arr = x.props.find(p => p.name === ARRAY);
    if (!arr) throw new Error(HERO_MANAGER + ' has no ' + ARRAY);
    const elems = parseArray(arr.raw);
    const entries = elems.map(props => {
      const e = {};
      for (const p of props) {
        if (p.type === 'StrProperty') e[p.name] = readFstr(p.raw);
        else if (p.type === 'IntProperty') e[p.name] = p.raw.readInt32LE(0);
        else if (p.type === 'FloatProperty') e[p.name] = +p.raw.readFloatLE(0).toPrecision(7);
        else if (p.type === 'BoolProperty') e[p.name] = !!p.raw[0];
      }
      return e;
    });
    const byTag = new Map(entries.map((e, i) => [e.EntryIdentifierTag, i]));
    const files = new Set(entries.map(e => (e.LevelFileName || '').toLowerCase()));
    const modes = [...new Set(entries.map(e => e.GameInfoClassOverride).filter(s => s && !/\.uc$/i.test(s)))].sort();
    parsed = { elems, entries, byTag, files, modes };
    return parsed;
  }
  function parseArray(b) {
    const n = b.readInt32LE(0);
    let o = 4;
    const out = [];
    for (let i = 0; i < n; i++) {
      const rp = pkg.readProps(b, o);
      if (!rp) throw new Error('Cannot read mission entry ' + i);
      out.push(rp.props); o = rp.end;
    }
    if (o !== b.length) throw new Error('Mission array has unexpected trailing bytes');
    return out;
  }

  let mapCache = null;
  function cookedMaps() { // map name stems present as .upk beside the Startup file
    if (mapCache) return mapCache;
    let names = [];
    try { names = fs.readdirSync(cooked).filter(f => /\.upk$/i.test(f) && !/^Startup_/i.test(f)).map(f => f.replace(/\.upk$/i, '')); } catch { /* none */ }
    return (mapCache = new Map(names.map(n => [n.toLowerCase(), n])));
  }

  // ---- validation ----
  function validate(rec, ignoreTag) {
    const errors = [], warnings = [];
    const S = stockParse();
    if (!rec || typeof rec !== 'object') return { errors: ['Not a mission'], warnings, set: {} };
    if (!S.byTag.has(rec.base)) errors.push(`Base mission "${rec.base}" is not a stock mission`);
    const given = rec.set && typeof rec.set === 'object' && !Array.isArray(rec.set) ? rec.set : null;
    if (!given) return { errors: [...errors, 'Missing fields'], warnings, set: {} };
    const set = {};
    for (const [k, raw] of Object.entries(given)) {
      const f = FIELDS[k];
      if (!f) { errors.push(`Unknown field ${k}`); continue; }
      let v = raw;
      if (f.type === 'int' || f.type === 'float') {
        if (typeof v === 'string' && v.trim() !== '') v = Number(v);
        if (typeof v !== 'number' || !Number.isFinite(v)) { errors.push(`${f.label}: not a number`); continue; }
        if (f.type === 'int' && !Number.isInteger(v)) { errors.push(`${f.label}: must be a whole number`); continue; }
        if (v < f.min || v > f.max) { errors.push(`${f.label}: must be between ${f.min} and ${f.max}`); continue; }
        if (f.type === 'float') v = Math.fround(v);
      } else if (f.type === 'bool') {
        if (typeof v !== 'boolean') { errors.push(`${f.label}: must be true or false`); continue; }
      } else {
        if (typeof v !== 'string') { errors.push(`${f.label}: must be text`); continue; }
        v = v.replace(/\r\n?/g, '\n');
        if (/[\x00-\x09\x0b-\x1f\x7f]/.test(v)) { errors.push(`${f.label}: contains control characters`); continue; }
        if (!f.multiline && v.includes('\n')) { errors.push(`${f.label}: must be one line`); continue; }
        if (v.length > (f.max || 200)) { errors.push(`${f.label}: longer than ${f.max || 200} characters`); continue; }
      }
      set[k] = v;
    }
    // tag
    const tag = set.EntryIdentifierTag;
    if (tag === undefined) errors.push('A tag is required');
    else if (!TAG_RE.test(tag)) errors.push('Tag must be 3-8 characters, upper case A-Z or 0-9, starting with a letter');
    else {
      if (S.byTag.has(tag)) errors.push(`Tag ${tag} is already used by a stock mission`);
      if (state.custom.some(c => c.set.EntryIdentifierTag === tag && tag !== ignoreTag)) errors.push(`Tag ${tag} is already used by another custom mission`);
    }
    if (!set.LevelFriendlyName || !set.LevelFriendlyName.trim()) errors.push('A mission name is required');
    // map file
    const file = set.LevelFileName ?? (S.byTag.has(rec.base) ? S.entries[S.byTag.get(rec.base)].LevelFileName : '');
    if (set.LevelFileName !== undefined || !S.byTag.has(rec.base)) {
      if (!/^[A-Za-z0-9_.\-]+\.udk$/i.test(file || '')) errors.push('Map file must look like DD_Lev_02.udk');
      else {
        const inUse = S.files.has(file.toLowerCase());
        const exists = cookedMaps().has(file.replace(/\.udk$/i, '').toLowerCase());
        if (!inUse && !exists) errors.push(`Map file ${file} does not exist in this game`);
        else if (!inUse) warnings.push(`${file} is not used by any stock mission: it may not be a playable map (untested)`);
      }
    }
    // game mode
    const gi = set.GameInfoClassOverride;
    if (gi !== undefined && gi !== '' && !S.modes.includes(gi)) errors.push(`Game mode ${gi} is not one of the classes stock missions use`);
    // waves
    const base = S.byTag.has(rec.base) ? S.entries[S.byTag.get(rec.base)] : {};
    const eff = k => set[k] !== undefined ? set[k] : base[k];
    if (eff('StartWaveOverride') > 0 && eff('MaxWaveOverride') > 0 && eff('StartWaveOverride') > eff('MaxWaveOverride')) errors.push('Start wave is after the last wave');
    if (eff('AlwaysUnlocked') === false) warnings.push('"Always unlocked" is off: the mission stays locked unless another mission unlocks it');
    if (eff('IsHidden') === true) warnings.push('The mission is hidden');
    if (state.custom.length >= MAX_CUSTOM && !ignoreTag && !state.custom.some(c => c.set.EntryIdentifierTag === tag)) errors.push(`At most ${MAX_CUSTOM} custom missions`);
    // build once so name-table problems show up now and not when applying
    if (!errors.length) {
      try { build({ base: rec.base, set }, S); } catch (e) { errors.push(e.message); }
    }
    return { errors, warnings, set };
  }

  // ---- building the struct bytes for one custom mission ----
  function encode(type, v) {
    if (type === 'int') { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; }
    if (type === 'float') { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; }
    if (type === 'bool') return Buffer.from([v ? 1 : 0]);
    return fstr(v);
  }
  function build(rec, S = stockParse()) {
    const baseProps = S.elems[S.byTag.get(rec.base)];
    const props = baseProps.map(p => ({ ...p, raw: Buffer.from(p.raw) }));
    const put = (name, ptype, raw) => {
      const have = props.find(p => p.name === name);
      if (have) {
        if (have.type !== ptype) throw new Error(`Field ${name} has type ${have.type} in the game, expected ${ptype}`);
        have.raw = raw;
      } else {
        const type = ptype;
        props.push({ name, type, index: 0, nameRaw: pkg.nameBytes(name), typeRaw: pkg.nameBytes(type), raw });
      }
    };
    // a clone must not unlock or chain into other missions the base pointed at
    for (const p of props) if (p.name === 'AdditionalUnlocks' || p.name === 'HiddenUnlessUnlocked') p.raw = Buffer.alloc(4);
    for (const [k, v] of Object.entries(FORCED_BOOL)) if (props.some(p => p.name === k)) put(k, 'BoolProperty', Buffer.from([v ? 1 : 0]));
    const set = { AlwaysUnlocked: true, ...rec.set };
    for (const [k, v] of Object.entries(set)) put(k, TYPE_OF[FIELDS[k].type], encode(FIELDS[k].type, v));
    return pkg.writeProps(props);
  }

  // ---- public ----
  const active = () => state.custom.length > 0;
  // Called by buildPackage with the (possibly template-edited) property list of the hero manager export.
  function patch(props) {
    const S = stockParse();
    const i = props.findIndex(p => p.name === ARRAY);
    if (i < 0) throw new Error(HERO_MANAGER + ' has no ' + ARRAY);
    const arr = props[i];
    const n = arr.raw.readInt32LE(0);
    const tags = new Set(parseArray(arr.raw).map(el => readFstr(el.find(p => p.name === 'EntryIdentifierTag').raw)));
    const out = [];
    for (const rec of state.custom) {
      if (tags.has(rec.set.EntryIdentifierTag)) throw new Error(`Tag ${rec.set.EntryIdentifierTag} already exists in the game data`);
      out.push(build(rec, S));
    }
    const head = Buffer.alloc(4);
    head.writeInt32LE(n + out.length, 0);
    props[i] = { ...arr, raw: Buffer.concat([head, arr.raw.subarray(4), ...out]) };
    return props;
  }

  const stamp = () => safe.hash(JSON.stringify(state.custom));
  const summary = () => ({ count: state.custom.length, pending: (active() ? stamp() : '') !== (state.applied || '') });
  function markApplied(on) { state.applied = on && active() ? stamp() : ''; save(); }

  const SHOWN = ['EntryIdentifierTag', 'LevelFileName', 'LevelFriendlyName', 'LevelDescription', 'GameInfoClassOverride', 'KismetSwitch', 'IsSpecialMission', 'AlwaysUnlocked', 'ProceedsToNextLevel',
    ...Object.keys(FIELDS)];
  function list() {
    const S = stockParse();
    const pick = e => Object.fromEntries([...new Set(SHOWN)].filter(k => e[k] !== undefined).map(k => [k, e[k]]));
    const cm = cookedMaps();
    const custom = state.custom.map(rec => ({ ...rec, ...(({ errors, warnings }) => ({ errors, warnings }))(validate(rec, rec.set.EntryIdentifierTag)) }));
    return {
      stock: S.entries.map(pick),
      custom,
      fields: FIELDS,
      modes: S.modes,
      stockFiles: [...new Set(S.entries.map(e => e.LevelFileName))].sort(),
      otherMaps: [...cm.values()].filter(n => !S.files.has((n + '.udk').toLowerCase())).sort(),
      ...summary(),
      maxCustom: MAX_CUSTOM,
    };
  }

  function post(p, b) {
    const fail = errors => { throw Object.assign(new Error(errors[0] + (errors.length > 1 ? ` (+${errors.length - 1} more)` : '')), { issues: errors }); };
    if (p === '/api/missions/validate') { const v = validate(b, b.ignoreTag); return { errors: v.errors, warnings: v.warnings }; }
    if (p === '/api/missions/add' || p === '/api/missions/update') {
      const oldTag = p.endsWith('update') ? b.tag : undefined;
      const idx = oldTag === undefined ? -1 : state.custom.findIndex(c => c.set.EntryIdentifierTag === oldTag);
      if (oldTag !== undefined && idx < 0) throw new Error('No such custom mission');
      const v = validate(b, oldTag);
      if (v.errors.length) fail(v.errors);
      const rec = { base: b.base, set: v.set };
      if (idx >= 0) state.custom[idx] = rec; else state.custom.push(rec);
      save();
      return { warnings: v.warnings, ...summary() };
    }
    if (p === '/api/missions/delete') {
      const i = state.custom.findIndex(c => c.set.EntryIdentifierTag === b.tag);
      if (i < 0) throw new Error('No such custom mission');
      state.custom.splice(i, 1);
      save();
      return summary();
    }
    return null;
  }

  return { HERO_MANAGER, FIELDS, active, patch, list, post, summary, markApplied, validate };
};
module.exports.HERO_MANAGER = HERO_MANAGER;

// ---- other languages ----
// The game loads Startup_<LANG>.upk for the language it runs in. server.js patches only the one named by DD_LANG (default INT).
// languages() patches the other Startup_*.upk files in the same way (same custom missions, built from each file's own
// original), with a backup of each original in data/backup/Startup_<LANG>.upk (the same place server.js uses), all or nothing,
// and puts the originals back on restore. It writes only the hero manager export. Template (item) edits from the main page are
// NOT copied to other languages.
const LANG_RE = /^Startup_([A-Z]{3})\.upk$/;
const isCompressed = file => {
  const b = Buffer.alloc(256), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, b, 0, 256, 0); } finally { fs.closeSync(fd); }
  return !!(b.readUInt32LE(16 + b.readInt32LE(12)) & 0x02000000);
};
module.exports.languages = function languages({ cooked, data, main = 'INT', gameRunning = () => false }) {
  const { Package, decompress } = require('./upk');
  const backupDir = path.join(data, 'backup');
  const stampFile = path.join(data, 'missions-languages.json');
  const customNow = () => { const s = safe.readJson(path.join(data, 'missions.json'), { custom: [] }); return Array.isArray(s.custom) ? s.custom : []; };
  const stampNow = () => { const c = customNow(); return c.length ? safe.hash(JSON.stringify(c)) : ''; };
  const entries = () => {
    let names = [];
    try { names = fs.readdirSync(cooked); } catch { /* no folder */ }
    return names.map(f => LANG_RE.exec(f)).filter(Boolean).map(m => ({ lang: m[1], target: path.join(cooked, m[0]), backup: path.join(backupDir, m[0]) })).sort((a, b) => a.lang.localeCompare(b.lang));
  };
  const ours = L => fs.existsSync(L.backup) && fs.existsSync(L.target) && !isCompressed(L.target);
  const stamps = () => safe.readJson(stampFile, {});

  function status() {
    const now = stampNow(), st = stamps();
    return entries().map(L => {
      const mod = ours(L);
      return { lang: L.lang, file: path.basename(L.target), main: L.lang === main, size: fs.statSync(L.target).size, modified: mod, hasBackup: fs.existsSync(L.backup),
        pending: L.lang === main ? null : (mod ? (st[L.lang] || '') !== now : now !== '') };
    });
  }
  const readTags = P => {
    const ref = P.findPath(HERO_MANAGER), x = P.parseExport(ref);
    const arr = x.props.find(p => p.name === ARRAY).raw;
    const n = arr.readInt32LE(0), tags = [];
    let o = 4;
    for (let i = 0; i < n; i++) {
      const rp = P.readProps(arr, o);
      if (!rp) throw new Error('mission entry ' + i + ' cannot be read');
      tags.push(readFstr(rp.props.find(p => p.name === 'EntryIdentifierTag').raw)); o = rp.end;
    }
    if (o !== arr.length) throw new Error('mission array has trailing bytes');
    return tags;
  };
  // New file contents for one language, or null when it should simply be the original.
  function plan(L) {
    const mod = ours(L);
    if (!mod && !isCompressed(L.target)) throw new Error('is not the original game file and has no backup; not touched (verify the game files in Steam)');
    const P = new Package(decompress(fs.readFileSync(mod ? L.backup : L.target)));
    const inst = module.exports({ pkg: P, data, cooked });
    if (!inst.active()) return { out: null, count: 0 };
    const ref = P.findPath(HERO_MANAGER);
    if (ref <= 0) throw new Error('has no ' + HERO_MANAGER);
    const e = P.exports[ref - 1], x = P.parseExport(ref);
    const stockTags = readTags(P);
    inst.patch(x.props);
    const blob = Buffer.concat([x.head, P.writeProps(x.props), x.tail]);
    const inPlace = blob.length <= e.size, offset = inPlace ? e.offset : P.d.length;
    const out = Buffer.concat(inPlace ? [P.d] : [P.d, blob]);
    if (inPlace) blob.copy(out, offset);
    out.writeInt32LE(blob.length, e.sizePos); out.writeInt32LE(offset, e.sizePos + 4);
    const want = [...stockTags, ...customNow().map(c => c.set.EntryIdentifierTag)];
    const got = readTags(new Package(out));
    if (got.length !== want.length || got.some((t, i) => t !== want[i])) throw new Error('self-check failed: mission list does not match what was meant to be written');
    return { out, count: want.length - stockTags.length };
  }
  const only = (list, pick) => list.filter(L => L.lang !== main && (!pick || pick.includes(L.lang)));

  function apply(pick) {
    if (gameRunning()) throw new Error('Close Dungeon Defenders first.');
    const todo = only(entries(), pick), plans = [], problems = [];
    for (const L of todo) { try { plans.push({ L, ...plan(L) }); } catch (e) { problems.push(`${L.lang}: ${e.message}`); } }
    if (problems.length) throw Object.assign(new Error(problems[0] + (problems.length > 1 ? ` (+${problems.length - 1} more)` : '')), { issues: problems });
    const written = [], newBackups = [], done = [];
    fs.mkdirSync(backupDir, { recursive: true });
    try {
      for (const p of plans) {
        if (p.out) {
          if (!ours(p.L)) { safe.copy(p.L.target, p.L.backup); newBackups.push(p.L); }
          safe.write(p.L.target, p.out); written.push(p.L);
          done.push({ lang: p.L.lang, action: 'patched', custom: p.count });
        } else if (ours(p.L)) { safe.copy(p.L.backup, p.L.target); done.push({ lang: p.L.lang, action: 'restored', custom: 0 }); }
        else done.push({ lang: p.L.lang, action: 'unchanged', custom: 0 });
      }
    } catch (err) { // undo what this call did
      for (const L of written) { try { safe.copy(L.backup, L.target); } catch { /* best effort */ } }
      for (const L of newBackups) { try { fs.unlinkSync(L.backup); } catch { /* best effort */ } }
      throw new Error('Writing failed, other languages were put back: ' + err.message);
    }
    const st = stamps(), now = stampNow();
    for (const d of done) { if (d.action === 'patched') st[d.lang] = now; else delete st[d.lang]; }
    safe.write(stampFile, JSON.stringify(st));
    return done;
  }
  function restore(pick) {
    if (gameRunning()) throw new Error('Close Dungeon Defenders first.');
    const done = [], st = stamps();
    for (const L of only(entries(), pick)) {
      if (ours(L)) { safe.copy(L.backup, L.target); done.push({ lang: L.lang, action: 'restored' }); } else done.push({ lang: L.lang, action: 'unchanged' });
      delete st[L.lang];
    }
    safe.write(stampFile, JSON.stringify(st));
    return done;
  }
  // Reads every package back: custom tags present in each language (slow: unpacks each file).
  function verify() {
    const want = customNow().map(c => c.set.EntryIdentifierTag);
    return entries().map(L => {
      try {
        const mod = ours(L);
        const tags = readTags(new Package(decompress(fs.readFileSync(L.target))));
        const present = want.filter(t => tags.includes(t));
        return { lang: L.lang, main: L.lang === main, entries: tags.length, custom: present.length, missing: want.filter(t => !tags.includes(t)), ok: mod ? present.length === want.length : want.length === 0 || present.length === 0 };
      } catch (e) { return { lang: L.lang, main: L.lang === main, error: e.message, ok: false }; }
    });
  }
  return { entries, status, apply, restore, verify };
};
