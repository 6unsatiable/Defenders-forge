'use strict';
// Native layout of UStaticMesh (the bytes after the tagged property list) for Dungeon Defenders (UE3, package v679).
// See research/assets/01-staticmesh.md for the evidence. parse(tail) -> model, build(model) -> Buffer; build(parse(x)) === x for
// every mesh we tested. Everything that is not understood is kept as raw bytes so the round trip stays exact.

class R {
  constructor(b) { this.b = b; this.o = 0; }
  i32() { const v = this.b.readInt32LE(this.o); this.o += 4; return v; }
  u8() { return this.b[this.o++]; }
  f32() { const v = this.b.readFloatLE(this.o); this.o += 4; return v; }
  bytes(n) {
    if (n < 0 || this.o + n > this.b.length) throw new Error('read past end');
    const v = this.b.subarray(this.o, this.o + n); this.o += n; return v;
  }
  get left() { return this.b.length - this.o; }
}

// UE3 "bulk array": i32 elementSize, i32 count, count*elementSize bytes
function readArr(r) {
  const es = r.i32(), count = r.i32();
  if (es < 0 || count < 0 || es * count > r.left) throw new Error('bad array');
  return { es, count, data: Buffer.from(r.bytes(es * count)) };
}
function arrBuf(a) { const h = Buffer.alloc(8); h.writeInt32LE(a.es, 0); h.writeInt32LE(a.count, 4); return [h, a.data]; }

function parseLod(r) {
  const lod = {};
  // RawTriangles bulk data header. offset = absolute file offset of the payload (= position right after the field)
  lod.raw = { flags: r.i32(), count: r.i32(), size: r.i32(), offset: r.i32(), data: null };
  if (!(lod.raw.flags & 0x21)) lod.raw.data = Buffer.from(r.bytes(lod.raw.size));
  lod.elements = [];
  const ne = r.i32();
  if (ne < 0 || ne > 64) throw new Error('bad element count');
  for (let i = 0; i < ne; i++) {
    const e = { material: r.i32(), collision: r.i32(), oldCollision: r.i32(), shadow: r.i32(), first: r.i32(), numTris: r.i32(),
      minV: r.i32(), maxV: r.i32(), matIndex: r.i32(), fragments: [] };
    const nf = r.i32();
    if (nf < 0 || nf > 4096) throw new Error('bad fragment count');
    for (let k = 0; k < nf; k++) e.fragments.push([r.i32(), r.i32()]);
    e.tailByte = r.u8();
    lod.elements.push(e);
  }
  lod.pos = { stride: r.i32(), n: r.i32() }; lod.pos.arr = readArr(r);
  lod.uv = { numUV: r.i32(), stride: r.i32(), n: r.i32(), full: r.i32() }; lod.uv.arr = readArr(r);
  lod.color = { stride: r.i32(), n: r.i32(), arr: null };
  if (lod.color.n > 0) lod.color.arr = readArr(r);
  lod.extra = [readArr(r), readArr(r)];
  lod.numVertices = r.i32();
  lod.index = readArr(r);
  lod.wire = readArr(r);
  lod.edges = readArr(r);
  return lod;
}

function parse(tail) {
  const r = new R(tail), m = {};
  m.bounds = { origin: [r.f32(), r.f32(), r.f32()], extent: [r.f32(), r.f32(), r.f32()], radius: r.f32() };
  m.bodySetup = r.i32();
  m.kdopNodes = readArr(r);   // 32 bytes: min[3] max[3] f32, bIsLeaf i32, u16 a, u16 b (children l/r, or numTris/startIndex)
  m.kdopTris = readArr(r);    // 8 bytes: u16 v0 v1 v2 materialIndex
  m.internalVersion = r.i32();
  const nl = r.i32();
  if (nl < 0 || nl > 8) throw new Error('bad LOD count');
  m.lods = [];
  // LOD footers are not fully understood: keep, per LOD, every byte up to the next LOD start as "post".
  // Only single-LOD meshes are decoded completely; for several LODs we locate the next LOD by trial (see parseLods).
  const start = r.o;
  m.lods = parseLods(tail, start, nl);
  const last = m.lods[m.lods.length - 1];
  r.o = last._end;
  m.tail = Buffer.from(r.bytes(r.left));   // after the last LOD (lighting guid etc.)
  return m;
}

