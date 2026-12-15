'use strict';
/*
 * Hero build library and save tools (extension module, page: web/builds.html).
 *
 *  - list heroes and what they wear in the current save
 *  - export a hero (or one item) as a portable JSON "build" and as a short text code "DDF1:<crc32><base64url(deflate(json))>"
 *  - import a build/code into a hero slot (replaces the hero's values and worn gear) or as items into the item box,
 *    always with a dry run first (what would change, what was clamped, what is refused)
 *  - a library of builds in <data>/builds/*.json (name, tags, notes)
 *  - compare two builds, save health check with one-click fixes
 *
 * Every write to the save: refused while the game runs, refused if the save changed since the page read it,
 * checked by reading the result back, and preceded by the editor's own backup (SaveFile.backup, undo = /api/save/undo).
 * Library edits only touch <data>/builds, so they are allowed while the game runs.
 *
 * Hero list layout (measured on 64-bit saves the game wrote itself with two heroes, one wearing a pet each, and proven by loading
 * the imported saves in the game): an int32 hero count, then per hero the hero record, its OWN int32 count of worn items, and that
 * many items (the record's EquipmentCount field stays 0 and is not the count). Import replaces a hero in place or adds one after the
 * last hero (slot 'new': count + 1, fresh GUIDs). Removing a hero is not implemented.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const S = require('../save');
const safe = require('../safe');
const XP = require('../../web/xp.js');
const schema = S.schema;

const FORMAT = 'DefendersForgeBuild';
const VERSION = 1;
const PREFIX = 'DDF1:';
const BIAS = 127;
const BIASED = new Set(['StatModifiers', 'DamageReductionPercentage', 'WeaponNumberOfProjectilesBonus', 'WeaponBlockingBonus',
  'WeaponReloadSpeedBonus', 'WeaponKnockbackBonus', 'WeaponChargeSpeedBonus', 'WeaponShotsPerSecondBonus']);
const STAT_LIMIT = 11500;
const MAX_JSON = 512 * 1024;
const MAX_GEAR = 40;
const MAX_HEROES = 12;
const OVERRIDABLE = new Set(['H4', 'H6', 'I16']);

const ITEM_FIELDS = schema.EquipmentSaveInfo;
const HERO_F = schema.HeroSaveInfo;
const ITEM_SKIP = new Set(['IsInitialized', 'EquipmentID1', 'EquipmentID2', 'EquipmentTimeStamp', 'UserForgerName', 'DroppedLocationX', 'DroppedLocationY', 'DroppedLocationZ']);
const HERO_SKIP = new Set(['IsInitialized', 'GUID1', 'GUID2', 'GUID3', 'GUID4', 'EquipmentCount']);
const HERO_NUM = HERO_F.filter(f => !HERO_SKIP.has(f[0]) && f[1] !== 'Str' && f[1] !== 'Struct').map(f => f[0]);
const HERO_MODS = S.HERO_FIELDS.slice(4, 14);
// fields whose normal value is not zero are always written, so a build never depends on importer defaults
const KEEP = new Set(['DamageReductionIndex', 'FolderID', 'WeaponDrawScaleMultiplier', 'WeaponSwingSpeedMultiplier', 'UserEquipmentName', 'EquipmentFeatureString']);
const isTemplate = s => typeof s === 'string' && /^[\w-]+(\.[\w-]+)+$/.test(s);
const fail = (m, extra) => Object.assign(new Error(m), extra);
const label = n => n.replace(/([a-z])([A-Z])/g, '$1 $2');

// ---- value helpers -------------------------------------------------------------------------------------------
const zeroOf = (type, dim) => {
  const z = type === 'Str' ? '' : type === 'Struct' ? [0, 0, 0, 1] : 0;
  return dim === 1 ? z : Array.from({ length: dim }, () => (Array.isArray(z) ? z.slice() : z));
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shown = (name, v) => BIASED.has(name) ? (Array.isArray(v) ? v.map(x => x - BIAS) : v - BIAS) : v;
const round6 = x => typeof x === 'number' && !Number.isInteger(x) ? +x.toPrecision(7) : x;
const clean = v => Array.isArray(v) ? v.map(clean) : round6(v);

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
  return (~c >>> 0).toString(16).padStart(8, '0');
}

// ---- builds: export ------------------------------------------------------------------------------------------
function itemToBuild(values) {
  const out = {}, template = values.EquipmentTemplate;
  for (const [name, type, dim] of ITEM_FIELDS) {
    if (ITEM_SKIP.has(name)) continue;
    const v = clean(shown(name, values[name]));
    if (KEEP.has(name) || !same(v, zeroOf(type, dim))) out[name] = v;
  }
  out.EquipmentTemplate = template;
  return out;
}
function heroToBuild(values) {
  const out = {};
  for (const [name] of HERO_F) if (!HERO_SKIP.has(name)) out[name] = clean(values[name]);
  return out;
}
function makeBuild(kind, name, hero, items, note) {
  const b = { format: FORMAT, version: VERSION, kind, name: String(name || '').slice(0, 60) || (kind === 'hero' ? 'Hero build' : 'Item') };
  if (note) b.note = String(note).slice(0, 500);
  if (hero) b.hero = hero;
  b.items = items;
  return b;
}

// ---- builds: validation of foreign JSON -----------------------------------------------------------------------
// Structure only (types, sizes, unknown names). Value ranges are handled when importing, with clamping reports.
function normalizeBuild(input) {
  let b = input;
  if (typeof b === 'string') {
    if (b.length > MAX_JSON) throw fail('That build is too large.');
    try { b = JSON.parse(b); } catch { throw fail('That is not valid JSON.'); }
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail('That is not a build.');
  if (b.format !== FORMAT) throw fail('That is not a Defender\'s Forge build (format field missing or different).');
  if (!Number.isInteger(b.version) || b.version < 1) throw fail('The build has no valid version.');
  if (b.version > VERSION) throw fail(`The build is version ${b.version}; this tool reads up to version ${VERSION}. Update the tool.`);
  if (b.kind !== 'hero' && b.kind !== 'item') throw fail('Build kind must be "hero" or "item".');
  if (!Array.isArray(b.items)) throw fail('The build has no items list.');
  if (b.items.length > MAX_GEAR) throw fail(`A build can hold at most ${MAX_GEAR} items.`);
  if (b.kind === 'item' && b.items.length < 1) throw fail('An item build needs an item.');
  const warnings = [];
  const out = { format: FORMAT, version: VERSION, kind: b.kind, name: String(b.name ?? '').slice(0, 60) || (b.kind === 'hero' ? 'Hero build' : 'Item') };
  if (typeof b.note === 'string') out.note = b.note.slice(0, 500);
  if (b.kind === 'hero') {
    if (!b.hero || typeof b.hero !== 'object' || Array.isArray(b.hero)) throw fail('A hero build needs a hero section.');
    out.hero = {};
    const known = new Set(HERO_F.map(f => f[0]));
    for (const [k, v] of Object.entries(b.hero)) {
      if (!known.has(k) || HERO_SKIP.has(k)) { warnings.push(`Ignored unknown hero field ${k}.`); continue; }
      out.hero[k] = v;
    }
    if (!isTemplate(out.hero.HeroTemplate)) throw fail('The hero build has no valid HeroTemplate.');
  }
  const known = new Set(ITEM_FIELDS.map(f => f[0]));
  out.items = b.items.map((it, i) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw fail(`Item ${i + 1} is not an object.`);
    if (!isTemplate(it.EquipmentTemplate)) throw fail(`Item ${i + 1} has no valid EquipmentTemplate.`);
    const o = {};
    for (const [k, v] of Object.entries(it)) {
      if (!known.has(k) || ITEM_SKIP.has(k)) { warnings.push(`Item ${i + 1}: ignored unknown field ${k}.`); continue; }
      o[k] = v;
    }
    return o;
  });
  return { build: out, warnings };
}

// ---- codes ---------------------------------------------------------------------------------------------------
function encode(build) {
  const json = Buffer.from(JSON.stringify(normalizeBuild(build).build), 'utf8');
  const z = zlib.deflateRawSync(json, { level: 9 });
  return PREFIX + crc32(z) + z.toString('base64url');
}
function decode(code) {
  const s = String(code || '').replace(/\s+/g, '');
  if (!s.startsWith(PREFIX)) throw fail(`That is not a build code (it must start with ${PREFIX}).`);
  const body = s.slice(PREFIX.length);
  if (body.length < 10 || !/^[0-9a-f]{8}[A-Za-z0-9_-]+$/.test(body)) throw fail('The code has stray characters or is cut short.');
  const z = Buffer.from(body.slice(8), 'base64url');
  if (crc32(z) !== body.slice(0, 8)) throw fail('The code is damaged (checksum mismatch). Copy it again, completely.');
  let json;
  try { json = zlib.inflateRawSync(z, { maxOutputLength: MAX_JSON }); } catch { throw fail('The code could not be unpacked.'); }
  return normalizeBuild(json.toString('utf8'));
}

// ---- reading a record out of the save ------------------------------------------------------------------------
function describe(raw, catalog) {
  const d = S.parse(raw);
  const gear = d.heroes.map((_, hi) => d.groups.find(g => g.kind === 'equipped' && g.hero === hi)?.items || []);
  return { d, gear, catalog };
}
const nameOf = v => (v.UserEquipmentName || '').trim() || v.EquipmentTemplate.split('.').pop();
const typeOf = (catalog, t) => catalog?.(t)?.type || null;

// ---- validating build values against what the game accepts ---------------------------------------------------
// Returns {values (stored form), issues:[{level:'ERROR'|'CLAMP'|'WARN', field, message}]}
function readItem(src, catalog, where) {
  const issues = [], v = {};
  const say = (level, field, message) => issues.push({ level, where, field, message });
  const template = src.EquipmentTemplate;
  const t = catalog ? catalog(template) : undefined;
  if (!isTemplate(template)) say('ERROR', 'EquipmentTemplate', 'Not a valid item template.');
  else if (catalog && t?.kind !== 'equipment') say('ERROR', 'EquipmentTemplate', `${template} is not an item in this game (unknown item).`);
  else if (!catalog) say('WARN', 'EquipmentTemplate', 'Item templates could not be checked against the game files.');
  for (const [name, type, dim] of ITEM_FIELDS) {
    const given = name in src ? src[name] : undefined;
    let val = given === undefined ? zeroOf(type, dim) : given;
    if (ITEM_SKIP.has(name)) { v[name] = zeroOf(type, dim); continue; }
    const one = (x, idx) => {
      const tag = dim === 1 ? name : `${name}[${idx}]`;
      if (type === 'Str') {
        if (typeof x !== 'string') { say('ERROR', tag, 'Must be text.'); return ''; }
        if (x.length > 200) { say('CLAMP', tag, 'Text cut to 200 characters.'); return x.slice(0, 200); }
        return x;
      }
      if (type === 'Struct') {
        if (!Array.isArray(x) || x.length !== 4 || !x.every(Number.isFinite)) { say('ERROR', tag, 'Must be 4 numbers.'); return [0, 0, 0, 1]; }
        return x.map(Number);
      }
      if (typeof x !== 'number' || !Number.isFinite(x)) { say('ERROR', tag, 'Must be a number.'); return 0; }
      if (type === 'Float') { if (Math.abs(x) > 3.4e38) { say('CLAMP', tag, 'Number too large for the game; limited.'); return x > 0 ? 3.4e38 : -3.4e38; } return x; }
      let n = Math.round(x);
      if (n !== x) say('CLAMP', tag, `Rounded ${x} to ${n}.`);
      if (BIASED.has(name)) {
        const [lo, hi] = type === 'Byte' ? [-BIAS, 255 - BIAS] : [-STAT_LIMIT, STAT_LIMIT];
        if (n < lo || n > hi) { say('CLAMP', tag, `${n} is outside ${lo}..${hi}; set to ${Math.max(lo, Math.min(hi, n))}.`); n = Math.max(lo, Math.min(hi, n)); }
        return n + BIAS;
      }
      const [lo, hi] = type === 'Byte' || type === 'Bool' ? [0, 255] : [-2147483648, 2147483647];
      if (n < lo || n > hi) { say('CLAMP', tag, `${n} is outside ${lo}..${hi}.`); n = Math.max(lo, Math.min(hi, n)); }
      return n;
    };
    if (dim === 1) {
      if (Array.isArray(val) && type !== 'Struct') { say('ERROR', name, 'Must be a single value.'); val = zeroOf(type, 1); }
      v[name] = one(val, 0);
    } else {
      if (!Array.isArray(val) || (type === 'Struct')) { say('ERROR', name, `Must be a list of ${dim}.`); v[name] = zeroOf(type, dim); continue; }
      if (val.length > dim) say('CLAMP', name, `List cut to ${dim} entries.`);
      const list = val.slice(0, dim).map(one);
      while (list.length < dim) list.push(zeroOf(type, 1));
      v[name] = list;
    }
  }
  // game rules the editor knows (see save.js rules I5, I6, I14, I15)
  v.IsInitialized = 1;
  v.EquipmentTemplate = isTemplate(template) ? template : '';
  if (!('FolderID' in src)) v.FolderID = -1;
  if (!(v.FolderID >= -1 && v.FolderID < 100000)) { say('CLAMP', 'FolderID', 'Folder reset (-1).'); v.FolderID = -1; }
  if (!('WeaponDrawScaleMultiplier' in src)) v.WeaponDrawScaleMultiplier = 1;
  if (!('WeaponSwingSpeedMultiplier' in src)) v.WeaponSwingSpeedMultiplier = 1;
  if (!(v.WeaponDrawScaleMultiplier > 0 && v.WeaponDrawScaleMultiplier <= 50)) {
    say('CLAMP', 'WeaponDrawScaleMultiplier', `Size ${v.WeaponDrawScaleMultiplier} is outside 0..50; set to 1.`); v.WeaponDrawScaleMultiplier = 1;
  }
  if (!('UserForgerName' in src)) v.UserForgerName = ' ';
  if (!('EquipmentFeatureString' in src)) v.EquipmentFeatureString = ' ';
  if (!('UserEquipmentName' in src)) v.UserEquipmentName = ' ';
  if (!('DamageReductionIndex' in src)) v.DamageReductionIndex = [0, 1, 2, 3];
  if (!(v.MaxEquipmentLevel >= 1 && v.MaxEquipmentLevel <= 1000)) {
    const m = Math.max(1, Math.min(1000, v.MaxEquipmentLevel || 1));
    say('CLAMP', 'MaxEquipmentLevel', `Max upgrade level ${v.MaxEquipmentLevel} is outside 1..1000; set to ${m}.`); v.MaxEquipmentLevel = m;
  } else if (v.MaxEquipmentLevel > 550) say('WARN', 'MaxEquipmentLevel', 'Above 550 the game can mark the item as an event item.');
  if (!(v.Level >= 1 && v.Level <= v.MaxEquipmentLevel)) {
    const l = Math.max(1, Math.min(v.MaxEquipmentLevel, v.Level || 1));
    say('CLAMP', 'Level', `Upgrade level ${v.Level} is outside 1..${v.MaxEquipmentLevel}; set to ${l}.`); v.Level = l;
  }
  if (v.NameIndex_QualityDescriptor > 19) { say('CLAMP', 'NameIndex_QualityDescriptor', `Quality ${v.NameIndex_QualityDescriptor} is past the game's table (0..19); set to 19.`); v.NameIndex_QualityDescriptor = 19; }
  if (v.ManualLR > 90) say('WARN', 'ManualLR', `Level requirement ${v.ManualLR} is above 90.`);
  if (t?.colorSets > 0) {
    const set = v.PrimaryColorSet >= 100 ? v.PrimaryColorSet - 100 : v.PrimaryColorSet;
    if (set >= t.colorSets) { say('CLAMP', 'PrimaryColorSet', `Color set ${set} does not exist on this item; set to 0.`); v.PrimaryColorSet = 0; }
  }
  if (t?.stackable && !((v.StatModifiers[0] - BIAS >> 4) & 63)) { v.StatModifiers[0] = (1 << 4) + BIAS; say('CLAMP', 'StatModifiers', 'Empty stack set to 1.'); }
  return { values: v, issues, template: isTemplate(template) ? template : '' };
}

function readHero(src, catalog, slot) {
  const issues = [], v = {};
  const say = (level, field, message) => issues.push({ level, where: 'hero', field, message });
  for (const [name, type, dim] of HERO_F) {
    if (HERO_SKIP.has(name)) continue;
    const val = name in src ? src[name] : slot[name];
    if (type === 'Str') {
      if (typeof val !== 'string') { say('ERROR', name, 'Must be text.'); v[name] = slot[name]; continue; }
      if (val.length > 200) say('CLAMP', name, 'Text cut to 200 characters.');
      v[name] = val.slice(0, 200);
    } else if (type === 'Struct') {
      if (!Array.isArray(val) || val.length !== 4 || !val.every(Number.isFinite)) { say('ERROR', name, 'Must be 4 numbers.'); v[name] = slot[name]; continue; }
      v[name] = val.map(Number);
    } else {
      if (typeof val !== 'number' || !Number.isFinite(val)) { say('ERROR', name, 'Must be a number.'); v[name] = slot[name]; continue; }
      const n = Math.round(val);
      if (n !== val) say('CLAMP', name, `Rounded ${val} to ${n}.`);
      const [lo, hi] = type === 'Byte' || type === 'Bool' ? [0, 255] : [-2147483648, 2147483647];
      v[name] = Math.max(lo, Math.min(hi, n));
    }
  }
  if (!v.HeroName || !v.HeroName.trim()) { v.HeroName = slot.HeroName; say('CLAMP', 'HeroName', 'Empty name; kept the slot\'s name.'); }
  if (v.HeroName.length > 32) { v.HeroName = v.HeroName.slice(0, 32); say('CLAMP', 'HeroName', 'Name cut to 32 characters (the game does the same).'); }
  for (const c of ['C1', 'c2', 'C3']) {
    if (v[c].slice(0, 3).some(x => !(x >= 0 && x <= 2))) {
      say('CLAMP', c, `Color [${v[c].slice(0, 3).map(x => +x.toFixed(2)).join(', ')}] is outside 0..2 (the game would kick the hero to the menu); clamped.`);
      v[c] = [...v[c].slice(0, 3).map(x => x > 2 ? 2 : x >= 0 ? x : 0), 1];
    }
  }
  if (!(v.HeroLevel >= 1 && v.HeroLevel <= XP.LEVEL_CAP)) {
    const l = Math.max(1, Math.min(XP.LEVEL_CAP, v.HeroLevel || 1));
    say('CLAMP', 'HeroLevel', `Level ${v.HeroLevel} is outside 1..${XP.LEVEL_CAP}; set to ${l}.`); v.HeroLevel = l;
  }
  const [elo, ehi] = XP.expRange(v.HeroLevel);
  if (v.HeroExperience < elo || v.HeroExperience > ehi) {
    const e = Math.max(elo, Math.min(ehi, v.HeroExperience));
    say('CLAMP', 'HeroExperience', `Experience ${v.HeroExperience} does not fit level ${v.HeroLevel}; set to ${e}.`); v.HeroExperience = e;
  }
  for (const f of HERO_MODS) if (v[f] < 0) { say('CLAMP', f, `${label(f)} cannot be negative; set to 0.`); v[f] = 0; }
  const manaMax = Math.max(20 + 20 * v.HeroLevel, 40);
  if (v.ManaPower < 0 || v.ManaPower > manaMax) { const m = Math.max(0, Math.min(manaMax, v.ManaPower)); say('CLAMP', 'ManaPower', `Mana ${v.ManaPower} is outside 0..${manaMax}; set to ${m}.`); v.ManaPower = m; }
  const t = catalog ? catalog(v.HeroTemplate) : undefined;
  if (!isTemplate(v.HeroTemplate) || !/HeroTemplate/i.test(v.HeroTemplate)) say('ERROR', 'HeroTemplate', 'Not a hero class.');
  else if (catalog && t?.kind !== 'hero') say('ERROR', 'HeroTemplate', `${v.HeroTemplate} is not a hero class in this game.`);
  if (t?.costumes && (v.CurrentCostumeIndex < 0 || v.CurrentCostumeIndex >= t.costumes)) { say('CLAMP', 'CurrentCostumeIndex', `Costume ${v.CurrentCostumeIndex} does not exist on this class; set to 0.`); v.CurrentCostumeIndex = 0; }
  if (v.CurrentCostumeIndex < 0) { v.CurrentCostumeIndex = 0; }
  return { values: v, issues };
}

// ---- file surgery --------------------------------------------------------------------------------------------
function applySplices(raw, splices) {
  const section = raw.readInt32LE(4);
  if (section < 0 || 32 + section > raw.length || splices.some(s => s.from < 32 || s.to > 32 + section)) throw fail('Unexpected save layout; nothing was written.');
  let out = raw;
  for (const s of [...splices].sort((a, b) => b.from - a.from || b.to - a.to)) out = Buffer.concat([out.subarray(0, s.from), s.data, out.subarray(s.to)]);
  out = Buffer.from(out);
  out.writeInt32LE(section + out.length - raw.length, 4);
  return out;
}
const rec = (fields, values) => Buffer.concat(fields.flatMap(([name, type, dim]) => (dim === 1 ? [values[name]] : values[name]).map(v => writeVal(type, v))));
function writeVal(type, v) {
  if (type === 'Str') {
    if (!v) return Buffer.alloc(4);
    const wide = /[^\x00-\xff]/.test(v);
    const text = Buffer.from(v + '\0', wide ? 'utf16le' : 'latin1');
    const n = Buffer.alloc(4); n.writeInt32LE(wide ? -(v.length + 1) : text.length);
    return Buffer.concat([n, text]);
  }
  if (type === 'Byte' || type === 'Bool') return Buffer.from([v]);
  const b = Buffer.alloc(type === 'Struct' ? 16 : 4);
  if (type === 'Int') b.writeInt32LE(v); else if (type === 'Float') b.writeFloatLE(v); else v.forEach((x, i) => b.writeFloatLE(x, i * 4));
  return b;
}
const shapeOf = d => ({
  heroes: d.heroes.length,
  equipped: d.heroes.map((_, hi) => d.groups.filter(g => g.kind === 'equipped' && g.hero === hi).reduce((n, g) => n + g.items.length, 0)),
  lists: d.groups.filter(g => g.kind !== 'equipped').map(g => [g.kind, g.items.length]),
});

const issueKey = i => `${i.rule}|${i.message}`; // by text: list positions shift when worn gear changes
// Problems the save has after, that it did not have before.
function newProblems(before, after) {
  const old = new Set(before.map(issueKey));
  return after.filter(i => !old.has(issueKey(i)));
}

// ---- the module ----------------------------------------------------------------------------------------------
function create(ctx) {
  const { saves, gameRunning } = ctx;
  const catalog = saves.catalog;
  const dir = path.join(ctx.data, 'builds');
  const trash = path.join(dir, 'deleted');
  const rand = () => crypto.randomInt(1, 2000000000);

  const loadSave = () => {
    const file = saves.locate();
    if (!file) throw fail('No save file found. Play until the game saves once.');
    const bytes = fs.readFileSync(file);
    const { raw, unknown } = S.unpack(bytes);
    return { file, bytes, raw, unknown, version: safe.hash(bytes) };
  };
  const guardWrite = (version, cur) => {
    if (gameRunning()) throw fail('Close Dungeon Defenders first. The game would overwrite your changes.');
    if (typeof version !== 'string' || !version) throw fail('A write needs the "version" from the preview (it proves the save has not changed since you read it). Preview again, then write with that version.');
    if (version !== cur.version) throw fail('The save changed since you opened it. Reload the page and try again.');
  };
  // Writes (all copies, after a backup) once the result passes the read-back and re-check.
  function commit(cur, outRaw, expectShape) {
    const out = S.pack(outRaw, cur.unknown);
    const back = S.unpack(out).raw;
    const got = shapeOf(S.parse(back));
    if (!same(got, expectShape)) { if (process.env.DDF_DEBUG) console.error(JSON.stringify(got), JSON.stringify(expectShape)); throw fail('The new save did not read back correctly, so nothing was written.'); }
    const copies = saves.copies(cur.file);
    saves.backup(copies, String(Date.now()));
    for (const f of copies) safe.write(f, out);
    return { backup: saves.list().at(-1), version: safe.hash(out) };
  }

  // ---- reading
  function overview() {
    const cur = loadSave();
    const { d, gear } = describe(cur.raw, catalog);
    const brief = (it, id) => {
      const v = it.values, t = catalog?.(v.EquipmentTemplate);
      return { id, name: nameOf(v), template: v.EquipmentTemplate, type: t?.type || null, level: v.Level, maxLevel: v.MaxEquipmentLevel, quality: v.NameIndex_QualityDescriptor, known: catalog ? !!t : null };
    };
    const itemIndex = new Map(d.items.map((it, i) => [it, i]));
    return {
      file: path.basename(path.dirname(cur.file)) + '/' + path.basename(cur.file), version: cur.version, running: !!gameRunning(),
      heroes: d.heroes.map((h, i) => {
        const v = h.values;
        return {
          id: i, name: v.HeroName, template: v.HeroTemplate, level: v.HeroLevel, experience: v.HeroExperience, mana: v.ManaPower, costume: v.CurrentCostumeIndex,
          stats: Object.fromEntries(HERO_MODS.map(f => [f, v[f]])), colors: ['C1', 'c2', 'C3'].map(c => v[c].slice(0, 3)),
          gear: gear[i].map(it => brief(it, itemIndex.get(it))),
        };
      }),
      box: d.groups.filter(g => g.kind === 'box').flatMap(g => g.items.map(it => brief(it, itemIndex.get(it)))),
      backups: saves.list().length,
    };
  }

  function heroBuild(id, { name, note } = {}) {
    const { d, gear } = describe(loadSave().raw, catalog);
    const h = d.heroes[id];
    if (!h) throw fail('No such hero in the save.');
    return makeBuild('hero', name || h.values.HeroName, heroToBuild(h.values), gear[id].map(it => itemToBuild(it.values)), note);
  }
  function itemBuild(id, { name, note } = {}) {
    const { d } = describe(loadSave().raw, catalog);
    const it = d.items[id];
    if (!it) throw fail('No such item in the save.');
    return makeBuild('item', name || nameOf(it.values), null, [itemToBuild(it.values)], note);
  }

  // ---- import planning (never writes)
  const raw = cur => cur.raw;
function plan(build, opts, cur) {
    const { d, gear } = describe(cur.raw, catalog);
    const mode = opts.mode === 'items' ? 'items' : 'hero';
    const issues = [], changes = [];
    const splices = [];
    let expect = shapeOf(d);
    const before = S.check(cur.raw, catalog);
    const idsTaken = d.items.map(i => i.values);
    const freshIds = values => {
      for (const k of ['EquipmentID1', 'EquipmentID2']) {
        let id;
        do id = rand(); while (idsTaken.some(o => Math.abs(o[k] - id) <= 256));
        values[k] = id;
      }
      idsTaken.push(values);
    };
    if (mode === 'items') {
      const box = d.groups.find(g => g.kind === 'box');
      if (!box) throw fail('Could not identify your item box for certain, so nothing can be added. Keep at least one item in the box and do not empty a shop shelf.');
      const items = opts.only === undefined ? build.items : build.items.filter((_, i) => [].concat(opts.only).includes(i));
      if (!items.length) throw fail('There is no item to add.');
      const made = items.map((src, i) => {
        const r = readItem(src, catalog, `item ${i + 1}`);
        issues.push(...r.issues);
        freshIds(r.values);
        changes.push({ action: 'add', where: 'item box', name: nameOf(r.values), template: r.values.EquipmentTemplate, level: r.values.Level, maxLevel: r.values.MaxEquipmentLevel });
        return r.values;
      });
      const end = box.items.at(-1).end;
      const count = Buffer.alloc(4); count.writeInt32LE(box.items.length + made.length);
      splices.push({ from: end, to: end, data: Buffer.concat(made.map(v => rec(ITEM_FIELDS, v))) }, { from: box.countAt, to: box.countAt + 4, data: count });
      expect = { ...expect, lists: expect.lists.map(l => l[0] === 'box' ? ['box', l[1] + made.length] : l) };
      return { mode, issues, changes, splices, expect, before, newGear: made };
    }
    // hero slot
    if (build.kind !== 'hero') throw fail('This build is a single item. Import it as items into the item box.');
    // slot: the number of a hero in the save (replace it) or 'new' (add a hero after the last one)
    const isNew = opts.slot === 'new';
    const slotId = isNew ? d.heroes.length : opts.slot;
    const slot = isNew ? { values: { ...d.heroes[0]?.values, EquipmentCount: 0 } } : d.heroes[slotId];
    if (!isNew && (!Number.isInteger(slotId) || !slot)) throw fail('Choose which hero slot to replace, or add a new hero.');
    if (isNew) {
      if (!d.heroes.length) throw fail('The save has no hero to copy the layout from, so a hero cannot be added.');
      if (raw(cur).readInt32LE(d.heroes[0].start - 4) !== d.heroes.length) throw fail('The hero count in the save is not where it was measured, so a hero cannot be added to this save.');
      if (d.heroes.length >= MAX_HEROES) throw fail(`The save already has ${d.heroes.length} heroes (the most this tool adds is ${MAX_HEROES}).`);
    }
    const r = readHero(build.hero, catalog, slot.values);
    issues.push(...r.issues);
    const nv = { ...slot.values, ...r.values };
    if (isNew) {
      // a new hero needs ids of its own (0..63999, the range the game uses)
      const used = new Set(d.heroes.map(h => [h.values.GUID1, h.values.GUID2, h.values.GUID3, h.values.GUID4].join()));
      let g;
      do g = [1, 2, 3, 4].map(() => crypto.randomInt(0, 64000)); while (used.has(g.join()));
      [nv.GUID1, nv.GUID2, nv.GUID3, nv.GUID4] = g;
      nv.IsInitialized = 1; nv.EquipmentCount = 0;
    }
    if (opts.keepName && !isNew) nv.HeroName = slot.values.HeroName;
    const gearOnly = !!opts.keepGear && !isNew;
    const oldGear = isNew ? [] : gear[slotId];
    let newGear = oldGear.map(g => g.values);
    if (!gearOnly) {
      newGear = build.items.map((src, i) => {
        const x = readItem(src, catalog, `gear ${i + 1}`);
        issues.push(...x.issues);
        return x.values;
      });
      // ids are made fresh so two copies of a build never share ids
      newGear.forEach(v => freshIds(v));
    }
    // field diff
    for (const [name] of HERO_F) {
      if (HERO_SKIP.has(name)) continue;
      if (isNew) { if (['HeroName', 'HeroTemplate', 'HeroLevel', 'HeroExperience'].includes(name)) changes.push({ action: 'add hero', field: name, to: clean(nv[name]) }); continue; }
      if (!same(clean(slot.values[name]), clean(nv[name]))) changes.push({ action: 'set', field: name, from: clean(slot.values[name]), to: clean(nv[name]) });
    }
    if (!gearOnly) {
      for (const g of oldGear) changes.push({ action: 'remove', where: 'worn', name: nameOf(g.values), template: g.values.EquipmentTemplate });
      for (const v of newGear) changes.push({ action: 'add', where: 'worn', name: nameOf(v), template: v.EquipmentTemplate, level: v.Level, maxLevel: v.MaxEquipmentLevel });
    }
    // layout (measured on saves written by the game): hero record, its own int32 count of worn items, the items
    const wornNow = gearOnly ? oldGear.map(g => g.values) : newGear;
    const count = Buffer.alloc(4); count.writeInt32LE(wornNow.length);
    const data = Buffer.concat([rec(HERO_F, nv), count, ...wornNow.map(v => rec(ITEM_FIELDS, v))]);
    const unitEnd = h => { const g = d.groups.find(x => x.kind === 'equipped' && x.hero === d.heroes.indexOf(h)); return g ? g.items.at(-1).end : h.end + 4; };
    if (isNew) {
      const at = unitEnd(d.heroes.at(-1));
      const heroCount = Buffer.alloc(4); heroCount.writeInt32LE(d.heroes.length + 1);
      splices.push({ from: at, to: at, data }, { from: d.heroes[0].start - 4, to: d.heroes[0].start, data: heroCount });
      expect = { ...expect, heroes: expect.heroes + 1, equipped: [...expect.equipped, wornNow.length] };
      changes.unshift({ action: 'new hero slot', slot: slotId });
    } else {
      splices.push({ from: slot.start, to: unitEnd(slot), data });
      expect = { ...expect, equipped: expect.equipped.map((n, i) => i === slotId ? wornNow.length : n) };
    }
    return { mode, issues, changes, splices, expect, before, slotId, newGear, newHero: nv };
  }

  // after the splice: what would the game complain about that it did not before
  function verifyPlan(p, cur) {
    const out = applySplices(cur.raw, p.splices);
    const after = S.check(out, catalog);
    const fresh = newProblems(p.before, after);
    return { out, after, fresh, blocks: fresh.filter(i => i.level === 'BLOCK'), warns: fresh.filter(i => i.level !== 'BLOCK') };
  }

  function importBuild(b) {
    const parsed = b.code ? decode(b.code) : b.json !== undefined ? normalizeBuild(b.json) : b.lib ? normalizeBuild(lib(b.lib).build) : null;
    if (!parsed) throw fail('Give a build: a code, JSON text or a library entry.');
    const cur = loadSave();
    const dry = b.dryRun !== false;
    const p = plan(parsed.build, b, cur);
    const v = verifyPlan(p, cur);
    const errors = p.issues.filter(i => i.level === 'ERROR' || i.level === 'BLOCK');
    const blocking = [...errors.map(e => ({ rule: e.level === 'BLOCK' ? 'H4' : 'ERROR', message: `${e.where}: ${e.field}: ${e.message}` })), ...v.blocks.map(x => ({ rule: x.rule, message: x.message }))];
    const hard = blocking.filter(x => !OVERRIDABLE.has(x.rule));
    const report = {
      dryRun: dry, mode: p.mode, build: { kind: parsed.build.kind, name: parsed.build.name, items: parsed.build.items.length },
      changes: p.changes, adjustments: p.issues.filter(i => i.level === 'CLAMP'), warnings: [...parsed.warnings, ...p.issues.filter(i => i.level === 'WARN').map(i => `${i.where}: ${i.field}: ${i.message}`), ...v.warns.map(x => x.message)],
      blocking, canWrite: !hard.length && (!blocking.length || !!b.override), overridable: !!blocking.length && !hard.length, version: cur.version,
    };
    if (dry) return report;
    guardWrite(b.version, cur);
    if (hard.length) throw fail('Not written: ' + hard.map(x => x.message).join(' '), { report });
    if (blocking.length && !b.override) throw fail('Not written: ' + blocking.map(x => x.message).join(' '), { report, overridable: true });
    return { ...report, dryRun: false, written: true, ...commit(cur, v.out, p.expect) };
  }

  // ---- health check
  const BAD_FLOAT = [];
  function healthScan(raw) {
    const d = S.parse(raw);
    const issues = S.check(raw, catalog).map(i => ({ ...i, fixable: i.level === 'FIX' || i.rule === 'I9' || i.rule === 'H9' }));
    // stats outside what the game reads, and numbers that are not numbers
    d.items.forEach((it, id) => {
      const v = it.values;
      v.StatModifiers.forEach((x, k) => { if (Math.abs(x - BIAS) > STAT_LIMIT) issues.push({ level: 'WARN', rule: 'B1', target: 'item', id, field: 'StatModifiers', message: `${nameOf(v)}: stat ${k + 1} is ${x - BIAS}, beyond ±${STAT_LIMIT}.`, fixable: true }); });
      for (const [n, t, dim] of ITEM_FIELDS) if (t === 'Float' || t === 'Struct') if (![].concat(v[n]).flat().every(Number.isFinite))
        issues.push({ level: 'FIX', rule: 'B2', target: 'item', id, field: n, message: `${nameOf(v)}: ${label(n)} is not a number.`, fixable: true });
      if (v.Level > v.MaxEquipmentLevel * 1 && v.MaxEquipmentLevel >= 1) { /* covered by I5 */ }
    });
    d.heroes.forEach((h, id) => {
      for (const [n, t] of HERO_F) if ((t === 'Float' || t === 'Struct') && ![].concat(h.values[n]).flat().every(Number.isFinite))
        issues.push({ level: 'FIX', rule: 'B2', target: 'hero', id, field: n, message: `${h.values.HeroName}: ${label(n)} is not a number.`, fixable: true });
    });
    return issues;
  }
  function health() {
    const cur = loadSave();
    const issues = healthScan(cur.raw);
    return { version: cur.version, running: !!gameRunning(), issues, fixable: issues.filter(i => i.fixable).length, counts: ['BLOCK', 'FIX', 'WARN'].map(l => [l, issues.filter(i => i.level === l).length]) };
  }
  // The editor's repair (levels, colours, ids of the repaired rules...) plus new ids for duplicates, stat clamps and bad floats.
  function fixPlan(raw) {
    let out = S.modify(raw, { repair: true }, { catalog, report: [] });
    const d = S.parse(out);
    const splices = [], notes = [];
    const taken = d.items.map(i => i.values);
    const seen = new Set();
    d.items.forEach((it, id) => {
      const v = { ...it.values };
      let dirty = false;
      const key = Math.fround(v.EquipmentID1) + ':' + Math.fround(v.EquipmentID2);
      if ((!v.EquipmentID1 && !v.EquipmentID2) || seen.has(key)) {
        for (const k of ['EquipmentID1', 'EquipmentID2']) { let n; do n = rand(); while (taken.some(o => Math.abs(o[k] - n) <= 256)); v[k] = n; }
        taken.push(v); dirty = true; notes.push(`${nameOf(v)}: new item id.`);
      }
      seen.add(Math.fround(v.EquipmentID1) + ':' + Math.fround(v.EquipmentID2));
      if (v.StatModifiers.some(x => Math.abs(x - BIAS) > STAT_LIMIT)) {
        v.StatModifiers = v.StatModifiers.map(x => Math.max(BIAS - STAT_LIMIT, Math.min(BIAS + STAT_LIMIT, x))); dirty = true; notes.push(`${nameOf(v)}: stats limited to ±${STAT_LIMIT}.`);
      }
      for (const [n, t, dim] of ITEM_FIELDS) if ((t === 'Float' || t === 'Struct') && ![].concat(v[n]).flat().every(Number.isFinite)) {
        v[n] = t === 'Struct' ? [0, 0, 0, 1] : (n === 'WeaponDrawScaleMultiplier' || n === 'WeaponSwingSpeedMultiplier' ? 1 : 0); dirty = true; notes.push(`${nameOf(v)}: ${label(n)} reset.`);
      }
      if (dirty) splices.push({ from: it.start, to: it.end, data: rec(ITEM_FIELDS, v) });
    });
    const gseen = new Set();
    d.heroes.forEach(h => {
      const v = { ...h.values };
      let dirty = false;
      const g = [v.GUID1, v.GUID2, v.GUID3, v.GUID4].join();
      if (gseen.has(g) || ![v.GUID1, v.GUID2, v.GUID3, v.GUID4].every(x => x >= 0 && x < 64000)) {
        [v.GUID1, v.GUID2, v.GUID3, v.GUID4] = [0, 1, 2, 3].map(() => crypto.randomInt(1, 64000)); dirty = true; notes.push(`${v.HeroName}: new hero id.`);
      }
      gseen.add([v.GUID1, v.GUID2, v.GUID3, v.GUID4].join());
      for (const [n, t] of HERO_F) if ((t === 'Float' || t === 'Struct') && ![].concat(v[n]).flat().every(Number.isFinite)) { v[n] = [0, 0, 0, 1]; dirty = true; notes.push(`${v.HeroName}: ${label(n)} reset.`); }
      if (dirty) splices.push({ from: h.start, to: h.end, data: rec(HERO_F, v) });
    });
    if (splices.length) out = applySplices(out, splices);
    return { out, notes };
  }
  function fix(b) {
    const cur = loadSave();
    const before = healthScan(cur.raw);
    const { out, notes } = fixPlan(cur.raw);
    const after = healthScan(out);
    const changed = !out.equals(cur.raw);
    const report = {
      dryRun: b.dryRun !== false, changed, notes, version: cur.version,
      fixes: S.check(cur.raw, catalog).filter(i => i.level === 'FIX').map(i => i.message), before: before.length, after: after.length,
      remaining: after.map(i => ({ level: i.level, rule: i.rule, message: i.message })),
      newBlocks: newProblems(S.check(cur.raw, catalog), S.check(out, catalog)).filter(i => i.level === 'BLOCK').map(i => i.message),
    };
    if (report.dryRun) return report;
    guardWrite(b.version, cur);
    if (!changed) return { ...report, written: false };
    if (report.newBlocks.length) throw fail('Not written: the fix would cause ' + report.newBlocks.join(' '));
    return { ...report, written: true, ...commit(cur, out, shapeOf(S.parse(cur.raw))) };
  }

  // ---- library
  const idOk = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,63}$/.test(id);
  const fileOf = id => { if (!idOk(id)) throw fail('Bad library id.'); return path.join(dir, id + '.json'); };
  function lib(id) {
    const f = fileOf(id);
    if (!fs.existsSync(f)) throw fail('That build is not in the library.');
    return safe.readJson(f, null) || (() => { throw fail('That library file is damaged.'); })();
  }
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const tagsOf = t => [...new Set([].concat(t ?? []).flatMap(x => String(x).split(',')).map(x => x.trim().toLowerCase().slice(0, 24)).filter(Boolean))].slice(0, 12);
  const entry = (id, name, build, tags, notes, created) => ({ id, name, tags, notes, created: created || new Date().toISOString(), updated: new Date().toISOString(), build });
  function libSave(b) {
    const src = b.hero !== undefined ? heroBuild(b.hero, b) : b.item !== undefined ? itemBuild(b.item, b)
      : b.code ? decode(b.code).build : b.json !== undefined ? normalizeBuild(b.json).build : null;
    if (!src) throw fail('Choose what to save: a hero, an item, a code or JSON.');
    if (b.name) src.name = String(b.name).slice(0, 60);
    fs.mkdirSync(dir, { recursive: true });
    let id;
    do id = (slug(src.name) || 'build') + '-' + crypto.randomBytes(3).toString('hex'); while (fs.existsSync(fileOf(id)));
    const e = entry(id, src.name, src, tagsOf(b.tags), String(b.notes || '').slice(0, 2000));
    safe.write(fileOf(id), JSON.stringify(e, null, 1));
    return libItem(e);
  }
  const libItem = e => ({ id: e.id, name: e.name, kind: e.build.kind, tags: e.tags, notes: e.notes, created: e.created, updated: e.updated, items: e.build.items.length, template: e.build.hero?.HeroTemplate || e.build.items[0]?.EquipmentTemplate, level: e.build.hero?.HeroLevel });
  function libList() {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => /\.json$/.test(n) && idOk(n.slice(0, -5))).map(n => {
      try { const e = safe.readJson(path.join(dir, n), null); return e?.build ? libItem(e) : null; } catch { return null; }
    }).filter(Boolean).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  }
  function libEdit(b) {
    const e = lib(b.id);
    if (b.name !== undefined) { e.name = String(b.name).trim().slice(0, 60); if (!e.name) throw fail('A name is needed.'); e.build.name = e.name; }
    if (b.tags !== undefined) e.tags = tagsOf(b.tags);
    if (b.notes !== undefined) e.notes = String(b.notes).slice(0, 2000);
    e.updated = new Date().toISOString();
    safe.write(fileOf(b.id), JSON.stringify(e, null, 1));
    return libItem(e);
  }
  function libDelete(b) {
    const f = fileOf(b.id);
    if (!fs.existsSync(f)) throw fail('That build is not in the library.');
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(f, path.join(trash, `${b.id}-${Date.now()}.json`)); // kept aside, not destroyed
    return { ok: true };
  }
  function libDuplicate(b) {
    const e = lib(b.id);
    return libSave({ json: e.build, name: (b.name || e.name + ' copy'), tags: e.tags, notes: e.notes });
  }

  // ---- compare
  function resolve(ref) {
    const [kind, id] = String(ref || '').split(':');
    if (kind === 'lib') return normalizeBuild(lib(id).build).build;
    if (kind === 'hero') return heroBuild(+id);
    if (kind === 'item') return itemBuild(+id);
    throw fail('Pick two builds to compare.');
  }
  function compare(aRef, bRef) {
    const A = resolve(aRef), B = resolve(bRef);
    const keyed = b => {
      const seen = new Map();
      return b.items.map(it => {
        const base = typeOf(catalog, it.EquipmentTemplate) || it.EquipmentTemplate.split('.').pop();
        const n = seen.get(base) || 0; seen.set(base, n + 1);
        return { key: n ? `${base} #${n + 1}` : base, it };
      });
    };
    const diff = (x, y, names) => names.map(n => ({ field: n, a: x?.[n], b: y?.[n], same: same(x?.[n], y?.[n]) }));
    const heroNames = HERO_F.filter(f => !HERO_SKIP.has(f[0])).map(f => f[0]);
    const hero = A.hero || B.hero ? diff(A.hero || {}, B.hero || {}, heroNames).filter(r => !(r.a === undefined && r.b === undefined)) : [];
    const ka = keyed(A), kb = keyed(B), keys = [...new Set([...ka.map(x => x.key), ...kb.map(x => x.key)])];
    const items = keys.map(key => {
      const a = ka.find(x => x.key === key)?.it, b = kb.find(x => x.key === key)?.it;
      const names = ITEM_FIELDS.map(f => f[0]).filter(n => !ITEM_SKIP.has(n));
      const fields = a && b ? diff(a, b, names).filter(r => !r.same).map(r => ({ ...r, a: r.a === undefined ? 0 : r.a, b: r.b === undefined ? 0 : r.b })) : [];
      return { key, a: a ? nameOf(a) : null, b: b ? nameOf(b) : null, templateA: a?.EquipmentTemplate, templateB: b?.EquipmentTemplate, same: !!a && !!b && !fields.length, fields };
    });
    const differences = hero.filter(r => !r.same).length + items.reduce((n, i) => n + (i.a && i.b ? i.fields.length : 1), 0);
    return { a: { name: A.name, kind: A.kind }, b: { name: B.name, kind: B.kind }, hero, items, differences };
  }

  // ---- routing
  const needGame = () => { if (gameRunning()) throw fail('Close Dungeon Defenders first. The game would overwrite your changes.'); };
  return {
    get(p, q) {
      if (!p.startsWith('/api/buildlib/')) return undefined;
      const r = p.slice('/api/buildlib/'.length);
      if (r === 'state') { let s = null, err = null; try { s = overview(); } catch (e) { err = e.message; } return { save: s, saveError: err, library: libList(), running: !!gameRunning(), prefix: PREFIX }; }
      if (r === 'export') {
        const build = q.get('item') !== null && q.get('item') !== '' ? itemBuild(+q.get('item')) : q.get('lib') ? lib(q.get('lib')).build : heroBuild(+q.get('hero'));
        return { build, code: encode(build) };
      }
      if (r === 'lib') return lib(q.get('id'));
      if (r === 'health') return health();
      if (r === 'compare') return compare(q.get('a'), q.get('b'));
      return undefined;
    },
    post(p, b) {
      if (!p.startsWith('/api/buildlib/')) return undefined;
      const r = p.slice('/api/buildlib/'.length);
      if (r === 'decode') { const x = b.code ? decode(b.code) : normalizeBuild(b.json); return { build: x.build, warnings: x.warnings, code: encode(x.build) }; }
      if (r === 'save') return libSave(b);
      if (r === 'edit') return libEdit(b);
      if (r === 'delete') return libDelete(b);
      if (r === 'duplicate') return libDuplicate(b);
      if (r === 'import') { if (b.dryRun === false) needGame(); return importBuild(b); }
      if (r === 'fix') { if (b.dryRun === false) needGame(); return fix(b); }
      return undefined;
    },
    core: { encode, decode, normalizeBuild, itemToBuild, heroToBuild, readItem, readHero, importBuild, health, fix, overview, heroBuild, itemBuild, libSave, libList, libEdit, libDelete, libDuplicate, lib, compare, crc32, shapeOf, healthScan },
  };
}

module.exports = create;
module.exports.internals = { PREFIX, FORMAT, VERSION };
