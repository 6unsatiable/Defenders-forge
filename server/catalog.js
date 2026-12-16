'use strict';
// Item catalogue and object views over the unpacked Startup package: what the editor lists, shows and searches.
// Built lazily by server.js (the package takes a couple of seconds to unpack), so tools that never open
// the item editor start quickly and stay small.
const { decode, applyEdit, ENUMS } = require('./values');

/**
 * @typedef {{ref:number, path:string, cls:string, category:string, name:string, pack:string, hasIcon:boolean}} CatalogItem
 */
/**
 * @param {{pkg: import('./upk').Package, assets: import('./assets').Assets, localization: ReturnType<typeof import('./localization')>, getEdits: () => Object<string, Object>}} deps
 * getEdits returns the CURRENT pending-edit map (server.js replaces the map on import / revert).
 */
module.exports = function createCatalog({ pkg, assets, localization, getEdits }) {
const { localized } = localization;
const edits = () => getEdits();

// ---- catalogue ----

function category(map, cls) {
  const t = assets.value(map, 'EquipmentType')?.value || 'EQT_WEAPON';
  if (cls.includes('Familiar') || t === 'EQT_FAMILIAR') return 'pet';
  if (t.startsWith('EQT_ARMOR')) return 'armor';
  if (t.startsWith('EQT_ACCESSORY') || t === 'EQT_MASK') return 'accessory';
  return assets.value(map, 'EquipmentWeaponTemplate')?.ref ? 'weapon' : 'other';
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
// ---- item detail ----

// Edited property list of an object (original + pending edits).
function edited(ref) {
  const x = pkg.parseExport(ref);
  const props = x.props.slice();
  for (const e of Object.values(edits()[pkg.path(ref)] || {})) {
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
    if (row && row.kind === 'string' && !edits()[objPath]?.[name + '#0']) row.value = value;
  }
  for (const [key, e] of Object.entries(edits()[objPath] || {})) {
    const row = rows.get(e.path[0][0] + '#' + e.path[0][1]);
    if (row) { row.modified = true; row.inherited = false; }
  }
  const addable = [...(schema[familyOf(cls)]?.values() || [])].map(spec => spec.type === 'ByteProperty' && ENUMS[spec.sub] ? { ...spec, options: ENUMS[spec.sub] } : spec);
  return { path: objPath, cls, ref, props: [...rows.values()], addable, modified: Object.keys(edits()[objPath] || {}) };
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

return { items, schema, byPath, familyOf, catalogued, catalog, edited, describe, objectView, itemView, searchObjects, findMesh };
};