// each LOD = fixed part + a footer of unknown fields; footer length is found by looking for a parseable next LOD
function parseLods(tail, start, nl) {
  const out = [];
  let pos = start;
  for (let l = 0; l < nl; l++) {
    const r = new R(tail); r.o = pos;
    const lod = parseLod(r);
    const fixedEnd = r.o;
    if (l === nl - 1) {
      lod.postLen = null; lod._end = fixedEnd; lod.post = Buffer.alloc(0);
      // footer of the final LOD is everything but the final guid; handled by caller via tail: split below
    } else {
      // find next LOD start: footer is small (<=128 bytes); try each candidate
      let found = -1;
      for (let p = fixedEnd; p <= fixedEnd + 128 && p < tail.length; p++) {
        try {
          const rr = new R(tail); rr.o = p;
          const t = parseLod(rr);
          if (t.raw.flags === lod.raw.flags && t.numVertices > 0 && t.numVertices < 70000) { found = p; break; }
        } catch (e) { /* keep looking */ }
      }
      if (found < 0) throw new Error('cannot find next LOD');
      lod.post = Buffer.from(tail.subarray(fixedEnd, found)); lod._end = found;
    }
    out.push(lod); pos = lod._end;
  }
  return out;
}

function build(m, info) {
  const parts = [];
  const f = Buffer.alloc(32);
  [...m.bounds.origin, ...m.bounds.extent, m.bounds.radius].forEach((v, i) => f.writeFloatLE(v, i * 4));
  f.writeInt32LE(m.bodySetup, 28);
  parts.push(f, ...arrBuf(m.kdopNodes), ...arrBuf(m.kdopTris));
  const h = Buffer.alloc(8); h.writeInt32LE(m.internalVersion, 0); h.writeInt32LE(m.lods.length, 4); parts.push(h);
  if (info) info.rawOffsetFields = [];
  for (const lod of m.lods) {
    if (info) info.rawOffsetFields.push(parts.reduce((a, b) => a + b.length, 0) + 12);   // tail-relative position of BulkDataOffsetInFile
    parts.push(...buildLod(lod));
  }
  parts.push(m.tail);
  return Buffer.concat(parts);
}

function buildLod(lod) {
  const p = [];
  const w = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeInt32LE(x, i * 4)); p.push(b); };
  w(lod.raw.flags, lod.raw.count, lod.raw.size, lod.raw.offset);
  if (lod.raw.data) p.push(lod.raw.data);
  w(lod.elements.length);
  for (const e of lod.elements) {
    w(e.material, e.collision, e.oldCollision, e.shadow, e.first, e.numTris, e.minV, e.maxV, e.matIndex, e.fragments.length);
    for (const fr of e.fragments) w(fr[0], fr[1]);
    p.push(Buffer.from([e.tailByte]));
  }
  w(lod.pos.stride, lod.pos.n); p.push(...arrBuf(lod.pos.arr));
  w(lod.uv.numUV, lod.uv.stride, lod.uv.n, lod.uv.full); p.push(...arrBuf(lod.uv.arr));
  w(lod.color.stride, lod.color.n); if (lod.color.n > 0) p.push(...arrBuf(lod.color.arr));
  p.push(...arrBuf(lod.extra[0]), ...arrBuf(lod.extra[1]));
  w(lod.numVertices);
  p.push(...arrBuf(lod.index), ...arrBuf(lod.wire), ...arrBuf(lod.edges));
  p.push(lod.post);
  return p;
}


// ===================================================================================================================
// Generation: neutral mesh data -> model.   (everything below is covered by tests/assetgen-mesh-tests.js)
// ===================================================================================================================
const crypto = require('crypto');

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };

// IEEE half <-> float (UE3 stores UVs as 16 bit floats unless bUseFullPrecisionUVs)
function toHalf(f) {
  const b = Buffer.alloc(4); b.writeFloatLE(f);
  const x = b.readUInt32LE(0), sign = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
  if (((x >>> 23) & 0xff) === 0xff) return sign | 0x7c00 | (m ? 0x200 : 0);
  if (e >= 31) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    m |= 0x800000;
    const sh = 14 - e;
    let h = m >> sh; if ((m >> (sh - 1)) & 1) h++;
    return sign | h;
  }
  let h = sign | (e << 10) | (m >> 13);
  if (m & 0x1000) h++;   // round to nearest (carry into the exponent is correct)
  return h;
}
function fromHalf(h) {
  const e = (h >> 10) & 31, f = h & 1023, s = h & 0x8000 ? -1 : 1;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}
