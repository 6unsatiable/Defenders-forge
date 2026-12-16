'use strict';
// JSON level description -> normalized level + walkable cell grid (see docs/maps-schema.md).
const DEFAULTS = {
  cellSize: 128, floorZ: 0, wallHeight: 384, wallThickness: 32, floorThickness: 64,
  lighting: 'dynamic', skeleton: 'DD_Entryway_03',
};
const MAX_CELLS = 6000;

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isPt = v => Array.isArray(v) && v.length >= 2 && isNum(v[0]) && isNum(v[1]);

// never throws: malformed input (null, wrong types, null array entries, absurd coordinates) comes back as errors
function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { errors: ['level description must be a JSON object'], warnings: [] };
  try { return normalizeInner(input); } catch (e) { return { errors: ['invalid level: ' + e.message], warnings: [] }; }
}
const COORD_MAX = 100000;
const walk = (v, fn) => { if (Array.isArray(v)) v.forEach(x => walk(x, fn)); else if (v && typeof v === 'object') Object.values(v).forEach(x => walk(x, fn)); else fn(v); };

function normalizeInner(input) {
  const errors = [], warnings = [];
  const L = { ...DEFAULTS, ...input };
  const err = m => errors.push(m);
  if (typeof L.name !== 'string' || !/^[A-Za-z0-9_ -]{1,40}$/.test(L.name)) err('name: required, 1-40 chars of letters, digits, space, _ or -');
  if (L.id !== undefined && typeof L.id !== 'string') err('id must be a string');
  L.id = (typeof L.id === 'string' && L.id || String(L.name || '').replace(/[^A-Za-z0-9]+/g, '_')).replace(/^_+|_+$/g, '');
  if (!/^[A-Za-z0-9_]{1,40}$/.test(L.id)) err('id: letters, digits, underscore only');
  L.file = input.file || (/^DD_/i.test(L.id) ? L.id : 'DD_' + L.id);
  if (!/^[A-Za-z0-9_]{1,60}$/.test(L.file)) err('file: letters, digits, underscore only (exact file stem, no DD_ prefix is added)');
  if (!Number.isInteger(L.cellSize) || L.cellSize < 32 || L.cellSize > 512 || (L.cellSize & (L.cellSize - 1))) err('cellSize must be a power of two between 32 and 512');
  if (!['unlit', 'dynamic', 'baked', 'both'].includes(L.lighting)) err('lighting must be one of unlit, dynamic, baked, both');
  for (const k of ['floorZ', 'wallHeight', 'wallThickness', 'floorThickness']) if (!isNum(L[k])) err(k + ' must be a number');
  L.rooms = L.rooms || []; L.corridors = L.corridors || []; L.lanes = L.lanes || []; L.props = L.props || [];
  L.spawns = L.spawns || [];
  if (!Array.isArray(L.rooms) || !Array.isArray(L.corridors) || !Array.isArray(L.lanes) || !Array.isArray(L.props) || !Array.isArray(L.spawns)) err('rooms, corridors, lanes, props, spawns must be arrays');
  for (const k of ['rooms', 'corridors', 'lanes', 'props', 'spawns']) if (Array.isArray(L[k]) && L[k].some(x => !x || typeof x !== 'object' || Array.isArray(x))) err(k + ': every entry must be an object');
  if (L.waves !== undefined && (!L.waves || typeof L.waves !== 'object' || (L.waves.final !== undefined && !(Number.isInteger(L.waves.final) && L.waves.final >= 1 && L.waves.final <= 100)))) err('waves must be an object, waves.final an integer 1-100');
  for (const k of ['rooms', 'corridors', 'lanes', 'props', 'spawns', 'playerStart', 'crystal', 'forge', 'chest']) walk(L[k], v => { if (typeof v === 'number' && !(Math.abs(v) <= COORD_MAX)) err(k + ': coordinate/number ' + v + ' outside +-' + COORD_MAX + ' (or not finite)'); });
  if (errors.length) return { errors, warnings };
  const S = L.cellSize;
  // ---- rasterize ----
  const cells = new Map();
  const put = (i, j, z, mat, src) => {
    const k = i + ',' + j, c = cells.get(k);
    if (c && c.z !== z) { err(`${src}: overlaps another walkable area at a different height (cell ${i},${j}: ${c.z} vs ${z}); ramps are not supported`); return; }
    if (!c) cells.set(k, { z, mat });
    if (cells.size > MAX_CELLS) throw new Error('level too big: more than ' + MAX_CELLS + ' cells (raise cellSize)');
  };
  L.rooms.forEach((r, n) => {
    const src = `rooms[${n}]`;
    if (!isPt(r.center) || !isPt(r.size) || r.size[0] <= 0 || r.size[1] <= 0) return err(src + ': need center [x,y] and size [w,h]');
    const z = isNum(r.z) ? r.z : L.floorZ;
    const i0 = Math.round((r.center[0] - r.size[0] / 2) / S), i1 = Math.round((r.center[0] + r.size[0] / 2) / S);
    const j0 = Math.round((r.center[1] - r.size[1] / 2) / S), j1 = Math.round((r.center[1] + r.size[1] / 2) / S);
    if (i1 <= i0 || j1 <= j0) return err(src + ': smaller than one cell');
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) put(i, j, z, r.material || 'floor', src);
  });
  const sweep = (pts, width, z, mat, src) => {
    if (!Array.isArray(pts) || pts.length < 2 || !pts.every(isPt)) return err(src + ': need at least 2 points [x,y]');
    if (!isNum(width) || width < S) return err(src + ': width must be >= cellSize');
    const half = width / 2;
    for (let s = 0; s + 1 < pts.length; s++) {
      const a = pts[s], b = pts[s + 1];
      const minx = Math.min(a[0], b[0]) - half, maxx = Math.max(a[0], b[0]) + half, miny = Math.min(a[1], b[1]) - half, maxy = Math.max(a[1], b[1]) + half;
      for (let j = Math.floor(miny / S); j <= Math.ceil(maxy / S); j++) for (let i = Math.floor(minx / S); i <= Math.ceil(maxx / S); i++) {
        const cx = (i + 0.5) * S, cy = (j + 0.5) * S;
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy) / l2)) : 0;
        const d = Math.hypot(cx - (a[0] + t * dx), cy - (a[1] + t * dy));
        // a cell belongs to the sweep when its centre is within the half width (axis-aligned bands snap exactly to the grid)
        const inside = Math.abs(dx) < 1e-6 ? Math.abs(cx - a[0]) < half : Math.abs(dy) < 1e-6 ? Math.abs(cy - a[1]) < half : d < half;
        const along = Math.abs(dx) < 1e-6 ? cy >= Math.min(a[1], b[1]) - half && cy <= Math.max(a[1], b[1]) + half
          : Math.abs(dy) < 1e-6 ? cx >= Math.min(a[0], b[0]) - half && cx <= Math.max(a[0], b[0]) + half : true;
        if (inside && along) put(i, j, z, mat || 'floor', src);
      }
    }
  };
  L.corridors.forEach((c, n) => sweep(c.path || (c.from && c.to ? [c.from, c.to] : null), c.width || 3 * S, isNum(c.z) ? c.z : L.floorZ, c.material, `corridors[${n}]`));
  L.lanes.forEach((c, n) => sweep(c.path, c.width || 3 * S, isNum(c.z) ? c.z : L.floorZ, c.material, `lanes[${n}]`));
  if (!cells.size) err('level has no walkable area (add rooms, corridors or lanes)');
  L.cells = cells;
  const cellAt = (x, y) => cells.get(Math.floor(x / S) + ',' + Math.floor(y / S));
  L.cellAt = cellAt;
  // ---- gameplay points ----
  const needPoint = (v, what) => {
    if (!v || !isPt(v.pos)) { err(what + ': need pos [x,y]'); return null; }
    const c = cellAt(v.pos[0], v.pos[1]);
    if (!c) { err(`${what}: pos [${v.pos}] is not over a walkable cell`); return null; }
    return { x: v.pos[0], y: v.pos[1], z: c.z, yaw: isNum(v.yaw) ? v.yaw : 0 };
  };
  L.start = needPoint(L.playerStart, 'playerStart');
  L.core = needPoint(L.crystal, 'crystal');
  if (!L.spawns.length) err('spawns: at least one enemy spawn point is required');
  L.spawnPts = L.spawns.map((s, n) => needPoint(s, `spawns[${n}]`)).filter(Boolean);
  L.forgePt = L.forge && isPt(L.forge.pos) ? needPoint(L.forge, 'forge') : null;
  L.chestPt = L.chest && isPt(L.chest.pos) ? needPoint(L.chest, 'chest') : null;
  // ---- connectivity at cell level ----
  if (L.core && L.spawnPts.length) {
    const seen = new Set(), q = [];
    const sk = p => Math.floor(p.x / S) + ',' + Math.floor(p.y / S);
    seen.add(sk(L.core)); q.push(sk(L.core));
    while (q.length) {
      const [i, j] = q.pop().split(',').map(Number);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = (i + di) + ',' + (j + dj), a = cells.get(i + ',' + j), b = cells.get(k);
        if (b && !seen.has(k)) { if (Math.abs(a.z - b.z) > 40) { warnings.push(`step of ${Math.abs(a.z - b.z)} units between cells ${i},${j} and ${k} (max 40, enemies cannot cross it)`); continue; } seen.add(k); q.push(k); }
      }
    }
    L.spawnPts.forEach((p, n) => { if (!seen.has(sk(p))) err(`spawns[${n}] cannot reach the crystal over walkable cells`); });
    if (L.start && !seen.has(sk(L.start))) err('playerStart cannot reach the crystal over walkable cells');
  }
  // ---- props ----
  L.propList = [];
  L.props.forEach((p, n) => {
    const src = `props[${n}]`;
    if (typeof p.mesh !== 'string' || !isPt(p.pos)) return err(src + ': need mesh (object path or alias) and pos [x,y]');
    const c = cellAt(p.pos[0], p.pos[1]);
    if (!c && !isNum(p.z)) warnings.push(`${src}: pos is not over a walkable cell; using floorZ`);
    L.propList.push({ mesh: p.mesh, x: p.pos[0], y: p.pos[1], z: isNum(p.z) ? p.z : c ? c.z : L.floorZ, yaw: isNum(p.yaw) ? p.yaw : 0, scale: isNum(p.scale) ? p.scale : 1, material: p.material, collide: p.collide !== false, importResident: p.importResident === true });
  });
  // ---- imported assets (Assets page projects, docs/custom-assets.md): "assets": ["Proj"], and props / materials named FG_Assets_<Proj>.<Object> pull their project in ----
  L.assets = [];
  const wantAssets = new Set();
  if (input.assets !== undefined) {
    if (!Array.isArray(input.assets) || input.assets.some(a => typeof a !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(a))) err('assets: a list of asset project names (a letter first, then letters, digits or _)');
    else input.assets.forEach(a => wantAssets.add(a));
  }
  const assetRef = /^FG_Assets_([A-Za-z][A-Za-z0-9_]{0,31})\.[A-Za-z][A-Za-z0-9_]*$/;
  for (const p of L.propList) for (const v of [p.mesh, p.material]) { const m = typeof v === 'string' && assetRef.exec(v); if (m) wantAssets.add(m[1]); }
  L.assets = [...wantAssets];
  // ---- bounds ----
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (const k of cells.keys()) { const [i, j] = k.split(',').map(Number); minx = Math.min(minx, i * S); maxx = Math.max(maxx, (i + 1) * S); miny = Math.min(miny, j * S); maxy = Math.max(maxy, (j + 1) * S); }
  L.bounds = { minx, maxx, miny, maxy, cx: (minx + maxx) / 2, cy: (miny + maxy) / 2 };
  if (Math.max(maxx - minx, maxy - miny) > 14000) err('footprint larger than 14000 units: one Pylon covers a radius of at most 7168 (cross-pylon edges are not generated)');
  // lane polylines for flyer nodes
  L.flightPts = [];
  for (const l of L.lanes) if (Array.isArray(l.path)) for (const p of l.path) if (isPt(p)) L.flightPts.push(p);
  for (const s of L.spawnPts) L.flightPts.push([s.x, s.y]);
  if (L.core) L.flightPts.push([L.core.x, L.core.y]);
  return { level: L, errors, warnings };
}

