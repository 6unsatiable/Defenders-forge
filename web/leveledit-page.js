'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
/* Level editor page. Text from files or the server goes in through textContent / value only (no HTML strings are built). */
const $ = s => document.querySelector(s);
const LC = window.LevelCore;
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const whenForge = fn => { const F = (window.Forge = window.Forge || {}); if (!F.loaded && !F._q) { F._q = []; F.ready = f => { F._q.push(f); }; } F.ready(fn); }; // runs once the shared UI script (ui.js) is ready
function toast(msg, bad) {
  if (window.Forge && Forge.loaded) return Forge.toast(msg, bad ? 'bad' : 'ok');
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = ''; }, bad ? 8000 : 3500);
}

async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem('leveledit.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('leveledit.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem('leveledit.' + k); } catch { /* ignore */ } },
};
const clone = o => JSON.parse(JSON.stringify(o));
const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const round = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n;

// ------------------------------------------------------------------ state
let S = null;                         // /api/leveledit/state
let L = LC.newLevel();                // the level being edited (the schema of docs/maps-schema.md)
let A = LC.analyze(L);                // live analysis
let srv = null;                       // last answer of /api/leveledit/check (generator rules)
let owner = new Map();                // cell key -> {kind, idx} (topmost shape)
let sel = null;                       // { kind: 'room'|'corridor'|'lane'|'spawn'|'prop'|'start'|'crystal'|'forge'|'chest', idx }
let tool = store.get('tool', 'select');
let tab = store.get('tab', 'level');
let loadedName = null, dirty = false;
let kit = { pieces: [], aliases: [], custom: [], skeleton: null, error: null };
let buildInfo = null;                 // last build result
let rt = { text: '', result: null, name: null };
const undoStack = [], redoStack = [];
const opts = Object.assign({ brush: 2, material: 'floor', z: 0, zOn: false, widthCells: 3, snap: 'center', prop: 'cube', yaw: 0, scale: 0.5, propMat: 'wood', collide: true, flatPaste: false }, store.get('opts', {}));
const view = Object.assign({ cx: 64, cy: 64, k: 0.25, grid: true, paths: true, islands: true, light: true, labels: true }, store.get('view', {}));
let draft = null;                     // tool gesture in progress
let cur = null;                       // cursor in world units
let spaceDown = false, dirtyDraw = true;
const writable = () => S && !S.gameRunning;

// ------------------------------------------------------------------ tools
const TOOLS = [
  { id: 'select', label: T('leveledit.rt.select', 'Select'), key: 'V', icon: '↖', hint: T('leveledit.rt.click_an_object_to', 'Click an object to select it, drag to move it. Delete removes it, arrow keys nudge by one cell. Right click deletes under the cursor in any tool.') },
  { id: 'pan', label: T('leveledit.rt.pan', 'Pan'), key: 'H', icon: '✥', hint: T('leveledit.rt.drag_to_move_the', 'Drag to move the view. Middle mouse button or Space + drag does the same in every tool. Mouse wheel zooms.') },
  { id: 'brush', label: T('leveledit.rt.floor', 'Floor'), key: 'B', icon: '▦', hint: T('leveledit.rt.paint_floor_cells_by', 'Paint floor cells by dragging. Hold Shift to erase instead. Every stroke becomes merged rooms.') },
  { id: 'erase', label: T('leveledit.rt.wall', 'Wall'), key: 'E', icon: '▧', hint: T('leveledit.rt.remove_floor_by_dragging', 'Remove floor by dragging: the generator puts a wall on every floor edge, so removing floor makes walls. Corridors and lanes that are cut become rooms.') },
  { id: 'room', label: T('leveledit.rt.room', 'Room'), key: 'R', icon: '▭', hint: T('leveledit.rt.drag_a_rectangle_snaps', 'Drag a rectangle (snaps to the grid). Each room is one entry of rooms[].') },
  { id: 'corridor', label: T('leveledit.rt.corridor', 'Corridor'), key: 'C', icon: '═', hint: T('leveledit.rt.drag_from_one_point', 'Drag from one point to another: a straight corridor of the chosen width.') },
  { id: 'lane', label: T('leveledit.rt.lane', 'Lane'), key: 'L', icon: '〰', hint: T('leveledit.rt.click_the_points_of', 'Click the points of an enemy lane. Enter or double click finishes, Backspace removes the last point, Esc cancels. A lane is walkable floor and also places flight nodes.') },
  { id: 'spawn', label: T('leveledit.rt.tool_spawn', 'Spawn'), key: 'S', icon: '☠', hint: T('leveledit.rt.click_to_add_an', 'Click to add an enemy spawn point (stock spawners are assigned to your points in turn). Drag an existing one to move it.') },
  { id: 'start', label: T('replay.player', 'Player'), key: 'P', icon: '☺', hint: T('leveledit.rt.click_to_place_the', 'Click to place the hero start. Use the Selected tab or [ and ] to turn it.') },
  { id: 'crystal', label: T('leveledit.rt.crystal', 'Crystal'), key: 'Y', icon: '◆', hint: T('leveledit.rt.click_to_place_the_2', 'Click to place the crystal core (enemies walk to it).') },
  { id: 'forge', label: T('leveledit.rt.forge', 'Forge'), key: 'G', icon: '⚒', hint: T('leveledit.rt.click_to_place_the_3', 'Click to place the forge (optional; default: next to the crystal).') },
  { id: 'chest', label: T('leveledit.rt.chest', 'Chest'), key: 'T', icon: '▣', hint: T('leveledit.rt.click_to_place_the_4', 'Click to place the treasure chest (optional; default: next to the crystal).') },
  { id: 'prop', label: T('leveledit.rt.prop', 'Prop'), key: 'O', icon: '✚', hint: T('leveledit.rt.click_to_place_the_5', 'Click to place the prop chosen in the kit list. [ and ] turn it before placing. Props are decoration and cover: enemies are not routed around them, use Wall for that.') },
];
const toolById = id => TOOLS.find(t => t.id === id) || TOOLS[0];
const ENTITY = { start: 'playerStart', crystal: 'crystal', forge: 'forge', chest: 'chest' };
const ENTITY_LABEL = { start: T('leveledit.rt.player_start', 'Player start'), crystal: T('leveledit.rt.crystal', 'Crystal'), forge: T('leveledit.rt.forge', 'Forge'), chest: T('leveledit.rt.treasure_chest', 'Treasure chest'), spawn: T('leveledit.rt.enemy_spawn', 'Enemy spawn'), prop: T('leveledit.rt.prop', 'Prop'), room: T('leveledit.rt.room', 'Room'), corridor: T('leveledit.rt.corridor', 'Corridor'), lane: T('leveledit.rt.lane', 'Lane') };
const MAT_COLOR = { floor: '#4b5170', wood: '#7b5b3a', plain: '#666a72' };
const matColor = m => MAT_COLOR[m] || '#5a6078';

// ------------------------------------------------------------------ geometry helpers
const cs = () => L.cellSize || 128;
const toScreen = (x, y) => { const cv = $('#cv'); return [(x - view.cx) * view.k + cv.clientWidth / 2, cv.clientHeight / 2 - (y - view.cy) * view.k]; };
const toWorld = (sx, sy) => { const cv = $('#cv'); return [(sx - cv.clientWidth / 2) / view.k + view.cx, view.cy - (sy - cv.clientHeight / 2) / view.k]; };
function snapPt(x, y, force) {
  const S_ = cs(), m = force || opts.snap;
  if (m === 'free') return [Math.round(x), Math.round(y)];
  if (m === 'half') return [Math.round(x / (S_ / 2)) * (S_ / 2), Math.round(y / (S_ / 2)) * (S_ / 2)];
  if (m === '16') return [Math.round(x / 16) * 16, Math.round(y / 16) * 16];
  if (m === 'corner') return [Math.round(x / S_) * S_, Math.round(y / S_) * S_];
  return [(Math.floor(x / S_) + 0.5) * S_, (Math.floor(y / S_) + 0.5) * S_];
}
const cellOfPt = (x, y) => [Math.floor(x / cs()), Math.floor(y / cs())];
const kcell = (i, j) => i + ',' + j;
const entPos = o => (o && Array.isArray(o.pos) ? o.pos : null);
const floorZAt = (x, y) => { const c = A.cells.get(kcell(...cellOfPt(x, y))); return c ? c.z : L.floorZ || 0; };
const propSize = p => {
  const m = kit.pieces.find(k => k.path === p.mesh) || kit.custom.find(k => k.path === p.mesh);
  const base = m && m.size ? Math.max(m.size[0], m.size[1]) : 256;
  return base * (typeof p.scale === 'number' ? p.scale : 1);
};

// ------------------------------------------------------------------ undo / dirty / refresh
const snapshot = () => JSON.stringify(L);
function setDirty(v) { dirty = v; setStatus(); }
function setStatus() {
  const st = $('#status');
  if (!S) { st.textContent = T('builds.rt.loading', 'Loading…'); return; }
  st.textContent = (loadedName ? loadedName : T('leveledit.rt.unsaved_level', 'unsaved level')) + (dirty ? T('leveledit.rt.changed_suffix', ' · changed') : '') + (S.gameRunning ? T('leveledit.rt.game_running', ' · game running') : '');
  st.className = 'pill' + (dirty ? ' dirty' : '') + (S.gameRunning ? ' live' : '');
  $('#undo').disabled = !undoStack.length; $('#redo').disabled = !redoStack.length;
  $('#buildBtn').disabled = !A.ok;
  $('#buildBtn').title = A.ok ? T('leveledit.generate_the_map_package', 'Generate the map package into data\\maps-out (the game folder is not touched)') : T('leveledit.rt.fix_the_problems_on', 'Fix the problems on the Check tab first');
}
// run fn on L; one undo step when something changed
function mutate(fn, opt = {}) {
  const before = snapshot();
  fn(L);
  const after = snapshot();
  if (before === after) return false;
  pushUndo(before); changed(opt);
  return true;
}
function pushUndo(s) { undoStack.push(s); if (undoStack.length > 300) undoStack.shift(); redoStack.length = 0; }
function changed(opt = {}) {
  setDirty(true);
  store.set('draft', { level: L, name: loadedName });
  recompute();
  if (!opt.keepTab) renderTab();
}
function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); L = JSON.parse(undoStack.pop()); fixSel(); changed(); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); L = JSON.parse(redoStack.pop()); fixSel(); changed(); }
function fixSel() { if (sel && !objOf(sel)) sel = null; }
let srvTimer = null;
function recompute() {
  A = LC.analyze(L);
  owner = new Map();
  for (const [arr, kind] of [['rooms', 'room'], ['corridors', 'corridor'], ['lanes', 'lane']]) (L[arr] || []).forEach((s, idx) => { for (const c of (LC.shapeCells(L, kind, s || {}) || [])) owner.set(kcell(c.i, c.j), { kind, idx }); });
  dirtyDraw = true; setStatus(); updateBar(); updateTabBadges();
  clearTimeout(srvTimer);
  srvTimer = setTimeout(async () => {
    try { srv = await api('/api/leveledit/check', { level: L }); } catch { srv = null; }
    updateBar(); updateTabBadges(); if (tab === 'check') renderTab();
  }, 450);
}
function updateBar() {
  $('#bCells').textContent = T('leveledit.rt.cells_cells_v1_of', '{cells} cells ({v1}% of budget)', { cells: A.info.cells, v1: Math.round(A.info.budget * 100) });
  const v = $('#bValid');
  const e = A.errors.length, w = A.warnings.length;
  v.textContent = e ? T('leveledit.rt.n_problems', '{n, plural, one {# problem} other {# problems}}', { n: e }) : w ? T('leveledit.rt.valid_warnings', 'valid, {n, plural, one {# warning} other {# warnings}}', { n: w }) : T('leveledit.rt.valid', 'valid');
  v.className = e ? 'bad' : 'good';
  $('#bZ').textContent = Math.round(view.k * 100) + '%';
}
function updateTabBadges() {
  const b = document.querySelector('#leTabs [data-tab="check"]'); if (!b) return;
  const old = b.querySelector('.n'); if (old) old.remove();
  const e = A.errors.length, w = A.warnings.length;
  if (e || w) b.append(el('span', { className: 'n' + (e ? '' : ' w'), textContent: String(e || w) }));
}

