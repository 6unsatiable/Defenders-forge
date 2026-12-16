'use strict';
// Defender's Forge map generator: JSON level description -> NEW Dungeon Defenders map package (UE3 v679, uncompressed).
// Method: keep a stock wave map ("skeleton", default DD_Entryway_03) byte-for-byte (all Kismet, game info, gameplay actors,
// embedded content stay at the same export index / file offset), then
//   1. append new exports (floor/wall/prop StaticMeshActors, lights) and rewritten exports (Level, WorldInfo, gameplay actors, NavigationMeshBase x2),
//   2. re-write the name/import/export/depends tables at the end of the file ("append" strategy; no bulk-data offsets move).
// What is proven offline and what is hypothesis is listed in research/newmaps/04-ingame-test-plan.md and docs/maps-schema.md.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pkg } = require('./pkgmodel');
const { normalize, floorRects } = require('./layout');
const { parseLevel, buildLevel } = require('./level');
const nav = require('./navmesh');
const { scanKismet } = require('./kscan');
const pack = require('../assetgen/pack');

const DEG = 65536 / 360;
const ACTOR_FLAGS = 0x0207000100000000n, COMP_FLAGS = 0x0007000100000000n;
const GAME_DIR = process.env.DD_GAME_DIR || path.resolve(__dirname, '../../..');
// Asset projects made with the Assets page (data/assets-projects/<name>/project.json + src/); a level lists them in "assets" and places their meshes as props
const defaultAssetsDir = () => process.env.DD_ASSETS_DIR || path.resolve(__dirname, '../../data/assets-projects');

const PALETTE = {
  floor: 'JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat',
  wall: 'JordansGameplay_Assets.Materials.LeaderboardStone_Mat',
  wood: 'JordansGameplay_Assets.Materials.Magic_ForgeWood_Mat',
  plain: 'EngineMaterials.DefaultMaterial',
  unlit: 'Base_Materials.StaticMeshes.Unlit.SM_Opaque_Unlit',
};
const MESH_ALIAS = { cube: 'DunDefMisc.CollisionCube', block: 'DunDefMisc.CollisionCube', collisioncube: 'DunDefMisc.CollisionCube' };
// actors kept from the skeleton (re-placed); everything else in Level.Actors is dropped unless Kismet references it
const KEEP = new Set(['WorldInfo', 'PlayerStart', 'DunDefCrystalCore', 'DunDefForge', 'DunDefTreasureChest', 'DunDefDjinnManager', 'DunDefWaveBillboard',
  'DunDefMiniMap', 'Note', 'DunDefCustomNode', 'FlightPathNode', 'Pylon', 'NavMeshBoundsVolume']);
// not kept on purpose: PhysicsVolume (in Entryway a pain-causing lava volume, DamagePerSec 100000, PainInterval 0.1, at the donor's coordinates)

// ---------- skeleton cache ----------
const cache = new Map();
function skeletonPath(name, opts = {}) {
  if (opts.skeletonFile) return opts.skeletonFile;
  const dirs = [opts.skeletonDir, process.env.DD_SKELETON_DIR].filter(Boolean);
  for (const d of dirs) for (const suf of ['.unpacked.upk', '.dec.upk', '.upk']) { const f = path.join(d, name + suf); if (fs.existsSync(f)) return f; }
  const f = path.join(GAME_DIR, 'UDKGame', 'CookedPCConsole', name + '.upk');
  if (fs.existsSync(f)) return f;
  throw new Error(`skeleton map "${name}" not found (set DD_GAME_DIR or opts.skeletonFile)`);
}
function loadSkeletonBuffer(name, opts) {
  const f = skeletonPath(name, opts);
  const st = fs.statSync(f), key = f + ':' + st.mtimeMs;
  if (!cache.has(key)) {
    const { decompress } = require('../upk');
    cache.clear();
    cache.set(key, decompress(fs.readFileSync(f)));
  }
  return { buf: cache.get(key), file: f };
}

// ---------- small encoders ----------
const f32b = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
const i32b = v => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); return b; };
const vec = (x, y, z) => Buffer.concat([f32b(x), f32b(y), f32b(z)]);
const rot = (p, y, r) => Buffer.concat([i32b(Math.round(p * DEG)), i32b(Math.round(y * DEG)), i32b(Math.round(r * DEG))]);
const fstrb = s => { const b = Buffer.alloc(4 + s.length + 1); b.writeInt32LE(s.length + 1, 0); b.write(s, 4, 'latin1'); return b; };
const readVec = raw => [raw.readFloatLE(0), raw.readFloatLE(4), raw.readFloatLE(8)];

