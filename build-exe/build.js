'use strict';
// Builds dist/defenders-forge-win-x64.exe and dist/defenders-forge-linux-x64 (single-file executables).
//   node build-exe/build.js [--only win|linux] [--ci] [--dry-run] [--out DIR] [--work DIR] [--node-version vX.Y.Z]
//                           [--linux-node FILE] [--postject FILE] [--download-linux-node] [--install-postject] [--cache DIR]
// Local (default): needs this node (>= 22), the official Linux node binary and postject in %USERPROFILE%\tools (see PROJECT_STATUS.md).
//   Environment overrides: DD_TOOLS, LINUX_NODE, POSTJECT.
// CI (--ci, or DD_CI_BUILD=1): nothing is expected on the machine except node and npm.
//   --download-linux-node  downloads node-<ver>-linux-x64.tar.gz from nodejs.org (the SAME version as the running node, so the
//                          injected blob matches), checks its sha256 against nodejs.org's SHASUMS256.txt and extracts bin/node
//   --install-postject     npm install postject@${POSTJECT_VERSION} --ignore-scripts into a temp dir
//   --ci implies both unless --linux-node / --postject (or LINUX_NODE / POSTJECT) are given.
// --dry-run prints the plan (inputs, tools, outputs) and exits without downloading or building.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const os = require('os'), https = require('https');
const POSTJECT_VERSION = '1.0.0-alpha.6';
const TOOLS = process.env.DD_TOOLS || require('os').homedir().replace(/\\/g,'/')+'/tools';
const argv = process.argv.slice(2);
const opt = n => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
const flag = n => argv.includes('--' + n);
const CI = flag('ci') || process.env.DD_CI_BUILD === '1';
const DRY = flag('dry-run');
const NODE_VERSION = opt('node-version') || process.version;
if (!/^v\d+\.\d+\.\d+$/.test(NODE_VERSION)) { console.error('build: bad --node-version ' + NODE_VERSION); process.exit(1); }
let LINUX_NODE = opt('linux-node') || process.env.LINUX_NODE || null;
let POSTJECT = opt('postject') || process.env.POSTJECT || null;
const wantDownload = flag('download-linux-node') || (CI && !LINUX_NODE);
const wantPostject = flag('install-postject') || (CI && !POSTJECT);
if (!LINUX_NODE && !wantDownload) LINUX_NODE = path.join(TOOLS, 'node-dl', 'linux', 'node');
if (!POSTJECT && !wantPostject) POSTJECT = path.join(TOOLS, 'postject', 'node_modules', 'postject', 'dist', 'cli.js');
const OUT = path.resolve(opt('out') || path.join(ROOT, 'dist')), WORK = path.resolve(opt('work') || path.join(ROOT, 'build-exe', 'work'));
const CACHE = path.resolve(opt('cache') || path.join(os.tmpdir(), 'forge-build-tools'));
const only = opt('only');
if (only && only !== 'win' && only !== 'linux') { console.error('build: --only must be win or linux'); process.exit(1); }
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


const needLinux = !only || only === 'linux';
const plan = () => {
  console.log('Defender\'s Forge build plan' + (DRY ? ' (dry run)' : ''));
  console.log('  version     ' + version + ', build ' + build + ', ' + files.size + ' files inside');
  console.log('  node        ' + process.version + ' at ' + process.execPath + ' (Windows exe base' + (process.platform === 'win32' ? '' : ': NOT windows, win target will be skipped') + ')');
  console.log('  linux node  ' + (!needLinux ? 'not needed' : wantDownload ? 'download ' + NODE_VERSION + ' linux-x64 from nodejs.org, sha256 checked, cache ' + CACHE : LINUX_NODE));
  console.log('  postject    ' + (wantPostject ? 'npm install postject@' + POSTJECT_VERSION + ' --ignore-scripts into ' + CACHE : POSTJECT));
  console.log('  work dir    ' + WORK + '\n  output      ' + OUT + ' (' + ((!only || only === 'win') ? 'defenders-forge-win-x64.exe ' : '') + (needLinux ? 'defenders-forge-linux-x64' : '') + ')');
};

