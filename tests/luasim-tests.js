'use strict';
// luasim: unit tests of the Lua mods in a fake game (no game, no loader, no dependencies). See docs/testing-mods.md.
//
//   node tests/luasim-tests.js [work dir] [options]
//
//   work dir          where the read-only COPY of the mods and the list files go (default: a temp folder). Must be outside the game folder.
//   --mods <dir>      the mods to test (or env LUASIM_MODS). Default: <game>/Binaries/Win32/ForgeMods/mods and Win64 (Win64 is skipped when identical)
//   --contrib [dir]   also test staged mods (default ModTool/contrib/mods, or env LUASIM_CONTRIB) on top of the live set; they are held to the
//                     rules for NEW mods (description, command, Forge menu page, forge.all budget)
//                     staged behaviour specs: contrib/specs/<modname>.lua (see docs/testing-mods.md)
//   --quick           2 virtual minutes and two modes instead of 10 minutes and four modes
//   --minutes <n>     virtual minutes per mode (default 10)
//   --only <suites>   comma list of: self, mods, behaviour   (default: all)
//   --jobs <n>        parallel Lua processes (default: CPU count, at most 6)
//   --update-prelude  rewrite tests/luasim/settings_prelude.lua from loader/proxy.cpp and exit
//   --keep            keep the work dir
// Lua 5.4: env LUA_BIN (or LUA_EXE), else lua5.4 / lua / lua54 on PATH, loader/build/test/lua.exe. Without one: SKIPPED, exit 0.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const suiteDir = path.join(__dirname, 'luasim');
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined; };
const valueFlags = new Set(['--mods', '--contrib', '--minutes', '--only', '--jobs']);
const positional = args.filter((a, i) => !a.startsWith('--') && !valueFlags.has(args[i - 1]));

if (flag('--update-prelude')) {
  const src = fs.readFileSync(path.join(root, 'loader', 'proxy.cpp'), 'utf8');
  const m = src.match(/SettingsPrelude = R"LUA\(([\s\S]*?)\)LUA";/);
  if (!m) { console.error('SettingsPrelude not found in loader/proxy.cpp'); process.exit(1); }
  fs.writeFileSync(path.join(suiteDir, 'settings_prelude.lua'),
    '-- VENDORED COPY of SettingsPrelude from loader/proxy.cpp (the Lua part of forge.settings). sim.lua prefers the live text from proxy.cpp\n' +
    '-- when it can find it; this copy is the fallback. Refresh with: node tests/luasim-tests.js --update-prelude\n' + m[1].replace(/^\n/, ''));
  console.log('settings_prelude.lua updated'); process.exit(0);
}

// ---- find Lua 5.4
function findLua() {
  const home = os.homedir();
  const c = [process.env.LUA_BIN, process.env.LUA_EXE, 'lua5.4', 'lua54', 'lua', path.join(root, 'loader', 'build', 'test', 'lua.exe'),
    path.join(home, 'tools', 'lua-5.4.9', 'bin', 'lua.exe')].filter(Boolean);
  for (const x of c) {
    try { const r = cp.spawnSync(x, ['-v'], { encoding: 'utf8' }); if (r.status === 0 && /Lua 5\.4/.test(r.stdout + r.stderr)) return x; } catch { /* next */ }
  }
  return null;
}
const lua = findLua();
if (!lua) { console.log('luasim: SKIPPED (no Lua 5.4: set LUA_BIN, or put lua5.4 on PATH)'); process.exit(0); }

// ---- where the mods are
const sides = [];
const envMods = opt('--mods') || process.env.LUASIM_MODS;
if (envMods) sides.push({ name: 'custom', dir: path.resolve(envMods) });
else for (const s of ['Win32', 'Win64']) sides.push({ name: s, dir: path.join(game, 'Binaries', s, 'ForgeMods', 'mods') });
const live = sides.filter(s => fs.existsSync(s.dir) && fs.readdirSync(s.dir).some(f => f.endsWith('.lua')));
let contribDir = null;
if (flag('--contrib') || process.env.LUASIM_CONTRIB || fs.existsSync(path.join(root, 'contrib', 'mods'))) {
  contribDir = path.resolve(opt('--contrib') || process.env.LUASIM_CONTRIB || path.join(root, 'contrib', 'mods'));
  if (!fs.existsSync(contribDir) || !fs.readdirSync(contribDir).some(f => f.endsWith('.lua'))) contribDir = null;
}
if (!live.length && !contribDir) { console.log('luasim: SKIPPED (no mods folder found; use --mods <dir>, LUASIM_MODS or contrib/mods)'); process.exit(0); }

// ---- the work dir (outside the game folder)
let work = positional[0] ? path.resolve(positional[0]) : fs.mkdtempSync(path.join(os.tmpdir(), 'luasim-'));
const inside = (p, d) => { const a = p.toLowerCase(), b = d.toLowerCase(); return a === b || a.startsWith(b + path.sep); };
if (inside(work, game)) { console.error('luasim: the work dir must be outside the game folder: ' + work); process.exit(2); }
fs.mkdirSync(work, { recursive: true });

