'use strict';
// Offline validator for generated map packages. Everything here is checked against the bytes of the output file only
// (plus, optionally, the skeleton bytes to prove that untouched exports are byte-identical).
const { Pkg, TAG } = require('./pkgmodel');
const { parseLevel } = require('./level');
const nav = require('./navmesh');
const { scanKismet } = require('./kscan');
const upk = require('../upk');

// never throws: a corrupt package that makes a check crash is reported as a failed validation
function validate(buf, opts = {}) {
  if (!Buffer.isBuffer(buf)) return { ok: false, errors: ['validate() needs a Buffer'], warnings: [], info: {} };
  try { return validateInner(buf, opts); } catch (e) { return { ok: false, errors: ['validator crashed on malformed package: ' + e.message], warnings: [], info: {} }; }
}
function validateInner(buf, opts) {
  const errors = [], warnings = [], info = {};
  const err = m => { if (errors.length < 200) errors.push(m); };
  let pkg;
  try { pkg = new Pkg(buf); } catch (e) { return { ok: false, errors: ['re-parse failed: ' + e.message], warnings, info }; }
  const donorPkg = opts.donorBuf ? new Pkg(opts.donorBuf) : null;
  const NE = pkg.exports.length, NI = pkg.imports.length, NN = pkg.names.length;
  // ---- 1. header / container ----
  if (buf.readUInt32LE(0) !== TAG) err('bad tag');
  if ((buf.readUInt32LE(4) & 0xffff) !== 679 || (buf.readUInt32LE(4) >>> 16) !== 2) err('version is not 679/2');
  if (pkg.packageFlags & 0x02000000) err('StoreCompressed flag still set');
  if (pkg.generations.length !== 1 || pkg.generations[0].exports !== NE || pkg.generations[0].names !== NN) err('generation counts do not match tables');
  if (upk.decompress(buf) !== buf) err('upk.decompress() does not pass the package through unchanged (container is not plain uncompressed)');
  let oldApi;
  try { oldApi = new upk.Package(buf); } catch (e) { err('server/upk.js Package parse failed: ' + e.message); }
  if (oldApi && (oldApi.exports.length !== NE || oldApi.imports.length !== NI || oldApi.names.length !== NN)) err('server/upk.js sees different table counts');
  const c = pkg.hdrPos.counts;
  const nameOff = buf.readInt32LE(c + 4), expOff = buf.readInt32LE(c + 12), impOff = buf.readInt32LE(c + 20), depOff = buf.readInt32LE(c + 24);
  if (!(nameOff < impOff && impOff < expOff && expOff < depOff && depOff + 4 * NE <= buf.length)) err('table offsets out of order or past EOF');
  if (depOff + 4 * NE !== buf.length) err('file has bytes after the depends table');
  if (!buf.subarray(depOff, depOff + 4 * NE).every(b => b === 0)) err('depends table not zero');
  // ---- 2. name / class / outer references ----
  const nameOk = a => a[0] >= 0 && a[0] < NN && a[1] >= 0;
  const refOk = r => r === 0 || (r > 0 ? r <= NE : -r <= NI);
  opts.donorImports = donorPkg ? donorPkg.imports.length : NI;
  pkg.imports.forEach((m, k) => {
    if (!nameOk(m.pkg) || !nameOk(m.cls) || !nameOk(m.name)) err(`import ${k + 1}: bad name index`);
    if (!refOk(m.outer)) err(`import ${k + 1}: outer ${m.outer} out of range`);
    if (m.outer > 0 && k >= (opts.donorImports || NI)) err(`import ${k + 1}: new import has an export as outer`);
  });
  // import outer chains terminate
  pkg.imports.forEach((m, k) => { let r = -(k + 1), n = 0; while (r < 0 && n++ < 64) r = pkg.imports[-r - 1].outer; if (n >= 64) err(`import ${k + 1}: outer chain does not terminate`); });
  const seenPath = new Map();
  pkg.exports.forEach((e, k) => {
    const ref = k + 1;
    if (!nameOk(e.name)) err(`export ${ref}: bad name index`);
    for (const f of ['cls', 'sup', 'outer', 'arch']) if (!refOk(e[f])) err(`export ${ref}: ${f} ${e[f]} out of range`);
    let r = ref, n = 0; while (r > 0 && r <= NE && n++ < 64) r = pkg.exports[r - 1].outer;
    if (n >= 64) err(`export ${ref}: outer chain loops`);
  });
  // unique full paths for new exports
  const origCount = donorPkg ? donorPkg.exports.length : NE;
  for (let k = origCount + 1; k <= NE; k++) {
    const p = pkg.path(k);
    if (seenPath.has(p)) err(`duplicate export path ${p}`); seenPath.set(p, k);
    if (pkg.findPath(p) !== k) err(`new export ${k} path ${p} collides with another object`);
  }
  // ---- 3. export serial ranges ----
  const rng = pkg.exports.map((e, k) => ({ k: k + 1, s: e.offset, e: e.offset + e.size })).sort((a, b) => a.s - b.s);
  for (let i = 0; i < rng.length; i++) {
    const r = rng[i];
    if (r.s < pkg.totalHeaderSize && r.e > r.s) err(`export ${r.k}: data starts inside the header`);
    if (r.e > nameOff) err(`export ${r.k}: data runs into the tables`);
    if (i && r.s < rng[i - 1].e && r.e > r.s) err(`export ${r.k} overlaps export ${rng[i - 1].k}`);
  }
  // ---- 4. which exports changed against the skeleton ----
  const changed = [];
  if (opts.donorBuf) {
    const d = donorPkg;
    if (d.totalHeaderSize !== pkg.totalHeaderSize) err('TotalHeaderSize changed (bulk-data offsets of untouched exports would be wrong)');
    let relocated = 0, editedInPlace = 0;
    for (let k = 0; k < Math.min(d.exports.length, NE); k++) {
      const a = d.exports[k], b = pkg.exports[k];
      if (a.cls !== b.cls || a.outer !== b.outer || a.arch !== b.arch || a.sup !== b.sup || a.name[0] !== b.name[0] && k + 1 !== opts.rootPkg || a.flags !== b.flags) err(`skeleton export ${k + 1}: table entry changed (indices must stay stable)`);
      const same = a.offset === b.offset && a.size === b.size;
      if (!same) { changed.push(k + 1); relocated++; }
      else if (!d.buf.subarray(a.offset, a.offset + a.size).equals(buf.subarray(b.offset, b.offset + b.size))) {   // same place, different bytes: edited in place
        changed.push(k + 1); editedInPlace++;
        if (opts.strictBytes) err(`export ${k + 1}: bytes differ although offset/size same`);
      }
    }
    info.exportsRelocated = relocated; info.exportsEditedInPlace = editedInPlace; info.exportsNew = NE - d.exports.length;
    info.unchangedByteIdentical = d.exports.length - changed.length;
  }
  // ---- 5. property-level checks for changed / new exports ----
  const checkObj = ref => {
    const o = pkg.parseObj(ref);
    if (!o) { err(`export ${ref} (${pkg.path(ref)}): property list does not parse`); return; }
    for (const q of o.props) {
      if (q.type === 'ObjectProperty' && q.raw.length === 4) { const v = q.raw.readInt32LE(0); if (!refOk(v)) err(`export ${ref}.${q.name}: object ref ${v} out of range`); }
      if (q.type === 'ObjectProperty' && q.raw.length === 4 && (q.name === 'StaticMeshComponent' || q.name === 'CollisionComponent' || q.name === 'LightComponent')) {
        const v = q.raw.readInt32LE(0);
        if (v > 0 && pkg.exports[v - 1].outer !== ref) err(`export ${ref}.${q.name}: component ${v} is not owned by the actor`);
      }
      if (q.type === 'StructProperty' && q.sub === 'Vector' && !readF(q.raw, 3)) err(`export ${ref}.${q.name}: non-finite vector`);
    }
  };
  const readF = (b, n) => { for (let i = 0; i < n; i++) if (!Number.isFinite(b.readFloatLE(i * 4))) return false; return true; };
  const toCheck = new Set(changed); for (let k = origCount + 1; k <= NE; k++) toCheck.add(k);
  const lvRef = pkg.exports.findIndex(e => e.cls && pkg.nameOf(e.cls) === 'Level') + 1;
  for (const r of toCheck) if (r !== lvRef) checkObj(r);
  if (opts.structural) { info.counts = { names: NN, imports: NI, exports: NE }; return { ok: errors.length === 0, errors, warnings, info }; }
  // ---- 6. Level ----
  let L;
  try { L = parseLevel(pkg, lvRef); } catch (e) { err('Level: ' + e.message); }
  const cn = r => (pkg.exports[r - 1] ? pkg.nameOf(pkg.exports[r - 1].cls) : '');
  let chain = [];
  if (L) {
    if (L.actors[0] <= 0 || cn(L.actors[0]) !== 'WorldInfo') err('Level.Actors[0] is not WorldInfo');
    if (L.actors[1] !== 0) warnings.push('Level.Actors[1] is not the null builder-brush slot');
    const seen = new Set();
    L.actors.forEach((r, i) => {
      if (!r) return;
      if (r < 0 || r > NE) { err(`Level.Actors[${i}] = ${r} out of range`); return; }
      if (seen.has(r)) err(`Level.Actors[${i}] duplicate ${r}`); seen.add(r);
      if (pkg.exports[r - 1].outer !== lvRef) err(`Level.Actors[${i}] = ${r} (${pkg.path(r)}) is not owned by the Level`);
      if (r > origCount && !(pkg.exports[r - 1].flags & 0x0200000000000000n)) err(`Level.Actors[${i}] = ${r} lacks the actor stack flag`);
    });
    if (L.trailer[0] !== 0 || L.trailer[1] !== 0 || L.trailingBytes !== 0) err(`Level trailer not empty (${L.trailer}, ${L.trailingBytes} bytes)`);
    const owned = pkg.exports.map((e, k) => e.outer === lvRef && e.flags & 0x0200000000000000n ? k + 1 : 0).filter(Boolean);
    const unlisted = owned.filter(r => !seen.has(r));
    info.levelActors = L.actors.filter(Boolean).length; info.orphanActorExports = unlisted.length;
    // nav chain
    const nextOf = r => { const o = pkg.parseObj(r); const q = o && o.props.find(p => p.name === 'nextNavigationPoint'); return q ? q.raw.readInt32LE(0) : 0; };
    let cur = L.nav[0], steps = 0; const vis = new Set();
    while (cur && steps++ < 100000) {
      if (vis.has(cur)) { err('nextNavigationPoint chain loops'); break; }
      vis.add(cur); chain.push(cur);
      if (!seen.has(cur)) err(`nav chain member ${cur} is not in Level.Actors`);
      cur = nextOf(cur);
    }
    if (chain[chain.length - 1] !== L.nav[1]) err(`nav chain ends at ${chain[chain.length - 1]} but Level.NavListEnd is ${L.nav[1]}`);
    const navActors = L.actors.filter(r => r && /^(PlayerStart|Pylon|FlightPathNode)$/.test(cn(r)));
    for (const r of navActors) if (!vis.has(r)) err(`navigation actor ${r} (${cn(r)}) is not in the nextNavigationPoint chain`);
    if (L.nav[4] !== L.nav[5] || !L.nav[4] || cn(L.nav[4]) !== 'Pylon') err('Level pylon list heads wrong');
    info.navChain = chain.length;
  }
  // ---- 7. navigation mesh ----
  const pylon = L && L.nav[4];
  const out = { spawnNotes: 0, spawnReachable: 0 };
  if (pylon) {
    const po = pkg.parseObj(pylon);
    const meshRefs = [po.tail.readInt32LE(po.tail.length - 8), po.tail.readInt32LE(po.tail.length - 4)];
    const edgeIdx = pkg.nameIndex.get('FNavMeshEdgeBase');
    let pm, om;
    try {
      pm = nav.parseMesh(pkg.data(meshRefs[0]), edgeIdx); om = nav.parseMesh(pkg.data(meshRefs[1]), edgeIdx);
      if (pm.special || om.special) err('navmesh has special edge types');
      if (!nav.serializeMesh(pm).equals(pkg.data(meshRefs[0])) || !nav.serializeMesh(om).equals(pkg.data(meshRefs[1]))) err('navmesh does not round-trip byte-identically through the parser');
      for (const m of [pm, om]) for (const e of nav.checkMesh(m)) err('navmesh: ' + e);
      if (pm.kind !== 14 || om.kind !== 0) err('navmesh kinds wrong');
      for (const e of pm.edgeHdr) if (e.nameIdx !== edgeIdx) err('edge header names a different edge type');
      for (const m of [pm, om]) m.polys.forEach((p, i) => {            // convexity + CCW for the path mesh
        const vs = p.v.map(k => m.verts[k].p);
        if (m.kind === 14) for (let a = 0; a < vs.length; a++) {
          const A = vs[a], B = vs[(a + 1) % vs.length], C = vs[(a + 2) % vs.length];
          if ((B[0] - A[0]) * (C[1] - B[1]) - (B[1] - A[1]) * (C[0] - B[0]) <= 0) { err(`path poly ${i} is not convex/CCW`); break; }
        }
      });
      info.nav = { pathPolys: pm.polys.length, pathEdges: pm.edges.length, obstaclePolys: om.polys.length };
      // reachability: every spawn Note + every PlayerStart must be inside a poly connected to the crystal's poly
      const pos = r => { const o = pkg.parseObj(r); const q = o.props.find(p => p.name === 'Location'); return q ? [q.raw.readFloatLE(0), q.raw.readFloatLE(4), q.raw.readFloatLE(8)] : null; };
      const actorSet = new Set(L.actors.filter(Boolean));
      const core = L.actors.find(r => r && cn(r) === 'DunDefCrystalCore');
      const cp = core ? pos(core) : null;
      const cpoly = cp ? nav.findPoly(pm, cp[0], cp[1]) : -1;
      if (!core) err('no DunDefCrystalCore in the level'); else if (cpoly < 0) err('crystal is not over a path polygon');
      const reach = cpoly >= 0 ? nav.reachable(pm, [cpoly]) : new Set();
      info.reachablePolys = reach.size;
      if (reach.size !== pm.polys.length) err(`path mesh is not one connected component (${reach.size} of ${pm.polys.length} polys reachable from the crystal)`);
      const ks = scanKismet(pkg, actorSet);
      const spawn = new Set(); ks.lists.forEach(l => l.notes.forEach(n => spawn.add(n)));
      for (const n of spawn) {
        const p = pos(n); out.spawnNotes++;
        const k = p ? nav.findPoly(pm, p[0], p[1]) : -1;
        if (k < 0) err(`spawn Note ${n} is not over a path polygon`);
        else if (!reach.has(k)) err(`spawn Note ${n} cannot reach the crystal`);
        else { out.spawnReachable++; const dz = p[2] - pm.polys[k].c[2]; if (dz < 20 || dz > 400) warnings.push(`spawn Note ${n} is ${dz.toFixed(0)} units above its polygon`); }
      }
      for (const r of L.actors.filter(r => r && cn(r) === 'PlayerStart')) {
        const p = pos(r), k = p ? nav.findPoly(pm, p[0], p[1]) : -1;
        if (k < 0) err(`PlayerStart ${r} is not over a path polygon`); else if (!reach.has(k)) err(`PlayerStart ${r} cannot reach the crystal`);
      }
      info.spawnNotes = out.spawnNotes; info.spawnReachable = out.spawnReachable;
    } catch (e) { err('navmesh check crashed: ' + e.message); }
  }
  // ---- 8. NetIndex bookkeeping for new exports ----
  const nets = [];
  // exports of embedded asset projects (Assets page: Package / Texture2D / MaterialInstanceConstant / StaticMesh / RB_BodySetup, NetIndex -1 or in the object head) are not actors
  const ASSET_CLASSES = new Set(['Package', 'Texture2D', 'MaterialInstanceConstant', 'StaticMesh', 'RB_BodySetup']);
  for (let k = origCount + 1; k <= NE; k++) {
    const e = pkg.exports[k - 1], d = pkg.data(k);
    if (ASSET_CLASSES.has(pkg.className(k))) continue;
    let net;
    if (e.flags & 0x0200000000000000n) net = d.readInt32LE(26); else net = d.readInt32LE(4);
    nets.push(net);
  }
  if (new Set(nets).size !== nets.length) err('duplicate NetIndex among new exports');
  if (nets.length && pkg.generations[0].netObjs < Math.max(...nets) + 2) err('NetObjectCount smaller than max NetIndex + 2');
  info.netObjects = pkg.generations[0].netObjs;
  info.counts = { names: NN, imports: NI, exports: NE };
  return { ok: errors.length === 0, errors, warnings, info };
}
module.exports = { validate };
