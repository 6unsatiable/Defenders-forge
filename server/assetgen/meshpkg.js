'use strict';
// StaticMesh -> standalone package (uses assetgen/pkgnew.js + mapgen/pkgmodel.js, the writer proven in-game for generated maps).
//   makeMeshPackage('MyPkg', [{ name:'Cube', md: <mesh data>, materials:{slot: 'Package.Group.Material'}, collision:'none'|'box'|'hull', ... }])
//   -> { buf, meshes:[{name, path, ref, bodyRef, model}] }
// Exports: <pkg> (Package root), <pkg>.<Mesh> (StaticMesh), <pkg>.<Mesh>.RB_BodySetup_0 (when collision != none).
// Materials are IMPORTS of stock materials (default EngineMaterials.DefaultMaterial); a texture/MIC from another worker's generator can be referenced the same way.
const { Pkg } = require('../mapgen/pkgmodel');
const { newPackage } = require('./pkgnew');
const SM = require('./staticmesh');
const { convexElem, bounds } = require('./collision');

const MESH_FLAGS = 0x0007000400000000n, BODY_FLAGS = 0x0007000000000000n;
const PHYS_VERSION = 90030802;                 // RB_BodySetup.PreCachedPhysDataVersion seen on every stock static mesh body setup (0x05 02 08 52?) - copied verbatim
const DEFAULT_MATERIAL = 'EngineMaterials.DefaultMaterial';

const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); return b; };
const f32s = list => { const b = Buffer.alloc(list.length * 4); list.forEach((x, i) => b.writeFloatLE(x, i * 4)); return b; };
const arrRaw = (count, data) => Buffer.concat([i32(count), data]);

// path_ = 'Package.Group.Name' (class Material) or 'MaterialInstanceConstant:Package.Group.Name'
function materialImport(pkg, path_) {
  let cls = 'Material';
  const c = /^([A-Za-z]+):(.*)$/.exec(path_);
  if (c) { cls = c[1]; path_ = c[2]; }
  const parts = path_.split('.');
  if (parts.length < 2) throw new Error(`material "${path_}" must be a full path like Package.Material`);
  return pkg.ensureChain(parts.map((n, k) => k === parts.length - 1 ? { name: n, pkg: 'Engine', cls } : { name: n, pkg: 'Core', cls: 'Package' }));
}
function classImport(pkg, name) {
  return pkg.ensureChain([{ name: 'Engine', pkg: 'Core', cls: 'Package' }, { name, pkg: 'Core', cls: 'Class' }]);
}

// ---- RB_BodySetup ---------------------------------------------------------------------------------------------------
function aggGeomProp(pkg, shape, model) {
  let verts = [];
  const d = SM.decode(model, 0);
  for (let i = 0; i < d.positions.length; i += 3) verts.push([d.positions[i], d.positions[i + 1], d.positions[i + 2]]);
  const mk = (n, t, raw, sub) => pkg.mkProp(n, t, raw, sub);
  let inner;
  // In-game finding (research/assets/05-ingame-results.md, 64-bit): a body setup with a raw KBoxElem makes the StaticMeshComponent unusable (component bounds stay
  // garbage, the mesh is invisible and does not collide), a body setup with a convex element works. So 'box' = the bounding box written as a convex hull of its 8
  // corners; 'boxelem' keeps the raw KBoxElem layout for experiments only (not reachable from the project options).
  if (shape === 'box') {
    const b0 = bounds(verts);
    const cs = [];
    for (const x of [b0.min[0], b0.max[0]]) for (const y of [b0.min[1], b0.max[1]]) for (const z of [b0.min[2], b0.max[2]]) cs.push([x, y, z]);
    verts = cs; shape = 'hull';
  }
  if (shape === 'boxelem') {
    const b = bounds(verts);
    const c = [0, 1, 2].map(a => (b.min[a] + b.max[a]) / 2), sz = [0, 1, 2].map(a => Math.max(b.max[a] - b.min[a], 0.01));
    const tm = f32s([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, c[0], c[1], c[2], 1]);
    const elem = pkg.writeProps([mk('TM', 'StructProperty', tm, 'Matrix'), mk('X', 'FloatProperty', f32s([sz[0]])), mk('Y', 'FloatProperty', f32s([sz[1]])), mk('Z', 'FloatProperty', f32s([sz[2]])),
      mk('bNoRBCollision', 'BoolProperty', Buffer.from([0])), mk('bPerPolyShape', 'BoolProperty', Buffer.from([0]))]);
    inner = [mk('BoxElems', 'ArrayProperty', Buffer.concat([i32(1), elem]))];
  } else if (shape === 'hull') {
    const e = convexElem(verts);
    const vec = list => arrRaw(list.length, f32s(list.flat()));
    const planes = e.planes.map(p => [p.d, p.n[0], p.n[1], p.n[2]]);
    const box = Buffer.concat([f32s([...e.box.min, ...e.box.max]), Buffer.from([1])]);
    const elem = pkg.writeProps([
      mk('VertexData', 'ArrayProperty', vec(e.verts)),
      mk('PermutedVertexData', 'ArrayProperty', arrRaw(e.permuted.length, f32s(e.permuted.flat()))),
      mk('FaceTriData', 'ArrayProperty', Buffer.concat([i32(e.faceTri.length * 3), ...e.faceTri.flat().map(i32)])),
      mk('EdgeDirections', 'ArrayProperty', vec(e.edgeDirs)),
      mk('FaceNormalDirections', 'ArrayProperty', vec(e.faceDirs)),
      mk('FacePlaneData', 'ArrayProperty', arrRaw(planes.length, f32s(planes.flat()))),
      mk('ElemBox', 'StructProperty', box, 'Box'),
    ]);
    inner = [mk('ConvexElems', 'ArrayProperty', Buffer.concat([i32(1), elem]))];
  } else throw new Error('unknown collision shape ' + shape);
  return mk('AggGeom', 'StructProperty', pkg.writeProps(inner), 'KAggregateGeom');
}