function copyMods(from, to) {   // a read-only COPY: the tests never touch the live files
  fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true });
  const out = [];
  for (const f of fs.readdirSync(from).sort()) {
    if (!f.endsWith('.lua')) continue;
    const dst = path.join(to, f); fs.copyFileSync(path.join(from, f), dst); out.push(dst);
  }
  return out;
}
const hashDir = files => crypto.createHash('sha1').update(files.map(f => path.basename(f) + fs.readFileSync(f)).join('\0')).digest('hex');
const sets = [];   // { label, list file, new names }
let firstHash = null;
for (const s of live) {
  const files = copyMods(s.dir, path.join(work, s.name, 'mods'));
  const h = hashDir(files);
  if (firstHash && h === firstHash) { console.log(`luasim: ${s.name} mods are identical to the first set: skipped`); continue; }
  firstHash = firstHash || h;
  const list = path.join(work, s.name + '-list.txt');
  fs.writeFileSync(list, files.join('\n') + '\n');
  sets.push({ label: s.name, list, news: [], files });
}
if (contribDir) {
  const cfiles = copyMods(contribDir, path.join(work, 'contrib', 'mods'));
  const base = sets[0] ? sets[0].files.filter(f => !cfiles.some(c => path.basename(c) === path.basename(f))) : [];
  const all = base.concat(cfiles);
  const list = path.join(work, 'contrib-list.txt');
  fs.writeFileSync(list, all.join('\n') + '\n');
  sets.push({ label: sets[0] ? 'live + contrib' : 'contrib only', list, news: cfiles.map(f => path.basename(f, '.lua')), files: all, contrib: true });
}

// ---- jobs
const only = (opt('--only') || 'self,mods,behaviour').split(',');
const quick = flag('--quick');
const minutes = opt('--minutes') || (quick ? '2' : '10');
const modes = quick ? ['single', 'host'] : ['single', 'host', 'client', 'dedicated'];
const run = f => path.join(suiteDir, 'run.lua');
const jobs = [];
if (only.includes('self')) jobs.push({ name: 'harness self-test', args: [run(), 'selftest', (sets.find(s => !s.contrib) || sets[0]).list] });
for (const set of sets) {
  if (only.includes('mods')) {
    modes.forEach((mode, i) => {
      const a = [run(), 'modcheck', set.list, '--label', `${set.label} ${mode}`, '--modes', mode, '--minutes', minutes];
      if (set.news.length) a.push('--new', set.news.join(','));
      if (i > 0) a.push('--no-cleanup');
      jobs.push({ name: `mod checks [${set.label}] ${mode}`, args: a });
    });
  }
  if (only.includes('behaviour') && !set.contrib) jobs.push({ name: `behaviour [${set.label}]`, args: [run(), 'behaviour', set.list, '--label', set.label] });
  if (only.includes('behaviour') && set.contrib) {   // behaviour specs of staged mods: contrib/specs/<modname>.lua (same format as tests/luasim/specs)
    const sd = path.join(path.dirname(contribDir), 'specs');
    const specs = fs.existsSync(sd) ? fs.readdirSync(sd).filter(f => f.endsWith('.lua')).sort().map(f => path.join(sd, f)) : [];
    if (specs.length) jobs.push({ name: `behaviour of staged mods [${set.label}]`, args: [run(), 'behaviour', set.list, '--label', 'contrib', '--no-builtin'].concat(...specs.map(f => ['--spec', f])) });
  }
}

const maxJobs = Math.max(1, Math.min(parseInt(opt('--jobs') || '', 10) || Math.min(os.cpus().length, 6), 12));
console.log(`luasim: ${jobs.length} job(s), ${maxJobs} at a time, Lua: ${lua}, mods copied to ${work}`);
let bad = 0, passed = 0, failed = 0;
function runJob(job) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const p = cp.spawn(lua, job.args, { cwd: work, env: Object.assign({}, process.env) });
    let out = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('error', e => resolve({ job, code: 1, out: 'could not start Lua: ' + e.message, ms: 0 }));
    p.on('close', code => resolve({ job, code, out, ms: Date.now() - t0 }));
  });
}
(async () => {
  const queue = jobs.slice(), done = [];
  const workers = Array.from({ length: maxJobs }, async () => { while (queue.length) { const j = queue.shift(); done.push(await runJob(j)); } });
  await Promise.all(workers);
  // print in job order
  for (const j of jobs) {
    const r = done.find(d => d.job === j);
    console.log(`\n== ${j.name} (${(r.ms / 1000).toFixed(1)} s)`);
    const text = r.out.trim();
    // keep the output short when everything passed: failures, info lines and the summary
    const lines = text.split(/\r?\n/);
    const keep = r.code === 0 ? lines.filter(l => /FAIL|info |passed|skip/.test(l)) : lines;
    console.log(keep.join('\n'));
    const m = text.match(/(\d+) passed, (\d+) failed/);
    if (m) { passed += +m[1]; failed += +m[2]; }
    if (r.code !== 0) bad++;
  }
  // drift of the vendored settings prelude (a note, not a failure)
  try {
    const src = fs.readFileSync(path.join(root, 'loader', 'proxy.cpp'), 'utf8').match(/SettingsPrelude = R"LUA\(([\s\S]*?)\)LUA";/);
    const vend = fs.readFileSync(path.join(suiteDir, 'settings_prelude.lua'), 'utf8').split('\n').slice(2).join('\n').replace(/\s+$/, '');
    if (src && src[1].replace(/^\n/, '').replace(/\s+$/, '') !== vend) console.log('\nnote: tests/luasim/settings_prelude.lua differs from loader/proxy.cpp (the harness uses the live text; refresh with --update-prelude)');
  } catch { /* no proxy.cpp */ }
  console.log(`\nluasim total: ${passed} checks passed, ${failed} failed, ${bad} job(s) with a failure`);
  if (!flag('--keep') && !positional[0]) fs.rmSync(work, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
