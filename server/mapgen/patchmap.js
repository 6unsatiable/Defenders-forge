'use strict';
/*
 * patchmap.js: patch a COPY of a stock map package from a JSON recipe (offline, never touches the game folder).
 *
 *   node server/mapgen/patchmap.js <recipe.json> --out <dir> [--src-dir <dir>] [--dry]
 *   node server/mapgen/patchmap.js --inspect <package.upk>        (game type information of a map)
 *
 * Built on pkgmodel.js (append strategy: every old byte and export offset stays, changed export data is appended, the tables are
 * rewritten at the end), the same writer the map generator uses (its output loads and plays in the real game, research/newmaps/05).
 *
 * Recipe (all keys except `rules` optional):
 * {
 *   "name": "FG_Frostdale",                      // free text
 *   "source": "Frostdale",                       // package stem, looked up in --src-dir (default: <game>\UDKGame\CookedPCConsole, read only)
 *   "output": "FG_Frostdale",                    // output stem, file <output>.upk is written into --out
 *   "package": { "rename": true, "guid": "auto" },   // root Package export gets the output name; new GUID ("auto" = derived from the recipe, or 32 hex digits)
 *   "expectSource": { "exports": 10575, "imports": 700, "worldInfoGameTypes": [null] },   // refuse to patch a different file
 *   "createImports": true,                       // allow adding "Package.Class" imports for classes the package does not import yet (default true)
 *   "rules": [ { "op": "...", ... }, ... ]
 * }
 *
 * Object selector (`object`): a full path "TheWorld.PersistentLevel.WorldInfo_6", or {"class":"WorldInfo","index":0}, or "@WorldInfo"
 * (the level's WorldInfo) / "@MyMapInfo" (the object WorldInfo.MyMapInfo points to).
 * Reference values: a path of an object that exists in the package ("DunDefSpecial.GameInfo_Delivery" as an import or export), a
 * "Package.Class" path that is added as a class import, or null (null reference).
 *
 * Ops:
 *   setObject       {object, prop, value}                     ObjectProperty
 *   setObjectArray  {object, prop, values:[ref...]}           ArrayProperty of object references (game type lists, GameInfoClasses ...)
 *   setInt / setFloat / setBool / setName / setString {object, prop, value}
 *   setIntArray / setFloatArray {object, prop, values}
 *   setEnum         {object, prop, enum, value}               ByteProperty with an enum (written as a name; NOT proven in game)
 *   setBytes        {object, prop, type, hex, struct?}        escape hatch: raw property payload
 *   deleteProp      {object, prop}
 *   setClass        {object, class}                           change the class of an export (e.g. map info class)
 * An existing property keeps its position and type; a different type is an error. A property that is not declared by the class is
 * written anyway (the game skips unknown tagged properties, unverified), so `deleteProp` the ones the new class does not have.
 *
 * Warning: a "Package.Class" value that the package does not import yet becomes a NEW import without any check that the class exists in the game
 * (the report lists them in `addedImports`: read that list, a typo here only shows up as a null reference or a crash in the game).
 *
 * Safety: the source is only read; the output path may not be inside <game>\UDKGame or <game>\Binaries (checked by walking up to a
 * folder that holds Binaries\Win32\DunDefGame.exe, and by any `CookedPCConsole` path segment); the output may not equal the source.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Pkg, TAG } = require('./pkgmodel');
const upk = require('../upk');

const GAME_DIR = path.resolve(__dirname, '..', '..', '..');
const COOKED = path.join(GAME_DIR, 'UDKGame', 'CookedPCConsole');

const OPS = new Set(['setObject', 'setObjectArray', 'setInt', 'setFloat', 'setBool', 'setName', 'setString', 'setIntArray', 'setFloatArray',
  'setEnum', 'setBytes', 'deleteProp', 'setClass']);
const NAME_RE = /^[A-Za-z0-9_]+$/;

// ---------------------------------------------------------------- safety
function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
// returns an error text when `target` (a file or directory) is somewhere the tool must never write, else null
function forbiddenOutput(target) {
  const abs = path.resolve(target);
  if (abs.split(/[\\/]/).some(s => s.toLowerCase() === 'cookedpcconsole')) return 'path contains a CookedPCConsole folder';
  for (let d = abs; ; d = path.dirname(d)) {
    try {
      if (fs.existsSync(path.join(d, 'Binaries', 'Win32', 'DunDefGame.exe')) || fs.existsSync(path.join(d, 'Binaries', 'Win64', 'DunDefGame.exe'))) {
        for (const sub of ['UDKGame', 'Binaries', 'Engine']) if (isInside(abs, path.join(d, sub))) return `path is inside the game's ${sub} folder (${path.join(d, sub)})`;
        break;
      }
    } catch (_) { /* unreadable parent: keep walking */ }
    if (path.dirname(d) === d) break;
  }
  return null;
}