// ------------------------------------------------------------------ objects (selection)
function objOf(s) {
  if (!s) return null;
  if (s.kind === 'room') return (L.rooms || [])[s.idx];
  if (s.kind === 'corridor') return (L.corridors || [])[s.idx];
  if (s.kind === 'lane') return (L.lanes || [])[s.idx];
  if (s.kind === 'spawn') return (L.spawns || [])[s.idx];
  if (s.kind === 'prop') return (L.props || [])[s.idx];
  return L[ENTITY[s.kind]];
}
function removeObj(s) {
  if (s.kind === 'room') L.rooms.splice(s.idx, 1);
  else if (s.kind === 'corridor') L.corridors.splice(s.idx, 1);
  else if (s.kind === 'lane') L.lanes.splice(s.idx, 1);
  else if (s.kind === 'spawn') L.spawns.splice(s.idx, 1);
  else if (s.kind === 'prop') L.props.splice(s.idx, 1);
  else if (s.kind === 'forge' || s.kind === 'chest') delete L[ENTITY[s.kind]];
  else return false;   // the hero start and the crystal are required: they can be moved, not deleted
  return true;
}
function deleteSel() {
  if (!sel) return;
  if (sel.kind === 'start' || sel.kind === 'crystal') { toast(T('leveledit.rt.is_required_move_it', '{kind} is required: move it instead', { kind: ENTITY_LABEL[sel.kind] }), true); return; }
  const s = sel; sel = null;
  mutate(() => removeObj(s));
}
function center(o, kind) {
  if (kind === 'room') return o.center;
  if (kind === 'corridor' || kind === 'lane') { const pts = o.path || [o.from, o.to]; return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length]; }
  return o.pos;
}
function translate(s, dx, dy) {
  const o = objOf(s); if (!o) return;
  if (s.kind === 'room') o.center = [o.center[0] + dx, o.center[1] + dy];
  else if (s.kind === 'corridor' || s.kind === 'lane') {
    for (const k of ['from', 'to']) if (o[k]) o[k] = [o[k][0] + dx, o[k][1] + dy];
    if (o.path) o.path = o.path.map(p => [p[0] + dx, p[1] + dy]);
  } else if (o.pos) o.pos = [o.pos[0] + dx, o.pos[1] + dy];
}
function pick(wx, wy, onlyKinds) {
  const tol = Math.max(14 / view.k, 24), ok = k => !onlyKinds || onlyKinds.includes(k);
  let best = null, bd = 1e18;
  const consider = (kind, idx, x, y, r) => { if (!ok(kind)) return; const d = Math.hypot(wx - x, wy - y); if (d <= r && d < bd) { bd = d; best = { kind, idx }; } };
  for (const k of ['start', 'crystal', 'forge', 'chest']) { const p = entPos(L[ENTITY[k]]); if (p) consider(k, 0, p[0], p[1], tol); }
  (L.spawns || []).forEach((s, i) => { const p = entPos(s); if (p) consider('spawn', i, p[0], p[1], tol); });
  if (best) return best;
  (L.props || []).forEach((p, i) => { const q = entPos(p); if (q) consider('prop', i, q[0], q[1], Math.max(tol, propSize(p) / 2)); });
  if (best) return best;
  const o = owner.get(kcell(...cellOfPt(wx, wy)));
  return o && ok(o.kind) ? o : null;
}

// ------------------------------------------------------------------ canvas drawing
const cv = $('#cv'), ctx = cv.getContext('2d');
function resize() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  dirtyDraw = true;
}
const polyPath = (pts) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); };
function draw() {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0a0b0f'; ctx.fillRect(0, 0, W, H);
  const S_ = cs(), k = view.k, px = S_ * k;
  const [wx0, wy1] = toWorld(0, 0), [wx1, wy0] = toWorld(W, H);
  const i0 = Math.floor(wx0 / S_) - 1, i1 = Math.ceil(wx1 / S_) + 1, j0 = Math.floor(wy0 / S_) - 1, j1 = Math.ceil(wy1 / S_) + 1;
  // grid
  if (view.grid && px >= 5) {
    ctx.lineWidth = 1;
    for (let i = i0; i <= i1; i++) { const [x] = toScreen(i * S_, 0); ctx.strokeStyle = i % 8 === 0 ? '#2a2f40' : '#161923'; ctx.beginPath(); ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); ctx.stroke(); }
    for (let j = j0; j <= j1; j++) { const [, y] = toScreen(0, j * S_); ctx.strokeStyle = j % 8 === 0 ? '#2a2f40' : '#161923'; ctx.beginPath(); ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); ctx.stroke(); }
  }
  // origin cross
  { const [ox, oy] = toScreen(0, 0); ctx.strokeStyle = '#3b4160'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ox - 8, oy); ctx.lineTo(ox + 8, oy); ctx.moveTo(ox, oy - 8); ctx.lineTo(ox, oy + 8); ctx.stroke(); }
  // floor cells
  const light = view.light ? L.lighting : 'dynamic';
  const unreach = new Set(A.info.islands);
  const baseZ = L.floorZ || 0;
  for (const [key, c] of A.cells) {
    const [i, j] = LC.unkey(key);
    if (i < i0 || i > i1 || j < j0 || j > j1) continue;
    const [x, y] = toScreen(i * S_, (j + 1) * S_);
    let col = matColor(c.mat);
    if (light === 'unlit') col = '#a9cf9f'; else if (light === 'baked') col = '#15171d';
    ctx.fillStyle = col; ctx.fillRect(x, y, px + .6, px + .6);
    if (c.z !== baseZ && light !== 'baked') { ctx.fillStyle = c.z > baseZ ? '#ffffff22' : '#00000044'; ctx.fillRect(x, y, px + .6, px + .6); }
    if (view.islands && unreach.has(key)) { ctx.fillStyle = '#ff4d4d55'; ctx.fillRect(x, y, px + .6, px + .6); if (px > 8) { ctx.strokeStyle = '#ff4d4d88'; ctx.beginPath(); ctx.moveTo(x, y + px); ctx.lineTo(x + px, y); ctx.stroke(); } }
  }
  if (light === 'dynamic' && A.cells.size) { // a soft light gradient so the preview reads as lit
    const b = A.info.bounds; if (b) { const [cx, cy] = toScreen((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2); const r = Math.max(b.maxx - b.minx, b.maxy - b.miny) * k * 0.7; const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(r, 20)); g.addColorStop(0, '#ffffff14'); g.addColorStop(1, '#00000033'); ctx.fillStyle = g; ctx.save(); ctx.beginPath(); for (const [key] of A.cells) { const [i, j] = LC.unkey(key); if (i < i0 || i > i1 || j < j0 || j > j1) continue; const [x, y] = toScreen(i * S_, (j + 1) * S_); ctx.rect(x, y, px + .6, px + .6); } ctx.clip(); ctx.fillRect(0, 0, W, H); ctx.restore(); }
  }
  // walls on every floor edge
  ctx.strokeStyle = light === 'unlit' ? '#4a6a45' : '#cfd3e6'; ctx.lineWidth = Math.max(1.5, Math.min(4, px * 0.14)); ctx.lineCap = 'butt';
  ctx.beginPath();
  for (const [key] of A.cells) {
    const [i, j] = LC.unkey(key);
    if (i < i0 || i > i1 || j < j0 || j > j1) continue;
    const [x, y] = toScreen(i * S_, (j + 1) * S_);
    if (!A.cells.has(kcell(i - 1, j))) { ctx.moveTo(x, y); ctx.lineTo(x, y + px); }
    if (!A.cells.has(kcell(i + 1, j))) { ctx.moveTo(x + px, y); ctx.lineTo(x + px, y + px); }
    if (!A.cells.has(kcell(i, j + 1))) { ctx.moveTo(x, y); ctx.lineTo(x + px, y); }
    if (!A.cells.has(kcell(i, j - 1))) { ctx.moveTo(x, y + px); ctx.lineTo(x + px, y + px); }
  }
  ctx.stroke();
  // shape outlines for the selection, lane and corridor centre lines
  ctx.lineWidth = 1.5;
  (L.lanes || []).forEach((l, i) => { if (!Array.isArray(l.path) || l.path.length < 2) return; ctx.strokeStyle = sel && sel.kind === 'lane' && sel.idx === i ? '#ffd27a' : '#e8b45599'; ctx.setLineDash([6, 4]); polyPath(l.path); ctx.stroke(); ctx.setLineDash([]); l.path.forEach(p => { const [x, y] = toScreen(p[0], p[1]); ctx.fillStyle = '#e8b455'; ctx.fillRect(x - 3, y - 3, 6, 6); }); });
  (L.corridors || []).forEach((c, i) => { const pts = c.path || (c.from && c.to ? [c.from, c.to] : null); if (!pts) return; ctx.strokeStyle = sel && sel.kind === 'corridor' && sel.idx === i ? '#ffd27a' : '#62b0ff88'; ctx.setLineDash([2, 4]); polyPath(pts); ctx.stroke(); ctx.setLineDash([]); });
  if (sel && ['room', 'corridor', 'lane'].includes(sel.kind)) {
    const cells = LC.shapeCells(L, sel.kind, objOf(sel) || {}) || [];
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2;
    for (const c of cells) { const [x, y] = toScreen(c.i * S_, (c.j + 1) * S_); ctx.strokeRect(x + 1, y + 1, px - 2, px - 2); }
  }
  // spawn -> crystal paths
  if (view.paths) for (const p of A.info.paths) {
    if (!p.ok || p.path.length < 2) continue;
    ctx.strokeStyle = '#ff9d4acc'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); polyPath(p.path); ctx.stroke(); ctx.setLineDash([]);
  }
  // props
  (L.props || []).forEach((p, i) => {
    const q = entPos(p); if (!q) return;
    const sz = propSize(p) * k, [x, y] = toScreen(q[0], q[1]);
    const half = Math.max(5, sz / 2);
    ctx.save(); ctx.translate(x, y); ctx.rotate(-((p.yaw || 0) * Math.PI) / 180);
    ctx.fillStyle = (p.mesh === 'cube' || p.mesh === 'block') ? matColor(p.material || 'wood') : '#8f7fd6'; ctx.globalAlpha = .9;
    ctx.fillRect(-half, -half, half * 2, half * 2); ctx.globalAlpha = 1;
    ctx.strokeStyle = sel && sel.kind === 'prop' && sel.idx === i ? '#ffd27a' : '#0008'; ctx.lineWidth = sel && sel.kind === 'prop' && sel.idx === i ? 2.5 : 1.2;
    if (p.collide === false) ctx.setLineDash([3, 3]);
    ctx.strokeRect(-half, -half, half * 2, half * 2); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(half, 0); ctx.strokeStyle = '#fff9'; ctx.stroke();
    ctx.restore();
    if (view.labels && k > 0.12) { ctx.fillStyle = '#c9c4ea'; ctx.font = '10px Segoe UI'; ctx.fillText(String(p.mesh).split('.').pop().slice(0, 18), x + half + 3, y + 3); }
  });
  // entities
  const marker = (kind, pos, label, color, shape, yaw) => {
    if (!pos) return;
    const [x, y] = toScreen(pos[0], pos[1]);
    const r = Math.max(11, 44 * k), isSel = sel && sel.kind === kind;
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = color; ctx.strokeStyle = isSel ? '#ffd27a' : '#000b'; ctx.lineWidth = isSel ? 3 : 1.5;
    ctx.beginPath();
    if (shape === 'circle') ctx.arc(0, 0, r, 0, 7);
    else if (shape === 'diamond') { ctx.moveTo(0, -r * 1.2); ctx.lineTo(r, 0); ctx.lineTo(0, r * 1.2); ctx.lineTo(-r, 0); ctx.closePath(); }
    else if (shape === 'square') ctx.rect(-r * .85, -r * .85, r * 1.7, r * 1.7);
    else { ctx.arc(0, 0, r, 0, 7); }
    ctx.fill(); ctx.stroke();
    if (shape === 'player') { ctx.rotate(-((yaw || 0) * Math.PI) / 180); ctx.beginPath(); ctx.moveTo(r + 8, 0); ctx.lineTo(r - 2, -6); ctx.lineTo(r - 2, 6); ctx.closePath(); ctx.fillStyle = '#d6ffe0'; ctx.fill(); }
    ctx.restore();
    ctx.fillStyle = '#0b0c11'; ctx.font = 'bold 11px Segoe UI'; ctx.textAlign = 'center'; ctx.fillText(label, x, y + 4); ctx.textAlign = 'left';
  };
  (L.spawns || []).forEach((s, i) => { const bad = A.info.paths.find(p => p.spawn === i && !p.ok); if (entPos(s)) { marker('spawn', s.pos, 'S' + (i + 1), bad ? '#ff2d2d' : '#ff7b7b', 'circle'); if (sel && sel.kind === 'spawn' && sel.idx === i) marker('spawn', s.pos, 'S' + (i + 1), '#ff7b7b', 'circle'); } });
  marker('forge', entPos(L.forge), 'F', '#f0a04b', 'square'); marker('chest', entPos(L.chest), 'C', '#e8d27a', 'square');
  marker('crystal', entPos(L.crystal), '', '#62d2ff', 'diamond'); marker('start', entPos(L.playerStart), 'P', '#6fd58a', 'player', L.playerStart && L.playerStart.yaw);
  // selected spawn highlight ring
  if (sel && sel.kind === 'spawn') { const p = entPos(objOf(sel)); if (p) { const [x, y] = toScreen(p[0], p[1]); ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, Math.max(11, 44 * k) + 3, 0, 7); ctx.stroke(); } }
  // issue markers
  for (const it of A.issues) if (it.at) { const [x, y] = toScreen(it.at[0], it.at[1]); ctx.strokeStyle = it.sev === 'error' ? '#ff4d4d' : '#e8b455'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, Math.max(18, 56 * k), 0, 7); ctx.stroke(); }
  drawGhost();
  // scale bar
  { const len = 1024 * k; ctx.strokeStyle = '#8d91a3'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(14, H - 16); ctx.lineTo(14 + len, H - 16); ctx.stroke(); ctx.fillStyle = '#8d91a3'; ctx.font = '10px Segoe UI'; ctx.fillText('1024 units (' + (1024 / S_) + ' cells)', 14, H - 22); }
  ctx.fillStyle = '#8d91a3'; ctx.font = 'bold 11px Segoe UI'; ctx.fillText('N', W - 20, 24); ctx.beginPath(); ctx.moveTo(W - 16, 28); ctx.lineTo(W - 16, 44); ctx.strokeStyle = '#8d91a3'; ctx.stroke();
}
function cellRectPx(i0, j0, i1, j1) { const S_ = cs(), [x0, y0] = toScreen(Math.min(i0, i1) * S_, (Math.max(j0, j1) + 1) * S_), [x1, y1] = toScreen((Math.max(i0, i1) + 1) * S_, Math.min(j0, j1) * S_); return [x0, y0, x1 - x0, y1 - y0]; }
function drawGhost() {
  if (!cur) return;
  const S_ = cs(), px = S_ * view.k;
  ctx.save();
  if (tool === 'brush' || tool === 'erase') {
    const erase = tool === 'erase' || (draft && draft.erase);
    const keys = draft && draft.keys ? draft.keys : null;
    ctx.fillStyle = erase ? '#ff4d4d55' : '#6fd58a55'; ctx.strokeStyle = erase ? '#ff4d4d' : '#6fd58a';
    if (keys) for (const k of keys) { const [i, j] = LC.unkey(k); const [r0, r1, r2, r3] = cellRectPx(i, j, i, j); ctx.fillRect(r0, r1, r2, r3); }
    const [ci, cj] = cellOfPt(cur[0], cur[1]), b = opts.brush, o = Math.floor((b - 1) / 2);
    const [r0, r1, r2, r3] = cellRectPx(ci - o, cj - o, ci - o + b - 1, cj - o + b - 1); ctx.lineWidth = 1.5; ctx.strokeRect(r0, r1, r2, r3);
  } else if ((tool === 'room') && draft) {
    const [i0, j0] = draft.a, [i1, j1] = cellOfPt(cur[0], cur[1]), r = cellRectPx(i0, j0, i1, j1);
    ctx.fillStyle = '#e8b45544'; ctx.strokeStyle = '#e8b455'; ctx.lineWidth = 2; ctx.fillRect(...r); ctx.strokeRect(...r);
    const w = Math.abs(i1 - i0) + 1, h = Math.abs(j1 - j0) + 1; ctx.fillStyle = '#fff'; ctx.font = '11px Segoe UI'; ctx.fillText(`${w} x ${h} cells (${w * S_} x ${h * S_})`, r[0] + 4, r[1] + 14);
  } else if (tool === 'corridor' && draft) {
    const b = snapPt(cur[0], cur[1], 'center'), a = draft.a, wv = opts.widthCells * S_;
    const [x0, y0] = toScreen(a[0], a[1]), [x1, y1] = toScreen(b[0], b[1]);
    ctx.strokeStyle = '#62b0ff88'; ctx.lineWidth = wv * view.k; ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.strokeStyle = '#62b0ff'; ctx.lineWidth = 1.5; ctx.stroke();
  } else if (tool === 'lane' && draft) {
    const pts = [...draft.pts, snapPt(cur[0], cur[1], 'center')], wv = opts.widthCells * S_;
    ctx.strokeStyle = '#e8b45544'; ctx.lineWidth = wv * view.k; ctx.lineJoin = 'round'; polyPath(pts); ctx.stroke();
    ctx.strokeStyle = '#e8b455'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); polyPath(pts); ctx.stroke(); ctx.setLineDash([]);
    draft.pts.forEach(p => { const [x, y] = toScreen(p[0], p[1]); ctx.fillStyle = '#e8b455'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); });
  } else if (['spawn', 'start', 'crystal', 'forge', 'chest', 'prop'].includes(tool)) {
    const p = snapPt(cur[0], cur[1]), [x, y] = toScreen(p[0], p[1]);
    ctx.globalAlpha = .6; ctx.fillStyle = tool === 'prop' ? '#8f7fd6' : '#fff'; ctx.strokeStyle = '#fff';
    const r = tool === 'prop' ? Math.max(5, propSize({ mesh: opts.prop, scale: opts.scale }) * view.k / 2) : Math.max(11, 44 * view.k);
    if (tool === 'prop') { ctx.translate(x, y); ctx.rotate(-opts.yaw * Math.PI / 180); ctx.fillRect(-r, -r, 2 * r, 2 * r); } else { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); }
  }
  ctx.restore();
}
function frame() { if (dirtyDraw) { dirtyDraw = false; try { draw(); } catch (e) { console.error(e); } } requestAnimationFrame(frame); }

