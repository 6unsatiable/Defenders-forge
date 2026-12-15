'use strict';
// Item stat balancer (extension). Reads the real item templates the tool already loads (ctx.pkg), scores them with a configurable
// power model, compares items and groups, flags outliers and turns tweaks into ordinary edits through the existing edit API.
//   GET  /api/balance                     items + scores + groups   (?level=&quality= override the saved defaults)
//   GET  /api/balance/curve?paths=a,b     score vs level for several quality values, plus the group median
//   GET  /api/balance/compare?paths=a,b   field by field table with the group median as a template column
//   GET  /api/balance/settings            values, defaults, field descriptions (the page builds its form from this)
//   GET  /api/balance/status              game running, live on, last apply
//   POST /api/balance/settings            {values:{...}} or {reset:true} or {reset:'key'}
//   POST /api/balance/plan                preview of a tweak (writes nothing)
//   POST /api/balance/apply               {changes:[{object,field,index,value}]} -> existing /api/edit (live when Live is on)
//   POST /api/balance/undo                puts back what the last apply replaced
// The power model is NOT the game's formula (that is not known). It is a documented, adjustable yardstick for comparing items.
// Nothing here uses the network. Only the tool's own loopback server is called, never the game files directly.
const fs = require('fs');
const path = require('path');
const http = require('http');
const safe = require('../safe');
const { decode } = require('../values');

const fail = (m, extra) => Object.assign(new Error(m), extra);
const STAT_LIMIT = 11500;
const STAT_SLOTS = 11;
const STAT_NAMES = ['Hero health', 'Hero speed', 'Hero damage', 'Casting rate', 'Ability 1', 'Ability 2', 'Defense health', 'Defense attack rate', 'Defense damage', 'Defense area', 'Slot 10 (unknown use)'];

// ---------------------------------------------------------------- settings
// type: number | int | enum | bool. Everything the model uses is here, with help text and ranges for the page.
const SETTING_FIELDS = [
  { key: 'levelMode', group: 'Level and quality', label: 'Compare at level', type: 'enum', options: [['max', "each item's own max level"], ['fixed', 'one fixed level']], def: 'max', help: 'Which level the score is evaluated at. "Own max level" compares fully upgraded items.' },
  { key: 'fixedLevel', group: 'Level and quality', label: 'Fixed level', type: 'int', min: 1, max: 99, def: 14, help: 'Used when comparing at one fixed level. An item that cannot reach it is evaluated at its own maximum.' },
  { key: 'levelExponent', group: 'Level and quality', label: 'Level curve exponent', type: 'number', min: 0.1, max: 4, step: 0.05, def: 1, help: 'Score at level L is multiplied by (L / max level) to this power. 1 is a straight line, above 1 bends the curve so low levels are weaker.' },
  { key: 'quality', group: 'Level and quality', label: 'Roll quality', type: 'number', min: 0, max: 1, step: 0.05, def: 0, help: 'How much of the random bonus range (the randomizer maximums stored in the template) is counted. 0 is the plain template, 1 the best possible roll.' },
  { key: 'wDamage', group: 'Weights', label: 'Weapon damage bonus', type: 'number', min: 0, max: 20, step: 0.05, def: 1, help: 'Points per unit of WeaponDamageBonus.' },
  { key: 'multExponent', group: 'Weights', label: 'Damage multiplier strength', type: 'number', min: 0, max: 3, step: 0.05, def: 1, help: 'Damage bonus is multiplied by WeaponDamageMultiplier raised to this power. 0 ignores the multiplier.' },
  { key: 'wAlt', group: 'Weights', label: 'Alternate damage bonus', type: 'number', min: 0, max: 20, step: 0.05, def: 0.5, help: 'Points per unit of WeaponAltDamageBonus.' },
  { key: 'wElem', group: 'Weights', label: 'Elemental damage amount', type: 'number', min: 0, max: 20, step: 0.05, def: 0.5, help: 'Points per unit of WeaponAdditionalDamageAmount.' },
  { key: 'negativeFactor', group: 'Weights', label: 'Negative stat penalty', type: 'number', min: 0, max: 3, step: 0.05, def: 1, help: 'A negative stat subtracts this times its weighted size. 0 ignores negative stats, 1 treats them as the mirror of a bonus.' },
  ...STAT_NAMES.map((n, i) => ({ key: 'wStat' + i, group: 'Stat weights', label: n, type: 'number', min: 0, max: 20, step: 0.05, def: i < 6 ? 1 : i < 10 ? 0.6 : 0, help: `Points per unit of StatModifiers[${i}]. Names follow the order of the hero save fields; slot 10 has no known meaning, so it counts for nothing by default.` })),
  { key: 'groupBy', group: 'Outliers', label: 'Compare items within', type: 'enum', options: [['type', 'the same kind (weapon class, armor slot, pet)'], ['category', 'the same category only']], def: 'type', help: 'Which items are measured against each other.' },
  { key: 'outlierZ', group: 'Outliers', label: 'Outlier threshold', type: 'number', min: 1, max: 10, step: 0.1, def: 2.5, help: 'An item is flagged when its score is this many robust deviations (median absolute deviation) away from its group median.' },
  { key: 'minGroup', group: 'Outliers', label: 'Smallest group to judge', type: 'int', min: 3, max: 200, def: 5, help: 'Groups smaller than this are shown but never flagged.' },
  { key: 'maxChangePct', group: 'Tuning', label: 'Largest automatic change (%)', type: 'int', min: 1, max: 1000, def: 50, help: 'A tweak plan never moves a value more than this far from its current value. Raise it to allow bigger corrections.' },
  { key: 'hideZero', group: 'Display', label: 'Hide items without power data', type: 'bool', def: true, help: 'Archetype shells and items with no damage or stats have a score of 0 and are left out of statistics. They are still searchable when this is off.' },
];
const DEFAULTS = Object.fromEntries(SETTING_FIELDS.map(f => [f.key, f.def]));
function cleanSetting(f, v) {
  if (f.type === 'bool') { if (typeof v !== 'boolean') throw fail(`${f.label}: must be on or off.`); return v; }
  if (f.type === 'enum') { if (!f.options.some(o => o[0] === v)) throw fail(`${f.label}: choose one of ${f.options.map(o => o[0]).join(', ')}.`); return v; }
  if (typeof v === 'string' && v.trim() !== '') v = Number(v);
  if (typeof v !== 'number' || !Number.isFinite(v)) throw fail(`${f.label}: not a number.`);
  if (f.type === 'int' && !Number.isInteger(v)) throw fail(`${f.label}: must be a whole number.`);
  if (v < f.min || v > f.max) throw fail(`${f.label}: must be between ${f.min} and ${f.max}.`);
  return v;
}