// ---------------------------------------------------------------- recipe validation
function validateRecipe(r) {
  const errors = [];
  const e = m => errors.push(m);
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['recipe must be a JSON object'];
  for (const k of ['source', 'output']) if (typeof r[k] !== 'string' || !NAME_RE.test(r[k])) e(`"${k}" must be a package stem (letters, digits, underscore)`);
  if (r.package !== undefined) {
    if (typeof r.package !== 'object' || r.package === null) e('"package" must be an object');
    else {
      if (r.package.rename !== undefined && typeof r.package.rename !== 'boolean') e('package.rename must be true or false');
      const g = r.package.guid;
      if (g !== undefined && g !== 'auto' && !(typeof g === 'string' && /^[0-9a-fA-F]{32}$/.test(g))) e('package.guid must be "auto" or 32 hex digits');
    }
  }
  if (r.createImports !== undefined && typeof r.createImports !== 'boolean') e('"createImports" must be true or false');
  if (!Array.isArray(r.rules) || !r.rules.length) e('"rules" must be a non-empty array');
  (Array.isArray(r.rules) ? r.rules : []).forEach((u, i) => {
    const at = `rules[${i}]`;
    if (!u || typeof u !== 'object') return e(`${at} must be an object`);
    if (!OPS.has(u.op)) return e(`${at}: unknown op "${u.op}" (known: ${[...OPS].join(', ')})`);
    const sel = u.object;
    const okSel = typeof sel === 'string' ? sel.length > 0 : (sel && typeof sel === 'object' && typeof sel.class === 'string');
    if (!okSel) e(`${at} (${u.op}): "object" must be a path, "@WorldInfo", "@MyMapInfo" or {"class": "..."}`);
    if (u.op !== 'setClass' && (typeof u.prop !== 'string' || !NAME_RE.test(u.prop))) e(`${at} (${u.op}): "prop" must be a property name`);
    const isRef = v => v === null || (typeof v === 'string' && v.length > 0);
    switch (u.op) {
      case 'setObject': if (!isRef(u.value)) e(`${at}: "value" must be a path or null`); break;
      case 'setObjectArray': if (!Array.isArray(u.values) || !u.values.every(isRef)) e(`${at}: "values" must be an array of paths or null`); break;
      case 'setInt': if (!Number.isInteger(u.value) || u.value < -2147483648 || u.value > 2147483647) e(`${at}: "value" must be a 32-bit integer`); break;
      case 'setFloat': if (typeof u.value !== 'number' || !isFinite(u.value)) e(`${at}: "value" must be a finite number`); break;
      case 'setBool': if (typeof u.value !== 'boolean') e(`${at}: "value" must be true or false`); break;
      case 'setName': if (typeof u.value !== 'string' || !u.value) e(`${at}: "value" must be a name`); break;
      case 'setString': if (typeof u.value !== 'string') e(`${at}: "value" must be a string`); break;
      case 'setIntArray': if (!Array.isArray(u.values) || !u.values.every(Number.isInteger)) e(`${at}: "values" must be an array of integers`); break;
      case 'setFloatArray': if (!Array.isArray(u.values) || !u.values.every(v => typeof v === 'number' && isFinite(v))) e(`${at}: "values" must be an array of numbers`); break;
      case 'setEnum': if (typeof u.enum !== 'string' || typeof u.value !== 'string') e(`${at}: "enum" and "value" must be names`); break;
      case 'setBytes':
        if (typeof u.type !== 'string' || !/Property$/.test(u.type)) e(`${at}: "type" must be a property type like "IntProperty"`);
        if (typeof u.hex !== 'string' || !/^([0-9a-fA-F]{2})*$/.test(u.hex)) e(`${at}: "hex" must be an even number of hex digits`);
        break;
      case 'setClass': if (typeof u.class !== 'string' || !u.class) e(`${at}: "class" must be a class path`); break;
      default: break;
    }
  });
  return errors;
}

