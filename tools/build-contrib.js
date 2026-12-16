#!/usr/bin/env node
'use strict';
// Validate and build everything in ModTool\contrib\ with one command. Nothing is written into the game folder or into contrib\ except the generated data
// (contrib/levels/index.json, the GEN block of contrib/mods/forgepack.lua, the thumbnails of docs/content-packs.md) and only with --write.
//
//   node tools/build-contrib.js [--out <dir>] [--write] [--no-maps] [--no-lua] [--quiet]
//
//   --out <dir>   where the staged package, the .upk files and the manifest go (default: <temp>\forge-contrib-build; must be outside the game folder)
//   --write       also refresh the generated parts inside contrib\ and docs\ (levels index, forgepack.lua data block, level thumbnails). Without it they are only checked
//   --no-maps     skip the .upk builds (the JSON checks still run). Maps are also skipped, with a note, when the game's skeleton maps are not found
//   --no-lua      skip the Lua syntax check
//
// Output: <out>\forge-content-staged-<version>.forgemod (every contrib\mods\*.lua), <out>\maps\DD_FG_*.upk + .report.json, <out>\contrib-manifest.json (status: staged).
// Exit code 0 = everything valid, 1 = something failed. A package built here is "staged: unit-tested only, not game-tested".
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const contrib = path.join(root, 'contrib');
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const quiet = flag('--quiet');
const log = m => { if (!quiet) console.log(m); };
const problems = [];
const bad = m => { problems.push(m); console.error('FAIL: ' + m); };

const STATUS = 'staged: unit-tested only, not game-tested';
// the levels themselves were played in the game (one wave each); the package built here is still only a development bundle
const LEVEL_STATUS = 'played in the game for one wave (docs/feature-matrix.md)';
const VERSION = (() => { try { return fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim().replace(/[^0-9.]/g, '') || '1.0'; } catch { return '1.0'; } })();
const PKG_ID = 'forge-content-staged';

