'use strict';
// Builds dist/defenders-forge-win-x64.exe and dist/defenders-forge-linux-x64 (single-file executables).
//   node build-exe/build.js [--only win|linux]
// Needs: this node (>= 22), the official Linux node binary, and postject (the tool Node recommends for injecting the blob).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const TOOLS = process.env.DD_TOOLS || require('os').homedir().replace(/\\/g,'/')+'/tools';
const LINUX_NODE = process.env.LINUX_NODE || path.join(TOOLS, 'node-dl', 'linux', 'node');
const POSTJECT = process.env.POSTJECT || path.join(TOOLS, 'postject', 'node_modules', 'postject', 'dist', 'cli.js');
const OUT = path.join(ROOT, 'dist'), WORK = path.join(ROOT, 'build-exe', 'work');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const version = (() => { try { return fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim(); } catch { return '0.1.0'; } })();

// what goes inside
const files = new Map(); // asset name -> absolute path
const add = (rel, abs) => files.set(rel.replace(/\\/g, '/'), abs);
const addDir = (dir, rel, filter) => { if (!fs.existsSync(dir)) return; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) addDir(p, rel + '/' + e.name, filter); else if (!filter || filter(e.name)) add(rel + '/' + e.name, p); } };
addDir(path.join(ROOT, 'server'), 'server', n => /\.(js|json|ps1)$/.test(n));
addDir(path.join(ROOT, 'web'), 'web');
addDir(path.join(ROOT, 'docs'), 'docs', n => /\.(md|js|lua)$/.test(n) && n !== 'build-docs.js.bak');   // the Docs page reads these (not the generated static site)
for (const d of ['site', 'site-index']) for (const k of [...files.keys()]) if (k.startsWith('docs/' + d + '/')) files.delete(k);
for (const f of ['README.txt', 'MODDING.md']) if (fs.existsSync(path.join(ROOT, f))) add(f, path.join(ROOT, f));
addDir(path.join(ROOT, 'packages'), 'packages', n => n.endsWith('.forgemod'));
for (const d of ['dinput8.dll', 'dinput8_x64.dll']) { const p = [path.join(ROOT, 'loader', 'build', d), path.join(ROOT, 'loader', 'prebuilt', d)].find(x => fs.existsSync(x)); if (p) add('loader/' + d, p); }
const modsDir = path.resolve(ROOT, '..', 'Binaries', 'Win32', 'ForgeMods', 'mods');
addDir(modsDir, 'example-mods', n => n.endsWith('.lua'));
add('sea-main.js', path.join(__dirname, 'sea-main.js'));

const hash = crypto.createHash('sha256');
for (const [name, abs] of [...files].sort()) { hash.update(name); hash.update(fs.readFileSync(abs)); }
const build = hash.digest('hex').slice(0, 12);
const manifest = { version, build, files: [...files.keys()].filter(n => n !== 'sea-main.js') };

fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(WORK, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const assets = { 'manifest.json': path.join(WORK, 'manifest.json') };
fs.writeFileSync(assets['manifest.json'], JSON.stringify(manifest));
for (const [name, abs] of files) if (name !== 'sea-main.js') assets[name] = abs;
const cfg = { main: path.join(__dirname, 'sea-main.js'), output: path.join(WORK, 'forge.blob'), disableExperimentalSEAWarning: true,
  useSnapshot: false, useCodeCache: false, assets, execArgv: ['--max-old-space-size=4096'] };
fs.writeFileSync(path.join(WORK, 'sea-config.json'), JSON.stringify(cfg, null, 1));
execFileSync(process.execPath, ['--experimental-sea-config', path.join(WORK, 'sea-config.json')], { stdio: 'inherit' });

function make(target, nodeBinary, outName) {
  const out = path.join(OUT, outName);
  fs.copyFileSync(nodeBinary, out);
  const a = [POSTJECT, out, 'NODE_SEA_BLOB', path.join(WORK, 'forge.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
  execFileSync(process.execPath, a, { stdio: 'inherit' });
  if (target === 'linux') fs.chmodSync(out, 0o755);
  console.log(`built ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB, ${files.size} files inside, build ${build})`);
}
if (!only || only === 'win') make('win', process.execPath, 'defenders-forge-win-x64.exe');
if (!only || only === 'linux') make('linux', LINUX_NODE, 'defenders-forge-linux-x64');