// FPackedNormal: byte = trunc(v * 127.5 + 127.5) (matches the stock data: 0 -> 127, w=+1 -> 255, w=-1 -> 0)
const packN = v => Math.max(0, Math.min(255, Math.floor(v * 127.5 + 127.5)));
const unpackN = b => b / 127.5 - 1;

// Smooth normals for corners without one: area weighted average of the face normals around a position that lie within `angle` degrees.
function generateNormals(sections, angleDeg = 60) {
  const cosT = Math.cos(angleDeg * Math.PI / 180);
  const key = p => p.map(x => Math.round(x * 1e4)).join(',');
  const byPos = new Map(), faces = [];
  for (const s of sections) for (const t of s.tris) {
    // UE front face: normal against cross(e1, e2)
    const gn = cross(sub(t[1].p, t[0].p), sub(t[2].p, t[0].p));
    const f = { t, n: gn, area: len(gn), u: unit(gn).map(x => -x) };
    faces.push(f);
    for (const c of t) { const k = key(c.p); if (!byPos.has(k)) byPos.set(k, []); byPos.get(k).push(f); }
  }
  for (const f of faces) for (const c of f.t) {
    if (c.n) continue;
    const sm = c.smooth || 0;
    let acc = [0, 0, 0];
    for (const g of byPos.get(key(c.p))) {
      if (g === f || (angleDeg > 0 && dot(f.u, g.u) >= cosT)) {
        // OBJ smoothing groups, when present, decide first: different non-zero groups never blend
        if (sm && g.t[0].smooth && g.t[0].smooth !== sm) continue;
        if (!sm && g !== f && g.t[0].smooth) continue;
        for (let i = 0; i < 3; i++) acc[i] += g.u[i] * g.area;
      }
    }
    c.n = unit(acc);
  }
}