// ---------------------------------------------------------------- package helpers
function classOfExport(pkg, k) { return pkg.className(k); }
function worldInfoRef(pkg) {
  for (let k = 1; k <= pkg.exports.length; k++) if (pkg.exports[k - 1].cls && pkg.className(k) === 'WorldInfo' && pkg.path(k).startsWith('TheWorld.PersistentLevel.')) return k;
  return 0;
}
function readObjArray(raw) {
  if (raw.length < 4) return null;
  const n = raw.readInt32LE(0);
  if (n < 0 || raw.length !== 4 + 4 * n) return null;
  const out = []; for (let i = 0; i < n; i++) out.push(raw.readInt32LE(4 + 4 * i));
  return out;
}
// "Frostdale" game type information (used by the recipes' expectSource and by --inspect)
function inspectGameType(buf) {
  const pkg = buf instanceof Pkg ? buf : Pkg.fromRaw(buf);
  const wi = worldInfoRef(pkg);
  const res = { exports: pkg.exports.length, imports: pkg.imports.length, worldInfo: wi ? pkg.path(wi) : null, gameTypesSupported: null, mapInfoClass: null, mapInfoGameInfoClasses: null };
  if (!wi) return res;
  const o = pkg.parseObj(wi); if (!o) return res;
  const nameOfRef = r => (r === 0 ? null : pkg.path(r));
  const gt = pkg.getProp(o, 'GameTypesSupportedOnThisMap');
  res.gameTypesSupported = gt ? (readObjArray(gt.raw) || []).map(nameOfRef) : [];
  const mi = pkg.getProp(o, 'MyMapInfo');
  if (mi) {
    const mref = mi.raw.readInt32LE(0);
    if (mref > 0) {
      res.mapInfoClass = pkg.className(mref);
      const m = pkg.parseObj(mref), gc = m && pkg.getProp(m, 'GameInfoClasses');
      res.mapInfoGameInfoClasses = gc ? (readObjArray(gc.raw) || []).map(nameOfRef) : [];
    }
  }
  return res;
}

// resolve a reference value (path | null) to an object ref; may add a class import
function resolveRef(pkg, value, ctx) {
  if (value === null) return 0;
  const found = pkg.findPath(value);
  if (found) return found;
  const m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)$/.exec(value);
  if (!m) throw new Error(`object "${value}" is not in the package and is not a "Package.Class" path`);
  if (pkg.findPath(m[1]) > 0) throw new Error(`"${value}": "${m[1]}" is an export of this package, not a class package (typo in the object path?)`);
  if (ctx.createImports === false) throw new Error(`class "${value}" is not imported by the package (createImports is off)`);
  const ref = pkg.ensureChain([{ name: m[1], pkg: 'Core', cls: 'Package' }, { name: m[2], pkg: 'Core', cls: 'Class' }]);
  ctx.addedImports.push(value);
  return ref;
}
function selectObject(pkg, sel) {
  if (sel === '@WorldInfo') { const r = worldInfoRef(pkg); if (!r) throw new Error('no WorldInfo in the package'); return r; }
  if (sel === '@MyMapInfo') {
    const wi = worldInfoRef(pkg); if (!wi) throw new Error('no WorldInfo in the package');
    const o = pkg.parseObj(wi), p = o && pkg.getProp(o, 'MyMapInfo');
    const r = p ? p.raw.readInt32LE(0) : 0;
    if (r <= 0) throw new Error('WorldInfo.MyMapInfo is not set to an export');
    return r;
  }
  if (typeof sel === 'object') {
    const hits = [];
    for (let k = 1; k <= pkg.exports.length; k++) if (pkg.exports[k - 1].cls && pkg.className(k) === sel.class) hits.push(k);
    const idx = sel.index || 0;
    if (!hits[idx]) throw new Error(`no export #${idx} of class ${sel.class} (found ${hits.length})`);
    return hits[idx];
  }
  const r = pkg.findPath(sel);
  if (!r) throw new Error(`object "${sel}" not found`);
  if (r < 0) throw new Error(`object "${sel}" is an import, not an export of this package`);
  return r;
}

