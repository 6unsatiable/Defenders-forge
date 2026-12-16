#!/usr/bin/env node
'use strict';
// Defender's Forge map generator CLI. No dependencies, never writes into the game folder unless --install is given.
//   node tools/mapgen-cli.js build <level.json> --out <dir> [--skeleton-dir <dir>] [--skeleton-file <file.upk>] [--guid <32 hex>] [--stage 0-4] [--file-stem <exact name>] [--no-validate] [--assets-dir <data/assets-projects>]
//   node tools/mapgen-cli.js validate <map.upk> [--skeleton-dir <dir>] [--skeleton DD_Entryway_03]
//   node tools/mapgen-cli.js check <level.json>          schema + walkable-area checks only (no skeleton needed)
//   node tools/mapgen-cli.js preview <level.json>        ASCII picture of the walkable grid
//   node tools/mapgen-cli.js meshes [--skeleton DD_Entryway_03] [--skeleton-dir <dir>]   meshes a level can place (carried by the skeleton)
// The skeleton (donor wave map) is read from DD_SKELETON_DIR / --skeleton-dir (an uncompressed or stock copy) or from
// <game>\UDKGame\CookedPCConsole. Exit codes: 0 ok, 1 invalid level or failed validation, 2 usage.
const fs = require('fs');
const path = require('path');

const mapgen = require('../server/mapgen/mapgen');
const { validate } = require('../server/mapgen/validate');
const { normalize, preview } = require('../server/mapgen/layout');

const args = process.argv.slice(2);
const cmd = args[0];
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const flag = n => args.includes(n);
const usage = () => { console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 10).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(2); };
const fail = (m, code = 1) => { console.error(m); process.exit(code); };
const gameFolder = mapgen.GAME_DIR;                       // the whole game install, not only UDKGame (Binaries, Engine ... are game files too)
const toolFolder = path.resolve(__dirname, '..');          // ModTool lives inside the game folder and is ours to write to
// resolve symlinks/junctions of the deepest existing ancestor so a link cannot smuggle the output into the game folder
const real = p => { let q = path.resolve(p), tail = ''; while (!fs.existsSync(q) && path.dirname(q) !== q) { tail = path.join(path.basename(q), tail); q = path.dirname(q); } try { q = fs.realpathSync(q); } catch { /* keep */ } return path.join(q, tail); };
const inside = (p, d) => { p = real(p); d = real(d); const a = path.resolve(p).toLowerCase(), b = path.resolve(d).toLowerCase(); return a === b || a.startsWith(b + path.sep); };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { fail(`cannot read ${f}: ${e.message}`, 2); } };
const skOpts = () => ({ skeletonDir: opt('--skeleton-dir'), skeletonFile: opt('--skeleton-file'), assetsDir: opt('--assets-dir') });

if (!cmd || ['-h', '--help', 'help'].includes(cmd)) usage();

if (cmd === 'check') {
  if (!args[1]) usage();
  const n = normalize(readJson(args[1]));
  n.errors.forEach(e => console.error('error: ' + e));
  (n.warnings || []).forEach(w => console.error('warning: ' + w));
  if (!n.errors.length) console.log(`ok: ${n.level.cells.size} walkable cells (${n.level.cellSize} units), ${n.level.spawnPts.length} spawn point(s), file ${n.level.file}.upk`);
  process.exit(n.errors.length ? 1 : 0);
}

if (cmd === 'preview') {
  if (!args[1]) usage();
  const n = normalize(readJson(args[1]));
  n.errors.forEach(e => console.error('error: ' + e));
  if (n.level) console.log(preview(n.level));
  process.exit(n.errors.length ? 1 : 0);
}

if (cmd === 'build') {
  if (!args[1] || !opt('--out')) usage();
  const out = path.resolve(opt('--out'));
  if (inside(out, gameFolder) && !inside(out, toolFolder) && !flag('--install')) fail(`refusing to write inside the game folder (${gameFolder}); build elsewhere, or pass --install if you really mean to`, 2);
  const lvl = readJson(args[1]);
  if (opt('--file-stem')) lvl.file = opt('--file-stem');
  let r;
  try { r = mapgen.build(lvl, { ...skOpts(), guid: opt('--guid'), stage: opt('--stage') === undefined ? undefined : +opt('--stage') }); } catch (e) { (e.errors || [e.message]).forEach(m => console.error('error: ' + m)); process.exit(1); }
  const v = flag('--no-validate') ? null : validate(r.buffer, { donorBuf: r.donorBuffer, structural: r.report.stage === 0 });
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, r.level.file + '.upk');
  fs.writeFileSync(file, r.buffer);
  const report = { ...r.report, validation: v };
  fs.writeFileSync(path.join(out, r.level.file + '.report.json'), JSON.stringify(report, null, 2));
  console.log(`wrote ${file} (${(r.buffer.length / 1048576).toFixed(1)} MB, ${r.report.output.exports} exports)`);
  if (r.report.nav) console.log(`level ${r.level.cells.size} cells, nav ${r.report.nav.polys} polys / ${r.report.nav.edges} edges / ${r.report.nav.walls} wall polys, ${r.report.level.newActors} new actors`);
  (r.report.warnings || []).forEach(w => console.log('warning: ' + w));
  if (v) {
    v.warnings.forEach(w => console.log('validator warning: ' + w));
    if (v.ok) console.log(`validator: OK (${v.info.unchangedByteIdentical} skeleton exports byte-identical, ${v.info.spawnReachable !== undefined ? v.info.spawnReachable + '/' + v.info.spawnNotes + ' spawn Notes reach the crystal' : 'structural only'})`);
    else { v.errors.forEach(e => console.error('validator error: ' + e)); process.exit(1); }
  }
  console.log(`install (test only, see research/newmaps/04-ingame-test-plan.md): copy to UDKGame\\CookedPCConsole\\${r.level.file}.upk, load with: map ${r.level.file}`);
  process.exit(0);
}

if (cmd === 'validate') {
  if (!args[1]) usage();
  const buf = fs.readFileSync(args[1]);
  let donorBuf;
  if (opt('--skeleton')) donorBuf = mapgen.loadSkeletonBuffer(opt('--skeleton'), skOpts()).buf;
  const v = validate(buf, { donorBuf });
  v.warnings.forEach(w => console.log('warning: ' + w));
  v.errors.forEach(e => console.error('error: ' + e));
  console.log(JSON.stringify(v.info));
  console.log(v.ok ? 'OK' : 'FAILED');
  process.exit(v.ok ? 0 : 1);
}

if (cmd === 'meshes') {
  const { Pkg } = require('../server/mapgen/pkgmodel');
  const name = opt('--skeleton') || 'DD_Entryway_03';
  const { buf } = mapgen.loadSkeletonBuffer(name, skOpts());
  const pkg = new Pkg(buf);
  let kit = { pieces: [] };
  try { kit = require('../research/newmaps/kit.json'); } catch { /* optional */ }
  console.log('aliases: cube, block (DunDefMisc.CollisionCube, 256 uu, convex collision, scale with props.scale)');
  const found = kit.pieces.filter(p => pkg.findPath(p.path) > 0);
  console.log(`kit pieces carried by ${name}: ${found.length}`);
  for (const p of found) console.log(`  ${p.path}  ${p.category}  collision=${p.collision}  size=${p.fullSize.join('x')}`);
  process.exit(0);
}
usage();
