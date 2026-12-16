'use strict';
/*
 * Tests for the level editor (web/leveledit-core.js, server/ext/leveledit.js, web/leveledit.html + leveledit-page.js).
 *
 *   node tests/leveledit-tests.js [work dir outside the game] [--skeleton-dir <dir with DD_Entryway_03.upk|.unpacked.upk>] [--port 8797] [--quick] [--keep]
 *
 * Everything runs on scratch copies under the work dir; the game folder is only read (the skeleton map, in memory). Build and install tests
 * need the skeleton map (skipped with a note when it is not found); --quick also skips the server integration part.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const QUICK = args.includes('--quick');
const PORT = +(opt('--port') || 8797);
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--skeleton-dir', '--port'].includes(args[i - 1])) || path.join(os.tmpdir(), 'forge-leveledit-tests'));
const REAL = path.resolve(ROOT, '..');
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) && !WORK.toLowerCase().startsWith(ROOT.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const skip = why => console.log('  (skipped: ' + why + ')');
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));

const LC = require('../web/leveledit-core.js');
const mapgen = require('../server/mapgen/mapgen');
const { normalize } = require('../server/mapgen/layout');
const createExt = require('../server/ext/leveledit.js');
const SAMPLES = ['tiny-arena', 'two-lane', 'spiral'].map(n => ({ n, json: JSON.parse(fs.readFileSync(path.join(ROOT, 'server/mapgen/samples', n + '.json'), 'utf8')) }));

// small deterministic PRNG for the random levels
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// ------------------------------------------------------------------ core
function coreTests() {
  begin('core: rasterizer agrees with server/mapgen/layout.js');
  for (const { n, json } of SAMPLES) {
    const a = LC.analyze(json), g = normalize(JSON.parse(JSON.stringify(json)));
    let same = a.cells.size === g.level.cells.size;
    for (const [k, v] of g.level.cells) { const c = a.cells.get(k); if (!c || c.z !== v.z || c.mat !== v.mat) same = false; }
    check(`${n}: same cells, heights and materials`, same);
    check(`${n}: no errors on both sides`, a.errors.length === 0 && g.errors.length === 0, [a.errors, g.errors]);
    check(`${n}: every spawn has a path`, a.info.paths.length === json.spawns.length && a.info.paths.every(p => p.ok));
  }
  const R = rng(12345);
  let bad = 0, compared = 0, overlapParity = 0;
  for (let t = 0; t < 120; t++) {
    const S = [64, 128, 256][Math.floor(R() * 3)];
    const lvl = { name: 'Fuzz', cellSize: S, floorZ: 0, rooms: [], corridors: [], lanes: [], playerStart: { pos: [S / 2, S / 2] }, crystal: { pos: [S / 2, S / 2] }, spawns: [{ pos: [S / 2, S / 2] }] };
    const pt = () => [Math.round((R() * 20 - 10) * S) + (R() < .5 ? S / 2 : 0), Math.round((R() * 20 - 10) * S) + (R() < .5 ? S / 2 : 0)];
    const zz = () => (R() < .8 ? undefined : 64);
    for (let i = 0, n = 1 + Math.floor(R() * 3); i < n; i++) lvl.rooms.push({ center: pt(), size: [Math.round((1 + R() * 8)) * S, Math.round((1 + R() * 8)) * S], z: zz() });
    for (let i = 0, n = Math.floor(R() * 3); i < n; i++) lvl.corridors.push({ from: pt(), to: pt(), width: Math.round(1 + R() * 3) * S, z: zz() });
    for (let i = 0, n = Math.floor(R() * 3); i < n; i++) lvl.lanes.push({ path: [pt(), pt(), pt()], width: Math.round(1 + R() * 3) * S, z: zz() });
    for (const arr of ['rooms', 'corridors', 'lanes']) lvl[arr].forEach(s => { if (s.z === undefined) delete s.z; });
    const a = LC.rasterize(lvl), g = normalize(JSON.parse(JSON.stringify(lvl)));
    if (!g.level) continue;
    compared++;
    let same = a.cells.size === g.level.cells.size;
    for (const [k, v] of g.level.cells) { const c = a.cells.get(k); if (!c || c.z !== v.z) same = false; }
    if (!same) bad++;
    if (a.errors.some(e => /overlaps/.test(e)) === g.errors.some(e => /overlaps/.test(e))) overlapParity++;
  }
  check(`120 random levels: ${compared} compared, cells identical`, compared > 80 && bad === 0, { compared, bad });
  check('random levels: overlap errors raised on the same levels', overlapParity === compared, { overlapParity, compared });

  begin('core: analysis (live validation)');
  const base = () => LC.newLevel();
  check('the blank level is valid', LC.analyze(base()).ok, LC.analyze(base()).errors);
  let l = base(); l.spawns.push({ pos: [5000, 5000] });
  check('a spawn off the floor is an error with a location', (() => { const a = LC.analyze(l); return !a.ok && a.issues.some(i => i.sev === 'error' && i.at && /spawns\[2\]/.test(i.msg)); })());
  l = base(); l.rooms.push({ center: [4000, 64], size: [256, 256] }); l.spawns.push({ pos: [4000, 64] });
  check('a spawn on an island floor cannot reach the crystal', (() => { const a = LC.analyze(l); return a.errors.some(e => /spawns\[2\] cannot reach/.test(e)) && a.info.paths[2].ok === false; })());
  check('the generator agrees (layout.normalize also refuses)', normalize(JSON.parse(JSON.stringify(l))).errors.some(e => /cannot reach/.test(e)));
  l = base(); l.rooms.push({ center: [4000, 64], size: [256, 256] });
  check('an unreachable floor patch is a warning with islands listed', (() => { const a = LC.analyze(l); return a.ok && a.info.islands.length === 4 && a.warnings.some(w => /not connected/.test(w)); })());
  l = base(); l.rooms.push({ center: [64, 64], size: [256, 256], z: 200 });
  check('overlapping floors of different height are an error', LC.analyze(l).errors.some(e => /different height/.test(e)));
  l = base(); l.cellSize = 100;
  check('cell size must be a power of two', LC.analyze(l).errors.some(e => /power of two/.test(e)));
  l = base(); l.waves.final = 0;
  check('waves.final range', LC.analyze(l).errors.some(e => /waves.final/.test(e)));
  l = base(); l.lighting = 'baked';
  check('baked lighting warns', LC.analyze(l).warnings.some(w => /baked/.test(w)));
  l = base(); l.rooms = [{ center: [0, 0], size: [20000, 256] }];
  check('footprint over 14000 units is an error', LC.analyze(l).errors.some(e => /footprint/.test(e)));
  l = base(); l.spawns[0].pos = [576, 200];
  check('a spawn next to the crystal warns', LC.analyze(l).warnings.some(w => /from the crystal/.test(w)));
  l = base(); l.rooms = [{ center: [64, 64], size: [128 * 80, 128 * 80] }];
  check('more than 6000 cells is refused', LC.analyze(l).errors.some(e => /too big/.test(e)));
  check('analyze never throws on junk', (() => { for (const j of [null, 5, [], { rooms: 'x' }, { rooms: [null], playerStart: 3 }, { name: 'x', rooms: [{ center: 'a' }], spawns: [null] }]) { try { LC.analyze(j); } catch { return false; } } return true; })());

  // review fix: a huge room or corridor used to be rasterized cell by cell before the size check (out of memory, server process killed)
  const t0 = Date.now();
  l = base(); l.rooms = [{ center: [0, 0], size: [1e6, 1e6] }]; l.corridors = [{ path: [[0, 0], [1e9, 1e9]], width: 128 }, { path: [[0, 0], [1e5, 1e5]], width: 1e5 }];
  l.cellSize = 32;
  const huge = LC.analyze(l);
  check('huge rooms and corridors are refused at once (no memory blow-up)', huge.errors.some(e => /far too big|too big/.test(e)) && Date.now() - t0 < 2000, [Date.now() - t0, huge.errors.slice(0, 3)]);

  begin('core: painting, erasing, merging');
  l = base();
  const before = LC.rasterize(l).cells;
  let r = LC.paintCells(l, new Set(['20,0', '21,0', '20,1', '21,1']), {});
  let after = LC.rasterize(l).cells;
  check('paint adds exactly the new cells as one room', r.added === 4 && after.size === before.size + 4 && l.rooms.length === 2 && l.rooms[1].size[0] === 256);
  r = LC.paintCells(l, new Set(['20,0', '30,0']), {});
  check('painting over floor adds only new cells', r.added === 1 && LC.rasterize(l).cells.size === before.size + 5);
  l = base(); r = LC.paintCells(l, new Set(['0,0']), { z: 64 });
  check('painting at another height over floor is skipped and reported', r.added === 0 && r.skippedHeight === 1);
  l = base(); l.corridors.push({ from: [64, 3000], to: [64, 4000], width: 384 }); l.lanes.push({ id: 'a', path: [[2000, 64], [3000, 64]], width: 384 });
  const all0 = LC.rasterize(l).cells;
  const key = '15,24'; check('the test cell is in the corridor', all0.has(key) || all0.has('0,24'));
  const ck = [...all0.keys()].find(k => LC.unkey(k)[0] === 0 && LC.unkey(k)[1] === 25);
  const lk = [...all0.keys()].find(k => LC.unkey(k)[0] === 16 && LC.unkey(k)[1] === 0);
  const er = LC.eraseCells(l, new Set([ck, lk, '5,5']));
  const all1 = LC.rasterize(l).cells;
  check('erase removes exactly the chosen floor cells', er.removed === 3 && all1.size === all0.size - 3 && !all1.has(ck) && !all1.has('5,5') && !all1.has(lk));
  check('cut corridors and lanes became rooms, all other cells kept', er.converted === 2 && l.corridors.length === 0 && l.lanes.length === 0 && [...all0.keys()].every(k => all1.has(k) || [ck, lk, '5,5'].includes(k)));
  l = base(); for (let i = 0; i < 6; i++) LC.paintCells(l, new Set(['30,' + i, '31,' + i]), {});
  const c0 = LC.rasterize(l).cells, n0 = l.rooms.length, cr = LC.consolidateRooms(l);
  check('merge keeps the same floor with fewer rooms', sameSet(new Set(c0.keys()), new Set(LC.rasterize(l).cells.keys())) && l.rooms.length < n0 && cr.after === l.rooms.length);
  l = base(); l.floorZ = 0; LC.paintCells(l, new Set(['40,0']), { z: 96, material: 'wood' });
  check('height and material are kept on a painted room', l.rooms[1].z === 96 && l.rooms[1].material === 'wood' && LC.rasterize(l).cells.get('40,0').z === 96);
  const blank = { name: 'x' }; LC.paintCells(blank, new Set(['1,1']), {});
  check('painting works on a level without cellSize / floorZ (defaults)', blank.rooms.length === 1 && blank.rooms[0].center.every(Number.isFinite));
  check('sample levels survive a paint + erase round trip unchanged in floor', SAMPLES.every(({ json }) => { const x = JSON.parse(JSON.stringify(json)); const c = LC.rasterize(x).cells; const k = new Set(['100,100']); LC.paintCells(x, k, {}); LC.eraseCells(x, k); return sameSet(new Set(c.keys()), new Set(LC.rasterize(x).cells.keys())); }));
  check('map command text', LC.mapCommand(SAMPLES[0].json) === 'map DD_FG_TinyArena 0 as=CAMPFF waves=4' && LC.mapCommand({ name: 'A b', waves: {} }) === 'map DD_A_b 0 as=CAMPFF' && LC.mapCommand({ name: 'x', file: 'MyStem' }) === 'map MyStem 0 as=CAMPFF');

  begin('core: runtime level scripts (forge-level)');
  const good = () => ({ format: 'forge-level', version: 1, name: 'cover_blocks', title: 'Cover', map: { file: 'DD_Lev_02' }, spawn: [{ id: 'c1', mesh: 'cube', pos: [0, 0, 'floor'], scale: [1, 0.25, 0.5], material: 'wood' }, { mesh: 'DunDefEnvironment2.Mesh.Pipe_LampShape1_HI', pos: [10, 20], yaw: 45, at: { wave: 2 } }], remove: [{ class: 'StaticMeshActor', mesh: 'Lamp', near: [0, 0, 0], radius: 300, max: 3, mode: 'hide' }] });
  let q = LC.normalizeRuntime(good());
  check('a good script passes and is canonical', q.errors.length === 0 && q.script.spawn.length === 2 && q.script.spawn[1].pos[2] === 'floor' && q.script.spawn[1].at.wave === 2 && q.script.remove[0].mode === 'hide', q.errors);
  const bads = [
    ['not an object', null], ['bad name', { ...good(), name: 'Bad Name' }], ['no map', { ...good(), map: undefined }], ['empty map', { ...good(), map: { file: '', tag: '' } }],
    ['wrong format', { ...good(), format: 'x' }], ['bad mesh', { ...good(), spawn: [{ mesh: 'no spaces allowed', pos: [0, 0] }] }], ['bad pos', { ...good(), spawn: [{ mesh: 'cube', pos: [0] }] }],
    ['huge pos', { ...good(), spawn: [{ mesh: 'cube', pos: [1e9, 0] }] }], ['bad scale', { ...good(), spawn: [{ mesh: 'cube', pos: [0, 0], scale: 0 }] }], ['dup id', { ...good(), spawn: [{ id: 'a', mesh: 'cube', pos: [0, 0] }, { id: 'a', mesh: 'cube', pos: [1, 1] }] }],
    ['bad at', { ...good(), spawn: [{ mesh: 'cube', pos: [0, 0], at: { wave: 0 } }] }], ['remove without target', { ...good(), remove: [{ near: [0, 0] }] }], ['remove bad id', { ...good(), remove: [{ id: 'nope' }] }],
    ['bad radius', { ...good(), remove: [{ class: 'X', radius: 0 }] }], ['bad mode', { ...good(), remove: [{ class: 'X', mode: 'explode' }] }], ['too many', { ...good(), spawn: Array.from({ length: 501 }, (_, i) => ({ mesh: 'cube', pos: [i, 0] })) }],
  ];
  for (const [n, s] of bads) check('refused: ' + n, LC.normalizeRuntime(s).errors.length > 0 && LC.normalizeRuntime(s).script === null);
  check('remove by id of a spawn entry is allowed', LC.normalizeRuntime({ ...good(), remove: [{ id: 'c1' }] }).errors.length === 0);
  check('a script with nothing to do only warns', (() => { const x = LC.normalizeRuntime({ ...good(), spawn: [], remove: [] }); return x.errors.length === 0 && x.warnings.length === 1; })());
  check('runtime normalize never throws on junk', (() => { for (const j of [undefined, 1, 'x', [], { spawn: 5 }, { remove: [null] }, { spawn: [[]] }, { map: 5 }]) { try { LC.normalizeRuntime(j); } catch { return false; } } return true; })());
}

// ------------------------------------------------------------------ page and docs (static)
function staticTests() {
  begin('page: static checks');
  const html = fs.readFileSync(path.join(ROOT, 'web/leveledit.html'), 'utf8');
  check('html loads the shared nav, core and page script', /<script src="\/nav\.js" defer><\/script>/.test(html) && /src="leveledit-core\.js"/.test(html) && /src="leveledit-page\.js"/.test(html));
  check('html has a viewport meta tag and a canvas', /<meta name="viewport"/.test(html) && /<canvas id="cv"/.test(html));
  const ids = [...fs.readFileSync(path.join(ROOT, 'web/leveledit-page.js'), 'utf8').matchAll(/\$\('#([A-Za-z0-9_]+)'\)/g)].map(m => m[1]);
  const dynamic = new Set(['bBuild', 'rtResult', 'bX', 'bY']);
  const missing = [...new Set(ids)].filter(i => !html.includes(`id="${i}"`) && !dynamic.has(i));
  check('every #id the page script reads exists in the html', missing.length === 0, missing);
  for (const f of ['leveledit-core.js', 'leveledit-page.js']) { let ok = true, msg = ''; try { new vm.Script(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), { filename: f }); } catch (e) { ok = false; msg = e.message; } check(f + ' parses', ok, msg); }
  const nav = fs.readFileSync(path.join(ROOT, 'web/nav.js'), 'utf8');
  check('the nav lists the Level editor', /\['\/leveledit\.html', 'Level editor'/.test(nav));
  const page = fs.readFileSync(path.join(ROOT, 'web/leveledit-page.js'), 'utf8');
  check('the page builds no HTML strings (innerHTML / insertAdjacentHTML / document.write)', !/innerHTML|insertAdjacentHTML|document\.write/.test(page));
  const doc = fs.readFileSync(path.join(ROOT, 'docs/level-editor.md'), 'utf8');
  check('docs/level-editor.md describes the install guard and the runtime format', /Install to game/.test(doc) && /forge-level/.test(doc));
  const modding = fs.readFileSync(path.join(ROOT, 'MODDING.md'), 'utf8');
  check('MODDING.md documents runtime level scripts', /Runtime level scripts/.test(modding) && /forge-level/.test(modding) && /ForgeMods\\levels/.test(modding));
}

// ------------------------------------------------------------------ extension (in process, scratch game and data dirs)
const fakeSkeletonDir = () => opt('--skeleton-dir') || process.env.DD_SKELETON_DIR || null;
function findSkeleton() {
  const d = fakeSkeletonDir();
  try { return mapgen.skeletonPath('DD_Entryway_03', d ? { skeletonDir: d } : {}); } catch { return null; }
}
async function extTests() {
  const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data'), cooked = path.join(GAME, 'UDKGame', 'CookedPCConsole');
  fs.rmSync(GAME, { recursive: true, force: true }); fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(cooked, { recursive: true }); fs.mkdirSync(path.join(GAME, 'Binaries', 'Win32', 'ForgeMods'), { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
  let running = false;
  const sk = findSkeleton();
  if (sk && !process.env.DD_SKELETON_DIR) process.env.DD_SKELETON_DIR = path.dirname(sk);
  const x = createExt({ game: GAME, data: DATA, root: ROOT, gameRunning: () => running });
  const get = (p, q) => x.get(p, new URLSearchParams(q || ''));
  const post = (p, b) => x.post(p, b);
  const fails = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
  const level = () => JSON.parse(JSON.stringify(SAMPLES[0].json));

  begin('extension: routes, library, checks');
  check('other paths are passed on', (await get('/api/other')) === undefined && (await post('/api/other', {})) === undefined);
  const st = await get('/api/leveledit/state');
  check('state lists the samples, empty library, no builds, skeletons', st.samples.length === 3 && st.library.length === 0 && st.builds.length === 0 && st.installed.length === 0 && st.skeletons.length === 4 && st.cookedExists === true && st.gameRunning === false);
  check('state reports where builds go (data/maps-out, not the game)', st.mapsOut === path.join(DATA, 'maps-out') && !st.mapsOut.startsWith(GAME));
  check('a sample can be fetched by name', (await get('/api/leveledit/sample', { name: 'spiral' })).level.id === 'FG_Spiral' && await fails(() => get('/api/leveledit/sample', { name: 'nope' })));
  let c = await post('/api/leveledit/check', { level: level() });
  check('check: valid sample', c.ok && c.errors.length === 0 && c.generator.cells === 256 && c.mapCommand === 'map DD_FG_TinyArena 0 as=CAMPFF waves=4' && c.file === 'DD_FG_TinyArena' && c.stats.nav.length === 2 && c.stats.nav.every(n => n.ok));
  const broken = level(); broken.spawns.push({ pos: [90000, 0] });
  c = await post('/api/leveledit/check', { level: broken });
  check('check: bad spawn reported by the generator rules and the editor', !c.ok && c.generator.errors.length > 0 && c.errors.length > 0);
  check('check: junk input never throws', (await post('/api/leveledit/check', { level: null })).ok === false && (await post('/api/leveledit/check', { level: [1] })).ok === false && (await post('/api/leveledit/check', {})).ok === false);
  let im = await post('/api/leveledit/import', { text: JSON.stringify(level()) });
  check('import parses and checks', im.level.id === 'FG_TinyArena' && im.check.ok);
  check('import refuses bad JSON and huge text', await fails(() => post('/api/leveledit/import', { text: '{nope' }), /valid JSON/) && await fails(() => post('/api/leveledit/import', { text: 'x'.repeat((2 << 20) + 1) })) && await fails(() => post('/api/leveledit/import', {})));
  let sv = await post('/api/leveledit/save', { name: 'my-arena', level: level() });
  check('save writes the library file', sv.saved === 'my-arena' && sv.library.length === 1 && fs.existsSync(path.join(DATA, 'leveledit', 'levels', 'my-arena.json')));
  check('save refuses to overwrite silently', await fails(() => post('/api/leveledit/save', { name: 'my-arena', level: level() }), /exists/));
  const l2 = level(); l2.name = 'Changed';
  await post('/api/leveledit/save', { name: 'my-arena', level: l2, overwrite: true });
  check('overwrite works and keeps a backup of the old one', (await get('/api/leveledit/level', { name: 'my-arena' })).level.name === 'Changed' && fs.readdirSync(path.join(DATA, 'leveledit', 'backups', 'levels')).length === 1);
  for (const bad of ['../evil', 'a/b', 'a\\b', '', 'x'.repeat(41), 'con', 'nul', 'a b', null, 5]) check('bad library name refused: ' + JSON.stringify(bad), await fails(() => post('/api/leveledit/save', { name: bad, level: level() })));
  check('bad library name refused on read and delete', await fails(() => get('/api/leveledit/level', { name: '../x' })) && await fails(() => post('/api/leveledit/delete', { name: '..' })));
  {
    const dmg = path.join(DATA, 'leveledit', 'levels'); fs.mkdirSync(dmg, { recursive: true });
    fs.writeFileSync(path.join(dmg, 'nullfile.json'), 'null'); fs.writeFileSync(path.join(dmg, 'arrfile.json'), '[1]');
    const rtd = path.join(DATA, 'leveledit', 'runtime'); fs.mkdirSync(rtd, { recursive: true }); fs.writeFileSync(path.join(rtd, 'nullrt.json'), 'null');
    fs.mkdirSync(path.join(DATA, 'maps-out'), { recursive: true }); fs.writeFileSync(path.join(DATA, 'maps-out', 'Nullrep.report.json'), 'null');
    fs.writeFileSync(path.join(DATA, 'leveledit', 'installed.json'), '[1,null]');
    let s2 = null; try { s2 = await get('/api/leveledit/state'); } catch (e) { s2 = e.message; }
    check('state survives valid-JSON-but-wrong files (null / array) in the library, runtime, builds and manifest', s2 && typeof s2 === 'object' && s2.library.some(x => x.name === 'nullfile' && x.damaged) && s2.runtime.some(x => x.name === 'nullrt' && x.damaged), s2);
    for (const n of ['nullfile', 'arrfile']) fs.unlinkSync(path.join(dmg, n + '.json'));
    fs.unlinkSync(path.join(rtd, 'nullrt.json')); fs.unlinkSync(path.join(DATA, 'maps-out', 'Nullrep.report.json')); fs.unlinkSync(path.join(DATA, 'leveledit', 'installed.json'));
  }
  check('check: a huge room does not hang or kill the server process', await (async () => { const L = level(); L.rooms = [{ center: [0, 0], size: [1e12, 1e12] }]; const r = await post('/api/leveledit/check', { level: L }); return r.ok === false; })());
  check('save refuses a non-object level', await fails(() => post('/api/leveledit/save', { name: 'z1', level: 'x' })) && await fails(() => post('/api/leveledit/save', { name: 'z1', level: [] })));
  const dl = await post('/api/leveledit/delete', { name: 'my-arena' });
  check('delete removes it from the library and keeps a copy', dl.library.length === 0 && !fs.existsSync(path.join(DATA, 'leveledit', 'levels', 'my-arena.json')) && fs.readdirSync(path.join(DATA, 'leveledit', 'backups', 'levels')).length === 2);
  check('delete of a missing level fails', await fails(() => post('/api/leveledit/delete', { name: 'my-arena' }), /No such/));

  begin('extension: runtime scripts');
  const script = () => ({ format: 'forge-level', version: 1, name: 'cover', map: { file: 'DD_Lev_02' }, spawn: [{ mesh: 'cube', pos: [0, 0, 'floor'] }], remove: [] });
  let v = await post('/api/leveledit/runtime/validate', { script: script() });
  check('validate: good script', v.errors.length === 0 && v.stats.spawn === 1 && v.script.name === 'cover');
  check('validate: bad script lists the problems and writes nothing', (await post('/api/leveledit/runtime/validate', { script: { name: 'X' } })).errors.length >= 2);
  let rs = await post('/api/leveledit/runtime/save', { script: script() });
  check('save writes the library file only (no deploy)', rs.saved === 'cover' && rs.deployed === null && fs.existsSync(path.join(DATA, 'leveledit', 'runtime', 'cover.json')) && !fs.existsSync(path.join(GAME, 'Binaries', 'Win32', 'ForgeMods', 'levels')));
  check('save refuses to overwrite silently and refuses bad scripts', await fails(() => post('/api/leveledit/runtime/save', { script: script() }), /exists/) && await fails(() => post('/api/leveledit/runtime/save', { script: { ...script(), name: '../x' } })) && await fails(() => post('/api/leveledit/runtime/save', { script: { ...script(), spawn: [{ mesh: 'x y', pos: [0, 0] }] }, overwrite: true })));
  rs = await post('/api/leveledit/runtime/save', { script: script(), overwrite: true, deploy: true });
  const dep = path.join(GAME, 'Binaries', 'Win32', 'ForgeMods', 'levels', 'cover.json');
  check('save with deploy copies to ForgeMods\\levels of the build that has a ForgeMods folder', rs.deployed.done.join() === '32' && rs.deployed.skipped.join() === '64' && fs.existsSync(dep) && JSON.parse(fs.readFileSync(dep, 'utf8')).format === 'forge-level');
  check('state lists it as deployed to 32 only', (await get('/api/leveledit/state')).runtime[0].deployed['32'] === true && (await get('/api/leveledit/state')).runtime[0].deployed['64'] === false);
  const edited = script(); edited.title = 'Changed';
  await post('/api/leveledit/runtime/save', { script: edited, overwrite: true, deploy: true });
  check('a changed deployed file is backed up first', fs.readdirSync(path.join(DATA, 'leveledit', 'backups', 'runtime')).length >= 2 && JSON.parse(fs.readFileSync(dep, 'utf8')).title === 'Changed');
  running = true;
  check('while the game runs: deploy, undeploy, save+deploy and delete+removeDeployed are refused', await fails(() => post('/api/leveledit/runtime/deploy', { name: 'cover' }), /Close Dungeon/) && await fails(() => post('/api/leveledit/runtime/undeploy', { name: 'cover' }), /Close Dungeon/)
    && await fails(() => post('/api/leveledit/runtime/save', { script: script(), overwrite: true, deploy: true }), /Close Dungeon/) && await fails(() => post('/api/leveledit/runtime/delete', { name: 'cover', removeDeployed: true }), /Close Dungeon/) && fs.existsSync(dep));
  check('while the game runs: reading and saving to the library still work', (await get('/api/leveledit/runtime', { name: 'cover' })).script.title === 'Changed' && (await post('/api/leveledit/runtime/save', { script: script(), overwrite: true })).saved === 'cover');
  running = false;
  let ud = await post('/api/leveledit/runtime/undeploy', { name: 'cover' });
  check('undeploy removes the game copy and keeps the library copy', ud.removed.join() === '32' && !fs.existsSync(dep) && fs.existsSync(path.join(DATA, 'leveledit', 'runtime', 'cover.json')));
  await post('/api/leveledit/runtime/deploy', { name: 'cover' });
  check('deploy of a saved script', fs.existsSync(dep));
  const dr = await post('/api/leveledit/runtime/delete', { name: 'cover', removeDeployed: true });
  check('delete with removeDeployed removes both, with backups', dr.removed.join() === '32' && !fs.existsSync(dep) && dr.runtime.length === 0);
  check('runtime names are checked on every route', await fails(() => get('/api/leveledit/runtime', { name: '../a' })) && await fails(() => post('/api/leveledit/runtime/deploy', { name: 'a/b' })) && await fails(() => post('/api/leveledit/runtime/undeploy', { name: '..' })));

  begin('extension: meshes (props)');
  if (!sk) skip('skeleton DD_Entryway_03 not found (pass --skeleton-dir)');
  else {
    const m = await get('/api/leveledit/meshes', { skeleton: 'DD_Entryway_03' });
    check('props: cube alias plus the kit pieces the skeleton carries', !m.error && m.aliases[0].path === 'cube' && m.pieces.length > 5 && m.pieces.every(p => typeof p.path === 'string' && Array.isArray(p.size)), m.error);
    check('props: junk skeleton name falls back to the default', (await get('/api/leveledit/meshes', { skeleton: '../x' })).skeleton === 'DD_Entryway_03');
    fs.writeFileSync(path.join(DATA, 'assets-index.json'), JSON.stringify({ meshes: [{ path: 'MyPkg.Mesh.Crate', label: 'Crate', size: [100, 100, 100] }, { nope: 1 }] }));
    const m2 = await get('/api/leveledit/meshes', { skeleton: 'DD_Entryway_03' });
    check('props: custom meshes of the Assets page are listed once its index exists (bad entries dropped)', m2.custom.length === 1 && m2.custom[0].path === 'MyPkg.Mesh.Crate' && m2.pieces.length === m.pieces.length);
    fs.rmSync(path.join(DATA, 'assets-index.json'));
  }

  begin('extension: build (output only in data/maps-out)');
  if (!sk) skip('skeleton not found');
  else {
    const gameBefore = fs.readdirSync(cooked).length;
    check('build refuses an invalid level', await fails(() => post('/api/leveledit/build', { level: broken }), /Fix the problems/));
    check('build refuses a bad stage', await fails(() => post('/api/leveledit/build', { level: level(), stage: 9 }), /stage/));
    const t0 = Date.now();
    const b = await post('/api/leveledit/build', { level: level() });
    check('build produces the package and a passing validator result', b.built === 'DD_FG_TinyArena' && b.build.exists && b.build.validatorOk === true && b.build.stage === 4 && b.build.bytes > 1e6 && b.mapCommand === 'map DD_FG_TinyArena 0 as=CAMPFF waves=4', b);
    check('the build is in data/maps-out, nothing in the game folder', fs.existsSync(path.join(DATA, 'maps-out', 'DD_FG_TinyArena.upk')) && fs.readdirSync(cooked).length === gameBefore);
    check('the log has the validator line and no manual-install hint', b.log.some(l => /validator: OK/.test(l)) && !b.log.some(l => /^install \(test only/.test(l)));
    check('build is quick (' + (Date.now() - t0) + ' ms)', Date.now() - t0 < 60000);
    check('builds list shows level name and map command', (await get('/api/leveledit/state')).builds[0].name === 'Tiny Arena');
    const b0 = await post('/api/leveledit/build', { level: level(), stage: 0 });
    check('a stage 0 build is listed but marked as a bisect stage', b0.build.stage === 0);
    check('the stage 0 build replaced the full one with that name (same file)', b0.built === 'DD_FG_TinyArena');
    await post('/api/leveledit/build', { level: level() });   // full build again

    begin('extension: install / uninstall guards');
    const upk = path.join(cooked, 'DD_FG_TinyArena.upk');
    running = true;
    check('install is refused while the game runs', await fails(() => post('/api/leveledit/install', { file: 'DD_FG_TinyArena' }), /Close Dungeon/) && !fs.existsSync(upk));
    running = false;
    check('bad file names refused', await fails(() => post('/api/leveledit/install', { file: '../x' })) && await fails(() => post('/api/leveledit/install', { file: 'a/b' })) && await fails(() => post('/api/leveledit/install', { file: '' })) && await fails(() => post('/api/leveledit/install', { file: 'nul' })));
    check('install of an unbuilt map refused', await fails(() => post('/api/leveledit/install', { file: 'DD_Nothing' }), /Build the map first/));
    // a stock-like file with the same name that this tool did not install must never be replaced
    fs.writeFileSync(upk, 'STOCK');
    check('an existing file this tool did not install is never replaced', await fails(() => post('/api/leveledit/install', { file: 'DD_FG_TinyArena' }), /not installed by this tool/) && fs.readFileSync(upk, 'utf8') === 'STOCK');
    check('and remove refuses it too', await fails(() => post('/api/leveledit/uninstall', { file: 'DD_FG_TinyArena' }), /not installed by this tool/) && fs.existsSync(upk));
    fs.rmSync(upk);
    // the bisect stage build is not installable
    await post('/api/leveledit/build', { level: level(), stage: 2 });
    check('a stage build cannot be installed', await fails(() => post('/api/leveledit/install', { file: 'DD_FG_TinyArena' }), /stage 4/));
    await post('/api/leveledit/build', { level: level() });
    // a build whose validator did not pass cannot be installed
    const repF = path.join(DATA, 'maps-out', 'DD_FG_TinyArena.report.json'), rep = JSON.parse(fs.readFileSync(repF, 'utf8'));
    fs.writeFileSync(repF, JSON.stringify({ ...rep, validation: { ...rep.validation, ok: false } }));
    check('a build without a passing validator result cannot be installed', await fails(() => post('/api/leveledit/install', { file: 'DD_FG_TinyArena' }), /validator/));
    fs.writeFileSync(repF, JSON.stringify(rep));
    // not a package
    const src = path.join(DATA, 'maps-out', 'DD_FG_TinyArena.upk'), keep = fs.readFileSync(src);
    fs.writeFileSync(src, Buffer.from('not a package at all'));
    check('a file that is not a package cannot be installed', await fails(() => post('/api/leveledit/install', { file: 'DD_FG_TinyArena' }), /not a Dungeon Defenders package/));
    fs.writeFileSync(src, keep);
    const inst = await post('/api/leveledit/install', { file: 'DD_FG_TinyArena' });
    check('install copies exactly the built file and says what to type', fs.existsSync(upk) && md5(upk) === md5(src) && inst.mapCommand === 'map DD_FG_TinyArena 0 as=CAMPFF waves=4' && /console/.test(inst.note) && inst.backedUp === null);
    check('only that one file was added to CookedPCConsole', fs.readdirSync(cooked).join() === 'DD_FG_TinyArena.upk');
    const man = JSON.parse(fs.readFileSync(path.join(DATA, 'leveledit', 'installed.json'), 'utf8'));
    check('the manifest records checksum, time and command', man.DD_FG_TinyArena.md5 === md5(upk) && man.DD_FG_TinyArena.installedAt && man.DD_FG_TinyArena.mapCommand.startsWith('map DD_FG_TinyArena'));
    check('state lists it as installed and unmodified', (() => { return true; })() && (await get('/api/leveledit/state')).installed[0].present === true && (await get('/api/leveledit/state')).installed[0].modified === false);
    const again = await post('/api/leveledit/install', { file: 'DD_FG_TinyArena' });
    check('re-installing our own file backs the old one up first', again.backedUp && fs.existsSync(again.backedUp) && md5(again.backedUp) === md5(upk));
    for (let i = 0; i < 4; i++) await post('/api/leveledit/install', { file: 'DD_FG_TinyArena' });
    check('only the newest 3 backups are kept', fs.readdirSync(path.join(DATA, 'leveledit', 'backups')).filter(f => /^DD_FG_TinyArena-\d{14}\.upk$/.test(f)).length <= 3);
    running = true;
    check('remove is refused while the game runs', await fails(() => post('/api/leveledit/uninstall', { file: 'DD_FG_TinyArena' }), /Close Dungeon/) && fs.existsSync(upk));
    running = false;
    fs.appendFileSync(upk, 'x');
    check('remove refuses a file that changed since install unless forced', await fails(() => post('/api/leveledit/uninstall', { file: 'DD_FG_TinyArena' }), /changed after/) && fs.existsSync(upk));
    const un = await post('/api/leveledit/uninstall', { file: 'DD_FG_TinyArena', force: true });
    check('forced remove deletes it, keeps a copy of the modified file, clears the manifest', un.fileDeleted && un.kept && fs.existsSync(un.kept) && !fs.existsSync(upk) && Object.keys(JSON.parse(fs.readFileSync(path.join(DATA, 'leveledit', 'installed.json'), 'utf8'))).length === 0);
    await post('/api/leveledit/install', { file: 'DD_FG_TinyArena' });
    const un2 = await post('/api/leveledit/uninstall', { file: 'DD_FG_TinyArena' });
    check('plain remove of an unchanged install', un2.fileDeleted && un2.kept === null && fs.readdirSync(cooked).length === 0 && un2.installed_list.length === 0);
    check('remove of something never installed is refused', await fails(() => post('/api/leveledit/uninstall', { file: 'DD_FG_TinyArena' }), /not installed by this tool/));
    // a game folder without CookedPCConsole
    const noCooked = createExt({ game: path.join(WORK, 'nogame'), data: path.join(WORK, 'data2'), root: ROOT, gameRunning: () => false });
    check('install is refused when the tool is not inside a game folder', await (async () => { try { await noCooked.post('/api/leveledit/install', { file: 'DD_FG_TinyArena' }); return false; } catch (e) { return /CookedPCConsole|Build the map/.test(e.message); } })());
    const del = await post('/api/leveledit/builds/delete', { file: 'DD_FG_TinyArena' });
    check('deleting a build removes its files', del.files === 3 && del.builds.length === 0 && !fs.existsSync(path.join(DATA, 'maps-out', 'DD_FG_TinyArena.upk')));
  }
}

// ------------------------------------------------------------------ server integration
let server = null;
function startServer(game, data) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DD_GAME: game, DD_DATA: data, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' };
    server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const on = d => { out += d; if (/Mod tool ready/.test(out)) resolve(); };
    server.stdout.on('data', on); server.stderr.on('data', on);
    server.on('exit', code => reject(new Error('server exited ' + code + '\n' + out)));
    setTimeout(() => reject(new Error('server did not start in 120 s\n' + out)), 120000).unref();
  });
}
const stopServer = () => new Promise(resolve => { if (!server || server.exitCode !== null) return resolve(); server.removeAllListeners('exit'); server.on('exit', resolve); server.kill(); server = null; });
async function http(method, url, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}` + url, { method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()).toString('utf8') };
}
async function integrationTests() {
  begin('server integration (real server.js on a scratch game folder)');
  const startup = path.join(REAL, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk');
  if (!fs.existsSync(startup)) { skip('no Startup_INT.upk in the game folder'); return; }
  const GAME = path.join(WORK, 'igame'), DATA = path.join(WORK, 'idata');
  fs.rmSync(GAME, { recursive: true, force: true }); fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(path.join(GAME, 'UDKGame', 'CookedPCConsole'), { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
  fs.copyFileSync(startup, path.join(GAME, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk'));
  const realBefore = md5(startup);
  await startServer(GAME, DATA);
  let r = await http('GET', '/leveledit.html');
  check('the page is served', r.status === 200 && /Level editor/.test(r.data) && /id="cv"/.test(r.data));
  check('core and page scripts are served', (await http('GET', '/leveledit-core.js')).status === 200 && (await http('GET', '/leveledit-page.js')).status === 200);
  r = await http('GET', '/api/leveledit/state');
  check('the extension is loaded: state answers', r.status === 200 && r.data.samples.length === 3 && r.data.gameRunning === false);
  r = await http('POST', '/api/leveledit/check', { level: SAMPLES[1].json });
  check('check over HTTP', r.status === 200 && r.data.ok === true && r.data.generator.cells === 241);
  r = await http('POST', '/api/leveledit/check', { level: { name: 'x' } });
  check('check over HTTP reports problems as data', r.status === 200 && r.data.ok === false && r.data.errors.length > 0);
  r = await http('POST', '/api/leveledit/save', { name: 'http-level', level: SAMPLES[0].json });
  check('save over HTTP', r.status === 200 && r.data.library.length === 1);
  r = await http('POST', '/api/leveledit/save', { name: '../x', level: SAMPLES[0].json });
  check('a bad name is a 400 with a message', r.status === 400 && /Bad name/.test(r.data.error));
  r = await http('POST', '/api/leveledit/uninstall', { file: 'DD_Nope' });
  check('uninstall of an unknown file is a 400', r.status === 400 && /not installed/.test(r.data.error));
  r = await http('GET', '/api/leveledit/level?name=http-level');
  check('library level over HTTP', r.status === 200 && r.data.level.id === 'FG_TinyArena');
  r = await http('GET', '/api/leveledit/nonsense');
  check('unknown route is a 400', r.status === 400);
  await stopServer();
  check('the real Startup_INT.upk was not touched', md5(startup) === realBefore);
}

process.exitCode = 3;
(async () => {
  console.log('Work dir:', WORK);
  fs.mkdirSync(WORK, { recursive: true });
  coreTests();
  staticTests();
  await extTests();
  if (!QUICK) await integrationTests();
})().catch(e => { check('test run finished', false, e.stack); }).finally(async () => {
  await stopServer();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(failed.map(f => ` - ${f.section} / ${f.name}`).join('\n'));
  if (!args.includes('--keep')) for (const d of ['game', 'igame']) fs.rmSync(path.join(WORK, d), { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
});