// ------------------------------------------------------------------ view
function fit() {
  const pts = [];
  if (A.info.bounds) { const b = A.info.bounds; pts.push([b.minx, b.miny], [b.maxx, b.maxy]); }
  for (const k of ['playerStart', 'crystal', 'forge', 'chest']) if (entPos(L[k])) pts.push(L[k].pos);
  (L.spawns || []).forEach(s => entPos(s) && pts.push(s.pos));
  if (!pts.length) { view.cx = 0; view.cy = 0; view.k = 0.25; dirtyDraw = true; return; }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  view.cx = (x0 + x1) / 2; view.cy = (y0 + y1) / 2;
  view.k = Math.min(4, Math.max(0.02, Math.min((cv.clientWidth - 80) / Math.max(256, x1 - x0), (cv.clientHeight - 90) / Math.max(256, y1 - y0))));
  saveView(); dirtyDraw = true; updateBar();
}
function zoomAt(f, sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  view.k = Math.min(4, Math.max(0.01, view.k * f));
  const [nx, ny] = toWorld(sx, sy);
  view.cx += wx - nx; view.cy += wy - ny;
  saveView(); dirtyDraw = true; updateBar();
}
const saveView = () => store.set('view', view);
function focusAt(p) { if (!p) return; view.cx = p[0]; view.cy = p[1]; dirtyDraw = true; saveView(); }

// ------------------------------------------------------------------ pointer interaction
function evPos(e) { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function brushCells(wx, wy) {
  const [ci, cj] = cellOfPt(wx, wy), b = opts.brush, o = Math.floor((b - 1) / 2), out = [];
  for (let j = cj - o; j < cj - o + b; j++) for (let i = ci - o; i < ci - o + b; i++) out.push(kcell(i, j));
  return out;
}
const zOpt = () => (opts.zOn ? opts.z : undefined);
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('pointerdown', e => {
  cv.focus(); cv.setPointerCapture(e.pointerId);
  const [sx, sy] = evPos(e), [wx, wy] = toWorld(sx, sy);
  if (e.button === 1 || (e.button === 0 && (spaceDown || tool === 'pan'))) { draft = { pan: true, sx, sy, cx: view.cx, cy: view.cy }; cv.style.cursor = 'grabbing'; return; }
  if (e.button === 2) {
    const hit = pick(wx, wy);
    if (tool === 'lane' && draft) { finishLane(); return; }
    if (hit && !['start', 'crystal'].includes(hit.kind)) { sel = null; mutate(() => removeObj(hit)); }
    else if (hit) toast(T('leveledit.rt.is_required_and_cannot', '{kind} is required and cannot be deleted', { kind: ENTITY_LABEL[hit.kind] }), true);
    return;
  }
  if (e.button !== 0) return;
  const snap = snapPt(wx, wy);
  if (tool === 'select') {
    const hit = pick(wx, wy);
    sel = hit; renderTab(true); dirtyDraw = true;
    if (hit) draft = { move: true, hit, before: snapshot(), last: [wx, wy], moved: false };
    return;
  }
  if (tool === 'brush' || tool === 'erase') { draft = { keys: new Set(brushCells(wx, wy)), erase: tool === 'erase' || e.shiftKey }; dirtyDraw = true; return; }
  if (tool === 'room') { draft = { a: cellOfPt(wx, wy) }; return; }
  if (tool === 'corridor') { draft = { a: snapPt(wx, wy, 'center') }; return; }
  if (tool === 'lane') {
    if (!draft) draft = { pts: [] };
    const p = snapPt(wx, wy, 'center'), last = draft.pts[draft.pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) draft.pts.push(p);
    if (e.detail >= 2) finishLane();
    dirtyDraw = true; return;
  }
  if (['spawn', 'start', 'crystal', 'forge', 'chest'].includes(tool)) {
    const hit = pick(wx, wy, [tool]);
    if (hit) { sel = hit; draft = { move: true, hit, before: snapshot(), last: [wx, wy], moved: false }; renderTab(true); dirtyDraw = true; return; }
    mutate(() => placeEntity(tool, snap));
    return;
  }
  if (tool === 'prop') {
    const hit = pick(wx, wy, ['prop']);
    if (hit) { sel = hit; draft = { move: true, hit, before: snapshot(), last: [wx, wy], moved: false }; renderTab(true); dirtyDraw = true; return; }
    mutate(() => { L.props = L.props || []; L.props.push(newProp(snap)); sel = { kind: 'prop', idx: L.props.length - 1 }; });
  }
});
function newProp(p) {
  const o = { mesh: opts.prop, pos: [p[0], p[1]], yaw: opts.yaw, scale: opts.scale };
  if ((opts.prop === 'cube' || opts.prop === 'block') && opts.propMat) o.material = opts.propMat;
  if (!opts.collide) o.collide = false;
  return o;
}
function placeEntity(t, p) {
  if (t === 'spawn') { L.spawns = L.spawns || []; L.spawns.push({ pos: [p[0], p[1]] }); sel = { kind: 'spawn', idx: L.spawns.length - 1 }; return; }
  const key = ENTITY[t], old = L[key];
  L[key] = Object.assign({}, old || {}, { pos: [p[0], p[1]] });
  if (t === 'start' && L[key].yaw === undefined) L[key].yaw = 0;
  sel = { kind: t, idx: 0 };
}
function finishLane() {
  if (!draft || !draft.pts) return;
  const pts = draft.pts; draft = null; dirtyDraw = true;
  if (pts.length < 2) { toast(T('leveledit.rt.a_lane_needs_at', 'A lane needs at least two points')); return; }
  mutate(() => {
    L.lanes = L.lanes || [];
    const lane = { id: 'lane' + (L.lanes.length + 1), path: pts, width: opts.widthCells * cs() };
    if (zOpt() !== undefined) lane.z = zOpt(); if (opts.material !== 'floor') lane.material = opts.material;
    L.lanes.push(lane); sel = { kind: 'lane', idx: L.lanes.length - 1 };
  });
}
cv.addEventListener('pointermove', e => {
  const [sx, sy] = evPos(e), [wx, wy] = toWorld(sx, sy);
  cur = [wx, wy];
  $('#bX').textContent = Math.round(wx); $('#bY').textContent = Math.round(wy);
  const [ci, cj] = cellOfPt(wx, wy), c = A.cells.get(kcell(ci, cj));
  $('#bC').textContent = `${ci},${cj}` + (c ? ` z${c.z} ${c.mat}` : ' void');
  dirtyDraw = true;
  if (!draft) return;
  if (draft.pan) { view.cx = draft.cx - (sx - draft.sx) / view.k; view.cy = draft.cy + (sy - draft.sy) / view.k; return; }
  if (draft.keys) { for (const k of brushCells(wx, wy)) draft.keys.add(k); return; }
  if (draft.move) {
    const o = objOf(draft.hit); if (!o) return;
    const s = draft.hit; let dx, dy;
    if (['room', 'corridor', 'lane'].includes(s.kind)) { const S_ = cs(); dx = Math.round((wx - draft.last[0]) / S_) * S_; dy = Math.round((wy - draft.last[1]) / S_) * S_; if (!dx && !dy) return; draft.last = [draft.last[0] + dx, draft.last[1] + dy]; }
    else { const p = snapPt(wx, wy); const q = o.pos; dx = p[0] - q[0]; dy = p[1] - q[1]; if (!dx && !dy) return; }
    translate(s, dx, dy); draft.moved = true; recompute();
  }
});
cv.addEventListener('pointerup', e => {
  try { cv.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  cv.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
  const d = draft; if (!d) return;
  const [sx, sy] = evPos(e), [wx, wy] = toWorld(sx, sy);
  if (d.pan) { draft = null; saveView(); return; }
  if (d.move) { draft = null; if (d.moved) { pushUndo(d.before); changed(); } return; }
  if (d.keys) {
    draft = null;
    const keys = d.keys;
    const r = mutate(() => {
      if (d.erase) { const x = LC.eraseCells(L, keys); if (x.converted) toast(T('leveledit.rt.converted_corridor_lane_shape', '{converted, plural, one {# corridor/lane shape became a room} other {# corridor/lane shapes became rooms}}', { converted: x.converted })); sel = null; }
      else { const x = LC.paintCells(L, keys, { z: zOpt(), material: opts.material }); if (x.skippedHeight) toast(T('leveledit.rt.skippedheight_cell_s_skipped', '{skippedHeight, plural, one {# cell skipped} other {# cells skipped}}: floor of a different height is already there', { skippedHeight: x.skippedHeight }), true); }
    });
    if (!r) dirtyDraw = true;
    return;
  }
  if (tool === 'room' && d.a) {
    draft = null;
    const [i1, j1] = cellOfPt(wx, wy), i0 = Math.min(d.a[0], i1), j0 = Math.min(d.a[1], j1), w = Math.abs(i1 - d.a[0]) + 1, h = Math.abs(j1 - d.a[1]) + 1, S_ = cs();
    mutate(() => {
      L.rooms = L.rooms || [];
      const r = { center: [(2 * i0 + w) * S_ / 2, (2 * j0 + h) * S_ / 2], size: [w * S_, h * S_] };
      if (zOpt() !== undefined) r.z = zOpt(); if (opts.material !== 'floor') r.material = opts.material;
      L.rooms.push(r); sel = { kind: 'room', idx: L.rooms.length - 1 };
    });
    return;
  }
  if (tool === 'corridor' && d.a) {
    draft = null;
    const b = snapPt(wx, wy, 'center');
    if (Math.hypot(b[0] - d.a[0], b[1] - d.a[1]) < 1) { dirtyDraw = true; return; }
    mutate(() => {
      L.corridors = L.corridors || [];
      const c = { from: d.a, to: b, width: opts.widthCells * cs() };
      if (zOpt() !== undefined) c.z = zOpt(); if (opts.material !== 'floor') c.material = opts.material;
      L.corridors.push(c); sel = { kind: 'corridor', idx: L.corridors.length - 1 };
    });
  }
});
cv.addEventListener('pointerleave', () => { cur = null; dirtyDraw = true; });
cv.addEventListener('dblclick', () => { if (tool === 'lane' && draft) finishLane(); });
cv.addEventListener('wheel', e => { e.preventDefault(); const [sx, sy] = evPos(e); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, sx, sy); }, { passive: false });
window.addEventListener('keyup', e => { if (e.code === 'Space') { spaceDown = false; cv.style.cursor = tool === 'pan' ? 'grab' : 'crosshair'; } });
window.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
  if ((e.ctrlKey || e.metaKey) && !typing) {
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (k === 'y') { e.preventDefault(); redo(); return; }
    if (k === 's') { e.preventDefault(); saveLevel(); return; }
    return;
  }
  if (typing) return;
  if (e.code === 'Space') { spaceDown = true; cv.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.key === 'Escape') { draft = null; sel = null; renderTab(true); dirtyDraw = true; return; }
  if (e.key === 'Enter' && tool === 'lane') { finishLane(); return; }
  if (e.key === 'Backspace' && tool === 'lane' && draft) { draft.pts.pop(); if (!draft.pts.length) draft = null; dirtyDraw = true; e.preventDefault(); return; }
  if (e.key === 'Delete' || (e.key === 'Backspace' && tool !== 'lane')) { deleteSel(); e.preventDefault(); return; }
  if (e.key === '+' || e.key === '=') { zoomAt(1.25, cv.clientWidth / 2, cv.clientHeight / 2); return; }
  if (e.key === '-') { zoomAt(1 / 1.25, cv.clientWidth / 2, cv.clientHeight / 2); return; }
  if (e.key === '0') { fit(); return; }
  if (e.key.startsWith('Arrow') && sel) {
    const S_ = cs(), st = e.shiftKey ? S_ / 4 : S_, d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key];
    e.preventDefault(); mutate(() => translate(sel, d[0], d[1])); return;
  }
  if (e.key === '[' || e.key === ']') {
    const d = e.key === '[' ? 15 : -15;
    if (sel && (sel.kind === 'prop' || sel.kind === 'start')) mutate(() => { const o = objOf(sel); o.yaw = (((o.yaw || 0) + d) % 360 + 360) % 360; });
    else { opts.yaw = (((opts.yaw + d) % 360) + 360) % 360; saveOpts(); renderOpts(); dirtyDraw = true; }
    return;
  }
  const t = TOOLS.find(t => t.key.toLowerCase() === e.key.toLowerCase());
  if (t) setTool(t.id);
});

