'use strict';
// `asset-cli.js pack ...` commands: asset projects (data/assets-projects/<name>/project.json + src/) -> packages.
//   pack init  <name> [--assets-dir D] [--obj f.obj]... [--png f.png]...   create a project (copies the files into its src folder, default options)
//   pack check <name> [--assets-dir D]                                      validate with the real files, print errors / warnings / sizes
//   pack build <name> --out <dir> [--assets-dir D] [--seed text]            write <dir>/FG_Assets_<name>.upk and .report.json (refused inside the game folder)
//   pack demo  [--assets-dir D] [--level <file.json>] [--name FA_AssetDemo]    write the IN-GAME TEST KIT: a project with a checker texture (opaque and with alpha), materials,
//                                                                            a cube and a tower, plus a level JSON that places them next to the player start
//                                                                            (build it: node tools/mapgen-cli.js build <level.json> --out <dir> --assets-dir D; test plan: docs/custom-assets.md)
// --assets-dir defaults to <ModTool>/data/assets-projects (or DD_ASSETS_DIR). Exit codes: 0 ok, 1 invalid project, 2 usage.
const fs = require('fs');
const path = require('path');
const pack = require('./pack');

function run(argv, env) {
  const { outDir, fail } = env;
  const P = [], opts = {}, multi = {};
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); (multi[k] = multi[k] || []).push(argv[i + 1]); opts[k] = argv[i + 1]; i++; } else P.push(a); }
  const sub = P[0], name = P[1];
  const base = path.resolve(opts['assets-dir'] || process.env.DD_ASSETS_DIR || path.join(__dirname, '..', '..', 'data', 'assets-projects'));
  if (sub === 'demo') return demo(opts, base, fail);
  if (!['init', 'check', 'build'].includes(sub) || !name) fail('usage: pack init|check|build|demo <project name> [--assets-dir D] ...', 2);
  if (sub === 'init') {
    const dir = pack.projectDir(base, name);
    if (fs.existsSync(dir)) fail(`project "${name}" already exists in ${base}`);
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    const project = pack.emptyProject(name);
    for (const f of [...(multi.obj || []), ...(multi.png || [])].filter(Boolean)) {
      const file = path.basename(f).replace(/[^A-Za-z0-9_. -]/g, '_');
      if (!pack.safeFile(file)) fail(`"${f}": file names must be letters, digits, _ . - and end in .png or .obj`, 2);
      fs.copyFileSync(f, path.join(dir, 'src', file));
      pack.addSourceFile(project, file);
    }
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 1));
    console.log(`created ${path.join(dir, 'project.json')}: ${project.textures.length} texture(s), ${project.materials.length} material(s), ${project.meshes.length} mesh(es)`);
    return;
  }
  let loaded;
  try { loaded = pack.loadProject(base, name); } catch (e) { fail(e.message, 2); }
  const chk = pack.checkProject(loaded.project, loaded.readFile);
  chk.warnings.forEach(w => console.log('warning: ' + w));
  chk.errors.forEach(e => console.error('error: ' + e));
  if (sub === 'check') {
    for (const [n, t] of Object.entries(chk.info.textures)) console.log(`texture ${n}: ${t.width}x${t.height}`);
    for (const [n, m] of Object.entries(chk.info.meshes)) console.log(`mesh ${n}: ${m.vertices} vertices, ${m.triangles} triangles, slots [${m.slots.join(', ')}], about ${m.size.join(' x ')} units`);
    console.log(chk.errors.length ? 'FAILED' : 'OK');
    process.exit(chk.errors.length ? 1 : 0);
  }
  if (chk.errors.length) process.exit(1);
  const dir = outDir(opts.out);
  let r;
  try { r = pack.buildProject(loaded.project, loaded.readFile, { seed: opts.seed }); } catch (e) { (e.errors || [e.message]).forEach(m => console.error('error: ' + m)); process.exit(1); }
  const file = path.join(dir, r.report.file);
  fs.writeFileSync(file, r.buf);
  fs.writeFileSync(path.join(dir, r.report.package + '.report.json'), JSON.stringify(r.report, null, 1));
  console.log(`wrote ${file} (${r.buf.length} bytes, ${r.report.objects.length} objects, ${r.report.ms} ms)`);
  for (const o of r.report.objects) console.log(`  ${o.kind}  ${o.path}`);
}
// The test kit. The checker has an orientation mark (a white corner square and a black bar along the top edge) so a flipped V or U is visible in game.
function demo(opts, base, fail) {
  const png = require('./png'), meshdemo = require('./meshdemo');
  const name = opts.name || 'AssetDemo';
  if (!pack.safeProjectName(name)) fail('bad project name', 2);
  const dir = pack.projectDir(base, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const px = (w, h, f) => { const b = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), o = (y * w + x) * 4; b[o] = c[0]; b[o + 1] = c[1]; b[o + 2] = c[2]; b[o + 3] = c[3] === undefined ? 255 : c[3]; } return b; };
  const checker = (x, y) => {
    if (x < 16 && y < 16) return [255, 255, 255];                    // white square: top-left of the image
    if (y < 4) return [0, 0, 0];                                      // black bar along the top edge
    const c = ((x >> 4) + (y >> 4)) & 1;
    return c ? [230, 70 + (x >> 1), 40] : [30, 60, 120 + (y >> 1)];   // red/orange vs blue checks, gradients show direction
  };
  fs.writeFileSync(path.join(dir, 'src', 'checker.png'), png.encode(256, 256, px(256, 256, checker)));
  fs.writeFileSync(path.join(dir, 'src', 'glass.png'), png.encode(64, 64, px(64, 64, (x, y) => [80, 200, 255, x < 32 ? 255 : 110])));
  fs.writeFileSync(path.join(dir, 'src', 'cube.obj'), meshdemo.cubeObj(160));
  fs.writeFileSync(path.join(dir, 'src', 'tower.obj'), meshdemo.towerObj());
  const project = {
    version: 1, name,
    textures: [{ name: 'Checker', file: 'checker.png' }, { name: 'Glass', file: 'glass.png', format: 'PF_DXT5' }],
    materials: [{ name: 'CheckerMat', texture: 'Checker', parent: 'unlit' }, { name: 'GlassMat', texture: 'Glass', parent: 'unlit' }],
    meshes: [
      { name: 'Cube', file: 'cube.obj', collision: 'box', materials: { Brick: 'CheckerMat' } },
      { name: 'CubeHull', file: 'cube.obj', collision: 'hull', materials: { Brick: 'GlassMat' } },
      { name: 'Tower', file: 'tower.obj', collision: 'hull', materials: { Stone: 'CheckerMat', Roof: 'JordansGameplay_Assets.Materials.Magic_ForgeWood_Mat' } },
    ],
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 1));
  const chk = pack.checkProject(project, f => pack.readSource(dir, f));
  chk.errors.forEach(e => console.error('error: ' + e));
  if (chk.errors.length) process.exit(1);
  const stem = pack.stemOf(project);
  const level = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mapgen', 'samples', 'tiny-arena.json'), 'utf8'));
  Object.assign(level, { name: 'Asset Demo', id: 'FG_AssetDemo', file: 'FG_AssetDemo', assets: [name], objective: 'Custom assets test arena' });
  level.props = [
    { mesh: stem + '.Cube', pos: [-576, -192], scale: 1 },                  // box collision, textured with the checker (unlit)
    { mesh: stem + '.CubeHull', pos: [-576, 320], scale: 1 },               // convex hull collision, alpha texture
    { mesh: stem + '.Tower', pos: [-192, -448], yaw: 30 },                  // two slots: project MIC + stock wood material
    { mesh: stem + '.Cube', pos: [-192, 448], scale: 0.5, material: stem + '.GlassMat' },   // per prop material override with a project MIC
    { mesh: 'cube', pos: [320, -320], scale: 0.5, material: 'wood' },       // control: a stock prop
  ];
  const lf = opts.level ? path.resolve(opts.level) : path.join(dir, 'FG_AssetDemo.level.json');
  fs.writeFileSync(lf, JSON.stringify(level, null, 1));
  console.log(`wrote project ${dir}\nwrote level ${lf}\nbuild: node tools/mapgen-cli.js build "${lf}" --out <dir outside the game> --assets-dir "${base}"\nthen follow docs/custom-assets.md, "In-game test kit"`);
}
module.exports = { run };
