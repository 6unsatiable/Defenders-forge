'use strict';
// Tests of the 8 gameplay mods (promoted to the live set; their sources and specs stay) in contrib/mods (bounties, newgameplus, bestiary, arenawaves, towerlab, lootrain, heroquests, speedrun).
//   node tests/contrib-mods-tests.js [work dir] [--quick] [--minutes N]
//
// 1. luasim mod checks (tests/luasim/modcheck.lua) for the live mods + these 8 as NEW mods, in single, host, client and dedicated mode
// 2. luasim behaviour specs of these mods: contrib/specs/<name>.lua (scripted scenarios in the fake game)
// 3. the workshop compatibility checker (server/ext/workshop.js analyze) over live + contrib mods: no error or warning that names one of them
// 4. every mod has a "-- Needs:" header, a description line and a README entry
// The mods are COPIED to the work dir first (default: a temp folder, always outside the game folder); the live files are only read.
// Without Lua 5.4 (env LUA_BIN, lua5.4 / lua on PATH, ~/tools/lua-5.4.9) the Lua parts print SKIPPED and the test still exits 0.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--minutes');
const MODS = ['arenawaves', 'bestiary', 'bounties', 'heroquests', 'lootrain', 'newgameplus', 'speedrun', 'towerlab'];
const GLOBALS = ['Bounties', 'NewGamePlus', 'Bestiary', 'ArenaWaves', 'TowerLab', 'LootRain', 'HeroQuests', 'SpeedRun'];   // deliberate API tables (tests/luasim/globals-whitelist.txt needs these names)
const minutes = opt('--minutes') || (flag('--quick') ? '2' : '6');

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ': ' + detail : '')); } };