// ---------------------------------------------------------------- the power model (pure functions)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const num = x => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

// item: { maxLevel, damage, dmgMult, alt, elem, stats[11], rnd:{damage, alt, elem, stats[11]}, qMult }
function levelFor(it, s, level) {
  const max = Math.max(1, it.maxLevel || 1);
  const want = level != null ? level : s.levelMode === 'fixed' ? s.fixedLevel : max;
  return clamp(Math.round(want), 1, max);
}
// -> { total, parts:[{label,value}], level, quality }
function score(it, s, opts = {}) {
  const max = Math.max(1, it.maxLevel || 1), L = levelFor(it, s, opts.level);
  const q = clamp(opts.quality != null ? opts.quality : s.quality, 0, 1), qm = it.qMult > 0 ? it.qMult : 1;
  const lf = Math.pow(L / max, s.levelExponent);
  const parts = [];
  const mult = it.dmgMult > 0 ? it.dmgMult : 1;
  const dmg = (num(it.damage) + q * qm * num(it.rnd && it.rnd.damage)) * Math.pow(mult, s.multExponent) * s.wDamage;
  parts.push({ label: 'Damage bonus', value: dmg });
  parts.push({ label: 'Alternate damage', value: (num(it.alt) + q * qm * num(it.rnd && it.rnd.alt)) * s.wAlt });
  parts.push({ label: 'Elemental damage', value: (num(it.elem) + q * qm * num(it.rnd && it.rnd.elem)) * s.wElem });
  for (let i = 0; i < STAT_SLOTS; i++) {
    const base = num(it.stats && it.stats[i]);
    const head = base !== 0 ? q * qm * num(it.rnd && it.rnd.stats && it.rnd.stats[i]) : 0; // only slots the item already uses can roll
    const raw = base > 0 ? base + head : base;
    const w = s['wStat' + i];
    parts.push({ label: STAT_NAMES[i], value: raw * w * (raw < 0 ? s.negativeFactor : 1) });
  }
  let total = 0; for (const p of parts) total += p.value;
  total *= lf;
  return { total, parts: parts.filter(p => p.value !== 0).map(p => ({ label: p.label, value: p.value * lf })), level: L, quality: q, levelFactor: lf };
}
const median = a => { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
// robust spread of a group: scaled median absolute deviation, never smaller than 5 % of the median (so identical items do not make everything an outlier)
function spread(vals, med) {
  const mad = median(vals.map(v => Math.abs(v - med))) * 1.4826;
  return Math.max(mad, Math.abs(med) * 0.05, 1e-9);
}
// items: [{key, group, total}] -> { groups: Map(group -> {count, median, spread, min, max}), z: Map(key -> z) }
function groupStats(rows, s) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.group)) by.set(r.group, []); by.get(r.group).push(r); }
  const groups = [], z = new Map();
  for (const [group, list] of by) {
    const vals = list.filter(r => r.total > 0 || !s.hideZero).map(r => r.total);
    const med = median(vals), sp = spread(vals, med);
    groups.push({ group, count: list.length, counted: vals.length, median: med, spread: sp, min: vals.length ? Math.min(...vals) : 0, max: vals.length ? Math.max(...vals) : 0, judged: vals.length >= s.minGroup });
    for (const r of list) z.set(r.key, (r.total - med) / sp);
  }
  groups.sort((a, b) => b.count - a.count || String(a.group).localeCompare(String(b.group)));
  return { groups, z };
}
// Which fields a tweak may change, and how a numeric value is checked. Everything else is refused.
const FIELDS = {
  WeaponDamageBonus: { type: 'int', min: 0, max: 1000000, label: 'Damage bonus' },
  WeaponDamageMultiplier: { type: 'float', min: 0, max: 1000, label: 'Damage multiplier' },
  WeaponAltDamageBonus: { type: 'int', min: 0, max: 1000000, label: 'Alternate damage' },
  WeaponAdditionalDamageAmount: { type: 'int', min: 0, max: 1000000, label: 'Elemental damage' },
  StatModifiers: { type: 'int', min: -STAT_LIMIT, max: STAT_LIMIT, label: 'Stat', indexed: STAT_SLOTS },
  MaxEquipmentLevel: { type: 'int', min: 1, max: 99, label: 'Max level' },
  MinimumSellWorth: { type: 'int', min: 0, max: 100000000, label: 'Sell worth' },
};
function checkChange(c) {
  if (!c || typeof c !== 'object') throw fail('Bad change.');
  const f = Object.prototype.hasOwnProperty.call(FIELDS, c.field) ? FIELDS[c.field] : null;
  if (!f) throw fail('That field cannot be changed here: ' + String(c.field).slice(0, 40));
  const index = f.indexed ? c.index : 0;
  if (f.indexed ? !Number.isInteger(index) || index < 0 || index >= f.indexed : (c.index !== undefined && c.index !== 0)) throw fail('Bad index for ' + c.field + '.');
  let v = typeof c.value === 'string' && c.value.trim() !== '' ? Number(c.value) : c.value;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw fail(`${f.label}: not a number.`);
  if (f.type === 'int') v = Math.round(v);
  if (v < f.min || v > f.max) throw fail(`${f.label}: ${v} is outside ${f.min} to ${f.max}.`);
  return { field: c.field, index, value: v, spec: f };
}
const fieldValue = (it, field, index) => field === 'WeaponDamageBonus' ? it.damage : field === 'WeaponDamageMultiplier' ? it.dmgMult : field === 'WeaponAltDamageBonus' ? it.alt
  : field === 'WeaponAdditionalDamageAmount' ? it.elem : field === 'StatModifiers' ? it.stats[index] : field === 'MaxEquipmentLevel' ? it.maxLevel : field === 'MinimumSellWorth' ? it.sell : undefined;