class Gen {
  constructor(pkg, L, opts) {
    this.pkg = pkg; this.L = L; this.opts = opts || {};
    this.S = L.cellSize; this.report = { notes: [], counts: {} };
    this.nextNet = pkg.generations[0].netObjs;      // new NetIndex values start above everything the donor uses
    this.serial = 9000;
    this.createdActors = [];
    this.seed = 0;
  }
  // deterministic pseudo-random 16 bytes (builds are reproducible byte for byte)
  det(label) { return crypto.createHash('md5').update(this.L.file + '|' + (this.opts.salt || '') + '|' + label + '|' + (this.seed++)).digest(); }
  note(m) { this.report.notes.push(m); }
  count(k, n = 1) { this.report.counts[k] = (this.report.counts[k] || 0) + n; }
  edit(ref, fn) {
    const o = this.pkg.parseObj(ref);
    if (!o) throw new Error('cannot parse export ' + ref + ' ' + this.pkg.path(ref));
    fn(o); this.pkg.setData(ref, this.pkg.buildObj(o));
  }
  setLoc(o, x, y, z) { this.pkg.setProp(o, 'Location', 'StructProperty', vec(x, y, z), 'Vector'); }
  setRot(o, p, y, r) { this.pkg.setProp(o, 'Rotation', 'StructProperty', rot(p, y, r), 'Rotator'); }
  floorAt(x, y) { const c = this.L.cellAt(x, y); return c ? c.z : this.L.floorZ; }
  walkable(x, y) { return !!this.L.cellAt(x, y); }
  // nearest walkable point at one of several offsets around (x,y)
  nearWalkable(x, y, radii) {
    if (this.walkable(x, y)) return [x, y];
    for (const r of radii) for (let a = 0; a < 8; a++) {
      const px = x + r * Math.cos(a * Math.PI / 4), py = y + r * Math.sin(a * Math.PI / 4);
      if (this.walkable(px, py)) return [px, py];
    }
    return [x, y];
  }
  newNet() { return this.nextNet++; }
  fname(s) { return this.pkg.nameRef(s); }
  actorHead(clsRef, net) {
    const h = Buffer.alloc(30);
    h.writeInt32LE(clsRef, 0); h.writeInt32LE(clsRef, 4); h.writeBigUInt64LE(0xFFFFFFFFFFFFFFFFn, 8);
    h.writeUInt16LE(0x41, 16); h.writeInt32LE(0, 18); h.writeInt32LE(-1, 22); h.writeInt32LE(net, 26);
    return h;
  }
  addActorExport(clsRef, base, props, levelRef) {
    const pkg = this.pkg;
    const net = this.newNet();
    const name = `${base}_${this.serial++}`;
    const data = Buffer.concat([this.actorHead(clsRef, net), pkg.writeProps(props)]);
    const ref = pkg.addExport({ cls: clsRef, sup: 0, outer: levelRef, name: pkg.nameRef(name), arch: 0, flags: ACTOR_FLAGS, eflags: 0, nets: [], guid: Buffer.alloc(16), pflags: 0 }, data);
    return { ref, name, net };
  }
  addCompExport(clsRef, archRef, outerRef, base, props, tail) {
    const pkg = this.pkg;
    const net = this.newNet();
    const head = Buffer.alloc(8); head.writeInt32LE(0, 0); head.writeInt32LE(net, 4);
    const data = Buffer.concat([head, pkg.writeProps(props), tail]);
    return pkg.addExport({ cls: clsRef, sup: 0, outer: outerRef, name: pkg.nameRef(`${base}_${this.serial++}`), arch: archRef, flags: COMP_FLAGS, eflags: 0, nets: [], guid: Buffer.alloc(16), pflags: 0 }, data);
  }
}

function findByClass(pkg, name) {
  const out = [];
  pkg.exports.forEach((e, k) => { if (e.cls && pkg.nameOf(e.cls) === name) out.push(k + 1); });
  return out;
}
function importOf(pkg, path_) { const r = pkg.findPath(path_); return r < 0 ? r : 0; }
function matImport(pkg, matPath) {
  const parts = matPath.split('.');
  const spec = parts.map((n, k) => k === parts.length - 1 ? { name: n, pkg: 'Engine', cls: 'Material' } : { name: n, pkg: 'Core', cls: 'Package' });
  return pkg.ensureChain(spec);
}
function resolveMesh(pkg, mesh, allowImport) {
  const p = MESH_ALIAS[String(mesh).toLowerCase()] || mesh;
  const r = pkg.findPath(p);
  if (r < 0 || (r > 0 && pkg.className(r) === 'StaticMesh')) return r;
  if (p === 'DunDefMisc.CollisionCube') allowImport = true;
  if (r > 0) throw new Error(`mesh "${p}" exists but is a ${pkg.className(r)}`);
  if (allowImport) {
    const parts = p.split('.');
    return pkg.ensureChain(parts.map((n, k) => k === parts.length - 1 ? { name: n, pkg: 'Engine', cls: 'StaticMesh' } : { name: n, pkg: 'Core', cls: 'Package' }));
  }
  throw new Error(`mesh "${p}" is not present in the skeleton package (use a mesh the skeleton carries, an alias [cube], or set "importResident": true on the prop for Startup_INT/Engine meshes)`);
}