// ---- CI helpers: download with redirects, sha256, tar ----
function get(url, depth = 0) {
  return new Promise((resolve, reject) => {
    if (!/^https:\/\/nodejs\.org\//.test(url)) return reject(new Error('refusing a non-nodejs.org url: ' + url));
    https.get(url, { headers: { 'user-agent': 'defenders-forge-build' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5) { res.resume(); return resolve(get(new URL(res.headers.location, url).href, depth + 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' for ' + url)); }
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve(Buffer.concat(chunks))); res.on('error', reject);
    }).on('error', reject);
  });
}
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
// parses nodejs.org SHASUMS256.txt ("<hash>  <file>" lines) and returns the hash of one file
function shaFromSums(text, file) {
  for (const l of text.split(/\r?\n/)) { const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(l.trim()); if (m && m[2] === file) return m[1]; }
  throw new Error('no checksum for ' + file + ' in SHASUMS256.txt');
}
async function downloadLinuxNode() {
  const name = `node-${NODE_VERSION}-linux-x64`, tgz = name + '.tar.gz';
  const dir = path.join(CACHE, name); const bin = path.join(dir, 'node');
  if (fs.existsSync(bin) && fs.existsSync(bin + '.sha256')) { console.log('linux node: using cached ' + bin); return bin; }
  const base = `https://nodejs.org/dist/${NODE_VERSION}/`;
  console.log('linux node: downloading ' + base + tgz);
  const [sums, data] = await Promise.all([get(base + 'SHASUMS256.txt'), get(base + tgz)]);
  const want = shaFromSums(sums.toString('utf8'), tgz), got = sha256(data);
  if (want !== got) throw new Error(`sha256 mismatch for ${tgz}: expected ${want}, got ${got}`);
  console.log('linux node: sha256 ok ' + got);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const tf = path.join(dir, tgz); fs.writeFileSync(tf, data);
  // only the one member is extracted; paths are relative to the cwd so GNU tar and Windows bsdtar both work
  execFileSync('tar', ['-xzf', tgz, '--strip-components=2', name + '/bin/node'], { cwd: dir, stdio: 'inherit' });
  fs.rmSync(tf, { force: true });
  if (!fs.existsSync(bin)) throw new Error('tar did not produce ' + bin);
  fs.writeFileSync(bin + '.sha256', got + '\n');
  return bin;
}
function installPostject() {
  const dir = path.join(CACHE, 'postject-' + POSTJECT_VERSION); const cli = path.join(dir, 'node_modules', 'postject', 'dist', 'cli.js');
  if (fs.existsSync(cli)) { console.log('postject: using cached ' + cli); return cli; }
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}');
  console.log('postject: npm install postject@' + POSTJECT_VERSION + ' (--ignore-scripts)');
  execFileSync('npm', ['install', 'postject@' + POSTJECT_VERSION, '--ignore-scripts', '--no-audit', '--no-fund', '--no-save'], { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' });
  if (!fs.existsSync(cli)) throw new Error('postject cli not found at ' + cli);
  return cli;
}

function make(target, nodeBinary, outName) {
  const out = path.join(OUT, outName);
  fs.copyFileSync(nodeBinary, out);
  const a = [POSTJECT, out, 'NODE_SEA_BLOB', path.join(WORK, 'forge.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
  execFileSync(process.execPath, a, { stdio: 'inherit' });
  if (target === 'linux') fs.chmodSync(out, 0o755);
  console.log(`built ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB, ${files.size} files inside, build ${build})`);
}

(async () => {
  plan();
  if (DRY) return;
  if ((!only || only === 'win') && process.platform !== 'win32') throw new Error('the Windows exe is built from the running (Windows) node.exe: run on Windows or pass --only linux');
  if (needLinux && wantDownload) LINUX_NODE = await downloadLinuxNode();
  if (wantPostject) POSTJECT = installPostject();
  for (const [what, p] of [['postject', POSTJECT], ...(needLinux ? [['linux node', LINUX_NODE]] : [])]) if (!fs.existsSync(p)) throw new Error(what + ' not found: ' + p + ' (see PROJECT_STATUS.md, or use --ci)');
  fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(WORK, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
  const assets = { 'manifest.json': path.join(WORK, 'manifest.json') };
  fs.writeFileSync(assets['manifest.json'], JSON.stringify(manifest));
  for (const [name, abs] of files) if (name !== 'sea-main.js') assets[name] = abs;
  const cfg = { main: path.join(__dirname, 'sea-main.js'), output: path.join(WORK, 'forge.blob'), disableExperimentalSEAWarning: true,
    useSnapshot: false, useCodeCache: false, assets, execArgv: ['--max-old-space-size=4096'] };
  fs.writeFileSync(path.join(WORK, 'sea-config.json'), JSON.stringify(cfg, null, 1));
  execFileSync(process.execPath, ['--experimental-sea-config', path.join(WORK, 'sea-config.json')], { stdio: 'inherit' });
  

  if (!only || only === 'win') make('win', process.execPath, 'defenders-forge-win-x64.exe');
  if (needLinux) make('linux', LINUX_NODE, 'defenders-forge-linux-x64');
})().catch(e => { console.error('build: ' + e.message); process.exit(1); });
module.exports = { shaFromSums };
