'use strict';
// Reads and writes DunDefHeroes.dun: owned items and heroes.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const safe = require('./safe');
const XP = require('../web/xp.js');
const schema = require('./save-schema.json'); // field order taken from the game's own structs

const VERSION = 49;
const BIAS = 127; // these are stored as value + 127
const BIASED = new Set(['StatModifiers', 'DamageReductionPercentage', 'WeaponNumberOfProjectilesBonus', 'WeaponBlockingBonus',
  'WeaponReloadSpeedBonus', 'WeaponKnockbackBonus', 'WeaponChargeSpeedBonus', 'WeaponShotsPerSecondBonus']);

// What the editor may change.
const ITEM_FIELDS = ['StatModifiers', 'DamageReductionPercentage', 'WeaponDamageBonus', 'WeaponAltDamageBonus', 'WeaponAdditionalDamageAmount',
  'WeaponNumberOfProjectilesBonus', 'WeaponSpeedOfProjectilesBonus', 'WeaponShotsPerSecondBonus', 'WeaponClipAmmoBonus', 'WeaponReloadSpeedBonus',
  'WeaponKnockbackBonus', 'WeaponChargeSpeedBonus', 'WeaponBlockingBonus', 'WeaponDrawScaleMultiplier', 'Level', 'MaxEquipmentLevel',
  'UserEquipmentName', 'Description', 'PrimaryColorOverride', 'SecondaryColorOverride'];
const HERO_FIELDS = ['HeroName', 'HeroLevel', 'HeroExperience', 'ManaPower', 'HeroHealthModifier', 'HeroSpeedModifier', 'HeroDamageModifier',
  'HeroCastingModifier', 'HeroAbilityOneModifier', 'HeroAbilityTwoModifier', 'HeroDefenseHealthModifier', 'HeroDefenseAttackRateModifier',
  'HeroDefenseDamageModifier', 'HeroDefenseAreaOfEffectModifier', 'C1', 'c2', 'C3'];

const TABLE = Array.from({ length: 256 }, (_, i) => {
  let c = i << 24;
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  return c >>> 0;
});
function crc(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = ((c << 8) ^ TABLE[(c >>> 24) ^ b]) >>> 0;
  return (~c) >>> 0;
}

/**
 * Opens a DunDefHeroes.dun file: checks the version and inflates the payload.
 * @param {Buffer} file @returns {{raw: Buffer, unknown: number}} raw payload and the header value pack() must carry over
 */
function unpack(file) {
  if (file.readUInt32LE(0) !== VERSION) throw new Error('Unsupported save version ' + file.readUInt32LE(0));
  if (crc(file.subarray(20)) !== file.readUInt32LE(16)) throw new Error('The save file checksum does not match.');
  const blockSize = file.readUInt32LE(24), total = file.readUInt32LE(32);
  const count = Math.ceil(total / blockSize);
  let p = 36 + count * 8;
  const parts = [];
  for (let i = 0; i < count; i++) {
    const size = file.readUInt32LE(36 + i * 8);
    parts.push(zlib.inflateSync(file.subarray(p, p + size)));
    p += size;
  }
  return { unknown: file.readUInt32LE(4), raw: Buffer.concat(parts) };
}

// `unknown` is a header value whose meaning we have not worked out; it is carried over unchanged.
/** Inverse of unpack: compresses the payload in blocks, with the CRCs the game checks. @param {Buffer} raw @param {number} unknown @returns {Buffer} */
function pack(raw, unknown) {
  const blockSize = 0x20000;
  const blocks = [];
  for (let o = 0; o < raw.length; o += blockSize) {
    const data = raw.subarray(o, o + blockSize);
    blocks.push({ data: zlib.deflateSync(data), size: data.length });
  }
  const table = Buffer.alloc(16 + blocks.length * 8);
  table.writeUInt32LE(0x9e2a83c1, 0);
  table.writeUInt32LE(blockSize, 4);
  table.writeUInt32LE(blocks.reduce((n, b) => n + b.data.length, 0), 8);
  table.writeUInt32LE(raw.length, 12);
  blocks.forEach((b, i) => { table.writeUInt32LE(b.data.length, 16 + i * 8); table.writeUInt32LE(b.size, 20 + i * 8); });
  const body = Buffer.concat([table, ...blocks.map(b => b.data)]);
  const head = Buffer.alloc(20);
  [VERSION, unknown, raw.length, body.length, crc(body)].forEach((v, i) => head.writeUInt32LE(v, i * 4));
  return Buffer.concat([head, body]);
}