// greedy rectangle decomposition of cells grouped by key(cell) -> [{i,j,w,h,z,mat}]
function floorRects(cells) {
  const done = new Set(), out = [];
  const keys = [...cells.keys()].map(k => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const same = (a, b) => a && b && a.z === b.z && a.mat === b.mat;
  for (const [i, j] of keys) {
    if (done.has(i + ',' + j)) continue;
    const c = cells.get(i + ',' + j);
    let w = 1;
    while (same(c, cells.get((i + w) + ',' + j)) && !done.has((i + w) + ',' + j)) w++;
    let h = 1;
    for (;;) {
      let ok = true;
      for (let x = 0; x < w; x++) if (!same(c, cells.get((i + x) + ',' + (j + h))) || done.has((i + x) + ',' + (j + h))) { ok = false; break; }
      if (!ok) break;
      h++;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) done.add((i + x) + ',' + (j + y));
    out.push({ i, j, w, h, z: c.z, mat: c.mat });
  }
  return out;
}
// ASCII picture of the walkable grid: # floor, S spawn, C crystal, P player start, + prop (north up)
function preview(L) {
  const S = L.cellSize, rows = [];
  const mark = new Map();
  const put = (p, ch) => mark.set(Math.floor(p.x / S) + ',' + Math.floor(p.y / S), ch);
  for (const p of L.propList) put(p, '+');
  if (L.start) put(L.start, 'P'); if (L.core) put(L.core, 'C'); L.spawnPts.forEach(p => put(p, 'S'));
  const i0 = Math.floor(L.bounds.minx / S), i1 = Math.ceil(L.bounds.maxx / S), j0 = Math.floor(L.bounds.miny / S), j1 = Math.ceil(L.bounds.maxy / S);
  for (let j = j1 - 1; j >= j0; j--) { let r = ''; for (let i = i0; i < i1; i++) { const k = i + ',' + j; r += mark.get(k) || (L.cells.has(k) ? '#' : '.'); } rows.push(r); }
  return rows.join('\n');
}
module.exports = { normalize, floorRects, preview, DEFAULTS, MAX_CELLS };