// ------------------------------------------------------------------ left panel
const saveOpts = () => store.set('opts', opts);
function setTool(id) {
  tool = id; draft = null; store.set('tool', id);
  for (const b of document.querySelectorAll('.le-tool')) b.classList.toggle('on', b.dataset.tool === id);
  cv.style.cursor = id === 'pan' ? 'grab' : 'crosshair';
  renderOpts(); dirtyDraw = true;
}
function buildTools() {
  const g = $('#toolGrid'); g.textContent = '';
  for (const t of TOOLS) { const b = el('button', { className: 'le-tool', title: `${t.label} (${t.key}): ${t.hint}`, onclick: () => setTool(t.id) }, el('b', { textContent: t.icon }), t.label, el('kbd', { textContent: t.key })); b.dataset.tool = t.id; g.append(b); }
}
function optRow(label, input, help) { const l = el('label', { textContent: label, title: help || '' }); return [l, input]; }
function renderOpts() {
  const box = $('#toolOpts'); box.textContent = '';
  const TL = toolById(tool); $('#optTitle').textContent = T('leveledit.rt.tool_options', '{tool} options', { tool: TL.label }); $('#toolHint').textContent = TL.hint;
  const add = (...rows) => rows.forEach(r => box.append(...r));
  const numIn = (key, min, max, step, cb) => el('input', { type: 'number', value: opts[key], min, max, step, onchange: e => { opts[key] = num(e.target.value, opts[key]); saveOpts(); cb && cb(); dirtyDraw = true; } });
  const matSel = key => el('select', { onchange: e => { opts[key] = e.target.value; saveOpts(); } }, ...['floor', 'wood', 'plain'].map(m => el('option', { value: m, textContent: m, selected: opts[key] === m })));
  const snapSel = () => el('select', { onchange: e => { opts.snap = e.target.value; saveOpts(); } }, ...[['center', T('leveledit.rt.cell_centre', 'Cell centre')], ['half', T('leveledit.rt.half_cell', 'Half cell')], ['16', '16 units'], ['corner', T('leveledit.rt.cell_corner', 'Cell corner')], ['free', T('leveledit.rt.free', 'Free')]].map(([v, t]) => el('option', { value: v, textContent: t, selected: opts.snap === v })));
  const zRow = () => [el('label', { textContent: T('leveledit.rt.height_z', 'Height (z)'), title: T('leveledit.rt.floor_height_of_what', 'Floor height of what you draw. Off: use the level floorZ. Areas of different heights must not overlap, and enemies cannot cross steps over 40 units.') }), el('div', { className: 'le-row' }, el('input', { type: 'checkbox', checked: opts.zOn, onchange: e => { opts.zOn = e.target.checked; saveOpts(); } }), numIn('z', -5000, 5000, 8))];
  if (tool === 'brush') add(optRow(T('leveledit.rt.brush_cells', 'Brush (cells)'), numIn('brush', 1, 8, 1)), optRow(T('leveledit.rt.material', 'Material'), matSel('material')), zRow());
  else if (tool === 'erase') add(optRow(T('leveledit.rt.brush_cells', 'Brush (cells)'), numIn('brush', 1, 8, 1)));
  else if (tool === 'room') add(optRow(T('leveledit.rt.material', 'Material'), matSel('material')), zRow());
  else if (tool === 'corridor' || tool === 'lane') add(optRow(T('leveledit.rt.width_cells', 'Width (cells)'), numIn('widthCells', 1, 20, 1)), optRow(T('leveledit.rt.material', 'Material'), matSel('material')), zRow());
  else if (tool === 'prop') {
    add(optRow(T('assets.mesh', 'Mesh'), el('input', { type: 'text', value: opts.prop, title: T('leveledit.rt.pick_one_in_the', 'Pick one in the Prop kit list below, or type an object path or "cube"'), onchange: e => { opts.prop = e.target.value.trim() || 'cube'; saveOpts(); dirtyDraw = true; renderKit(); } })),
      optRow(T('leveledit.rt.yaw_deg', 'Yaw (deg)'), numIn('yaw', 0, 360, 15)), optRow(T('leveledit.rt.scale', 'Scale'), numIn('scale', 0.05, 20, 0.05)), optRow(T('leveledit.rt.material', 'Material'), matSel('propMat')),
      [el('label', { textContent: T('leveledit.rt.collision', 'Collision') }), el('input', { type: 'checkbox', checked: opts.collide, onchange: e => { opts.collide = e.target.checked; saveOpts(); } })]);
  }
  if (!['pan'].includes(tool)) add([el('label', { textContent: T('leveledit.rt.snap', 'Snap'), title: T('leveledit.rt.where_points_entities_and', 'Where points, entities and props land') }), snapSel()]);
}
function renderKit() {
  const list = $('#kitList'); list.textContent = '';
  const q = $('#kitSearch').value.trim().toLowerCase(), cat = $('#kitCat').value;
  const all = [...kit.aliases, ...kit.custom, ...kit.pieces];
  let n = 0;
  for (const p of all) {
    if (cat && p.category !== cat) continue;
    if (q && !p.path.toLowerCase().includes(q)) continue;
    if (++n > 250) break;
    list.append(el('div', { className: 'le-item' + (opts.prop === p.path ? ' sel' : ''), title: `${p.path}\n${p.category}${p.theme ? ', ' + p.theme : ''}${p.size ? ', ' + p.size.map(Math.round).join(' x ') + ' uu' : ''}${p.collision ? ', collision ' + p.collision : ''}`,
      onclick: () => { opts.prop = p.path; if (p.path === 'cube') { opts.scale = Math.min(opts.scale, 2); } saveOpts(); setTool('prop'); renderKit(); } },
    el('span', { textContent: p.path === 'cube' ? T('leveledit.rt.cube_collision_block', 'cube (collision block)') : p.path.split('.').pop() }), el('small', { textContent: p.category || '' })));
  }
  if (!n) list.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.no_props_match', 'No props match.') }));
  $('#kitNote').textContent = kit.error ? T('leveledit.rt.kit_not_available', 'Kit not available: {error}', { error: kit.error }) : T('leveledit.rt.kit_pieces', '{n, plural, one {# kit piece} other {# kit pieces}} carried by {skeleton}{custom}.', { n: kit.pieces.length, skeleton: kit.skeleton || L.skeleton, custom: kit.custom.length ? T('leveledit.rt.kit_custom', ', {n} custom', { n: kit.custom.length }) : '' });
}
async function loadKit() {
  const sk = L.skeleton || 'DD_Entryway_03';
  if (kit.skeleton === sk && !kit.error) return;
  $('#kitNote').textContent = T('leveledit.rt.loading_props_of', 'Loading props of {sk}…', { sk });
  try { const r = await api('/api/leveledit/meshes?skeleton=' + encodeURIComponent(sk)); kit = Object.assign({ pieces: [], aliases: [], custom: [] }, r); }
  catch (e) { kit = { pieces: [], aliases: [{ path: 'cube', category: 'block' }], custom: [], skeleton: sk, error: e.message }; }
  const cats = [...new Set(kit.pieces.map(p => p.category))].sort();
  const sel_ = $('#kitCat'); sel_.textContent = ''; sel_.append(el('option', { value: '', textContent: 'All' }), ...cats.map(c => el('option', { value: c, textContent: c })));
  renderKit(); dirtyDraw = true;
}
function renderLibrary() {
  const list = $('#libList'); list.textContent = '';
  if (!S.library.length) list.append(window.Forge && Forge.loaded ? Forge.empty({ icon: 'folder', title: T('leveledit.rt.no_saved_levels_yet', 'No saved levels yet'), text: T('leveledit.rt.press_save_level_and', 'Press Save level and it is kept here. Or open a sample above.'), compact: true }) : el('div', { className: 'le-note', textContent: T('leveledit.rt.no_saved_levels_yet_2', 'No saved levels yet. "Save level" stores one here.') }));
  for (const l of S.library) list.append(el('div', { className: 'le-item' + (l.name === loadedName ? ' sel' : ''), title: T('leveledit.rt.open', 'Open {name}', { name: l.name }), onclick: () => openLibrary(l.name) },
    el('span', { textContent: l.title || l.name }), el('small', { textContent: l.damaged ? 'damaged' : l.name }),
    el('button', { textContent: '×', title: T('leveledit.rt.delete_a_copy_is', 'Delete (a copy is kept in data\\leveledit\\backups)'), style: 'padding:0 6px', onclick: async ev => { ev.stopPropagation(); if (await ask(T('leveledit.rt.delete_level', 'Delete level'), T('leveledit.rt.delete_name_from_the', 'Delete "{name}" from the library? A copy is kept in data\\leveledit\\backups\\levels.', { name: l.name }), T('settings.delete', 'Delete'))) { try { const r = await api('/api/leveledit/delete', { name: l.name }); S.library = r.library; renderLibrary(); toast(T('leveledit.rt.deleted', 'Deleted')); } catch (e) { toast(e.message, true); } } } })));
  const ss = $('#sampleSel'); ss.textContent = ''; for (const s of S.samples) ss.append(el('option', { value: s.name, textContent: s.name }));
}