function readRecord(raw, fields, start) {
  let o = start;
  const values = {}, spans = {};
  for (const [name, type, dim] of fields) {
    const list = [], at = o;
    for (let i = 0; i < dim; i++) {
      if (type === 'Int') { list.push(raw.readInt32LE(o)); o += 4; }
      else if (type === 'Float') { list.push(raw.readFloatLE(o)); o += 4; }
      else if (type === 'Byte' || type === 'Bool') { if (o >= raw.length) throw new RangeError(); list.push(raw[o]); o += 1; }
      else if (type === 'Struct') { list.push([0, 4, 8, 12].map(k => raw.readFloatLE(o + k))); o += 16; }
      else {
        const n = raw.readInt32LE(o);
        if (n === 0) { list.push(''); o += 4; }
        else if (n > 0 && n < 4000 && raw[o + 3 + n] === 0) { list.push(raw.toString('latin1', o + 4, o + 3 + n)); o += 4 + n; }
        else if (n < 0 && n > -4000 && o + 4 - 2 * n <= raw.length) { list.push(raw.toString('utf16le', o + 4, o + 2 - 2 * n)); o += 4 - 2 * n; }
        else throw new RangeError('not a string');
      }
    }
    values[name] = dim === 1 ? list[0] : list;
    spans[name] = [at, o];
  }
  return { values, spans, start, end: o };
}

function writeValue(type, v) {
  if (type === 'Str') {
    if (!v) return Buffer.alloc(4);
    const wide = /[^\x00-\xff]/.test(v);
    const text = Buffer.from(v + '\0', wide ? 'utf16le' : 'latin1');
    const n = Buffer.alloc(4); n.writeInt32LE(wide ? -(v.length + 1) : text.length);
    return Buffer.concat([n, text]);
  }
  if (type === 'Byte' || type === 'Bool') return Buffer.from([v]);
  const b = Buffer.alloc(type === 'Struct' ? 16 : 4);
  if (type === 'Int') b.writeInt32LE(v);
  else if (type === 'Float') b.writeFloatLE(v);
  else v.forEach((x, i) => b.writeFloatLE(x, i * 4));
  return b;
}
const writeRecord = (fields, values) => Buffer.concat(fields.flatMap(([name, type, dim]) =>
  (dim === 1 ? [values[name]] : values[name]).map(v => writeValue(type, v))));

const isTemplate = s => /^[\w-]+(\.[\w-]+)+$/.test(s);

// Finds every hero and item. Items sit in lists that are prefixed by their length.
/** Locates every hero and item in a save payload. @param {Buffer} raw @returns {{heroes: object[], items: object[], groups: object[]}} */
function parse(raw) {
  const heroes = [], items = [];
  const eqF = schema.EquipmentSaveInfo, heroF = schema.HeroSaveInfo;
  for (let o = 32; o < raw.length - 300;) {
    let r = null, hero = false;
    try {
      const e = readRecord(raw, eqF, o);
      const v = e.values;
      if (v.IsInitialized === 1 && isTemplate(v.EquipmentTemplate) && v.FolderID >= -1 && v.FolderID < 100000 && v.WeaponDrawScaleMultiplier >= 0 && v.WeaponDrawScaleMultiplier < 1000) r = e;
    } catch { /* not an item here */ }
    if (!r) try {
      const h = readRecord(raw, heroF, o);
      const v = h.values;
      if (v.IsInitialized === 1 && v.HeroName && /HeroTemplate/i.test(v.HeroTemplate) && v.EquipmentCount >= 0 && v.EquipmentCount < 64) { r = h; hero = true; }
    } catch { /* not a hero here */ }
    if (!r) { o++; continue; }
    (hero ? heroes : items).push(r);
    o = r.end;
  }
  // group items into their lists
  const groups = [];
  for (const it of items) {
    const g = groups.at(-1);
    if (g && g.items.at(-1).end === it.start) g.items.push(it);
    else groups.push({ items: [it] });
  }
  // The save lists the item box first, then the three shop shelves. With fewer lists
  // than that we cannot tell which is which (for example an empty box), so none is the box.
  // Worn gear (measured on saves the game wrote itself with two heroes wearing items): each hero record is followed by its OWN int32 item
  // count and then that many items. The record's EquipmentCount field stays 0 there and is not the count. A hero without gear has a 0 there.
  const ownerOf = g => heroes.findIndex(h => h.end + 4 === g.items[0].start && raw.readInt32LE(h.end) === g.items.length);
  const loose = groups.filter(g => ownerOf(g) < 0);
  for (const g of groups) {
    const first = g.items[0].start;
    const owner = ownerOf(g);
    if (owner >= 0) { g.kind = 'equipped'; g.hero = owner; g.countAt = heroes[owner].end; }
    else {
      g.countAt = raw.readInt32LE(first - 4) === g.items.length ? first - 4 : null;
      g.kind = g === loose[0] && loose.length >= 4 && g.countAt !== null ? 'box' : 'shop';
    }
  }
  return { heroes, groups, items: groups.flatMap(g => g.items.map(i => Object.assign(i, { group: g }))) };
}

const shown = (name, v) => BIASED.has(name) ? (Array.isArray(v) ? v.map(x => x - BIAS) : v - BIAS) : v;

function view(rec, allowed, extra) {
  return { ...extra, values: Object.fromEntries(allowed.map(n => [n, shown(n, rec.values[n])])) };
}

