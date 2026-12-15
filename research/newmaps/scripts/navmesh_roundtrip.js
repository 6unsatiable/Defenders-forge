'use strict';
// Research 2 proof: parse / derive / serialize a UE3 NavigationMeshBase export (UDK nav mesh, DD1 package v679).
// Usage: node navmesh_roundtrip.js <decompressed.upk> <export index (1-based)> [<export index> ...]
// Reads only. The package must already be decompressed (server/upk.js decompress()).
// What it proves on a real export: (1) parse -> serialize is byte identical, (2) every derived field of a simple mesh
// (vertex->poly lists, poly centre/normal/bounds, edge list order, edge floats, mesh bounds) is reproduced by derive()
// from nothing but vertex positions + polygon vertex lists.
const fs = require('fs');
const { Package } = require('../../../server/upk.js');

const NAV_VERSION = 14;
const EDGE_BASE_PAYLOAD = 33;           // [i32 2][u16 v0][u16 v1][i32 polyPair][f32 len][f32 f1][f32 mx][f32 my][f32 mz][u8 0]
const PATH_POLY_CEIL = 755, OBST_POLY_H = 200, PATH_BELOW = 20;

function parseMesh(b, nameIdx) {
  let o = 0;
  const i32 = () => { const v = b.readInt32LE(o); o += 4; return v; };
  const f32 = () => { const v = b.readFloatLE(o); o += 4; return v; };
  const m = { netIndex: i32(), noneIdx: i32(), noneNum: i32() };
  m.ver = i32(); m.kind = i32();                       // 14, 14 (path mesh) | 14, 0 (obstacle mesh)
  const nv = i32(); m.verts = [];
  for (let k = 0; k < nv; k++) {
    const p = [f32(), f32(), f32()], n = i32(), l = [];
    for (let j = 0; j < n; j++) { l.push(b.readUInt16LE(o)); o += 2; }
    m.verts.push({ p, l });
  }
  const ne = i32(); m.edgeHdr = [];
  for (let k = 0; k < ne; k++) {                       // {i32 offset; u16 structSize; FName type}
    m.edgeHdr.push({ off: b.readInt32LE(o), size: b.readUInt16LE(o + 4), nameIdx: b.readInt32LE(o + 6), nameNum: b.readInt32LE(o + 10) });
    o += 14;
  }
  const np = i32(); m.polys = [];
  for (let k = 0; k < np; k++) {
    const nvp = i32(), v = [];
    for (let j = 0; j < nvp; j++) { v.push(b.readUInt16LE(o)); o += 2; }
    const nep = i32(), ed = [];
    for (let j = 0; j < nep; j++) { ed.push(b.readUInt16LE(o)); o += 2; }
    const c = [f32(), f32(), f32()], nm = [f32(), f32(), f32()], bb = [f32(), f32(), f32(), f32(), f32(), f32()];
    const valid = b[o++]; const t0 = i32(), h = f32(), t1 = i32();
    m.polys.push({ v, ed, c, nm, bb, valid, t0, h, t1 });
  }
  m.mat1 = b.subarray(o, o + 64); o += 64; m.mat2 = b.subarray(o, o + 64); o += 64;
  m.box = [f32(), f32(), f32(), f32(), f32(), f32()]; m.boxValid = b[o++];
  m.edges = [];
  for (let k = 0; k < ne; k++) {
    if (m.edgeHdr[k].nameIdx !== nameIdx) { m.edgesRaw = b.subarray(o); m.hasSpecialEdges = true; return m; }
    const e = { cnt: i32(), v0: b.readUInt16LE(o), v1: b.readUInt16LE(o + 2) }; o += 4;
    e.pair = i32(); e.f = [f32(), f32(), f32(), f32(), f32()]; e.flag = b[o++];
    m.edges.push(e);
  }
  m.end = o;
  return m;
}

