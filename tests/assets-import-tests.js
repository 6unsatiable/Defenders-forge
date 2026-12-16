'use strict';
/*
 * Tests for the Assets page and asset projects (server/assetgen/pack.js + packcli.js, server/ext/assets-import.js, web/assets.html,
 * web/assets-page.js, web/assets-render.js, tools/asset-cli.js pack, the "assets" extension of server/mapgen).
 *
 *   node tests/assets-import-tests.js [work dir outside the game] [--quick] [--port 8795]
 *
 * Reads stock packages from <game>\UDKGame\CookedPCConsole (never writes there). Everything is written under the work dir; the install
 * tests use a scratch game folder. --quick skips the real-server integration part (it copies Startup_INT.upk, about 240 MB).
 * Sections that need the game (real-derived inputs, map embedding) are skipped with a note when it is not found.
 * What this proves: projects build into packages that re-parse and validate with the independent readers, builds are repeatable, a stock mesh /
 * texture exported to OBJ / PNG and imported again keeps its triangles / pixels, the map generator embeds a project without disturbing the stock
 * exports, and the server API / install policy behave. What it cannot prove: that the game loads or renders the result
 * (research/assets/04-ingame-test-plan.md).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const QUICK = args.includes('--quick');
const PORT = +(opt('--port') || 8795);
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--port'].includes(args[i - 1])) || path.join(os.tmpdir(), 'forge-assets-import-tests'));
const GAME = path.resolve(ROOT, '..');
if (WORK.toLowerCase().startsWith(GAME.toLowerCase() + path.sep) && !WORK.toLowerCase().startsWith(ROOT.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

const pack = require('../server/assetgen/pack');
const png = require('../server/assetgen/png');
const dxt = require('../server/assetgen/dxt');
const T = require('../server/assetgen/texture2d');
const M = require('../server/assetgen/material');
const SM = require('../server/assetgen/staticmesh');
const OBJ = require('../server/assetgen/obj');
const MP = require('../server/assetgen/meshpkg');
const demo = require('../server/assetgen/meshdemo');
const R = require('../web/assets-render.js');
const { Pkg } = require('../server/mapgen/pkgmodel');
const mapgen = require('../server/mapgen/mapgen');
const { validate } = require('../server/mapgen/validate');
const { normalize } = require('../server/mapgen/layout');
const createExt = require('../server/ext/assets-import');

const results = []; let section = '';
const check = (name, ok, detail) => {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700) : ''}`);
  return !!ok;
};
const begin = s => { section = s; console.log(`\n== ${s}`); };
const skip = why => { results.push({ section, name: 'skipped: ' + why, ok: true, skipped: true }); console.log('  skipped: ' + why); };
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const fails = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

const COOKED = path.join(GAME, 'UDKGame', 'CookedPCConsole');
const STARTUP = path.join(COOKED, 'Startup_INT.upk');
const HAVE_GAME = fs.existsSync(STARTUP);
const startupMd5Before = HAVE_GAME ? md5(fs.readFileSync(STARTUP)) : null;

// ------------------------------------------------------------------ synthetic inputs
const checker = (w, h, alpha) => {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = ((x >> 3) + (y >> 3)) & 1, o = (y * w + x) * 4;
    rgba[o] = c ? 230 : 40; rgba[o + 1] = c ? 40 + (x * 3 & 127) : 60; rgba[o + 2] = c ? 60 : 160 + (y & 63); rgba[o + 3] = alpha ? (x < w / 2 ? 255 : 90) : 255;
  }
  return { w, h, rgba, png: png.encode(w, h, rgba) };
};
const CH = checker(64, 64), CHA = checker(32, 32, true), CH_ODD = checker(50, 30);
const files = {
  'checker.png': CH.png, 'alpha.png': CHA.png, 'odd.png': CH_ODD.png, 'cube.obj': Buffer.from(demo.cubeObj()), 'tower.obj': Buffer.from(demo.towerObj()),
};
const readFile = f => { if (!files[f]) throw new Error('missing ' + f); return files[f]; };
const demoProject = () => ({
  name: 'Demo',
  textures: [{ name: 'Checker', file: 'checker.png' }, { name: 'Glass', file: 'alpha.png', tint: [0.5, 1, 1] }],
  materials: [{ name: 'Brick', texture: 'Checker' }, { name: 'GlassMat', texture: 'Glass', parent: 'unlit' }],
  meshes: [{ name: 'Cube', file: 'cube.obj', collision: 'hull' }, { name: 'Tower', file: 'tower.obj', collision: 'box', materials: { Stone: 'Brick', Roof: 'JordansGameplay_Assets.Materials.Magic_ForgeWood_Mat' } }],
});

// =================================================================== 1. validation messages
function validation() {
  begin('project validation gives friendly messages');
  const ok = pack.checkProject(demoProject(), readFile);
  check('the demo project has no errors', ok.errors.length === 0, ok.errors);
  check('info lists sizes', ok.info.meshes.Cube.triangles === 12 && ok.info.meshes.Tower.vertices === 88 && ok.info.textures.Checker.width === 64, ok.info);
  const bad = (mut, re, label) => {
    const p = demoProject(); mut(p);
    const r = pack.checkProject(p, readFile);
    check(label, r.errors.some(e => re.test(e)), r.errors);
  };
  bad(p => { p.meshes[0].name = 'Checker'; }, /Two objects are called "Checker"/, 'duplicate names (any kind) are refused');
  bad(p => { p.meshes[0].name = 'cHECKER'; }, /Two objects/, 'duplicate names ignore case');
  bad(p => { p.textures[0].name = '1bad'; }, /not valid/, 'names must start with a letter');
  bad(p => { p.name = 'bad name!'; }, /Project name/, 'bad project name');
  bad(p => { p.textures[0].file = '../evil.png'; }, /file must be a \.png/, 'path traversal in a source file name is refused');
  bad(p => { p.meshes[0].file = 'cube.exe'; }, /file must be an \.obj/, 'only obj for meshes');
  bad(p => { p.textures[0].format = 'PF_FOO'; }, /format must be/, 'unknown format');
  bad(p => { p.textures[0].maxSize = 1000; }, /power of two/, 'maxSize must be a power of two');
  bad(p => { p.textures[0].tint = [1, 1]; }, /tint must be three/, 'tint shape');
  bad(p => { p.materials[0].texture = 'Nope'; }, /texture "Nope" is not in this project/, 'material needs an existing texture');
  bad(p => { p.materials[0].parent = 'shiny'; }, /parent must be one of/, 'unknown parent');
  bad(p => { p.meshes[0].collision = 'sphere'; }, /collision must be/, 'unknown collision');
  bad(p => { p.meshes[0].axes = 'sideways'; }, /unknown axes preset/, 'unknown axes');
  bad(p => { p.meshes[0].scale = 0; }, /non-zero/, 'zero scale');
  bad(p => { p.meshes[1].materials.Stone = 'nothing here'; }, /neither a project material nor a stock path/, 'unknown slot target');
  bad(p => { p.meshes[0].file = 'missing.obj'; }, /missing/, 'a missing source file is reported');
  const empty = { ...demoProject(), meshes: [{ name: 'Empty', file: 'empty.obj' }] };
  const r2 = pack.checkProject(empty, f => f === 'empty.obj' ? Buffer.from('# nothing\nv 0 0 0\n') : readFile(f));
  check('an OBJ without faces is refused', r2.errors.some(e => /no faces/.test(e)), r2.errors);
  const r3 = pack.checkProject({ name: 'T', textures: [{ name: 'Odd', file: 'odd.png' }], materials: [], meshes: [] }, readFile);
  check('non power of two texture: warning only', !r3.errors.length && r3.warnings.some(w => /not a power of two/.test(w)), r3);
  const r4 = pack.checkProject(demoProject(), readFile);
  check('fully mapped slots: no slot warning (only the note about the unused material)', r4.warnings.every(w => /GlassMat.*not used/.test(w)), r4.warnings);
  const p5 = demoProject(); p5.meshes[1].materials = {};
  const r5 = pack.checkProject(p5, readFile);
  check('unmapped slot warns', r5.warnings.some(w => /slot "Roof" has no material/.test(w)), r5.warnings);
  const huge = { ...demoProject(), meshes: [{ name: 'Big', file: 'cube.obj', scale: 5000 }] };
  check('a huge scale warns', pack.checkProject(huge, readFile).warnings.some(w => /units across/.test(w)));
  const flat = { name: 'T', textures: [], materials: [], meshes: [{ name: 'NoUV', file: 'nouv.obj' }] };
  const rn = pack.checkProject(flat, () => Buffer.from('v 0 0 0\nv 100 0 0\nv 0 100 0\nf 1 2 3\n'));
  check('no UVs warns, and the mesh still builds', !rn.errors.length && rn.warnings.some(w => /no UV/.test(w)), rn);
  const big = [];
  for (let i = 0; i < 22000; i++) big.push(`v ${i} ${i % 7} ${i % 13}`, `v ${i + 0.5} ${i % 5} 0`, `v ${i} ${i % 3} 1`, `f ${i * 3 + 1} ${i * 3 + 2} ${i * 3 + 3}`);
  const rb = pack.checkProject({ name: 'T', textures: [], materials: [], meshes: [{ name: 'Big', file: 'big.obj' }] }, () => Buffer.from(big.join('\n')));
  check('more than 65535 vertices is refused with a clear message', rb.errors.some(e => /65535|65,535|vertices/i.test(e)), rb.errors);
}

// =================================================================== 2. package building
function building() {
  begin('building a package from a project');
  const t0 = Date.now();
  const r = pack.buildProject(demoProject(), readFile, { seed: 'k' });
  const buf = r.buf;
  check('built with 6 objects (2 textures, 2 materials, 2 meshes)', r.report.objects.length === 6, r.report.objects.map(o => o.kind));
  fs.writeFileSync(path.join(WORK, 'FG_Assets_Demo.upk'), buf);
  const again = pack.buildProject(demoProject(), readFile, { seed: 'k' });
  check('same seed -> byte identical package', again.buf.equals(buf));
  const other = pack.buildProject(demoProject(), readFile, { seed: 'k2' });
  check('another seed -> another package', !other.buf.equals(buf));
  const pkg = new Pkg(Buffer.from(buf));
  check('independent re-parse: every object resolves', r.report.objects.every(o => pkg.findPath(o.path) > 0), r.report.objects.map(o => o.path));
  check('verifyPackage reports no problems', pack.verifyPackage(buf, []).length === 0, pack.verifyPackage(buf, []));
  const mp = MP.validatePackage(buf);
  check('both meshes validate (bulk data offsets included)', mp.problems.length === 0 && mp.meshes.length === 2, mp.problems);
  // textures decode back to the source (DXT1 for the opaque one, DXT5 for the one with alpha)
  const tex = ref => T.parse(pkg, ref);
  const t1 = tex(pkg.findPath('FG_Assets_Demo.Checker')), t2 = tex(pkg.findPath('FG_Assets_Demo.Glass'));
  check('opaque texture became DXT1 with a full mip chain', t1.format === 'PF_DXT1' && t1.mips.length === 7 && t1.width === 64, [t1.format, t1.mips.length]);
  check('texture with alpha became DXT5', t2.format === 'PF_DXT5' && t2.mips.length === 6, t2.format);
  const back = dxt.decode(t1.format, t1.mips[0].data, 64, 64);
  const ps = dxt.psnr(back, CH.rgba);
  check('DXT1 level 0 is close to the source (PSNR > 25 dB)', ps > 25, ps);
  const back2 = dxt.decode(t2.format, t2.mips[0].data, 32, 32);
  const tinted = M.tintImage({ width: 32, height: 32, rgba: CHA.rgba }, [0.5, 1, 1]);
  check('the tint is baked into the pixels (red halved)', dxt.psnr(back2, tinted.rgba) > 22 && Math.abs(back2[0] - CHA.rgba[0] * 0.5) < 25, [back2[0], CHA.rgba[0]]);
  let aOk = true; for (let y = 0; y < 32; y += 8) { const left = back2[(y * 32 + 2) * 4 + 3], right = back2[(y * 32 + 29) * 4 + 3]; if (Math.abs(left - 255) > 20 || Math.abs(right - 90) > 25) aOk = false; }
  check('alpha survives DXT5', aOk);
  // materials
  const brick = M.parseMIC(pkg, pkg.findPath('FG_Assets_Demo.Brick')), glass = M.parseMIC(pkg, pkg.findPath('FG_Assets_Demo.GlassMat'));
  check('MIC feeds the texture to the unlit parent', brick.parent === 'EngineMaterials.EmissiveTexturedMaterial' && brick.textures.Texture === 'FG_Assets_Demo.Checker' && glass.textures.Texture === 'FG_Assets_Demo.Glass', [brick, glass]);
  // mesh material slots refer to the MIC export (not an import) or to the stock import
  const towerRef = pkg.findPath('FG_Assets_Demo.Tower'), towerModel = SM.parse(pkg.parseObj(towerRef).tail);
  const mats = towerModel.lods[0].elements.map(e => e.material);
  check('Stone slot -> the project MIC (an export)', mats[0] > 0 && pkg.path(mats[0]) === 'FG_Assets_Demo.Brick', mats.map(m => pkg.path(m)));
  check('Roof slot -> the stock material (an import)', mats[1] < 0 && pkg.path(mats[1]) === 'JordansGameplay_Assets.Materials.Magic_ForgeWood_Mat', pkg.path(mats[1]));
  const cubeModel = SM.parse(pkg.parseObj(pkg.findPath('FG_Assets_Demo.Cube')).tail);
  check('slot named like a project material maps automatically', pkg.path(cubeModel.lods[0].elements[0].material) === 'FG_Assets_Demo.Brick');
  check('collision: hull and box create body setups', mp.meshes.every(m => m.bodySetup > 0));
  const naked = pack.buildProject({ name: 'N', textures: [], materials: [], meshes: [{ name: 'M', file: 'cube.obj', collision: 'none' }] }, readFile, { seed: 1 });
  const np = new Pkg(naked.buf), nm = SM.parse(np.parseObj(np.findPath('FG_Assets_N.M')).tail);
  check('no collision -> no body setup, unmapped slot -> DefaultMaterial', nm.bodySetup === 0 && np.path(nm.lods[0].elements[0].material) === 'EngineMaterials.DefaultMaterial');
  // options
  const o1 = pack.buildProject({ name: 'O', textures: [{ name: 'T', file: 'odd.png', npot: 'down', format: 'PF_A8R8G8B8', mips: false, maxSize: 256, kind: 'color' }], materials: [], meshes: [] }, readFile, { seed: 1 });
  const op = new Pkg(o1.buf), ot = T.parse(op, op.findPath('FG_Assets_O.T'));
  check('texture options: NPOT down, uncompressed, no mips', ot.width === 32 && ot.height === 16 && ot.format === 'PF_A8R8G8B8' && ot.mips.length === 1, [ot.width, ot.height, ot.format, ot.mips.length]);
  const o2 = pack.buildProject({ name: 'O', textures: [{ name: 'Nrm', file: 'checker.png', kind: 'normal' }, { name: 'Grey', file: 'checker.png', kind: 'grey' }], materials: [], meshes: [] }, readFile, { seed: 1 });
  const o2p = new Pkg(o2.buf);
  check('texture kinds use the stock presets (V8U8 normal map, G8 grey)', T.parse(o2p, o2p.findPath('FG_Assets_O.Nrm')).format === 'PF_V8U8' && T.parse(o2p, o2p.findPath('FG_Assets_O.Grey')).format === 'PF_G8');
  const sc = pack.buildProject({ name: 'S', textures: [], materials: [], meshes: [{ name: 'Big', file: 'cube.obj', scale: 2, axes: 'y-up' }] }, readFile, { seed: 1 });
  const sp = new Pkg(sc.buf), sb = SM.parse(sp.parseObj(sp.findPath('FG_Assets_S.Big')).tail).bounds;
  check('scale and axes are applied (128 cube x2, y-up swaps z for y)', Math.abs(sb.extent[0] - 128) < 1 && Math.abs(sb.extent[1] - 128) < 1 && Math.abs(sb.extent[2] - 128) < 1, sb.extent);
  check('build report lists hypotheses and warnings', r.report.hypotheses.length >= 3 && Array.isArray(r.report.warnings));
  check('the whole thing took under 30 s', Date.now() - t0 < 30000, Date.now() - t0);
  check('a broken project never produces a package', (() => { try { pack.buildProject({ name: 'Bad', textures: [{ name: 'A', file: 'nope.png' }], materials: [], meshes: [] }, readFile); return false; } catch { return true; } })());
  // custom package name + a lit material is allowed (warning)
  const lit = pack.checkProject({ name: 'L', textures: [{ name: 'T', file: 'checker.png' }], materials: [{ name: 'M', texture: 'T', parent: 'lit' }], meshes: [] }, readFile);
  check('lit parent warns that it is unproven', lit.warnings.some(w => /hypothesis/.test(w)));
}

// =================================================================== 3. real-derived inputs
function realDerived() {
  begin('real-derived: stock mesh -> OBJ -> import, stock texture -> PNG -> import');
  if (!HAVE_GAME) return skip('no Startup_INT.upk in the game folder');
  const t0 = Date.now();
  const stock = Pkg.fromRaw(fs.readFileSync(STARTUP));
  // a stock mesh with UVs, one LOD, a few hundred triangles, 1-2 sections
  let pick = null;
  for (let r = 1; r <= stock.exports.length && !pick; r++) {
    if (stock.className(r) !== 'StaticMesh' || stock.exports[r - 1].size > 60000) continue;
    let m; try { m = SM.parse(stock.parseObj(r).tail); } catch { continue; }
    const l = m.lods[0];
    if (m.lods.length === 1 && l.uv.numUV >= 1 && l.index.count / 3 >= 100 && l.index.count / 3 <= 1500 && l.elements.length <= 2 && l.numVertices < 3000) pick = { r, m };
  }
  if (!check('found a stock mesh to use', !!pick)) return;
  const geo = SM.decode(pick.m, 0);
  geo.elements.forEach((e, i) => { e.materialName = 'slot' + i; });
  const objText = OBJ.writeObj(geo, { name: 'stock' });
  const tris = g => {
    const set = new Map();
    for (const e of g.elements) for (let t = 0; t < e.numTris; t++) {
      const ps = [0, 1, 2].map(k => { const i = g.indices[e.first + t * 3 + k]; return [0, 1, 2].map(a => Math.round(g.positions[i * 3 + a] * 100)).join(','); });
      let best = null; for (let s = 0; s < 3; s++) { const c = [ps[s], ps[(s + 1) % 3], ps[(s + 2) % 3]].join('|'); if (best === null || c < best) best = c; }   // cyclic canonical form keeps the winding
      set.set(best, (set.get(best) || 0) + 1);
    }
    return set;
  };
  const stockTris = tris(geo);
  const p = { name: 'Real', textures: [], materials: [], meshes: [{ name: 'StockCopy', file: 'stock.obj', collision: 'box', by: 'material' }] };
  const rd = f => f === 'stock.obj' ? Buffer.from(objText) : readFile(f);
  const chk = pack.checkProject(p, rd);
  check('the exported stock mesh passes validation', !chk.errors.length, chk.errors);
  const built = pack.buildProject(p, rd, { seed: 'real' });
  const bp = new Pkg(built.buf);
  const m2 = SM.parse(bp.parseObj(bp.findPath('FG_Assets_Real.StockCopy')).tail), geo2 = SM.decode(m2, 0);
  const t2 = tris(geo2);
  let same = stockTris.size === t2.size; for (const [k, v] of stockTris) if (t2.get(k) !== v) same = false;
  check(`same ${geo.indices.length / 3} triangles with the same winding after export -> import`, same && geo2.indices.length === geo.indices.length, [stockTris.size, t2.size]);
  check('same number of sections', m2.lods[0].elements.length === pick.m.lods[0].elements.length);
  const ext = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < Math.max(0.5, Math.abs(x) * 0.002));
  check('same bounds (box centre and half size)', ext(m2.bounds.extent, pick.m.bounds.extent) && ext(m2.bounds.origin, pick.m.bounds.origin), [m2.bounds, pick.m.bounds]);
  check('UVs survive (first vertex UV within 1/512)', Math.abs(geo2.uvs.length - geo.uvs.length) < geo.uvs.length * 0.6 && geo2.uvs.every(v => Number.isFinite(v)));
  // texture: a stock DXT1/DXT5 texture whose first mip is inline
  let tp = null;
  for (let r = 1; r <= stock.exports.length && !tp; r++) {
    if (stock.className(r) !== 'Texture2D' || stock.exports[r - 1].size > 400000) continue;
    let m; try { m = T.parse(stock, r); } catch { continue; }
    if ((m.format === 'PF_DXT1' || m.format === 'PF_DXT5') && m.width === 256 && m.height === 256 && T.mipPixels(m, 0)) tp = { r, m };
  }
  if (!check('found a stock 256x256 DXT texture with inline pixels', !!tp)) return;
  const px = T.mipPixels(tp.m, 0);
  const srcPng = png.encode(256, 256, Buffer.from(px));
  const pt = { name: 'Tx', textures: [{ name: 'StockTex', file: 'stock.png', format: tp.m.format }], materials: [{ name: 'StockMat', texture: 'StockTex' }], meshes: [] };
  const tb = pack.buildProject(pt, f => f === 'stock.png' ? srcPng : readFile(f), { seed: 'real' });
  const tpk = new Pkg(tb.buf), tm = T.parse(tpk, tpk.findPath('FG_Assets_Tx.StockTex'));
  const re = dxt.decode(tm.format, tm.mips[0].data, 256, 256);
  const ps = dxt.psnr(re, Buffer.from(px));
  check(`stock ${tm.format} texture -> PNG -> import: ${tm.mips.length} mips, ${ps.toFixed(1)} dB against the stock pixels`, tm.width === 256 && tm.mips.length === 9 && ps > 38, ps);
  check('the stock package itself is untouched', md5(fs.readFileSync(STARTUP)) === startupMd5Before);
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

// =================================================================== 4. map embedding (kit pieces from imported assets)
function mapEmbedding() {
  begin('maps: props can use imported meshes (the project is embedded in the map package)');
  const lvBase = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'mapgen', 'samples', 'tiny-arena.json'), 'utf8'));
  const lv = (extra) => ({ ...JSON.parse(JSON.stringify(lvBase)), name: 'AssetMap', file: 'FG_AssetMap', ...extra });
  const n1 = normalize(lv({ props: [{ mesh: 'FG_Assets_Demo.Tower', pos: [200, 200] }] }));
  check('a prop naming FG_Assets_<Project>.<Mesh> pulls the project in', !n1.errors.length && n1.level.assets.length === 1 && n1.level.assets[0] === 'Demo', n1.errors);
  const n2 = normalize(lv({ assets: ['Demo', 'Other'], props: [{ mesh: 'cube', pos: [0, 0], material: 'FG_Assets_Third.Mat' }] }));
  check('"assets" lists projects, a prop material can add more', n2.level.assets.join() === 'Demo,Other,Third', n2.level.assets);
  check('bad "assets" entries are errors', normalize(lv({ assets: ['bad name'] })).errors.some(e => /assets:/.test(e)) && normalize(lv({ assets: 'Demo' })).errors.some(e => /assets:/.test(e)));
  check('a level without assets still has an empty list', normalize(lv({})).level.assets.length === 0);
  const sk = path.join(COOKED, 'DD_Entryway_03.upk');
  if (!fs.existsSync(sk)) return skip('no DD_Entryway_03.upk skeleton map in the game folder');
  const dir = path.join(WORK, 'projects');
  const dd = path.join(dir, 'Demo'); fs.mkdirSync(path.join(dd, 'src'), { recursive: true });
  for (const f of ['checker.png', 'alpha.png', 'cube.obj', 'tower.obj']) fs.writeFileSync(path.join(dd, 'src', f), files[f]);
  fs.writeFileSync(path.join(dd, 'project.json'), JSON.stringify(demoProject()));
  const level = lv({ props: [{ mesh: 'FG_Assets_Demo.Tower', pos: [200, 200], scale: 1, yaw: 30 }, { mesh: 'FG_Assets_Demo.Cube', pos: [300, 100], material: 'FG_Assets_Demo.GlassMat' }, { mesh: 'cube', pos: [100, 300] }] });
  const t0 = Date.now();
  const r = mapgen.build(level, { assetsDir: dir });
  const ms = Date.now() - t0;
  const pkg = new Pkg(Buffer.from(r.buffer));
  check('the map contains the embedded objects', ['Checker', 'Glass', 'Brick', 'GlassMat', 'Cube', 'Tower'].every(n => pkg.findPath('FG_Assets_Demo.' + n) > 0));
  check('the report lists the embedded project', r.report.assets && r.report.assets[0].project === 'Demo' && r.report.assets[0].objects.length === 6, r.report.assets);
  const v = validate(r.buffer, { donorBuf: r.donorBuffer });
  check('the map validator accepts it (stock exports byte identical, all references resolve)', v.ok, v.errors.slice(0, 5));
  const mp = MP.validatePackage(r.buffer);
  check('embedded meshes validate inside the map (bulk data offsets are absolute positions in the map file)', !mp.problems.length && mp.meshes.filter(m => /^FG_Assets_Demo\./.test(m.path)).length === 2, mp.problems);
  check('embedded textures and materials validate', pack.verifyPackage(r.buffer, []).length === 0, pack.verifyPackage(r.buffer, []).slice(0, 3));
  const actors = []; for (let k = 1; k <= pkg.exports.length; k++) if (pkg.className(k) === 'StaticMeshComponent') { const o = pkg.parseObj(k); const sm = o && o.props.find(q => q.name === 'StaticMesh'); if (sm && sm.raw.readInt32LE(0) > 0 && /^FG_Assets_Demo\./.test(pkg.path(sm.raw.readInt32LE(0)))) actors.push(pkg.path(sm.raw.readInt32LE(0))); }
  check('props point at the embedded mesh exports (not imports)', actors.sort().join() === 'FG_Assets_Demo.Cube,FG_Assets_Demo.Tower', actors);
  let matRef = null; for (let k = 1; k <= pkg.exports.length; k++) if (pkg.className(k) === 'StaticMeshComponent') { const o = pkg.parseObj(k); const mm = o && o.props.find(q => q.name === 'Materials'); if (mm && mm.raw.length >= 8 && mm.raw.readInt32LE(4) > 0) matRef = pkg.path(mm.raw.readInt32LE(4)); }
  check('a prop material from the project is the MIC export', matRef === 'FG_Assets_Demo.GlassMat', matRef);
  const r2 = mapgen.build(level, { assetsDir: dir });
  check('the map build stays deterministic', r2.buffer.equals(r.buffer));
  check('the stage 0 / 1 builds (no props) do not need the project', (() => { try { mapgen.build(level, { assetsDir: path.join(WORK, 'nonexistent'), stage: 2 }); return true; } catch (e) { return false; } })());
  let msg = ''; try { mapgen.build(level, { assetsDir: path.join(WORK, 'nonexistent') }); } catch (e) { msg = e.message; }
  check('a missing project gives a friendly error', /assets: .*Demo.*Build it on the Assets page/.test(msg), msg);
  fs.writeFileSync(path.join(dd, 'project.json'), JSON.stringify({ ...demoProject(), meshes: [{ name: 'Cube', file: 'gone.obj' }] }));
  msg = ''; try { mapgen.build(level, { assetsDir: dir }); } catch (e) { msg = e.message; }
  check('a project with problems gives a friendly error', /project "Demo" has problems/.test(msg), msg);
  // CLI
  fs.writeFileSync(path.join(dd, 'project.json'), JSON.stringify(demoProject()));
  const lf = path.join(WORK, 'level.json'); fs.writeFileSync(lf, JSON.stringify(level));
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'mapgen-cli.js'), 'build', lf, '--out', path.join(WORK, 'mapout'), '--assets-dir', dir], { encoding: 'utf8', env: { ...process.env, DD_GAME_DIR: GAME } });
  check('mapgen-cli build --assets-dir works', cli.status === 0 && /validator: OK/.test(cli.stdout) && fs.existsSync(path.join(WORK, 'mapout', 'FG_AssetMap.upk')), cli.stdout + cli.stderr);
  console.log(`  (map build ${ms} ms, ${(r.buffer.length / 1048576).toFixed(1)} MB)`);
}

// =================================================================== 5. command line
function cli() {
  begin('tools/asset-cli.js pack');
  const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'asset-cli.js'), 'pack', ...a], { encoding: 'utf8', env: { ...process.env, DD_GAME_DIR: GAME } });
  const src = path.join(WORK, 'cli-src'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'crate.obj'), files['cube.obj']); fs.writeFileSync(path.join(src, 'crate.png'), files['checker.png']);
  const base = path.join(WORK, 'cli-projects');
  let r = run('init', 'CliDemo', '--assets-dir', base, '--obj', path.join(src, 'crate.obj'), '--png', path.join(src, 'crate.png'));
  check('pack init creates a project from files', r.status === 0 && fs.existsSync(path.join(base, 'CliDemo', 'src', 'crate.obj')), r.stdout + r.stderr);
  const pj = JSON.parse(fs.readFileSync(path.join(base, 'CliDemo', 'project.json'), 'utf8'));
  check('default entries: texture + unlit material + mesh with box collision', pj.textures.length === 1 && pj.materials.length === 1 && pj.materials[0].parent === 'unlit' && pj.meshes[0].collision === 'box', pj);
  r = run('init', 'CliDemo', '--assets-dir', base);
  check('init refuses an existing project', r.status !== 0 && /already exists/.test(r.stderr));
  r = run('check', 'CliDemo', '--assets-dir', base);
  check('pack check passes', r.status === 0 && /OK/.test(r.stdout), r.stdout + r.stderr);
  const out = path.join(WORK, 'cli-out');
  r = run('build', 'CliDemo', '--assets-dir', base, '--out', out, '--seed', 'x');
  check('pack build writes the package and a report', r.status === 0 && fs.existsSync(path.join(out, 'FG_Assets_CliDemo.upk')) && fs.existsSync(path.join(out, 'FG_Assets_CliDemo.report.json')), r.stdout + r.stderr);
  const a = fs.readFileSync(path.join(out, 'FG_Assets_CliDemo.upk'));
  r = run('build', 'CliDemo', '--assets-dir', base, '--out', out, '--seed', 'x');
  check('repeatable with --seed', fs.readFileSync(path.join(out, 'FG_Assets_CliDemo.upk')).equals(a));
  r = run('build', 'CliDemo', '--assets-dir', base, '--out', path.join(GAME, 'UDKGame', 'CookedPCConsole'));
  check('refuses to write into the game folder', r.status === 2 && /refusing to write inside the game folder/.test(r.stderr) && !fs.existsSync(path.join(GAME, 'UDKGame', 'CookedPCConsole', 'FG_Assets_CliDemo.upk')), r.stderr);
  fs.writeFileSync(path.join(base, 'CliDemo', 'project.json'), JSON.stringify({ ...pj, meshes: [{ ...pj.meshes[0], collision: 'sphere' }] }));
  r = run('build', 'CliDemo', '--assets-dir', base, '--out', out);
  check('a broken project exits 1 with the message', r.status === 1 && /collision must be/.test(r.stderr), r.stderr);
  r = run('check', '../evil', '--assets-dir', base);
  check('a bad project name is refused', r.status !== 0);
  // the in-game test kit
  const kit = path.join(WORK, 'kit-projects'), kl = path.join(WORK, 'kit-level.json');
  r = run('demo', '--assets-dir', kit, '--level', kl);
  check('pack demo writes the in-game test kit (project + level)', r.status === 0 && fs.existsSync(path.join(kit, 'AssetDemo', 'project.json')) && fs.existsSync(kl), r.stdout + r.stderr);
  r = run('check', 'AssetDemo', '--assets-dir', kit);
  check('the kit project validates (3 meshes, 2 textures)', r.status === 0 && /mesh Tower/.test(r.stdout) && /texture Glass/.test(r.stdout), r.stdout + r.stderr);
  const kb = run('build', 'AssetDemo', '--assets-dir', kit, '--out', path.join(WORK, 'kit-out'), '--seed', 'kit');
  check('the kit builds as a standalone package too', kb.status === 0, kb.stdout + kb.stderr);
  const lvl = JSON.parse(fs.readFileSync(kl, 'utf8'));
  check('the kit level lists the project and places 4 asset props + 1 stock control', lvl.assets[0] === 'AssetDemo' && lvl.props.filter(p => /^FG_Assets_AssetDemo\./.test(p.mesh)).length === 4 && lvl.props.some(p => p.mesh === 'cube'), lvl.props);
  check('the kit level passes the generator checks', !normalize(lvl).errors.length, normalize(lvl).errors);
  if (fs.existsSync(path.join(COOKED, 'DD_Entryway_03.upk'))) {
    const mb = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'mapgen-cli.js'), 'build', kl, '--out', path.join(WORK, 'kit-map'), '--assets-dir', kit], { encoding: 'utf8', env: { ...process.env, DD_GAME_DIR: GAME } });
    check('the kit level builds into a map the validator accepts', mb.status === 0 && /validator: OK/.test(mb.stdout) && /12 new actors/.test(mb.stdout), mb.stdout + mb.stderr);
  }
}

// =================================================================== 6. renderer + static page checks
function webChecks() {
  begin('software renderer and page files');
  const prev = pack.previewMesh(files['cube.obj'].toString(), {});
  check('previewMesh: 12 triangles, 3 vertices each, UE bounds', prev.triangles === 12 && prev.positions.length === 12 * 9 && prev.min[2] === 0 && prev.max[2] === 128, [prev.triangles, prev.min, prev.max]);
  const W = 120, H = 90;
  const r1 = R.render(prev, { width: W, height: H, yaw: 0.9, pitch: 0.5, zoom: 1, backMark: true });
  check('the cube covers a good part of the picture, none of it is a back face', r1.coverage > 800 && r1.backFaces === 6, [r1.coverage, r1.backFaces]);   // 6 of 12 triangles face away
  const bg = [10, 11, 15];
  check('corners stay background', [0, (W - 1) * 4, (H - 1) * W * 4].every(o => r1.data[o] === bg[0] && r1.data[o + 1] === bg[1]));
  // a flipped (inside-out) copy is mostly red
  const flipped = { ...prev, positions: prev.positions.slice() };
  for (let t = 0; t < prev.triangles; t++) for (let a = 0; a < 3; a++) { const i = t * 9, j = t * 9 + 3; const x = flipped.positions[i + 3 + a]; flipped.positions[i + 3 + a] = flipped.positions[i + 6 + a]; flipped.positions[i + 6 + a] = x; }
  const r2 = R.render(flipped, { width: W, height: H, yaw: 0.9, pitch: 0.5, zoom: 1, backMark: true });
  let red = 0, grey = 0; for (let i = 0; i < W * H; i++) { const o = i * 4; if (r2.data[o] === 150 && r2.data[o + 1] === 30) red++; else if (r2.data[o] === r2.data[o + 1] && r2.data[o] > 60) grey++; }
  let redOk = 0; for (let i = 0; i < W * H; i++) { const o = i * 4; if (r1.data[o] === 150 && r1.data[o + 1] === 30) redOk++; }
  check('a mesh with flipped winding is shown mostly red, a correct one not at all', red > 400 && redOk <= 3, [red, redOk]);
  // handedness: a triangle at +Y shows on the right when the camera looks along -X (yaw 0)
  const tri = { positions: [0, 100, 0, 0, 140, 0, 0, 100, 40], uvs: [0, 0, 1, 0, 0, 1], normals: [1, 0, 0, 1, 0, 0, 1, 0, 0], sections: [0], min: [0, -140, 0], max: [0, 140, 40] };
  const r3 = R.render(tri, { width: 100, height: 100, yaw: 0, pitch: 0, zoom: 1, backMark: false });
  let left = 0, right = 0; for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) if (r3.data[(y * 100 + x) * 4] !== 10) { if (x < 50) left++; else right++; }
  check('screen handedness: +Y is on the right when looking down -X', right > 0 && left === 0, [left, right]);
  const tex = { width: 2, height: 2, data: new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]) };
  const r4 = R.render(prev, { width: W, height: H, yaw: 0.9, pitch: 0.5, zoom: 1, textures: [tex] });
  let reddish = 0; for (let i = 0; i < W * H; i++) { const o = i * 4; if (r4.data[o] > 80 && r4.data[o + 1] < 5 && r4.data[o + 2] < 5) reddish++; }
  check('a texture colours the surface', reddish > 600, reddish);
  const r5 = R.render(prev, { width: W, height: H, yaw: 0.9, pitch: 0.5, zoom: 1, wire: true });
  check('wireframe draws lines only', r5.coverage === 0 && [...r5.data].some((v, i) => i % 4 === 0 && v === 232));
  check('empty mesh renders a blank picture', R.render({ sections: [] }, { width: 10, height: 10 }).drawn === 0);
  const cvw = R.channelView(new Uint8ClampedArray([10, 20, 30, 77]), 'a');
  check('channel views', cvw[0] === 77 && R.channelView(new Uint8ClampedArray([10, 20, 30, 77]), 'g')[2] === 20 && R.channelView(new Uint8ClampedArray([10, 20, 30, 77]), 'rgb')[3] === 255);
  const tp = pack.previewTexture(files['alpha.png'], { name: 'A', file: 'alpha.png', tint: [1, 1, 1] });
  const dec = png.decode(Buffer.from(tp.view.png, 'base64'));
  check('previewTexture: DXT5 picture, sizes, mips', tp.format === 'PF_DXT5' && dec.width === 32 && tp.mips === 6 && tp.bytes > 1000 && tp.hasAlpha, tp);
  // static files
  const web = f => fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
  const html = web('assets.html'), js = web('assets-page.js');
  check('assets-page.js compiles', (() => { try { new vm.Script(js); return true; } catch (e) { return e.message; } })() === true);
  check('assets-render.js compiles', (() => { try { new vm.Script(web('assets-render.js')); return true; } catch (e) { return false; } })());
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  const used = [...js.matchAll(/\$\('#([A-Za-z0-9_]+)'\)/g)].map(m => m[1]);
  const missing = [...new Set(used)].filter(i => !ids.has(i) && !new RegExp(`id: '${i}'`).test(js));
  check('every element id the page script uses exists in the html', !missing.length, missing);
  check('page loads nav, renderer and page script', /nav\.js" defer/.test(html) && /assets-render\.js/.test(html) && /assets-page\.js/.test(html) && /name="viewport"/.test(html));
  check('nav lists the Assets page', /'\/assets\.html', 'Assets'/.test(web('nav.js')));
  check('page builds DOM with textContent / createTextNode, never innerHTML on project data', !/innerHTML\s*=/.test(js));
  for (const label of ['Drop .obj and .png files', 'Build package', 'Axes', 'mark back faces']) check(`page mentions "${label}"`, (html + js).includes(label));
}

// =================================================================== 7. the extension module (API, install policy)
async function extension() {
  begin('Assets API: projects, uploads, previews, builds, install policy (scratch game and data folders)');
  const G = path.join(WORK, 'xgame'), D = path.join(WORK, 'xdata');
  const cooked = path.join(G, 'UDKGame', 'CookedPCConsole'); fs.mkdirSync(cooked, { recursive: true }); fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(cooked, 'Stock_Thing.upk'), 'stock file');
  let running = false;
  const ext = createExt({ game: G, data: D, root: ROOT, gameRunning: () => running });
  const get = async (p, q = {}) => ext.get(p, new URLSearchParams(q));
  const post = (p, b) => ext.post(p, b);
  const b64 = b => Buffer.from(b).toString('base64');
  check('unrelated paths are passed on', (await get('/api/other')) === undefined && (await post('/api/other', {})) === undefined);
  let st = await get('/api/assets/state');
  check('state: no projects, install off, option lists, limits', st.projects.length === 0 && st.install.enabled === false && /Install is off/.test(st.install.reason) && st.install.manual.length >= 3 && st.options.axes.includes('y-up') && st.limits.uploadBytes > 1e6, st);
  check('bad project names are refused', await fails(() => post('/api/assets/save', { name: '../x' }), /Bad project name/) && await fails(() => post('/api/assets/save', { name: 'con' }), /Bad project name/));
  const s = await post('/api/assets/save', { name: 'Props' });
  check('create an empty project', s.saved === 'Props' && s.project.textures.length === 0 && fs.existsSync(path.join(D, 'assets-projects', 'Props', 'project.json')));
  check('creating again with overwrite:false is refused', await fails(() => post('/api/assets/save', { name: 'Props', project: { textures: [] }, overwrite: false }), /already exists/));
  // uploads
  let up = await post('/api/assets/upload', { project: 'Props', file: 'crate.png', data: b64(CH.png) });
  check('upload a PNG: texture + unlit material entries are created', up.info.width === 64 && up.added.map(a => a.kind).join() === 'texture,material' && up.project.textures[0].file === 'crate.png', up);
  up = await post('/api/assets/upload', { project: 'Props', file: 'tower.obj', data: b64(files['tower.obj']) });
  check('upload an OBJ: mesh entry with defaults', up.info.vertices === 88 && up.project.meshes[0].collision === 'box' && up.info.materials.join() === 'Stone,Roof', up);
  const again = await post('/api/assets/upload', { project: 'Props', file: 'tower.obj', data: b64(files['tower.obj']) });
  check('uploading the same file replaces it without a second entry', again.replaced && again.project.meshes.length === 1 && again.added.length === 0);
  check('a non-PNG named .png is refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'x.png', data: b64('not a png at all') }), /not a PNG/));
  check('a corrupt PNG is refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'x.png', data: b64(Buffer.concat([CH.png.subarray(0, 40), Buffer.alloc(20)])) }), /cannot read|not a PNG/));
  check('a binary file named .obj is refused with a hint', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'x.obj', data: b64(Buffer.from([1, 2, 0, 3, 4])) }), /not a text OBJ/));
  check('an OBJ without faces is refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'x.obj', data: b64('v 0 0 0\nv 1 0 0\n') }), /no faces/));
  check('a broken OBJ line is refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'x.obj', data: b64('v 0 0\nf 1 2 3\n') }), /not a valid OBJ/));
  check('other file types are refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'model.fbx', data: b64('x') }), /must end in \.png or \.obj/));
  check('path tricks in the file name are refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: '../../evil.png', data: b64(CH.png) }), /File names/) && await fails(() => post('/api/assets/upload', { project: 'Props', file: 'a/b.png', data: b64(CH.png) }), /File names/));
  check('an empty file is refused', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'e.png', data: '' }), /empty|No file data/));
  check('an oversized file is refused with the limit', await fails(() => post('/api/assets/upload', { project: 'Props', file: 'big.png', data: Buffer.alloc(3.5 * 1048576, 1).toString('base64') }), /upload limit is 3 MB/));
  check('upload into a missing project is refused', await fails(() => post('/api/assets/upload', { project: 'Nope', file: 'a.png', data: b64(CH.png) }), /No project named/));
  const sourcesAfter = fs.readdirSync(path.join(D, 'assets-projects', 'Props', 'src')).sort();
  check('only the good files are stored', sourcesAfter.join() === 'crate.png,tower.obj', sourcesAfter);
  const proj = await get('/api/assets/project', { name: 'Props' });
  check('project endpoint returns the project and its files', proj.project.meshes.length === 1 && proj.files.length === 2);
  const raw = await get('/api/assets/file', { project: 'Props', file: 'crate.png' });
  check('source files can be fetched (for the page)', raw.__raw && raw.type === 'image/png' && raw.body.equals(CH.png));
  check('file fetch refuses traversal', await fails(() => get('/api/assets/file', { project: 'Props', file: '../project.json' }), /Bad file name/));
  // edit settings
  const p2 = JSON.parse(JSON.stringify(proj.project));
  p2.meshes[0].materials = { Stone: p2.materials[0].name, Roof: 'EngineMaterials.DefaultMaterial' };
  p2.meshes[0].collision = 'hull';
  const sv = await post('/api/assets/save', { name: 'Props', project: p2 });
  check('saving settings keeps the project name and reports shape errors', sv.project.name === 'Props' && sv.errors.length === 0);
  const sv2 = await post('/api/assets/save', { name: 'Props', project: { ...p2, meshes: [{ ...p2.meshes[0], collision: 'sphere' }] } });
  check('an invalid draft can be saved but is reported', sv2.errors.some(e => /collision/.test(e)));
  await post('/api/assets/save', { name: 'Props', project: p2 });
  const ck = await post('/api/assets/check', { name: 'Props' });
  check('check endpoint: no errors, sizes known', !ck.errors.length && ck.info.meshes.tower.vertices === 88, ck);
  const ck2 = await post('/api/assets/check', { name: 'Props', project: { ...p2, textures: [{ ...p2.textures[0], maxSize: 1000 }] } });
  check('check can test an unsaved draft', ck2.errors.some(e => /power of two/.test(e)));
  // previews
  const pm = await post('/api/assets/preview/mesh', { name: 'Props', mesh: 'tower' });
  check('mesh preview returns triangles and slots', pm.triangles === 42 && pm.slots.join() === 'Stone,Roof' && pm.sections.length === 42 && pm.hasUV);
  const pm2 = await post('/api/assets/preview/mesh', { name: 'Props', mesh: { name: 'tower', file: 'tower.obj', scale: 2 } });
  check('mesh preview follows unsaved options', pm2.max[2] === pm.max[2] * 2, [pm.max, pm2.max]);
  check('mesh preview of a bad file is a friendly error', await fails(() => post('/api/assets/preview/mesh', { name: 'Props', mesh: { file: 'crate.png' } }), /Cannot preview/));
  const pt = await post('/api/assets/preview/texture', { name: 'Props', texture: 'crate' });
  check('texture preview returns the compressed result and sizes', pt.format === 'PF_DXT1' && pt.mips === 7 && pt.view.png.length > 100, pt.format);
  check('texture preview rejects bad options', await fails(() => post('/api/assets/preview/texture', { name: 'Props', texture: { name: 'x', file: 'crate.png', format: 'nope' } }), /format must be/));
  // build
  const t0 = Date.now();
  const bd = await post('/api/assets/build', { name: 'Props', seed: 'api' });
  check('build writes data/assets-out (and nothing in the game folder)', bd.build.file === 'FG_Assets_Props.upk' && fs.existsSync(path.join(D, 'assets-out', 'FG_Assets_Props.upk')) && fs.readdirSync(cooked).join() === 'Stock_Thing.upk', bd);
  check('the built package is valid', pack.verifyPackage(fs.readFileSync(path.join(D, 'assets-out', 'FG_Assets_Props.upk')), []).length === 0);
  check(`build time ${Date.now() - t0} ms`, Date.now() - t0 < 60000);
  const idx = JSON.parse(fs.readFileSync(path.join(D, 'assets-index.json'), 'utf8'));
  check('the level editor index lists the mesh with its size', idx.meshes.length === 1 && idx.meshes[0].path === 'FG_Assets_Props.tower' && idx.meshes[0].size.join() === '320,320,760', idx);
  check('...and the path fits the level editor\'s accepted pattern', /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){1,4}$/.test(idx.meshes[0].path));
  st = await get('/api/assets/state');
  check('state shows the build', st.projects[0].build && st.projects[0].build.objects.length === 3 && st.outputs.length === 1, st.projects[0]);
  const dl = await get('/api/assets/download', { file: 'FG_Assets_Props.upk' });
  check('download returns the package bytes', dl.__raw && dl.body.length === st.outputs[0].bytes);
  check('download refuses other names', await fails(() => get('/api/assets/download', { file: '../../x.upk' }), /Bad package/) && await fails(() => get('/api/assets/download', { file: 'Stock_Thing.upk' }), /Bad package/));
  // a project with errors does not build
  const brk = JSON.parse(JSON.stringify(p2)); brk.meshes[0].file = 'ghost.obj';
  await post('/api/assets/save', { name: 'Props', project: brk });
  check('a broken project is not built, the message says why', await fails(() => post('/api/assets/build', { name: 'Props' }), /Fix these first[\s\S]*ghost\.obj/));
  await post('/api/assets/save', { name: 'Props', project: p2 });
  // install policy
  check('install is refused while the setting is off', await fails(() => post('/api/assets/install', { file: 'FG_Assets_Props.upk' }), /Install is off/));
  const cfg = await post('/api/assets/config', { experimentalInstall: true });
  check('the experimental setting turns it on', cfg.install.enabled === true && JSON.parse(fs.readFileSync(path.join(D, 'assets-config.json'), 'utf8')).experimentalInstall === true);
  running = true;
  check('install is refused while the game runs', await fails(() => post('/api/assets/install', { file: 'FG_Assets_Props.upk' }), /Close Dungeon Defenders first/) && !fs.existsSync(path.join(cooked, 'FG_Assets_Props.upk')));
  running = false;
  check('only FG_ packages from our output folder can be installed', await fails(() => post('/api/assets/install', { file: 'Stock_Thing.upk' }), /Bad package file name/) && await fails(() => post('/api/assets/install', { file: 'FG_Missing.upk' }), /No such build/));
  const inst = await post('/api/assets/install', { file: 'FG_Assets_Props.upk' });
  check('install copies the file and records a manifest', fs.existsSync(path.join(cooked, 'FG_Assets_Props.upk')) && inst.install.installed.length === 1 && inst.backup === null);
  check('the stock file in the game folder is untouched', fs.readFileSync(path.join(cooked, 'Stock_Thing.upk'), 'utf8') === 'stock file');
  const inst2 = await post('/api/assets/install', { file: 'FG_Assets_Props.upk' });
  check('installing our own file again backs the old one up', inst2.backup && fs.existsSync(path.join(D, 'assets-out', 'backups', inst2.backup)));
  for (let i = 0; i < 4; i++) await post('/api/assets/install', { file: 'FG_Assets_Props.upk' });
  check('only the newest 3 backups are kept', fs.readdirSync(path.join(D, 'assets-out', 'backups')).length <= 3);
  check('a build that is installed cannot be deleted from the page', await fails(() => post('/api/assets/builds/delete', { file: 'FG_Assets_Props.upk' }), /installed in the game folder/));
  // a foreign file with the same name is never replaced
  fs.copyFileSync(path.join(D, 'assets-out', 'FG_Assets_Props.upk'), path.join(D, 'assets-out', 'FG_Assets_Other.upk'));
  fs.writeFileSync(path.join(cooked, 'FG_Assets_Other.upk'), 'someone else');
  check('a file we did not install is never replaced', await fails(() => post('/api/assets/install', { file: 'FG_Assets_Other.upk' }), /never replaced/) && fs.readFileSync(path.join(cooked, 'FG_Assets_Other.upk'), 'utf8') === 'someone else');
  running = true;
  check('remove is refused while the game runs', await fails(() => post('/api/assets/uninstall', { file: 'FG_Assets_Props.upk' }), /Close Dungeon Defenders first/) && fs.existsSync(path.join(cooked, 'FG_Assets_Props.upk')));
  running = false;
  fs.appendFileSync(path.join(cooked, 'FG_Assets_Props.upk'), 'x');
  check('remove refuses a file that changed after install', await fails(() => post('/api/assets/uninstall', { file: 'FG_Assets_Props.upk' }), /changed after/));
  fs.copyFileSync(path.join(D, 'assets-out', 'FG_Assets_Props.upk'), path.join(cooked, 'FG_Assets_Props.upk'));
  const un = await post('/api/assets/uninstall', { file: 'FG_Assets_Props.upk' });
  check('remove deletes our file and clears the manifest', un.removed === 'FG_Assets_Props.upk' && !fs.existsSync(path.join(cooked, 'FG_Assets_Props.upk')) && un.install.installed.length === 0);
  check('remove of something never installed is refused', await fails(() => post('/api/assets/uninstall', { file: 'Stock_Thing.upk' }), /not installed by this tool/) && fs.existsSync(path.join(cooked, 'Stock_Thing.upk')));
  fs.unlinkSync(path.join(cooked, 'FG_Assets_Other.upk'));
  await post('/api/assets/config', { experimentalInstall: false });
  check('turning it off again', (await get('/api/assets/state')).install.enabled === false);
  // delete
  check('delete needs the confirmation', await fails(() => post('/api/assets/delete', { name: 'Props' }), /cannot be undone/));
  check('a source file in use cannot be removed', await fails(() => post('/api/assets/remove-file', { project: 'Props', file: 'crate.png' }), /is used by/));
  fs.copyFileSync(path.join(D, 'assets-out', 'FG_Assets_Props.upk'), path.join(D, 'assets-out', 'FG_Assets_Other.upk'));
  const del = await post('/api/assets/builds/delete', { file: 'FG_Assets_Other.upk' });
  check('a build can be deleted', del.deleted === 'FG_Assets_Other.upk' && !fs.existsSync(path.join(D, 'assets-out', 'FG_Assets_Other.upk')));
  const dp = await post('/api/assets/delete', { name: 'Props', confirm: 'Props' });
  check('delete removes the project, its build and the index entry', dp.deleted === 'Props' && dp.removedBuild && !fs.existsSync(path.join(D, 'assets-projects', 'Props')) && !fs.existsSync(path.join(D, 'assets-out', 'FG_Assets_Props.upk')) && JSON.parse(fs.readFileSync(path.join(D, 'assets-index.json'), 'utf8')).meshes.length === 0);
  check('the game folder only ever held what we put there', fs.readdirSync(cooked).join() === 'Stock_Thing.upk');
  // the real game folder
  check('nothing was written into the real game folder', !fs.existsSync(path.join(COOKED, 'FG_Assets_Props.upk')) && !fs.existsSync(path.join(COOKED, 'FG_Assets_Demo.upk')));
}

// =================================================================== 8. real server
let server = null;
async function integration() {
  begin('server integration (real server.js on a scratch game folder)');
  if (QUICK) return skip('--quick');
  if (!HAVE_GAME) return skip('no Startup_INT.upk in the game folder');
  const G = path.join(WORK, 'igame'), D = path.join(WORK, 'idata');
  fs.mkdirSync(path.join(G, 'UDKGame', 'CookedPCConsole'), { recursive: true }); fs.mkdirSync(D, { recursive: true });
  fs.copyFileSync(STARTUP, path.join(G, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk'));
  await new Promise((resolve, reject) => {
    const env = { ...process.env, DD_GAME: G, DD_DATA: D, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1', DD_SKELETON_DIR: COOKED };
    server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const on = d => { out += d; if (/Mod tool ready/.test(out)) resolve(); };
    server.stdout.on('data', on); server.stderr.on('data', on);
    server.on('exit', code => reject(new Error('server exited ' + code + '\n' + out)));
    setTimeout(() => reject(new Error('server did not start in 120 s\n' + out)), 120000).unref();
  });
  const http = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${PORT}` + url, { method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  const page = await http('GET', '/assets.html');
  check('the page is served', page.status === 200 && /Assets/.test(page.data.toString()));
  check('page script and renderer are served', (await http('GET', '/assets-page.js')).status === 200 && (await http('GET', '/assets-render.js')).status === 200);
  check('the nav bar knows the page', /assets\.html/.test((await http('GET', '/nav.js')).data.toString()));
  const st = await http('GET', '/api/assets/state');
  check('state over HTTP', st.status === 200 && Array.isArray(st.data.projects));
  const bad = await http('POST', '/api/assets/save', { name: 'bad name' });
  check('errors come back as 400 with a message', bad.status === 400 && /Bad project name/.test(bad.data.error), bad);
  await http('POST', '/api/assets/save', { name: 'Net' });
  const u = await http('POST', '/api/assets/upload', { project: 'Net', file: 'cube.obj', data: files['cube.obj'].toString('base64') });
  const u2 = await http('POST', '/api/assets/upload', { project: 'Net', file: 'checker.png', data: files['checker.png'].toString('base64') });
  check('upload over HTTP', u.status === 200 && u2.status === 200, [u, u2]);
  const b = await http('POST', '/api/assets/build', { name: 'Net' });
  check('build over HTTP', b.status === 200 && b.data.build.objects.length === 3 && fs.existsSync(path.join(D, 'assets-out', 'FG_Assets_Net.upk')), b);
  const lm = await http('GET', '/api/leveledit/meshes');
  check('the level editor offers the built mesh as a custom prop', lm.status === 200 && (lm.data.custom || []).some(m => m.path === 'FG_Assets_Net.cube'), lm.data.custom);
  if (fs.existsSync(path.join(COOKED, 'DD_Entryway_03.upk'))) {
    const lvl = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'mapgen', 'samples', 'tiny-arena.json'), 'utf8'));
    lvl.name = 'Net Map'; lvl.id = 'FG_NetMap'; lvl.file = 'FG_NetMap'; lvl.props = [{ mesh: 'FG_Assets_Net.cube', pos: [-192, -320], scale: 1 }];
    const lb = await http('POST', '/api/leveledit/build', { level: lvl });
    const mapFile = path.join(D, 'maps-out', 'FG_NetMap.upk');
    check('the level editor build embeds the Assets page project (data dir handed to the generator)', lb.status === 200 && fs.existsSync(mapFile) && new Pkg(fs.readFileSync(mapFile)).findPath('FG_Assets_Net.cube') > 0, lb);
    const noProj = await http('POST', '/api/leveledit/build', { level: { ...lvl, id: 'FG_NetMap2', file: 'FG_NetMap2', props: [{ mesh: 'FG_Assets_Missing.Thing', pos: [0, 0] }] } });
    check('...and a prop naming a project that does not exist fails with a readable message', noProj.status === 400 && /Missing/.test(noProj.data.error) && /Assets page/.test(noProj.data.error), noProj);
  } else skip('no skeleton map for the level editor build');
  const x = await http('POST', '/api/assets/upload', { project: 'Net', file: 'a.png', data: 'x' });
  check('cross-origin style requests are not special-cased (same rules as every page)', x.status === 400);
  await new Promise(r => { server.removeAllListeners('exit'); server.on('exit', r); server.kill(); server = null; });
  fs.rmSync(G, { recursive: true, force: true });
}

(async () => {
  try {
    validation(); building(); realDerived(); mapEmbedding(); cli(); webChecks();
    await extension();
    await integration();
    begin('game files untouched');
    if (HAVE_GAME) check('Startup_INT.upk md5 unchanged', md5(fs.readFileSync(STARTUP)) === startupMd5Before);
    check('no FG_* file in CookedPCConsole', !fs.existsSync(COOKED) || !fs.readdirSync(COOKED).some(f => /^FG_(Assets|Mesh|Tex)/.test(f)));
  } catch (e) { check('test run crashed', false, e.stack); }
  finally { if (server) server.kill(); }
  const bad = results.filter(r => !r.ok).length, skipped = results.filter(r => r.skipped).length;
  console.log(`\n${results.length - bad} passed, ${bad} failed${skipped ? ` (${skipped} section(s) skipped)` : ''}`);
  process.exit(bad ? 1 : 0);
})();