// Validates user input and converts it to the stored form.
function stored(name, type, input) {
  if (type === 'Str') {
    if (typeof input !== 'string' && typeof input !== 'number') throw new Error(name + ' must be text');
    const s = String(input);
    if (s.length > 200) throw new Error(name + ' is too long');
    if (name === 'HeroName' && !s.trim()) throw new Error('A hero needs a name.');
    if (name === 'HeroName' && s.length > 32) throw new Error('A hero name can have at most 32 characters (the game cuts it there).');
    return s;
  }
  if (type === 'Struct') {
    if (!Array.isArray(input) || input.length !== 4 || !input.every(Number.isFinite)) throw new Error('Bad color');
    return input.map(Number);
  }
  if (typeof input === 'string' ? !input.trim() : typeof input !== 'number') throw new Error(`${name}: not a number`);
  let n = Number(input);
  if (!Number.isFinite(n)) throw new Error(`${name}: not a number`);
  if (name === 'HeroLevel' && !(n >= 1 && n <= XP.LEVEL_CAP)) throw new Error(`Hero level must be between 1 and ${XP.LEVEL_CAP}.`);
  if (name === 'HeroExperience' && !(n >= 0 && n <= XP.expForNext(XP.LEVEL_CAP))) throw new Error(`Experience must be between 0 and ${XP.expForNext(XP.LEVEL_CAP)}.`);
  if (name === 'MaxEquipmentLevel' && !(n >= 1 && n <= 1000)) throw new Error('Max upgrade level must be between 1 and 1000.');
  if (name === 'Level' && n < 1) throw new Error('Upgrade level must be at least 1.');
  if (/^Hero.*Modifier$/.test(name) && n < 0) throw new Error(`${label(name)} cannot be negative.`);
  if (name === 'ManaPower' && n < 0) throw new Error('Mana cannot be negative.');
  if (type === 'Float') {
    if (name === 'WeaponDrawScaleMultiplier' && !(n > 0 && n <= 50)) throw new Error('Size must be above 0 and at most 50.');
    return n;
  }
  n = Math.round(n) + (BIASED.has(name) ? BIAS : 0);
  const [lo, hi] = type === 'Byte' ? [0, 255] : [-2147483648, 2147483647];
  if (n < lo || n > hi) throw new Error(`${label(name)} must be between ${lo - (BIASED.has(name) ? BIAS : 0)} and ${hi - (BIASED.has(name) ? BIAS : 0)}`);
  return n;
}
const label = n => n.replace(/([a-z])([A-Z])/g, '$1 $2');

function apply(values, fields, allowed, name, index, input) {
  if (!allowed.includes(name)) throw new Error('Cannot edit ' + name);
  const [, type, dim] = fields.find(f => f[0] === name);
  if (dim === 1) values[name] = stored(name, type, input);
  else {
    if (!Number.isInteger(index) || index < 0 || index >= dim) throw new Error('Bad index');
    values[name] = values[name].slice();
    values[name][index] = stored(name, type, input);
  }
}

// ---- validation (rules from the game's own load code, see the notes per rule) ----
const HERO_MODS = HERO_FIELDS.slice(4, 14); // summed by DunDefHero.CheckPointAllocations, stat 1..10 in this order
const COLORS = ['C1', 'c2', 'C3'];
const LR_TABLE = [60, 45, 34, 27, 20, 14, 12, 10, 8, 6, 3, 0, 0, 74, 78, 83, 90, 93, 100, 100]; // EquipLevelRequirements by quality
const RESISTS = new Set(['DamageReductionPercentage']);
const WEAPON_ONLY = new Set(['WeaponDamageBonus', 'WeaponAltDamageBonus', 'WeaponAdditionalDamageAmount', 'WeaponNumberOfProjectilesBonus',
  'WeaponSpeedOfProjectilesBonus', 'WeaponShotsPerSecondBonus', 'WeaponClipAmmoBonus', 'WeaponReloadSpeedBonus', 'WeaponKnockbackBonus',
  'WeaponChargeSpeedBonus', 'WeaponBlockingBonus', 'WeaponDrawScaleMultiplier']);
const WEAPON_LIKE = new Set(['EQT_WEAPON', 'EQT_FAMILIAR']); // HeroEquipment.CopyStatsFromNetInfo reads weapon fields only for these
const STAT_LIMIT = 11500; // DunDefHero.GetStatModifier returns 0 above this
const OVERRIDABLE = new Set(['H4', 'H6', 'I16']);
const actual = (v, i) => v.StatModifiers[i] - BIAS;
const fround = Math.fround;

/*
 * Checks every hero and item. records: {heroes, items} of {id, values, touched, fix, fixColors}
 * items also carry {where, hero}. Values of records with fix (or fixColors for H1) are repaired in place.
 * catalog(path) -> {kind:'hero'|'equipment', costumes, colorSets, type, stackable, lrOffset} or null.
 */