const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); return b; };
const f32 = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
function strBytes(s) {
  if (/^[\x00-\x7f]*$/.test(s)) { const b = Buffer.alloc(4 + s.length + 1); b.writeInt32LE(s.length + 1, 0); b.write(s, 4, 'latin1'); return b; }
  const b = Buffer.alloc(4 + (s.length + 1) * 2); b.writeInt32LE(-(s.length + 1), 0); b.write(s, 4, 'utf16le'); return b;
}

// ---------------------------------------------------------------- the patcher
// buf: Buffer of the source package (compressed or not). Returns { buffer, report }. Throws on a bad recipe or a rule that cannot be applied.
function patchPackage(buf, recipe, opts = {}) {
  const rerr = validateRecipe(recipe);
  if (rerr.length) throw new Error('invalid recipe:\n  ' + rerr.join('\n  '));
  const pkg = Pkg.fromRaw(buf);
  const srcPkg = Pkg.fromRaw(buf);          // untouched copy for the verification
  const report = { name: recipe.name || recipe.output, source: recipe.source, output: recipe.output, rules: [], addedImports: [], changedExports: [], package: null };

  const ex = recipe.expectSource;
  if (ex) {
    const info = inspectGameType(pkg);
    if (ex.exports !== undefined && ex.exports !== info.exports) throw new Error(`source has ${info.exports} exports, the recipe expects ${ex.exports} (wrong file?)`);
    if (ex.imports !== undefined && ex.imports !== info.imports) throw new Error(`source has ${info.imports} imports, the recipe expects ${ex.imports} (wrong file?)`);
    if (ex.worldInfoGameTypes !== undefined && JSON.stringify(ex.worldInfoGameTypes) !== JSON.stringify(info.gameTypesSupported)) {
      throw new Error(`WorldInfo.GameTypesSupportedOnThisMap is ${JSON.stringify(info.gameTypesSupported)}, the recipe expects ${JSON.stringify(ex.worldInfoGameTypes)}`);
    }
  }

  // ---- package identity
  const pk = recipe.package || {};
  if (pk.rename !== false) {
    const root = pkg.exports.findIndex(e => e.outer === 0 && pkg.nameOf(e.cls) === 'Package' && pkg.fname(e.name).toLowerCase() === recipe.source.toLowerCase()) + 1;
    if (!root) throw new Error(`root Package export named "${recipe.source}" not found (the package name in the file differs from its file name; set package.rename to false)`);
    const oldName = pkg.fname(pkg.exports[root - 1].name), idx = pkg.exports[root - 1].name[0];
    if (pkg.exports[root - 1].name[1]) throw new Error('root package name has an instance number');
    if (pkg.nameIndex.has(recipe.output) && pkg.nameIndex.get(recipe.output) !== idx) throw new Error(`name "${recipe.output}" already exists in the package name table`);
    // the name table entry is shared: every export/import that uses it would be renamed too, so refuse unless only the root package does
    const shared = pkg.exports.filter((e, k) => k !== root - 1 && (e.name[0] === idx || (e.cls > 0 && false))).length +
      pkg.imports.filter(m => m.name[0] === idx || m.pkg[0] === idx || m.cls[0] === idx).length;
    if (shared) throw new Error(`the name "${oldName}" is also used by ${shared} other export/import entries; renaming the root package would rename them too (set package.rename to false)`);
    pkg.names[idx].s = recipe.output; pkg.nameIndex.delete(oldName); pkg.nameIndex.set(recipe.output, idx);
    const guid = pk.guid && pk.guid !== 'auto' ? Buffer.from(pk.guid, 'hex')
      : crypto.createHash('md5').update(JSON.stringify(recipe)).update(srcPkg.guid).digest();
    if (guid.equals(srcPkg.guid)) throw new Error('new GUID equals the source GUID');
    if (pkg.exports[root - 1].guid.equals(pkg.guid)) pkg.exports[root - 1].guid = Buffer.from(guid);
    pkg.guid = Buffer.from(guid);
    report.package = { oldName, name: recipe.output, guid: guid.toString('hex') };
  }

  // ---- rules
  const ctx = { createImports: recipe.createImports, addedImports: report.addedImports };
  const objs = new Map();       // ref -> parsed object
  const getObj = ref => {
    if (!objs.has(ref)) {
      const o = pkg.parseObj(ref);
      if (!o) throw new Error(`export #${ref} (${pkg.path(ref)}) has no readable property list`);
      objs.set(ref, o);
    }
    return objs.get(ref);
  };
  const classChanges = new Map();
  recipe.rules.forEach((u, i) => {
    const at = `rules[${i}] ${u.op}`;
    try {
      const ref = selectObject(pkg, u.object);
      const log = { op: u.op, object: pkg.path(ref), prop: u.prop };
      if (u.op === 'setClass') {
        const cref = resolveRef(pkg, u.class, ctx);
        if (!cref) throw new Error('class must not be null');
        if (pkg.exports[ref - 1].cls === cref) throw new Error(`export already has class ${u.class}`);
        log.from = pkg.className(ref); log.to = u.class;
        pkg.exports[ref - 1].cls = cref; classChanges.set(ref, cref);
        report.changedExports.push(ref);
        report.rules.push(log); return;
      }
      const o = getObj(ref);
      const cur = pkg.getProp(o, u.prop);
      const want = {
        setObject: 'ObjectProperty', setObjectArray: 'ArrayProperty', setInt: 'IntProperty', setFloat: 'FloatProperty', setBool: 'BoolProperty',
        setName: 'NameProperty', setString: 'StrProperty', setIntArray: 'ArrayProperty', setFloatArray: 'ArrayProperty', setEnum: 'ByteProperty',
        setBytes: u.type, deleteProp: null,
      }[u.op];
      if (u.op === 'deleteProp') {
        if (!cur) throw new Error(`property ${u.prop} not present on ${log.object}`);
        log.was = cur.type; pkg.delProp(o, u.prop);
      } else {
        if (cur && cur.type !== want) throw new Error(`property ${u.prop} is a ${cur.type}, the rule writes a ${want}`);
        let raw, sub;
        switch (u.op) {
          case 'setObject': raw = i32(resolveRef(pkg, u.value, ctx)); break;
          case 'setObjectArray': raw = Buffer.concat([i32(u.values.length), ...u.values.map(v => i32(resolveRef(pkg, v, ctx)))]); break;
          case 'setInt': raw = i32(u.value); break;
          case 'setFloat': raw = f32(u.value); break;
          case 'setBool': raw = Buffer.from([u.value ? 1 : 0]); break;
          case 'setName': raw = pkg.nameBytes(u.value); break;
          case 'setString': raw = strBytes(u.value); break;
          case 'setIntArray': raw = Buffer.concat([i32(u.values.length), ...u.values.map(i32)]); break;
          case 'setFloatArray': raw = Buffer.concat([i32(u.values.length), ...u.values.map(f32)]); break;
          case 'setEnum': raw = pkg.nameBytes(u.value); sub = u.enum; break;
          case 'setBytes': raw = Buffer.from(u.hex, 'hex'); sub = u.struct; break;
          default: throw new Error('unreachable');
        }
        if (cur) log.was = cur.raw.length > 64 ? `${cur.raw.length} bytes` : cur.raw.toString('hex');
        pkg.setProp(o, u.prop, want, raw, sub);
        // pkgmodel.setProp keeps the old struct/enum name of an existing property; the rule's enum/struct must win or the tag and the payload disagree
        if (cur && sub) { cur.sub = sub; cur.subRaw = pkg.nameBytes(sub); }
        log.now = raw.length > 64 ? `${raw.length} bytes` : raw.toString('hex');
      }
      if (!report.changedExports.includes(ref)) report.changedExports.push(ref);
      report.rules.push(log);
    } catch (e) { throw new Error(`${at}: ${e.message}`); }
  });
  for (const [ref, o] of objs) pkg.setData(ref, pkg.buildObj(o));

  const out = pkg.serialize();
  report.changedExportPaths = report.changedExports.map(r => pkg.path(r));
  report.outputInfo = { bytes: out.length, exports: pkg.exports.length, imports: pkg.imports.length, names: pkg.names.length, sourceBytes: buf.length };
  const v = verifyPatched(srcPkg, out, { changed: new Set(report.changedExports), recipe });
  report.verify = v;
  if (!v.ok) { const err = new Error('patched package failed verification:\n  ' + v.errors.join('\n  ')); err.report = report; throw err; }
  return { buffer: out, report };
}