// Plain (non indexed) triangle list -> welded vertex buffer with tangent basis.
function weld(sections, opts) {
  const verts = [], map = new Map();
  const key = c => [c.p.map(x => Math.round(x * 1e4)), c.n.map(x => Math.round(x * 1e3)), c.uv ? c.uv.map(x => Math.round(x * 1e5)) : [0, 0], c.uv2 ? c.uv2.map(x => Math.round(x * 1e5)) : '', c.c ? c.c.map(x => Math.round(x * 255)) : ''].join('|');
  const out = sections.map(s => ({ material: s.material, tris: [] }));
  sections.forEach((s, si) => {
    for (const t of s.tris) {
      const ix = t.map(c => {
        const k = key(c);
        let i = map.get(k);
        if (i === undefined) { i = verts.length; verts.push({ p: c.p, n: unit(c.n), uv: c.uv || [0, 0], uv2: c.uv2 || null, c: c.c, t: [0, 0, 0], b: [0, 0, 0] }); map.set(k, i); }
        return i;
      });
      out[si].tris.push(ix);
      // tangent: dP/du, bitangent dP/dv, UE convention (measured: stored TangentX = dP/du, TangentY = cross(N, X) * w, w = sign(dot(cross(N, X), dP/dv)))
      const [a, b, c] = ix.map(i => verts[i]);
      const e1 = sub(b.p, a.p), e2 = sub(c.p, a.p), u1 = [b.uv[0] - a.uv[0], b.uv[1] - a.uv[1]], u2 = [c.uv[0] - a.uv[0], c.uv[1] - a.uv[1]];
      const det = u1[0] * u2[1] - u1[1] * u2[0];
      if (Math.abs(det) < 1e-12) continue;
      const r = 1 / det;
      const tu = [0, 1, 2].map(i => (e1[i] * u2[1] - e2[i] * u1[1]) * r), tv = [0, 1, 2].map(i => (e2[i] * u1[0] - e1[i] * u2[0]) * r);
      const area = len(cross(e1, e2));
      for (const v of [a, b, c]) for (let i = 0; i < 3; i++) { v.t[i] += tu[i] * area; v.b[i] += tv[i] * area; }
    }
  });
  for (const v of verts) {
    let t = v.t;
    t = sub(t, v.n.map(x => x * dot(v.n, t)));            // Gram-Schmidt
    if (len(t) < 1e-9) {                                    // no UV area: any perpendicular vector
      const ref = Math.abs(v.n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      t = cross(ref, v.n);
    }
    v.tx = unit(t);
    const bn = cross(v.n, v.tx);
    v.w = dot(bn, v.b) >= 0 ? 1 : -1;
  }
  return { verts, sections: out };
}

// ---- kDOP tree (axis aligned: 3 slabs) ----------------------------------------------------------------------------
// Node = min[3] max[3] f32, i32 bIsLeaf, then u16 pair: leaf (numTris, startIndex) / inner (left, right).
// Stock trees (measured on 757 Startup meshes): breadth first order, children allocated pairwise, leaves hold 1..5 triangles.
function buildKdop(tris, pos, maxLeaf = 5) {
  // tris: [{v:[a,b,c], mat}] ; returns {nodes: Buffer, tris: Buffer, count}
  const bbox = list => {
    const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
    for (const t of list) for (const i of t.v) for (let a = 0; a < 3; a++) { const x = pos[i][a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; }
    return [mn, mx];
  };
  const order = [], nodes = [];
  const centre = (t, a) => (pos[t.v[0]][a] + pos[t.v[1]][a] + pos[t.v[2]][a]) / 3;
  nodes.push({ list: tris.slice(), leaf: false });
  for (let q = 0; q < nodes.length; q++) {
    const n = nodes[q];
    [n.min, n.max] = bbox(n.list);
    if (n.list.length <= maxLeaf) { n.leaf = true; n.start = order.length; n.num = n.list.length; order.push(...n.list); continue; }
    let ax = 0, best = -1;
    for (let a = 0; a < 3; a++) if (n.max[a] - n.min[a] > best) { best = n.max[a] - n.min[a]; ax = a; }
    const sorted = n.list.slice().sort((x, y) => centre(x, ax) - centre(y, ax));
    const h = sorted.length >> 1;
    n.left = nodes.length; nodes.push({ list: sorted.slice(0, h) });
    n.right = nodes.length; nodes.push({ list: sorted.slice(h) });
    n.list = null;
  }
  if (nodes.length > 65535 || order.length > 65535) throw new Error('mesh too large for the kDOP tree (u16 indices): split it into parts of < 65535 triangles');
  const nb = Buffer.alloc(nodes.length * 32);
  nodes.forEach((n, i) => {
    const o = i * 32;
    [...n.min, ...n.max].forEach((v, k) => nb.writeFloatLE(v, o + k * 4));
    nb.writeInt32LE(n.leaf ? 1 : 0, o + 24);
    if (n.leaf) { nb.writeUInt16LE(n.num, o + 28); nb.writeUInt16LE(n.start, o + 30); } else { nb.writeUInt16LE(n.left, o + 28); nb.writeUInt16LE(n.right, o + 30); }
  });
  const tb = Buffer.alloc(order.length * 8);
  order.forEach((t, i) => { t.v.forEach((v, k) => tb.writeUInt16LE(v, i * 8 + k * 2)); tb.writeUInt16LE(t.mat, i * 8 + 6); });
  return { nodes: { es: 32, count: nodes.length, data: nb }, tris: { es: 8, count: order.length, data: tb } };
}

// opts: {materialRefs: [int] per section (object refs for the Material field), bodySetup: int, uv: 'auto'|'half'|'full', guid: Buffer(16),
//        normalAngle: degrees for generated smooth normals (0 = flat), maxLeaf}
function fromMeshData(md, opts = {}) {
  const secs = md.sections.filter(s => s.tris.length);
  if (!secs.length) throw new Error('mesh has no triangles');
  if (secs.some(s => s.tris.some(t => t.length !== 3))) throw new Error('triangles only');
  for (const s of secs) for (const t of s.tris) for (const c of t) if (!c.n) { generateNormals(secs, opts.normalAngle ?? 60); break; }
  const w = weld(secs, opts);
  const nv = w.verts.length;
  if (nv > 65535) throw new Error(`mesh has ${nv} vertices after welding; UE3 index buffers are 16 bit (max 65535). Split the model.`);
  const hasColor = w.verts.some(v => v.c);
  const hasUV2 = w.verts.some(v => v.uv2);
  const numUV = hasUV2 ? 2 : 1;
  let maxUV = 0; for (const v of w.verts) maxUV = Math.max(maxUV, Math.abs(v.uv[0]), Math.abs(v.uv[1]));
  const full = opts.uv === 'full' || (opts.uv !== 'half' && maxUV > 4) ? 1 : 0;
  const stride = 8 + (full ? 8 : 4) * numUV;
  const posBuf = Buffer.alloc(nv * 12), vb = Buffer.alloc(nv * stride);
  w.verts.forEach((v, i) => {
    v.p.forEach((x, k) => posBuf.writeFloatLE(x, i * 12 + k * 4));
    const o = i * stride;
    vb[o] = packN(v.tx[0]); vb[o + 1] = packN(v.tx[1]); vb[o + 2] = packN(v.tx[2]); vb[o + 3] = 127;
    vb[o + 4] = packN(v.n[0]); vb[o + 5] = packN(v.n[1]); vb[o + 6] = packN(v.n[2]); vb[o + 7] = v.w > 0 ? 255 : 0;
    const sets = numUV === 2 ? [v.uv, v.uv2 || v.uv] : [v.uv];
    sets.forEach((uv, s) => {
      if (full) { vb.writeFloatLE(uv[0], o + 8 + s * 8); vb.writeFloatLE(uv[1], o + 12 + s * 8); }
      else { vb.writeUInt16LE(toHalf(uv[0]), o + 8 + s * 4); vb.writeUInt16LE(toHalf(uv[1]), o + 10 + s * 4); }
    });
  });
  let color = { stride: 0, n: 0, arr: null };
  if (hasColor) {
    const cb = Buffer.alloc(nv * 4);
    w.verts.forEach((v, i) => { const c = v.c || [1, 1, 1, 1]; cb[i * 4] = Math.round(c[2] * 255); cb[i * 4 + 1] = Math.round(c[1] * 255); cb[i * 4 + 2] = Math.round(c[0] * 255); cb[i * 4 + 3] = Math.round((c[3] ?? 1) * 255); });
    color = { stride: 4, n: nv, arr: { es: 4, count: nv, data: cb } };
  }
  // index buffer + elements
  const idx = [], elements = [], kt = [];
  w.sections.forEach((s, si) => {
    const first = idx.length;
    let mn = 65535, mx = 0;
    for (const t of s.tris) { for (const i of t) { idx.push(i); mn = Math.min(mn, i); mx = Math.max(mx, i); } kt.push({ v: t, mat: si }); }
    elements.push({ material: opts.materialRefs ? opts.materialRefs[si] | 0 : 0, collision: 1, oldCollision: 1, shadow: 1, first, numTris: s.tris.length, minV: mn, maxV: mx, matIndex: si, fragments: [[first, s.tris.length]], tailByte: 0 });
  });
  const ib = Buffer.alloc(idx.length * 2); idx.forEach((v, i) => ib.writeUInt16LE(v, i * 2));
  // bounds: box centre/extent from the vertices, sphere radius = max distance from the centre (verified on all 757 Startup meshes)
  const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
  for (const v of w.verts) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], v.p[a]); mx[a] = Math.max(mx[a], v.p[a]); }
  const origin = [0, 1, 2].map(a => (mn[a] + mx[a]) / 2), extent = [0, 1, 2].map(a => (mx[a] - mn[a]) / 2);
  let r2 = 0; for (const v of w.verts) r2 = Math.max(r2, (v.p[0] - origin[0]) ** 2 + (v.p[1] - origin[1]) ** 2 + (v.p[2] - origin[2]) ** 2);
  const kd = buildKdop(kt, w.verts.map(v => v.p), opts.maxLeaf || 5);
  const tail = Buffer.alloc(48);
  tail.writeInt32LE(1, 4);
  (opts.guid || crypto.randomBytes(16)).copy(tail, 32);
  const emptyArr = es => ({ es, count: 0, data: Buffer.alloc(0) });
  return {
    bounds: { origin, extent, radius: Math.sqrt(r2) },
    bodySetup: opts.bodySetup | 0,
    kdopNodes: kd.nodes, kdopTris: kd.tris,
    internalVersion: 18,
    lods: [{
      raw: { flags: 0, count: 0, size: 0, offset: 0, data: null },
      elements,
      pos: { stride: 12, n: nv, arr: { es: 12, count: nv, data: posBuf } },
      uv: { numUV, stride, n: nv, full, arr: { es: stride, count: nv, data: vb } },
      color,
      extra: [emptyArr(4), emptyArr(4)],
      numVertices: nv,
      index: { es: 2, count: idx.length, data: ib },
      wire: emptyArr(2), edges: emptyArr(16),
      post: Buffer.alloc(0),
    }],
    tail,
  };
}

