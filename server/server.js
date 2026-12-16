'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec, execSync } = require('child_process');
const { Package, decompress } = require('./upk');
const { decode, applyEdit, ENUMS } = require('./values');
const { Assets } = require('./assets');
const { Rules } = require('./rules');
const safe = require('./safe');
const { SaveFile } = require('./save');
const { Engine } = require('./live');

const ROOT = path.resolve(__dirname, '..');
const GAME = process.env.DD_GAME || path.resolve(ROOT, '..');
const COOKED = path.join(GAME, 'UDKGame', 'CookedPCConsole');
const LANG = process.env.DD_LANG || 'INT';
const LOC = path.join(GAME, 'UDKGame', 'Localization', LANG);
const TARGET = path.join(COOKED, `Startup_${LANG}.upk`);
const DATA = process.env.DD_DATA || path.join(ROOT, 'data');
const BACKUP = path.join(DATA, 'backup', `Startup_${LANG}.upk`);
const LOCBACKUP = path.join(DATA, 'backup', 'Localization');
const EDITS = path.join(DATA, 'edits.json');
const PORT = +process.env.PORT || 8777;

fs.mkdirSync(path.join(DATA, 'backup'), { recursive: true });
let edits = safe.readJson(EDITS, {}); // { objectPath: { propKey: {path, value, spec} } }

// Shipped packages are compressed; the ones we write are not. That tells them apart
// reliably, so a modded file can never be mistaken for the original and backed up.
function isCompressed(file) {
  const b = Buffer.alloc(256), fd = fs.openSync(file, 'r');
  fs.readSync(fd, b, 0, 256, 0);
  fs.closeSync(fd);
  const flags = 16 + b.readInt32LE(12);
  return !!(b.readUInt32LE(flags) & 0x02000000);
}
const installedOurs = () => fs.existsSync(BACKUP) && fs.existsSync(TARGET) && !isCompressed(TARGET);
const source = () => installedOurs() ? BACKUP : TARGET;

console.log('Unpacking game data...');
const t0 = Date.now();
const loaded = fs.statSync(source()); // the original our data comes from
const pkg = new Package(decompress(fs.readFileSync(source())));
const assets = new Assets(pkg, COOKED);
const rules = new Rules(path.join(GAME, 'UDKGame', 'Config', 'UDKDundef.ini'), path.join(DATA, 'rules.json'));

// ---- catalogue ----

function category(map, cls) {
  const t = assets.value(map, 'EquipmentType')?.value || 'EQT_WEAPON';
  if (cls.includes('Familiar') || t === 'EQT_FAMILIAR') return 'pet';
  if (t.startsWith('EQT_ARMOR')) return 'armor';
  if (t.startsWith('EQT_ACCESSORY') || t === 'EQT_MASK') return 'accessory';
  return assets.value(map, 'EquipmentWeaponTemplate')?.ref ? 'weapon' : 'other';
}