// ---------------------------------------------------------------- verification (bytes of the output only)
// src: a Pkg of the source; out: Buffer. opts.changed = Set of export refs the recipe may change.
function verifyPatched(src, out, opts = {}) {
  const errors = [], warnings = [];
  const err = m => { if (errors.length < 100) errors.push(m); };
  let pkg;
  try { if (!Buffer.isBuffer(out)) throw new Error('output is not a Buffer'); pkg = new Pkg(out); } catch (e) { return { ok: false, errors: ['re-parse failed: ' + e.message], warnings }; }
  try {
    const NE = pkg.exports.length, NI = pkg.imports.length, NN = pkg.names.length;
    if (out.readUInt32LE(0) !== TAG) err('bad package tag');
    if (out.readUInt32LE(4) !== src.buf.readUInt32LE(4)) err('package version changed');
    if (pkg.packageFlags & 0x02000000) err('StoreCompressed flag still set');
    if (upk.decompress(out) !== out) err('output is not a plain uncompressed package');
    let old; try { old = new upk.Package(out); } catch (e) { err('server/upk.js cannot parse the output: ' + e.message); }
    if (old && (old.exports.length !== NE || old.imports.length !== NI || old.names.length !== NN)) err('server/upk.js sees different table counts');
    if (pkg.generations.length !== 1 || pkg.generations[0].exports !== NE || pkg.generations[0].names !== NN) err('generation counts do not match the tables');
    const c = pkg.hdrPos.counts;
    const nameOff = out.readInt32LE(c + 4), expOff = out.readInt32LE(c + 12), impOff = out.readInt32LE(c + 20), depOff = out.readInt32LE(c + 24);
    if (!(nameOff < impOff && impOff < expOff && expOff < depOff && depOff + 4 * NE === out.length)) err('table offsets out of order or trailing bytes');
    if (NE < src.exports.length || NI < src.imports.length || NN < src.names.length) err('tables got smaller');
    // names: the old ones are unchanged except the renamed root
    const renamed = opts.recipe && opts.recipe.package && opts.recipe.package.rename === false ? null : (opts.recipe && opts.recipe.output);
    for (let k = 0; k < src.names.length; k++) {
      if (pkg.names[k].s !== src.names[k].s && !(renamed && pkg.names[k].s === renamed)) err(`name ${k} changed (${src.names[k].s} -> ${pkg.names[k].s})`);
      if (pkg.names[k].flags !== src.names[k].flags) err(`name ${k} flags changed`);
    }
    const nameOk = a => a[0] >= 0 && a[0] < NN && a[1] >= 0;
    const refOk = r => r === 0 || (r > 0 ? r <= NE : -r <= NI);
    pkg.imports.forEach((m, k) => {
      if (!nameOk(m.pkg) || !nameOk(m.cls) || !nameOk(m.name)) err(`import ${k + 1}: bad name index`);
      if (!refOk(m.outer)) err(`import ${k + 1}: outer out of range`);
      let r = -(k + 1), n = 0; while (r < 0 && n++ < 64) r = pkg.imports[-r - 1].outer; if (n >= 64) err(`import ${k + 1}: outer chain does not end`);
      if (k < src.imports.length && JSON.stringify(m) !== JSON.stringify(src.imports[k])) err(`old import ${k + 1} changed`);
    });
    const seen = new Set();
    for (let k = src.imports.length; k < NI; k++) { const p = pkg.path(-(k + 1)); if (seen.has(p)) err(`duplicate new import ${p}`); seen.add(p); if (src.findPath(p)) err(`new import ${p} already existed in the source`); }
    pkg.exports.forEach((e, k) => {
      const ref = k + 1;
      if (!nameOk(e.name)) err(`export ${ref}: bad name index`);
      for (const f of ['cls', 'sup', 'outer', 'arch']) if (!refOk(e[f])) err(`export ${ref}: ${f} out of range`);
      if (e.offset < 0 || e.offset + e.size > expOff) err(`export ${ref}: data outside the file body`);
    });
    const rt = !(opts.recipe && opts.recipe.package && opts.recipe.package.rename === false);
    // untouched exports: same table row and the same bytes
    const changed = opts.changed || new Set();
    let identical = 0;
    for (let k = 1; k <= src.exports.length; k++) {
      if (changed.has(k)) continue;
      const a = src.exports[k - 1], b = pkg.exports[k - 1];
      const same = a.cls === b.cls && a.sup === b.sup && a.outer === b.outer && a.arch === b.arch && a.flags === b.flags && a.eflags === b.eflags &&
        a.name[0] === b.name[0] && a.name[1] === b.name[1] && a.size === b.size && a.offset === b.offset && a.guid.equals(b.guid);
      if (!same && !(a.outer === 0 && pkg.nameOf(b.cls) === 'Package' && rt && opts.recipe && pkg.fname(b.name) === opts.recipe.output)) { err(`untouched export ${k} (${src.path(k)}) has a different table row`); continue; }
      if (a.offset >= 0 && !src.data(k).equals(pkg.data(k))) { err(`untouched export ${k} (${src.path(k)}) has different bytes`); continue; }
      identical++;
    }
    // changed exports: the property list must parse to None and the object body after it must be byte-identical to the source
    for (const ref of changed) {
      const o = pkg.parseObj(ref), so = src.parseObj(ref);
      if (!o) { err(`changed export ${ref} (${pkg.path(ref)}): property list does not parse`); continue; }
      if (so && !so.tail.equals(o.tail)) err(`changed export ${ref}: object tail differs from the source`);
      if (so && !so.head.equals(o.head)) err(`changed export ${ref}: object head differs from the source`);
    }
    if (rt && pkg.guid.equals(src.guid)) err('package GUID was not changed');
    if (!rt && !pkg.guid.equals(src.guid)) err('package GUID changed although the package is not renamed');
    return { ok: errors.length === 0, errors, warnings, info: { exports: NE, imports: NI, names: NN, identicalExports: identical, changedExports: changed.size } };
  } catch (e) { return { ok: false, errors: ['verification crashed: ' + e.message], warnings }; }
}