// ---- decode a model back to plain arrays (LOD `lodIndex`) ------------------------------------------------------------
function decode(m, lodIndex = 0) {
  const l = m.lods[lodIndex], n = l.numVertices, st = l.uv.stride, vb = l.uv.arr.data, pd = l.pos.arr.data;
  const positions = new Array(n * 3), normals = new Array(n * 3), tangents = new Array(n * 4), uvs = [], uv2 = [];
  const uvAt = (o, s) => l.uv.full ? [vb.readFloatLE(o + 8 + s * 8), vb.readFloatLE(o + 12 + s * 8)] : [fromHalf(vb.readUInt16LE(o + 8 + s * 4)), fromHalf(vb.readUInt16LE(o + 10 + s * 4))];
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) {
      positions[i * 3 + a] = pd.readFloatLE(i * 12 + a * 4);
      normals[i * 3 + a] = unpackN(vb[i * st + 4 + a]);
      tangents[i * 4 + a] = unpackN(vb[i * st + a]);
    }
    tangents[i * 4 + 3] = vb[i * st + 7] > 127 ? 1 : -1;
    const u = uvAt(i * st, 0); uvs.push(u[0], u[1]);
    if (l.uv.numUV > 1) { const u2 = uvAt(i * st, 1); uv2.push(u2[0], u2[1]); }
  }
  const indices = new Array(l.index.count);
  for (let i = 0; i < indices.length; i++) indices[i] = l.index.data.readUInt16LE(i * 2);
  let colors = null;
  if (l.color.n > 0) { colors = []; const cb = l.color.arr.data; for (let i = 0; i < l.color.n; i++) colors.push(cb[i * 4 + 2], cb[i * 4 + 1], cb[i * 4], cb[i * 4 + 3]); }
  return { positions, normals, tangents, uvs, uv2, colors, indices, elements: l.elements.map(e => ({ first: e.first, numTris: e.numTris, material: e.material, matIndex: e.matIndex })) };
}