// ---- localisation (.INT files override names stored in the package) ----
const locCache = new Map();
function locFile(objPath) {
  const top = objPath.split('.')[0].toLowerCase();
  if (!locCache.size && fs.existsSync(LOC)) for (const f of fs.readdirSync(LOC)) locCache.set(f.replace(/\.[^.]+$/, '').toLowerCase(), f);
  return locCache.get(top);
}
function readText(f) {
  const b = fs.readFileSync(f);
  return b[0] === 0xff && b[1] === 0xfe ? { text: b.toString('utf16le', 2), wide: true } : { text: b.toString('latin1'), wide: false };
}
const locSource = name => fs.existsSync(path.join(LOCBACKUP, name)) ? path.join(LOCBACKUP, name) : path.join(LOC, name);
function locSection(text, objPath) {
  const parts = objPath.split('.');
  const wanted = [parts.slice(1).join('.'), parts.at(-1)].map(s => s.toLowerCase());
  const re = /^\[([^\s\]]+)[ \t]+[^\]]*\][ \t]*\r?$/gm;
  let m;
  while ((m = re.exec(text))) if (wanted.includes(m[1].toLowerCase())) {
    const start = m.index + m[0].length;
    const next = text.slice(start).search(/^\[/m);
    return [start, next < 0 ? text.length : start + next];
  }
  return null;
}
const textCache = new Map();
function localized(objPath) {
  const f = locFile(objPath);
  if (!f) return {};
  if (!textCache.has(f)) textCache.set(f, readText(locSource(f)).text);
  const text = textCache.get(f), range = locSection(text, objPath), out = {};
  if (range) for (const line of text.slice(...range).split(/\r?\n/)) {
    const m = /^(\w+)="?(.*?)"?\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function familyOf(cls) {
  if (cls.startsWith('HeroEquipment')) return 'equipment';
  if (cls.startsWith('DunDefWeapon')) return 'weapon';
  if (cls.startsWith('DunDefProjectile') || cls.startsWith('DunDefHoming')) return 'projectile';
  if (cls === 'DunDefHero') return 'hero';
  if (/^DunDefPlayer(_(?!Ability)\w+)?$/.test(cls) && !/Controller|Camera/.test(cls)) return 'pawn';
  if (cls.startsWith('DunDefPlayerAbility')) return 'ability';
  if (cls === 'MaterialInstanceConstant') return 'material';
  return null;
}
const catalogued = ref => ref > 0 && ref <= pkg.exports.length && items.some(i => i.ref === ref);

const items = [];
const schema = {}; // class family -> property specs seen anywhere
for (let ref = 1; ref <= pkg.exports.length; ref++) {
  const cls = pkg.className(ref);
  const family = familyOf(cls);
  if (!family || family === 'material' || pkg.exports[ref - 1].name.startsWith('Default__')) continue;
  const x = pkg.parseExport(ref);
  if (!x) continue;
  for (const p of x.props) {
    if (p.type === 'ArrayProperty' || (p.type === 'StructProperty' && !['LinearColor', 'Vector', 'Rotator', 'Color'].includes(p.sub))) continue;
    const s = (schema[family] ||= new Map());
    let spec = s.get(p.name);
    if (!spec) s.set(p.name, spec = { name: p.name, type: p.type, sub: p.sub, maxIndex: 0 });
    spec.maxIndex = Math.max(spec.maxIndex, p.index);
    if (p.type === 'ByteProperty' && p.raw.length === 8) {
      const v = decode(pkg, p).value, list = (ENUMS[p.sub] ||= []);
      if (!list.includes(v)) list.push(v);
    }
  }
  if (family === 'hero') {
    const map = assets.props(ref), objPath = pkg.path(ref), loc = localized(objPath);
    items.push({
      ref, path: objPath, cls, category: 'hero', pack: objPath.split('.')[0],
      name: loc.HeroClassDisplayName || assets.value(map, 'HeroClassDisplayName')?.value || pkg.name(ref),
      hasIcon: true,
    });
  }
  if (family === 'equipment') {
    const map = assets.props(ref), objPath = pkg.path(ref), loc = localized(objPath);
    const s = n => assets.value(map, n)?.value || '';
    items.push({
      ref, path: objPath, cls, category: category(map, cls),
      name: loc.UserEquipmentName || loc.EquipmentName || s('UserEquipmentName') || s('EquipmentName') || pkg.name(ref),
      pack: objPath.split('.')[0],
      hasIcon: !!assets.value(map, 'EquipmentIconMat')?.ref,
    });
  }
}
items.sort((a, b) => a.name.localeCompare(b.name));
// only enum values that exist as names can be written (a default value is never stored, so may be absent)
for (const [k, list] of Object.entries(ENUMS)) ENUMS[k] = list.filter(n => pkg.nameIndex.has(n));
for (const name of ['JumpZ', 'AirControl', 'DrawScale', 'PlayerGroundSpeed', 'Health']) {
  const s = (schema.pawn ||= new Map());
  if (!s.has(name) && pkg.nameIndex.has(name)) s.set(name, { name, type: name === 'Health' ? 'IntProperty' : 'FloatProperty', maxIndex: 0 });
}
// What the save editor needs to know about a template path (rules H8, H10, I1, I3, I7, I11, I15, I16).
const byPath = new Map(items.map(i => [i.path.toLowerCase(), i]));
const catalogCache = new Map();
function catalog(objPath) {
  const it = byPath.get(String(objPath).toLowerCase());
  if (!it) return null;
  if (!catalogCache.has(it.ref)) {
    const map = assets.props(it.ref), get = n => assets.value(map, n);
    catalogCache.set(it.ref, it.category === 'hero'
      ? { kind: 'hero', costumes: get('HeroCostumes')?.items?.length || 0 }
      : {
        kind: 'equipment',
        type: get('EquipmentType')?.value || (it.cls.includes('Familiar') ? 'EQT_FAMILIAR' : 'EQT_WEAPON'),
        colorSets: get('PrimaryColorSets')?.value?.length || 0,
        stackable: !!get('isStackable')?.value,
        lrOffset: get('LevelRequirementOffset')?.value || 0,
      });
  }
  return catalogCache.get(it.ref);
}
const saves = new SaveFile(GAME, path.join(DATA, 'save-backups'), catalog);
console.log(`Loaded ${items.length} items in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ---- item detail ----

// Edited property list of an object (original + pending edits).
function edited(ref) {
  const x = pkg.parseExport(ref);
  const props = x.props.slice();
  for (const e of Object.values(edits[pkg.path(ref)] || {})) {
    const [name, index] = e.path[0];
    const has = list => list.find(p => p.name === name && p.index === index);
    // editing inside something inherited: take our own copy of it first
    for (let a = pkg.exports[ref - 1].arch, n = 0; !has(props) && a > 0 && n < 8; a = pkg.exports[a - 1].arch, n++) {
      const found = has(edited(a).props);
      if (found) props.push(found);
    }
    applyEdit(pkg, props, e.path, e.value, e.spec);
  }
  return { ...x, props };
}

function describe(prop) {
  const d = decode(pkg, prop);
  const out = { name: prop.name, index: prop.index, kind: d.kind, value: d.value };
  if (d.of) out.of = d.of;
  if (d.enum) out.options = ENUMS[d.enum];
  if (d.kind === 'object') out.cls = d.ref ? pkg.className(d.ref) : '';
  if (d.kind === 'struct') out.children = d.children.map(describe);
  if (d.kind === 'structs') out.items = d.items.map(list => list.map(describe));
  return out;
}

// Own properties plus those inherited from archetypes.
function objectView(ref) {
  const objPath = pkg.path(ref), cls = pkg.className(ref);
  const rows = new Map();
  const loc = localized(objPath);
  let r = ref, depth = 0;
  while (r > 0 && depth < 8) {
    const x = edited(r);
    for (const p of x.props) {
      const key = p.name + '#' + p.index;
      if (rows.has(key)) continue;
      const row = describe(p);
      row.inherited = depth > 0;
      rows.set(key, row);
    }
    r = pkg.exports[r - 1].arch; depth++;
  }
  for (const [name, value] of Object.entries(loc)) {
    const row = rows.get(name + '#0');
    if (row && row.kind === 'string' && !edits[objPath]?.[name + '#0']) row.value = value;
  }
  for (const [key, e] of Object.entries(edits[objPath] || {})) {
    const row = rows.get(e.path[0][0] + '#' + e.path[0][1]);
    if (row) { row.modified = true; row.inherited = false; }
  }
  const addable = [...(schema[familyOf(cls)]?.values() || [])].map(spec => spec.type === 'ByteProperty' && ENUMS[spec.sub] ? { ...spec, options: ENUMS[spec.sub] } : spec);
  return { path: objPath, cls, ref, props: [...rows.values()], addable, modified: Object.keys(edits[objPath] || {}) };
}

// Mesh referenced by a property tree, following components a few levels deep.
function findMesh(ref, depth, seen) {
  if (ref <= 0 || depth > 3 || seen.has(ref)) return null;
  seen.add(ref);
  const cls = pkg.className(ref);
  if (cls === 'SkeletalMesh' || cls === 'StaticMesh') return { mesh: ref };
  const map = new Map();
  let r = ref;
  for (let i = 0; i < 6 && r > 0; i++) {
    for (const p of edited(r).props) if (!map.has(p.name + p.index)) map.set(p.name + p.index, p);
    r = pkg.exports[r - 1].arch;
  }
  const refs = [];
  const walk = p => {
    const d = decode(pkg, p);
    if (d.kind === 'object' && d.ref > 0) refs.push([p.name, d.ref]);
    if (d.kind === 'struct') d.children.forEach(walk);
    if (d.kind === 'structs') d.items.forEach(l => l.forEach(walk));
  };
  map.forEach(walk);
  const rank = n => /^(TheFamiliarMesh|SkeletalMesh|StaticMesh)$/.test(n) ? 0 : /Mesh/.test(n) ? 1 : /EquipmentWeaponTemplate/.test(n) ? 2 : /Attachment|Component/i.test(n) ? 3 : /DroppedEquipment/.test(n) ? 5 : 9;
  refs.sort((a, b) => rank(a[0]) - rank(b[0]));
  for (const [name, child] of refs) {
    if (rank(name) === 9) continue;
    const found = findMesh(child, depth + 1, seen);
    if (found) {
      const own = assets.value(map, 'Scale');
      if (own && /MeshComponent$/.test(cls)) found.scale = own.value;
      const mats = edited(ref).props.find(p => p.name === 'Materials');
      if (mats && mats.raw.length >= 8) found.materials = Array.from({ length: mats.raw.readInt32LE(0) }, (_, i) => mats.raw.readInt32LE(4 + i * 4));
      return found;
    }
  }
  return null;
}

function itemView(ref) {
  const main = objectView(ref);
  const linked = [];
  const val = (view, n) => view.props.find(p => p.name === n && p.index === 0)?.value;
  const add = (label, objPath) => {
    const r = objPath ? pkg.findPath(objPath) : 0;
    if (r > 0 && !linked.some(l => l.view.ref === r)) { const view = objectView(r); linked.push({ label, view }); return view; }
    return null;
  };
  const item = items.find(i => i.ref === ref);
  let mesh = null, icon = [], costumes;
  if (item.category === 'hero') {
    add('Player', val(main, 'PlayerTemplate'));
    (val(main, 'PlayerAbilityTemplates') || []).forEach((a, i) => add('Ability ' + (i + 1), a));
    costumes = heroCostumes(main);
    const tiny = pkg.findPath(val(main, 'TinyIcon') || '');
    if (tiny > 0) icon = [{ param: 'Tiny', ref: tiny, name: pkg.name(tiny) }];
  } else {
    const weapon = add('Weapon', val(main, 'EquipmentWeaponTemplate'));
    if (weapon) add('Projectile', val(weapon, 'ProjectileTemplate'));
    add('Projectile', val(main, 'ProjectileTemplate'));
    const found = findMesh(ref, 0, new Set());
    mesh = found ? { ref: found.mesh, scale: found.scale || 1, materials: found.materials || [] } : null;
    const iconRef = pkg.findPath(val(main, 'EquipmentIconMat') || '');
    if (iconRef > 0) icon = assets.materialTextures(iconRef).map(t => ({ param: t.param, ref: t.ref, name: pkg.name(t.ref) }));
  }
  // Material tabs expose emissive, brightness and the other shader values.
  const meshes = costumes ? costumes.map(c => c.mesh) : mesh ? [mesh] : [];
  const mats = new Set();
  meshes.forEach((m, i) => {
    const data = m && assets.mesh(m.ref, m.materials);
    const own = data ? [...new Set(data.materials)].filter(r => r > 0 && pkg.className(r) === 'MaterialInstanceConstant') : [];
    own.forEach(r => mats.add(r));
    if (costumes) costumes[i].materialPaths = own.map(r => pkg.path(r));
  });
  [...mats].forEach((r, i) => add(mats.size > 1 ? 'Material ' + (i + 1) : 'Material', pkg.path(r)));
  return { main, linked, mesh, icon, costumes, item };
}

function heroCostumes(main) {
  const list = main.props.find(p => p.name === 'HeroCostumes')?.items || [];
  return list.map((entry, index) => {
    const get = n => entry.find(p => p.name.toLowerCase() === n)?.value;
    const meshRef = pkg.findPath(get('costumemesh') || '');
    return {
      index, name: get('costumename') || (index ? 'Costume ' + (index + 1) : 'Default'),
      mesh: meshRef > 0 ? { ref: meshRef, materials: [], scale: 1 } : null,
      colors: ['c1', 'c2', 'c3'].map(n => get(n) || [1, 1, 1, 1]),
    };
  });
}

// ---- searching for swappable objects ----
function searchObjects(cls, q) {
  const out = [];
  const group = /Mesh$/.test(cls) ? [cls] : /^Material/.test(cls) ? ['Material', 'MaterialInstanceConstant'] : null;
  const prefix = /^(DunDefProjectile|DunDefHomingProjectile)/.test(cls) ? /Projectile/ : /^DunDefWeapon/.test(cls) ? /^DunDefWeapon/ : /DamageType/.test(cls) || cls === 'Class' ? /DamageType/ : null;
  q = q.toLowerCase();
  const total = pkg.exports.length + pkg.imports.length;
  for (let k = 0; k < total && out.length < 80; k++) {
    const ref = k < pkg.exports.length ? k + 1 : -(k - pkg.exports.length + 1);
    const c = pkg.className(ref), name = pkg.name(ref);
    if (name.startsWith('Default__')) continue;
    if (prefix && /DamageType/.test(prefix.source)) { if (!(c === 'Class' && prefix.test(name))) continue; }
    else if (group ? !group.includes(c) : prefix ? !prefix.test(c) : c !== cls) continue;
    const p = pkg.path(ref);
    if (p.toLowerCase().includes(q)) out.push(p);
  }
  return out;
}

// ---- live editing of the running game ----
const engine = new Engine();
const live = { on: false, queue: Promise.resolve() };
// one at a time, so writes land in the order they were made
function push(changes) {
  const run = live.queue.then(() => engine.apply(changes));
  live.queue = run.catch(() => {});
  return run.catch(e => ({ done: [], skipped: [], error: e.message }));
}
const allChanges = () => Object.entries(edits).flatMap(([object, list]) => Object.values(list).map(e => ({ object, path: e.path, value: e.value })));

const keyOf = steps => steps.map(s => Array.isArray(s) ? s.join('#') : s).join('/');
// anything we wrote that is no longer an edit goes back, whether or not Live is on now
const orphans = () => engine.orphans((object, steps) => !!edits[object]?.[keyOf(steps)]);

// ---- install / restore ----
function gameRunning() {
  // tests run against a copied game tree while the real game may be open
  if (process.env.DD_GAME && process.env.DD_IGNORE_RUNNING_GAME === '1') return false;
  try {
    const out = process.platform === 'win32' ? execSync('tasklist /fo csv /nh', { encoding: 'utf8' }) : execSync('ps -A -o comm=,args=', { encoding: 'utf8', maxBuffer: 1 << 24 });
    return /DunDefGame|DungeonDefenders/i.test(out);
  } catch { return false; }
}

function buildPackage() {
  const original = pkg.d;
  const appended = [];
  let end = original.length;
  const header = [];
  for (const objPath of new Set([...Object.keys(edits), ...(missions.active() ? [missions.HERO_MANAGER] : [])])) {
    const ref = pkg.findPath(objPath);
    const customHere = objPath === missions.HERO_MANAGER && missions.active();
    if (ref <= 0 || (!Object.keys(edits[objPath] || {}).length && !customHere)) continue;
    const e = pkg.exports[ref - 1], x = edited(ref);
    if (customHere) missions.patch(x.props);
    const props = pkg.writeProps(x.props);
    const blob = Buffer.concat([x.head, props, x.tail]);
    // Same size or smaller stays in place; bigger objects move to the end of the file.
    const offset = blob.length <= e.size ? e.offset : end;
    if (offset === end) { appended.push(blob); end += blob.length; }
    header.push({ e, blob, offset });
  }
  const out = Buffer.concat([original, ...appended]);
  for (const { e, blob, offset } of header) {
    if (offset === e.offset) blob.copy(out, offset);
    out.writeInt32LE(blob.length, e.sizePos);
    out.writeInt32LE(offset, e.sizePos + 4);
  }
  return out;
}

const LOCHASH = path.join(DATA, 'localization.json'); // what we last wrote, per file

function applyLocalization() {
  const byFile = new Map();
  for (const [objPath, list] of Object.entries(edits)) {
    const f = locFile(objPath);
    if (!f) continue;
    for (const e of Object.values(list)) if (e.path.length === 1 && typeof e.value === 'string' && /Name|Description/.test(e.path[0][0])) {
      if (!byFile.has(f)) byFile.set(f, []);
      byFile.get(f).push([objPath, e.path[0][0], e.value]);
    }
  }
  restoreLocalization();
  const hashes = {};
  for (const [f, changes] of byFile) {
    const live = path.join(LOC, f);
    let { text, wide } = readText(live);
    let touched = false;
    for (const [objPath, key, value] of changes) {
      const range = locSection(text, objPath);
      if (!range) continue;
      const section = text.slice(...range);
      const line = new RegExp(`^${key}=.*?(?=\\r?$)`, 'm');
      if (!line.test(section)) continue;
      const clean = value.replace(/"/g, "'").replace(/\r?\n/g, '\\n');
      text = text.slice(0, range[0]) + section.replace(line, () => `${key}="${clean}"`) + text.slice(range[1]);
      touched = true;
    }
    if (!touched) continue;
    wide ||= /[^\x00-\xff]/.test(text);
    const out = wide ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : Buffer.from(text, 'latin1');
    fs.mkdirSync(LOCBACKUP, { recursive: true });
    safe.copy(live, path.join(LOCBACKUP, f));
    hashes[f] = safe.hash(out);
    safe.write(LOCHASH, JSON.stringify(hashes));
    safe.write(live, out);
  }
}
function restoreLocalization() {
  if (!fs.existsSync(LOCBACKUP)) return;
  const hashes = safe.readJson(LOCHASH, {});
  for (const f of fs.readdirSync(LOCBACKUP)) {
    if (f.endsWith('.tmp') || f.endsWith('.stale')) continue;
    const backup = path.join(LOCBACKUP, f), live = path.join(LOC, f);
    // only undo our own file; if the game replaced it since, keep the newer one
    if (fs.existsSync(live) && safe.hash(fs.readFileSync(live)) === hashes[f]) {
      safe.copy(backup, live);
      fs.unlinkSync(backup);
    } else fs.renameSync(backup, backup + '.stale');
  }
}

function install() {
  if (gameRunning()) throw new Error('Close Dungeon Defenders first, then apply again.');
  if (!installedOurs()) {
    const now = fs.statSync(TARGET);
    if (now.size !== loaded.size || Math.abs(now.mtimeMs - loaded.mtimeMs) > 2000)
      throw new Error('The game files changed since the tool started. Restart the mod tool, then apply.');
    safe.copy(TARGET, BACKUP);
  }
  if (missions.active() || Object.values(edits).some(list => Object.keys(list).length)) safe.write(TARGET, buildPackage());
  else if (installedOurs()) safe.copy(BACKUP, TARGET);
  missions.markApplied(true);
  applyLocalization();
  rules.install();
}

function restore() {
  if (gameRunning()) throw new Error('Close Dungeon Defenders first.');
  if (installedOurs()) safe.copy(BACKUP, TARGET);
  restoreLocalization();
  rules.restore();
  missions.markApplied(false);
}

const builds = require('./builds')(GAME, gameRunning); // 32-bit and 64-bit mods managers, picked by ?build= / body.build
const mods = builds.mods, packs = builds.packs;
const sync = require('./savesync')({ game: GAME, backups: path.join(DATA, 'save-backups'), flag: path.join(DATA, 'auto-sync.on'), gameRunning, catalog: saves.catalog });
const missions = require('./missions')({ pkg, data: DATA, cooked: COOKED });

const status = () => ({
  live: live.on,
  rulesChanged: rules.changed(),
  rulesPending: rules.pending(),
  edited: Object.keys(edits).filter(k => Object.keys(edits[k]).length),
  installed: !!installedOurs(),
  missions: missions.summary(),
  language: LANG,
});

// ---- http ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const body = req => new Promise((res, rej) => {
  let s = '';
  req.setEncoding('utf8');
  req.on('data', c => { s += c; if (s.length > 5e6) { req.destroy(); rej(new Error('Request too large')); } });
  req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch (e) { rej(e); } });
});

const validPath = p => Array.isArray(p) && p.length > 0 && p.every(s => Array.isArray(s)
  ? typeof s[0] === 'string' && Number.isInteger(s[1]) && s[1] >= 0 && s[1] < 4096
  : Number.isInteger(s) && s >= 0 && s < 100000);

const saveEdits = () => safe.write(EDITS, JSON.stringify(edits, null, 1));

// Hero colors above 2 or below 0 make the game quit to the menu on spawn (DunDefPlayer.SetMyCustomColors),
// and costume and preset colors end up as hero colors. Keep them in 0..2.
function capHeroColor(ref, steps, value) {
  if (pkg.className(ref) !== 'DunDefHero' || steps.length !== 3 || !/^(HeroCostumes|colorTemplates)$/.test(steps[0][0]) ||
    !Array.isArray(steps[2]) || !/^c[123]$/i.test(steps[2][0]) || !Array.isArray(value)) return value;
  return value.map((x, i) => i < 3 && typeof x === 'number' ? Math.max(0, Math.min(2, x)) : x);
}
// One stored edit, checked and in canonical form.
function makeEdit(object, steps, value) {
  if (!validPath(steps)) throw new Error('Bad property path');
  const ref = pkg.findPath(object);
  if (ref <= 0) throw new Error('Unknown object ' + object);
  const spec = steps.length === 1 ? schema[familyOf(pkg.className(ref))]?.get(steps[0][0]) : undefined;
  return { ref, key: keyOf(steps), edit: { path: steps, value: capHeroColor(ref, steps, value), spec } };
}

// Extension modules: every server/ext/*.js exports (ctx) => ({ get(p,q), post(p,body) }); return undefined to pass.
const exts = [];
try {
  const dir = path.join(__dirname, 'ext');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) {
    try { exts.push(require(path.join(dir, f))({ game: GAME, data: DATA, root: ROOT, gameRunning, builds, mods, packs, saves, pkg, port: PORT })); }
    catch (e) { console.error('extension ' + f + ' failed to load: ' + e.message); }
  }
} catch (e) { console.error('extensions: ' + e.message); }

const server = http.createServer(async (req, res) => {
  const send = (code, data, type = 'application/json', cache) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': cache || 'no-store' });
    res.end(Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data));
  };
  try {
    // only answer pages served by us
    const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
    if (!hosts.includes(req.headers.host)) return send(403, { error: 'forbidden' });
    if (req.method === 'POST' && (!/^application\/json/.test(req.headers['content-type'] || '') ||
      (req.headers.origin && !hosts.includes(req.headers.origin.replace('http://', ''))))) return send(403, { error: 'forbidden' });

    const url = new URL(req.url, 'http://x');
    const p = url.pathname, q = url.searchParams;
    for (const x of exts) if (req.method === 'GET') { const r = await x.get?.(p, q, req); if (r !== undefined && r !== null) return r && r.__raw ? send(200, r.body, r.type) : send(200, r); }
    if (p === '/api/items') return send(200, { items, ...status() });
    if (p === '/api/item') {
      const ref = +q.get('ref');
      if (!catalogued(ref)) return send(404, { error: 'No such item' });
      return send(200, itemView(ref));
    }
    if (p === '/api/mesh') {
      const mats = (q.get('mats') || '').split(',').filter(Boolean).map(Number);
      const m = assets.mesh(+q.get('ref'), mats);
      return m ? send(200, m) : send(404, { error: 'Mesh could not be read' });
    }
    if (p === '/api/texture' || p === '/api/icon') {
      const ref = +q.get('ref');
      let img = null;
      if (p === '/api/icon') {
        const hero = items.find(i => i.ref === ref && i.category === 'hero');
        if (hero) {
          const map = assets.props(ref);
          const tiny = assets.value(map, 'TinyIcon')?.ref;
          if (tiny > 0) img = assets.texture(tiny, 128);
          for (const name of ['ColorableMiniMapIconMat', 'HeroIconMaterial']) {
            const mat = assets.value(map, name)?.ref;
            if (!img && mat > 0) img = assets.icon(mat, [[1, 1, 1], [1, 1, 1]]);
          }
        } else if (catalogued(ref)) {
          const map = assets.props(ref);
          for (const prop of edited(ref).props) map.set(prop.name + '#' + prop.index, prop);
          const mat = assets.value(map, 'EquipmentIconMat')?.ref;
          const colors = ['PrimaryColorSets', 'SecondaryColorSets'].map(n => assets.value(map, n)?.value?.[0] || [1, 1, 1]);
          if (mat > 0) img = assets.icon(mat, colors.map(c => c.slice(0, 3).map(x => Math.pow(Math.max(0, Math.min(1, x)), 1 / 2.2))));
        }
      } else if (ref > 0 && pkg.className(ref) === 'Texture2D') img = assets.texture(ref);
      return img ? send(200, img, 'image/png', p === '/api/icon' ? undefined : 'max-age=3600') : send(404, { error: 'no texture' });
    }
    if (p === '/api/search') return send(200, searchObjects(q.get('cls') || '', q.get('q') || ''));
    if (p === '/api/export') return send(200, { edits, rules: rules.values });
    if (p === '/api/save' && req.method === 'GET') return send(200, saves.load());
    if (p === '/api/rules' && req.method === 'GET') return send(200, rules.list());
    if (req.method === 'GET' && p.startsWith('/api/mods')) { const r = mods.get(p, q); if (r) return send(200, r); }
    if (req.method === 'GET' && p === '/api/packs') return send(200, packs.get(p, q));
    if (req.method === 'GET' && p.startsWith('/api/sync')) { const r = sync.get(p, q); if (r) return send(200, r); }
    if (req.method === 'GET' && p === '/api/missions') return send(200, { ...missions.list(), ...status(), language: LANG });

    if (req.method === 'POST') {
      const b = await body(req);
      if (p === '/api/edit') {
        // {changes:[{object, path, value}], item}
        if (!catalogued(b.item)) throw new Error('No such item');
        if (!Array.isArray(b.changes) || !b.changes.length) throw new Error('Nothing to change');
        const before = JSON.stringify(edits);
        try {
          for (const c of b.changes) {
            if (!c || typeof c !== 'object') throw new Error('Bad change');
            const { ref, key, edit } = makeEdit(c.object, c.path, c.value);
            (edits[c.object] ||= {})[key] = edit;
            edited(ref); // validates
          }
        } catch (e) { edits = JSON.parse(before); throw e; }
        saveEdits();
        const result = live.on ? await push(b.changes) : null;
        return send(200, { view: itemView(b.item), liveResult: result, ...status() });
      }
      if (p === '/api/rules') { rules.set(b.id, b.value); return send(200, { rules: rules.list(), ...status() }); }
      if (p === '/api/live') {
        live.on = !!b.on;
        if (!live.on) return send(200, status());
        const result = await push([...orphans(), ...allChanges()]); // connects, and sends what is already edited
        if (result.error) live.on = false;
        return send(200, { liveResult: result, ...status() });
      }
      if (p === '/api/revert') {
        if (!b.all && (!Array.isArray(b.objects) || !b.objects.every(o => typeof o === 'string'))) throw new Error('Nothing to revert');
        if (b.all) { edits = {}; rules.clear(); }
        else for (const o of b.objects) {
          if (b.key) delete edits[o]?.[b.key]; else delete edits[o];
          if (edits[o] && !Object.keys(edits[o]).length) delete edits[o];
        }
        saveEdits();
        const undo = orphans();
        const result = undo.length ? await push(undo) : null;
        return send(200, { view: b.item ? itemView(b.item) : null, liveResult: result, ...status() });
      }
      if (p === '/api/import') {
        const plain = o => o && typeof o === 'object' && !Array.isArray(o);
        if (!plain(b.edits) || (b.rules !== undefined && !plain(b.rules))) throw new Error('That is not a mod file.');
        for (const [id, v] of Object.entries(b.rules || {})) rules.check(id, v);
        const before = edits;
        edits = {};
        try {
          // rebuilt from paths and values only: keys and property types come from the game, not the file
          for (const [o, list] of Object.entries(b.edits)) {
            if (!plain(list)) throw new Error('Bad entry for ' + o + ' in mod file');
            for (const e of Object.values(list)) {
              if (!plain(e) || !validPath(e.path)) throw new Error('Bad property path in mod file');
              const { key, edit } = makeEdit(o, e.path, e.value);
              (edits[o] ||= {})[key] = edit;
            }
            if (edits[o]) edited(pkg.findPath(o));
          }
        }
        catch (e) { edits = before; throw e; }
        rules.load(b.rules || {});
        saveEdits();
        const changes = [...orphans(), ...(live.on ? allChanges() : [])];
        const result = changes.length ? await push(changes) : null;
        return send(200, { liveResult: result, ...status() });
      }
      if (p === '/api/save' || p === '/api/save/undo') {
        if (gameRunning()) throw new Error('Close Dungeon Defenders first. It would overwrite your changes.');
        if (p === '/api/save') return send(200, { ok: true, report: saves.write(b.version, b) });
        saves.undo();
        return send(200, { ok: true });
      }
      if (p.startsWith('/api/sync')) { const r = sync.post(p, b); if (r) return send(200, r); }
      if (p.startsWith('/api/mods/')) { const r = mods.post(p, b); if (r) return send(200, r); }
      if (p.startsWith('/api/packs/')) { const r = packs.post(p, b); if (r) return send(200, r); }
      if (p.startsWith('/api/missions/')) { const r = missions.post(p, b); if (r) return send(200, { ...r, ...status() }); }
      for (const x of exts) { const r = await x.post?.(p, b); if (r !== undefined && r !== null) return send(200, r); }
      if (p === '/api/install') { install(); return send(200, status()); }
      if (p === '/api/restore') { restore(); return send(200, status()); }
    }

    const file = path.join(ROOT, 'web', p === '/' ? 'index.html' : path.basename(p));
    if (fs.existsSync(file)) return send(200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
    if (req.method === 'GET' && !p.startsWith('/api/') && /text\/html/.test(req.headers.accept || '')) {
      const nf = path.join(ROOT, 'web', '404.html');
      if (fs.existsSync(nf)) return send(404, fs.readFileSync(nf), 'text/html; charset=utf-8');
    }
    send(404, { error: 'not found' });
  } catch (e) {
    console.error(e instanceof TypeError || e instanceof RangeError ? e : e.message);
    send(400, { error: e.message, issues: e.issues, overridable: e.overridable });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Mod tool ready:  http://localhost:${PORT}\n  Keep this window open while you use it.\n`);
  if (process.argv.includes('--open')) exec(`start "" http://localhost:${PORT}`);
});