// ------------------------------------------------------------------ dialog
function ask(title, text, yes = 'OK', no = T('ui.cancel', 'Cancel')) {
  if (window.Forge && Forge.loaded && no) { const body = el('div', {}, ...(Array.isArray(text) ? text : [text]).map(line => el('p', { textContent: line }))); return Forge.confirm({ title, body, confirmLabel: yes, cancelLabel: no, danger: /^(Delete|Remove|Discard|Replace)/.test(yes) }); }
  return new Promise(res => {
    const d = $('#dlg'); $('#dlgTitle').textContent = title; const b = $('#dlgBody'); b.textContent = '';
    for (const line of Array.isArray(text) ? text : [text]) b.append(el('p', { textContent: line }));
    $('#dlgYes').textContent = yes; $('#dlgNo').textContent = no; $('#dlgNo').style.display = no ? '' : 'none';
    const done = v => { d.close(); res(v); };
    $('#dlgYes').onclick = () => done(true); $('#dlgNo').onclick = () => done(false); d.oncancel = () => res(false);
    d.showModal();
  });
}
async function confirmDiscard() { return !dirty || await ask(T('ui.unsaved', 'Unsaved changes'), T('leveledit.rt.the_level_has_changes', 'The level has changes that are not saved to the library. Discard them?'), T('mods.rt.discard', 'Discard')); }

// ------------------------------------------------------------------ level open / save
function setLevel(level, name) {
  L = clone(level); undoStack.length = 0; redoStack.length = 0; sel = null; draft = null; srv = null; buildInfo = null;
  loadedName = name || null; setDirty(false);
  store.set('draft', { level: L, name: loadedName });
  recompute(); fit(); renderTab(); renderLibrary(); loadKit(); setStatus();
}
async function openLibrary(name) {
  if (!(await confirmDiscard())) return;
  try { const r = await api('/api/leveledit/level?name=' + encodeURIComponent(name)); setLevel(r.level, name); toast(T('leveledit.rt.opened', 'Opened {name}', { name })); } catch (e) { toast(e.message, true); }
}
async function saveLevel(asNew) {
  let name = !asNew && loadedName;
  if (!name) {
    name = (L.id || L.name || 'level').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40);
    const inp = el('input', { type: 'text', value: name, style: 'width:100%' });
    const d = $('#dlg'); $('#dlgTitle').textContent = T('leveledit.save_level', 'Save level'); const b = $('#dlgBody'); b.textContent = ''; b.append(el('p', { textContent: T('leveledit.rt.name_in_the_library', 'Name in the library (letters, digits, _ and -):') }), inp);
    $('#dlgYes').textContent = T('ui.save', 'Save'); $('#dlgNo').textContent = T('ui.cancel', 'Cancel'); $('#dlgNo').style.display = '';
    const ok = await new Promise(res => { $('#dlgYes').onclick = () => { d.close(); res(true); }; $('#dlgNo').onclick = () => { d.close(); res(false); }; d.oncancel = () => res(false); d.showModal(); inp.select(); });
    if (!ok) return;
    name = inp.value.trim();
  }
  try {
    let r;
    try { r = await api('/api/leveledit/save', { name, level: L, overwrite: name === loadedName }); }
    catch (e) { if (e.data && e.data.exists && await ask(T('leveledit.rt.replace', 'Replace?'), T('leveledit.rt.a_level_named_name', 'A level named "{name}" is already in the library. Replace it? (The old one is backed up.)', { name }), T('mods.rt.replace', 'Replace'))) r = await api('/api/leveledit/save', { name, level: L, overwrite: true }); else throw e; }
    S.library = r.library; loadedName = name; setDirty(false); renderLibrary(); toast(T('leveledit.rt.saved', 'Saved {name}', { name }));
  } catch (e) { if (e.data && e.data.exists) return; toast(e.message, true); }
}

