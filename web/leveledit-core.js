'use strict';
/*
 * Level editor model shared by the browser page (leveledit-page.js) and the server extension (server/ext/leveledit.js, tests).
 * Pure functions, no DOM, no fs. The rasterizer mirrors server/mapgen/layout.js (the generator is the authority; tests/leveledit-tests.js
 * compares the two on the samples and on random levels), so the page can check a level on every mouse move without a round trip.
 * Also holds the runtime level script format ("forge-level", MODDING.md) validator.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.LevelCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const MAX_CELLS = 6000, BUDGET_CELLS = 3000, MAX_FOOTPRINT = 14000, COORD_MAX = 100000, STEP_MAX = 40;
  const DEFAULTS = { cellSize: 128, floorZ: 0, wallHeight: 384, wallThickness: 32, floorThickness: 64, lighting: 'dynamic', skeleton: 'DD_Entryway_03' };
  const MATERIALS = ['floor', 'wood', 'plain'];
  const LIGHTING = ['dynamic', 'unlit', 'baked', 'both'];
  const SKELETONS = ['DD_Entryway_03', 'DD_Lev_04', 'DD_Forest1', 'DD_BurningArena'];
  const WAVE_VARS = ['FirstWaveBuildTime', 'EnemyNumMultiplier', 'BuildTimeDecreasePerWave', 'GlobalTreasureChestNum'];
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const isPt = v => Array.isArray(v) && v.length >= 2 && isNum(v[0]) && isNum(v[1]);
  const clone = o => JSON.parse(JSON.stringify(o));
  const key = (i, j) => i + ',' + j;
  const withDefaults = l => (l.cellSize === DEFAULTS.cellSize && l.floorZ !== undefined ? l : Object.assign({}, DEFAULTS, l));
  const fz = l => (isNum(l.floorZ) ? l.floorZ : 0);
  const unkey = k => k.split(',').map(Number);

  // ---------------------------------------------------------------- rasterizing
  // cells of one shape: [{i,j,z,mat}] (same rules as layout.js)
  function shapeCells(L, kind, s) {
    L = withDefaults(L);
    const S = L.cellSize, out = [];
    const z0 = isNum(s.z) ? s.z : L.floorZ, mat = s.material || 'floor';
    if (kind === 'room') {
      if (!isPt(s.center) || !isPt(s.size) || s.size[0] <= 0 || s.size[1] <= 0) return null;
      const i0 = Math.round((s.center[0] - s.size[0] / 2) / S), i1 = Math.round((s.center[0] + s.size[0] / 2) / S);
      const j0 = Math.round((s.center[1] - s.size[1] / 2) / S), j1 = Math.round((s.center[1] + s.size[1] / 2) / S);
      if (i1 <= i0 || j1 <= j0) return null;
      if ((i1 - i0) * (j1 - j0) > MAX_CELLS) throw tooBig();   // checked before any cell is made: a huge room must not exhaust memory
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) out.push({ i, j, z: z0, mat });
      return out;
    }
    const pts = s.path || (s.from && s.to ? [s.from, s.to] : null), width = s.width || 3 * S;
    if (!Array.isArray(pts) || pts.length < 2 || !pts.every(isPt) || !isNum(width) || width < S) return null;
    const half = width / 2, seen = new Set();
    for (let n = 0; n + 1 < pts.length; n++) {
      const a = pts[n], b = pts[n + 1];
      if ((Math.abs(a[0] - b[0]) + width) / S * ((Math.abs(a[1] - b[1]) + width) / S) > MAX_SWEEP) throw tooBig();
      const minx = Math.min(a[0], b[0]) - half, maxx = Math.max(a[0], b[0]) + half, miny = Math.min(a[1], b[1]) - half, maxy = Math.max(a[1], b[1]) + half;
      for (let j = Math.floor(miny / S); j <= Math.ceil(maxy / S); j++) for (let i = Math.floor(minx / S); i <= Math.ceil(maxx / S); i++) {
        const cx = (i + 0.5) * S, cy = (j + 0.5) * S, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy) / l2)) : 0;
        const d = Math.hypot(cx - (a[0] + t * dx), cy - (a[1] + t * dy));
        const inside = Math.abs(dx) < 1e-6 ? Math.abs(cx - a[0]) < half : Math.abs(dy) < 1e-6 ? Math.abs(cy - a[1]) < half : d < half;
        const along = Math.abs(dx) < 1e-6 ? cy >= Math.min(a[1], b[1]) - half && cy <= Math.max(a[1], b[1]) + half
          : Math.abs(dy) < 1e-6 ? cx >= Math.min(a[0], b[0]) - half && cx <= Math.max(a[0], b[0]) + half : true;
        const k = key(i, j);
        if (inside && along && !seen.has(k)) { seen.add(k); out.push({ i, j, z: z0, mat }); }
      }
    }
    return out;
  }
  const MAX_SWEEP = 2000000;   // loop iterations for one corridor segment (its bounding box in cells); the generator's coordinate limit keeps real levels far below
  const tooBig = () => Object.assign(new Error('too big'), { tooBig: true });
  const KINDS = [['rooms', 'room'], ['corridors', 'corridor'], ['lanes', 'lane']];

  // { cells: Map("i,j" -> {z,mat}), errors, warnings }
  function rasterize(level) {
    const L = Object.assign({}, DEFAULTS, level), errors = [], warnings = [], cells = new Map();
    if (!Number.isInteger(L.cellSize) || L.cellSize < 32 || L.cellSize > 512 || (L.cellSize & (L.cellSize - 1))) { errors.push('cellSize must be a power of two between 32 and 512'); return { cells, errors, warnings, L }; }
    for (const [arr, kind] of KINDS) (Array.isArray(L[arr]) ? L[arr] : (L[arr] === undefined ? [] : (errors.push(arr + ' must be a list'), []))).forEach((s, n) => {
      const src = `${arr}[${n}]`;
      if (!s || typeof s !== 'object') return errors.push(src + ': not an object');
      let cs; try { cs = shapeCells(L, kind, s); } catch (e) { if (!e.tooBig) throw e; return errors.push(`${src}: far too big (more than ${MAX_CELLS} cells; raise cellSize or shrink it)`); }
      if (!cs) return errors.push(kind === 'room' ? `${src}: need center [x,y] and size [w,h] (at least one cell)` : `${src}: need a path of at least 2 points and width >= cellSize`);
      for (const c of cs) {
        const k = key(c.i, c.j), o = cells.get(k);
        if (o && o.z !== c.z) { errors.push(`${src}: overlaps another walkable area at a different height (cell ${k}: ${o.z} vs ${c.z})`); continue; }
        if (!o) cells.set(k, { z: c.z, mat: c.mat });
        if (cells.size > MAX_CELLS) { errors.push(`level too big: more than ${MAX_CELLS} cells (raise cellSize)`); return { cells, errors, warnings, L }; }
      }
    });
    return { cells, errors, warnings, L };
  }
  const cellOf = (L, x, y) => [Math.floor(x / L.cellSize), Math.floor(y / L.cellSize)];

  // ---------------------------------------------------------------- analysis (live validation)
  // Everything the generator checks before building (layout.js normalize) plus what a designer wants to see:
  // reach = Set of cell keys connected to the crystal, paths = shortest cell path per spawn, islands = walkable cells nobody can reach.
  function analyze(level) {
    try { return analyzeInner(level); } catch (e) { return { errors: ['invalid level: ' + e.message], warnings: [], issues: [{ sev: 'error', msg: 'invalid level: ' + e.message, at: null }], info: { cells: 0, areaCells: 0, spawns: 0, reach: new Set(), paths: [], islands: [], bounds: null, budget: 0 }, cells: new Map(), L: {}, ok: false }; }
  }
  function analyzeInner(level) {
    const r = rasterize(level), L = r.L, S = L.cellSize, errors = r.errors.slice(), warnings = r.warnings.slice(), issues = [];
    const info = { cells: r.cells.size, areaCells: r.cells.size, spawns: 0, reach: new Set(), paths: [], islands: [], bounds: null, budget: r.cells.size / BUDGET_CELLS };
    const add = (sev, msg, at) => { (sev === 'error' ? errors : warnings).push(msg); issues.push({ sev, msg, at: at || null }); };
    const E = m => add('error', m), W = (m, at) => add('warning', m, at);
    // errors raised by the rasterizer carry no location
    errors.splice(0, errors.length); warnings.splice(0, warnings.length);
    r.errors.forEach(m => E(m)); r.warnings.forEach(m => W(m));
    if (typeof L.name !== 'string' || !/^[A-Za-z0-9_ -]{1,40}$/.test(L.name || '')) E('name: required, 1-40 chars of letters, digits, space, _ or -');
    const id = (typeof L.id === 'string' && L.id) || String(L.name || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[A-Za-z0-9_]{1,40}$/.test(id)) E('id: letters, digits, underscore only');
    if (L.file !== undefined && !/^[A-Za-z0-9_]{1,60}$/.test(L.file || '')) E('file: letters, digits, underscore only');
    if (!LIGHTING.includes(L.lighting)) E('lighting must be one of ' + LIGHTING.join(', '));
    for (const k of ['floorZ', 'wallHeight', 'wallThickness', 'floorThickness']) if (!isNum(L[k])) E(k + ' must be a number');
    if (L.waves !== undefined && (!L.waves || typeof L.waves !== 'object' || (L.waves.final !== undefined && !(Number.isInteger(L.waves.final) && L.waves.final >= 1 && L.waves.final <= 100)))) E('waves.final must be an integer 1-100');
    if (L.waves && typeof L.waves === 'object') for (const k of Object.keys(L.waves)) if (k !== 'final' && !isNum(L.waves[k])) E(`waves.${k} must be a number`);
    if (L.maxTowerUnits !== undefined && !(Number.isFinite(L.maxTowerUnits) && L.maxTowerUnits >= 0)) E('maxTowerUnits must be a number >= 0');
    for (const k of ['rooms', 'corridors', 'lanes', 'props', 'spawns', 'playerStart', 'crystal', 'forge', 'chest']) walkNums(L[k], v => { if (!(Math.abs(v) <= COORD_MAX)) E(`${k}: number ${v} outside +-${COORD_MAX}`); });
    if (!r.cells.size) { if (!r.errors.length) E('level has no walkable area (add rooms, corridors or lanes)'); return finish(); }
    // bounds
    let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (const k of r.cells.keys()) { const [i, j] = unkey(k); minx = Math.min(minx, i * S); maxx = Math.max(maxx, (i + 1) * S); miny = Math.min(miny, j * S); maxy = Math.max(maxy, (j + 1) * S); }
    info.bounds = { minx, maxx, miny, maxy };
    if (Math.max(maxx - minx, maxy - miny) > MAX_FOOTPRINT) E(`footprint larger than ${MAX_FOOTPRINT} units: one Pylon covers at most a radius of 7168`);
    if (r.cells.size > BUDGET_CELLS) W(`${r.cells.size} cells: above the ${BUDGET_CELLS} cell budget (the navigation mesh has one quad per cell; hard limit ${MAX_CELLS}). Use a larger cellSize.`);
    // gameplay points
    const point = (v, what, req) => {
      if (!v) { if (req) E(`${what}: required`); return null; }
      if (!isPt(v.pos)) { E(`${what}: need pos [x,y]`); return null; }
      const c = r.cells.get(key(...cellOf(L, v.pos[0], v.pos[1])));
      if (!c) { E(`${what}: pos [${v.pos[0]}, ${v.pos[1]}] is not over a walkable cell`); issues[issues.length - 1].at = [v.pos[0], v.pos[1]]; return null; }
      return { x: v.pos[0], y: v.pos[1], z: c.z, what };
    };
    const start = point(L.playerStart, 'playerStart', true), core = point(L.crystal, 'crystal', true);
    const forgeP = L.forge ? point(L.forge, 'forge') : null, chestP = L.chest ? point(L.chest, 'chest') : null;
    if (!Array.isArray(L.spawns) || !L.spawns.length) E('spawns: at least one enemy spawn point is required');
    const spawnPts = (Array.isArray(L.spawns) ? L.spawns : []).map((s, n) => point(s, `spawns[${n}]`)).filter(Boolean);
    info.spawns = spawnPts.length;
    // connectivity from the crystal (4-neighbour, steps above 40 units block)
    if (core) {
      const par = new Map(), q = [], ck = key(...cellOf(L, core.x, core.y));
      par.set(ck, null); q.push(ck);
      for (let h = 0; h < q.length; h++) {
        const k = q[h], [i, j] = unkey(k), a = r.cells.get(k);
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k2 = key(i + di, j + dj), b = r.cells.get(k2);
          if (!b || par.has(k2)) continue;
          if (Math.abs(a.z - b.z) > STEP_MAX) { W(`step of ${Math.abs(a.z - b.z)} units between cells ${k} and ${k2} (max ${STEP_MAX}: enemies cannot cross it)`, [(i + 0.5) * S, (j + 0.5) * S]); continue; }
          par.set(k2, k); q.push(k2);
        }
      }
      info.reach = new Set(par.keys());
      const pathTo = k => { const p = []; for (let c = k; c; c = par.get(c)) { const [i, j] = unkey(c); p.push([(i + 0.5) * S, (j + 0.5) * S]); } return p; };
      spawnPts.forEach((p, n) => {
        const k = key(...cellOf(L, p.x, p.y));
        if (!par.has(k)) { E(`spawns[${n}] cannot reach the crystal over walkable cells`); issues[issues.length - 1].at = [p.x, p.y]; info.paths.push({ spawn: n, ok: false, path: [] }); }
        else {
          const path = pathTo(k);
          info.paths.push({ spawn: n, ok: true, path, length: Math.round(path.length * S) });
          if (Math.hypot(p.x - core.x, p.y - core.y) < 500) W(`spawns[${n}] is only ${Math.round(Math.hypot(p.x - core.x, p.y - core.y))} units from the crystal: enemies appear almost on top of it`, [p.x, p.y]);
        }
      });
      if (start && !par.has(key(...cellOf(L, start.x, start.y)))) { E('playerStart cannot reach the crystal over walkable cells'); issues[issues.length - 1].at = [start.x, start.y]; }
      for (const [what, p] of [['forge', forgeP], ['chest', chestP]]) if (p && !par.has(key(...cellOf(L, p.x, p.y)))) W(`${what} is on a floor area that is not connected to the crystal`, [p.x, p.y]);
      for (const k of r.cells.keys()) if (!par.has(k)) info.islands.push(k);
      if (info.islands.length) W(`${info.islands.length} walkable cell(s) are not connected to the crystal (isolated floor, shown hatched)`, (() => { const [i, j] = unkey(info.islands[0]); return [(i + 0.5) * S, (j + 0.5) * S]; })());
      const dup = new Set();
      spawnPts.forEach(p => { const k = key(...cellOf(L, p.x, p.y)); if (dup.has(k)) W('two spawn points sit in the same cell', [p.x, p.y]); dup.add(k); });
    }
    if (core && start && Math.hypot(start.x - core.x, start.y - core.y) < 128) W('playerStart is almost on the crystal', [start.x, start.y]);
    // props
    (Array.isArray(L.props) ? L.props : []).forEach((p, n) => {
      if (!p || typeof p.mesh !== 'string' || !isPt(p.pos)) return E(`props[${n}]: need mesh (object path or alias) and pos [x,y]`);
      if (!r.cells.has(key(...cellOf(L, p.pos[0], p.pos[1]))) && !isNum(p.z)) W(`props[${n}]: pos is not over a walkable cell; floorZ is used`, [p.pos[0], p.pos[1]]);
      if (core && Math.hypot(p.pos[0] - core.x, p.pos[1] - core.y) < 100 && p.collide !== false) W(`props[${n}] blocks the crystal's position`, [p.pos[0], p.pos[1]]);
    });
    if (L.lighting === 'baked') W('lighting "baked": no lights are written, the map is expected to look black in the game (proven). Use dynamic or unlit.');
    if (L.waves && L.waves.final === undefined) W('waves.final is not set: the skeleton\'s own final wave is used');
    return finish();
    function finish() { return { errors, warnings, issues, info, cells: r.cells, L, ok: !errors.length }; }
  }
  function walkNums(v, fn) { if (Array.isArray(v)) v.forEach(x => walkNums(x, fn)); else if (v && typeof v === 'object') Object.values(v).forEach(x => walkNums(x, fn)); else if (typeof v === 'number') fn(v); }

  // ---------------------------------------------------------------- editing helpers
  // greedy rectangles of cells grouped by (z, mat): [{i,j,w,h,z,mat}]
  function rects(cells) {
    const done = new Set(), out = [];
    const keys = [...cells.keys()].map(unkey).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const same = (a, b) => a && b && a.z === b.z && a.mat === b.mat;
    for (const [i, j] of keys) {
      if (done.has(key(i, j))) continue;
      const c = cells.get(key(i, j));
      let w = 1; while (same(c, cells.get(key(i + w, j))) && !done.has(key(i + w, j))) w++;
      let h = 1;
      for (;;) { let ok = true; for (let x = 0; x < w; x++) if (!same(c, cells.get(key(i + x, j + h))) || done.has(key(i + x, j + h))) { ok = false; break; } if (!ok) break; h++; }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) done.add(key(i + x, j + y));
      out.push({ i, j, w, h, z: c.z, mat: c.mat });
    }
    return out;
  }
  function roomOf(L, rc) {
    L = withDefaults(L);
    const S = L.cellSize, r = { center: [(2 * rc.i + rc.w) * S / 2, (2 * rc.j + rc.h) * S / 2], size: [rc.w * S, rc.h * S] };
    if (rc.z !== fz(L)) r.z = rc.z;
    if (rc.mat && rc.mat !== 'floor') r.material = rc.mat;
    return r;
  }
  // add floor cells (a Set of "i,j") as rooms; cells that are already walkable are skipped. Returns number of cells added.
  function paintCells(L, keys, opt) {
    const have = rasterize(L).cells, add = new Map(), z = isNum(opt && opt.z) ? opt.z : fz(L), mat = (opt && opt.material) || 'floor';
    let skipped = 0;
    for (const k of keys) { if (have.has(k)) { if (have.get(k).z !== z) skipped++; continue; } add.set(k, { z, mat }); }
    L.rooms = L.rooms || [];
    for (const rc of rects(add)) L.rooms.push(roomOf(L, rc));
    return { added: add.size, skippedHeight: skipped };
  }
  // remove floor cells: shapes that touch them are replaced by rooms of their remaining cells (corridors and lanes lose their path)
  function eraseCells(L, keys) {
    let removed = 0, converted = 0;
    const out = { rooms: [], corridors: [], lanes: [] };
    for (const [arr, kind] of KINDS) for (const s of (L[arr] || [])) {
      const cs = shapeCells(L, kind, s);
      if (!cs || !cs.some(c => keys.has(key(c.i, c.j)))) { out[arr].push(s); continue; }
      const rest = new Map();
      for (const c of cs) { if (keys.has(key(c.i, c.j))) removed++; else rest.set(key(c.i, c.j), { z: c.z, mat: c.mat }); }
      if (kind !== 'room') converted++;
      for (const rc of rects(rest)) out.rooms.push(roomOf(L, rc));
    }
    L.rooms = out.rooms; L.corridors = out.corridors; L.lanes = out.lanes;
    return { removed, converted };
  }
  // rebuild all rooms as the fewest rectangles (corridors and lanes untouched)
  function consolidateRooms(L) {
    const cells = new Map();
    for (const s of (L.rooms || [])) for (const c of (shapeCells(L, 'room', s) || [])) if (!cells.has(key(c.i, c.j))) cells.set(key(c.i, c.j), { z: c.z, mat: c.mat });
    const before = (L.rooms || []).length;
    L.rooms = rects(cells).map(rc => roomOf(L, rc));
    return { before, after: L.rooms.length };
  }
  function newLevel() {
    return {
      name: 'My Level', id: 'My_Level', skeleton: 'DD_Entryway_03', lighting: 'dynamic', objective: 'Defend the crystal!', waves: { final: 4 },
      rooms: [{ center: [64, 64], size: [2048, 2048] }], corridors: [], lanes: [],
      playerStart: { pos: [-576, 64], yaw: 0 }, crystal: { pos: [576, 64] }, spawns: [{ pos: [64, 832] }, { pos: [64, -704] }], props: [],
    };
  }
  // "map" command text for the game's console / maps.lua
  function mapCommand(level) {
    const f = (level.file || (/^DD_/i.test(level.id || '') ? level.id : 'DD_' + (level.id || String(level.name || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, ''))));
    const w = level.waves && level.waves.final;
    return `map ${f} 0 as=CAMPFF${w ? ' waves=' + w : ''}`;
  }
  function fileStem(level) { return mapCommand(level).split(' ')[1]; }

  // ---------------------------------------------------------------- runtime level scripts ("forge-level")
  const NAME_RE = /^[a-z0-9_-]{1,40}$/;
  const OBJ_RE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){1,4}$/;
  const MESH_ALIASES = ['cube', 'block', 'collisioncube'];
  const MAT_ALIASES = ['floor', 'wall', 'wood', 'plain', 'unlit'];
  function normalizeRuntime(raw) {
    const errors = [], warnings = [], e = m => errors.push(m), w = m => warnings.push(m);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { script: null, errors: ['A level script must be a JSON object'], warnings };
    const s = { format: 'forge-level', version: 1 };
    if (raw.format !== undefined && raw.format !== 'forge-level') e('format must be "forge-level"');
    if (raw.version !== undefined && raw.version !== 1) e('version must be 1');
    if (typeof raw.name !== 'string' || !NAME_RE.test(raw.name)) e('name: 1-40 characters, lower case a-z, 0-9, _ or -'); else s.name = raw.name;
    s.title = typeof raw.title === 'string' ? raw.title.replace(/[\r\n]+/g, ' ').slice(0, 80) : (s.name || '');
    if (raw.title !== undefined && (typeof raw.title !== 'string' || raw.title.length > 80)) e('title: text up to 80 characters');
    s.description = typeof raw.description === 'string' ? raw.description.slice(0, 400) : '';
    if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 400)) e('description: text up to 400 characters');
    const m = raw.map && typeof raw.map === 'object' && !Array.isArray(raw.map) ? raw.map : null;
    if (!m) e('map: { "file": "DD_Lev_02", "tag": "" } is required (the level the script belongs to)');
    else {
      const f = m.file === undefined ? '' : m.file, t = m.tag === undefined ? '' : m.tag;
      if (typeof f !== 'string' || !/^[A-Za-z0-9_]{0,60}(\.(udk|upk))?$/.test(f)) e('map.file: a map file name such as DD_Lev_02 (letters, digits, _; optional .udk)');
      if (typeof t !== 'string' || !/^[A-Za-z0-9_]{0,24}$/.test(t)) e('map.tag: mission tag, letters, digits, _');
      if (!f && !t) e('map: give file and/or tag');
      s.map = { file: String(f), tag: String(t) };
    }
    const at = (v, src) => {
      if (v === undefined || v === 'load') return 'load';
      if (v && typeof v === 'object' && Number.isInteger(v.wave) && v.wave >= 1 && v.wave <= 200 && (v.phase === undefined || ['build', 'combat'].includes(v.phase))) return { wave: v.wave, phase: v.phase || 'build' };
      e(`${src}.at: "load" or { "wave": 1-200, "phase": "build"|"combat" }`); return 'load';
    };
    const pos3 = (v, src, zOptional) => {
      if (!Array.isArray(v) || v.length < 2 || v.length > 3 || !isNum(v[0]) || !isNum(v[1]) || (v.length === 3 && !isNum(v[2]) && v[2] !== 'floor')) { e(`${src}: [x, y] or [x, y, z] (z may be "floor")`); return null; }
      if (Math.abs(v[0]) > COORD_MAX || Math.abs(v[1]) > COORD_MAX || (isNum(v[2]) && Math.abs(v[2]) > COORD_MAX)) { e(`${src}: coordinate outside +-${COORD_MAX}`); return null; }
      return [v[0], v[1], v.length === 3 ? v[2] : (zOptional ? 'floor' : 0)];
    };
    const ids = new Set();
    const spawns = raw.spawn === undefined ? [] : raw.spawn;
    if (!Array.isArray(spawns)) e('spawn must be a list'); else if (spawns.length > 500) e('spawn: at most 500 entries');
    s.spawn = [];
    (Array.isArray(spawns) ? spawns.slice(0, 500) : []).forEach((p, n) => {
      const src = `spawn[${n}]`;
      if (!p || typeof p !== 'object' || Array.isArray(p)) return e(src + ': must be an object');
      const o = {};
      if (p.id !== undefined) { if (typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(p.id)) e(src + '.id: 1-32 letters, digits, _ or -'); else if (ids.has(p.id)) e(`${src}.id: "${p.id}" is used twice`); else { ids.add(p.id); o.id = p.id; } }
      if (typeof p.mesh !== 'string' || !(MESH_ALIASES.includes(p.mesh.toLowerCase()) || OBJ_RE.test(p.mesh))) e(src + '.mesh: "cube" or a StaticMesh object path such as DunDefEnvironment2.Mesh.Pipe_LampShape1_HI'); else o.mesh = p.mesh;
      o.pos = pos3(p.pos, src + '.pos', true);
      o.yaw = p.yaw === undefined ? 0 : p.yaw; if (!isNum(o.yaw)) { e(src + '.yaw: degrees'); o.yaw = 0; }
      if (p.scale === undefined) o.scale = 1;
      else if (isNum(p.scale) && p.scale >= 0.01 && p.scale <= 100) o.scale = p.scale;
      else if (Array.isArray(p.scale) && p.scale.length === 3 && p.scale.every(x => isNum(x) && x >= 0.01 && x <= 100)) o.scale = p.scale.slice();
      else { e(src + '.scale: a number 0.01-100 or [sx, sy, sz]'); o.scale = 1; }
      if (p.material !== undefined) { if (typeof p.material !== 'string' || !(MAT_ALIASES.includes(p.material) || OBJ_RE.test(p.material))) e(src + '.material: floor, wall, wood, plain, unlit or a Package.Group.Material path'); else o.material = p.material; }
      if (p.collide !== undefined && typeof p.collide !== 'boolean') e(src + '.collide: true or false'); else o.collide = p.collide !== false;
      o.at = at(p.at, src);
      s.spawn.push(o);
    });
    const removes = raw.remove === undefined ? [] : raw.remove;
    if (!Array.isArray(removes)) e('remove must be a list'); else if (removes.length > 500) e('remove: at most 500 entries');
    s.remove = [];
    (Array.isArray(removes) ? removes.slice(0, 500) : []).forEach((p, n) => {
      const src = `remove[${n}]`;
      if (!p || typeof p !== 'object' || Array.isArray(p)) return e(src + ': must be an object');
      const o = {};
      for (const k of ['class', 'mesh', 'name']) if (p[k] !== undefined) { if (typeof p[k] !== 'string' || !/^[A-Za-z0-9_.]{1,120}$/.test(p[k])) e(`${src}.${k}: letters, digits, _ and . (up to 120)`); else o[k] = p[k]; }
      if (!o.class && !o.mesh && !o.name && !p.id) e(src + ': needs at least one of class, mesh, name or id (what to remove)');
      if (p.id !== undefined) { if (typeof p.id !== 'string' || !ids.has(p.id)) e(src + '.id: must name a spawn entry of this script'); else o.id = p.id; }
      if (p.near !== undefined) { o.near = pos3(p.near, src + '.near', true); } else if (!o.id) w(src + ': no "near": every matching actor of the level is removed (up to "max")');
      o.radius = p.radius === undefined ? 100 : p.radius; if (!(isNum(o.radius) && o.radius >= 1 && o.radius <= 20000)) { e(src + '.radius: 1-20000 units'); o.radius = 100; }
      o.max = p.max === undefined ? 1 : p.max; if (!(Number.isInteger(o.max) && o.max >= 1 && o.max <= 500)) { e(src + '.max: whole number 1-500'); o.max = 1; }
      o.mode = p.mode === undefined ? 'destroy' : p.mode; if (!['destroy', 'hide'].includes(o.mode)) { e(src + '.mode: "destroy" or "hide"'); o.mode = 'destroy'; }
      o.at = at(p.at, src);
      s.remove.push(o);
    });
    if (!s.spawn.length && !s.remove.length) w('the script has no spawn or remove entries');
    return { script: errors.length ? null : s, errors, warnings, stats: { spawn: s.spawn.length, remove: s.remove.length } };
  }

  return { DEFAULTS, MATERIALS, LIGHTING, SKELETONS, WAVE_VARS, MAX_CELLS, BUDGET_CELLS, STEP_MAX, MAX_FOOTPRINT,
    clone, key, unkey, isNum, isPt, shapeCells, rasterize, analyze, rects, roomOf, paintCells, eraseCells, consolidateRooms, newLevel, mapCommand, fileStem, normalizeRuntime, NAME_RE };
}));