// ---- structural validation: returns a list of problems (empty = consistent) ------------------------------------------
function validate(m) {
  const bad = [];
  const need = (c, msg) => { if (!c) bad.push(msg); };
  need(m.internalVersion === 18, 'InternalVersion is ' + m.internalVersion + ' (stock = 18)');
  need(m.lods.length >= 1, 'no LOD');
  need(m.tail.length >= 16, 'tail shorter than the lighting guid');
  m.lods.forEach((l, li) => {
    const p = `LOD${li}: `;
    const n = l.numVertices;
    need(l.pos.n === n && l.pos.arr.count === n && l.pos.arr.es === 12 && l.pos.stride === 12, p + 'position buffer size mismatch');
    need(l.uv.n === n && l.uv.arr.count === n && l.uv.arr.es === l.uv.stride, p + 'vertex buffer size mismatch');
    need(l.uv.stride === 8 + (l.uv.full ? 8 : 4) * l.uv.numUV, p + 'vertex stride does not match UV sets/precision');
    need(l.uv.numUV >= 1 && l.uv.numUV <= 4, p + 'UV set count');
    need(l.color.n === 0 || (l.color.n === n && l.color.arr.count === n && l.color.arr.es === 4), p + 'colour buffer size');
    need(l.index.es === 2 && l.index.count % 3 === 0, p + 'index buffer element size / multiple of 3');
    let nextFirst = 0, tris = 0;
    l.elements.forEach((e, ei) => {
      need(e.first === nextFirst, `${p}element ${ei} does not start where the previous ended`);
      need(e.first + e.numTris * 3 <= l.index.count, `${p}element ${ei} runs past the index buffer`);
      let mn = 65535, mx = 0;
      for (let i = e.first; i < e.first + e.numTris * 3 && i < l.index.count; i++) { const v = l.index.data.readUInt16LE(i * 2); need(v < n, `${p}index ${v} >= vertex count`); mn = Math.min(mn, v); mx = Math.max(mx, v); }
      if (e.numTris) { need(e.minV === mn && e.maxV === mx, `${p}element ${ei} min/max vertex is ${e.minV}/${e.maxV}, data says ${mn}/${mx}`); }
      need(e.fragments.length === 1 && e.fragments[0][0] === e.first && e.fragments[0][1] === e.numTris, `${p}element ${ei} fragment`);
      nextFirst = e.first + e.numTris * 3; tris += e.numTris;
    });
    need(nextFirst === l.index.count, p + 'elements do not tile the index buffer');
    need(tris * 3 === l.index.count, p + 'triangle count');
    for (let i = 0; i < n * 3 && i < 3 * n; i++) if (!Number.isFinite(l.pos.arr.data.readFloatLE(i * 4))) { bad.push(p + 'non finite position'); break; }
  });
  // kDOP: every node inside its parent, leaves partition the triangle array, triangles reference real vertices
  const nd = m.kdopNodes, kt = m.kdopTris, N = nd.count;
  need(nd.es === 32 && kt.es === 8, 'kDOP element sizes');
  const cover = new Uint8Array(kt.count);
  const seen = new Uint8Array(N);
  const l0 = m.lods[0];
  const rd = (i, k) => nd.data.readFloatLE(i * 32 + k * 4);
  const walk = (i, parent) => {
    if (i >= N || seen[i]) { bad.push('kDOP node ' + i + ' invalid or shared'); return; }
    seen[i] = 1;
    if (parent >= 0) for (let a = 0; a < 3; a++) if (rd(i, a) < rd(parent, a) - 1e-3 || rd(i, 3 + a) > rd(parent, 3 + a) + 1e-3) { bad.push(`kDOP node ${i} not inside parent ${parent}`); break; }
    const leaf = nd.data.readInt32LE(i * 32 + 24), a = nd.data.readUInt16LE(i * 32 + 28), b = nd.data.readUInt16LE(i * 32 + 30);
    if (leaf) {
      for (let t = b; t < b + a; t++) {
        if (t >= kt.count) { bad.push('kDOP leaf runs past triangle array'); return; }
        cover[t]++;
        for (let k = 0; k < 3; k++) { const v = kt.data.readUInt16LE(t * 8 + k * 2); if (v >= l0.numVertices) bad.push('kDOP triangle vertex out of range'); else for (let ax = 0; ax < 3; ax++) { const x = l0.pos.arr.data.readFloatLE(v * 12 + ax * 4); if (x < rd(i, ax) - 1e-3 || x > rd(i, 3 + ax) + 1e-3) { bad.push('kDOP triangle outside leaf bounds'); return; } } }
      }
    } else { walk(a, i); walk(b, i); }
  };
  if (N) walk(0, -1);
  need(N === 0 || seen.every(x => x), 'kDOP has unreachable nodes');
  need(cover.every(x => x === 1), 'kDOP leaves do not cover every triangle exactly once');
  need(kt.count === l0.index.count / 3, `kDOP has ${kt.count} triangles, render data ${l0.index.count / 3}`);
  // bounds equal vertex bounds
  const d = decode(m, 0);
  const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
  for (let i = 0; i < d.positions.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], d.positions[i + a]); mx[a] = Math.max(mx[a], d.positions[i + a]); }
  for (let a = 0; a < 3; a++) {
    const o = (mn[a] + mx[a]) / 2, e = (mx[a] - mn[a]) / 2;
    if (Math.abs(m.bounds.origin[a] - o) > 1e-2 + Math.abs(o) * 1e-4 || Math.abs(m.bounds.extent[a] - e) > 1e-2 + Math.abs(e) * 1e-4) { bad.push('bounds box does not match the vertices'); break; }
  }
  return bad;
}

module.exports = { parse, build, parseLod, R, readArr, fromMeshData, decode, validate, buildKdop, generateNormals, toHalf, fromHalf, packN, unpackN };