// ------------------------------------------------------------------ inspector tabs
const TABS = [['level', T('leveledit.rt.tab_level', 'Level')], ['sel', T('leveledit.rt.tab_selected', 'Selected')], ['waves', T('dashboard.waves', 'Waves')], ['check', T('leveledit.rt.tab_check', 'Check')], ['build', T('leveledit.rt.tab_build', 'Build')], ['runtime', T('leveledit.rt.runtime', 'Runtime')], ['json', 'JSON']];
function buildTabs() {
  const t = $('#leTabs'); t.textContent = '';
  for (const [id, label] of TABS) {
    const b = el('button', { textContent: label, onclick: () => { tab = id; store.set('tab', id); renderTab(); }, role: 'tab', id: 'leTabBtn-' + id });
    b.dataset.tab = id;
    b.onkeydown = ev => {   // WAI-ARIA tabs: arrows, Home, End
      const i = TABS.findIndex(x => x[0] === id), n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[ev.key];
      if (n === undefined) return; ev.preventDefault(); tab = TABS[(n + TABS.length) % TABS.length][0]; store.set('tab', tab); renderTab(); $('#leTabBtn-' + tab).focus();
    };
    t.append(b);
  }
  updateTabBadges();
}
function renderTab(selectionOnly) {
  if (selectionOnly) { if (sel && tab === 'level') tab = 'sel'; else if (tab !== 'sel') return; }
  for (const b of document.querySelectorAll('#leTabs button')) { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', String(b.dataset.tab === tab)); b.tabIndex = b.dataset.tab === tab ? 0 : -1; }
  $('#leTab').setAttribute('aria-labelledby', 'leTabBtn-' + tab);
  const box = $('#leTab'), st = box.scrollTop; box.textContent = '';
  ({ level: tabLevel, sel: tabSel, waves: tabWaves, check: tabCheck, build: tabBuild, runtime: tabRuntime, json: tabJson }[tab] || tabLevel)(box);
  box.scrollTop = st;
}
// form helpers: write through mutate() on change
function field(label, input, help, bad) { if (input && input.setAttribute && !input.getAttribute('aria-label')) input.setAttribute('aria-label', label); const f = el('div', { className: 'le-f' + (bad ? ' bad' : '') }, el('label', { textContent: label, title: label }), input); if (help) f.append(el('div', { className: 'h', textContent: help })); return f; }
function numField(label, get, set, o = {}) {
  const i = el('input', { type: 'number', value: get() === undefined ? '' : get(), step: o.step || 1, min: o.min, max: o.max, placeholder: o.placeholder || '', onchange: e => { const v = e.target.value === '' ? undefined : num(e.target.value, get()); mutate(() => set(v)); } });
  return field(label, i, o.help);
}
function textField(label, get, set, help) { return field(label, el('input', { type: 'text', value: get() === undefined ? '' : get(), onchange: e => mutate(() => set(e.target.value)) }), help); }
function selField(label, items, get, set, help) { return field(label, el('select', { onchange: e => mutate(() => set(e.target.value)) }, ...items.map(([v, t, dis]) => el('option', { value: v, textContent: t || v, selected: get() === v, disabled: !!dis }))), help); }
function pair(label, get, set, help, step = 1) {
  const g = get() || [0, 0];
  const f = el('div', { className: 'le-f pair' }, el('label', { textContent: label }),
    el('input', { type: 'number', ariaLabel: label + ' X', value: g[0], step, onchange: e => mutate(() => set([num(e.target.value, g[0]), g[1]])) }),
    el('input', { type: 'number', ariaLabel: label + ' Y', value: g[1], step, onchange: e => mutate(() => set([g[0], num(e.target.value, g[1])])) }));
  if (help) f.append(el('div', { className: 'h', style: 'grid-column:2/4', textContent: help }));
  return f;
}
const section = (t) => el('h3', { textContent: t });

function tabLevel(box) {
  const lightHelp = { dynamic: T('leveledit.rt.sun_and_fill_light', 'Sun and fill light, textured floor. Proven in the game.'), unlit: T('leveledit.rt.flat_pale_green_greybox', 'Flat pale green greybox, always visible. Proven.'), baked: T('leveledit.rt.no_lights_the_map', 'No lights: the map is black in the game. Not useful.'), both: T('leveledit.rt.same_as_dynamic', 'Same as dynamic.') };
  box.append(section(T('missions.rt.group_identity', 'Identity')),
    textField(T('builds.rt.name', 'Name'), () => L.name, v => { L.name = v; }, T('leveledit.rt.shown_as_the_map', 'Shown as the map title (letters, digits, space, _ and -).')),
    textField('Id', () => L.id, v => { if (v) L.id = v; else delete L.id; }, T('leveledit.rt.file_stem_help', 'File stem: the map becomes DD_ID.upk')),
    textField(T('leveledit.rt.file_optional', 'File (optional)'), () => L.file, v => { if (v) L.file = v; else delete L.file; }, T('leveledit.rt.exact_file_stem_when', 'Exact file stem when set (no DD_ is added). Leave empty normally.')));
  const sks = (S ? S.skeletons : LC.SKELETONS.map(n => ({ name: n, available: true })));
  box.append(selField(T('leveledit.rt.skeleton', 'Skeleton'), sks.map(s => [s.name, s.name + (s.available ? '' : T('leveledit.rt.not_found', ' (not found)')), !s.available && s.name !== L.skeleton]), () => L.skeleton || 'DD_Entryway_03', v => { L.skeleton = v; }, T('leveledit.rt.the_stock_wave_map', 'The stock wave map whose waves, spawners and game mode are reused. Also decides which props are available.')),
    section(T('leveledit.rt.grid_and_size', 'Grid and size')),
    selField(T('leveledit.rt.cell_size', 'Cell size'), [32, 64, 128, 256, 512].map(n => [String(n), T('leveledit.rt.n_units', '{n} units', { n })]), () => String(L.cellSize || 128), v => { L.cellSize = +v; }, T('leveledit.rt.navigation_is_one_quad', 'Navigation is one quad per cell: about 3000 cells recommended, 6000 maximum. Shapes keep their unit sizes, so changing this re-snaps them to the new grid.')),
    numField(T('leveledit.rt.floor_height_floorz', 'Floor height (floorZ)'), () => L.floorZ, v => { if (v === undefined) delete L.floorZ; else L.floorZ = v; }, { placeholder: '0' }),
    numField(T('leveledit.rt.wall_height', 'Wall height'), () => L.wallHeight, v => { if (v === undefined) delete L.wallHeight; else L.wallHeight = v; }, { placeholder: '384', min: 32 }),
    numField(T('leveledit.rt.wall_thickness', 'Wall thickness'), () => L.wallThickness, v => { if (v === undefined) delete L.wallThickness; else L.wallThickness = v; }, { placeholder: '32', min: 4 }),
    numField(T('leveledit.rt.floor_thickness', 'Floor thickness'), () => L.floorThickness, v => { if (v === undefined) delete L.floorThickness; else L.floorThickness = v; }, { placeholder: '64', min: 4 }),
    section(T('leveledit.rt.lighting', 'Lighting')),
    selField(T('play.mode', 'Mode'), LC.LIGHTING.map(m => [m, m + ' - ' + lightHelp[m].split('.')[0]]), () => L.lighting || 'dynamic', v => { L.lighting = v; }, lightHelp[L.lighting || 'dynamic']),
    el('div', { className: 'le-note', textContent: T('leveledit.rt.the_canvas_previews_the', 'The canvas previews the mode when "Lighting" is ticked: flat green for unlit, dark for baked, lit stone for dynamic.') }),
    section(T('leveledit.rt.floor_tools', 'Floor tools')));
  box.append(el('div', { className: 'le-row' },
    el('button', { textContent: T('leveledit.rt.merge_rooms', 'Merge rooms'), title: T('leveledit.rt.rebuild_all_rooms_as', 'Rebuild all rooms as the fewest rectangles (same floor)'), onclick: () => { let r; mutate(() => { r = LC.consolidateRooms(L); }); toast(r ? `${r.before} rooms -> ${r.after}` : ''); } }),
    el('button', { textContent: T('leveledit.rt.centre_view', 'Centre view'), onclick: fit })));
  box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.level_counts', '{rooms, plural, one {# room} other {# rooms}}, {corridors, plural, one {# corridor} other {# corridors}}, {lanes, plural, one {# lane} other {# lanes}}, {spawns, plural, one {# spawn} other {# spawns}}, {props, plural, one {# prop} other {# props}}.', { rooms: (L.rooms || []).length, corridors: (L.corridors || []).length, lanes: (L.lanes || []).length, spawns: (L.spawns || []).length, props: (L.props || []).length }) }));
}
function tabSel(box) {
  const o = objOf(sel);
  if (!sel || !o) { box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.nothing_selected_use_the', 'Nothing selected. Use the Select tool and click an object on the map.') })); box.append(section(T('leveledit.rt.objects', 'Objects')));
    const list = el('div', { className: 'le-list', style: 'max-height:none' });
    const add = (kind, idx, label) => list.append(el('div', { className: 'le-item', onclick: () => { sel = { kind, idx }; focusAt(center(objOf(sel), kind)); renderTab(); dirtyDraw = true; } }, el('span', { textContent: label })));
    for (const k of ['start', 'crystal', 'forge', 'chest']) if (L[ENTITY[k]]) add(k, 0, ENTITY_LABEL[k]);
    (L.spawns || []).forEach((s, i) => add('spawn', i, T('leveledit.rt.spawn', 'Spawn {n}', { n: (i + 1) })));
    (L.rooms || []).forEach((s, i) => add('room', i, T('leveledit.rt.room_v1_x', 'Room {v1} ({x})', { v1: i + 1, x: s.size ? s.size.join(' x ') : '?' })));
    (L.corridors || []).forEach((s, i) => add('corridor', i, T('leveledit.rt.corridor_2', 'Corridor {n}', { n: (i + 1) })));
    (L.lanes || []).forEach((s, i) => add('lane', i, T('leveledit.rt.lane_2', 'Lane {n}', { n: (s.id || i + 1) })));
    (L.props || []).forEach((s, i) => add('prop', i, T('leveledit.rt.prop_2', 'Prop {n}', { n: (i + 1) }) + ': ' + String(s.mesh).split('.').pop()));
    box.append(list); return; }
  box.append(el('h3', { textContent: ENTITY_LABEL[sel.kind] + (['spawn', 'prop', 'room', 'corridor', 'lane'].includes(sel.kind) ? ' ' + (sel.idx + 1) : '') }));
  const k = sel.kind;
  const zf = () => numField(T('leveledit.rt.height_z', 'Height (z)'), () => o.z, v => { if (v === undefined) delete o.z; else o.z = v; }, { placeholder: String(L.floorZ || 0), help: T('leveledit.rt.empty_the_level_floorz', 'Empty: the level floorZ.') });
  const mf = () => selField(T('leveledit.rt.material', 'Material'), LC.MATERIALS.map(m => [m]), () => o.material || 'floor', v => { if (v === 'floor') delete o.material; else o.material = v; });
  if (k === 'room') box.append(pair(T('leveledit.rt.centre', 'Centre'), () => o.center, v => { o.center = v; }, null, cs() / 2), pair(T('backups.rt.th_size', 'Size'), () => o.size, v => { o.size = v; }, T('leveledit.rt.edges_snap_to_the', 'Edges snap to the grid when the map is built.'), cs()), zf(), mf());
  else if (k === 'corridor') {
    if (o.path) box.append(field(T('leveledit.rt.path', 'Path'), el('textarea', { value: o.path.map(p => p.join(', ')).join('\n'), onchange: e => mutate(() => { o.path = parsePts(e.target.value, o.path); }) }), T('leveledit.rt.one_x_y_per', 'One "x, y" per line.')));
    else box.append(pair(T('leveledit.rt.from', 'From'), () => o.from, v => { o.from = v; }, null, cs() / 2), pair('To', () => o.to, v => { o.to = v; }, null, cs() / 2));
    box.append(numField(T('leveledit.rt.width', 'Width'), () => o.width, v => { o.width = v === undefined ? 3 * cs() : v; }, { step: cs(), min: cs(), help: T('leveledit.rt.units_3_cells_by', 'Units (3 cells by default).') }), zf(), mf());
  } else if (k === 'lane') {
    box.append(textField('Id', () => o.id, v => { if (v) o.id = v; else delete o.id; }),
      field(T('leveledit.rt.path', 'Path'), el('textarea', { value: o.path.map(p => p.join(', ')).join('\n'), onchange: e => mutate(() => { o.path = parsePts(e.target.value, o.path); }) }), T('leveledit.rt.one_x_y_per_2', 'One "x, y" per line. Lanes extend half a width past their ends.')),
      numField(T('leveledit.rt.width', 'Width'), () => o.width, v => { o.width = v === undefined ? 3 * cs() : v; }, { step: cs(), min: cs() }), zf(), mf());
  } else if (k === 'prop') {
    box.append(textField(T('assets.mesh', 'Mesh'), () => o.mesh, v => { o.mesh = v; }, T('leveledit.rt.cube_or_a_staticmesh', '"cube" or a StaticMesh path from the kit.')), pair(T('leveledit.rt.position', 'Position'), () => o.pos, v => { o.pos = v; }, null, cs() / 4),
      numField(T('leveledit.rt.height_z', 'Height (z)'), () => o.z, v => { if (v === undefined) delete o.z; else o.z = v; }, { placeholder: 'floor' }),
      numField(T('leveledit.rt.yaw_deg', 'Yaw (deg)'), () => o.yaw, v => { o.yaw = v === undefined ? 0 : v; }, { step: 15 }),
      numField(T('leveledit.rt.scale', 'Scale'), () => o.scale, v => { o.scale = v === undefined ? 1 : v; }, { step: 0.05, min: 0.05 }),
      selField(T('leveledit.rt.material', 'Material'), [['', T('leveledit.rt.mesh_default', '(mesh default)')], ...LC.MATERIALS.map(m => [m])], () => o.material || '', v => { if (v) o.material = v; else delete o.material; }, T('leveledit.rt.applies_to_the_cube', 'Applies to the cube; kit meshes keep their own look.')),
      field(T('leveledit.rt.collision', 'Collision'), el('input', { type: 'checkbox', checked: o.collide !== false, onchange: e => mutate(() => { if (e.target.checked) delete o.collide; else o.collide = false; }) })));
  } else {
    box.append(pair(T('leveledit.rt.position', 'Position'), () => o.pos, v => { o.pos = v; }, null, cs() / 2));
    if (k === 'start') box.append(numField(T('leveledit.rt.facing_deg', 'Facing (deg)'), () => o.yaw, v => { o.yaw = v === undefined ? 0 : v; }, { step: 15, help: '0 = east, 90 = north.' }));
    if (k === 'spawn') box.append(textField(T('leveledit.rt.lane_note', 'Lane (note)'), () => o.lane, v => { if (v) o.lane = v; else delete o.lane; }, T('leveledit.rt.informational_in_this_version', 'Informational in this version of the generator.')));
    if (k === 'spawn') { const pth = A.info.paths.find(p => p.spawn === sel.idx); box.append(el('div', { className: 'le-note', textContent: pth ? (pth.ok ? T('leveledit.rt.path_to_the_crystal', 'Path to the crystal: about {length} units.', { length: pth.length }) : T('leveledit.rt.no_path_to_the', 'No path to the crystal from here.')) : '' })); }
  }
  box.append(el('div', { className: 'le-row', style: 'margin-top:10px' },
    el('button', { textContent: T('leveledit.rt.focus', 'Focus'), onclick: () => focusAt(center(o, k)) }),
    ['spawn', 'prop', 'room', 'corridor', 'lane'].includes(k) ? el('button', { textContent: T('builds.rt.duplicate', 'Duplicate'), onclick: () => mutate(() => { const c = clone(o); const S_ = cs(); const sh = x => [x[0] + S_, x[1] - S_]; if (c.pos) c.pos = sh(c.pos); if (c.center) c.center = sh(c.center); if (c.from) c.from = sh(c.from); if (c.to) c.to = sh(c.to); if (c.path) c.path = c.path.map(sh); const arr = { room: 'rooms', corridor: 'corridors', lane: 'lanes', spawn: 'spawns', prop: 'props' }[k]; L[arr].push(c); sel = { kind: k, idx: L[arr].length - 1 }; }) }) : null,
    ['start', 'crystal'].includes(k) ? null : el('button', { textContent: T('settings.delete', 'Delete'), onclick: deleteSel }),
    el('button', { textContent: T('leveledit.rt.select_none', 'Select none'), onclick: () => { sel = null; renderTab(); dirtyDraw = true; } })));
}
function parsePts(text, fallback) {
  const pts = text.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[ ,;]+/).map(Number));
  return pts.length >= 2 && pts.every(p => p.length >= 2 && p.every(Number.isFinite)) ? pts.map(p => [p[0], p[1]]) : (toast(T('leveledit.rt.need_at_least_two', 'Need at least two "x, y" lines'), true), fallback);
}
function tabWaves(box) {
  L.waves = L.waves || {};
  box.append(section(T('dashboard.waves', 'Waves')),
    numField(T('leveledit.rt.final_wave', 'Final wave'), () => L.waves.final, v => { if (v === undefined) delete L.waves.final; else L.waves.final = Math.max(1, Math.min(100, Math.round(v))); }, { min: 1, max: 100, placeholder: T('leveledit.rt.skeleton_default', 'skeleton default'), help: T('leveledit.rt.the_last_wave_1', 'The last wave (1-100). After it the level is won. Set on the Kismet variable FinalWaveNumber.') }),
    section(T('leveledit.rt.kismet_tuning_optional', 'Kismet tuning (optional)')));
  for (const name of LC.WAVE_VARS) box.append(numField(name, () => L.waves[name], v => { if (v === undefined) delete L.waves[name]; else L.waves[name] = v; }, { step: 'any', placeholder: T('leveledit.rt.skeleton_default', 'skeleton default') }));
  const extra = Object.keys(L.waves).filter(k => k !== 'final' && !LC.WAVE_VARS.includes(k));
  for (const k of extra) box.append(el('div', { className: 'le-f' }, el('label', { textContent: k }), el('div', { className: 'le-row' }, el('input', { type: 'number', value: L.waves[k], step: 'any', style: 'flex:1;min-width:0', onchange: e => mutate(() => { L.waves[k] = num(e.target.value, L.waves[k]); }) }), el('button', { textContent: '×', title: T('builds.rt.remove', 'Remove'), onclick: () => mutate(() => { delete L.waves[k]; }) }))));
  const kn = el('input', { type: 'text', placeholder: T('leveledit.rt.any_seqvar_int_float', 'Any SeqVar_Int/Float VarName'), style: 'flex:1;min-width:0' }), kv = el('input', { type: 'number', placeholder: T('leveledit.rt.value', 'value'), step: 'any', style: 'width:80px' });
  box.append(el('div', { className: 'le-row' }, kn, kv, el('button', { textContent: 'Add', onclick: () => { const k = kn.value.trim(); if (!/^[A-Za-z0-9_]{1,60}$/.test(k) || kv.value === '') { toast(T('leveledit.rt.give_a_variable_name', 'Give a variable name and a number'), true); return; } mutate(() => { L.waves[k] = num(kv.value, 0); }); } })));
  box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.unknown_names_are_reported', 'Unknown names are reported as warnings by the generator. Full per-wave enemy design is a wave script: use the Wave editor and set its map to this level.') }),
    section(T('leveledit.rt.mission_text', 'Mission text')),
    field(T('leveledit.rt.objective', 'Objective'), el('textarea', { value: L.objective || '', onchange: e => mutate(() => { if (e.target.value) L.objective = e.target.value; else delete L.objective; }) }), T('leveledit.rt.shown_as_the_mission', 'Shown as the mission objective.')),
    numField(T('leveledit.rt.max_tower_units', 'Max tower units'), () => L.maxTowerUnits, v => { if (v === undefined) delete L.maxTowerUnits; else L.maxTowerUnits = v; }, { min: 0, placeholder: T('leveledit.rt.skeleton_default', 'skeleton default'), help: T('leveledit.rt.the_defense_budget_dundefmapinfo', 'The defense budget (DunDefMapInfo.MaxTowerUnits).') }));
  box.append(el('div', { className: 'le-row', style: 'margin-top:10px' }, el('a', { href: '/wavedit.html', textContent: T('leveledit.rt.open_the_wave_editor', 'Open the Wave editor'), style: 'color:var(--gold)' })),
    el('div', { className: 'le-note', textContent: T('leveledit.rt.tower_building_is_unrestricted', 'Tower building is unrestricted on generated maps (the stock allowance volumes are dropped): towers can be placed anywhere, also in the void.') }));
}
function issueItem(sev, msg, at) { return el('div', { className: 'le-issue', title: at ? T('leveledit.rt.show_on_the_map', 'Show on the map') : '', onclick: () => { if (at) focusAt(at); } }, el('span', { className: sev === 'error' ? 'e' : 'w', textContent: (sev === 'error' ? T('leveledit.rt.error', 'Error: ') : T('leveledit.rt.warning', 'Warning: ')) + msg })); }
function tabCheck(box) {
  const e = A.errors.length, w = A.warnings.length;
  box.append(el('div', { className: 'le-box ' + (e ? 'err' : w ? 'wrn' : 'ok') }, el('b', { textContent: e ? T('leveledit.rt.e_problem_s_to', '{n, plural, one {# problem} other {# problems}} to fix before building', { n: e }) : T('leveledit.rt.no_problems', 'No problems') }), w ? ' · ' + T('leveledit.rt.n_warnings', '{n, plural, one {# warning} other {# warnings}}', { n: w }) : ''));
  const seen = new Set(), nk = m => m.replace(/\s+/g, '');
  for (const it of A.issues) { seen.add(nk(it.msg)); box.append(issueItem(it.sev, it.msg, it.at)); }
  if (srv) for (const m of srv.errors || []) if (!seen.has(nk(m))) box.append(issueItem('error', m));
  if (srv) for (const m of srv.warnings || []) if (!seen.has(nk(m))) box.append(issueItem('warning', m));
  box.append(section(T('leveledit.rt.navigation', 'Navigation')));
  const reach = A.info.paths;
  if (!reach.length) box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.no_spawn_path_yet', 'No spawn path yet (needs a crystal and at least one spawn on floor).') }));
  for (const p of reach) box.append(el('div', { className: 'le-issue', onclick: () => { const s = L.spawns[p.spawn]; if (s) focusAt(s.pos); } }, el('span', { className: p.ok ? '' : 'e', textContent: p.ok ? T('leveledit.rt.spawn_reaches', 'Spawn {n}: reaches the crystal, about {length} units', { n: p.spawn + 1, length: p.length }) : T('leveledit.rt.spawn_cannot_reach', 'Spawn {n}: CANNOT reach the crystal', { n: p.spawn + 1 }) })));
  box.append(section(T('leveledit.rt.budget', 'Budget')));
  box.append(el('div', { className: 'le-bar' }, el('i', { style: `width:${Math.min(100, A.info.budget * 100)}%;background:${A.info.cells > LC.MAX_CELLS ? 'var(--red)' : A.info.budget > 1 ? 'var(--gold)' : 'var(--green)'}` })),
    el('div', { className: 'le-note', textContent: T('leveledit.rt.walkable_cells', '{cells, plural, one {# walkable cell} other {# walkable cells}}, recommended up to {budget}, hard limit {max}. Footprint: {footprint}.', { cells: A.info.cells, budget: LC.BUDGET_CELLS, max: LC.MAX_CELLS, footprint: A.info.bounds ? T('leveledit.rt.footprint', '{w} x {h} units (limit {limit})', { w: A.info.bounds.maxx - A.info.bounds.minx, h: A.info.bounds.maxy - A.info.bounds.miny, limit: LC.MAX_FOOTPRINT }) : '-' }) }));
  box.append(section(T('leveledit.rt.generator', 'Generator')));
  box.append(el('div', { className: 'le-box ' + (!srv ? '' : srv.ok ? 'ok' : 'err') }, !srv ? T('leveledit.rt.checking_with_the_generator', 'Checking with the generator rules…') : srv.ok ? T('leveledit.rt.generator_check_passed_cells', 'Generator check passed ({cells} cells, {spawnPoints, plural, one {# spawn point} other {# spawn points}}, file {file}.upk).', { cells: srv.generator.cells, spawnPoints: srv.generator.spawnPoints, file: srv.file }) : T('leveledit.rt.the_generator_would_refuse', 'The generator would refuse this level.')));
  box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.the_same_rules_as', 'The same rules as "node tools/mapgen-cli.js check". The full navigation graph and package are verified when you build (validator result on the Build tab).') }));
}
function tabBuild(box) {
  const cmd = LC.mapCommand(L);
  box.append(section(T('assets.build', 'Build')),
    el('div', { className: 'le-note', textContent: T('leveledit.rt.build_note', 'Writes DD_ID.upk into data\\maps-out (never into the game folder). Takes a few seconds.') }),
    el('div', { className: 'le-row' }, el('button', { id: 'bBuild', className: 'primary', textContent: T('leveledit.build_map', 'Build map'), disabled: !A.ok, onclick: doBuild }),
      el('span', { className: 'le-note', textContent: A.ok ? '' : T('leveledit.rt.fix_the_problems_on_2', 'Fix the problems on the Check tab first.') })));
  if (buildInfo) {
    box.append(el('div', { className: 'le-box ' + (buildInfo.error ? 'err' : buildInfo.build && buildInfo.build.validatorOk ? 'ok' : 'wrn') },
      el('b', { textContent: buildInfo.error ? T('leveledit.rt.build_failed', 'Build failed') : T('leveledit.rt.built_built_in_seconds', 'Built {built} in {seconds} s', { built: buildInfo.built, seconds: buildInfo.seconds }) }), buildInfo.error ? el('pre', { className: 'le-log', textContent: buildInfo.error }) : el('pre', { className: 'le-log', textContent: (buildInfo.log || []).join('\n') })));
  }
  box.append(section(T('leveledit.rt.map_command', 'Map command')), el('div', { className: 'le-code', textContent: cmd }),
    el('div', { className: 'le-row', style: 'margin-top:6px' }, el('button', { textContent: T('docs.rt.copy', 'Copy'), onclick: () => copyText(cmd) })),
    el('div', { className: 'le-note', textContent: T('leveledit.rt.type_it_in_the', 'Type it in the game console (the loader\'s map command) after the map is installed and the game was started. as=CAMPFF borrows the Foundries and Forges mission settings.') }));
  box.append(section(T('leveledit.rt.built_maps', 'Built maps')));
  if (!S.builds.length) box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.nothing_built_yet', 'Nothing built yet.') }));
  for (const b of S.builds) {
    const inst = S.installed.find(i => i.file === b.file);
    const row = el('div', { className: 'le-box' }, el('div', {}, el('b', { textContent: b.file }), el('span', { className: 'le-badge ' + (b.validatorOk ? 'ok' : 'bad'), textContent: b.validatorOk ? T('leveledit.rt.validator_ok', 'validator OK') : T('leveledit.rt.validator_failed', 'validator failed') }), inst ? el('span', { className: 'le-badge ok', textContent: 'installed' }) : null, b.stage !== 4 ? el('span', { className: 'le-badge', textContent: 'stage ' + b.stage }) : null),
      el('div', { className: 'le-note', textContent: `${(b.bytes / 1048576).toFixed(1)} MB · ${new Date(b.mtime).toLocaleString()}${b.nav ? ` · ${b.nav.polys} nav polys` : ''}` }),
      el('div', { className: 'le-code', textContent: b.mapCommand }),
      el('div', { className: 'le-row', style: 'margin-top:6px' },
        el('button', { textContent: T('leveledit.rt.install_to_game', 'Install to game…'), disabled: !writable() || !b.validatorOk || b.stage !== 4 || !S.cookedExists, title: writable() ? T('leveledit.rt.copy_into_udkgame_cookedpcconsole', 'Copy into UDKGame\\CookedPCConsole') : T('history.rt.close_game_first', 'Close the game first'), onclick: () => doInstall(b) }),
        el('button', { textContent: T('leveledit.rt.copy_command', 'Copy command'), onclick: () => copyText(b.mapCommand) }),
        el('button', { textContent: T('leveledit.rt.delete_build', 'Delete build'), onclick: async () => { if (await ask(T('leveledit.rt.delete_build', 'Delete build'), T('leveledit.rt.delete_the_built_files', 'Delete the built files of {file} from data\\maps-out? An installed copy in the game folder stays.', { file: b.file }), T('settings.delete', 'Delete'))) { try { const r = await api('/api/leveledit/builds/delete', { file: b.file }); S.builds = r.builds; renderTab(); } catch (e) { toast(e.message, true); } } } })));
    box.append(row);
  }
  box.append(section(T('leveledit.rt.installed_in_the_game', 'Installed in the game')));
  if (!S.cookedExists) box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.udkgame_cookedpcconsole_was_not', 'UDKGame\\CookedPCConsole was not found: the tool is not inside a game folder, so install is unavailable.') }));
  if (!S.installed.length) box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.no_map_installed_by', 'No map installed by this tool.') }));
  for (const i of S.installed) box.append(el('div', { className: 'le-box' }, el('div', {}, el('b', { textContent: i.file }), i.present ? null : el('span', { className: 'le-badge bad', textContent: T('leveledit.rt.file_missing', 'file missing') }), i.modified ? el('span', { className: 'le-badge bad', textContent: T('leveledit.rt.changed_since_install', 'changed since install') }) : null),
    el('div', { className: 'le-code', textContent: i.mapCommand }),
    el('div', { className: 'le-row', style: 'margin-top:6px' }, el('button', { textContent: T('leveledit.rt.remove_from_game', 'Remove from game…'), disabled: !writable(), title: writable() ? '' : T('history.rt.close_game_first', 'Close the game first'), onclick: () => doUninstall(i) }), el('button', { textContent: T('leveledit.rt.copy_command', 'Copy command'), onclick: () => copyText(i.mapCommand) }))));
  box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.install_copies_the_upk', 'Install copies the .upk next to the stock maps. It is refused while the game runs (a map file added during a session is not found: start the game afterwards), it never replaces a file this tool did not install, and Remove deletes only files listed in data\\leveledit\\installed.json. Towers can be built anywhere on generated maps; no menu entry exists yet, load with the map command.') }));
}
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast(T('ui.copiedshort', 'Copied')); } catch { toast(T('leveledit.rt.select_the_text_and', 'Select the text and press Ctrl+C'), true); } }
async function doBuild() {
  if (!A.ok) return;
  const btn = $('#bBuild'); if (btn) { btn.disabled = true; btn.textContent = T('leveledit.rt.building', 'Building…'); }
  $('#buildBtn').disabled = true;
  try { buildInfo = await api('/api/leveledit/build', { level: L }); S.builds = buildInfo.builds; toast(T('leveledit.rt.built', 'Built {built}', { built: buildInfo.built })); }
  catch (e) { buildInfo = { error: e.message }; toast(T('leveledit.rt.build_failed', 'Build failed'), true); }
  tab = 'build'; store.set('tab', tab); renderTab(); setStatus();
}
async function doInstall(b) {
  if (!(await ask(T('leveledit.rt.install_to_game_2', 'Install to game'), [T('leveledit.rt.copy_file_upk_v1', 'Copy {file}.upk ({v1} MB) into UDKGame\\CookedPCConsole?', { file: b.file, v1: (b.bytes / 1048576).toFixed(1) }), T('leveledit.rt.only_that_one_new', 'Only that one new file is added. Nothing else in the game folder changes, and an existing file that this tool did not install is never replaced. You can remove it again with the Remove button.'), T('leveledit.rt.start_the_game_after', 'Start the game after this: a map added while the game is running is not found.')], T('workshop.rt.install', 'Install')))) return;
  try { const r = await api('/api/leveledit/install', { file: b.file }); S.installed = r.installed_list; toast(T('leveledit.rt.installed', 'Installed. {note}', { note: r.note })); renderTab(); }
  catch (e) { toast(e.message, true); }
}
async function doUninstall(i) {
  if (!(await ask(T('leveledit.rt.remove_from_game_2', 'Remove from game'), T('leveledit.rt.delete_udkgame_cookedpcconsole_file', 'Delete UDKGame\\CookedPCConsole\\{file}.upk? Only this generated file is removed.', { file: i.file }), T('builds.rt.remove', 'Remove')))) return;
  try {
    let r;
    try { r = await api('/api/leveledit/uninstall', { file: i.file }); }
    catch (e) { if (e.data && e.data.modified && await ask(T('leveledit.rt.file_was_changed', 'File was changed'), T('leveledit.rt.the_file_differs_from', 'The file differs from what the tool installed. Remove it anyway? A copy is kept in data\\leveledit\\backups.'), T('leveledit.rt.remove_anyway', 'Remove anyway'))) r = await api('/api/leveledit/uninstall', { file: i.file, force: true }); else throw e; }
    S.installed = r.installed_list; toast(T('leveledit.rt.removed', 'Removed {file}', { file: i.file })); renderTab();
  } catch (e) { toast(e.message, true); }
}
function tabJson(box) {
  const ta = el('textarea', { className: 'le-json', value: JSON.stringify(L, null, 2), spellcheck: false });
  box.append(section(T('leveledit.rt.level_json', 'Level JSON')), el('div', { className: 'le-note', textContent: T('leveledit.rt.the_schema_of_docs', 'The schema of docs/maps-schema.md: this is what "node tools/mapgen-cli.js build" reads. Edit it here and press Apply, or paste a level from elsewhere.') }), ta,
    el('div', { className: 'le-row', style: 'margin-top:6px' },
      el('button', { className: 'primary', textContent: T('dashboard.rt.apply', 'Apply'), title: T('leveledit.rt.replace_the_level_with', 'Replace the level with this text (undoable)'), onclick: async () => { try { const r = await api('/api/leveledit/import', { text: ta.value }); mutate(() => { L = clone(r.level); sel = null; }); fit(); toast(T('leveledit.rt.level_applied', 'Level applied') + (r.check.ok ? '' : ': ' + T('leveledit.rt.problem_s_to_fix', '{length, plural, one {# problem} other {# problems}} to fix', { length: r.check.errors.length }))); } catch (e) { toast(e.message, true); } } }),
      el('button', { textContent: T('docs.rt.copy', 'Copy'), onclick: () => copyText(JSON.stringify(L, null, 2)) }),
      el('button', { textContent: T('devtools.rt.download', 'Download'), onclick: () => { const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(L, null, 2) + '\n'], { type: 'application/json' })), download: (L.id || 'level') + '.json' }); document.body.append(a); a.click(); a.remove(); } }),
      el('label', { className: 'le-badge', style: 'cursor:pointer;padding:3px 10px', textContent: T('leveledit.rt.import_file', 'Import file…') }, el('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: async e => { const f = e.target.files[0]; if (!f) return; try { const r = await api('/api/leveledit/import', { text: await f.text() }); if (!(await confirmDiscard())) return; setLevel(r.level, null); setDirty(true); toast(T('leveledit.rt.imported', 'Imported {name}', { name: f.name })); } catch (er) { toast(er.message, true); } } }))));
  box.append(el('div', { className: 'le-note', textContent: T('leveledit.rt.cli_note', 'Command line: node tools/mapgen-cli.js check|preview|build FILE.json. Download this level and run it there for a scripted build.') }));
}

// ---- runtime level scripts
const RT_EXAMPLE = { format: 'forge-level', version: 1, name: 'cover_blocks', title: T('leveledit.rt.cover_blocks', 'Cover blocks'), description: T('leveledit.rt.two_cubes_of_cover', 'Two cubes of cover next to the crystal, one lamp removed.'), map: { file: 'DD_Lev_02', tag: '' }, spawn: [{ id: 'c1', mesh: 'cube', pos: [0, 0, 'floor'], yaw: 0, scale: [1, 0.25, 0.5], material: 'wood' }], remove: [] };
function rtUpdate(text) {
  rt.text = text; clearTimeout(rtUpdate.t);
  rtUpdate.t = setTimeout(async () => {
    let script; try { script = JSON.parse(text); } catch (e) { rt.result = { errors: [T('leveledit.rt.not_valid_json', 'Not valid JSON: {message}', { message: e.message })], warnings: [] }; if (tab === 'runtime') renderRtResult(); return; }
    try { rt.result = await api('/api/leveledit/runtime/validate', { script }); } catch (e) { rt.result = { errors: [e.message], warnings: [] }; }
    if (tab === 'runtime') renderRtResult();
  }, 300);
}
function renderRtResult() {
  const b = $('#rtResult'); if (!b) return; b.textContent = '';
  const r = rt.result; if (!r) return;
  b.append(el('div', { className: 'le-box ' + (r.errors.length ? 'err' : r.warnings.length ? 'wrn' : 'ok') }, el('b', { textContent: r.errors.length ? T('leveledit.rt.n_problems', '{n, plural, one {# problem} other {# problems}}', { n: r.errors.length }) : T('leveledit.rt.valid_spawn_remove', 'Valid: {spawn} spawn, {remove} remove', { spawn: r.stats ? r.stats.spawn : 0, remove: r.stats ? r.stats.remove : 0 }) }),
    ...r.errors.map(m => el('div', { className: 'e', textContent: m })), ...r.warnings.map(m => el('div', { className: 'w', textContent: m }))));
}
function tabRuntime(box) {
  if (!rt.text) rt.text = JSON.stringify(RT_EXAMPLE, null, 2);
  const ta = el('textarea', { className: 'le-json', style: 'min-height:260px', value: rt.text, spellcheck: false, oninput: e => rtUpdate(e.target.value) });
  box.append(section(T('leveledit.rt.runtime_level_scripts', 'Runtime level scripts')),
    el('div', { className: 'le-note', textContent: 'A runtime script ("forge-level", MODDING.md) spawns or removes props in an EXISTING map when it loads: ForgeMods\\levels\\<name>.json. The format and checks are done; the in-game Lua runner is not written yet, so saving and copying a script is safe but does nothing in the game until it is.' }),
    ta, el('div', { id: 'rtResult' }),
    el('div', { className: 'le-row' },
      el('button', { textContent: T('leveledit.rt.props_of_this_level', 'Props of this level → spawn list'), title: T('leveledit.rt.convert_the_props_you', 'Convert the props you placed in the editor into spawn entries (z = floor)'), onclick: () => { let s; try { s = JSON.parse(ta.value); } catch { s = clone(RT_EXAMPLE); } s.spawn = (L.props || []).map((p, i) => { const o = { id: 'p' + (i + 1), mesh: p.mesh, pos: [p.pos[0], p.pos[1], isNum(p.z) ? p.z : 'floor'], yaw: p.yaw || 0, scale: p.scale === undefined ? 1 : p.scale }; if (p.material) o.material = p.material; if (p.collide === false) o.collide = false; return o; }); ta.value = JSON.stringify(s, null, 2); rtUpdate(ta.value); } }),
      el('button', { textContent: T('leveledit.rt.example', 'Example'), onclick: () => { ta.value = JSON.stringify(RT_EXAMPLE, null, 2); rtUpdate(ta.value); } })),
    el('div', { className: 'le-row', style: 'margin-top:6px' },
      el('button', { className: 'primary', textContent: T('wavedit.save_script', 'Save script'), onclick: () => rtSave(false) }),
      el('button', { textContent: T('leveledit.rt.save_and_copy_to', 'Save and copy to game'), disabled: !writable(), title: writable() ? T('leveledit.rt.also_copy_to_forgemods', 'Also copy to ForgeMods\\levels of the builds that have a ForgeMods folder') : T('history.rt.close_game_first', 'Close the game first'), onclick: () => rtSave(true) })),
    section(T('wavedit.saved_scripts', 'Saved scripts')));
  if (!S.runtime.length) box.append(el('div', { className: 'le-note', textContent: T('devtools.rt.none_yet', 'None yet.') }));
  for (const s of S.runtime) box.append(el('div', { className: 'le-box' }, el('div', {}, el('b', { textContent: s.name }), s.deployed && s.deployed['32'] ? el('span', { className: 'le-badge ok', textContent: 'game 32' }) : null, s.deployed && s.deployed['64'] ? el('span', { className: 'le-badge ok', textContent: 'game 64' }) : null),
    el('div', { className: 'le-note', textContent: s.damaged ? T('leveledit.rt.damaged_file', 'damaged file') : T('leveledit.rt.map_spawn_spawn_remove', '{map} · {spawn} spawn · {remove} remove', { map: s.map || '-', spawn: s.spawn, remove: s.remove }) }),
    el('div', { className: 'le-row' },
      el('button', { textContent: T('leveledit.rt.open_2', 'Open'), onclick: async () => { try { const r = await api('/api/leveledit/runtime?name=' + encodeURIComponent(s.name)); rt.text = JSON.stringify(r.script, null, 2); renderTab(); rtUpdate(rt.text); } catch (e) { toast(e.message, true); } } }),
      el('button', { textContent: T('leveledit.rt.copy_to_game', 'Copy to game'), disabled: !writable(), onclick: async () => { try { const r = await api('/api/leveledit/runtime/deploy', { name: s.name }); S.runtime = r.runtime; toast(T('leveledit.rt.copied_to', 'Copied to ') + (r.deployed.done.join(' + ') || T('leveledit.rt.no_build_no_forgemods', 'no build (no ForgeMods folder)'))); renderTab(); } catch (e) { toast(e.message, true); } } }),
      el('button', { textContent: T('leveledit.rt.remove_from_game_2', 'Remove from game'), disabled: !writable(), onclick: async () => { try { const r = await api('/api/leveledit/runtime/undeploy', { name: s.name }); S.runtime = r.runtime; toast(T('leveledit.rt.removed_from_the_game', 'Removed from the game')); renderTab(); } catch (e) { toast(e.message, true); } } }),
      el('button', { textContent: T('settings.delete', 'Delete'), onclick: async () => { if (!(await ask(T('leveledit.rt.delete_script', 'Delete script'), T('leveledit.rt.delete_name_from_the_2', 'Delete "{name}" from the library{game}?', { name: s.name, game: writable() ? T('leveledit.rt.and_the_game', ' and the game') : '' }), T('settings.delete', 'Delete')))) return; try { const r = await api('/api/leveledit/runtime/delete', { name: s.name, removeDeployed: writable() }); S.runtime = r.runtime; renderTab(); } catch (e) { toast(e.message, true); } } }))));
  renderRtResult(); if (!rt.result) rtUpdate(rt.text);
}
const isNum = LC.isNum;
async function rtSave(deploy) {
  let script; try { script = JSON.parse($('#leTab textarea').value); } catch (e) { toast(T('leveledit.rt.not_valid_json', 'Not valid JSON: {message}', { message: e.message }), true); return; }
  const go = async ow => api('/api/leveledit/runtime/save', { script, overwrite: ow, deploy, builds: ['32', '64'] });
  try {
    let r; try { r = await go(false); } catch (e) { if (e.data && e.data.exists && await ask(T('leveledit.rt.replace', 'Replace?'), T('leveledit.rt.a_script_named_name', 'A script named "{name}" exists. Replace it? (The old one is backed up.)', { name: script.name }), T('mods.rt.replace', 'Replace'))) r = await go(true); else throw e; }
    S.runtime = r.runtime; toast(r.deployed ? T('leveledit.rt.saved_copied', 'Saved {saved} and copied to {where}', { saved: r.saved, where: r.deployed.done.join(' + ') || T('leveledit.rt.no_build', 'no build') }) : T('leveledit.rt.saved_script', 'Saved {saved}', { saved: r.saved })); renderTab();
  } catch (e) { toast(e.message, true); }
}

// ------------------------------------------------------------------ boot
async function boot() {
  buildTools(); buildTabs(); resize();
  for (const [id, key] of [['vGrid', 'grid'], ['vPaths', 'paths'], ['vIslands', 'islands'], ['vLight', 'light'], ['vLabels', 'labels']]) { const c = $('#' + id); c.checked = view[key]; c.onchange = () => { view[key] = c.checked; saveView(); dirtyDraw = true; }; }
  $('#zoomIn').onclick = () => zoomAt(1.25, cv.clientWidth / 2, cv.clientHeight / 2);
  $('#zoomOut').onclick = () => zoomAt(1 / 1.25, cv.clientWidth / 2, cv.clientHeight / 2);
  $('#zoomFit').onclick = fit;
  $('#undo').onclick = undo; $('#redo').onclick = redo;
  $('#saveLevel').onclick = () => saveLevel(false);
  $('#dupLevel').onclick = () => saveLevel(true);
  $('#buildBtn').onclick = doBuild;
  $('#newLevel').onclick = async () => { if (await confirmDiscard()) { setLevel(LC.newLevel(), null); toast(T('leveledit.new_level', 'New level')); } };
  $('#loadSample').onclick = async () => { const s = S.samples.find(x => x.name === $('#sampleSel').value); if (s && await confirmDiscard()) { setLevel(s.level, null); setDirty(true); toast(T('leveledit.rt.opened_sample', 'Opened sample {name} (save it under your own name)', { name: s.name })); } };
  $('#kitSearch').oninput = renderKit; $('#kitCat').onchange = renderKit;
  new ResizeObserver(resize).observe($('#leWrap'));
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  try { S = await api('/api/leveledit/state'); } catch (e) { toast(T('leveledit.rt.the_tool_server_did', 'The tool server did not answer: {message}', { message: e.message }), true); S = { gameRunning: false, samples: [], library: [], builds: [], installed: [], skeletons: [], runtime: [], cookedExists: false }; }
  const d = store.get('draft', null);
  if (d && d.level && typeof d.level === 'object') { L = d.level; loadedName = d.name || null; setDirty(false); toast(T('leveledit.rt.restored_your_last_session', 'Restored your last session')); }
  renderLibrary(); setTool(tool); recompute(); fit(); renderTab(); setStatus(); loadKit();
  window.addEventListener('resize', () => { resize(); });
  whenForge(f => {
    for (const [keys, label] of [[['Ctrl', 'S'], T('leveledit.rt.save_the_level', 'Save the level')], [['Ctrl', 'Z'], T('settings.rt.undo', 'Undo')], [['Ctrl', 'Y'], T('leveledit.redo', 'Redo')], [['Space'], T('leveledit.rt.hold_to_pan', 'Hold to pan')], [['+', '-'], T('leveledit.rt.zoom_in_and_out', 'Zoom in and out')], [['0'], T('leveledit.rt.fit_the_level', 'Fit the level')], [[T('settings.delete', 'Delete')], T('leveledit.rt.delete_the_selection', 'Delete the selection')], [['Esc'], T('leveledit.rt.cancel_and_deselect', 'Cancel and deselect')], [['[', ']'], T('leveledit.rt.rotate', 'Rotate')], [[T('leveledit.rt.arrow_keys', 'Arrow keys')], T('leveledit.rt.nudge_the_selection_shift', 'Nudge the selection (Shift for a quarter cell)')]]) f.registerShortcut({ keys, label, group: T('nav.leveledit.t', 'Level editor') });
    f.registerCommand({ id: 'le-save', title: T('leveledit.rt.level_editor_save_level', 'Level editor: save level'), group: T('nav.leveledit.t', 'Level editor'), run: () => $('#saveLevel').click() });
    f.registerCommand({ id: 'le-build', title: T('leveledit.rt.level_editor_build_map', 'Level editor: build map'), group: T('nav.leveledit.t', 'Level editor'), keywords: 'package generate', run: () => $('#buildBtn').click() });
    f.registerCommand({ id: 'le-new', title: T('leveledit.rt.level_editor_new_level', 'Level editor: new level'), group: T('nav.leveledit.t', 'Level editor'), run: () => $('#newLevel').click() });
    f.registerCommand({ id: 'le-fit', title: T('leveledit.rt.level_editor_fit_the', 'Level editor: fit the level in view'), group: T('nav.leveledit.t', 'Level editor'), run: () => fit() });
    renderLibrary();
  });
  requestAnimationFrame(frame);
  const q = new URLSearchParams(location.search);
  if (q.get('level')) openLibrary(q.get('level'));
  setInterval(async () => { try { const s = await api('/api/leveledit/state'); const was = S.gameRunning; S.gameRunning = s.gameRunning; if (was !== s.gameRunning) { setStatus(); renderTab(); } } catch { /* offline */ } }, 5000);
}
boot();
