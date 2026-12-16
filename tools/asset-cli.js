#!/usr/bin/env node
'use strict';
// Defender's Forge custom asset CLI. No dependencies. Never writes into the game folder (outputs go to --out, which is refused when it
// lies inside the game install); the game packages are only READ.
//
// === texture / material commands (owner: texture-material work, research/assets/02-texture-material.md) ===
//   node tools/asset-cli.js texture info    <pkg.upk> [name-filter]              list Texture2D exports (format, size, mips, bulk flags)
//   node tools/asset-cli.js texture verify  <pkg.upk>                            parse -> serialize every Texture2D, compare bytes
//   node tools/asset-cli.js texture extract <pkg.upk> <Tex.Path> --out f.png [--mip N]   decode one texture level to PNG
//   node tools/asset-cli.js texture build   <in.png> --out <dir> [--name Name] [--package FG_Tex_Name] [--format PF_DXT1|PF_DXT5|PF_A8R8G8B8|PF_G8]
//                                           [--mip-filter box|triangle|lanczos] [--no-mips] [--npot stretch|down|up] [--max-size 2048]
//                                           [--srgb 0|1] [--parent unlit|lit] [--tint r,g,b] [--no-material] [--seed text]
//   node tools/asset-cli.js material parents                                     the stock parents the generator knows
//   node tools/asset-cli.js material params <Mat.Path> [--donor Startup_INT]     parameter inventory of a stock Material
//   node tools/asset-cli.js material info   <pkg.upk>                            MICs of a package (parent + parameter values)
// === mesh commands (owner: StaticMesh work, research/assets/01-staticmesh.md): node tools/asset-cli.js mesh info|verify|export-obj|import|check|demo ===
//   (usage of each is documented at the top of server/assetgen/meshcli.js)
// === pack commands (asset projects: texture + material + mesh in one package, see docs/custom-assets.md): node tools/asset-cli.js pack init|check|build ===
//   (usage at the top of server/assetgen/packcli.js)
// === other commands: add below, one clearly marked block per owner ===
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const flag = n => args.includes(n);
const pos = () => { const out = []; for (let i = 0; i < args.length; i++) { if (args[i].startsWith('--')) { if (!['--no-mips', '--no-material'].includes(args[i])) i++; } else out.push(args[i]); } return out; };
const fail = (m, code = 1) => { console.error(m); process.exit(code); };
const GAME_DIR = process.env.DD_GAME_DIR || path.resolve(__dirname, '../..');
const COOKED = path.join(GAME_DIR, 'UDKGame', 'CookedPCConsole');
const real = p => { let q = path.resolve(p), tail = ''; while (!fs.existsSync(q) && path.dirname(q) !== q) { tail = path.join(path.basename(q), tail); q = path.dirname(q); } try { q = fs.realpathSync(q); } catch { /* keep */ } return path.join(q, tail); };
const inside = (p, d) => { const a = real(p).toLowerCase(), b = real(d).toLowerCase(); return a === b || a.startsWith(b + path.sep); };
const toolDir = path.resolve(__dirname, '..');
const outDir = () => {
  const o = opt('--out'); if (!o) fail('--out <dir> is required', 2);
  if (inside(o, GAME_DIR) && !inside(o, toolDir)) fail(`refusing to write inside the game folder (${GAME_DIR}); choose another --out`, 2);
  fs.mkdirSync(o, { recursive: true }); return o;
};
const loadPkg = f => {
  const { Pkg } = require('../server/mapgen/pkgmodel');
  const file = fs.existsSync(f) ? f : path.join(COOKED, f.endsWith('.upk') ? f : f + '.upk');
  if (!fs.existsSync(file)) fail('package not found: ' + f, 2);
  return Pkg.fromRaw(fs.readFileSync(file));
};

const commands = {};

