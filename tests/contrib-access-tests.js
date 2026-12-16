// Tests of the accessibility mods (promoted to the live set): contrib/mods/{forgepad,colorblind,hudlayout2,subtitles}.lua (docs/accessibility.md).
//   node tests/contrib-access-tests.js [work dir] [--quick] [--minutes N] [--keep]
// 1. static: every controller key name the mods use exists in the name table of the game's Engine.upk (read only; skipped without the game files)
// 2. the luasim mod checks for the four mods on top of the live mods (settings, commands, menu pages, 10 virtual minutes in 4 modes, cleanup)
// 3. the behaviour specs in tests/contrib-access-specs/
// The live mods are only READ (copied to the work dir, default D:\ddwork-access-run or a temp dir outside the game folder). Skips without Lua 5.4 (env LUA_BIN).
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const suiteDir = path.join(__dirname, 'luasim');
const specDir = path.join(__dirname, 'contrib-access-specs');
const MODS = ['forgepad', 'colorblind', 'hudlayout2', 'subtitles'];
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--minutes');
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); } };

// ---- 1. static checks
const contrib = path.join(root, 'contrib', 'mods');
for (const m of MODS) ok(m + '.lua exists in contrib/mods', fs.existsSync(path.join(contrib, m + '.lua')));
const src = {};
for (const m of MODS) src[m] = fs.existsSync(path.join(contrib, m + '.lua')) ? fs.readFileSync(path.join(contrib, m + '.lua'), 'utf8') : '';
const padKeys = [...new Set((src.forgepad.match(/\b(XboxTypeS_\w+|Gamepad_\w+)\b/g) || []))];
ok('forgepad names some controller keys', padKeys.length >= 20, String(padKeys.length));
const engine = path.join(game, 'UDKGame', 'CookedPCConsole', 'Engine.upk');
if (fs.existsSync(engine)) {
  try {
    const { Package, decompress } = require(path.join(root, 'server', 'upk.js'));
    const data = fs.readFileSync(engine);
    let pkg; try { pkg = new Package(decompress(data)); } catch { pkg = new Package(data); }
    const names = new Set(pkg.names);
    const missing = padKeys.filter(k => !names.has(k));
    ok('every controller key name exists in the Engine.upk name table', missing.length === 0, missing.join(', '));
    ok('the stick keys are the engine\'s own virtual keys', ['Gamepad_LeftStick_Up', 'KEY_Gamepad_LeftStick_Up'].every(k => names.has(k)));
  } catch (e) { ok('Engine.upk could be read', false, e.message); }
} else console.log('note: Engine.upk not found, controller key names not checked against the game');
for (const m of MODS) {
  const text = src[m];
  ok(m + ': declares settings with forge.settings.declare', /(forge\.settings|\bS)\.declare\(/.test(text));
  ok(m + ': registers a command', /forge\.command\(/.test(text));
  ok(m + ': adds a Forge menu page with the onForgeMenu pattern', /ForgeMenuLater/.test(text) && /ForgeMenu\.page\(/.test(text));
  ok(m + ': no longer says it is staged', !/STAGED/.test(text));
  ok(m + ': no forge.all inside a per-frame function', !/forge\.tick\(function[^]*?forge\.all/.test(text));
}
ok('the mods do not write outside their own settings (no io / os.execute)', MODS.every(m => !/\bio\.|os\.execute|os\.remove|loadstring|dofile|require\(/.test(src[m])));

// ---- 2 and 3. luasim
function findLua() {
  const c = [process.env.LUA_BIN, process.env.LUA_EXE, 'lua5.4', 'lua54', 'lua', path.join(root, 'loader', 'build', 'test', 'lua.exe'), path.join(os.homedir(), 'tools', 'lua-5.4.9', 'bin', 'lua.exe')].filter(Boolean);
  for (const x of c) { try { const r = cp.spawnSync(x, ['-v'], { encoding: 'utf8' }); if (r.status === 0 && /Lua 5\.4/.test(r.stdout + r.stderr)) return x; } catch { /* next */ } }
  return null;
}
const lua = findLua();
const live = path.join(game, 'Binaries', 'Win32', 'ForgeMods', 'mods');
function finish() {
  console.log(`contrib-access: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
if (!lua) { console.log('contrib-access: luasim part SKIPPED (no Lua 5.4: set LUA_BIN)'); finish(); }
else if (!fs.existsSync(live)) { console.log('contrib-access: luasim part SKIPPED (no live mods folder to test against)'); finish(); }
else {
  const work = positional[0] ? path.resolve(positional[0]) : fs.mkdtempSync(path.join(os.tmpdir(), 'access-'));
  const inside = (p, d) => { const a = p.toLowerCase(), b = d.toLowerCase(); return a === b || a.startsWith(b + path.sep); };
  if (inside(work, game)) { console.error('contrib-access: the work dir must be outside the game folder: ' + work); process.exit(2); }
  fs.mkdirSync(work, { recursive: true });
  const dir = path.join(work, 'mods'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const f of fs.readdirSync(live).sort()) if (f.endsWith('.lua') && !MODS.includes(f.replace(/\.lua$/, ''))) { fs.copyFileSync(path.join(live, f), path.join(dir, f)); files.push(path.join(dir, f)); }
  for (const m of MODS) { const d = path.join(dir, m + '.lua'); fs.copyFileSync(path.join(contrib, m + '.lua'), d); files.push(d); }
  const list = path.join(work, 'list.txt'); fs.writeFileSync(list, files.join('\n') + '\n');
  const quick = flag('--quick');
  const minutes = opt('--minutes') || (quick ? '2' : '10');
  const modes = quick ? ['single', 'host'] : ['single', 'host', 'client', 'dedicated'];
  const run = path.join(suiteDir, 'run.lua');
  const jobs = modes.map((mode, i) => ({ name: `mod checks ${mode}`, args: [run, 'modcheck', list, '--label', `access ${mode}`, '--modes', mode, '--minutes', minutes, '--new', MODS.join(',')].concat(i > 0 ? ['--no-cleanup'] : []) }));
  const specs = fs.readdirSync(specDir).filter(f => f.endsWith('.lua')).sort();
  jobs.push({ name: 'behaviour specs', args: [run, 'behaviour', list, '--label', 'access', '--no-builtin'].concat(...specs.map(f => ['--spec', path.join(specDir, f)])) });
  const env = Object.assign({}, process.env, { LUASIM_GLOBALS_EXTRA: [process.env.LUASIM_GLOBALS_EXTRA, 'ForgePad', 'ForgeTheme', 'HudEdit', 'Subtitles'].filter(Boolean).join(',') });
  let bad = 0;
  const runJob = job => new Promise(resolve => {
    const t0 = Date.now();
    const p = cp.spawn(lua, job.args, { cwd: work, env });
    let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('error', e => resolve({ job, code: 1, out: 'could not start Lua: ' + e.message, ms: 0 }));
    p.on('close', code => resolve({ job, code, out, ms: Date.now() - t0 }));
  });
  (async () => {
    const done = await Promise.all(jobs.map(runJob));
    for (const r of done) {
      console.log(`\n== ${r.job.name} (${(r.ms / 1000).toFixed(1)} s)`);
      const lines = r.out.trim().split(/\r?\n/);
      console.log((r.code === 0 ? lines.filter(l => /FAIL|info |passed|skip/.test(l)) : lines).join('\n'));
      const m = r.out.match(/(\d+) passed, (\d+) failed/);
      if (m) { pass += +m[1]; fail += +m[2]; }
      if (r.code !== 0) { bad++; fail += m ? 0 : 1; }
    }
    if (!flag('--keep') && !positional[0]) fs.rmSync(work, { recursive: true, force: true });
    finish();
  })();
}
