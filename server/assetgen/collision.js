'use strict';
// Simple collision shapes for generated StaticMeshes: bounding box and convex hull, in the form the game's RB_BodySetup.AggGeom stores them.
// Layouts were decoded from stock data (research/assets/01-staticmesh.md section 7):
//   KBoxElem    {TM Matrix, X, Y, Z (full lengths), bNoRBCollision, bPerPolyShape}
//   KConvexElem {VertexData[], PermutedVertexData[] (FPlane x ceil(n/4)*3), FaceTriData[] (int triples), EdgeDirections[], FaceNormalDirections[],
//                FacePlaneData[] (FPlane per merged face: x = distance, yzw = outward normal), ElemBox (FBox min,max,IsValid)}
// The hull maths is verified against stock elements by the tests (PermutedVertexData rule, plane/vertex consistency); whether the game's PhysX accepts a
// NEW hull is not proven offline.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };

function bounds(pts) {
  const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
  for (const p of pts) for (let a = 0; a < 3; a++) { if (p[a] < mn[a]) mn[a] = p[a]; if (p[a] > mx[a]) mx[a] = p[a]; }
  return { min: mn, max: mx };
}

// Incremental 3D convex hull. Returns {verts: [[x,y,z]], tris: [[i,j,k]]} with triangles counter clockwise seen from outside (cross(e1,e2) points outward).
function convexHull(input, eps = 1e-4) {
  // unique points
  const seen = new Set(), pts = [];
  for (const p of input) { const k = p.map(x => Math.round(x / eps)).join(','); if (!seen.has(k)) { seen.add(k); pts.push(p); } }
  if (pts.length < 4) throw new Error('hull needs at least 4 distinct points');
  // initial tetrahedron
  let i0 = 0, i1 = -1, i2 = -1, i3 = -1;
  for (let i = 1; i < pts.length && i1 < 0; i++) if (len(sub(pts[i], pts[i0])) > eps * 10) i1 = i;
  if (i1 < 0) throw new Error('degenerate point set');
  let best = 0;
  for (let i = 0; i < pts.length; i++) { const a = len(cross(sub(pts[i1], pts[i0]), sub(pts[i], pts[i0]))); if (a > best) { best = a; i2 = i; } }
  if (best < eps * 10) throw new Error('degenerate point set (collinear)');
  const nrm = cross(sub(pts[i1], pts[i0]), sub(pts[i2], pts[i0]));
  best = 0;
  for (let i = 0; i < pts.length; i++) { const d = Math.abs(dot(nrm, sub(pts[i], pts[i0]))) / len(nrm); if (d > best) { best = d; i3 = i; } }
  if (best < eps * 10) throw new Error('degenerate point set (coplanar)');
  const centre = [0, 1, 2].map(a => (pts[i0][a] + pts[i1][a] + pts[i2][a] + pts[i3][a]) / 4);
  let faces = [];
  const mk = (a, b, c) => {
    let n = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
    if (dot(n, sub(centre, pts[a])) > 0) { [b, c] = [c, b]; n = n.map(x => -x); }
    const u = unit(n);
    return { v: [a, b, c], n: u, d: dot(u, pts[a]) };
  };
  faces.push(mk(i0, i1, i2), mk(i0, i1, i3), mk(i0, i2, i3), mk(i1, i2, i3));
  const used = new Set([i0, i1, i2, i3]);
  for (let p = 0; p < pts.length; p++) {
    if (used.has(p)) continue;
    const vis = faces.filter(f => dot(f.n, pts[p]) - f.d > eps);
    if (!vis.length) continue;
    const edges = new Map();
    for (const f of vis) for (let k = 0; k < 3; k++) {
      const a = f.v[k], b = f.v[(k + 1) % 3];
      const rk = b + ',' + a;
      if (edges.has(rk)) edges.delete(rk); else edges.set(a + ',' + b, [a, b]);
    }
    faces = faces.filter(f => !vis.includes(f));
    for (const [a, b] of edges.values()) faces.push(mk(a, b, p));
    used.add(p);
  }
  const map = new Map(), verts = [];
  const tris = faces.map(f => f.v.map(i => { if (!map.has(i)) { map.set(i, verts.length); verts.push(pts[i]); } return map.get(i); }));
  return { verts, tris };
}

