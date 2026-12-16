'use strict';
// Wavefront OBJ reader and writer for the StaticMesh importer. No dependencies.
// parseObj(text) -> raw OBJ (indices resolved, polygons triangulated, groups / materials kept)
// toMeshData(obj, opts) -> neutral mesh data for staticmesh.fromMeshData(): one section per material slot,
//   corners {p, n|null, uv|null, c|null}, axis remap, scale, V flip and winding already applied.
//
// Coordinate options (opts):
//   axes    'ue' (default, no change) | 'y-up' (OBJ is right handed Y up: UE = (-z, x, y)) | 'z-up' (right handed Z up e.g. Blender: UE = (y, x, z))
//           | an array of three strings such as ['-z','x','y']: UE x/y/z taken from these OBJ axes
//   scale   number or [sx, sy, sz] (applied after the axis map; UE units are about 1 uu = 1 cm... a hero is ~180 uu tall)
//   flipV   default true: OBJ V runs up, UE V runs down (V = 1 - v)
//   by      'material' (default: one section per usemtl name, order of first use) | 'group' (one section per g/o name) | 'single'
//   materials  map {objMaterialName: slotName} to rename or merge slots
// Winding: UE3 front faces are the ones whose (e1 x e2) points AGAINST the vertex normal (measured on 150 stock meshes: 25935 of 26080 triangles).
// OBJ front faces are counter clockwise (e1 x e2 along the normal), so triangles are reversed unless the axis map itself mirrors the model.

const PRESETS = {
  ue: [['x', 1], ['y', 1], ['z', 1]],
  'y-up': [['z', -1], ['x', 1], ['y', 1]],
  'z-up': [['y', 1], ['x', 1], ['z', 1]],
};
const AX = { x: 0, y: 1, z: 2 };
const MAX_FACES = 1000000;