function inspect(records, catalog) {
  const out = [];
  const say = (level, rule, rec, field, message) => out.push({ level, rule, target: rec.target, id: rec.id, field, message, touched: !!rec.touched, isNew: !!rec.isNew });
  const fixed = rec => rec.fix ? 'Repaired' : 'Will be repaired when you write';
  for (const h of records.heroes) {
    const v = h.values, name = `${v.HeroName}`;
    // H1: DunDefPlayer.SetMyCustomColors quits to the main menu on any channel above 2 or below 0
    for (const c of COLORS) {
      const bad = v[c].slice(0, 3).some(x => !(x >= 0 && x <= 2));
      if (!bad) continue;
      say('FIX', 'H1', h, c, `${name}: color ${c} [${v[c].slice(0, 3).map(x => +x.toFixed(3)).join(', ')}] is outside 0..2; the game kicks the hero to the main menu on spawn. ${h.fix || h.fixColors ? 'Clamped to 0..2' : 'Will be clamped to 0..2 when you write'}.`);
      if (h.fix || h.fixColors) v[c] = [...v[c].slice(0, 3).map(x => x > 2 ? 2 : x >= 0 ? x : 0), 1];
    }
    // H2: level is clamped to the cap on load
    if (!(Number.isInteger(v.HeroLevel) && v.HeroLevel >= 1 && v.HeroLevel <= XP.LEVEL_CAP)) {
      say('FIX', 'H2', h, 'HeroLevel', `${name}: level ${v.HeroLevel} is outside 1..${XP.LEVEL_CAP}. ${fixed(h)}.`);
      if (h.fix) v.HeroLevel = Math.max(1, Math.min(XP.LEVEL_CAP, Math.round(v.HeroLevel) || 1));
    }
    const level = Math.max(1, Math.min(XP.LEVEL_CAP, v.HeroLevel));
    // H3: experience should match the level
    const [lo, hi] = XP.expRange(level);
    if (v.HeroExperience < lo || v.HeroExperience > hi)
      say('WARN', 'H3', h, 'HeroExperience', `${name}: ${v.HeroExperience} experience does not match level ${level} (expected ${lo} to ${hi}).` +
        (v.HeroExperience > hi ? ' The game will hand out level-ups.' : ' The progress bar will be negative.'));
    // H4: more points spent than the level gives makes the game respec the hero
    const spent = HERO_MODS.reduce((n, f) => n + v[f], 0), budget = XP.budget(v.HeroLevel);
    const negative = HERO_MODS.filter(f => v[f] < 0);
    if (negative.length) say('BLOCK', 'H4', h, negative[0], `${name}: ${negative.map(label).join(', ')} is negative.`);
    if (spent > budget) say('BLOCK', 'H4', h, 'HeroHealthModifier', `${name}: ${spent} stat points spent but level ${v.HeroLevel} only gives ${budget}. The game would reset the hero (respec).`);
    // H5: the in-game stat screen stops at 1000 (speed 100)
    for (const f of HERO_MODS) if (v[f] > (f === 'HeroSpeedModifier' ? 100 : 1000))
      say('WARN', 'H5', h, f, `${name}: ${label(f)} ${v[f]} is above what the game lets you spend (${f === 'HeroSpeedModifier' ? 100 : 1000}).`);
    // H6: hero plus equipment above 11500 per stat counts as zero
    const gear = records.items.filter(i => i.where === 'equipped' && i.hero === h.id);
    HERO_MODS.forEach((f, k) => {
      const items = gear.map(i => actual(i.values, k + 1));
      const total = v[f] + items.reduce((n, x) => n + x, 0);
      const worst = v[f] + items.reduce((n, x) => n + (x > 0 ? Math.ceil(x * 1.4) : x), 0);
      const touched = h.touched || gear.some(i => i.touched);
      const rec = { ...h, touched };
      if (total > STAT_LIMIT) say('BLOCK', 'H6', rec, f, `${name}: ${label(f)} totals ${total} with equipment. Above ${STAT_LIMIT} the game treats it as 0.`);
      else if (worst > STAT_LIMIT) say('WARN', 'H6', rec, f, `${name}: ${label(f)} totals ${total}; with set bonuses it may pass ${STAT_LIMIT}, where the game treats it as 0.`);
      else if (total > 5000) say('WARN', 'H6', rec, f, `${name}: ${label(f)} totals ${total} with equipment.`);
    });
    // H7: the game keeps 32 characters
    if (v.HeroName.length > 32) {
      say('FIX', 'H7', h, 'HeroName', `${name}: name longer than 32 characters. ${fixed(h)}.`);
      if (h.fix) v.HeroName = v.HeroName.slice(0, 32);
    }
    // H8: an unknown hero class makes the hero (and its gear) disappear
    const t = catalog ? catalog(v.HeroTemplate) : undefined;
    if (catalog && t?.kind !== 'hero') say('WARN', 'H8', h, 'HeroTemplate', `${name}: hero class ${v.HeroTemplate} is not in Startup_INT. If the game cannot find it, the hero and its equipment are lost.`);
    // H9: hero ids
    const guid = [v.GUID1, v.GUID2, v.GUID3, v.GUID4];
    if (!guid.every(g => g >= 0 && g < 64000)) say('WARN', 'H9', h, 'GUID1', `${name}: hero id outside 0..63999.`);
    if (records.heroes.some(o => o !== h && [o.values.GUID1, o.values.GUID2, o.values.GUID3, o.values.GUID4].join() === guid.join()))
      say('WARN', 'H9', h, 'GUID1', `${name}: another hero has the same id.`);
    // H10: costume index must exist in the class
    const costumes = t?.costumes;
    if (v.CurrentCostumeIndex < 0 || (costumes && v.CurrentCostumeIndex >= costumes)) {
      say('FIX', 'H10', h, 'CurrentCostumeIndex', `${name}: costume ${v.CurrentCostumeIndex} does not exist. ${fixed(h)} (costume 1).`);
      if (h.fix) v.CurrentCostumeIndex = 0;
    }
    // H11: mana is replaced on spawn anyway; keep it in the normal range
    const manaMax = Math.max(20 + 20 * level, 40);
    if (v.ManaPower < 0 || v.ManaPower > manaMax) {
      say('FIX', 'H11', h, 'ManaPower', `${name}: mana ${v.ManaPower} is outside 0..${manaMax}. ${fixed(h)}.`);
      if (h.fix) v.ManaPower = Math.max(0, Math.min(manaMax, v.ManaPower));
    }
  }

  const ids = new Map();
  for (const it of records.items) {
    const v = it.values, t = catalog ? catalog(v.EquipmentTemplate) : undefined;
    const name = v.UserEquipmentName.trim() || v.EquipmentTemplate.split('.').pop();
    // I1: unknown templates give None entries
    if (catalog && t?.kind !== 'equipment') say(it.isNew ? 'BLOCK' : 'WARN', 'I1', it, 'EquipmentTemplate', `${name}: item template ${v.EquipmentTemplate} is not in Startup_INT.`);
    // I3: fields the item type ignores
    if (t?.type && it.changed) for (const f of it.changed) {
      if (RESISTS.has(f) && WEAPON_LIKE.has(t.type)) say('WARN', 'I3', it, f, `${name}: weapons and pets ignore resistances.`);
      if (WEAPON_ONLY.has(f) && !WEAPON_LIKE.has(t.type)) say('WARN', 'I3', it, f, `${name}: only weapons and pets use ${label(f)}.`);
    }
    // I5: 1 <= Level <= MaxEquipmentLevel
    if (v.Level < 1 || v.Level > Math.max(1, v.MaxEquipmentLevel)) {
      say('FIX', 'I5', it, 'Level', `${name}: upgrade level ${v.Level} is outside 1..${v.MaxEquipmentLevel}. ${fixed(it)}.`);
      if (it.fix) v.Level = Math.max(1, Math.min(Math.max(1, v.MaxEquipmentLevel), v.Level));
    }
    if (v.MaxEquipmentLevel > 550) say('WARN', 'I5', it, 'MaxEquipmentLevel', `${name}: max upgrade level above 550 can mark the item as an event item.`);
    // I6: quality picks from a 20 entry table
    const q = v.NameIndex_QualityDescriptor;
    if (q > 19) say('BLOCK', 'I6', it, 'NameIndex_QualityDescriptor', `${name}: quality ${q} is past the end of the game's table (0..19).`);
    // I7: level requirement against the hero wearing it
    const req = (v.ManualLR ? v.ManualLR : LR_TABLE[q] ?? 0) + (t?.lrOffset || 0);
    const owner = it.where === 'equipped' ? records.heroes.find(h => h.id === it.hero) : null;
    if (owner && req > owner.values.HeroLevel) say('WARN', 'I7', it, 'Level', `${name}: needs level ${req}, ${owner.values.HeroName} is level ${owner.values.HeroLevel}.`);
    // I8: the game rewrites ManualLR above 90 on quality 16 items
    if (v.ManualLR > 90 && q === 16 && v.StatEquipmentIDs[0] !== 1598025611)
      say('WARN', 'I8', it, 'ManualLR', `${name}: the game will change this item's quality on load (level requirement ${v.ManualLR}).`);
    // I9: ids must be set and unique (the game compares them as floats)
    if (!v.EquipmentID1 && !v.EquipmentID2) say('WARN', 'I9', it, 'EquipmentID1', `${name}: no item id; the game makes a new one every load.`);
    else {
      const key = fround(v.EquipmentID1) + ':' + fround(v.EquipmentID2);
      if (ids.has(key)) say('WARN', 'I9', it, 'EquipmentID1', `${name}: same id as ${ids.get(key)}.`);
      else ids.set(key, name);
    }
    // I11: color set must exist on the template
    const set = v.PrimaryColorSet >= 100 ? v.PrimaryColorSet - 100 : v.PrimaryColorSet;
    if (t?.colorSets > 0 && set >= t.colorSets) {
      say('FIX', 'I11', it, 'PrimaryColorSet', `${name}: color set ${set} does not exist (the item shows black). ${fixed(it)}.`);
      if (it.fix) v.PrimaryColorSet = 0;
    }
    // I14: size
    if (!(v.WeaponDrawScaleMultiplier > 0)) {
      say('FIX', 'I14', it, 'WeaponDrawScaleMultiplier', `${name}: size ${v.WeaponDrawScaleMultiplier} must be above 0. ${fixed(it)} (size 1).`);
      if (it.fix) v.WeaponDrawScaleMultiplier = 1;
    } else if (v.WeaponDrawScaleMultiplier < 0.3 || v.WeaponDrawScaleMultiplier > 5)
      say('WARN', 'I14', it, 'WeaponDrawScaleMultiplier', `${name}: size ${+v.WeaponDrawScaleMultiplier.toFixed(3)} is outside the normal 0.3 to 5.`);
    // I15: a stackable item with an empty stack is merged away on load
    if (t?.stackable && !((actual(v, 0) >> 4) & 63)) {
      say('FIX', 'I15', it, 'StatModifiers', `${name}: stack size 0. ${fixed(it)} (stack of 1).`);
      if (it.fix) { v.StatModifiers = v.StatModifiers.slice(); v.StatModifiers[0] = (1 << 4) + BIAS; }
    }
  }
  // I16: one item per slot (two weapons) on each hero
  for (const h of records.heroes) {
    const count = new Map();
    for (const it of records.items.filter(i => i.where === 'equipped' && i.hero === h.id)) {
      const type = catalog?.(it.values.EquipmentTemplate)?.type;
      if (!type) continue;
      count.set(type, [...(count.get(type) || []), it]);
    }
    for (const [type, list] of count) if (list.length > (type === 'EQT_WEAPON' ? 2 : 1))
      say('BLOCK', 'I16', { ...list.at(-1), touched: list.some(i => i.touched) }, 'EquipmentTemplate', `${h.values.HeroName} wears ${list.length} items of type ${type}; their stats add up for good.`);
  }
  return out;
}