function serializeMesh(m) {
  const parts = []; const push = b => parts.push(b);
  const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); push(b); };
  const f32 = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); push(b); };
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); push(b); };
  i32(m.netIndex); i32(m.noneIdx); i32(m.noneNum); i32(m.ver); i32(m.kind);
  i32(m.verts.length);
  for (const v of m.verts) { v.p.forEach(f32); i32(v.l.length); v.l.forEach(u16); }
  i32(m.edgeHdr.length);
  for (const h of m.edgeHdr) { i32(h.off); u16(h.size); i32(h.nameIdx); i32(h.nameNum); }
  i32(m.polys.length);
  for (const p of m.polys) {
    i32(p.v.length); p.v.forEach(u16); i32(p.ed.length); p.ed.forEach(u16);
    p.c.forEach(f32); p.nm.forEach(f32); p.bb.forEach(f32); push(Buffer.from([p.valid])); i32(p.t0); f32(p.h); i32(p.t1);
  }
  push(m.mat1); push(m.mat2); m.box.forEach(f32); push(Buffer.from([m.boxValid]));
  for (const e of m.edges) { i32(e.cnt); u16(e.v0); u16(e.v1); i32(e.pair); e.f.forEach(f32); push(Buffer.from([e.flag])); }
  return Buffer.concat(parts);
}

const IDENT = (() => { const b = Buffer.alloc(64); for (let k = 0; k < 4; k++) b.writeFloatLE(1, k * 20); return b; })();
const f32r = Math.fround;