// ---- package -------------------------------------------------------------------------------------------------------
// Adds the meshes to an EXISTING Pkg (a standalone package from pkgnew, or a map). root = outer package export of the meshes.
//   item.materials[slot]: a stock path string (import) or a positive export ref of this package (e.g. a MIC from the texture generator).
//   opts.netIndex: 'sequential' (default, standalone packages) or 'none' (NetIndex -1, used when embedding into a map whose actors own the numbers).
// Returns {out, net}. After pkg.serialize() call fixMeshOffsets(buf, out): the bulk data offsets are absolute file positions.
function addMeshes(pkg, root, pkgName, items, opts = {}) {
  const meshCls = classImport(pkg, 'StaticMesh'), bodyCls = classImport(pkg, 'RB_BodySetup');
  const out = [];
  let net = 0;
  const nextNet = () => opts.netIndex === 'none' ? -1 : net++;
  for (const it of items) {
    const slots = it.md.sections.filter(s => s.tris.length).map(s => s.material);
    const matMap = it.materials || {};
    const slotPath = s => matMap[s] || (/\./.test(s) ? s : (opts.defaultMaterial || DEFAULT_MATERIAL));
    const refs = slots.map(s => { const m = slotPath(s); return Number.isInteger(m) && m > 0 ? m : materialImport(pkg, m); });
    const collision = it.collision || 'none';
    const meshRef = pkg.exports.length + 1, bodyRef = collision === 'none' ? 0 : meshRef + 1;
    const model = SM.fromMeshData(it.md, { ...it.build, materialRefs: refs, bodySetup: bodyRef, guid: it.guid || (opts.seed !== undefined ? require('crypto').createHash('md5').update(String(opts.seed) + '|mesh|' + pkgName + '|' + it.name).digest() : undefined) });
    const problems = SM.validate(model);
    if (problems.length) throw new Error(`generated mesh "${it.name}" is inconsistent: ${problems.slice(0, 3).join('; ')}`);
    const props = [];
    if (bodyRef) props.push(pkg.mkProp('BodySetup', 'ObjectProperty', i32(bodyRef)));
    if (it.lightMapCoordinateIndex) props.push(pkg.mkProp('LightMapCoordinateIndex', 'IntProperty', i32(it.lightMapCoordinateIndex)));
    if (it.lightMapResolution) props.push(pkg.mkProp('LightMapResolution', 'IntProperty', i32(it.lightMapResolution)));
    const info = {};
    const tail = SM.build(model, info);
    const head = i32(nextNet()), propBytes = pkg.writeProps(props);
    const data = Buffer.concat([head, propBytes, tail]);
    const ref = pkg.addExport({ cls: meshCls, sup: 0, outer: root, name: pkg.nameRef(it.name), arch: 0, flags: MESH_FLAGS, eflags: 0, nets: [], guid: Buffer.alloc(16), pflags: 0 }, data);
    if (ref !== meshRef) throw new Error('export order drifted');
    out.push({ name: it.name, path: `${pkgName}.${it.name}`, ref, bodyRef, model, rawFields: info.rawOffsetFields.map(p => head.length + propBytes.length + p), slots, materialPaths: slots.map(s => { const m = slotPath(s); return Number.isInteger(m) ? pkg.path(m) : m; }), collision });
    if (bodyRef) {
      const bprops = [pkg.mkProp('PreCachedPhysDataVersion', 'IntProperty', i32(PHYS_VERSION))];
      if (collision !== 'none') bprops.push(aggGeomProp(pkg, collision, model));
      const bdata = Buffer.concat([i32(nextNet()), pkg.writeProps(bprops), i32(0)]);   // tail: CachedPhysData array, count 0 (as on every stock body setup)
      const bref = pkg.addExport({ cls: bodyCls, sup: 0, outer: ref, name: pkg.nameRef('RB_BodySetup_0'), arch: 0, flags: BODY_FLAGS, eflags: 0, nets: [], guid: Buffer.alloc(16), pflags: 0 }, bdata);
      if (bref !== bodyRef) throw new Error('export order drifted (body)');
    }
  }
  return { out, net };
}
// BulkDataOffsetInFile = absolute file offset of the byte after the field: only known once the exports have a position
function fixMeshOffsets(buf, meshes) {
  const re = new Pkg(buf);
  for (const m of meshes) {
    const base = re.exports[m.ref - 1].offset;
    for (const f of m.rawFields) buf.writeInt32LE(base + f + 4, base + f);
  }
}
function makeMeshPackage(pkgName, items, opts = {}) {
  const { pkg, root } = newPackage(pkgName, { guid: opts.guid, seed: opts.seed });
  const { out, net } = addMeshes(pkg, root, pkgName, items, opts);
  pkg.generations[0].netObjs = net;
  const buf = Buffer.from(pkg.serialize());
  fixMeshOffsets(buf, out);
  return { buf, meshes: out, root };
}

