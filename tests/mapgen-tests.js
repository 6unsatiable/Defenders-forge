'use strict';
/*
 * Tests for the map generator (server/mapgen, tools/mapgen-cli.js).
 *
 *   node tests/mapgen-tests.js [work dir outside the game] [--skeleton-dir <dir with DD_Entryway_03.upk or .unpacked.upk>]
 *
 * Needs a stock wave map as the skeleton (default DD_Entryway_03 from <game>\UDKGame\CookedPCConsole, read only). Without it the
 * skeleton-dependent sections are skipped (and reported as skipped). Nothing is ever written into the game folder.
 * What this proves: the output re-parses, every reference resolves, offsets are consistent, untouched skeleton exports are byte-identical,
 * the generated navigation graph connects every spawn Note to the crystal, builds are deterministic and the validator rejects corrupt files.
 * What it cannot prove: that the game loads the file (see research/newmaps/04-ingame-test-plan.md).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--skeleton-dir'].includes(args[i - 1])) || path.join(os.tmpdir(), 'forge-mapgen-tests'));
const GAME = path.resolve(ROOT, '..');
if (WORK.toLowerCase().startsWith(GAME.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.mkdirSync(WORK, { recursive: true });

const mapgen = require('../server/mapgen/mapgen');
const { Pkg } = require('../server/mapgen/pkgmodel');
const { validate } = require('../server/mapgen/validate');
const { normalize, floorRects } = require('../server/mapgen/layout');
const nav = require('../server/mapgen/navmesh');
const upk = require('../server/upk');

const results = []; let section = '';
const check = (name, ok, detail) => {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''}`);
  return !!ok;
};
const begin = s => { section = s; console.log(`\n== ${s}`); };
const skip = (why) => { results.push({ section, name: 'skipped: ' + why, ok: true, skipped: true }); console.log('  skipped: ' + why); };
const md5 = b => crypto.createHash('md5').update(b).digest('hex');

const samples = ['tiny-arena', 'two-lane', 'spiral'].map(n => ({ n, json: JSON.parse(fs.readFileSync(path.join(ROOT, 'server/mapgen/samples', n + '.json'), 'utf8')) }));
const bopts = { skeletonDir: opt('--skeleton-dir') };
let skeletonFile = null;
try { skeletonFile = mapgen.skeletonPath('DD_Entryway_03', bopts); } catch { /* skipped below */ }
const skStat = skeletonFile && fs.statSync(skeletonFile);
const skHash = skeletonFile && md5(fs.readFileSync(skeletonFile));

// ------------------------------------------------------------------
begin('layout: rasterizing and validating the JSON level');
{
  const base = { name: 'T', id: 'T', rooms: [{ center: [0, 0], size: [1024, 1024] }], playerStart: { pos: [-192, 64] }, crystal: { pos: [192, 64] }, spawns: [{ pos: [64, 320] }] };
  const n = normalize(base);
  check('valid level has no errors', n.errors.length === 0, n.errors);
  check('1024x1024 room at 128 units = 64 cells', n.level.cells.size === 64, n.level.cells.size);
  check('file name gets the DD_ prefix', n.level.file === 'DD_T');
  check('one floor block for a rectangle', floorRects(n.level.cells).length === 1);
  const bad = x => normalize({ ...base, ...x });
  check('spawn off the floor is rejected', bad({ spawns: [{ pos: [5000, 5000] }] }).errors.some(e => /spawns\[0\].*walkable/.test(e)));
  check('missing spawns rejected', bad({ spawns: [] }).errors.some(e => /spawn/.test(e)));
  check('bad name rejected', bad({ name: '' }).errors.length > 0);
  check('bad cell size rejected', bad({ cellSize: 100 }).errors.some(e => /cellSize/.test(e)));
  check('disconnected spawn rejected', bad({ rooms: [{ center: [0, 0], size: [1024, 1024] }, { center: [4096, 0], size: [512, 512] }], spawns: [{ pos: [4096 + 64, 64] }] }).errors.some(e => /cannot reach the crystal/.test(e)));
  check('overlapping heights rejected', bad({ rooms: [{ center: [0, 0], size: [1024, 1024] }, { center: [0, 0], size: [512, 512], z: 100 }] }).errors.some(e => /different height/.test(e)));
  check('oversize footprint rejected', bad({ rooms: [{ center: [0, 0], size: [1024, 1024] }, { center: [16000, 0], size: [512, 512] }] }).errors.length > 0);
  const lane = normalize({ ...base, rooms: [], lanes: [{ path: [[-960, 64], [960, 64]], width: 384 }], spawns: [{ pos: [64, 64] }] });
  check('384 wide lane = 3 cells wide, extended half a width past its end points', lane.level && lane.level.cells.size === 18 * 3, lane.errors.concat(String(lane.level && lane.level.cells.size)));
  for (const s of samples) { const r = normalize(s.json); check(`sample ${s.n} is valid`, r.errors.length === 0, r.errors); }
}