function withField(it, field, index, value) {
  const o = { ...it, stats: it.stats.slice() };
  if (field === 'WeaponDamageBonus') o.damage = value; else if (field === 'WeaponDamageMultiplier') o.dmgMult = value; else if (field === 'WeaponAltDamageBonus') o.alt = value;
  else if (field === 'WeaponAdditionalDamageAmount') o.elem = value; else if (field === 'StatModifiers') o.stats[index] = value; else if (field === 'MaxEquipmentLevel') o.maxLevel = value; else if (field === 'MinimumSellWorth') o.sell = value;
  return o;
}

// The scalar power fields a plan may scale, and the model weight that must be above 0 for a field to count.
const SCALAR_FIELDS = { damage: { field: 'WeaponDamageBonus', weight: 'wDamage' }, alt: { field: 'WeaponAltDamageBonus', weight: 'wAlt' }, elem: { field: 'WeaponAdditionalDamageAmount', weight: 'wElem' } };
const SCALABLE = [...Object.keys(SCALAR_FIELDS), 'stats'];
// Tweak plan for items. mode: 'median' | 'percent' | 'target' | 'field'. Pure: nothing is written.
//   body: { mode, value, fields:['damage','alt','elem','stats'], level, quality, field, index, op:'set'|'scale' }
function makePlan(items, medians, s, body) {
  const mode = body.mode;
  if (!['median', 'percent', 'target', 'field'].includes(mode)) throw fail('Choose how to tune: match the median, change by a percent, reach a score, or set one field.');
  const rows = [], opts = { level: body.level, quality: body.quality };
  const limit = s.maxChangePct / 100;
  for (const it of items) {
    const row = { path: it.path, ref: it.ref, name: it.name, group: it.group, changes: [], before: score(it, s, opts).total, after: 0, skipped: '' };
    let next = it;
    if (mode === 'field') {
      const c = checkChange({ field: body.field, index: body.index, value: Object.prototype.hasOwnProperty.call(FIELDS, body.field) ? FIELDS[body.field].min : 0 }); // any in-range probe: only field and index are used
      const cur = fieldValue(it, c.field, c.index);
      const v = Number(body.value);
      if (!Number.isFinite(v)) throw fail('Enter a number.');
      const target = body.op === 'scale' ? cur * (1 + v / 100) : v;
      const ch = checkChange({ field: c.field, index: c.index, value: target });
      if (ch.value !== cur) { row.changes.push({ field: ch.field, index: ch.index, from: cur, value: ch.value }); next = withField(next, ch.field, ch.index, ch.value); }
      else row.skipped = 'Already at that value.';
    } else {
      const fields = Array.isArray(body.fields) && body.fields.length ? body.fields : ['damage'];
      if (!fields.every(f => SCALABLE.includes(f))) throw fail('fields may be ' + SCALABLE.map(x => '"' + x + '"').join(', ') + '.');
      const cur = row.before;
      let target;
      if (mode === 'median') { const m = medians.get(it.group); target = m && m.counted ? m.median : NaN; if (!Number.isFinite(target)) row.skipped = 'No group to compare with.'; }
      else if (mode === 'percent') { const p = Number(body.value); if (!Number.isFinite(p)) throw fail('Enter a percent.'); target = cur * (1 + p / 100); }
      else { target = Number(body.value); if (!Number.isFinite(target) || target < 0) throw fail('Enter a score of 0 or more.'); }
      if (!row.skipped) {
        // contribution of the fields that will be scaled
        const probe = (mult) => { let o = it; for (const [k, col] of Object.entries(SCALAR_FIELDS)) if (fields.includes(k)) o = withField(o, col.field, 0, fieldValue(it, col.field, 0) * mult); if (fields.includes('stats')) o = { ...o, stats: it.stats.map(v => (v > 0 ? v * mult : v)) }; return score(o, s, opts).total; };
        const p1 = probe(1), contrib = probe(2) - p1, c0 = p1 - contrib; // linear once an item uses the field, so two probes give the exact slope
        if (!(contrib > 0)) row.skipped = 'Nothing positive to scale in the chosen fields.';
        else {
          let r = (target - c0) / contrib; // linear in the multiplier, so this is exact before rounding
          r = clamp(r, Math.max(0, 1 - limit), 1 + limit);
          for (const [k, col] of Object.entries(SCALAR_FIELDS)) {
            const cur2 = fieldValue(it, col.field, 0);
            if (!fields.includes(k) || !(cur2 > 0) || !(s[col.weight] > 0)) continue;
            const v = clamp(Math.round(cur2 * r), FIELDS[col.field].min, FIELDS[col.field].max);
            if (v !== cur2) { row.changes.push({ field: col.field, index: 0, from: cur2, value: v }); next = withField(next, col.field, 0, v); }
          }
          if (fields.includes('stats')) it.stats.forEach((st, i) => {
            if (!(st > 0) || !(s['wStat' + i] > 0)) return;
            const v = clamp(Math.round(st * r), 1, STAT_LIMIT);
            if (v !== st) { row.changes.push({ field: 'StatModifiers', index: i, from: st, value: v }); next = withField(next, 'StatModifiers', i, v); }
          });
          if (!row.changes.length) row.skipped = 'The change rounds to nothing.';
        }
      }
    }
    row.after = score(next, s, opts).total;
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- reading the templates
const WANTED = new Set(['WeaponDamageBonus', 'WeaponDamageMultiplier', 'WeaponAltDamageBonus', 'WeaponAdditionalDamageAmount', 'StatModifiers', 'MaxEquipmentLevel', 'MinimumSellWorth',
  'WeaponDamageBonusRandomizer', 'WeaponAltDamageBonusRandomizer', 'WeaponAdditionalDamageAmountRandomizer', 'StatModifierRandomizers', 'RandomizerQualityMultiplier',
  'EquipmentType', 'weaponType', 'EquipmentWeaponTemplate', 'UserEquipmentName', 'EquipmentName']);
const MAX_DEPTH = 8;

function makeReader(pkg) {
  const own = new Map(); // ref -> Map(name#index -> value)
  const ownOf = ref => {
    let m = own.get(ref); if (m) return m;
    m = new Map();
    let x = null; try { x = pkg.parseExport(ref); } catch { /* unreadable object: treated as empty */ }
    for (const p of (x && x.props) || []) {
      if (!WANTED.has(p.name)) continue;
      try {
        const d = decode(pkg, p);
        const key = p.name + '#' + p.index;
        if (d.kind === 'struct') { const mx = d.children.find(c => c.name === 'MaxRandomValue'); m.set(key, mx ? num(decode(pkg, mx).value) : 0); }
        else m.set(key, d.kind === 'object' ? d.ref : d.value);
      } catch { /* undecodable property */ }
    }
    own.set(ref, m);
    return m;
  };
  return { ownOf, pkg };
}

// All equipment templates, resolved through archetypes, with pending edits applied. edits: { objectPath: { key: { path:[[name,idx]], value } } }
function readItems(pkg, edits) {
  const rd = readItems.cache && readItems.cache.pkg === pkg ? readItems.cache.rd : (readItems.cache = { pkg, rd: makeReader(pkg) }).rd;
  const edited = (ref, key) => {
    const e = edits && edits[pkg.path(ref)];
    if (!e) return undefined;
    for (const x of Object.values(e)) if (Array.isArray(x.path) && x.path.length === 1 && x.path[0][0] + '#' + x.path[0][1] === key) return x.value;
    return undefined;
  };
  const out = [];
  const total = pkg.exports.length;
  for (let ref = 1; ref <= total; ref++) {
    const cls = pkg.className(ref);
    if (!cls.startsWith('HeroEquipment') || pkg.exports[ref - 1].name.startsWith('Default__')) continue;
    const chain = []; for (let r = ref, n = 0; r > 0 && n < MAX_DEPTH; r = pkg.exports[r - 1].arch, n++) chain.push(r);
    const get = key => { for (const r of chain) { const e = edited(r, key); if (e !== undefined) return e; const v = rd.ownOf(r).get(key); if (v !== undefined) return v; } return undefined; };
    const n = (name, i = 0) => num(get(name + '#' + i));
    const stats = [], rs = [];
    for (let i = 0; i < STAT_SLOTS; i++) { stats.push(n('StatModifiers', i)); rs.push(n('StatModifierRandomizers', i)); }
    const type = get('EquipmentType#0') || (cls.includes('Familiar') ? 'EQT_FAMILIAR' : 'EQT_WEAPON');
    const category = cls.includes('Familiar') || type === 'EQT_FAMILIAR' ? 'pet' : String(type).startsWith('EQT_ARMOR') ? 'armor' : String(type).startsWith('EQT_ACCESSORY') || type === 'EQT_MASK' ? 'accessory'
      : get('EquipmentWeaponTemplate#0') > 0 ? 'weapon' : 'other';
    const wt = String(get('weaponType#0') || '').replace(/^EWT_(WEAPON_)?/, '');
    const group = category === 'weapon' ? 'weapon: ' + (wt || 'unknown').toLowerCase() : category === 'pet' ? 'pet' : category + ': ' + String(type).replace(/^EQT_/, '').toLowerCase();
    const objPath = pkg.path(ref);
    let editedHere = false;
    for (const e of Object.values((edits && edits[objPath]) || {})) if (e && Array.isArray(e.path) && WANTED.has(e.path[0][0])) editedHere = true;
    out.push({
      ref, path: objPath, cls, category, group, kind: group.replace(/^[^:]*: /, ''),
      name: String(get('UserEquipmentName#0') || get('EquipmentName#0') || pkg.name(ref)).trim(),
      maxLevel: n('MaxEquipmentLevel') || 1, damage: n('WeaponDamageBonus'), dmgMult: get('WeaponDamageMultiplier#0') > 0 ? num(get('WeaponDamageMultiplier#0')) : 1,
      alt: n('WeaponAltDamageBonus'), elem: n('WeaponAdditionalDamageAmount'), sell: n('MinimumSellWorth'), stats, qMult: n('RandomizerQualityMultiplier') || 1,
      rnd: { damage: n('WeaponDamageBonusRandomizer'), alt: n('WeaponAltDamageBonusRandomizer'), elem: n('WeaponAdditionalDamageAmountRandomizer'), stats: rs },
      edited: editedHere,
    });
  }
  return out;
}

// ---------------------------------------------------------------- the extension
module.exports = function createBalance(ctx) {
  const DATA = ctx.data;
  const SETTINGS = path.join(DATA, 'balance-settings.json');
  const UNDO = path.join(DATA, 'balance-undo.json');
  const EDITS = path.join(DATA, 'edits.json');
  const running = () => !!(ctx.gameRunning && ctx.gameRunning());

  const readSettings = () => {
    const j = safe.readJson(SETTINGS, {}), out = { ...DEFAULTS };
    for (const f of SETTING_FIELDS) if (j && typeof j === 'object' && f.key in j) { try { out[f.key] = cleanSetting(f, j[f.key]); } catch { /* saved value no longer valid: default */ } }
    return out;
  };
  const writeSettings = b => {
    if (b.reset === true) { try { fs.unlinkSync(SETTINGS); } catch { /* none saved */ } return readSettings(); }
    const cur = readSettings();
    if (typeof b.reset === 'string') { const f = SETTING_FIELDS.find(x => x.key === b.reset); if (!f) throw fail('Unknown setting.'); cur[f.key] = f.def; }
    const v = b.values && typeof b.values === 'object' ? b.values : {};
    for (const [k, val] of Object.entries(v)) { const f = SETTING_FIELDS.find(x => x.key === k); if (!f) throw fail('Unknown setting: ' + k.slice(0, 40)); cur[k] = cleanSetting(f, val); }
    fs.mkdirSync(DATA, { recursive: true });
    const diff = Object.fromEntries(Object.entries(cur).filter(([k, x]) => x !== DEFAULTS[k]));
    safe.write(SETTINGS, JSON.stringify(diff, null, 1));
    return cur;
  };

  // items are re-read when edits.json changes (it is rewritten by every edit)
  let cache = { key: '', items: [] };
  const loadItems = () => {
    let key = 'none';
    try { const st = fs.statSync(EDITS); key = st.mtimeMs + ':' + st.size; } catch { /* no edits yet */ }
    if (ctx.balanceItems) return ctx.balanceItems(); // tests inject a list
    if (cache.key === key) return cache.items;
    const edits = safe.readJson(EDITS, {});
    cache = { key, items: readItems(ctx.pkg, edits && typeof edits === 'object' ? edits : {}) };
    return cache.items;
  };
  const byPath = (items, p) => { const it = items.find(i => i.path.toLowerCase() === String(p).toLowerCase()); if (!it) throw fail('No such item: ' + String(p).slice(0, 120)); return it; };
  const withGroup = (items, s) => items.map(i => ({ ...i, group: s.groupBy === 'category' ? i.category : i.group }));

  function evaluate(q) {
    const s = readSettings();
    const o = {};
    if (q && q.get) { if (q.get('level') !== null && q.get('level') !== '') o.level = Math.max(1, Math.min(99, parseInt(q.get('level'), 10) || 1)); if (q.get('quality') !== null && q.get('quality') !== '') o.quality = clamp(Number(q.get('quality')) || 0, 0, 1); }
    const items = withGroup(loadItems(), s);
    const scored = items.map(it => ({ it, sc: score(it, s, o) }));
    const { groups, z } = groupStats(scored.map(x => ({ key: x.it.path, group: x.it.group, total: x.sc.total })), s);
    const gmap = new Map(groups.map(g => [g.group, g]));
    return { s, o, items, scored, groups, gmap, z };
  }
  const flagOf = (e, it, sc) => {
    const g = e.gmap.get(it.group), z = e.z.get(it.path);
    if (sc.total <= 0) return 'nodata';
    if (!g || !g.judged) return '';
    return z > e.s.outlierZ ? 'high' : z < -e.s.outlierZ ? 'low' : '';
  };

  function list(q) {
    const e = evaluate(q);
    const rows = [];
    for (const { it, sc } of e.scored) {
      if (e.s.hideZero && sc.total <= 0 && !it.edited) continue;
      const g = e.gmap.get(it.group), z = e.z.get(it.path);
      rows.push({ ref: it.ref, path: it.path, name: it.name, cls: it.cls, category: it.category, group: it.group, maxLevel: it.maxLevel, level: sc.level, score: round(sc.total), z: round(z), ratio: g && g.median > 0 ? round(sc.total / g.median) : null,
        flag: flagOf(e, it, sc), edited: it.edited, damage: it.damage, mult: it.dmgMult });
    }
    return { items: rows, groups: e.groups.map(g => ({ ...g, median: round(g.median), spread: round(g.spread), min: round(g.min), max: round(g.max) })), settings: e.s, total: e.items.length,
      flagged: rows.filter(r => r.flag === 'high' || r.flag === 'low').length, generated: new Date().toISOString() };
  }
  const round = x => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

  function pathsFrom(q, max) {
    const raw = (q.get('paths') || q.get('path') || '').split('|').map(x => x.trim()).filter(Boolean);
    if (!raw.length) throw fail('Choose at least one item.');
    if (raw.length > max) throw fail('At most ' + max + ' items at a time.');
    return raw;
  }
  function curve(q) {
    const e = evaluate(q), quals = (q.get('qualities') || '0,0.5,1').split(',').map(Number).filter(x => Number.isFinite(x)).slice(0, 5).map(x => clamp(x, 0, 1));
    const out = [];
    for (const p of pathsFrom(q, 6)) {
      const it = byPath(e.items, p), max = it.maxLevel;
      const lines = quals.map(quality => ({ quality, points: Array.from({ length: max }, (_, i) => round(score(it, e.s, { level: i + 1, quality }).total)) }));
      // the group's median at each absolute level (an item that cannot reach a level is judged at its own maximum)
      const peers = e.items.filter(x => x.group === it.group && (!e.s.hideZero || score(x, e.s, {}).total > 0));
      const gmax = Math.max(max, ...peers.map(x => x.maxLevel));
      const groupMedian = Array.from({ length: Math.min(gmax, 99) }, (_, i) => round(median(peers.map(x => score(x, e.s, { level: i + 1, quality: e.s.quality }).total))));
      out.push({ path: it.path, name: it.name, group: it.group, maxLevel: max, lines, groupMedian, peers: peers.length });
    }
    return { curves: out, settings: e.s };
  }
  function compare(q) {
    const e = evaluate(q), rows = [];
    for (const p of pathsFrom(q, 8)) {
      const it = byPath(e.items, p), sc = score(it, e.s, e.o), g = e.gmap.get(it.group);
      rows.push({ ref: it.ref, path: it.path, name: it.name, group: it.group, category: it.category, maxLevel: it.maxLevel, level: sc.level, score: round(sc.total), z: round(e.z.get(it.path)), flag: flagOf(e, it, sc), edited: it.edited,
        parts: sc.parts.map(x => ({ label: x.label, value: round(x.value) })),
        fields: { WeaponDamageBonus: it.damage, WeaponDamageMultiplier: it.dmgMult, WeaponAltDamageBonus: it.alt, WeaponAdditionalDamageAmount: it.elem, MaxEquipmentLevel: it.maxLevel, MinimumSellWorth: it.sell },
        stats: it.stats, randomizers: { damage: it.rnd.damage, stats: it.rnd.stats }, group_stats: g ? { median: round(g.median), count: g.count, spread: round(g.spread) } : null });
    }
    // a "template" column: the group median of each group seen, built from the same model
    return { items: rows, statNames: STAT_NAMES, fieldInfo: Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, { label: f.label, type: f.type, min: f.min, max: f.max }])) };
  }

  // ---- talking to the edit API (the tool's own server, loopback only) ----
  const api = ctx.balanceApi || ((method, p, body) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port: ctx.port, path: p, method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}, timeout: 30000 }, res => {
      let s = ''; res.setEncoding('utf8'); res.on('data', c => { s += c; });
      res.on('end', () => { let j = {}; try { j = JSON.parse(s || '{}'); } catch { /* not json */ } if (res.statusCode >= 400) reject(fail(j.error || 'The tool server answered ' + res.statusCode)); else resolve(j); });
    });
    req.on('timeout', () => { req.destroy(); reject(fail('The tool server did not answer.')); });
    req.on('error', er => reject(fail('Could not reach the tool server: ' + er.message)));
    if (data) req.write(data);
    req.end();
  }));
  // Game files are only written by Apply on the main page. Edits made while the game runs are allowed only when Live is on (they go to game memory).
  async function needWritable() {
    if (!running()) return { live: false };
    let live = false;
    try { live = !!(await api('GET', '/api/items')).live; } catch { /* unknown = treat as off */ }
    if (!live) throw fail('Dungeon Defenders is running. Switch Live editing on in the main tool (or close the game) before changing items.');
    return { live: true };
  }

  async function apply(b) {
    if (!Array.isArray(b.changes) || !b.changes.length) throw fail('Nothing to change.');
    if (b.changes.length > 2000) throw fail('Too many changes at once (limit 2000).');
    const state = await needWritable();
    const items = loadItems();
    const byItem = new Map();
    for (const raw of b.changes) {
      const it = byPath(items, raw && raw.object);
      const c = checkChange(raw);
      if (!byItem.has(it.path)) byItem.set(it.path, { it, list: [] });
      byItem.get(it.path).list.push(c);
    }
    let prevEdits = {};
    try { prevEdits = (await api('GET', '/api/export')).edits || {}; } catch (e) { throw fail('Cannot read the current edits, so nothing was changed: ' + e.message); }
    const undo = [], done = [];
    for (const { it, list } of byItem.values()) {
      const changes = list.map(c => ({ object: it.path, path: [[c.field, c.index]], value: c.value }));
      for (const c of list) {
        const prev = (prevEdits[it.path] || {})[`${c.field}#${c.index}`];
        undo.push({ object: it.path, ref: it.ref, field: c.field, index: c.index, key: `${c.field}#${c.index}`, prev: prev ? prev.value : null });
      }
      try { await api('POST', '/api/edit', { item: it.ref, changes }); done.push(it.path); }
      catch (e) { // put back what the earlier items changed, so a half-applied plan never stays
        await rollback(undo.filter(u => done.includes(u.object)).reverse());
        throw fail(`Stopped at ${it.name}: ${e.message}. Earlier changes of this plan were put back.`);
      }
    }
    fs.mkdirSync(DATA, { recursive: true });
    safe.write(UNDO, JSON.stringify({ at: new Date().toISOString(), note: String(b.note || '').slice(0, 120), entries: undo }, null, 1));
    cache.key = '';
    return { applied: done.length, values: undo.length, live: state.live, undoAvailable: true };
  }
  async function rollback(entries) {
    for (const u of entries) {
      try {
        if (u.prev === null) await api('POST', '/api/revert', { objects: [u.object], key: u.key, item: u.ref });
        else await api('POST', '/api/edit', { item: u.ref, changes: [{ object: u.object, path: [[u.field, u.index]], value: u.prev }] });
      } catch { /* best effort */ }
    }
  }
  async function undoLast() {
    const j = safe.readJson(UNDO, null);
    if (!j || !Array.isArray(j.entries) || !j.entries.length) throw fail('There is nothing to undo.');
    await needWritable();
    const items = loadItems();
    for (const u of j.entries) {
      if (!u || typeof u !== 'object' || !Object.prototype.hasOwnProperty.call(FIELDS, u.field)) throw fail('The undo record is damaged.');
      byPath(items, u.object);
      try { checkChange({ field: u.field, index: u.index, value: u.prev === null ? FIELDS[u.field].min : u.prev }); } catch { throw fail('The undo record is damaged.'); }
      if (!Number.isInteger(u.ref)) throw fail('The undo record is damaged.');
    }
    await rollback(j.entries.slice().reverse());
    try { fs.unlinkSync(UNDO); } catch { /* gone */ }
    cache.key = '';
    return { restored: j.entries.length, at: j.at };
  }

  function plan(b) {
    const e = evaluate(null);
    const paths = Array.isArray(b.paths) ? b.paths : [];
    if (!paths.length) throw fail('Choose at least one item first.');
    if (paths.length > 500) throw fail('Choose at most 500 items at a time.');
    const chosen = paths.map(p => byPath(e.items, p));
    const rows = makePlan(chosen, e.gmap, e.s, b);
    return { rows: rows.map(r => ({ ...r, before: round(r.before), after: round(r.after) })), changed: rows.filter(r => r.changes.length).length, values: rows.reduce((n, r) => n + r.changes.length, 0), maxChangePct: e.s.maxChangePct };
  }
  async function status() {
    let live = null, edited = null;
    if (!running()) { /* live can only be on when the game is up */ live = false; }
    else { try { live = !!(await api('GET', '/api/items')).live; } catch { live = null; } }
    const undo = safe.readJson(UNDO, null);
    try { edited = Object.keys(safe.readJson(EDITS, {})).length; } catch { /* none */ }
    return { gameRunning: running(), live, editedObjects: edited, undo: undo && undo.entries ? { at: undo.at, values: undo.entries.length, note: undo.note || '' } : null };
  }

  return {
    async get(p, q) {
      if (p === '/api/balance') return list(q);
      if (p === '/api/balance/curve') return curve(q);
      if (p === '/api/balance/compare') return compare(q);
      if (p === '/api/balance/settings') return { values: readSettings(), defaults: DEFAULTS, fields: SETTING_FIELDS, statNames: STAT_NAMES };
      if (p === '/api/balance/status') return status();
    },
    async post(p, body) {
      const b = body && typeof body === 'object' ? body : {};
      if (p === '/api/balance/settings') return { values: writeSettings(b), defaults: DEFAULTS, fields: SETTING_FIELDS, statNames: STAT_NAMES };
      if (p === '/api/balance/plan') return plan(b);
      if (p === '/api/balance/apply') return apply(b);
      if (p === '/api/balance/undo') return undoLast();
    },
  };
};
module.exports.internals = { score, median, spread, groupStats, makePlan, checkChange, cleanSetting, readItems, SETTING_FIELDS, DEFAULTS, FIELDS, STAT_NAMES, STAT_LIMIT };