// ---- 4. static facts about the files
const contrib = path.join(root, 'contrib');
const readme = fs.existsSync(path.join(contrib, 'GAMEPLAY-MODS.md')) ? fs.readFileSync(path.join(contrib, 'GAMEPLAY-MODS.md'), 'utf8') : '';
const present = MODS.filter(m => fs.existsSync(path.join(contrib, 'mods', m + '.lua')));
check('all 8 mods exist in contrib/mods', present.length === MODS.length, 'missing: ' + MODS.filter(m => !present.includes(m)).join(', '));
for (const m of present) {
  const src = fs.readFileSync(path.join(contrib, 'mods', m + '.lua'), 'utf8');
  const lines = src.split(/\r?\n/);
  check(m + ': first line is a description comment', /^--\s*\S/.test(lines[0]));
  check(m + ': has a "-- Needs:" header', /^--\s*Needs:/mi.test(src));
  check(m + ': declares settings with descriptions', /forge\.settings\.declare|S\.declare/.test(src) && /desc\s*=/.test(src));
  check(m + ': uses the onForgeMenu pattern', /onForgeMenu\(function\(\)/.test(src));
  check(m + ': has a spec', fs.existsSync(path.join(contrib, 'specs', m + '.lua')));
  check(m + ': is written without Structs (no :array / :struct / callx)', !/[:.]\s*(array|struct)\s*\(|forge\s*\.\s*callx/.test(src));
  check(m + ': never loads or writes files by itself', !/\bio\.|\bos\.execute|\brequire\s*\(|\bdofile\b|\bloadstring\b/.test(src.replace(/--.*$/gm, '')));
}
// README mentions
if (readme) for (const m of MODS) check('contrib/GAMEPLAY-MODS.md mentions ' + m, readme.includes(m + '.lua') || readme.includes('`' + m + '`'));

// ---- 3. workshop checker
try {
  const ws = require('../server/ext/workshop.js').internals;
  const liveDir = path.join(game, 'Binaries', 'Win32', 'ForgeMods', 'mods');
  const mods = [];
  if (fs.existsSync(liveDir)) for (const f of fs.readdirSync(liveDir).sort()) if (f.endsWith('.lua') && !present.includes(f.slice(0, -4))) mods.push({ name: f.slice(0, -4), source: fs.readFileSync(path.join(liveDir, f), 'utf8'), enabled: true, state: 'loaded' });
  const base = mods.length;
  for (const m of present) mods.push({ name: m, source: fs.readFileSync(path.join(contrib, 'mods', m + '.lua'), 'utf8'), enabled: true, state: 'loaded' });
  const rep = ws.analyze(mods, { build: '32', structsOn: false });
  const mine = rep.findings.filter(f => f.mods.some(x => present.includes(x)));
  // a hook-conflict names every mod on a target; it only counts against a staged mod that itself changes arguments or cancels the call there
  const overview = new Map(rep.mods.map(o => [o.name, o]));
  const mineActive = f => f.code !== 'hook-conflict' || f.mods.some(x => present.includes(x) && overview.get(x).hooks.some(h => h.effect !== 'passive' && f.title.includes(h.target)));
  const bad = mine.filter(f => (f.severity === 'error' || f.severity === 'warning') && mineActive(f));
  check('workshop checker: no error or warning for the contrib mods (' + base + ' other live + ' + present.length + ' contrib)', bad.length === 0, bad.map(f => `${f.severity} ${f.code}: ${f.title}`).join(' | '));
  for (const f of mine.filter(f => f.severity === 'info')) console.log('  info ' + f.code + ': ' + f.title);
  for (const o of rep.mods.filter(x => present.includes(x.name))) check('workshop: ' + o.name + ' sees its commands', o.commands.length > 0);
} catch (e) { check('workshop checker runs', false, e.message); }

// ---- Lua
function findLua() {
  const c = [process.env.LUA_BIN, process.env.LUA_EXE, 'lua5.4', 'lua54', 'lua', path.join(root, 'loader', 'build', 'test', 'lua.exe'), path.join(os.homedir(), 'tools', 'lua-5.4.9', 'bin', 'lua.exe')].filter(Boolean);
  for (const x of c) { try { const r = cp.spawnSync(x, ['-v'], { encoding: 'utf8' }); if (r.status === 0 && /Lua 5\.4/.test(r.stdout + r.stderr)) return x; } catch { /* next */ } }
  return null;
}
const lua = findLua();
(async () => {
  if (!lua) console.log('contrib-mods: Lua parts SKIPPED (no Lua 5.4; set LUA_BIN)');
  else if (!fs.existsSync(path.join(root, 'tests', 'luasim', 'run.lua'))) console.log('contrib-mods: Lua parts SKIPPED (tests/luasim missing)');
  else {
    const work = positional[0] ? path.resolve(positional[0]) : fs.mkdtempSync(path.join(os.tmpdir(), 'contribmods-'));
    const a = work.toLowerCase(), b = game.toLowerCase();
    if (a === b || a.startsWith(b + path.sep)) { console.error('contrib-mods: the work dir must be outside the game folder: ' + work); process.exit(2); }
    fs.rmSync(work, { recursive: true, force: true });
    const modDir = path.join(work, 'mods'), specDir = path.join(work, 'specs');
    fs.mkdirSync(modDir, { recursive: true }); fs.mkdirSync(specDir, { recursive: true });
    const files = [];
    const liveDir = path.join(game, 'Binaries', 'Win32', 'ForgeMods', 'mods');
    for (const f of fs.readdirSync(liveDir).sort()) if (f.endsWith('.lua') && !present.includes(f.slice(0, -4))) { fs.copyFileSync(path.join(liveDir, f), path.join(modDir, f)); files.push(path.join(modDir, f)); }
    const mineFiles = [];
    for (const m of present) { const d = path.join(modDir, m + '.lua'); fs.copyFileSync(path.join(contrib, 'mods', m + '.lua'), d); mineFiles.push(d); }
    const specs = [];
    for (const m of present) { const s = path.join(contrib, 'specs', m + '.lua'); if (fs.existsSync(s)) { const d = path.join(specDir, m + '.lua'); fs.copyFileSync(s, d); specs.push(d); } }
    const list = path.join(work, 'list.txt');
    fs.writeFileSync(list, files.concat(mineFiles).sort().join('\n') + '\n');
    const run = path.join(root, 'tests', 'luasim', 'run.lua');
    const env = Object.assign({}, process.env, { LUASIM_GLOBALS_EXTRA: GLOBALS.join(',') });
    const jobs = [];
    for (const mode of ['single', 'host', 'client', 'dedicated'].filter((x, i) => !flag('--quick') || i < 2))
      jobs.push({ name: 'mod checks ' + mode, args: [run, 'modcheck', list, '--label', 'contrib ' + mode, '--modes', mode, '--minutes', minutes, '--new', present.join(',')].concat(mode === 'single' ? [] : ['--no-cleanup']) });
    if (specs.length) jobs.push({ name: 'behaviour specs', args: [run, 'behaviour', list, '--label', 'contrib', '--no-builtin'].concat(...specs.map(s => ['--spec', s])) });
    const runJob = job => new Promise(res => {
      const p = cp.spawn(lua, job.args, { cwd: work, env }); let out = '';
      p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
      p.on('error', e => res({ job, code: 1, out: 'could not start Lua: ' + e.message }));
      p.on('close', code => res({ job, code, out }));
    });
    const results = await Promise.all(jobs.map(runJob));
    for (const r of results) {
      console.log('== ' + r.job.name);
      const lines = r.out.trim().split(/\r?\n/);
      console.log((r.code === 0 ? lines.filter(l => /FAIL|info |passed|skip/.test(l)) : lines).join('\n'));
      const m = r.out.match(/(\d+) passed, (\d+) failed/);
      if (m) { pass += +m[1]; fail += +m[2]; }
      check('luasim job "' + r.job.name + '" exits 0', r.code === 0);
    }
    if (!positional[0]) fs.rmSync(work, { recursive: true, force: true });
  }
  console.log(`contrib-mods: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