// ---- verification of an existing / generated package (independent re-parse) -------------------------------------------
// Returns {problems: [], meshes: [{path, tris, verts, elements, ...}]}
function validatePackage(buf) {
  const problems = [], meshes = [];
  const pkg = new Pkg(Buffer.from(buf));
  const total = buf.length;
  const seen = [];
  pkg.exports.forEach((e, k) => {
    if (e.offset < 0 || e.size < 0 || e.offset + e.size > total) problems.push(`export ${k + 1} outside the file`);
    seen.push([e.offset, e.offset + e.size, k + 1]);
  });
  seen.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < seen.length; i++) if (seen[i][0] < seen[i - 1][1]) problems.push(`exports ${seen[i - 1][2]} and ${seen[i][2]} overlap`);
  pkg.exports.forEach((e, k) => {
    const ref = k + 1;
    if (pkg.className(ref) !== 'StaticMesh') return;
    const o = pkg.parseObj(ref);
    if (!o) { problems.push(pkg.path(ref) + ': property list does not parse'); return; }
    let model;
    try { model = SM.parse(o.tail); } catch (err) { problems.push(pkg.path(ref) + ': ' + err.message); return; }
    if (!SM.build(model).equals(o.tail)) problems.push(pkg.path(ref) + ': native data does not re-serialize identically');
    SM.validate(model).forEach(p => problems.push(pkg.path(ref) + ': ' + p));
    const bs = o.props.find(p => p.name === 'BodySetup');
    if (bs) {
      const r = bs.raw.readInt32LE(0);
      if (r <= 0 || pkg.className(r) !== 'RB_BodySetup') problems.push(pkg.path(ref) + ': BodySetup does not reference an RB_BodySetup export');
      if (model.bodySetup !== r) problems.push(pkg.path(ref) + ': native BodySetup reference differs from the property');
    } else if (model.bodySetup) problems.push(pkg.path(ref) + ': native BodySetup set but no property');
    // bulk data offsets
    const tailStart = e.offset + e.size - o.tail.length;
    const info = {}; SM.build(model, info);
    info.rawOffsetFields.forEach((p, li) => { if (model.lods[li].raw.offset !== tailStart + p + 4) problems.push(`${pkg.path(ref)}: LOD${li} bulk data offset ${model.lods[li].raw.offset} should be ${tailStart + p + 4}`); });
    model.lods.forEach(l => l.elements.forEach((el, i) => {
      const m = el.material;
      if (m === 0) return;
      const cls = pkg.className(m);
      if (!/^Material/.test(cls)) problems.push(`${pkg.path(ref)}: element ${i} material ref ${m} is a ${cls || 'invalid'}`);
    }));
    meshes.push({ path: pkg.path(ref), ref, lods: model.lods.length, verts: model.lods[0].numVertices, tris: model.lods[0].index.count / 3, elements: model.lods[0].elements.length, bodySetup: r0(bs), bounds: model.bounds });
  });
  return { problems, meshes };
}
const r0 = bs => bs ? bs.raw.readInt32LE(0) : 0;

module.exports = { makeMeshPackage, addMeshes, fixMeshOffsets, validatePackage, aggGeomProp, DEFAULT_MATERIAL, PHYS_VERSION };