// Reduce huge point clouds: keep the extreme point in each of n directions (PhysX 2.8 convex meshes hold at most 256 vertices).
function extremePoints(pts, n = 120) {
  const keep = new Set();
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), th = i * Math.PI * (3 - Math.sqrt(5));
    const d = [Math.cos(th) * r, y, Math.sin(th) * r];
    let b = 0, bv = -1e30;
    pts.forEach((p, k) => { const v = dot(p, d); if (v > bv) { bv = v; b = k; } });
    keep.add(b);
  }
  for (let a = 0; a < 3; a++) { let lo = 0, hi = 0; pts.forEach((p, k) => { if (p[a] < pts[lo][a]) lo = k; if (p[a] > pts[hi][a]) hi = k; }); keep.add(lo); keep.add(hi); }
  return [...keep].map(i => pts[i]);
}

// Convex element arrays from points (hull computed here).
function convexElem(points, opts = {}) {
  let pts = points;
  if (pts.length > 250) pts = extremePoints(pts, opts.directions || 120);
  let h;
  try { h = convexHull(pts); } catch (e) { throw new Error('convex hull failed: ' + e.message); }
  if (h.verts.length > 255) { h = convexHull(extremePoints(h.verts, 100)); }
  const verts = h.verts;
  // merge coplanar triangles into planes
  const planes = [], triPlane = [];
  for (const t of h.tris) {
    const n = unit(cross(sub(verts[t[1]], verts[t[0]]), sub(verts[t[2]], verts[t[0]])));
    const d = dot(n, verts[t[0]]);
    let pl = planes.find(p => dot(p.n, n) > 1 - 1e-7 && Math.abs(p.d - d) < 0.01 * (1 + Math.abs(d) * 0.01));
    if (!pl) { pl = { n, d }; planes.push(pl); }
    triPlane.push(planes.indexOf(pl));
  }
  // supporting planes: distance = the largest n.v over ALL hull vertices, so every plane bounds the whole hull however loosely triangles were merged
  for (const pl of planes) pl.d = Math.max(...verts.map(v => dot(pl.n, v)));
  // unique directions (sign insensitive)
  const uniq = (list, tol) => {
    const out = [];
    for (const v of list) if (!out.some(o => Math.abs(dot(o, v)) > 1 - tol)) out.push(v);
    return out;
  };
  // real hull edges only: an edge whose two triangles lie in different merged planes (diagonals inside a merged face are not edges)
  const edgeUse = new Map();
  h.tris.forEach((t, ti) => { for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], key = Math.min(a, b) + ',' + Math.max(a, b); if (!edgeUse.has(key)) edgeUse.set(key, { a, b, planes: new Set() }); edgeUse.get(key).planes.add(triPlane[ti]); } });
  const edges = [];
  for (const e of edgeUse.values()) if (e.planes.size > 1) { const d = sub(verts[e.b], verts[e.a]); if (len(d) > 1e-6) edges.push(unit(d)); }
  const edgeDirs = uniq(edges, 1e-4);
  const faceDirs = uniq(planes.map(p => p.n), 1e-4);
  // PermutedVertexData: vertices in groups of 4 (padded with the group's first vertex), order slot3,slot0,slot1,slot2; one FPlane for xs, ys, zs per group
  const permuted = [];
  for (let g = 0; g < verts.length; g += 4) {
    const slot = [0, 1, 2, 3].map(k => verts[g + k] || verts[g]);
    const order = [slot[3], slot[0], slot[1], slot[2]];
    for (let a = 0; a < 3; a++) permuted.push(order.map(v => v[a]));
  }
  // UE triangle winding: cross(e1,e2) points INWARD (opposite to the render convention? measured on the stock cube: cross points against the outward plane normal)
  const faceTri = h.tris.map(t => [t[0], t[2], t[1]]);
  const b = bounds(verts);
  return { verts, permuted, faceTri, edgeDirs, faceDirs, planes, box: b };
}

module.exports = { convexHull, convexElem, extremePoints, bounds };