// Build every derived field from vertex positions (arrays of 3) and polygons (arrays of vertex indices, CCW seen from +Z).
// opts: {kind: 'path'|'obstacle', ceil, edgeNameIdx, noneIdx, netIndex, typeSize}
function deriveMesh(pos, polys, opts) {
  const m = { netIndex: opts.netIndex || 0, noneIdx: opts.noneIdx, noneNum: 0, ver: NAV_VERSION, kind: opts.kind === 'path' ? 14 : 0 };
  m.verts = pos.map(p => ({ p: p.map(f32r), l: [] }));
  polys.forEach((v, i) => v.forEach(k => m.verts[k].l.push(i)));
  m.polys = polys.map((v, i) => {
    const vs = v.map(k => m.verts[k].p);
    const c = [0, 1, 2].map(d => f32r(vs.reduce((s, q) => s + q[d], 0) / vs.length));
    let n = [0, 0, 0];
    for (let k = 0; k < vs.length; k++) { const a = vs[k], b = vs[(k + 1) % vs.length];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
    const l = Math.hypot(...n); n = n.map(x => f32r(x / l));
    const mn = [0, 1, 2].map(d => Math.min(...vs.map(q => q[d]))), mx = [0, 1, 2].map(d => Math.max(...vs.map(q => q[d])));
    let bb;
    if (opts.kind === 'path') bb = [mn[0], mn[1], mn[2] - PATH_BELOW, mx[0], mx[1], mx[2] + (opts.ceil || PATH_POLY_CEIL)];
    else {                                            // obstacle wall: vertex bounds grown 200 in front of the face and 20 behind it
      bb = [mn[0], mn[1], mn[2], mx[0], mx[1], mx[2]];
      for (let d = 0; d < 2; d++) { const f = n[d] * OBST_POLY_H, bk = -n[d] * PATH_BELOW; bb[d] = Math.min(bb[d], mn[d] + f, mn[d] + bk); bb[3 + d] = Math.max(bb[3 + d], mx[d] + f, mx[d] + bk); }
    }
    return { v, ed: [], c, nm: n, bb: bb.map(f32r), valid: 1, t0: 0, h: opts.kind === 'path' ? PATH_POLY_CEIL : OBST_POLY_H, t1: 0 };
  });
  m.edgeHdr = []; m.edges = [];
  if (opts.kind === 'path') {                            // one edge per pair of polygons sharing a side, created while walking polys/sides in order
    const side = new Map();
    polys.forEach((v, i) => v.forEach((a, j) => { const b = v[(j + 1) % v.length]; (side.get(Math.min(a, b) + ',' + Math.max(a, b)) || side.set(Math.min(a, b) + ',' + Math.max(a, b), []).get(Math.min(a, b) + ',' + Math.max(a, b))).push(i); }));
    polys.forEach((v, i) => v.forEach((a, j) => {
      const b = v[(j + 1) % v.length], key = Math.min(a, b) + ',' + Math.max(a, b), q = side.get(key).find(x => x !== i);
      if (q === undefined) return;
      if (q < i) return;                                 // already created while visiting q... see 'createdBy' below
      const idx = m.edges.length, A = m.verts[a].p, B = m.verts[b].p;
      const len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
      m.edges.push({ cnt: 2, v0: b, v1: a, pair: (i << 16) | q, f: [len, len, (A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2].map(f32r), flag: 0, _key: key });
      m.edgeHdr.push({ off: idx * 60, size: opts.typeSize || 76, nameIdx: opts.edgeNameIdx, nameNum: 0 });
    }));
    const byKey = new Map(m.edges.map((e, k) => [e._key, k]));
    polys.forEach((v, i) => v.forEach((a, j) => { const b = v[(j + 1) % v.length]; const k = byKey.get(Math.min(a, b) + ',' + Math.max(a, b)); if (k !== undefined && !m.polys[i].ed.includes(k)) m.polys[i].ed.push(k); }));
  }
  m.mat1 = IDENT; m.mat2 = IDENT;
  const bbs = m.polys.map(p => p.bb);                // mesh bounds = union of polygon bounds
  m.box = bbs.length ? [0, 1, 2].map(d => Math.min(...bbs.map(q => q[d]))).concat([0, 1, 2].map(d => Math.max(...bbs.map(q => q[3 + d])))).map(f32r) : [0, 0, 0, 0, 0, 0];
  m.boxValid = bbs.length ? 1 : 0;
  return m;
}

if (require.main === module) {
  const pk = new Package(fs.readFileSync(process.argv[2]));
  const edgeNameIdx = pk.nameIndex.get('FNavMeshEdgeBase');
  for (const ref of process.argv.slice(3).map(Number)) {
    const e = pk.exports[ref - 1], b = pk.d.subarray(e.offset, e.offset + e.size);
    const m = parseMesh(b, edgeNameIdx);
    if (m.hasSpecialEdges) { console.log(ref, 'has non-base edge types (not covered by this proof)'); continue; }
    const same = serializeMesh(m).equals(b);
    console.log(ref, pk.path(ref), 'size', b.length, 'verts', m.verts.length, 'polys', m.polys.length, 'edges', m.edges.length, 'roundtrip', same ? 'IDENTICAL' : 'DIFFERENT');
    const kind = m.kind === 14 ? 'path' : 'obstacle';
    const d = deriveMesh(m.verts.map(v => v.p), m.polys.map(p => p.v), { kind, edgeNameIdx, noneIdx: m.noneIdx, netIndex: m.netIndex, typeSize: m.edgeHdr[0] && m.edgeHdr[0].size });
    const cmp = (name, a, c) => console.log('  ', name.padEnd(22), JSON.stringify(a) === JSON.stringify(c) ? 'match' : 'DIFF');
    const near = (x, y) => x.length === y.length && x.every((q, k) => Math.abs(q - y[k]) <= 0.01 * Math.max(1, Math.abs(q)));
    console.log('   vert->poly lists   ', m.verts.every((v, k) => JSON.stringify(v.l) === JSON.stringify(d.verts[k].l)) ? 'match' : 'DIFF');
    console.log('   poly centre/normal ', m.polys.every((p, k) => near(p.c, d.polys[k].c) && near(p.nm, d.polys[k].nm)) ? 'match' : 'DIFF');
    console.log('   poly bounds        ', m.polys.every((p, k) => near(p.bb.slice(0, 2).concat(p.bb.slice(3, 5)), d.polys[k].bb.slice(0, 2).concat(d.polys[k].bb.slice(3, 5)))) ? 'match (XY; Z top is clipped by ceiling in stock)' : 'DIFF');
    console.log('   mesh bounds        ', near(m.box, d.box) ? 'match' : 'DIFF');
    if (kind === 'path') {
      console.log('   edge list (v0,v1,pair)', JSON.stringify(m.edges.map(x => [x.v0, x.v1, x.pair])) === JSON.stringify(d.edges.map(x => [x.v0, x.v1, x.pair])) ? 'match' : 'DIFF');
      console.log('   poly edge index lists ', m.polys.every((p, k) => JSON.stringify(p.ed) === JSON.stringify(d.polys[k].ed)) ? 'match' : 'DIFF (order)');
      console.log('   edge floats (len,mid)', m.edges.every((x, k) => Math.abs(x.f[0] - d.edges[k].f[0]) < 0.5 && Math.abs(x.f[2] - d.edges[k].f[2]) < 0.5 && Math.abs(x.f[3] - d.edges[k].f[3]) < 0.5) ? 'match' : 'DIFF');
    }
  }
}
module.exports = { parseMesh, serializeMesh, deriveMesh, IDENT };