const randomId = () => 1 + Math.floor(Math.random() * 1999999999);

/*
 * changes: [{target:'item'|'hero', id, field, index, value}]
 * give:    [{template, maxLevel, levelRequirement, set:[{field,index,value}]}]  (added to the item box)
 * repair:  apply every automatic fix to the whole save
 * override: write despite problems the user may accept (H4, H6, I16)
 * Hero colors are always kept in 0..2 (rule H1).
 */
function modify(raw, request = {}, { random = randomId, catalog, report = [] } = {}) {
  const { changes = [], give = [], repair = false, override = false } = request;
  if (!Array.isArray(changes) || !Array.isArray(give)) throw new Error('Bad request');
  const data = parse(raw);
  const copies = new Map();
  const values = rec => { if (!copies.has(rec)) copies.set(rec, { ...rec.values }); return copies.get(rec); };
  const changed = new Map();
  // a new level without its experience would leave the hero inconsistent
  const auto = changes.filter(c => c && c.target === 'hero' && c.field === 'HeroLevel' &&
    !changes.some(o => o && o.target === 'hero' && o.id === c.id && o.field === 'HeroExperience'))
    .map(c => ({ target: 'hero', id: c.id, field: 'HeroExperience', value: XP.expForLevel(Math.round(c.value)) }));
  for (const c of [...changes, ...auto]) {
    if (!c || typeof c !== 'object') throw new Error('Bad change');
    const isHero = c.target === 'hero';
    if (!isHero && c.target !== 'item') throw new Error('Bad change');
    const rec = (isHero ? data.heroes : data.items)[c.id];
    if (!rec || !Number.isInteger(c.id)) throw new Error('That entry is no longer in the save.');
    apply(values(rec), isHero ? schema.HeroSaveInfo : schema.EquipmentSaveInfo, isHero ? HERO_FIELDS : ITEM_FIELDS, c.field, c.index, c.value);
    changed.set(rec, (changed.get(rec) || new Set()).add(c.field));
  }

  const box = data.groups.find(g => g.kind === 'box');
  const added = give.map((g, gi) => {
    if (!g || typeof g !== 'object') throw new Error('Bad item to give');
    if (!box) throw new Error('Could not identify your item box for certain, so nothing was written. Keep at least one item in the box and do not empty a shop shelf, then try again.');
    if (typeof g.template !== 'string' || !isTemplate(g.template)) throw new Error('Bad item template');
    const t = catalog ? catalog(g.template) : undefined;
    if (catalog && t?.kind !== 'equipment') throw new Error(`${g.template} is not an item in this game.`);
    const v = JSON.parse(JSON.stringify(box.items[0].values));
    // a clean item: no bonuses until chosen
    for (const [name, type, dim] of schema.EquipmentSaveInfo) {
      if (BIASED.has(name)) v[name] = dim === 1 ? BIAS : Array(dim).fill(BIAS);
      else if (/^Weapon.*(Bonus|Amount|Index)$/.test(name) && type !== 'Float') v[name] = 0;
    }
    // nothing carries over from the item used as the pattern
    for (const [name, type, dim] of schema.EquipmentSaveInfo) {
      if (BIASED.has(name) || name === 'EquipmentTimeStamp') continue;
      const zero = type === 'Str' ? '' : type === 'Struct' ? [0, 0, 0, 1] : 0;
      v[name] = dim === 1 ? zero : Array.from({ length: dim }, () => zero);
    }
    // level requirement through ManualLR (quality 0 alone would need level 60)
    const lr = Math.round(Number(g.levelRequirement ?? 1));
    if (!(lr >= 1 && lr <= 90)) throw new Error('Level requirement must be between 1 and 90.');
    const maxLevel = Math.round(Number(g.maxLevel ?? 100));
    if (!(maxLevel >= 1 && maxLevel <= 1000)) throw new Error('Max upgrade level must be between 1 and 1000.');
    Object.assign(v, {
      IsInitialized: 1, DamageReductionIndex: [0, 1, 2, 3], bCanBeUpgraded: 1, AllowRenamingAtMaxUpgrade: 1,
      FolderID: -1, MinimumSellWorth: 1, MaximumSellWorth: 0, UserForgerName: ' ', EquipmentFeatureString: ' ',
      EquipmentTemplate: g.template, WeaponDrawScaleMultiplier: 1, WeaponSwingSpeedMultiplier: 1, Level: 1,
      MaxEquipmentLevel: maxLevel, ManualLR: lr,
      NameIndex_Base: 0, NameIndex_QualityDescriptor: 0, PrimaryColorSet: 0, SecondaryColorSet: 0,
      UserEquipmentName: ' ', Description: '', EquipmentID1: 0, EquipmentID2: 0,
      bIsLocked: 0, bCantBeSold: 0, StoredMana: 0,
    });
    if (t?.stackable) v.StatModifiers[0] = (1 << 4) + BIAS;
    if (g.set !== undefined && !Array.isArray(g.set)) throw new Error('Bad item values');
    for (const s of g.set || []) apply(v, schema.EquipmentSaveInfo, ITEM_FIELDS, s?.field, s?.index, s?.value);
    return { target: 'item', id: data.items.length + gi, values: v, where: 'box', touched: true, fix: true, isNew: true, changed: new Set((g.set || []).map(s => s.field)) };
  });
  // fresh ids, apart from every other item by more than float precision
  const taken = [...data.items.map(i => i.values), ...added.map(a => a.values)];
  for (const a of added) for (const k of ['EquipmentID1', 'EquipmentID2']) {
    let id;
    do id = random(); while (!(id >= 1 && id <= 2e9) || taken.some(o => o !== a.values && Math.abs(o[k] - id) <= 256));
    a.values[k] = id;
  }

  // equipping hero of an edited item is affected too (stat totals, slots)
  const touchedHeroes = new Set([...changed.keys()].filter(r => data.heroes.includes(r)));
  for (const rec of changed.keys()) if (rec.group?.kind === 'equipped') touchedHeroes.add(data.heroes[rec.group.hero]);
  const records = {
    heroes: data.heroes.map((rec, id) => ({ target: 'hero', id, rec, values: values(rec), touched: touchedHeroes.has(rec), fix: repair || touchedHeroes.has(rec), fixColors: true })),
    items: [...data.items.map((rec, id) => {
      const mine = repair || changed.has(rec);
      return { target: 'item', id, rec, values: mine ? values(rec) : rec.values, touched: changed.has(rec), fix: mine, changed: changed.get(rec), where: rec.group.kind, hero: rec.group.hero };
    }), ...added],
  };
  const issues = inspect(records, catalog);
  const blocks = issues.filter(i => i.level === 'BLOCK' && (i.touched || i.isNew));
  if (blocks.length && (!override || blocks.some(b => !OVERRIDABLE.has(b.rule)))) {
    const e = new Error('Not written: ' + blocks.map(b => `${b.message} (${b.rule})`).join(' '));
    e.issues = issues;
    e.overridable = blocks.every(b => OVERRIDABLE.has(b.rule));
    throw e;
  }
  report.push(...issues);

  const splices = [];
  for (const [rec, vals] of copies) {
    const fields = data.heroes.includes(rec) ? schema.HeroSaveInfo : schema.EquipmentSaveInfo;
    const bytes = writeRecord(fields, vals);
    if (!bytes.equals(raw.subarray(rec.start, rec.end))) splices.push({ from: rec.start, to: rec.end, data: bytes });
  }
  if (added.length) {
    const end = box.items.at(-1).end;
    const count = Buffer.alloc(4); count.writeInt32LE(box.items.length + added.length);
    splices.push({ from: end, to: end, data: Buffer.concat(added.map(a => writeRecord(schema.EquipmentSaveInfo, a.values))) });
    splices.push({ from: box.countAt, to: box.countAt + 4, data: count });
  }

  let out = raw;
  for (const s of splices.sort((a, b) => b.from - a.from || b.to - a.to)) out = Buffer.concat([out.subarray(0, s.from), s.data, out.subarray(s.to)]);
  if (out === raw) return raw;
  out = Buffer.from(out);
  // The second word is the length of the section after the 32 byte preamble that holds the heroes
  // and item lists. Older saves end there; newer ones carry more data after it (seen enemies,
  // towers...), which the length does not cover.
  const section = raw.readInt32LE(4);
  if (section < 0 || 32 + section > raw.length || splices.some(s => s.from < 32 || s.to > 32 + section))
    throw new Error('Unexpected save layout; nothing was written.');
  out.writeInt32LE(section + out.length - raw.length, 4);
  return out;
}