function parseAxes(a) {
  if (!a) return PRESETS.ue;
  if (typeof a === 'string') {
    if (!PRESETS[a]) throw new Error(`unknown axes preset "${a}" (ue, y-up, z-up or an array like ['-z','x','y'])`);
    return PRESETS[a];
  }
  if (!Array.isArray(a) || a.length !== 3) throw new Error('axes must be a preset name or an array of 3 axis names');
  return a.map(s => {
    const m = /^([+-]?)([xyz])$/i.exec(String(s).trim());
    if (!m) throw new Error(`bad axis "${s}"`);
    return [m[2].toLowerCase(), m[1] === '-' ? -1 : 1];
  });
}
function det3(map) {
  const m = map.map(([a, s]) => { const r = [0, 0, 0]; r[AX[a]] = s; return r; });
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

function parseObj(text) {
  const v = [], vt = [], vn = [], vc = [];
  const faces = [];
  const mats = [], groups = [];
  let curMat = '', curGroup = 'default', smooth = 0;
  const idx = (s, n) => { const k = parseInt(s, 10); if (!k) throw new Error('bad index ' + s); return k > 0 ? k - 1 : n + k; };
  const lines = text.split(/\r?\n/);
  for (let ln = 0; ln < lines.length; ln++) {
    let line = lines[ln];
    const h = line.indexOf('#'); if (h >= 0) line = line.slice(0, h);
    line = line.trim(); if (!line) continue;
    const t = line.split(/\s+/), key = t[0];
    const num = (a, b) => t.slice(a, b).map(Number);
    if (key === 'v') {
      const n = num(1, t.length); if (n.length < 3 || n.some(x => !Number.isFinite(x))) throw new Error(`line ${ln + 1}: bad vertex`);
      v.push(n.slice(0, 3)); vc.push(n.length >= 6 ? n.slice(3, 6) : null);
    } else if (key === 'vt') { const n = num(1, 3); if (n.length < 2 || n.some(x => !Number.isFinite(x))) throw new Error(`line ${ln + 1}: bad uv`); vt.push([n[0], n[1]]); }
    else if (key === 'vn') { const n = num(1, 4); if (n.length < 3 || n.some(x => !Number.isFinite(x))) throw new Error(`line ${ln + 1}: bad normal`); vn.push(n); }
    else if (key === 'g' || key === 'o') { curGroup = t.slice(1).join(' ') || 'default'; if (!groups.includes(curGroup)) groups.push(curGroup); }
    else if (key === 'usemtl') { curMat = t.slice(1).join(' '); if (!mats.includes(curMat)) mats.push(curMat); }
    else if (key === 's') smooth = t[1] === 'off' || t[1] === '0' ? 0 : (parseInt(t[1], 10) || 1);
    else if (key === 'f') {
      if (t.length < 4) throw new Error(`line ${ln + 1}: face with fewer than 3 corners`);
      const corners = t.slice(1).map(c => {
        const p = c.split('/');
        const a = idx(p[0], v.length);
        const b = p[1] ? idx(p[1], vt.length) : -1, d = p[2] ? idx(p[2], vn.length) : -1;
        if (a < 0 || a >= v.length || (p[1] && (b < 0 || b >= vt.length)) || (p[2] && (d < 0 || d >= vn.length))) throw new Error(`line ${ln + 1}: index out of range`);
        return { v: a, t: b, n: d };
      });
      if (faces.length + corners.length > MAX_FACES) throw new Error(`more than ${MAX_FACES} triangles: too large for this importer`);
      for (let k = 1; k + 1 < corners.length; k++) faces.push({ c: [corners[0], corners[k], corners[k + 1]], mat: curMat, group: curGroup, smooth });
    }
  }
  return { v, vt, vn, vc, faces, materials: mats, groups };
}

function toMeshData(obj, opts = {}) {
  const map = parseAxes(opts.axes);
  const sc = Array.isArray(opts.scale) ? opts.scale : [opts.scale ?? 1, opts.scale ?? 1, opts.scale ?? 1];
  const flipV = opts.flipV !== false;
  const mirror = det3(map) * sc.reduce((a, b) => a * Math.sign(b || 1), 1) < 0;
  const tp = p => map.map(([a, s], i) => p[AX[a]] * s * sc[i]);
  // normals transform with the rotation part only (scale applied by inverse transpose, renormalised later)
  const tn = n => { const r = map.map(([a, s]) => n[AX[a]] * s); return r.map((x, i) => x / (sc[i] || 1)); };
  const by = opts.by || 'material';
  const rename = opts.materials || {};
  const secIndex = new Map(), sections = [];
  for (const f of obj.faces) {
    let name = by === 'group' ? f.group : by === 'single' ? 'material0' : (f.mat || 'material0');
    name = rename[name] ?? name;
    let s = secIndex.get(name);
    if (!s) { s = { material: name, tris: [] }; secIndex.set(name, s); sections.push(s); }
    const cs = f.c.map(c => ({
      p: tp(obj.v[c.v]),
      n: c.n >= 0 ? norm(tn(obj.vn[c.n])) : null,
      uv: c.t >= 0 ? [obj.vt[c.t][0], flipV ? 1 - obj.vt[c.t][1] : obj.vt[c.t][1]] : null,
      c: obj.vc[c.v] ? [...obj.vc[c.v], 1] : null,
      smooth: f.smooth,
    }));
    // OBJ front = CCW (cross along normal); UE front = cross against the normal. A mirroring axis map flips the sense once more.
    s.tris.push(mirror ? cs : [cs[0], cs[2], cs[1]]);
  }
  return { sections, hasUV: obj.vt.length > 0, hasNormals: obj.vn.length > 0, stats: { vertices: obj.v.length, faces: obj.faces.length, mirrored: mirror } };
}
function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

// Geometry -> OBJ text (inverse of the above for the default 'ue' axes). geo = staticmesh.decode() result.
function writeObj(geo, opts = {}) {
  const out = ['# exported by Defender\'s Forge asset tools', `o ${opts.name || 'mesh'}`];
  const flipV = opts.flipV !== false;
  for (let i = 0; i < geo.positions.length; i += 3) out.push(`v ${fmt(geo.positions[i])} ${fmt(geo.positions[i + 1])} ${fmt(geo.positions[i + 2])}`);
  for (let i = 0; i < geo.uvs.length; i += 2) out.push(`vt ${fmt(geo.uvs[i])} ${fmt(flipV ? 1 - geo.uvs[i + 1] : geo.uvs[i + 1])}`);
  for (let i = 0; i < geo.normals.length; i += 3) out.push(`vn ${fmt(geo.normals[i])} ${fmt(geo.normals[i + 1])} ${fmt(geo.normals[i + 2])}`);
  geo.elements.forEach((e, ei) => {
    out.push(`g slot${ei}`, `usemtl ${e.materialName || 'slot' + ei}`);
    for (let t = 0; t < e.numTris; t++) {
      // UE winding is reversed relative to OBJ
      const a = geo.indices[e.first + t * 3] + 1, b = geo.indices[e.first + t * 3 + 1] + 1, c = geo.indices[e.first + t * 3 + 2] + 1;
      out.push(`f ${a}/${a}/${a} ${c}/${c}/${c} ${b}/${b}/${b}`);
    }
  });
  return out.join('\n') + '\n';
}
const fmt = x => String(+x.toFixed(5));

module.exports = { parseObj, toMeshData, writeObj, parseAxes, PRESETS };