// ---------------------------------------------------------------- files
function sourcePath(recipe, srcDir) {
  const dir = srcDir || COOKED;
  const p = path.join(dir, recipe.source + '.upk');
  return p;
}
// Reads the source, patches it, writes <outDir>/<output>.upk. dry: nothing is written.
function patchFile(recipe, opts = {}) {
  const rerr = validateRecipe(recipe);
  if (rerr.length) throw new Error('invalid recipe:\n  ' + rerr.join('\n  '));
  const srcFile = sourcePath(recipe, opts.srcDir);
  if (!fs.existsSync(srcFile)) throw new Error(`source package not found: ${srcFile}`);
  const outDir = path.resolve(opts.outDir || path.join(os.tmpdir(), 'forge-patchmap'));
  const outFile = path.join(outDir, recipe.output + '.upk');
  const bad = forbiddenOutput(outDir);
  if (bad) throw new Error(`refusing to write there: ${bad}`);
  if (path.resolve(outFile).toLowerCase() === path.resolve(srcFile).toLowerCase()) throw new Error('output would overwrite the source');
  const res = patchPackage(fs.readFileSync(srcFile), recipe, opts);
  res.report.sourceFile = srcFile; res.report.outputFile = outFile;
  if (!opts.dry) { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(outFile, res.buffer); }
  return res;
}