const out = path.resolve(opt('--out') || path.join(os.tmpdir(), 'forge-contrib-build'));
const rel = p => path.relative(game, p), under = (p, d) => { const a = path.resolve(p).toLowerCase(), b = path.resolve(d).toLowerCase(); return a === b || a.startsWith(b + path.sep); };
if (under(out, game) && !under(out, contrib)) { console.error('refusing to write inside the game folder: ' + out); process.exit(2); }
if (under(out, path.join(game, 'Binaries')) || under(out, path.join(game, 'UDKGame'))) { console.error('refusing to write into game data: ' + out); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
const write = flag('--write');

// ------------------------------------------------------------------ 1. levels
const { normalize, preview } = require('../server/mapgen/layout');
const mapgen = require('../server/mapgen/mapgen');
const { validate } = require('../server/mapgen/validate');
const levelDir = path.join(contrib, 'levels');
const levelFiles = fs.existsSync(levelDir) ? fs.readdirSync(levelDir).filter(f => /\.json$/i.test(f) && f !== 'index.json').sort() : [];
const levelsOut = [];
let skeletonOk = !flag('--no-maps');
if (skeletonOk) { try { mapgen.loadSkeletonBuffer('DD_Entryway_03', {}); } catch (e) { skeletonOk = false; log('maps: skeleton not available, .upk builds skipped (' + String(e.message).slice(0, 80) + ')'); } }
const thumbs = {};
for (const f of levelFiles) {
  const full = path.join(levelDir, f);
  let json;
  try { json = readJson(full); } catch (e) { bad(`${f}: not valid JSON (${e.message})`); continue; }
  const n = normalize(JSON.parse(JSON.stringify(json)));
  n.errors.forEach(e => bad(`${f}: ${e}`));
  (n.warnings || []).forEach(w => bad(`${f}: warning treated as failure: ${w}`));
  if (!n.level) continue;
  const L = n.level;
  if (!/^DD_FG_[A-Za-z0-9]+$/.test(L.file)) bad(`${f}: file stem ${L.file} must look like DD_FG_<Name>`);
  const entry = { id: json.id, file: L.file, name: json.name, json: 'levels/' + f, cells: L.cells.size, spawns: L.spawnPts.length, waves: (json.waves && json.waves.final) || null,
    command: 'map ' + L.file, status: LEVEL_STATUS, upk: null };
  thumbs[L.file] = { name: json.name, text: preview(L), entry };
  if (skeletonOk) {
    try {
      const r = mapgen.build(JSON.parse(JSON.stringify(json)), {});
      const v = validate(r.buffer, { donorBuf: r.donorBuffer });
      if (!v.ok) { v.errors.forEach(e => bad(`${f}: validator: ${e}`)); }
      else {
        const reach = v.info.spawnReachable, notes = v.info.spawnNotes;
        if (reach !== notes) bad(`${f}: only ${reach} of ${notes} spawn Notes reach the crystal on the generated navigation graph`);
        fs.mkdirSync(path.join(out, 'maps'), { recursive: true });
        fs.writeFileSync(path.join(out, 'maps', L.file + '.upk'), r.buffer);
        fs.writeFileSync(path.join(out, 'maps', L.file + '.report.json'), JSON.stringify({ ...r.report, validation: v }, null, 1));
        entry.upk = { bytes: r.buffer.length, sha256: sha(r.buffer), spawnReachable: `${reach}/${notes}`, navPolys: r.report.nav && r.report.nav.polys };
        log(`map  ${L.file}: ok (${entry.cells} cells, ${r.buffer.length >> 10} KB, spawn notes ${reach}/${notes} reach the crystal)`);
      }
    } catch (e) { bad(`${f}: build failed: ${(e.errors || [e.message]).join('; ')}`); }
  } else log(`map  ${L.file}: schema checks ok (no .upk build)`);
  levelsOut.push(entry);
}
const ids = new Set();
for (const l of levelsOut) { if (ids.has(l.file)) bad('duplicate level file ' + l.file); ids.add(l.file); }
const index = { format: 1, status: LEVEL_STATUS, note: 'Levels are built with tools/mapgen-cli.js or tools/build-contrib.js; the .upk files are never committed. Install a built .upk in CookedPCConsole BEFORE the game starts, then use the command.', levels: levelsOut.map(({ upk, ...e }) => e) };
const indexText = JSON.stringify(index, null, 1) + '\n';
if (levelFiles.length) {
  const idx = path.join(levelDir, 'index.json');
  if (write) fs.writeFileSync(idx, indexText);
  else if (!fs.existsSync(idx) || fs.readFileSync(idx, 'utf8') !== indexText) bad('contrib/levels/index.json is out of date (run: node tools/build-contrib.js --write)');
}

// ------------------------------------------------------------------ 2. item and hero data -> forgepack.lua
const lua = v => {
  const key = k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : (/^\d+$/.test(k) ? `[${k}]` : `[${JSON.stringify(k)}]`);
  const ser = x => {
    if (x === null || x === undefined) return 'nil';
    if (typeof x === 'number') return Number.isInteger(x) ? String(x) : String(+x.toFixed(6));
    if (typeof x === 'boolean') return String(x);
    if (typeof x === 'string') return JSON.stringify(x).replace(/\\u00([0-9a-f]{2})/g, (_, h) => '\\' + parseInt(h, 16));
    if (Array.isArray(x)) return '{ ' + x.map(ser).join(', ') + ' }';
    return '{ ' + Object.keys(x).map(k => `${key(k)} = ${ser(x[k])}`).join(', ') + ' }';
  };
  return ser(v);
};
const packDir = path.join(contrib, 'packs');
let packBlock = null;
try {
  const items = readJson(path.join(packDir, 'items.json')), heroes = readJson(path.join(packDir, 'heroes.json')), budget = readJson(path.join(packDir, 'budget.json'));
  packBlock = 'local RARITIES = ' + lua(Object.keys(budget.perLevel)) + '\nlocal ITEMS = {\n' + items.items.map(i => '  ' + lua(i) + ',').join('\n') + '\n}\nlocal HEROES = {\n' + heroes.heroes.map(h => '  ' + lua(h) + ',').join('\n') + '\n}\n';
  log(`pack ${items.items.length} items, ${heroes.heroes.length} hero variants`);
} catch (e) { bad('packs: ' + e.message); }
const modFile = path.join(contrib, 'mods', 'forgepack.lua');
if (packBlock && fs.existsSync(modFile)) {
  const src = fs.readFileSync(modFile, 'utf8');
  const re = /(-- GEN:PACKDATA begin\n)[\s\S]*?(-- GEN:PACKDATA end)/;
  if (!re.test(src)) bad('forgepack.lua has no GEN:PACKDATA block');
  else {
    const next = src.replace(re, (_, a, b) => a + packBlock + b);
    if (next !== src) { if (write) { fs.writeFileSync(modFile, next); log('forgepack.lua: data block refreshed'); } else bad('forgepack.lua data block is out of date (run: node tools/build-contrib.js --write)'); }
  }
}

// ------------------------------------------------------------------ 3. Lua syntax of every staged mod
const modDir = path.join(contrib, 'mods');
const modFiles = fs.existsSync(modDir) ? fs.readdirSync(modDir).filter(f => /^[A-Za-z0-9_-]{1,100}\.lua$/.test(f)).sort() : [];
if (!flag('--no-lua')) {
  const luaBin = [process.env.LUA_BIN, process.env.LUA_EXE, path.join(os.homedir(), 'tools', 'lua-5.4.9', 'bin', 'lua.exe'), 'lua5.4', 'lua'].filter(Boolean).find(x => { try { return cp.spawnSync(x, ['-v'], { encoding: 'utf8' }).status === 0; } catch { return false; } });
  if (!luaBin) log('lua: no Lua 5.4 found, syntax check skipped');
  else for (const f of modFiles) {
    const r = cp.spawnSync(luaBin, ['-e', "local f,e=loadfile(os.getenv('FORGE_LUA_FILE')); if not f then io.stderr:write(e) os.exit(1) end"], { encoding: 'utf8', env: { ...process.env, FORGE_LUA_FILE: path.join(modDir, f) } });
    if (r.status !== 0) bad(`${f}: Lua syntax: ${(r.stderr || '').trim()}`); else log(`lua  ${f}: syntax ok`);
  }
}

// ------------------------------------------------------------------ 4. thumbnails in docs/content-packs.md (refresh with --write)
const docFile = path.join(root, 'docs', 'content-packs.md');
if (fs.existsSync(docFile) && levelsOut.length) {
  const md = Object.values(thumbs).map(t => `### ${t.name} (\`${t.entry.file}\`)\n\n${t.entry.cells} cells, ${t.entry.spawns} spawn point(s), ${t.entry.waves || '?'} waves. Command: \`${t.entry.command}\`\n\n\`\`\`\n${t.text.replace(/\s+$/, '')}\n\`\`\`\n`).join('\n');
  const re = /(<!-- GEN:THUMBS begin -->\n)[\s\S]*?(<!-- GEN:THUMBS end -->)/;
  const src = fs.readFileSync(docFile, 'utf8');
  if (re.test(src)) {
    const next = src.replace(re, (_, a, b) => a + '\n' + md + '\n' + b);
    if (next !== src) { if (write) { fs.writeFileSync(docFile, next); log('docs/content-packs.md: thumbnails refreshed'); } else bad('docs/content-packs.md thumbnails are out of date (run: node tools/build-contrib.js --write)'); }
  }
}

// ------------------------------------------------------------------ 5. the staged .forgemod
const { internals: P } = require('../server/modpack');
const pkgName = `${PKG_ID}-${VERSION}.forgemod`;
let pkgInfo = null;
if (modFiles.length) {
  const manifest = { format: 1, id: PKG_ID, name: 'Forge content (staged)', version: VERSION, author: 'Defenders Forge contributors',
    description: 'STAGED: ' + STATUS + '. New mods, items and hero variants waiting for an in-game test.', loader: 1,
    mods: modFiles.map(f => f.replace(/\.lua$/, '')), depends: [], conflicts: [], status: 'staged', statusText: STATUS };
  const files = [{ name: 'mod.json', data: Buffer.from(JSON.stringify(manifest, null, 1), 'utf8') }];
  for (const f of modFiles) files.push({ name: 'mods/' + f, data: fs.readFileSync(path.join(modDir, f)) });
  try {
    if (files.length > P.MAX_MODS + 1) throw new Error('more than ' + (P.MAX_MODS + 1) + ' files');
    const zip = P.zipWrite(files);
    // read it back through the real package reader
    const back = P.zipRead(zip); if (back.length !== files.length) throw new Error('round trip lost files');
    fs.writeFileSync(path.join(out, pkgName), zip);
    pkgInfo = { file: pkgName, bytes: zip.length, sha256: sha(zip), mods: manifest.mods };
    log(`pack ${pkgName}: ${zip.length} bytes, ${manifest.mods.length} mod(s)`);
  } catch (e) { bad('package: ' + e.message); }
} else log('no contrib/mods/*.lua: no package built');

// ------------------------------------------------------------------ manifest
const manifestOut = { format: 1, status: STATUS, builtWith: 'tools/build-contrib.js', version: VERSION, ok: problems.length === 0, problems,
  levels: levelsOut, package: pkgInfo, mapsBuilt: levelsOut.filter(l => l.upk).length };
fs.writeFileSync(path.join(out, 'contrib-manifest.json'), JSON.stringify(manifestOut, null, 1));
log(`\n${problems.length ? 'FAILED: ' + problems.length + ' problem(s)' : 'ok'}; output in ${out}`);
process.exit(problems.length ? 1 : 0);