// Problems in the save as it is on disk (nothing repaired).
/** @param {Buffer} raw @param {(templatePath: string) => object|null} catalog @returns {object[]} the issues found (see inspect) */
function check(raw, catalog) {
  const data = parse(raw);
  return inspect({
    heroes: data.heroes.map((rec, id) => ({ target: 'hero', id, values: rec.values })),
    items: data.items.map((rec, id) => ({ target: 'item', id, values: rec.values, where: rec.group.kind, hero: rec.group.hero })),
  }, catalog);
}

/**
 * The player's save on disk: load for display, write a checked change (with a backup first), undo the last write.
 * All copies of the save (both builds, .bak, SteamData) are written together.
 */
class SaveFile {
  // catalog(templatePath) describes the game's templates (see inspect)
  constructor(game, backups, catalog) {
    this.dirs = ['Win32', 'Win64'].map(d => path.join(game, 'Binaries', d));
    this.backups = backups;
    this.catalog = catalog;
  }
  // The save the player used most recently.
  locate() {
    const found = this.dirs.map(d => path.join(d, 'DunDefHeroes.dun')).filter(f => fs.existsSync(f));
    return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  }
  copies(file) {
    return [file, file + '.bak', path.join(path.dirname(file), 'SteamData', 'DunDefHeroes.dun')].filter(f => fs.existsSync(f));
  }
/** The state the Save page shows. @returns {{found: boolean, file?: string, version?: string, heroes?: object[], items?: object[], issues?: object[]}} */
  load() {
    const file = this.locate();
    if (!file) return { found: false };
    const bytes = fs.readFileSync(file);
    const { raw } = unpack(bytes);
    const data = parse(raw);
    return {
      issues: check(raw, this.catalog),
      found: true, file, modified: fs.statSync(file).mtime, version: safe.hash(bytes),
      backups: this.list().length,
      heroes: data.heroes.map((h, id) => view(h, HERO_FIELDS, { id, template: h.values.HeroTemplate })),
      items: data.items.map((i, id) => view(i, ITEM_FIELDS, { id, template: i.values.EquipmentTemplate, where: i.group.kind, hero: i.group.hero })),
    };
  }
  list() {
    return fs.existsSync(this.backups) ? fs.readdirSync(this.backups).filter(n => /^\d+$/.test(n)).sort((a, b) => a - b) : [];
  }
/** Applies a change request and writes it. @param {string} version hash the page loaded (a changed save is refused) @returns {string[]} report lines @throws {Error} when the save changed or the result does not read back */
  write(version, request) {
    const file = this.locate();
    if (!file) throw new Error('No save file found.');
    const bytes = fs.readFileSync(file);
    if (safe.hash(bytes) !== version) throw new Error('The save changed since you opened it. Reload this page and redo the edit.');
    const { raw, unknown } = unpack(bytes);
    const report = [];
    const out = pack(modify(raw, request, { catalog: this.catalog, report }), unknown);
    // read it back: same heroes and lists, plus exactly the new items
    const shape = (d, extra) => JSON.stringify([d.heroes.length, d.groups.map(g => [g.kind, g.items.length + (g.kind === 'box' ? extra : 0)])]);
    if (shape(parse(raw), (request.give || []).length) !== shape(parse(unpack(out).raw), 0))
      throw new Error('The new save did not read back correctly, so nothing was written.');
    const copies = this.copies(file);
    this.backup(copies, String(Date.now()));
    for (const f of copies) safe.write(f, out);
    return report;
  }
  // A backup only gets its final name once it is complete.
  backup(copies, name) {
    let dir = path.join(this.backups, name);
    // two writes in the same millisecond must not share a folder
    for (let n = 1; fs.existsSync(dir) || fs.existsSync(dir + '.partial'); n++) dir = path.join(this.backups, /^\d+$/.test(name) ? String(+name + n) : name + '-' + n);
    fs.mkdirSync(dir + '.partial', { recursive: true });
    copies.forEach((f, i) => fs.copyFileSync(f, path.join(dir + '.partial', String(i))));
    safe.write(path.join(dir + '.partial', 'files.json'), JSON.stringify(copies));
    fs.renameSync(dir + '.partial', dir);
  }
  // Puts back the files as they were before the last write.
/** Restores the files as they were before the last write. @throws {Error} when there is no (complete) backup */
  undo() {
    const last = this.list().at(-1);
    if (!last) throw new Error('There is no backup to restore.');
    const dir = path.join(this.backups, last);
    const files = safe.readJson(path.join(dir, 'files.json'), []);
    if (!files.length) throw new Error('That backup is incomplete; nothing was changed.');
    // keep what is there now, in case undoing was a mistake
    this.backup(files.filter(f => fs.existsSync(f)), `${Date.now()}-before-undo`);
    files.forEach((f, i) => safe.copy(path.join(dir, String(i)), f));
    fs.renameSync(dir, dir + '-restored');
  }
}

module.exports = { SaveFile, unpack, pack, parse, modify, check, inspect, schema, HERO_FIELDS, ITEM_FIELDS };