// ---------------------------------------------------------------- CLI
function main(argv) {
  const args = argv.slice();
  const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  if (args.includes('--inspect')) {
    const f = opt('--inspect');
    const info = inspectGameType(fs.readFileSync(f));
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }
  const rf = args.find((a, i) => !a.startsWith('--') && !['--out', '--src-dir'].includes(args[i - 1]));
  if (!rf || args.includes('--help')) {
    console.log('usage: node server/mapgen/patchmap.js <recipe.json> --out <dir> [--src-dir <dir>] [--dry]\n       node server/mapgen/patchmap.js --inspect <package.upk>');
    return args.includes('--help') ? 0 : 2;
  }
  let recipe;
  try { recipe = JSON.parse(fs.readFileSync(rf, 'utf8')); } catch (e) { console.error('cannot read the recipe: ' + e.message); return 2; }
  try {
    const { report } = patchFile(recipe, { outDir: opt('--out'), srcDir: opt('--src-dir'), dry: args.includes('--dry') });
    console.log(JSON.stringify(report, (k, v) => (k === 'changedExports' ? undefined : v), 2));
    console.log(args.includes('--dry') ? 'dry run: nothing written' : 'written: ' + report.outputFile);
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

module.exports = { patchPackage, patchFile, validateRecipe, verifyPatched, inspectGameType, forbiddenOutput, OPS, COOKED };
if (require.main === module) process.exit(main(process.argv.slice(2)));