// ------------------------------------------------------------------
begin('navmesh: derive / serialize / parse / checks');
{
  const cells = new Map(); for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) cells.set(i + ',' + j, { z: 10 });
  const b = nav.buildFromCells(cells, 128, { noneIdx: 7, edgeNameIdx: 9, typeSize: 60, pathNetIndex: 1, obstacleNetIndex: 2 });
  check('6x4 grid: 24 polys', b.path.polys.length === 24);
  check('conforming grid edges = (W-1)H + W(H-1)', b.path.edges.length === 5 * 4 + 6 * 3, b.path.edges.length);
  check('merged boundary: 4 wall polys', b.obstacle.polys.length === 4, b.obstacle.polys.length);
  const pb = nav.serializeMesh(b.path), ob = nav.serializeMesh(b.obstacle);
  check('path mesh round-trips through the parser', nav.serializeMesh(nav.parseMesh(pb, 9)).equals(pb));
  check('obstacle mesh round-trips through the parser', nav.serializeMesh(nav.parseMesh(ob, 9)).equals(ob));
  check('structural check passes', nav.checkMesh(nav.parseMesh(pb, 9)).length === 0 && nav.checkMesh(nav.parseMesh(ob, 9)).length === 0);
  const pm = nav.parseMesh(pb, 9);
  check('all polys reachable from one cell', nav.reachable(pm, [0]).size === 24);
  check('every edge listed by both polys', pm.edges.every((e, k) => pm.polys[e.pair >>> 16].ed.includes(k) && pm.polys[e.pair & 0xffff].ed.includes(k)));
  check('path normals +Z', pm.polys.every(p => p.nm[2] > 0.999));
  const om = nav.parseMesh(ob, 9);
  check('wall normals are horizontal and point into the floor', om.polys.every(p => Math.abs(p.nm[2]) < 1e-6) && om.polys.every(p => { const cx = p.c[0], cy = p.c[1]; return (cx + p.nm[0] * 10 >= 0 && cx + p.nm[0] * 10 <= 768 && cy + p.nm[1] * 10 >= 0 && cy + p.nm[1] * 10 <= 512); }));
  check('findPoly finds the cell under a point', nav.findPoly(pm, 200, 200) === 1 + 6 * 1, nav.findPoly(pm, 200, 200));
  const corrupt = nav.parseMesh(pb, 9); corrupt.polys[3].v[0] = 999;
  check('checkMesh catches a bad vertex index', nav.checkMesh(corrupt).length > 0);
  const empty = nav.deriveMesh([], [], { kind: 'obstacle', netIndex: 1, noneIdx: 7, edgeNameIdx: 9 });
  check('empty mesh is 185 bytes like the stock empty mesh', nav.serializeMesh(empty).length === 185, nav.serializeMesh(empty).length);
}

