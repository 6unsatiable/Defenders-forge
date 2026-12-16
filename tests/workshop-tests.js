'use strict';
// node tests/workshop-tests.js <empty work dir outside the game>
// Offline tests for server/ext/workshop.js (package index, compatibility checker, safe mode) on a fake game tree.
const fs = require('fs'), path = require('path');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
const GAME = path.join(work, 'game'), ROOT = path.join(work, 'tool'), DATA = path.join(ROOT, 'data');
const dirs = { 32: path.join(GAME, 'Binaries', 'Win32', 'ForgeMods'), 64: path.join(GAME, 'Binaries', 'Win64', 'ForgeMods') };
for (const b of ['32', '64']) fs.mkdirSync(path.join(dirs[b], 'mods'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'packages'), { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
const INI = '; Forge settings\r\n[Forge]\r\nSkipLauncher=1\r\nBridge=0\r\nStructs=1\r\n\r\n; Switch single mods off with <modname>=0\r\n[Mods]\r\nold=0\r\n';
for (const b of ['32', '64']) fs.writeFileSync(path.join(dirs[b], 'forge.ini'), INI);
fs.writeFileSync(path.join(GAME, 'Binaries', 'Win32', 'dinput8.dll'), Buffer.from('MZ fake loader SafeMode\0'));
fs.writeFileSync(path.join(GAME, 'Binaries', 'Win64', 'dinput8.dll'), Buffer.from('MZ fake loader without the word'));

const builds = require('../server/builds')(GAME, () => false);
const ctx = { game: GAME, data: DATA, root: ROOT, builds, mods: builds.mods, packs: builds.packs };
let fetchCalls = 0;
ctx.workshopFetch = async (url) => { fetchCalls++; return JSON.stringify({ schema: 1, packages: [{ id: 'remote-one', name: 'Remote One', version: '2.0', url: 'https://example.invalid/r.forgemod', tags: ['hud'] }, { id: 'Bad Id' }] }); };
const WS = require('../server/ext/workshop.js');
const ws = WS(ctx), W = ws._;
const { lex, analyze } = WS.internals;

let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const throws = (f, re, m) => { try { f(); failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };
const rejects = async (p, re, m) => { try { await p; failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };
const put = (b, n, s) => fs.writeFileSync(path.join(dirs[b], 'mods', n + '.lua'), s);
const clearMods = b => { for (const f of fs.readdirSync(path.join(dirs[b], 'mods'))) fs.rmSync(path.join(dirs[b], 'mods', f)); };
const codes = r => r.findings.map(f => f.code);
const find = (r, code) => r.findings.filter(f => f.code === code);
const A = (mods, o) => analyze(mods.map(([name, source, enabled]) => ({ name, source, enabled: enabled !== false })), { build: '32', structsOn: true, ...o });

(async () => {
  // ---- lexer ----
  {
    const t = lex('local s = "a--b" -- c\n--[[ x\ny ]] forge.log([==[long ]] str]==]) \'it\\\'s\'').toks;
    ok(t.filter(x => x.t === 's').map(x => x.v).join('|') === 'a--b|long ]] str|it\'s', 'lexer strings and comments');
    ok(t.find(x => x.v === 'forge').line === 3, 'lexer tracks lines through long comments');
    ok(lex('x = "oops\ny = 2').notes.length === 1, 'unterminated string noted');
    ok(lex('--[==[ never closed').notes.length === 1, 'unterminated comment noted');
    ok(lex('a = 1 -- forge.hook("X.Y", f)').toks.every(x => x.v !== 'forge'), 'code in comment is not code');
    ok(lex('\u00e9 = 3 \x01').toks.length > 0, 'odd bytes do not throw');
  }

  // ---- static analysis ----
  {
    const r = A([['a', 'forge.hook("DunDefPlayer.TakeDamage", function(call) call:block() end)\nforge.command("God", function() end)'], ['b', 'forge.hook("DunDefPlayer.TakeDamage", function(call) call:block() end)\nforge.command("god", function() end)']]);
    ok(find(r, 'hook-conflict')[0] && find(r, 'hook-conflict')[0].severity === 'error', 'two blocking hooks on one target = error');
    ok(find(r, 'command-conflict').length === 1 && find(r, 'command-conflict')[0].severity === 'error', 'same command name (case-insensitive) = error');
    ok(r.findings[0].severity === 'error' && r.findings[r.findings.length - 1].severity !== 'error' || r.findings.every(f => f.severity === 'error'), 'severity sorted');
    const mod = A([['a', 'forge.hook("X.Y", function(call) call:set("Damage", 0) end)'], ['b', 'forge.hook("X.Y", function(call) call:set("Damage", 5) end)']]);
    ok(find(mod, 'hook-conflict')[0].severity === 'warning' && /Damage/.test(find(mod, 'hook-conflict')[0].detail), 'shared argument = warning naming it');
    const diff = A([['a', 'forge.hook("X.Y", function(call) call:set("A", 0) end)'], ['b', 'forge.hook("X.Y", function(call) call:set("B", 5) end)']]);
    ok(find(diff, 'hook-conflict')[0].severity === 'info', 'different arguments = info');
    const obs = A([['a', 'forge.after("X.Y", function() forge.log("a") end)'], ['b', 'forge.after("X.Y", function() end)']]);
    ok(find(obs, 'hook-conflict')[0].severity === 'info', 'observers only = info');
    const gen = A([['a', 'forge.hook("TakeDamage", function(call) call:block() end)'], ['b', 'forge.hook("DunDefPlayer.TakeDamage", function(call) call:block() end)']]);
    ok(find(gen, 'hook-conflict')[0].severity === 'warning', 'generic name vs qualified name: overlap, one level lower');
    const none = A([['a', 'forge.hook("X.Y", function() end)'], ['b', 'forge.hook("X.Z", function() end)']]);
    ok(!find(none, 'hook-conflict').length, 'different targets do not conflict');
    const off = A([['a', 'forge.hook("X.Y", function(call) call:block() end)'], ['b', 'forge.hook("X.Y", function(call) call:block() end)', false]]);
    ok(!find(off, 'hook-conflict').length, 'a switched-off mod is not in conflicts');
    ok(find(A([['a', 'forge.hook("X.Y", function() end)\nforge.hook("X.Y", function() end)']]), 'hook-conflict').length === 0, 'same mod twice is not a conflict');
    const incom = A([['a', '-- forge.command("zzz", f)\nlocal s = "forge.command(\\"zzz\\", f)"'], ['b', 'forge.command("zzz", function() end)']]);
    ok(!find(incom, 'command-conflict').length, 'commands in comments/strings ignored');
    ok(find(A([['a', 'forge.command("x", f)\nforge.command("x", g)']]), 'command-duplicate').length === 1, 'duplicate in one mod');
    ok(find(A([['a', 'forge.command("forge", f)']]), 'command-reserved').length === 1, 'reserved command name');
  }
  {
    const r = A([['a', 'local f = io.open("x")\nos.execute("dir")\nlocal t = os.time()\nrequire("x")\nlocal y = unpack({1})\nlocal n = table.getn(t)\nforge.timeout(3, f)\nforge.crashtest()'],
      ['b', 'local io = {open=1}\nlocal z = io.open']]);
    const sb = find(r, 'sandbox').map(f => f.title);
    ok(sb.some(x => /io /.test(x)) && sb.some(x => /os\.execute/.test(x)) && sb.some(x => /require/.test(x)), 'sandbox names found');
    ok(!sb.some(x => /os\.time/.test(x)), 'os.time allowed');
    ok(!sb.some(x => /^b /.test(x)), 'a local named io is not the library');
    ok(find(r, 'lua51').length === 2, 'Lua 5.1 names found');
    const u = find(r, 'unknown-api'); ok(u.length === 1 && /forge\.timer/.test(u[0].fix), 'unknown forge api with did-you-mean');
    ok(find(r, 'crashtest').length === 1, 'crashtest warned');
  }
  {
    const code = 'local hm = x\nlocal l = hm:array("L")\nforge.callx(hm, "F")';
    ok(find(A([['a', code]], { structsOn: false }), 'needs-structs').length === 1, 'needs Structs=1');
    ok(!find(A([['a', code]], { structsOn: true }), 'needs-structs').length, 'Structs on: fine');
    ok(find(A([['a', 'forge.hook("X.Y", function() end)']], { build: '64', hooksOff: true, hooksOffWhy: '64-bit layout check failed' }), 'hooks-off').length === 1, 'hooks off on build');
    ok(find(A([['a', 'if true then forge.command("late", function() end) end\nlocal function f() forge.hook("A.B", function() end) end']]), 'late-register').length === 1, 'late registration inside function (if blocks are fine)');
    ok(find(A([['a', 'forge.hook("bad target", f)\nforge.hook(name, f)']]), 'bad-hook-target').length === 1 && find(A([['a', 'forge.hook(name, f)']]), 'nonliteral-target').length === 1, 'hook target checks');
    ok(find(A([['a', 'forge.store("bad key!", 1)']]), 'bad-store-key').length === 1, 'bad store key');
    ok(find(A([['a', 'local x = \n']]), 'syntax-suspect').length === 0, 'plain truncation is left to the loader log');
    ok(find(A([['a', 'function f()\n  if x then\n']]), 'syntax-suspect').length === 1, 'missing end flagged');
    ok(find(A([['a', 'x = "oops']]), 'syntax-suspect').length === 1, 'unterminated string flagged');
    const lf = analyze([{ name: 'm', source: 'x', enabled: true, state: 'failed', error: 'bad' }, { name: 'n', source: 'x', enabled: true, problems: ['[1] error in hook'] }], { build: '32' });
    ok(find(lf, 'load-failed').length === 1 && find(lf, 'runtime-errors').length === 1, 'log state becomes findings');
  }
  {
    // globals, dependencies, load order
    const fnet = 'ForgeNet = ForgeNet or {}\nfunction ForgeNet.isHost() return true end\n';
    const need = 'forge.command("c", function() if ForgeNet.isHost() then end end)\n';
    let r = A([['chaos', need], ['forgenet', fnet]]);
    ok(!codes(r).includes('dep-missing') && !codes(r).includes('load-order'), 'use inside a function after load is fine');
    r = A([['chaos', need]]);
    ok(find(r, 'dep-missing')[0] && find(r, 'dep-missing')[0].severity === 'error' && /forge-starter/.test(find(r, 'dep-missing')[0].fix), 'missing known dependency = error with fix');
    r = A([['chaos', 'if ForgeNet then local x = ForgeNet.mode() end']]);
    ok(find(r, 'dep-missing')[0].severity === 'info', 'guarded use = optional');
    r = A([['chaos', need], ['forgenet', fnet, false]]);
    ok(find(r, 'dep-disabled').length === 1, 'dependency switched off');
    r = A([['chaos', 'local m = ForgeNet.mode()\n'], ['forgenet', fnet]]);
    ok(find(r, 'load-order')[0] && find(r, 'load-order')[0].severity === 'error', 'load-time use before provider loads = error');
    r = A([['chaos', 'if ForgeNet then ForgeNet.mode() end\n'], ['forgenet', fnet]]);
    ok(!find(r, 'load-order').some(x => x.severity === 'error') && find(r, 'load-order').length === 1, 'guarded load-time use before provider: only a warning (if-block guard)');
    r = A([['a', 'local x = ForgeNet and ForgeNet.mode()\nif ForgeNet and not ForgeNet.isHost() then end']]);
    ok(find(r, 'dep-missing')[0].severity === 'info', 'X and X.f() is a guard');
    r = A([['zeta', 'local m = ForgeNet.mode()\n'], ['forgenet', fnet]]);
    ok(!find(r, 'load-order').length, 'provider loads first: fine');
    // the lazy page registration used by chaos and friends: no load-time use of ForgeMenu, so no load-order finding
    const fmenu = 'ForgeMenu = ForgeMenu or {}\nfunction ForgeMenu.page(t, f) end\nif ForgeMenuLater then local q = ForgeMenuLater; for i = 1, #q do pcall(q[i]) end end\n';
    const lazy = 'local function onForgeMenu(fn) if ForgeMenu then fn() else ForgeMenuLater = ForgeMenuLater or {}; table.insert(ForgeMenuLater, fn) end end\nonForgeMenu(function() ForgeMenu.page("X", function() return {} end) end)\n';
    r = A([['chaos', lazy], ['forgemenu', fmenu], ['hostpanel', lazy]]);
    ok(!find(r, 'load-order').length && !find(r, 'global-clash').length && !find(r, 'dep-missing').length, 'lazy menu page registration: no load-order or clash finding');
    r = A([['chaos', 'if ForgeMenu then ForgeMenu.page("X", function() return {} end) end\n'], ['forgemenu', fmenu]]);
    ok(find(r, 'load-order').length === 1, 'the old eager pattern is still flagged');
    r = A([['a', 'forge.settings.declare("a", {})']]);
    ok(!find(r, 'unknown-api').length, 'forge.settings is known API');
    r = A([['a', 'local x = Totally.Unknown\nfunction useIt() return Totally2() end']]);
    ok(find(r, 'undefined-global').length >= 1, 'undefined global');
    r = A([['a', 'Shared = {}\n'], ['b', 'Shared = 1\n']]);
    ok(find(r, 'global-clash')[0] && find(r, 'global-clash')[0].severity === 'error', 'two outright assignments = error');
    r = A([['a', 'Shared = Shared or {}\n'], ['b', 'Shared = Shared or {}\n']]);
    ok(!find(r, 'global-clash').length, 'shared namespace pattern ok');
    r = A([['a', 'Shared = Shared or {}\nfunction Shared.go() end'], ['b', 'Shared = Shared or {}\nShared.go = function() end']]);
    ok(find(r, 'field-clash')[0] && /Shared\.go/.test(find(r, 'field-clash')[0].title), 'same field of a shared table');
    r = A([['a', 'local t = {}\nt.x = 1\nlocal function g() end\nfor i = 1, 3 do local q = i end\nfunction t.m() end']]);
    ok(!find(r, 'undefined-global').length && !find(r, 'global-clash').length, 'locals, loop variables, local tables not treated as globals');
    r = A([['a', 'x, y = 1, 2\n'], ['b', 'x = 3\n']]);
    ok(find(r, 'global-clash').length === 1, 'multiple assignment targets');
    r = A([['a', 'forge.store("b-c", 1)'], ['a-b', 'forge.store("c", 1)']]);
    ok(find(r, 'store-clash').length === 1, 'stored data file name clash');
    r = A([['a', 'local o = forge.find("P.Obj"); o:set("X", 1)'], ['b', 'local o = forge.find("P.Obj"); o:set("Y", 1)']]);
    ok(find(r, 'shared-object').length === 1, 'same game object written by two mods');
    const mm = A([['a', 'forge.hook("A.B", function() end)\nforge.command("q", f)\nShared = Shared or {}\nforge.store("k", 1)']]).mods[0];
    ok(mm.hooks.length === 1 && mm.commands[0] === 'q' && mm.globals[0].name === 'Shared' && mm.stores[0] === 'k' && mm.loadOrder === 1, 'per-mod overview');
    // robustness
    const junk = A([['a', '\x00\x01 forge.hook( ( ( ] } end end'], ['b', 'forge.hook("A.B", function(call)']]);
    ok(Array.isArray(junk.findings), 'junk source does not throw');
    const big = A([['a', 'local x = 1\n'.repeat(20000)]]); ok(big.mods.length === 1, 'large source is fine');
  }

  // ---- real installed state through the extension (both builds) ----
  put('32', 'alpha', '-- Alpha\nforge.command("dup", function() end)\nforge.hook("A.B", function(call) call:set("V", 1) end)\n');
  put('32', 'beta', '-- Beta\nforge.command("dup", function() end)\nlocal x = io.open("f")\n');
  put('64', 'alpha', '-- Alpha\nforge.command("only64", function() end)\n');
  fs.writeFileSync(path.join(dirs['32'], 'forge.log'), '[10:00:00] Forge loader started\r\n[10:00:01] Mod alpha loaded\r\n[10:00:01] Mod beta failed to load: syntax error\r\n');
  fs.writeFileSync(path.join(dirs['64'], 'forge.log'), '[10:00:00] Forge loader started\r\n[10:00:00] 64-bit layout check failed: x\r\n');
  {
    const c = ws.get('/api/workshop/compat', new URLSearchParams('build=all'));
    ok(c.builds['32'] && c.builds['64'], 'compat answers both builds');
    ok(codes(c.builds['32']).includes('command-conflict') && codes(c.builds['32']).includes('sandbox') && codes(c.builds['32']).includes('load-failed'), 'compat 32 findings (command, sandbox, log failure)');
    ok(!codes(c.builds['64']).includes('command-conflict') && codes(c.builds['32']).indexOf('load-failed') >= 0, 'builds are analysed separately');
    ok(c.builds['64'].findings.every(f => f.build === '64'), 'findings carry the build');
    ok(ws.get('/api/workshop/compat', new URLSearchParams('build=64')).builds['64'].findings.length >= 0, 'single build query');
    throws(() => ws.get('/api/workshop/compat', new URLSearchParams('build=99')), /Unknown build/, 'bad build refused');
    const w64 = (put('64', 'hooky', 'forge.hook("A.B", function() end)'), ws.get('/api/workshop/compat', new URLSearchParams('build=64')).builds['64']);
    ok(find(w64, 'hooks-off').length === 1, 'layout check failure in forge.log turns into a finding');
    const s = ws.get('/api/workshop/compat', new URLSearchParams('build=32')).builds['32'];
    ok(s.findings.map(f => f.severity).join() === s.findings.map(f => f.severity).sort((a, b) => ({ error: 0, warning: 1, info: 2 })[a] - ({ error: 0, warning: 1, info: 2 })[b]).join(), 'severity ordering from the API');
    ok(s.settings.structs === true, 'structs setting read');
  }
  put('64', 'hooky', ''); fs.rmSync(path.join(dirs['64'], 'mods', 'hooky.lua'));

  // ---- API the loader source has but the installed dll may not ----
  {
    fs.mkdirSync(path.join(ROOT, 'loader'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'loader', 'proxy.cpp'), 'luaL_Reg forge[] = {{"log", f_log}, {"hook", f_hook}, {"peekfn", f_peekfn}, {"probefn", f_d}, {nullptr, nullptr}};');
    clearMods('32'); put('32', 'cur', 'local c = forge.peekfn()\nlocal d = forge.probefn(x)\nlocal z = forge.nothere()');
    fs.writeFileSync(path.join(GAME, 'Binaries', 'Win32', 'dinput8.dll'), Buffer.from('MZ fake SafeMode\0peekfn\0'));
    let r = ws.get('/api/workshop/compat', new URLSearchParams('build=32')).builds['32'];
    ok(find(r, 'api-not-built').length === 1 && /probefn/.test(find(r, 'api-not-built')[0].title), 'API in loader source but missing in the dll = rebuild hint');
    ok(find(r, 'unknown-api').length === 1 && /nothere/.test(find(r, 'unknown-api')[0].title), 'API in neither stays unknown');
    ok(!r.findings.some(f => /forge\.peekfn/.test(f.title)), 'API present in source and dll is fine');
    fs.writeFileSync(path.join(GAME, 'Binaries', 'Win32', 'dinput8.dll'), Buffer.from('MZ fake loader SafeMode\0'));
    fs.rmSync(path.join(ROOT, 'loader'), { recursive: true });
    clearMods('32');
  }

  // ---- safe mode ----
  {
    clearMods('32'); clearMods('64');
    for (const n of ['one', 'two', 'old']) put('32', n, '-- ' + n + '\n');
    put('64', 'six', '-- six\n');
    const before = fs.readFileSync(path.join(dirs['32'], 'forge.ini'), 'latin1');
    let st = ws.get('/api/workshop/safe');
    ok(st.builds['32'].safeMode === false && st.builds['32'].loaderKnowsSafeMode === true && st.builds['64'].loaderKnowsSafeMode === false, 'safe status incl. loader support probe');
    W.setSafeMode('32', true);
    let ini = fs.readFileSync(path.join(dirs['32'], 'forge.ini'), 'latin1');
    ok(/SafeMode=1/.test(ini) && ini.includes('\r\n') && !/[^\r]\n/.test(ini), 'SafeMode=1 written, CRLF preserved');
    ok(ws.get('/api/workshop/safe').builds['32'].safeMode === true && ws.get('/api/workshop/safe').builds['64'].safeMode === false, 'only that build changes');
    W.setSafeMode('32', false);
    ok(/SafeMode=0/.test(fs.readFileSync(path.join(dirs['32'], 'forge.ini'), 'latin1')), 'SafeMode=0');
    throws(() => W.setSafeMode('32', 'yes'), /true or false/, 'bad value refused');
    // disable all (old was already off, one has no key, two is explicitly 1)
    fs.writeFileSync(path.join(dirs['32'], 'forge.ini'), fs.readFileSync(path.join(dirs['32'], 'forge.ini'), 'latin1').replace('[Mods]\r\n', '[Mods]\r\ntwo=1\r\n'), 'latin1');
    const d = W.disableAll('32');
    ok(d.disabled.length === 3 && d.skipped.length === 0, 'disable all lists mods');
    const m = require('../server/mods')(GAME, () => false, '32').list().mods;
    ok(m.every(x => !x.enabled), 'all mods disabled in ini');
    ok(fs.existsSync(path.join(dirs['32'], 'mods', 'one.lua')) && fs.readdirSync(path.join(dirs['32'], 'mods')).length === 3, 'mod files untouched');
    const state = JSON.parse(fs.readFileSync(path.join(DATA, 'safe-mode-state.json'), 'utf8'));
    ok(state['32'].previous.one === null && state['32'].previous.two === 1 && state['32'].previous.old === 0, 'previous set recorded exactly');
    ok(!state['64'], 'other build not recorded');
    // second disable-all must keep the ORIGINAL previous set, and cover new mods
    put('32', 'three', '-- three\n');
    W.disableAll('32');
    const st2 = JSON.parse(fs.readFileSync(path.join(DATA, 'safe-mode-state.json'), 'utf8'));
    ok(st2['32'].previous.two === 1 && st2['32'].previous.three === null, 'second disable keeps first snapshot, adds new mods');
    ok(ws.get('/api/workshop/safe').builds['32'].saved.count === 4, 'status shows saved set');
    ok(/Forge\]/.test(fs.readFileSync(path.join(dirs['32'], 'forge.ini'), 'latin1')) && /Structs=1/.test(fs.readFileSync(path.join(dirs['32'], 'forge.ini'), 'latin1')), 'other settings untouched');
    // restore
    const r = W.restoreSet('32');
    ok(r.restored.length === 4, 'restore count');
    const after = require('../server/mods')(GAME, () => false, '32').list().mods.reduce((o, x) => (o[x.name] = x.enabled, o), {});
    ok(after.one === true && after.two === true && after.three === true && after.old === false, 'restored: previous on stays on, previous off stays off');
    ok(!fs.existsSync(path.join(DATA, 'safe-mode-state.json')) || !JSON.parse(fs.readFileSync(path.join(DATA, 'safe-mode-state.json'), 'utf8'))['32'], 'state cleared after restore');
    throws(() => W.restoreSet('32'), /no saved set/, 'restore with nothing saved');
    // 64-bit is independent
    W.disableAll('64'); ok(ws.get('/api/workshop/safe').builds['64'].saved.count === 1 && ws.get('/api/workshop/safe').builds['32'].saved === null, 'builds independent');
    W.restoreSet('64');
    throws(() => W.disableAll('99'.slice(0, 0) || 'x'), /./, 'bad build string rejected somewhere');
    // UTF-16 ini is refused, not mangled
    const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('[Forge]\r\n', 'utf16le')]);
    fs.writeFileSync(path.join(dirs['64'], 'forge.ini'), u16);
    throws(() => W.setSafeMode('64', true), /UTF-16/, 'UTF-16 ini refused');
    ok(fs.readFileSync(path.join(dirs['64'], 'forge.ini')).equals(u16), 'UTF-16 ini untouched');
    fs.writeFileSync(path.join(dirs['64'], 'forge.ini'), INI);
    // no ini at all
    fs.rmSync(path.join(dirs['64'], 'forge.ini'));
    W.setSafeMode('64', true); ok(/SafeMode=1/.test(fs.readFileSync(path.join(dirs['64'], 'forge.ini'), 'latin1')), 'creates ini when missing');
    fs.writeFileSync(path.join(dirs['64'], 'forge.ini'), INI);
    // routes
    const via = await ws.post('/api/workshop/safe/set', { build: '32', enabled: true });
    ok(via.safeMode === true, 'POST safe/set'); await ws.post('/api/workshop/safe/set', { build: '32', enabled: false });
    ok((await ws.post('/api/workshop/safe/disable-all', { build: '32' })).disabled.length === 4 && (await ws.post('/api/workshop/safe/restore', { build: '32' })).restored.length === 4, 'POST disable-all/restore');
    fs.writeFileSync(path.join(dirs['32'], 'forge.ini'), before, 'latin1');
  }

  // ---- packages ----
  {
    clearMods('32'); clearMods('64');
    const packs32 = builds.packsFor('32');
    put('32', 'hud', '-- hud\nforge.after("DunDefViewportClient.PostRender", function() end)\n');
    put('32', 'itemz', '-- items\ncatalog = {}\nforge.command("item", function() end)\n');
    const SRC = { hud: '-- hud\nforge.after("DunDefViewportClient.PostRender", function() end)\n', itemz: '-- items\ncatalog = {}\nforge.command("item", function() end)\n' };
    const mk = (id, ver, modsList, extra = {}) => { const had = modsList.map(n => fs.existsSync(path.join(dirs['32'], 'mods', n + '.lua'))); modsList.forEach((n, i) => { if (!had[i]) put('32', n, SRC[n] || '-- x\n'); }); const e = packs32.export({ id, name: 'Pack ' + id, version: ver, author: 'tester', description: 'Does ' + id, mods: modsList, ...extra }); fs.writeFileSync(path.join(ROOT, 'packages', e.filename), Buffer.from(e.data, 'base64')); modsList.forEach((n, i) => { if (!had[i]) fs.rmSync(path.join(dirs['32'], 'mods', n + '.lua')); }); return e; };
    mk('hud-pack', '1.0', ['hud']); mk('items-pack', '1.0', ['itemz']);
    fs.writeFileSync(path.join(ROOT, 'packages', 'broken.forgemod'), 'not a zip');
    clearMods('32');
    let l = ws.get('/api/workshop', new URLSearchParams());
    ok(l.packages.length === 2 && l.total === 2, 'cards for each valid package');
    ok(l.problems.some(p => p.file === 'broken.forgemod'), 'broken package reported, not fatal');
    const hud = l.packages.find(p => p.id === 'hud-pack');
    ok(hud.name === 'Pack hud-pack' && hud.author === 'tester' && hud.contents.mods[0] === 'hud' && hud.contents.kinds.includes('hud') && hud.tags.includes('hud'), 'card has details, contents, derived tags');
    ok(l.packages.find(p => p.id === 'items-pack').contents.kinds.includes('items'), 'items kind detected');
    ok(hud.builds['32'].installed === false && hud.builds['32'].verdict.state === 'ok', 'compat verdict 32 ok');
    ok(hud.builds['64'].verdict.state === 'ok', 'compat verdict 64 ok');
    ok(l.packages.every(p => p.builds['32'].loaderInstalled === true), 'loader installed flag');
    ok(ws.get('/api/workshop', new URLSearchParams('q=items')).packages.length === 1 && ws.get('/api/workshop', new URLSearchParams('tag=hud')).packages.length === 1 && ws.get('/api/workshop', new URLSearchParams('q=zzz')).packages.length === 0, 'search and tag filter');
    // install / update / uninstall through the packs API
    const r = await ws.post('/api/workshop/install', { id: 'hud-pack', build: '32' });
    ok(r.installed.join() === 'hud' && fs.existsSync(path.join(dirs['32'], 'mods', 'hud.lua')), 'install writes mod into 32-bit folder');
    ok(!fs.existsSync(path.join(dirs['64'], 'mods', 'hud.lua')), '64-bit folder untouched');
    ok(builds.packsFor('32').list().packages[0].id === 'hud-pack', 'registered through the packs registry');
    l = ws.get('/api/workshop', new URLSearchParams());
    ok(l.packages.find(p => p.id === 'hud-pack').builds['32'].installed && !l.packages.find(p => p.id === 'hud-pack').builds['64'].installed, 'installed state per build');
    ok(!l.packages.find(p => p.id === 'hud-pack').builds['32'].updateAvailable, 'no update yet');
    mk('hud-pack', '1.1', ['hud']);
    l = ws.get('/api/workshop', new URLSearchParams());
    const c2 = l.packages.find(p => p.id === 'hud-pack');
    ok(c2.version === '1.1' && c2.builds['32'].updateAvailable && c2.builds['32'].installedVersion === '1.0' && c2.otherVersions[0].version === '1.0' && !c2.builds['64'].updateAvailable, 'update available detected, old file listed');
    ok((await ws.post('/api/workshop/install', { id: 'hud-pack', build: '32' })).relation === 'update', 'update installs');
    ok(!ws.get('/api/workshop', new URLSearchParams()).packages.find(p => p.id === 'hud-pack').builds['32'].updateAvailable, 'update cleared');
    await rejects(ws.post('/api/workshop/install', { id: 'nope', build: '32' }), /not available/, 'unknown package');
    await rejects(ws.post('/api/workshop/install', { id: 'hud-pack', build: '7' }), /Unknown build/, 'bad build');
    // conflicts become a verdict
    mk('bad-pack', '1.0', ['itemz'], { conflicts: ['hud-pack'] });
    l = ws.get('/api/workshop', new URLSearchParams());
    const bad = l.packages.find(p => p.id === 'bad-pack');
    ok(bad.builds['32'].verdict.state === 'bad' && /Conflicts/.test(bad.builds['32'].verdict.reasons.join()), 'conflict = bad verdict');
    ok(bad.builds['64'].verdict.state === 'ok', 'conflict is per build (not installed on 64)');
    await rejects(ws.post('/api/workshop/install', { id: 'bad-pack', build: '32' }), /Conflicts/, 'install refuses conflicts');
    // risky package
    mk('risky', '1.0', ['itemz']); fs.rmSync(path.join(ROOT, 'packages', 'risky-1.0.forgemod'));
    put('32', 'riskyone', 'local f = io.open("x")'); const rk = packs32.export({ id: 'risky-p', name: 'Risky', version: '1', mods: ['riskyone'] });
    fs.writeFileSync(path.join(ROOT, 'packages', rk.filename), Buffer.from(rk.data, 'base64')); fs.rmSync(path.join(dirs['32'], 'mods', 'riskyone.lua'));
    const rc = ws.get('/api/workshop', new URLSearchParams()).packages.find(p => p.id === 'risky-p');
    ok(rc.builds['32'].verdict.state === 'bad' && rc.builds['32'].verdict.reasons.some(x => /io/.test(x)), 'package using blocked API = bad verdict');
    await rejects(ws.post('/api/workshop/install', { id: 'risky-p', build: '32' }), /dangerous/, 'risky needs consent');
    // build-restricted package
    const jm = fs.readFileSync(path.join(ROOT, 'packages', 'items-pack-1.0.forgemod'));
    // uninstall
    const un = await ws.post('/api/workshop/uninstall', { id: 'hud-pack', build: '32' });
    ok(un.removed.join() === 'hud' && !fs.existsSync(path.join(dirs['32'], 'mods', 'hud.lua')) && fs.existsSync(path.join(dirs['32'], 'mods-removed')), 'uninstall moves mod to mods-removed (never deletes)');
    await rejects(ws.post('/api/workshop/uninstall', { id: 'hud-pack', build: '32' }), /No such package/, 'uninstall twice');

    // ---- import: path and dropped data ----
    const ext = path.join(work, 'outside'); fs.mkdirSync(ext, { recursive: true });
    put('32', 'itemz', '-- items\nforge.command("item", function() end)\n');
    const e3 = packs32.export({ id: 'dropped', name: 'Dropped', version: '2.1', mods: ['itemz'] });
    fs.writeFileSync(path.join(ext, 'whatever.forgemod'), Buffer.from(e3.data, 'base64'));
    const im = W.importPackage({ path: path.join(ext, 'whatever.forgemod') });
    ok(im.imported === 'dropped-2.1.forgemod' && fs.existsSync(path.join(DATA, 'workshop', 'dropped-2.1.forgemod')), 'import by path copies into data/workshop under a safe name');
    ok(fs.existsSync(path.join(ext, 'whatever.forgemod')), 'original left alone');
    l = ws.get('/api/workshop', new URLSearchParams());
    ok(l.packages.find(p => p.id === 'dropped').source === 'user', 'user folder package listed');
    ok(W.importPackage({ path: path.join(ext, 'whatever.forgemod') }).imported === 'dropped-2.1.forgemod', 'importing the same file again is fine');
    throws(() => W.importPackage({ path: path.join(ext, 'nope.forgemod') }), /does not exist/, 'missing path');
    fs.writeFileSync(path.join(ext, 'x.txt'), 'x');
    throws(() => W.importPackage({ path: path.join(ext, 'x.txt') }), /\.forgemod/, 'wrong extension refused');
    fs.writeFileSync(path.join(ext, 'bad.forgemod'), 'junk');
    throws(() => W.importPackage({ path: path.join(ext, 'bad.forgemod') }), /not a mod package/, 'junk file refused');
    throws(() => W.importPackage({ path: ext + path.sep + 'x.forgemod' }), /does not exist/, 'no traversal surprises');
    throws(() => W.importPackage({}), /file path/, 'nothing given');
    const dd = W.importPackage({ data: packs32.export({ id: 'dd-pack', name: 'DD', version: '1', mods: ['itemz'] }).data, filename: 'dd.forgemod', install: true, build: '64' });
    ok(dd.installed && dd.installed.build === '64' && fs.existsSync(path.join(dirs['64'], 'mods', 'itemz.lua')), 'import dropped data + install into the 64-bit build');
    throws(() => W.importPackage({ data: Buffer.from('zzzz').toString('base64') }), /not a mod package/, 'dropped junk refused');
    // a different file of the same id/version needs consent
    fs.writeFileSync(path.join(DATA, 'workshop', 'dropped-2.1.forgemod'), Buffer.from(packs32.export({ id: 'dropped', name: 'Dropped', version: '2.1', mods: ['itemz'], description: 'other' }).data, 'base64'));
    throws(() => W.importPackage({ path: path.join(ext, 'whatever.forgemod') }), /already in the workshop folder/, 'different file same name needs overwrite');
    ok(W.importPackage({ path: path.join(ext, 'whatever.forgemod'), overwrite: true }).imported, 'overwrite with consent');

    // ---- local index.json merges metadata, listed-only entries, bad entries dropped ----
    fs.writeFileSync(path.join(DATA, 'workshop', 'index.json'), JSON.stringify({ schema: 1, packages: [
      { id: 'dropped', tags: ['Cool', 'bad tag!!!', 'x'.repeat(40)], homepage: 'https://example.invalid/d', sha256: 'f'.repeat(64) },
      { id: 'listed-only', name: 'Listed Only', version: '3.0', author: 'someone', description: 'Not downloaded', tags: ['hud'], url: 'https://example.invalid/listed.forgemod', builds: ['64'] },
      { id: 'BAD ID' }, { name: 'no id' }, 'junk', { id: 'js', url: 'javascript:alert(1)', homepage: 'http://x' }] }));
    l = ws.get('/api/workshop', new URLSearchParams());
    const dp = l.packages.find(p => p.id === 'dropped'), lo = l.packages.find(p => p.id === 'listed-only'), js = l.packages.find(p => p.id === 'js');
    ok(dp.tags.includes('cool') && !dp.tags.some(t => /!/.test(t) || t.length > 30) && dp.homepage === 'https://example.invalid/d', 'index tags merged and sanitised');
    ok(dp.checksum === 'mismatch', 'index sha256 checked against the file');
    ok(lo.source === 'listed' && lo.installable === false && lo.url.startsWith('https://') && lo.builds['32'].verdict.state === 'warn', 'listed-only entry shown, not installable');
    ok(js && js.url === '' && js.homepage === '', 'non-https links dropped');
    ok(!l.packages.some(p => p.id === 'BAD ID') && l.packages.length === l.total, 'invalid index entries dropped');
    await rejects(ws.post('/api/workshop/install', { id: 'listed-only', build: '32' }), /not available/, 'listed-only cannot be installed');
    fs.writeFileSync(path.join(DATA, 'workshop', 'index.json'), '{not json');
    ok(ws.get('/api/workshop', new URLSearchParams()).problems.some(p => p.source === 'index'), 'damaged index reported, packages still listed');
    fs.rmSync(path.join(DATA, 'workshop', 'index.json'));

    // ---- generated packages/index.json ----
    const gi = await ws.post('/api/workshop/index/generate', {});
    const idxFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'index.json'), 'utf8'));
    ok(gi.packages === idxFile.packages.length && idxFile.schema === 1 && idxFile.packages.every(p => /^[a-f0-9]{64}$/.test(p.sha256) && p.file.endsWith('.forgemod')), 'index.json generated with checksums');
    ok(idxFile.packages.some(p => p.id === 'hud-pack' && p.version === '1.0') && idxFile.packages.some(p => p.version === '1.1'), 'index lists every version');
    ok(!/broken/.test(JSON.stringify(idxFile)), 'invalid package not indexed');
    ok(ws.get('/api/workshop', new URLSearchParams()).packages.find(p => p.id === 'hud-pack').checksum === 'ok', 'generated index agrees with the files');
    ok(JSON.parse(ws.get('/api/workshop/schema').body).schema === 1, 'schema documented via the API');
    ok(!fs.existsSync(path.join(ROOT, 'packages', 'index.json.tmp')), 'no temp file left');
  }

  // ---- opt-in index URL: nothing fetched unless switched on ----
  {
    ok(W.readSettings().fetchEnabled === false && W.readSettings().indexUrl === '', 'fetching off by default');
    await rejects(ws.post('/api/workshop/refresh-remote', {}), /switched off/, 'refresh refused while off');
    ok(fetchCalls === 0, 'no fetch happened');
    await rejects(ws.post('/api/workshop/settings', { indexUrl: 'http://insecure.example/x.json' }), /https/, 'http url refused');
    await rejects(ws.post('/api/workshop/settings', { indexUrl: 'file:///c:/x' }), /https/, 'file url refused');
    await rejects(ws.post('/api/workshop/settings', { fetchEnabled: 'yes' }), /true or false/, 'bad flag');
    await ws.post('/api/workshop/settings', { indexUrl: 'https://example.invalid/index.json' });
    await rejects(ws.post('/api/workshop/refresh-remote', {}), /switched off/, 'url alone does not enable fetching');
    ok(fetchCalls === 0, 'still no fetch');
    await ws.post('/api/workshop/settings', { fetchEnabled: true });
    const rr = await ws.post('/api/workshop/refresh-remote', {});
    ok(rr.entries === 1 && fetchCalls === 1, 'refresh runs only when opted in (stub fetch used, no network)');
    const l = ws.get('/api/workshop', new URLSearchParams()), rem = l.packages.find(p => p.id === 'remote-one');
    ok(rem && rem.source === 'listed' && rem.origin === 'remote' && rem.installable === false, 'remote entry is metadata only');
    ctx.workshopFetch = null;
  }

  // ---- web files ----
  {
    const wd = path.join(__dirname, '..', 'web');
    ok(fs.existsSync(path.join(wd, 'workshop.html')) && fs.existsSync(path.join(wd, 'workshop-page.js')), 'page files exist');
    const html = fs.readFileSync(path.join(wd, 'workshop.html'), 'utf8'), js = fs.readFileSync(path.join(wd, 'workshop-page.js'), 'utf8');
    ok(/workshop-page\.js/.test(html) && /style\.css/.test(html), 'page references its script and the shared style');
    try { new Function(js); pass++; } catch (e) { failn++; console.log('FAIL page script syntax', e.message); }
    const ids = [...js.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]);
    const missing = [...new Set(ids)].filter(i => !new RegExp('id="' + i + '"').test(html));
    ok(!missing.length, 'every #id the script uses exists in the html: ' + missing.join());
    ok(/nav\.js/.test(fs.readFileSync(path.join(wd, 'index.html'), 'utf8')) && /'\/workshop\.html'/.test(fs.readFileSync(path.join(wd, 'nav.js'), 'utf8')), 'index.html links to the workshop');
  }

  console.log(`workshop tests: ${pass} passed, ${failn} failed`);
  process.exit(failn ? 1 : 0);
})().catch(e => { console.log('FAIL crashed', e.stack); process.exit(1); });
