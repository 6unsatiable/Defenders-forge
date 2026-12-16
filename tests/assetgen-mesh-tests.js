'use strict';
/*
 * Tests for the StaticMesh asset generator (server/assetgen/staticmesh.js, obj.js, collision.js, meshpkg.js, tools/asset-cli.js mesh ...).
 *
 *   node tests/assetgen-mesh-tests.js [work dir outside the game folder] [--quick]
 *
 * Part 1 needs the stock game packages (read only, default <game>\UDKGame\CookedPCConsole, or DD_GAME_DIR) and is skipped when they are missing:
 *   every StaticMesh of Startup_INT (757) plus meshes of several other packages are parsed and re-serialized and must be BYTE IDENTICAL.
 *   --quick limits part 1 to Startup_INT. Nothing is ever written into the game folder.
 * Part 2 (no game files needed) generates meshes from OBJ text and checks them with the structural validator and independent readers.
 * What this does NOT prove: that the game renders / collides with a generated mesh (see research/assets/04-ingame-test-plan.md).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const quick = args.includes('--quick');
const WORK = path.resolve(args.find(a => !a.startsWith('--')) || path.join(os.tmpdir(), 'forge-assetgen-mesh-tests'));
const GAME = path.resolve(ROOT, '..');
if (WORK.toLowerCase().startsWith(GAME.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.mkdirSync(WORK, { recursive: true });

const SM = require('../server/assetgen/staticmesh');
const OBJ = require('../server/assetgen/obj');
const MP = require('../server/assetgen/meshpkg');
const COL = require('../server/assetgen/collision');
const demo = require('../server/assetgen/meshdemo');
const { Pkg } = require('../server/mapgen/pkgmodel');
const { Package } = require('../server/upk');
const { Assets } = require('../server/assets');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL: ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const throws = (f, re, m) => { try { f(); ok(false, m + ' (did not throw)'); } catch (e) { ok(re.test(e.message), `${m}: wrong message "${e.message}"`); } };

const COOKED = path.join(process.env.DD_GAME_DIR || GAME, 'UDKGame', 'CookedPCConsole');
const have = f => fs.existsSync(path.join(COOKED, f + '.upk'));
const loadStock = f => Pkg.fromRaw(fs.readFileSync(path.join(COOKED, f + '.upk')));

// ======================================================================================================= part 1: real data
const shapes = new Map();
function realRoundTrip(name) {
  const pkg = loadStock(name);
  let n = 0, bad = 0;
  for (let r = 1; r <= pkg.exports.length; r++) {
    if (pkg.className(r) !== 'StaticMesh') continue;
    const o = pkg.parseObj(r);
    if (!o) { bad++; continue; }
    let m;
    try { m = SM.parse(o.tail); } catch (e) { bad++; console.log('parse failed ' + pkg.path(r) + ': ' + e.message); continue; }
    n++;
    if (!SM.build(m).equals(o.tail)) { bad++; console.log('NOT IDENTICAL ' + pkg.path(r)); }
    const l = m.lods;
    const key = `lods${l.length} uv${l.map(a => a.uv.numUV + (a.uv.full ? 'F' : 'h')).join('/')} col${l[0].color.n ? 1 : 0} el${l[0].elements.length > 4 ? '5+' : l[0].elements.length}`;
    if (!shapes.has(key)) shapes.set(key, name + ':' + pkg.path(r));
  }
  return { n, bad, pkg };
}

if (!have('Startup_INT')) console.log('SKIP part 1: stock game packages not found in ' + COOKED);
else {
  const t0 = Date.now();
  const first = realRoundTrip('Startup_INT');
  ok(first.n === 757 && first.bad === 0, `Startup_INT: ${first.n} meshes parsed, ${first.bad} problems (expected 757 / 0)`);
  let total = first.n;
  if (!quick) for (const f of ['DD_Lev_02', 'biglobby', 'DD_CityInTheCliffs_ReDesign', 'DD_Christmas', 'AquaGauntletGeo_EG', 'ArcaneLibrary_Gameplay', 'DD_Akatiti']) {
    if (!have(f)) { console.log('  (skipped ' + f + ')'); continue; }
    const r = realRoundTrip(f); total += r.n;
    ok(r.n > 0 && r.bad === 0, `${f}: ${r.n} meshes, ${r.bad} problems`);
  }
  ok(shapes.size >= (quick ? 3 : 10), `diverse real shapes round-tripped: ${shapes.size}`);
  console.log(`  part 1: ${total} real StaticMeshes byte-identical, ${shapes.size} layout variants [${[...shapes.keys()].join('; ')}] (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- measured invariants the generator relies on (statistics over Startup_INT) ----
  const pkg = first.pkg;
  let boundsBad = 0, radiusBad = 0, fragBad = 0, windNeg = 0, windPos = 0, tanOk = 0, tanBad = 0, wOk = 0, wBad = 0, kdValid = 0, kdInvalid = 0, meshes = 0, tail = new Set();
  for (let r = 1; r <= pkg.exports.length; r++) {
    if (pkg.className(r) !== 'StaticMesh') continue;
    const m = SM.parse(pkg.parseObj(r).tail); meshes++;
    const d = SM.decode(m, 0), l = m.lods[0];
    tail.add(m.tail.length);
    const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
    for (let i = 0; i < d.positions.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], d.positions[i + a]); mx[a] = Math.max(mx[a], d.positions[i + a]); }
    const o = [0, 1, 2].map(a => (mn[a] + mx[a]) / 2), e = [0, 1, 2].map(a => (mx[a] - mn[a]) / 2);
    if (![0, 1, 2].every(a => Math.abs(m.bounds.origin[a] - o[a]) < 1e-2 + Math.abs(o[a]) * 1e-4 && Math.abs(m.bounds.extent[a] - e[a]) < 1e-2 + Math.abs(e[a]) * 1e-4)) boundsBad++;
    let r2 = 0; for (let i = 0; i < d.positions.length; i += 3) r2 = Math.max(r2, (d.positions[i] - o[0]) ** 2 + (d.positions[i + 1] - o[1]) ** 2 + (d.positions[i + 2] - o[2]) ** 2);
    if (Math.abs(m.bounds.radius - Math.sqrt(r2)) > 1e-2 * (1 + m.bounds.radius * 1e-2)) radiusBad++;
    for (const el of l.elements) if (!(el.fragments.length === 1 && el.fragments[0][0] === el.first && el.fragments[0][1] === el.numTris)) fragBad++;
    if (SM.validate(m).length) kdInvalid++; else kdValid++;
    if (meshes <= 150 && !l.uv.full) {
      const P = i => [0, 1, 2].map(a => d.positions[i * 3 + a]), N = i => [0, 1, 2].map(a => d.normals[i * 3 + a]);
      const sub = (a, b) => a.map((x, i) => x - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      for (let t = 0; t < Math.min(d.indices.length / 3, 60); t++) {
        const [a, b, c] = [0, 1, 2].map(k => d.indices[t * 3 + k]);
        const e1 = sub(P(b), P(a)), e2 = sub(P(c), P(a)), gn = cr(e1, e2);
        if (Math.hypot(...gn) < 1e-4) continue;
        if (dot(gn, N(a)) < 0) windNeg++; else windPos++;
        const u1 = [d.uvs[b * 2] - d.uvs[a * 2], d.uvs[b * 2 + 1] - d.uvs[a * 2 + 1]], u2 = [d.uvs[c * 2] - d.uvs[a * 2], d.uvs[c * 2 + 1] - d.uvs[a * 2 + 1]];
        const det = u1[0] * u2[1] - u1[1] * u2[0];
        if (Math.abs(det) < 1e-9) continue;
        const tu = [0, 1, 2].map(i => (e1[i] * u2[1] - e2[i] * u1[1]) / det), tv = [0, 1, 2].map(i => (e2[i] * u1[0] - e1[i] * u2[0]) / det);
        const T = [0, 1, 2].map(k => d.tangents[a * 4 + k]);
        if (dot(tu, T) / Math.hypot(...tu) > 0.5) tanOk++; else tanBad++;
        const B = cr(N(a), T).map(x => x * d.tangents[a * 4 + 3]);
        if (dot(B, tv) > 0) wOk++; else wBad++;
      }
    }
  }
  ok(boundsBad === 0, `bounds box = vertex min/max on every stock mesh (${boundsBad} differ)`);
  ok(radiusBad === 0, `bounds radius = max distance from the box centre on every stock mesh (${radiusBad} differ)`);
  ok(fragBad === 0, `every element has exactly one fragment [first, numTris] (${fragBad} differ)`);
  ok(eq2(tail, [48]), 'native tail after the last LOD is always 48 bytes (32 + lighting guid)');
  ok(windNeg / (windNeg + windPos) > 0.99, `winding: cross(e1,e2) is AGAINST the normal in ${windNeg} of ${windNeg + windPos} triangles`);
  ok(tanOk / (tanOk + tanBad) > 0.97, `TangentX = dP/du in ${tanOk} of ${tanOk + tanBad}`);
  ok(wOk / (wOk + wBad) > 0.99, `TangentZ.w = sign(cross(N,T) . dP/dv) in ${wOk} of ${wOk + wBad}`);
  ok(kdValid / meshes > 0.95, `validator accepts ${kdValid} of ${meshes} stock meshes (rest: kDOP omits degenerate triangles / collision-less meshes)`);
  console.log(`  invariants: winding ${windNeg}/${windNeg + windPos}, tangent ${tanOk}/${tanOk + tanBad}, w ${wOk}/${wOk + wBad}, validator ${kdValid}/${meshes}`);

  // ---- PermutedVertexData rule + hull data consistency on every stock convex element ----
  let convex = 0, permBad = 0, planeBad = 0, boxBad = 0;
  for (let r = 1; r <= pkg.exports.length; r++) {
    if (pkg.className(r) !== 'RB_BodySetup') continue;
    const o = pkg.parseObj(r); if (!o) continue;
    const ag = o.props.find(p => p.name === 'AggGeom'); if (!ag) continue;
    const ce = pkg.readProps(ag.raw, 0).props.find(p => p.name === 'ConvexElems'); if (!ce) continue;
    let off = 4;
    for (let i = 0; i < ce.raw.readInt32LE(0); i++) {
      const rr = pkg.readProps(ce.raw, off); off = rr.end;
      const g = n => rr.props.find(p => p.name === n).raw;
      const vd = g('VertexData'), nv = vd.readInt32LE(0), verts = [];
      for (let k = 0; k < nv; k++) verts.push([0, 1, 2].map(a => vd.readFloatLE(4 + k * 12 + a * 4)));
      const perm = []; for (let gi = 0; gi < nv; gi += 4) { const s = [0, 1, 2, 3].map(k => verts[gi + k] || verts[gi]); const od = [s[3], s[0], s[1], s[2]]; for (let a = 0; a < 3; a++) perm.push(od.map(v => v[a])); }
      const pv = g('PermutedVertexData'); convex++;
      let same = pv.readInt32LE(0) === perm.length;
      for (let k = 0; same && k < perm.length; k++) for (let c = 0; c < 4; c++) if (pv.readFloatLE(4 + k * 16 + c * 4) !== perm[k][c]) same = false;
      if (!same) permBad++;
      const fp = g('FacePlaneData'), np = fp.readInt32LE(0);
      let inside = true;
      for (let k = 0; k < np; k++) {
        const d = fp.readFloatLE(4 + k * 16), n = [1, 2, 3].map(c => fp.readFloatLE(4 + k * 16 + c * 4));
        for (const v of verts) if (n[0] * v[0] + n[1] * v[1] + n[2] * v[2] > d + 0.05 + Math.abs(d) * 1e-3) inside = false;
      }
      if (!inside) planeBad++;
      const eb = g('ElemBox'), b = COL.bounds(verts);
      if (![0, 1, 2].every(a => Math.abs(eb.readFloatLE(a * 4) - b.min[a]) < 1e-3 && Math.abs(eb.readFloatLE(12 + a * 4) - b.max[a]) < 1e-3)) boxBad++;
    }
  }
  ok(convex > 20 && permBad === 0, `PermutedVertexData rule holds on ${convex} stock convex elements (${permBad} differ)`);
  ok(planeBad === 0, `FacePlaneData = [d, outward normal] with every vertex behind every plane, ${convex} stock elements (${planeBad} differ)`);
  ok(boxBad === 0, `ElemBox = vertex bounds (${boxBad} differ)`);
}
function eq2(set, arr) { return set.size === arr.length && arr.every(x => set.has(x)); }

// ======================================================================================================= part 2: generation
// ---- OBJ parsing ----
const o1 = OBJ.parseObj(`# c\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl A\nf 1/1 2/2 3/3 4/4\nf -4 -3 -2\n`);
eq([o1.v.length, o1.vt.length, o1.faces.length], [4, 4, 3], 'quad is triangulated into 2, plus one triangle with negative indices');
eq(o1.faces[2].c.map(c => c.v), [0, 1, 2], 'negative indices count from the end');
throws(() => OBJ.parseObj('v 0 0\n'), /bad vertex/, 'short vertex rejected');
throws(() => OBJ.parseObj('v 0 0 0\nf 1 2 3\n'), /out of range/, 'face index out of range rejected');
throws(() => OBJ.parseObj('v 0 0 0\nv 1 1 1\nf 1 2\n'), /fewer than 3/, 'two corner face rejected');
throws(() => OBJ.toMeshData(OBJ.parseObj('v 0 0 0\n'), { axes: 'sideways' }), /unknown axes/, 'unknown axes preset rejected');
throws(() => OBJ.toMeshData(OBJ.parseObj('v 0 0 0\n'), { axes: ['x', 'y'] }), /3 axis/, 'axes array must have 3 entries');

const tri = (extra = '') => `v 0 0 0\nv 100 0 0\nv 0 100 0\n${extra}f 1 2 3\n`;
{
  const md = OBJ.toMeshData(OBJ.parseObj(tri()), {});
  const [a, b, c] = md.sections[0].tris[0];
  // OBJ CCW (normal +z) must be stored reversed so that cross(e1,e2) is against the normal
  eq([a.p, b.p, c.p], [[0, 0, 0], [0, 100, 0], [100, 0, 0]], 'identity axes: triangle is reversed for the UE winding');
  const m = OBJ.toMeshData(OBJ.parseObj(tri()), { axes: ['x', '-y', 'z'] });
  eq(m.stats.mirrored, true, 'a mirroring axis map is detected');
  eq(m.sections[0].tris[0].map(x => x.p), [[0, 0, 0], [100, 0, 0], [0, -100, 0]], 'mirroring map keeps the winding');
  const y = OBJ.toMeshData(OBJ.parseObj('v 1 2 3\nv 4 5 6\nv 7 8 9\nf 1 2 3\n'), { axes: 'y-up', scale: 2 });
  eq(y.sections[0].tris[0][0].p, [-6, 2, 4], 'y-up preset maps (x,y,z) -> (-z,x,y), then scales');
}

// ---- cube from OBJ: structure, winding, normals, tangents ----
function stat(m) { const l = m.lods[0]; return { v: l.numVertices, t: l.index.count / 3, el: l.elements.length }; }
const cubeMd = OBJ.toMeshData(OBJ.parseObj(demo.cubeObj(128)), {});
const cubeModel = SM.fromMeshData(cubeMd, {});
eq(stat(cubeModel), { v: 24, t: 12, el: 1 }, 'cube: 24 vertices (flat normals), 12 triangles, 1 element');
eq(SM.validate(cubeModel), [], 'cube passes the structural validator');
ok(SM.build(SM.parse(SM.build(cubeModel))).equals(SM.build(cubeModel)), 'generated model survives parse/build');
{
  const d = SM.decode(cubeModel);
  let outward = 0, against = 0, tanOk = 0;
  for (let i = 0; i < d.positions.length / 3; i++) {
    const p = [0, 1, 2].map(a => d.positions[i * 3 + a] - [0, 0, 64][a]), n = [0, 1, 2].map(a => d.normals[i * 3 + a]);
    if (p[0] * n[0] + p[1] * n[1] + p[2] * n[2] > 0) outward++;
    const t = [0, 1, 2].map(a => d.tangents[i * 4 + a]);
    if (Math.abs(t[0] * n[0] + t[1] * n[1] + t[2] * n[2]) < 0.02 && Math.abs(Math.hypot(...t) - 1) < 0.02) tanOk++;
  }
  eq([outward, tanOk], [24, 24], 'cube: every normal points outward, every tangent is unit length and perpendicular to its normal');
  for (let t = 0; t < 12; t++) {
    const [a, b, c] = [0, 1, 2].map(k => d.indices[t * 3 + k]);
    const P = i => [0, 1, 2].map(k => d.positions[i * 3 + k]);
    const e1 = P(b).map((x, k) => x - P(a)[k]), e2 = P(c).map((x, k) => x - P(a)[k]);
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const n = [0, 1, 2].map(k => d.normals[a * 3 + k]);
    if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) against++;
  }
  eq(against, 12, 'cube: all 12 triangles are wound like stock meshes (cross against the normal)');
  const b = cubeModel.bounds;
  eq([b.origin, b.extent], [[0, 0, 64], [64, 64, 64]], 'cube bounds');
  ok(Math.abs(b.radius - Math.hypot(64, 64, 64)) < 1e-3, 'cube bounding radius = distance to a corner');
}
// UVs: V is flipped (OBJ v=1 is the top) and survive the half float encoding exactly for simple values
{
  const d = SM.decode(SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj(tri('vt 0 0\nvt 1 0\nvt 0 1\nvn 0 0 1\n').replace('f 1 2 3', 'f 1/1/1 2/2/1 3/3/1')), {}), {}));
  eq(d.uvs.length, 6, 'one UV pair per vertex');
  const uvOf = (x, y) => { for (let i = 0; i < d.positions.length / 3; i++) if (d.positions[i * 3] === x && d.positions[i * 3 + 1] === y) return [d.uvs[i * 2], d.uvs[i * 2 + 1]]; };
  eq(uvOf(0, 0), [0, 1], 'OBJ (0,0) -> UE uv (0,1) with flipV');
  eq(uvOf(100, 0), [1, 1], 'OBJ (1,0) -> UE uv (1,1)');
  eq(uvOf(0, 100), [0, 0], 'OBJ (0,1) -> UE uv (0,0)');
}
// half / full precision selection, colours, multiple sections, flat/smooth normals
{
  const big = OBJ.toMeshData(OBJ.parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 9 0\nvt 0 9\nf 1/1 2/2 3/3\n'), {});
  eq(SM.fromMeshData(big, {}).lods[0].uv.full, 1, 'tiling UVs > 4 switch to full precision UVs automatically');
  eq(SM.fromMeshData(big, { uv: 'half' }).lods[0].uv.full, 0, 'uv: half forces half precision');
  const dec = SM.decode(SM.fromMeshData(big, {}));
  eq(Array.from(dec.uvs).filter(x => x === 9 || x === -8).length >= 1, true, 'full precision keeps 9.0 exactly (V flipped: -8)');
  const col = SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj('v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3\n'), {}), {});
  eq([col.lods[0].color.n, col.lods[0].color.stride], [3, 4], 'OBJ vertex colours (v x y z r g b) become the colour stream');
  eq(SM.validate(col), [], 'coloured mesh validates');
  const two = SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj(demo.towerObj()), {}), {});
  eq(two.lods[0].elements.map(e => [e.first, e.numTris, e.matIndex]), [[0, 38, 0], [114, 4, 1]], 'tower has two elements with consecutive index ranges');
  eq(SM.validate(two), [], 'tower validates');
  eq(two.lods[0].elements.length, 2, 'usemtl creates one element per material');
  // smooth normals for a corner shared by faces: pyramid with no vn
  const pyr = 'v 0 0 0\nv 100 0 0\nv 100 100 0\nv 0 100 0\nv 50 50 80\nf 1 4 3 2\nf 1 2 5\nf 2 3 5\nf 3 4 5\nf 4 1 5\n';
  const flat = SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj(pyr), {}), { normalAngle: 0 });
  const smooth = SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj(pyr), {}), { normalAngle: 80 });
  ok(flat.lods[0].numVertices > smooth.lods[0].numVertices, `smooth normals weld more vertices than flat (${smooth.lods[0].numVertices} < ${flat.lods[0].numVertices})`);
  eq(SM.validate(flat), [], 'pyramid (generated normals) validates');
  const d = SM.decode(flat);
  let up = 0; for (let i = 0; i < d.normals.length; i += 3) if (d.normals[i + 2] > 0.1) up++;
  ok(up >= 12, 'generated flat normals of the pyramid sides point up/out');
  const n0 = SM.decode(SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj(pyr), {}), { normalAngle: 80 }));
  ok(n0.normals.every(Number.isFinite), 'no NaN in generated normals');
}
// degenerate input
{
  const nouv = SM.decode(SM.fromMeshData(OBJ.toMeshData(OBJ.parseObj(tri()), {}), {}));
  ok(nouv.tangents.every(Number.isFinite) && nouv.normals.every(Number.isFinite), 'no UVs: tangent basis is still finite (arbitrary perpendicular)');
  throws(() => SM.fromMeshData({ sections: [] }, {}), /no triangles/, 'empty mesh rejected');
  const many = []; for (let i = 0; i < 22000; i++) many.push([{ p: [i, 0, 0], n: [0, 0, 1], uv: [0, 0] }, { p: [i, 1, 0], n: [0, 0, 1], uv: [0, 1] }, { p: [i + 0.5, 1, 1], n: [0, 0, 1], uv: [1, 1] }]);
  throws(() => SM.fromMeshData({ sections: [{ material: 'a', tris: many }] }, {}), /65535/, '> 65535 vertices rejected with a clear message');
}
// kDOP builder on a bigger mesh: leaves <= 5 triangles, valid tree
{
  const tris = [], vs = [];
  for (let i = 0; i < 2000; i++) { const a = vs.length; vs.push([i % 50, Math.floor(i / 50), 0], [i % 50 + 1, Math.floor(i / 50), 0], [i % 50, Math.floor(i / 50) + 1, 1]); tris.push({ v: [a, a + 1, a + 2], mat: 0 }); }
  const kd = SM.buildKdop(tris, vs);
  let maxLeaf = 0, leaves = 0;
  for (let i = 0; i < kd.nodes.count; i++) if (kd.nodes.data.readInt32LE(i * 32 + 24)) { maxLeaf = Math.max(maxLeaf, kd.nodes.data.readUInt16LE(i * 32 + 28)); leaves++; }
  ok(maxLeaf <= 5 && kd.tris.count === 2000, `kDOP: ${kd.nodes.count} nodes, ${leaves} leaves, largest leaf ${maxLeaf} triangles`);
}

// ---- collision shapes ----
{
  const cube = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) cube.push([x * 128, y * 128, z * 128]);
  cube.push([0, 0, 0], [10, 20, 30]);
  const e = COL.convexElem(cube);
  eq([e.verts.length, e.planes.length, e.edgeDirs.length, e.faceDirs.length, e.faceTri.length, e.permuted.length], [8, 6, 3, 3, 12, 6], 'hull of a cube: 8 vertices, 6 planes, 3 edge directions, 3 normal directions, 12 triangles, 6 permuted planes (same counts as the stock cube)');
  ok(e.planes.every(p => Math.abs(p.d - 128) < 1e-3), 'cube planes sit at distance 128');
  // octahedron + random points inside: all vertices behind all planes
  const pts = []; let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 200; i++) pts.push([rnd() * 200 - 100, rnd() * 100 - 50, rnd() * 300]);
  const h = COL.convexElem(pts);
  ok(h.planes.every(p => h.verts.every(v => p.n[0] * v[0] + p.n[1] * v[1] + p.n[2] * v[2] <= p.d + 0.05)) && pts.every(v => h.planes.every(p => p.n[0] * v[0] + p.n[1] * v[1] + p.n[2] * v[2] <= p.d + 0.05)), 'random cloud: hull planes bound every input point');
  const big = []; for (let i = 0; i < 3000; i++) big.push([rnd() * 200 - 100, rnd() * 100 - 50, rnd() * 300]);
  const hb = COL.convexElem(big);
  ok(hb.verts.length <= 255 && hb.planes.length > 4, 'a 3000 point cloud is reduced to <= 255 hull vertices (PhysX limit): ' + hb.verts.length);
  throws(() => COL.convexHull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]]), /coplanar/, 'coplanar points have no hull');
}

// ---- packages ----
const variants = {};
for (const col of ['none', 'box', 'hull']) {
  const md = OBJ.toMeshData(OBJ.parseObj(demo.towerObj()), {});
  const mats = { Stone: 'JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat', Roof: 'MaterialInstanceConstant:Some_Pkg.Mics.RoofMic' };
  const r = MP.makeMeshPackage('FG_T_' + col, [{ name: 'Tower', md, collision: col, materials: mats }, { name: 'Cube', md: OBJ.toMeshData(OBJ.parseObj(demo.cubeObj()), {}), collision: col }], { seed: 'tests' });
  variants[col] = r;
  const v = MP.validatePackage(r.buf);
  eq(v.problems, [], `package (${col}) validates`);
  eq(v.meshes.map(m => [m.path, m.tris, m.elements]), [[`FG_T_${col}.Tower`, 42, 2], [`FG_T_${col}.Cube`, 12, 1]], `package (${col}) re-parses with both meshes`);
  const pkg = new Pkg(r.buf);
  eq(pkg.exports.map((e, i) => pkg.className(i + 1)).filter(c => c === 'RB_BodySetup').length, col === 'none' ? 0 : 2, `package (${col}) body setups`);
  const matImports = pkg.imports.map((_, i) => pkg.path(-i - 1));
  ok(matImports.includes('JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat') && matImports.includes('Some_Pkg.Mics.RoofMic') && matImports.includes('EngineMaterials.DefaultMaterial'), `package (${col}) imports its materials (${matImports.length} imports)`);
  const tw = pkg.findPath(`FG_T_${col}.Tower`), model = SM.parse(pkg.parseObj(tw).tail);
  eq(model.lods[0].elements.map(e => pkg.path(e.material)), ['JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat', 'Some_Pkg.Mics.RoofMic'], `package (${col}) element materials resolve to the requested imports`);
  eq(pkg.className(pkg.findPath('Some_Pkg.Mics.RoofMic')), 'MaterialInstanceConstant', 'Class:Path form creates a MaterialInstanceConstant import');
  // independent readers
  const legacy = new Package(Buffer.from(r.buf));
  const mref = legacy.exports.findIndex((e, i) => legacy.path(i + 1) === `FG_T_${col}.Tower`) + 1;
  const g = new Assets(legacy, '.').static_(mref);
  eq(g && [g.pos.length / 3, g.idx.length / 3], [model.lods[0].numVertices, 42], `package (${col}): the older heuristic reader in server/assets.js sees the same vertex/triangle counts`);
}
ok(variants.none.buf.length < variants.box.buf.length && variants.box.buf.length < variants.hull.buf.length, 'collision variants grow: none < box < hull');
{
  const again = MP.makeMeshPackage('FG_T_hull', [{ name: 'Tower', md: OBJ.toMeshData(OBJ.parseObj(demo.towerObj()), {}), collision: 'hull', materials: { Stone: 'JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat', Roof: 'MaterialInstanceConstant:Some_Pkg.Mics.RoofMic' } }, { name: 'Cube', md: OBJ.toMeshData(OBJ.parseObj(demo.cubeObj()), {}), collision: 'hull' }], { seed: 'tests' });
  ok(again.buf.equals(variants.hull.buf), 'same input and seed give byte-identical packages');
  const other = MP.makeMeshPackage('FG_T_hull', [{ name: 'Cube', md: OBJ.toMeshData(OBJ.parseObj(demo.cubeObj()), {}), collision: 'hull' }]);
  const other2 = MP.makeMeshPackage('FG_T_hull', [{ name: 'Cube', md: OBJ.toMeshData(OBJ.parseObj(demo.cubeObj()), {}), collision: 'hull' }]);
  ok(!other.buf.equals(other2.buf), 'without a seed GUIDs are random');
}
// body setup content decodes
{
  const pkg = new Pkg(variants.hull.buf), bs = pkg.exports.findIndex((e, i) => pkg.className(i + 1) === 'RB_BodySetup') + 1;
  const o = pkg.parseObj(bs), ag = o.props.find(p => p.name === 'AggGeom');
  eq([o.props.map(p => p.name), ag.sub, o.tail.length], [['PreCachedPhysDataVersion', 'AggGeom'], 'KAggregateGeom', 4], 'hull body setup has the stock property layout');
  const ce = pkg.readProps(ag.raw, 0).props[0];
  const el = pkg.readProps(ce.raw, 4);
  eq(el.props.map(p => p.name), ['VertexData', 'PermutedVertexData', 'FaceTriData', 'EdgeDirections', 'FaceNormalDirections', 'FacePlaneData', 'ElemBox'], 'convex element property order = stock order');
  eq(el.end, ce.raw.length, 'convex element property list consumes exactly the array');
  // 'box' is written as a convex hull of the 8 bounding-box corners (a raw KBoxElem broke the component in the real game: see research/assets/05-ingame-results.md)
  const bpkg0 = new Pkg(variants.box.buf), bb0 = bpkg0.exports.findIndex((e, i) => bpkg0.className(i + 1) === 'RB_BodySetup') + 1;
  const bag0 = bpkg0.parseObj(bb0).props.find(p => p.name === 'AggGeom');
  const bce = bpkg0.readProps(bag0.raw, 0).props[0];
  eq(bce.name, 'ConvexElems', "collision 'box' is a convex element (not a KBoxElem)");
  const bel = bpkg0.readProps(bce.raw, 4);
  eq(bel.props.find(p => p.name === 'VertexData').raw.readInt32LE(0), 8, "box collision = 8 corner vertices");
  const bpkg = new Pkg(MP.makeMeshPackage('FG_T_boxelem', [{ name: 'Tower', md: OBJ.toMeshData(OBJ.parseObj(demo.towerObj()), {}), collision: 'boxelem' }], { seed: 'tests' }).buf), bb = bpkg.exports.findIndex((e, i) => bpkg.className(i + 1) === 'RB_BodySetup') + 1;
  const bag = bpkg.parseObj(bb).props.find(p => p.name === 'AggGeom');
  const box = bpkg.readProps(bpkg.readProps(bag.raw, 0).props[0].raw, 4);
  eq(box.props.map(p => p.name), ['TM', 'X', 'Y', 'Z', 'bNoRBCollision', 'bPerPolyShape'], 'legacy boxelem layout = stock KBoxElem property order (experiments only)');
  eq([box.props[1].raw.readFloatLE(0), box.props[2].raw.readFloatLE(0), box.props[3].raw.readFloatLE(0)], [320, 320, 760], 'tower box collision = full extents of the mesh');
}
// bulk data offsets are absolute file positions of the byte after the field
{
  const pkg = new Pkg(variants.none.buf);
  for (const nm of ['Tower', 'Cube']) {
    const r = pkg.findPath('FG_T_none.' + nm), e = pkg.exports[r - 1], o = pkg.parseObj(r), m = SM.parse(o.tail);
    const info = {}; SM.build(m, info);
    eq(m.lods[0].raw.offset, e.offset + e.size - o.tail.length + info.rawOffsetFields[0] + 4, `${nm}: RawTriangles BulkDataOffsetInFile is the absolute file offset after the field`);
  }
}
// corruption is detected
{
  const good = variants.hull.buf;
  const mutate = (fn) => { const b = Buffer.from(good); fn(b, new Pkg(good)); return MP.validatePackage(b).problems; };
  ok(mutate((b, p) => { const e = p.exports[p.findPath('FG_T_hull.Cube') - 1]; const o = p.parseObj(p.findPath('FG_T_hull.Cube')); const m = SM.parse(o.tail); const idxAt = e.offset + e.size - o.tail.length; void idxAt; b.writeInt32LE(0x7fff0000, e.offset + e.size - o.tail.length + 36); }).length > 0, 'a damaged tail is reported');
  ok(mutate((b, p) => { const e = p.exports[p.findPath('FG_T_hull.Cube') - 1]; const o = p.parseObj(p.findPath('FG_T_hull.Cube')); const m = SM.parse(o.tail); m.lods[0].elements[0].maxV = 3; const nb = SM.build(m); nb.copy(b, e.offset + e.size - o.tail.length); }).some(x => /min\/max vertex/.test(x)), 'wrong element min/max vertex is reported');
  ok(mutate((b, p) => { const e = p.exports[p.findPath('FG_T_hull.Cube') - 1]; const o = p.parseObj(p.findPath('FG_T_hull.Cube')); const m = SM.parse(o.tail); m.lods[0].raw.offset += 4; SM.build(m).copy(b, e.offset + e.size - o.tail.length); }).some(x => /bulk data offset/.test(x)), 'a wrong bulk data offset is reported');
  throws(() => MP.validatePackage(Buffer.from('nope')), /./, 'garbage input throws');
  throws(() => MP.makeMeshPackage('X', [{ name: 'A', md: cubeMd, collision: 'sphere' }]), /unknown collision/, 'unknown collision shape rejected');
}

// ---- CLI end to end ----
{
  const cli = ['tools/asset-cli.js'];
  const run = (...a) => spawnSync(process.execPath, [...cli, ...a], { cwd: ROOT, encoding: 'utf8' });
  const dir = path.join(WORK, 'cli'); fs.mkdirSync(dir, { recursive: true });
  let r = run('mesh', 'demo', '--out', dir);
  ok(r.status === 0 && fs.existsSync(path.join(dir, 'FG_Demo_Tower_hull.upk')), 'cli: mesh demo writes the demo packages: ' + (r.stderr || '').slice(0, 200));
  r = run('mesh', 'check', path.join(dir, 'FG_Demo_Tower_hull.upk'));
  ok(r.status === 0 && /ok: package re-parses/.test(r.stdout), 'cli: mesh check accepts a generated package');
  const objFile = path.join(dir, 'in.obj'); fs.writeFileSync(objFile, demo.towerObj());
  r = run('mesh', 'import', objFile, '--out', dir, '--name', 'Spire', '--collision', 'box', '--scale', '0.5', '--material', 'Stone=JordansGameplay_Assets.Materials.Magic_ForgeStone_Mat', '--seed', 'x');
  ok(r.status === 0 && fs.existsSync(path.join(dir, 'FG_Mesh_Spire.upk')), 'cli: mesh import writes FG_Mesh_Spire.upk: ' + (r.stderr || r.stdout).slice(0, 200));
  const sp = new Pkg(fs.readFileSync(path.join(dir, 'FG_Mesh_Spire.upk')));
  eq(SM.parse(sp.parseObj(sp.findPath('FG_Mesh_Spire.Spire')).tail).bounds.extent, [80, 80, 190], 'cli: --scale 0.5 halves the model');
  r = run('mesh', 'import', objFile, '--out', GAME);
  ok(r.status !== 0 && /refusing to write inside the game folder/.test(r.stderr), 'cli: refuses to write into the game folder');
  r = run('mesh', 'import', path.join(dir, 'missing.obj'), '--out', dir);
  ok(r.status !== 0, 'cli: missing input file fails');
  r = run('mesh', 'import', objFile, '--out', dir, '--axes', 'q,w,e');
  ok(r.status !== 0, 'cli: bad axes fail');
  if (have('Startup_INT')) {
    r = run('mesh', 'export-obj', 'Startup_INT', 'Xmas_Accessories.xmas_beard_sm', '--out', path.join(dir, 'beard.obj'));
    ok(r.status === 0 && /140 vertices, 136 triangles/.test(r.stdout), 'cli: export-obj of a stock mesh');
    r = run('mesh', 'import', path.join(dir, 'beard.obj'), '--out', dir, '--name', 'Beard', '--collision', 'hull');
    ok(r.status === 0, 'cli: a stock mesh exported to OBJ imports again: ' + (r.stderr || '').slice(0, 200));
    const bp = new Pkg(fs.readFileSync(path.join(dir, 'FG_Mesh_Beard.upk')));
    const nb = SM.parse(bp.parseObj(bp.findPath('FG_Mesh_Beard.Beard')).tail);
    const orig = SM.parse(loadStock('Startup_INT').parseObj(loadStock('Startup_INT').findPath('Xmas_Accessories.xmas_beard_sm')).tail);
    eq([nb.lods[0].numVertices, nb.lods[0].index.count], [orig.lods[0].numVertices, orig.lods[0].index.count], 'stock mesh -> OBJ -> import keeps vertex and index counts');
    ok(nb.bounds.extent.every((x, i) => Math.abs(x - orig.bounds.extent[i]) < 0.05), 'stock mesh -> OBJ -> import keeps the bounds');
    r = run('mesh', 'verify', 'Startup_INT');
    ok(r.status === 0 && /identical: 757, mismatched\/unparsed: 0/.test(r.stdout), 'cli: mesh verify Startup_INT');
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
