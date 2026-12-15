'use strict';
// UDK NavigationMeshBase (Engine.NavigationMeshBase) writer/reader for DD1 packages (version 14 mesh).
// Layout and derivation rules: research/newmaps/02-navigation.md section 4 (parse->serialize proved byte-identical on 10 stock meshes;
// derived fields reproduced from vertices+polygons). Only plain FNavMeshEdgeBase edges are supported.
const PATH_CEIL = 755, OBST_H = 200, PATH_BELOW = 20;
const f32r = Math.fround;
const IDENT = (() => { const b = Buffer.alloc(64); for (let k = 0; k < 4; k++) b.writeFloatLE(1, k * 20); return b; })();

function parseMesh(b, edgeNameIdx) {
  let o = 0;
  const i32 = () => { const v = b.readInt32LE(o); o += 4; return v; };
  const f32 = () => { const v = b.readFloatLE(o); o += 4; return v; };
  const m = { netIndex: i32(), noneIdx: i32(), noneNum: i32(), ver: i32(), kind: i32() };
  const nv = i32(); m.verts = [];
  for (let k = 0; k < nv; k++) {
    const p = [f32(), f32(), f32()], n = i32(), l = [];
    for (let j = 0; j < n; j++) { l.push(b.readUInt16LE(o)); o += 2; }
    m.verts.push({ p, l });
  }
  const ne = i32(); m.edgeHdr = [];
  for (let k = 0; k < ne; k++) {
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
    if (edgeNameIdx !== undefined && m.edgeHdr[k].nameIdx !== edgeNameIdx) { m.special = true; return m; }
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

// pos: [[x,y,z]], polys: [[vertexIndex...]] (CCW seen from +Z for the path mesh)
function deriveMesh(pos, polys, o) {
  const path = o.kind === 'path';
  const m = { netIndex: o.netIndex, noneIdx: o.noneIdx, noneNum: 0, ver: 14, kind: path ? 14 : 0 };
  m.verts = pos.map(p => ({ p: p.map(f32r), l: [] }));
  polys.forEach((v, i) => v.forEach(k => m.verts[k].l.push(i)));
  m.polys = polys.map(v => {
    const vs = v.map(k => m.verts[k].p);
    const c = [0, 1, 2].map(d => f32r(vs.reduce((s, q) => s + q[d], 0) / vs.length));
    let n = [0, 0, 0];
    for (let k = 0; k < vs.length; k++) {
      const a = vs[k], b = vs[(k + 1) % vs.length];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const l = Math.hypot(...n); n = n.map(x => f32r(x / l));
    const mn = [0, 1, 2].map(d => Math.min(...vs.map(q => q[d]))), mx = [0, 1, 2].map(d => Math.max(...vs.map(q => q[d])));
    let bb;
    if (path) bb = [mn[0], mn[1], mn[2] - PATH_BELOW, mx[0], mx[1], mx[2] + (o.ceil || PATH_CEIL)];
    else {
      bb = [mn[0], mn[1], mn[2], mx[0], mx[1], mx[2]];
      for (let d = 0; d < 2; d++) {
        const f = n[d] * OBST_H, bk = -n[d] * PATH_BELOW;
        bb[d] = Math.min(bb[d], mn[d] + f, mn[d] + bk); bb[3 + d] = Math.max(bb[3 + d], mx[d] + f, mx[d] + bk);
      }
    }
    return { v, ed: [], c, nm: n, bb: bb.map(f32r), valid: 1, t0: 0, h: path ? PATH_CEIL : OBST_H, t1: 0 };
  });
  m.edgeHdr = []; m.edges = [];
  if (path) {
    const key = (a, b) => Math.min(a, b) + ',' + Math.max(a, b);
    const side = new Map();
    polys.forEach((v, i) => v.forEach((a, j) => {
      const k = key(a, v[(j + 1) % v.length]);
      if (!side.has(k)) side.set(k, []);
      side.get(k).push(i);
    }));
    const byKey = new Map();
    polys.forEach((v, i) => v.forEach((a, j) => {
      const b = v[(j + 1) % v.length], k = key(a, b), q = side.get(k).find(x => x !== i);
      if (q === undefined || q < i || byKey.has(k)) return;
      const idx = m.edges.length, A = m.verts[a].p, B = m.verts[b].p;
      const len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
      m.edges.push({ cnt: 2, v0: b, v1: a, pair: (i << 16) | q, f: [len, len + 64, (A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2].map(f32r), flag: 0 });
      m.edgeHdr.push({ off: idx * 60, size: o.typeSize || 76, nameIdx: o.edgeNameIdx, nameNum: 0 });
      byKey.set(k, idx);
    }));
    polys.forEach((v, i) => v.forEach((a, j) => {
      const k = byKey.get(key(a, v[(j + 1) % v.length]));
      if (k !== undefined && !m.polys[i].ed.includes(k)) m.polys[i].ed.push(k);
    }));
  }
  m.mat1 = IDENT; m.mat2 = IDENT;
  const bbs = m.polys.map(p => p.bb);
  m.box = bbs.length ? [0, 1, 2].map(d => Math.min(...bbs.map(q => q[d]))).concat([0, 1, 2].map(d => Math.max(...bbs.map(q => q[3 + d])))).map(f32r) : [0, 0, 0, 0, 0, 0];
  m.boxValid = bbs.length ? 1 : 0;
  return m;
}

// Build both meshes from a cell grid. cells: Map "i,j" -> {z}; S: cell size. Returns {path, obstacle, stats}.
function buildFromCells(cells, S, o) {
  const vid = new Map(), pos = [];
  const vz = (i, j) => { // vertex z = average z of adjoining cells
    let s = 0, n = 0;
    for (const [di, dj] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) { const c = cells.get((i + di) + ',' + (j + dj)); if (c) { s += c.z; n++; } }
    return s / n;
  };
  const V = (i, j) => {
    const k = i + ',' + j;
    if (!vid.has(k)) { vid.set(k, pos.length); pos.push([i * S, j * S, vz(i, j)]); }
    return vid.get(k);
  };
  const keys = [...cells.keys()].sort((a, b) => { const [ai, aj] = a.split(',').map(Number), [bi, bj] = b.split(',').map(Number); return aj - bj || ai - bi; });
  const polys = [], cellPoly = new Map();
  for (const k of keys) {
    const [i, j] = k.split(',').map(Number);
    cellPoly.set(k, polys.length);
    polys.push([V(i, j), V(i + 1, j), V(i + 1, j + 1), V(i, j + 1)]);
  }
  if (polys.length > 60000) throw new Error('too many navmesh polygons: ' + polys.length);
  const path = deriveMesh(pos, polys, { ...o, kind: 'path', netIndex: o.pathNetIndex });
  // obstacle walls on every boundary side (inward normal), runs of collinear sides merged
  const wallH = o.wallNavHeight || PATH_CEIL;
  const sides = []; // directed sides A->B with the walkable cell on the left (CCW)
  for (const k of keys) {
    const [i, j] = k.split(',').map(Number), z = cells.get(k).z;
    if (!cells.has(i + ',' + (j - 1))) sides.push({ a: [i, j], b: [i + 1, j], dir: 'x', z });
    if (!cells.has((i + 1) + ',' + j)) sides.push({ a: [i + 1, j], b: [i + 1, j + 1], dir: 'y', z });
    if (!cells.has(i + ',' + (j + 1))) sides.push({ a: [i + 1, j + 1], b: [i, j + 1], dir: '-x', z });
    if (!cells.has((i - 1) + ',' + j)) sides.push({ a: [i, j + 1], b: [i, j], dir: '-y', z });
  }
  // merge runs: same dir and same line, consecutive, same z
  const groups = new Map();
  for (const s of sides) {
    const line = s.dir === 'x' || s.dir === '-x' ? s.a[1] : s.a[0];
    const k = s.dir + '|' + line + '|' + s.z;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  const walls = [];
  for (const g of groups.values()) {
    const horiz = g[0].dir === 'x' || g[0].dir === '-x', rev = g[0].dir[0] === '-';
    const t = s => (horiz ? Math.min(s.a[0], s.b[0]) : Math.min(s.a[1], s.b[1]));
    g.sort((p, q) => t(p) - t(q));
    let run = null;
    const flush = () => { if (run) walls.push(run); run = null; };
    for (const s of g) {
      if (run && t(s) === run.end) run.end = t(s) + 1;
      else { flush(); run = { dir: s.dir, horiz, rev, line: horiz ? s.a[1] : s.a[0], start: t(s), end: t(s) + 1, z: s.z }; }
    }
    flush();
  }
  const opos = [], oid = new Map(), opolys = [];
  const OV = (x, y, z) => { const k = x + ',' + y + ',' + z; if (!oid.has(k)) { oid.set(k, opos.length); opos.push([x, y, z]); } return oid.get(k); };
  for (const w of walls) {
    const lo = w.start * S, hi = w.end * S, ln = w.line * S, z = w.z;
    // directed A->B (interior on the left); quad order A, A+up, B+up, B gives a normal on the interior side
    const A = w.horiz ? (w.rev ? [hi, ln] : [lo, ln]) : (w.rev ? [ln, hi] : [ln, lo]);
    const B = w.horiz ? (w.rev ? [lo, ln] : [hi, ln]) : (w.rev ? [ln, lo] : [ln, hi]);
    opolys.push([OV(A[0], A[1], z), OV(A[0], A[1], z + wallH), OV(B[0], B[1], z + wallH), OV(B[0], B[1], z)]);
  }
  const obstacle = deriveMesh(opos, opolys, { ...o, kind: 'obstacle', netIndex: o.obstacleNetIndex });
  return { path, obstacle, cellPoly, polys, pos, walls, stats: { polys: polys.length, edges: path.edges.length, walls: opolys.length } };
}

// ---- validation helpers (used by the generator's own validator) ----
function pointInPoly2D(p, vs) {
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i][0], yi = vs[i][1], xj = vs[j][0], yj = vs[j][1];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function findPoly(mesh, x, y) {
  for (let k = 0; k < mesh.polys.length; k++) {
    const vs = mesh.polys[k].v.map(i => mesh.verts[i].p);
    if (x < mesh.polys[k].bb[0] || x > mesh.polys[k].bb[3] || y < mesh.polys[k].bb[1] || y > mesh.polys[k].bb[4]) continue;
    if (pointInPoly2D([x, y], vs)) return k;
  }
  return -1;
}
// returns array of problems for a parsed path mesh (structural integrity; the engine's native code walks these arrays blindly)
function checkMesh(m) {
  const errs = [];
  const nv = m.verts.length, np = m.polys.length, ne = m.edges.length;
  if (m.edgeHdr.length !== ne) errs.push('edge header/payload count mismatch');
  m.polys.forEach((p, i) => {
    if (p.v.length < 3) errs.push(`poly ${i} has ${p.v.length} vertices`);
    if (p.v.some(v => v >= nv)) errs.push(`poly ${i} vertex index out of range`);
    if (p.ed.some(e => e >= ne)) errs.push(`poly ${i} edge index out of range`);
    if (![...p.c, ...p.nm, ...p.bb].every(Number.isFinite)) errs.push(`poly ${i} has non-finite values`);
    if (m.kind === 14 && p.nm[2] < 0.99) errs.push(`poly ${i} normal not +Z (${p.nm})`);
  });
  m.verts.forEach((v, k) => { if (v.l.some(q => q >= np)) errs.push(`vertex ${k} poly list out of range`); if (!v.p.every(Number.isFinite)) errs.push(`vertex ${k} non-finite`); });
  m.edges.forEach((e, k) => {
    const lo = e.pair >>> 16, hi = e.pair & 0xffff;
    if (e.v0 >= nv || e.v1 >= nv) errs.push(`edge ${k} vertex out of range`);
    if (lo >= np || hi >= np) errs.push(`edge ${k} poly pair out of range`);
    else if (!m.polys[lo].ed.includes(k) || !m.polys[hi].ed.includes(k)) errs.push(`edge ${k} not listed by both polys`);
  });
  return errs;
}
// BFS over the polygon adjacency graph. Returns Set of reachable poly indices from the start polys.
function reachable(m, starts) {
  const adj = m.polys.map(() => []);
  m.edges.forEach(e => { const a = e.pair >>> 16, b = e.pair & 0xffff; adj[a].push(b); adj[b].push(a); });
  const seen = new Set(starts.filter(s => s >= 0)), q = [...seen];
  while (q.length) { const c = q.pop(); for (const n of adj[c]) if (!seen.has(n)) { seen.add(n); q.push(n); } }
  return seen;
}
module.exports = { parseMesh, serializeMesh, deriveMesh, buildFromCells, checkMesh, reachable, findPoly, pointInPoly2D, IDENT, PATH_CEIL };