// ---------- the build ----------
function build(levelJson, opts = {}) {
  const n = normalize(levelJson);
  if (n.errors.length) { const e = new Error('invalid level: ' + n.errors.join('; ')); e.errors = n.errors; throw e; }
  const L = n.level; L.warnings = n.warnings;
  const { buf, file: skFile } = loadSkeletonBuffer(L.skeleton, opts);
  const pkg = new Pkg(buf);
  const g = new Gen(pkg, L, opts);
  g.report.warnings = n.warnings.slice();
  g.report.skeleton = { name: L.skeleton, file: skFile, exports: pkg.exports.length };
  const S = L.cellSize;
  const levelRef = findByClass(pkg, 'Level')[0], worldRef = findByClass(pkg, 'World')[0];
  if (!levelRef || !worldRef) throw new Error('skeleton is not a map (no Level/World export)');
  const lv = parseLevel(pkg, levelRef);
  const cn = r => pkg.nameOf(pkg.exports[r - 1].cls);
  const donorActors = lv.actors.filter(r => r > 0);
  const byClass = {};
  for (const r of donorActors) (byClass[cn(r)] = byClass[cn(r)] || []).push(r);
  byClass.NoteLike = [...(byClass.Note || []), ...(byClass.DunDefCustomNode || [])];

  // --- package identity: rename root package export, new GUID ---
  const rootPkg = pkg.exports.findIndex(e => e.outer === 0 && e.guid.equals(pkg.guid) && pkg.nameOf(e.cls) === 'Package') + 1;
  if (!rootPkg) throw new Error('root Package export (guid == header guid) not found');
  const oldName = pkg.fname(pkg.exports[rootPkg - 1].name);
  pkg.names[pkg.exports[rootPkg - 1].name[0]].s = L.file; pkg.nameIndex.delete(oldName); pkg.nameIndex.set(L.file, pkg.exports[rootPkg - 1].name[0]);
  const guid = opts.guid ? Buffer.from(opts.guid, 'hex') : crypto.createHash('md5').update(JSON.stringify(levelJson) + (opts.salt || '')).digest();
  pkg.guid = Buffer.from(guid); pkg.exports[rootPkg - 1].guid = Buffer.from(guid);
  g.report.package = { name: L.file, oldName, guid: guid.toString('hex') };
  // stage 0..4 = how much is changed (bisecting an in-game failure): 0 rename+GUID+tables moved only, 1 + gameplay/nav/Level rewrite,
  // 2 + floor and wall geometry, 3 + props, 4 + lights (default, the full map)
  const stage = opts.stage === undefined ? 4 : opts.stage;
  g.report.stage = stage;
  if (stage === 0) {
    const out0 = pkg.serialize();
    g.report.output = { bytes: out0.length, exports: pkg.exports.length, names: pkg.names.length, imports: pkg.imports.length, netObjects: pkg.generations[0].netObjs, skeletonBytes: buf.length };
    return { buffer: out0, report: g.report, level: L, donorBuffer: buf, refs: { levelRef, worldRef } };
  }

  // --- Kismet-referenced actors (must stay in the level) ---
  const actorSet = new Set(donorActors);
  const ks = scanKismet(pkg, actorSet), kismetRefs = ks.refs, objLists = ks.lists;
  g.report.kismetActors = kismetRefs.size;

  // --- which donor actors survive ---
  const keep = [], parked = [], dropped = {};
  let firstPylon = 0;
  for (const r of donorActors) {
    const c = cn(r);
    if (c === 'Pylon' && firstPylon++) { dropped.Pylon = (dropped.Pylon || 0) + 1; continue; }   // one generated Pylon covers the map
    if (KEEP.has(c)) keep.push(r);
    else if (kismetRefs.has(r)) { keep.push(r); parked.push(r); }
    else dropped[c] = (dropped[c] || 0) + 1;
  }
  g.report.dropped = dropped;

  const wiRef = lv.actors[0];
  if (cn(wiRef) !== 'WorldInfo') throw new Error('Level.Actors[0] is not the WorldInfo');

  // --- gameplay actor placement ---
  const start = L.start, core = L.core;
  const ring = (cx, cy, rad, k, tot) => [cx + rad * Math.cos(2 * Math.PI * k / tot), cy + rad * Math.sin(2 * Math.PI * k / tot)];
  // PlayerStart ring
  (byClass.PlayerStart || []).forEach((r, k, a) => {
    const [px, py] = a.length === 1 ? [start.x, start.y] : g.nearWalkable(...ring(start.x, start.y, 100, k, a.length), [60, 120]);
    g.edit(r, o => {
      g.setLoc(o, px, py, g.floorAt(px, py) + 80); g.setRot(o, 0, start.yaw, 0);
      pkg.delProp(o, 'Base');
      pkg.setProp(o, 'PathList', 'ArrayProperty', i32b(0));
    });
  });
  g.count('PlayerStart', (byClass.PlayerStart || []).length);
  // crystal, forge, chest, djinn manager
  const cs = (byClass.DunDefCrystalCore || [])[0];
  if (!cs && !opts.allowNoCrystal) throw new Error(`skeleton ${L.skeleton} has no DunDefCrystalCore: it is not a crystal-defense wave map (pass allowNoCrystal to build anyway)`);
  if (cs) g.edit(cs, o => { g.setLoc(o, core.x, core.y, core.z + 150); pkg.delProp(o, 'Base'); });
  const near = (pt, off) => { const [x, y] = g.nearWalkable(pt.x + off[0], pt.y + off[1], [128, 256, 384]); return [x, y]; };
  const fg = (byClass.DunDefForge || [])[0];
  if (fg) { const [x, y] = L.forgePt ? [L.forgePt.x, L.forgePt.y] : near(core, [0, 320]); g.edit(fg, o => { g.setLoc(o, x, y, g.floorAt(x, y) + 40); pkg.delProp(o, 'Base'); }); g.report.forge = [x, y]; }
  const ch = (byClass.DunDefTreasureChest || [])[0];
  if (ch) { const [x, y] = L.chestPt ? [L.chestPt.x, L.chestPt.y] : near(core, [320, 0]); g.edit(ch, o => { g.setLoc(o, x, y, g.floorAt(x, y) + 76); pkg.delProp(o, 'Base'); }); }
  (byClass.DunDefDjinnManager || []).forEach(r => g.edit(r, o => { const [x, y] = near(start, [0, 192]); g.setLoc(o, x, y, g.floorAt(x, y)); }));
  (byClass.DunDefWaveBillboard || []).forEach((r, k) => g.edit(r, o => {
    const [x, y] = g.nearWalkable(...ring(start.x, start.y, 256, k, 4), [128, 256]);
    g.setLoc(o, x, y, g.floorAt(x, y) + 200); g.setRot(o, 0, (k * 90 + 180) % 360, 0);
  }));
  (byClass.DunDefMiniMap || []).forEach(r => g.edit(r, o => g.setLoc(o, L.bounds.cx, L.bounds.cy, L.floorZ - 300)));

  // --- enemy spawn Notes: one spawn point per Kismet spawn list (cycled), other Notes near the start ---
  const spawnNote = new Set();
  const sp = L.spawnPts;
  objLists.forEach((lst, li) => {
    const s = sp[li % sp.length];
    lst.notes.forEach((nr, k) => {
      if (spawnNote.has(nr)) return;
      spawnNote.add(nr);
      let x = s.x, y = s.y;
      if (k > 0) { const a = k * 2.399963, rad = 48 * Math.sqrt(k) + 32; [x, y] = g.nearWalkable(s.x + rad * Math.cos(a), s.y + rad * Math.sin(a), [0]); if (!g.walkable(x, y)) { x = s.x; y = s.y; } }
      g.edit(nr, o => { g.setLoc(o, x, y, g.floorAt(x, y) + 72); pkg.delProp(o, 'Base'); });
    });
  });
  g.report.spawnLists = objLists.length;
  byClass.NoteLike.filter(r => !spawnNote.has(r)).forEach((r, k) => g.edit(r, o => {
    const [x, y] = g.nearWalkable(start.x + 40 * (k % 5), start.y + 40 * Math.floor(k / 5), [60, 120]);
    g.setLoc(o, x, y, g.floorAt(x, y) + 72); pkg.delProp(o, 'Base');
  }));
  g.count('Note', byClass.NoteLike.length);

  // --- cameras look at the crystal; other Kismet-only actors are parked far above the level ---
  (byClass.CameraActor || []).forEach(r => g.edit(r, o => { g.setLoc(o, core.x, core.y - 1100, core.z + 800); g.setRot(o, -30, 90, 0); }));
  for (const r of parked) {
    if (cn(r) === 'CameraActor') continue;
    g.edit(r, o => { const q = pkg.getProp(o, 'Location'); const v = q ? readVec(q.raw) : [0, 0, 0]; g.setLoc(o, L.bounds.cx, L.bounds.cy, 40000 + v[2] * 0); pkg.delProp(o, 'Base'); });
  }
  g.report.parked = parked.length;

  // --- flyer path nodes: spread along lane polylines at a fixed height ---
  const fpn = byClass.FlightPathNode || [];
  fpn.forEach((r, k) => g.edit(r, o => {
    const p = L.flightPts[k % L.flightPts.length];
    const [x, y] = [p[0] + 16 * Math.floor(k / L.flightPts.length), p[1]];
    g.setLoc(o, x, y, g.floorAt(p[0], p[1]) + 520); pkg.delProp(o, 'Base');
  }));
  g.count('FlightPathNode', fpn.length);

  // --- navigation: path + obstacle mesh, Pylon, bounds volume ---
  const pylon = keep.find(r => cn(r) === 'Pylon');
  if (!pylon) throw new Error('skeleton has no Pylon');
  const pyO = pkg.parseObj(pylon);
  const meshRefs = [pyO.tail.readInt32LE(pyO.tail.length - 8), pyO.tail.readInt32LE(pyO.tail.length - 4)];
  if (meshRefs.some(r => r <= 0 || pkg.nameOf(pkg.exports[r - 1].cls) !== 'NavigationMeshBase')) throw new Error('Pylon tail does not reference two NavigationMeshBase exports');
  const edgeNameIdx = pkg.nameIndex.get('FNavMeshEdgeBase');
  if (edgeNameIdx === undefined) throw new Error('skeleton name table lacks FNavMeshEdgeBase');
  const donorMesh = nav.parseMesh(pkg.data(meshRefs[0]), edgeNameIdx);
  const typeSize = donorMesh.edgeHdr.length ? donorMesh.edgeHdr[0].size : 76;
  const oldPath = nav.parseMesh(pkg.data(meshRefs[0]), edgeNameIdx), oldObs = nav.parseMesh(pkg.data(meshRefs[1]), edgeNameIdx);
  const built = nav.buildFromCells(L.cells, S, { noneIdx: pkg.nameIndex.get('None'), edgeNameIdx, typeSize, pathNetIndex: oldPath.netIndex, obstacleNetIndex: oldObs.netIndex });
  pkg.setData(meshRefs[0], nav.serializeMesh(built.path));
  pkg.setData(meshRefs[1], nav.serializeMesh(built.obstacle));
  g.report.nav = { ...built.stats, edgeStructSize: typeSize, bytes: [pkg.data(meshRefs[0]).length, pkg.data(meshRefs[1]).length] };
  const radius = Math.min(7168, Math.hypot(L.bounds.maxx - L.bounds.minx, L.bounds.maxy - L.bounds.miny) / 2 * 1.05);
  g.edit(pylon, o => {
    g.setLoc(o, L.core.x, L.core.y, L.core.z + 50);
    pkg.setProp(o, 'ExpansionRadius', 'FloatProperty', f32b(radius));
    pkg.delProp(o, 'Base');
    pkg.setProp(o, 'NavGuid', 'StructProperty', crypto.createHash('md5').update(L.file + 'pylon').digest(), 'Guid');
  });
  const nbv = (byClass.NavMeshBoundsVolume || [])[0];
  if (nbv) g.edit(nbv, o => g.setLoc(o, L.bounds.cx, L.bounds.cy, L.floorZ - 100));

  // --- nextNavigationPoint chain: Pylon -> PlayerStarts -> FlightPathNodes ---
  const chain = [pylon, ...(byClass.PlayerStart || []), ...fpn];
  chain.forEach((r, k) => g.edit(r, o => {
    if (k + 1 < chain.length) pkg.setProp(o, 'nextNavigationPoint', 'ObjectProperty', i32b(chain[k + 1]));
    else pkg.delProp(o, 'nextNavigationPoint');
  }));

  // --- WorldInfo / MapInfo / Kismet tuning ---
  g.edit(wiRef, o => {
    pkg.setProp(o, 'Title', 'StrProperty', fstrb(L.name));
    pkg.setProp(o, 'KillZ', 'FloatProperty', f32b(L.floorZ - 1500));
    pkg.setProp(o, 'bPathsRebuilt', 'BoolProperty', Buffer.from([1]));
  });
  const mapInfo = findByClass(pkg, 'DunDefMapInfo')[0];
  if (mapInfo && L.objective) g.edit(mapInfo, o => pkg.setProp(o, 'DefaultMissionObjectiveText', 'StrProperty', fstrb(String(L.objective))));
  if (mapInfo && Number.isInteger(L.maxTowerUnits)) g.edit(mapInfo, o => pkg.setProp(o, 'MaxTowerUnits', 'IntProperty', i32b(L.maxTowerUnits)));
  const waves = Object.assign({}, L.waves || {});
  if (waves.final !== undefined) { waves.FinalWaveNumber = waves.final; delete waves.final; }
  g.report.kismetTuned = [];
  for (const k of [...findByClass(pkg, 'SeqVar_Int'), ...findByClass(pkg, 'SeqVar_Float')]) {
    const o = pkg.parseObj(k); if (!o) continue;
    const vn = pkg.getProp(o, 'VarName'); if (!vn || vn.raw.length !== 8) continue;
    const name = pkg.fname([vn.raw.readInt32LE(0), vn.raw.readInt32LE(4)]);
    if (!(name in waves)) continue;
    const isInt = pkg.nameOf(pkg.exports[k - 1].cls) === 'SeqVar_Int';
    g.edit(k, oo => pkg.setProp(oo, isInt ? 'IntValue' : 'FloatValue', isInt ? 'IntProperty' : 'FloatProperty', isInt ? i32b(waves[name]) : f32b(waves[name])));
    g.report.kismetTuned.push(`${name}=${waves[name]}`); delete waves[name];
  }
  for (const k of Object.keys(waves)) g.report.warnings.push(`waves.${k}: no matching SeqVar_Int/SeqVar_Float in the skeleton`);

  // --- new geometry ---
  const slot = g.slot = {};
  const ENG = { name: 'Engine', pkg: 'Core', cls: 'Package' };
  const smaCls = pkg.ensureChain([ENG, { name: 'StaticMeshActor', pkg: 'Core', cls: 'Class' }]);
  const smcCls = pkg.ensureChain([ENG, { name: 'StaticMeshComponent', pkg: 'Core', cls: 'Class' }]);
  const smcArch = pkg.ensureChain([ENG, { name: 'Default__StaticMeshActor', pkg: 'Engine', cls: 'StaticMeshActor' }, { name: 'StaticMeshComponent0', pkg: 'Engine', cls: 'StaticMeshComponent' }]);
  const tmplRef = findByClass(pkg, 'StaticMeshComponent').find(r => pkg.exports[r - 1].arch === smcArch && pkg.getProp(pkg.parseObj(r) || { props: [] }, 'LightingChannels'));
  const tmpl = tmplRef ? pkg.parseObj(tmplRef) : { props: [] };
  if (!tmplRef) g.report.warnings.push('skeleton has no StaticMeshComponent template; components use engine defaults only');
  const unlit = L.lighting === 'unlit';
  const dyn = L.lighting === 'dynamic' || L.lighting === 'both';
  const matCache = new Map();
  const matRef = key => {
    const own = typeof key === 'string' && /^FG_Assets_/.test(key) ? pkg.findPath(key) : 0;   // a material made by an embedded asset project (MIC export of this map)
    if (own > 0) return own;
    const mp = unlit ? PALETTE.unlit : (PALETTE[key] || key);
    if (!matCache.has(mp)) matCache.set(mp, matImport(pkg, mp));
    return matCache.get(mp);
  };
  const newActors = [];
  const addMeshActor = (meshRef, x, y, z, sx, sy, sz, yaw, matKey, collide) => {
    const props = [];
    const comp = [];
    for (const q of tmpl.props) {
      if (['StaticMesh', 'Materials', 'Scale3D', 'ReplacementPrimitive'].includes(q.name)) continue;
      comp.push({ ...q });
    }
    comp.unshift(pkg.mkProp('StaticMesh', 'ObjectProperty', i32b(meshRef)));
    if (matKey) comp.splice(1, 0, pkg.mkProp('Materials', 'ArrayProperty', Buffer.concat([i32b(1), i32b(matRef(matKey))])));
    if (dyn) {
      for (const [nme, val] of [['bAcceptsDynamicLights', 1], ['bForceDirectLightMap', 0], ['bUsePrecomputedShadows', 0]]) {
        const k = comp.findIndex(q => q.name === nme);
        if (k >= 0) comp[k] = { ...comp[k], raw: Buffer.from([val]) }; else comp.push(pkg.mkProp(nme, 'BoolProperty', Buffer.from([val])));
      }
    }
    if (collide === false) {
      for (const nme of ['CollideActors', 'BlockActors', 'BlockZeroExtent', 'BlockNonZeroExtent', 'BlockRigidBody']) comp.push(pkg.mkProp(nme, 'BoolProperty', Buffer.from([0])));
    }
    const actor = g.addActorExport(smaCls, 'StaticMeshActor', [], levelRef);
    const compRef = g.addCompExport(smcCls, smcArch, actor.ref, 'StaticMeshComponent', comp, Buffer.alloc(4));
    const aprops = [pkg.mkProp('StaticMeshComponent', 'ObjectProperty', i32b(compRef)), pkg.mkProp('Location', 'StructProperty', vec(x, y, z), 'Vector')];
    if (yaw) aprops.push(pkg.mkProp('Rotation', 'StructProperty', rot(0, yaw, 0), 'Rotator'));
    if (sx !== 1 || sy !== 1 || sz !== 1) aprops.push(pkg.mkProp('DrawScale3D', 'StructProperty', vec(sx, sy, sz), 'Vector'));
    aprops.push(pkg.mkProp('Tag', 'NameProperty', pkg.nameBytes('StaticMeshActor')), pkg.mkProp('CollisionComponent', 'ObjectProperty', i32b(compRef)));
    pkg.setData(actor.ref, Buffer.concat([g.actorHead(smaCls, actor.net), pkg.writeProps(aprops)]));
    newActors.push(actor.ref);
    return actor.ref;
  };
  const cube = resolveMesh(pkg, 'cube', true);   // DunDefMisc.CollisionCube lives in Startup_INT (always resident)
  const T = L.floorThickness, H = L.wallHeight, WT = L.wallThickness;
  for (const r of stage >= 2 ? floorRects(L.cells) : []) {
    const w = r.w * S, h = r.h * S;
    addMeshActor(cube, r.i * S + w / 2, r.j * S + h / 2, r.z - T / 2, w / 256, h / 256, T / 256, 0, L.cells.get(r.i + ',' + r.j).mat === 'floor' ? 'floor' : L.cells.get(r.i + ',' + r.j).mat, true);
    g.count('floorBlocks');
  }
  for (const w of stage >= 2 ? built.walls : []) {
    const lo = w.start * S - WT, hi = w.end * S + WT, ln = w.line * S;
    let cx, cy, sx, sy;
    const len = hi - lo;
    if (w.dir === 'x') { cx = (lo + hi) / 2; cy = ln - WT / 2; sx = len; sy = WT; }
    else if (w.dir === '-x') { cx = (lo + hi) / 2; cy = ln + WT / 2; sx = len; sy = WT; }
    else if (w.dir === 'y') { cx = ln + WT / 2; cy = (lo + hi) / 2; sx = WT; sy = len; }
    else { cx = ln - WT / 2; cy = (lo + hi) / 2; sx = WT; sy = len; }
    addMeshActor(cube, cx, cy, w.z - T + (H + T) / 2, sx / 256, sy / 256, (H + T) / 256, 0, 'wall', true);
    g.count('wallBlocks');
  }
  // imported assets: embed every listed project (textures, materials, meshes) into this map package; props then find them by object path
  const assetFixes = [];
  if (stage >= 3 && L.assets.length) {
    const dir = opts.assetsDir || defaultAssetsDir();
    g.report.assets = [];
    for (const name of L.assets) {
      let proj;
      try { proj = pack.loadProject(dir, name); } catch (e) { throw new Error(`assets: ${e.message}. Build it on the Assets page first, or remove "${name}" from the level's "assets".`); }
      const chk = pack.checkProject(proj.project, proj.readFile);
      if (chk.errors.length) throw new Error(`assets: project "${name}" has problems: ${chk.errors.slice(0, 3).join('; ')}`);
      let emb;
      try { emb = pack.embedProject(pkg, proj.project, proj.readFile, { seed: opts.guid || L.file }); } catch (e) { throw new Error(`assets: project "${name}" could not be embedded: ${e.message}`); }
      assetFixes.push(emb.fix);
      g.report.assets.push({ project: name, package: emb.stem, objects: emb.items.map(i => i.path), warnings: chk.warnings });
      for (const w of chk.warnings) g.report.warnings.push(`asset ${name}: ${w}`);
    }
  }
  for (const p of stage >= 3 ? L.propList : []) {
    let ref;
    try { ref = resolveMesh(pkg, p.mesh, p.importResident); } catch (e) { throw new Error('props: ' + e.message); }
    addMeshActor(ref, p.x, p.y, p.z, p.scale, p.scale, p.scale, p.yaw, p.material || null, p.collide);
    g.count('props');
  }

  // --- lights ---
  if (dyn && stage >= 4) {
    const dlCls = pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name: 'DirectionalLightToggleable', pkg: 'Core', cls: 'Class' }]);
    const dlDef = pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name: 'Default__DirectionalLightToggleable', pkg: 'Engine', cls: 'DirectionalLightToggleable' }]);
    const dlcCls = pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name: 'DirectionalLightComponent', pkg: 'Core', cls: 'Class' }]);
    const dlcArch = pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name: 'Default__DirectionalLightToggleable', pkg: 'Engine', cls: 'DirectionalLightToggleable' }, { name: 'DirectionalLightComponent0', pkg: 'Engine', cls: 'DirectionalLightComponent' }]);
    const sunSrc = findByClass(pkg, 'DirectionalLightComponent')[0];
    const sunProps = sunSrc ? pkg.parseObj(sunSrc).props.filter(q => !['LightGuid', 'LightmapGuid', 'Brightness', 'LightColor', 'LightingChannels'].includes(q.name)) : [];
    const lights = [{ b: 1.3, c: [255, 244, 224], pitch: -55, yaw: 35 }, { b: 0.55, c: [190, 205, 255], pitch: -35, yaw: 215 }];
    lights.forEach((ld, k) => {
      const comps = [...sunProps.map(q => ({ ...q })),
        pkg.mkProp('LightGuid', 'StructProperty', g.det('lightguid'), 'Guid'), pkg.mkProp('LightmapGuid', 'StructProperty', g.det('lightmapguid'), 'Guid'),
        pkg.mkProp('Brightness', 'FloatProperty', f32b(ld.b)), pkg.mkProp('LightColor', 'StructProperty', Buffer.from([ld.c[2], ld.c[1], ld.c[0], 255]), 'Color'),
        pkg.mkProp('bPrecomputedLightingIsValid', 'BoolProperty', Buffer.from([0])),
        // found in game (research 05): the donor sun carries LightingChannels with every channel false, so the light reached no static mesh
        pkg.mkProp('LightingChannels', 'StructProperty', pkg.writeProps(['bInitialized', 'Static', 'Dynamic', 'CompositeDynamic'].map(n => pkg.mkProp(n, 'BoolProperty', Buffer.from([1])))), 'LightingChannelContainer')];
      const actor = g.addActorExport(dlCls, 'DirectionalLightToggleable', [], levelRef);
      const compRef = g.addCompExport(dlcCls, dlcArch, actor.ref, 'DirectionalLightComponent', comps, Buffer.alloc(8));
      pkg.setData(actor.ref, Buffer.concat([g.actorHead(dlCls, actor.net), pkg.writeProps([
        pkg.mkProp('LightComponent', 'ObjectProperty', i32b(compRef)), pkg.mkProp('Location', 'StructProperty', vec(L.bounds.cx, L.bounds.cy, L.floorZ + 1500), 'Vector'),
        pkg.mkProp('Rotation', 'StructProperty', rot(ld.pitch, ld.yaw, 0), 'Rotator'), pkg.mkProp('Tag', 'NameProperty', pkg.nameBytes('DirectionalLightToggleable'))])]));
      newActors.push(actor.ref);
      g.count('lights');
    });
  }

  // --- Level: actor list, nav heads, empty texture-streaming map, no precomputed visibility ---
  const levelActors = [wiRef, 0, ...keep.filter(r => r !== wiRef), ...newActors];
  const navHeads = [chain[0], chain[chain.length - 1], 0, 0, pylon, pylon];
  pkg.setData(levelRef, buildLevel(lv, { actors: levelActors, mapName: L.file, nav: navHeads }));
  g.report.level = { actors: levelActors.length, keptFromSkeleton: keep.length, newActors: newActors.length, droppedVisibilityBytes: lv.trailingBytes };

  pkg.generations[0].netObjs = g.nextNet + 1;
  const out = pkg.serialize();
  for (const fix of assetFixes) fix(out);   // absolute bulk data offsets of the embedded textures / meshes are only known once the exports have a position
  g.report.output = { bytes: out.length, exports: pkg.exports.length, names: pkg.names.length, imports: pkg.imports.length, netObjects: pkg.generations[0].netObjs, skeletonBytes: buf.length };
  g.report.levelInfo = { cells: L.cells.size, bounds: L.bounds, file: L.file };
  return { buffer: out, report: g.report, level: L, donorBuffer: buf, refs: { levelRef, worldRef, pylon, meshRefs, wiRef, chain, newActors, spawnNote: [...spawnNote], core: cs } };
}

module.exports = { build, loadSkeletonBuffer, skeletonPath, PALETTE, GAME_DIR };