// ===================================================================== BEGIN texture / material block
commands.texture = () => {
  const sub = args[1], P = pos();
  const T = require('../server/assetgen/texture2d');
  if (sub === 'info') {
    const pkg = loadPkg(P[2] || fail('usage: texture info <pkg.upk> [filter]', 2));
    const filt = (P[3] || '').toLowerCase();
    for (let r = 1; r <= pkg.exports.length; r++) {
      if (pkg.className(r) !== 'Texture2D') continue;
      const p = pkg.path(r); if (filt && !p.toLowerCase().includes(filt)) continue;
      try {
        const m = T.parse(pkg, r);
        console.log(`${p}  ${m.format} ${m.width}x${m.height}  mips=${m.mips.length}  flags=[${m.mips.map(x => x.flags.toString(16)).join(',')}]  bytes=${pkg.exports[r - 1].size}`);
      } catch (e) { console.log(`${p}  (${e.message})`); }
    }
  } else if (sub === 'verify') {
    const pkg = loadPkg(P[2] || fail('usage: texture verify <pkg.upk>', 2));
    let ok = 0, bad = 0, skip = 0;
    for (let r = 1; r <= pkg.exports.length; r++) {
      if (pkg.className(r) !== 'Texture2D') continue;
      try {
        const m = T.parse(pkg, r), e = pkg.exports[r - 1];
        const same = T.serialize(pkg, m).equals(pkg.data(r)) && T.serialize(pkg, m, { fileOffset: e.offset }).equals(pkg.data(r));
        if (same) ok++; else { bad++; console.log('MISMATCH ' + pkg.path(r)); }
      } catch (e) { skip++; }
    }
    console.log(`identical: ${ok}, mismatched: ${bad}, skipped (no native data): ${skip}`);
    process.exit(bad ? 1 : 0);
  } else if (sub === 'extract') {
    const pkg = loadPkg(P[2] || fail('usage: texture extract <pkg.upk> <Tex.Path> --out f.png', 2));
    const r = pkg.findPath(P[3] || '');
    if (!r || pkg.className(r) !== 'Texture2D') fail('no such Texture2D: ' + P[3]);
    const m = T.parse(pkg, r);
    let lvl = opt('--mip') !== undefined ? +opt('--mip') : m.mips.findIndex(x => x.data && !(x.flags & 0x30));
    if (lvl < 0 || !m.mips[lvl] || !m.mips[lvl].data || (m.mips[lvl].flags & 0x30)) fail('that mip is stored in a .tfc / compressed; pick another with --mip N (available inline: ' + m.mips.map((x, i) => x.data && !(x.flags & 0x30) ? i : null).filter(x => x !== null).join(',') + ')');
    const px = T.mipPixels(m, lvl);
    const out = opt('--out') || fail('--out file.png required', 2);
    fs.writeFileSync(out, require('../server/assetgen/png').encode(m.mips[lvl].w, m.mips[lvl].h, px));
    console.log(`wrote ${out} (${m.mips[lvl].w}x${m.mips[lvl].h}, ${m.format}, mip ${lvl})`);
  } else if (sub === 'build') {
    const png = require('../server/assetgen/png');
    const { newPackage } = require('../server/assetgen/pkgnew');
    const { Pkg } = require('../server/mapgen/pkgmodel');
    const M = require('../server/assetgen/material');
    const file = P[2] || fail('usage: texture build <in.png> --out <dir> [...]', 2);
    const dir = outDir();
    const name = (opt('--name') || path.basename(file).replace(/\.[^.]*$/, '')).replace(/[^A-Za-z0-9_]/g, '_');
    const stem = opt('--package') || ('FG_Tex_' + name);
    let img = png.decode(fs.readFileSync(file));
    if (opt('--tint')) img = M.tintImage(img, opt('--tint').split(',').map(Number));
    const seed = opt('--seed');
    const { pkg, root } = newPackage(stem, { seed });
    const tOpts = { outer: root, name, seed, format: opt('--format'), mipFilter: opt('--mip-filter'), npot: opt('--npot'), mips: flag('--no-mips') ? false : undefined };
    if (opt('--max-size')) tOpts.maxSize = +opt('--max-size');
    if (opt('--srgb') !== undefined) tOpts.srgb = opt('--srgb') !== '0';
    const t = T.addToPackage(pkg, img, tOpts);
    let mic = 0;
    if (!flag('--no-material')) mic = M.addMIC(pkg, { outer: root, name: name + '_MIC', seed, parent: opt('--parent') || 'unlit', texture: t });
    const buf = pkg.serialize();
    T.fixOffsets(buf, Pkg);
    const outFile = path.join(dir, stem + '.upk');
    fs.writeFileSync(outFile, buf);
    console.log(`wrote ${outFile} (${buf.length} bytes): ${stem}.${name}${mic ? ` and ${stem}.${name}_MIC (parent ${M.PARENTS[opt('--parent') || 'unlit'].path})` : ''}`);
  } else fail('usage: texture info|verify|extract|build', 2);
};

commands.material = () => {
  const sub = args[1], P = pos();
  const M = require('../server/assetgen/material');
  if (sub === 'parents') {
    for (const [k, v] of Object.entries(M.PARENTS)) console.log(`${k}: ${v.path}\n   textures: ${Object.keys(v.textures).join(', ')}\n   status: ${v.status}`);
  } else if (sub === 'params') {
    const pkg = loadPkg(opt('--donor') || 'Startup_INT');
    console.log(JSON.stringify(M.listParameters(pkg, P[2] || fail('usage: material params <Mat.Path>', 2)), null, 1));
  } else if (sub === 'info') {
    const pkg = loadPkg(P[2] || fail('usage: material info <pkg.upk>', 2));
    for (let r = 1; r <= pkg.exports.length; r++) if (pkg.className(r) === 'MaterialInstanceConstant') {
      try { console.log(pkg.path(r), JSON.stringify(M.parseMIC(pkg, r))); } catch (e) { console.log(pkg.path(r), '(' + e.message + ')'); }
    }
  } else fail('usage: material parents|params|info', 2);
};
// ===================================================================== END texture / material block

// ===================================================================== BEGIN mesh block
commands.mesh = () => require('../server/assetgen/meshcli').run(args.slice(1), { loadPkg, outDir: o => { if (!o) fail('--out <dir> is required', 2); if (inside(o, GAME_DIR) && !inside(o, toolDir)) fail(`refusing to write inside the game folder (${GAME_DIR}); choose another --out`, 2); fs.mkdirSync(o, { recursive: true }); return o; }, fail });
// ===================================================================== END mesh block

// ===================================================================== BEGIN pack block (asset projects, server/assetgen/pack.js, docs/custom-assets.md)
commands.pack = () => require('../server/assetgen/packcli').run(args.slice(1), { outDir: o => { if (!o) fail('--out <dir> is required', 2); if (inside(o, GAME_DIR) && !inside(o, toolDir)) fail(`refusing to write inside the game folder (${GAME_DIR}); choose another --out`, 2); fs.mkdirSync(o, { recursive: true }); return o; }, fail });
// ===================================================================== END pack block

const cmd = args[0];
if (!cmd || !commands[cmd]) {
  console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(2).filter((l, i, all) => all.slice(0, i + 1).every(x => x.startsWith('//'))).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(2);
}
commands[cmd]();