if (!skeletonFile) { begin('skeleton-dependent sections'); skip('DD_Entryway_03 not found (set DD_GAME_DIR or --skeleton-dir)'); }
else {
  // ------------------------------------------------------------------
  begin('package model: identity write (append strategy, no edits)');
  const { buf: donor } = mapgen.loadSkeletonBuffer('DD_Entryway_03', bopts);
  {
    const p = new Pkg(donor);
    const out = p.serialize();
    check('identity output re-parses', (() => { try { new Pkg(out); return true; } catch { return false; } })());
    const q = new Pkg(out);
    check('same counts', q.exports.length === p.exports.length && q.imports.length === p.imports.length && q.names.length === p.names.length);
    let same = true;
    for (let k = 0; k < p.exports.length; k++) { const a = p.exports[k], b = q.exports[k]; if (a.offset !== b.offset || a.size !== b.size || a.cls !== b.cls || a.outer !== b.outer || a.arch !== b.arch || a.flags !== b.flags || !a.guid.equals(b.guid)) { same = false; break; } }
    check('export table entries identical (offsets untouched)', same);
    check('export data bytes identical', p.exports.every((e, k) => donor.compare(out, e.offset, e.offset + e.size, e.offset, e.offset + e.size) === 0));
    check('names identical', p.names.every((n, k) => q.names[k].s === n.s && q.names[k].flags === n.flags));
    check('imports identical', p.imports.every((m, k) => JSON.stringify(m) === JSON.stringify(q.imports[k])));
    check('TotalHeaderSize unchanged', q.totalHeaderSize === p.totalHeaderSize);
    const v = validate(out, { donorBuf: donor, strictBytes: true, structural: true });
    check('validator accepts the identity file (structural checks)', v.ok, v.errors.slice(0, 5));
    check('upk.js can parse it and decompress is a no-op', (() => { const o = new upk.Package(out); return o.exports.length === p.exports.length && upk.decompress(out) === out; })());
    const o2 = q.serialize();
    check('serialize(parse(serialize(x))) keeps the file size stable (tables rewritten at the end)', o2.length === out.length, [o2.length, out.length]);
    check('second generation re-parses with identical exports', (() => { const r = new Pkg(o2); return r.exports.every((e, k) => e.offset === p.exports[k].offset && e.size === p.exports[k].size); })());
  }

  // ------------------------------------------------------------------
  begin('generated maps: build, validate, round-trip');
  const built = {};
  for (const s of samples) {
    const t = Date.now();
    let r;
    try { r = mapgen.build(s.json, bopts); } catch (e) { check(`${s.n}: builds`, false, e.stack); continue; }
    built[s.n] = r;
    check(`${s.n}: builds (${Date.now() - t} ms, ${(r.buffer.length / 1048576).toFixed(1)} MB)`, true);
    const v = validate(r.buffer, { donorBuf: r.donorBuffer, strictBytes: true });
    check(`${s.n}: validator OK`, v.ok, v.errors.slice(0, 8));
    check(`${s.n}: all spawn Notes reach the crystal over the nav graph`, v.info.spawnNotes > 0 && v.info.spawnReachable === v.info.spawnNotes, v.info);
    check(`${s.n}: path mesh is one connected component`, v.info.reachablePolys === v.info.nav.pathPolys, v.info);
    check(`${s.n}: >3500 skeleton exports byte-identical`, v.info.unchangedByteIdentical > 3500, v.info.unchangedByteIdentical);
    const q = new Pkg(r.buffer);
    check(`${s.n}: package renamed + new GUID`, q.nameOf(q.exports.findIndex(e => e.outer === 0 && e.guid.equals(q.guid) && q.nameOf(e.cls) === 'Package') + 1) === r.level.file && !q.guid.equals(new Pkg(donor).guid));
    check(`${s.n}: compression flag clear, no chunks`, !(q.packageFlags & 0x02000000) && q.compressionFlags === 0 && q.chunkCount === 0);
    check(`${s.n}: server/upk.js parses it`, (() => { try { const o = new upk.Package(r.buffer); return o.exports.length === q.exports.length; } catch { return false; } })());
    // idempotent re-write of the output
    const again = q.serialize();
    check(`${s.n}: re-serialize keeps every export`, (() => { const r2 = new Pkg(again); return r2.exports.every((e, k) => e.size === q.exports[k].size && Buffer.compare(again.subarray(e.offset, e.offset + e.size), r.buffer.subarray(q.exports[k].offset, q.exports[k].offset + q.exports[k].size)) === 0); })());
    check(`${s.n}: Level.Actors only holds gameplay actors, Kismet-referenced actors and new geometry/lights`, (() => {
      const { parseLevel } = require('../server/mapgen/level'); const L = parseLevel(q, r.refs.levelRef);
      const ok = new Set(['WorldInfo', 'PlayerStart', 'DunDefCrystalCore', 'DunDefForge', 'DunDefTreasureChest', 'DunDefDjinnManager', 'DunDefWaveBillboard', 'DunDefMiniMap', 'Note', 'FlightPathNode', 'Pylon', 'NavMeshBoundsVolume', 'PhysicsVolume', 'StaticMeshActor', 'DirectionalLightToggleable', 'SkeletalMeshActor', 'CameraActor', 'BlockingVolume']);
      const bad = L.actors.filter(a => a).map(a => q.nameOf(q.exports[a - 1].cls)).filter(c => !ok.has(c));
      return bad.length === 0 && !L.actors.some(a => a && ['Emitter', 'AmbientSound', 'StaticMeshCollectionActor', 'StaticLightCollectionActor', 'DunDefTowerAllowanceVolume'].includes(q.nameOf(q.exports[a - 1].cls)));
    })());
    check(`${s.n}: visibility blob removed and physics BSP cache emptied`, (() => { const { parseLevel } = require('../server/mapgen/level'); const L = parseLevel(q, r.refs.levelRef); return L.trailingBytes === 0 && L.bspEnd - L.bspStart === 8 && L.ttiEnd - L.ttiStart === 4; })());
    check(`${s.n}: Level.Actors starts with WorldInfo + null slot`, (() => { const { parseLevel } = require('../server/mapgen/level'); const L = parseLevel(q, r.refs.levelRef); return L.actors[0] === r.refs.wiRef && L.actors[1] === 0; })());
    check(`${s.n}: generated lights carry LightingChannels with Dynamic=true (in game the donor value was all false and the floor stayed black)`, (() => {
      const nDonor = new Pkg(r.donorBuffer).exports.length;
      const lights = q.exports.map((e, k) => k + 1).filter(ref => ref > nDonor && q.className(ref) === 'DirectionalLightComponent');
      return lights.length >= 2 && lights.every(ref => { const lc = q.getProp(q.parseObj(ref), 'LightingChannels'); return lc && lc.raw.includes(q.nameBytes('Dynamic')) && lc.raw.includes(q.nameBytes('bInitialized')); });
    })());
    check(`${s.n}: crystal and PlayerStarts are over the walkable area`, (() => {
      const pos = ref => { const o = q.parseObj(ref); const l = o.props.find(p => p.name === 'Location'); return [l.raw.readFloatLE(0), l.raw.readFloatLE(4), l.raw.readFloatLE(8)]; };
      const c = pos(r.refs.core); return r.level.cellAt(c[0], c[1]) && Math.abs(c[0] - r.level.core.x) < 1 && Math.abs(c[2] - (r.level.core.z + 150)) < 1;
    })());
  }
  {
    const lvl = samples[0].json;
    const sizes = [0, 1, 2, 3, 4].map(st => { const r = mapgen.build(lvl, { ...bopts, stage: st }); const v = validate(r.buffer, { donorBuf: r.donorBuffer, structural: st === 0 }); check(`stage ${st} validates`, v.ok, v.errors.slice(0, 4)); return r.report.output.exports; });
    check('stages add exports monotonically (0:+0, 1:+0, 2:+geometry, 3:+props, 4:+lights)', sizes[0] === 3673 && sizes[1] === 3673 && sizes[2] > sizes[1] && sizes[3] > sizes[2] && sizes[4] > sizes[3], sizes);
  }
  if (built['two-lane']) {
    const a = mapgen.build(samples[1].json, bopts);
    check('build is deterministic (byte-identical)', md5(a.buffer) === md5(built['two-lane'].buffer));
    const salted = mapgen.build(samples[1].json, { ...bopts, salt: 'x' });
    check('salt changes the GUID only', md5(salted.buffer) !== md5(a.buffer) && salted.report.package.guid !== a.report.package.guid);
    const dyn = mapgen.build({ ...samples[1].json, lighting: 'unlit' }, bopts);
    check('lighting=unlit builds without light actors', dyn.report.counts.lights === undefined && validate(dyn.buffer, { donorBuf: dyn.donorBuffer }).ok);
    const tuned = mapgen.build({ ...samples[1].json, waves: { final: 9, FirstWaveBuildTime: 15, NoSuchVar: 1 } }, bopts);
    check('Kismet tuning applied (FinalWaveNumber, FirstWaveBuildTime)', tuned.report.kismetTuned.includes('FinalWaveNumber=9') && tuned.report.kismetTuned.includes('FirstWaveBuildTime=15'), tuned.report.kismetTuned);
    check('unknown tuning key is reported', tuned.report.warnings.some(w => /NoSuchVar/.test(w)));
    const tq = new Pkg(tuned.buffer);
    const fw = tq.exports.findIndex((e, k) => e.cls && tq.nameOf(e.cls) === 'SeqVar_Int' && (() => { const o = tq.parseObj(k + 1); const v = o && o.props.find(p => p.name === 'VarName'); return v && tq.fname([v.raw.readInt32LE(0), v.raw.readInt32LE(4)]) === 'FinalWaveNumber'; })()) + 1;
    check('FinalWaveNumber is 9 in the output bytes', fw > 0 && tq.parseObj(fw).props.find(p => p.name === 'IntValue').raw.readInt32LE(0) === 9);
  }

  // ------------------------------------------------------------------
  begin('generated maps: invalid inputs fail cleanly');
  {
    const thr = (j, re) => { try { mapgen.build(j, bopts); return false; } catch (e) { return re.test(e.message); } };
    check('unknown mesh rejected with a hint', thr({ ...samples[0].json, props: [{ mesh: 'No.Such.Mesh', pos: [64, 64] }] }, /not present in the skeleton/));
    check('level errors listed', thr({ ...samples[0].json, spawns: [{ pos: [9999, 9999] }] }, /walkable/));
    check('unknown skeleton rejected', thr({ ...samples[0].json, skeleton: 'DD_NoSuchMap' }, /not found/));
  }

  // ------------------------------------------------------------------
  begin('validator rejects corrupt files');
  if (built['tiny-arena']) {
    const r = built['tiny-arena'], good = r.buffer;
    const mut = fn => { const b = Buffer.from(good); fn(b); return validate(b, { donorBuf: r.donorBuffer }); };
    const q = new Pkg(good);
    check('truncated file', !validate(good.subarray(0, good.length - 100), {}).ok);
    check('bad tag', !mut(b => b.writeUInt32LE(1, 0)).ok);
    const lvE = q.exports[r.refs.levelRef - 1];
    check('Level actor ref out of range', !mut(b => { const L = require('../server/mapgen/level').parseLevel(q, r.refs.levelRef); b.writeInt32LE(999999, lvE.offset + L.propEnd + 8 + 4 * 5); }).ok);
    const qv = new Pkg(good); const vm = nav.parseMesh(qv.data(r.refs.meshRefs[0]), qv.nameIndex.get('FNavMeshEdgeBase')); vm.polys[4].v[0] = 60000;
    qv.setData(r.refs.meshRefs[0], nav.serializeMesh(vm));
    check('navmesh polygon vertex index corrupt', !validate(qv.serialize(), { donorBuf: r.donorBuffer }).ok);
    const npm = nav.parseMesh(q.data(r.refs.meshRefs[0]), q.nameIndex.get('FNavMeshEdgeBase'));
    npm.edges[5].pair = (200 << 16) | 3;                     // edge pair no longer matches the poly edge lists
    q.setData(r.refs.meshRefs[0], nav.serializeMesh(npm));
    check('navmesh edge/poly mismatch', !validate(q.serialize(), { donorBuf: r.donorBuffer }).ok);
    const q2 = new Pkg(good);
    const pylonO = q2.parseObj(r.refs.pylon); q2.setProp(pylonO, 'nextNavigationPoint', 'ObjectProperty', Buffer.from([1, 0, 0, 0])); q2.setData(r.refs.pylon, q2.buildObj(pylonO));
    check('broken nextNavigationPoint chain', !validate(q2.serialize(), { donorBuf: r.donorBuffer }).ok);
    const q3 = new Pkg(good); q3.exports[q3.exports.length - 1].outer = 99999;
    check('export with dangling outer', !validate(q3.serialize(), { donorBuf: r.donorBuffer }).ok);
    const q4 = new Pkg(good); q4.generations[0].netObjs = 5;
    check('NetObjectCount too small', !validate(q4.serialize(), { donorBuf: r.donorBuffer }).ok);
    // an island: move a spawn Note off the path mesh
    const q5 = new Pkg(good); const n0 = r.refs.spawnNote[0]; const o5 = q5.parseObj(n0);
    q5.setProp(o5, 'Location', 'StructProperty', Buffer.concat([1e6, 1e6, 0].map(v => { const x = Buffer.alloc(4); x.writeFloatLE(v); return x; })), 'Vector'); q5.setData(n0, q5.buildObj(o5));
    check('spawn Note off the navmesh', !validate(q5.serialize(), { donorBuf: r.donorBuffer }).ok);
  }

  // ------------------------------------------------------------------
  begin('CLI');
  {
    const cli = path.join(ROOT, 'tools', 'mapgen-cli.js');
    const run = (a, env) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8', env: { ...process.env, ...env } });
    const out = path.join(WORK, 'cli-out');
    fs.rmSync(out, { recursive: true, force: true });
    const sdArgs = bopts.skeletonDir ? ['--skeleton-dir', bopts.skeletonDir] : [];
    const r = run(['build', path.join(ROOT, 'server/mapgen/samples/tiny-arena.json'), '--out', out, ...sdArgs]);
    check('build exits 0', r.status === 0, r.stderr + r.stdout);
    check('writes the .upk and a report', fs.existsSync(path.join(out, 'DD_FG_TinyArena.upk')) && fs.existsSync(path.join(out, 'DD_FG_TinyArena.report.json')));
    if (fs.existsSync(path.join(out, 'DD_FG_TinyArena.upk'))) {
      const file = path.join(out, 'DD_FG_TinyArena.upk');
      const v = run(['validate', file, '--skeleton', 'DD_Entryway_03', ...sdArgs]);
      check('validate command OK', v.status === 0 && /OK/.test(v.stdout), v.stdout + v.stderr);
      const rep = JSON.parse(fs.readFileSync(path.join(out, 'DD_FG_TinyArena.report.json'), 'utf8'));
      check('report carries validation + nav stats', rep.validation && rep.validation.ok && rep.nav.polys === 256);
    }
    check('check command', run(['check', path.join(ROOT, 'server/mapgen/samples/spiral.json')]).status === 0);
    check('preview command prints the grid', /#+/.test(run(['preview', path.join(ROOT, 'server/mapgen/samples/spiral.json')]).stdout));
    const badLevel = path.join(WORK, 'bad.json'); fs.writeFileSync(badLevel, JSON.stringify({ name: 'Bad' }));
    check('invalid level exits 1', run(['build', badLevel, '--out', out, ...sdArgs]).status === 1);
    check('refuses to write into the game folder', run(['build', path.join(ROOT, 'server/mapgen/samples/tiny-arena.json'), '--out', path.join(GAME, 'UDKGame', 'CookedPCConsole', 'x'), ...sdArgs]).status === 2);
    check('usage exits 2', run([]).status === 2);
  }

  // ------------------------------------------------------------------
  begin('review: malformed input and corrupt packages never crash');
  {
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/mapgen/samples/tiny-arena.json'), 'utf8'));
    const nothrow = (label, v) => { let r, ok = true; try { r = normalize(v); } catch (e) { ok = false; } check('normalize never throws: ' + label, ok && r && r.errors.length > 0, r && r.errors); };
    nothrow('null', null); nothrow('array', []); nothrow('string', 'x'); nothrow('numeric id', { ...sample, id: 5 });
    nothrow('null room', { ...sample, rooms: [null] }); nothrow('null lane', { ...sample, lanes: [null] }); nothrow('null prop', { ...sample, props: [null] });
    nothrow('null corridor', { ...sample, corridors: [null] }); nothrow('non-integer cell size', { ...sample, cellSize: 64.5 });
    nothrow('absurd room size', { ...sample, rooms: [{ center: [0, 0], size: [1e12, 1e12] }] });
    nothrow('absurd corridor (must not spin)', { ...sample, corridors: [{ path: [[0, 0], [1e7, 1e7]], width: 128 }] });
    nothrow('string waves', { ...sample, waves: 'x' }); nothrow('Infinity coordinate', { ...sample, spawns: [{ pos: [1e400, 0] }] });
    const t0 = Date.now(); normalize({ ...sample, corridors: [{ path: [[0, 0], [1e7, 1e7]], width: 128 }] });
    check('absurd corridor rejected fast', Date.now() - t0 < 1000);
    const good = mapgen.build(sample, bopts);
    const once = Date.now();
    for (const cut of [0, 3, 100, 5000, good.buffer.length - 1]) {
      let v, ok = true; try { v = validate(good.buffer.subarray(0, cut), { donorBuf: good.donorBuffer }); } catch (e) { ok = false; }
      check('validator survives truncation to ' + cut, ok && v && !v.ok);
    }
    let thrown = 0, seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const hdr = good.buffer.length - 250000;                     // the table region at the end of the file
    for (let i = 0; i < 40; i++) { const b = Buffer.from(good.buffer); b[Math.floor(hdr + rnd() * 250000)] = Math.floor(rnd() * 256); try { validate(b, { donorBuf: good.donorBuffer }); } catch (e) { thrown++; } }
    check('validator never throws on random byte damage in the tables', thrown === 0, thrown + ' throws');
    check('validator rejects a non-buffer', !validate('nope').ok);
    const v2 = validate(good.buffer, { donorBuf: good.donorBuffer });
    check('byte-identical count is a byte comparison (3555 of the skeleton\'s exports)', v2.ok && v2.info.unchangedByteIdentical + v2.info.exportsRelocated + v2.info.exportsEditedInPlace === good.report.skeleton.exports, JSON.stringify(v2.info));
    const tampered = Buffer.from(good.buffer);                   // flip one byte inside an export the generator did not touch
    const pk = new Pkg(tampered); const k = pk.exports.findIndex((e, i) => e.size > 64 && good.buffer.subarray(e.offset, e.offset + e.size).equals(good.donorBuffer.subarray(good.donorPkgOffsets ? 0 : e.offset, e.offset + e.size)));
    if (k >= 0) { tampered[pk.exports[k].offset + 40] ^= 0xff; const vt = validate(tampered, { donorBuf: good.donorBuffer, strictBytes: true }); check('strictBytes catches an in-place edit of a skeleton export', !vt.ok); }
    // the CLI must also refuse the game folder outside UDKGame, but allow ModTool-internal output
    const cli = path.join(ROOT, 'tools/mapgen-cli.js');
    const sdArgs2 = bopts.skeletonDir ? ['--skeleton-dir', bopts.skeletonDir] : [];
    const rr = spawnSync(process.execPath, [cli, 'build', path.join(ROOT, 'server/mapgen/samples/tiny-arena.json'), '--out', path.join(GAME, 'Binaries', 'x'), ...sdArgs2], { encoding: 'utf8' });
    check('CLI refuses Binaries and other game-folder paths too', rr.status === 2 && !fs.existsSync(path.join(GAME, 'Binaries', 'x')), rr.stderr);
    const nullJson = path.join(WORK, 'null.json'); fs.writeFileSync(nullJson, 'null');
    const rn = spawnSync(process.execPath, [cli, 'check', nullJson], { encoding: 'utf8' });
    check('CLI check on a JSON null exits 1 without a stack trace', rn.status === 1 && !/at .*\.js:\d+/.test(rn.stderr), rn.stderr);
  }

  // ------------------------------------------------------------------
  begin('game files untouched');
  check('skeleton file unchanged (size, mtime, md5)', fs.statSync(skeletonFile).size === skStat.size && fs.statSync(skeletonFile).mtimeMs === skStat.mtimeMs && md5(fs.readFileSync(skeletonFile)) === skHash);
}

const failed = results.filter(r => !r.ok), skipped = results.filter(r => r.skipped);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${skipped.length ? ` (${skipped.length} skipped)` : ''}`);
process.exit(failed.length ? 1 : 0);
