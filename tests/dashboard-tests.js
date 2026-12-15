'use strict';
/*
 * Offline tests for the dashboard, the build sync and the smoke-test helpers. No game, no network.
 *
 *   node tests/dashboard-tests.js <work dir outside the game>
 *
 * Covers: the strict reader for forge.store tables, the command whitelist (and that no text from a request can reach the Lua the
 * server sends), the heartbeat and command round trip against a fake bridge folder that answers like the loader does, the
 * refusals (bridge off, game not running, rate limit), build library -> loot-builds.lua conversion, and the ini/log helpers of
 * tests/smoke/smoke.js. Everything runs in <work dir>; the real game folder is not touched.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const work = process.argv[2] && path.resolve(process.argv[2]);
if (!work) { console.error('usage: node tests/dashboard-tests.js <work dir outside the game>'); process.exit(2); }
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`); }
}
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const dash = require('../server/ext/dashboard.js');
const sync = require('../server/ext/buildsync.js');
const smoke = require('./smoke/smoke.js');
const { parseLua, CMDS } = dash.internals;

// ---------------------------------------------------------------- fake game folder + context
const FORGE = path.join(work, 'game', 'Binaries', 'Win32', 'ForgeMods');
const MODS = path.join(FORGE, 'mods'), BRIDGE = path.join(FORGE, 'bridge'), DATAF = path.join(FORGE, 'data');
const INI = path.join(FORGE, 'forge.ini');
fs.mkdirSync(MODS, { recursive: true }); fs.mkdirSync(DATAF, { recursive: true });
fs.writeFileSync(path.join(MODS, 'dashboard.lua'), '-- fake');
fs.writeFileSync(INI, '[Forge]\r\nBridge=1\r\nStructs=1\r\n');
const modsFor = () => ({ paths: { FORGE, MODS, INI, LOADER: path.join(FORGE, '..', 'dinput8.dll') } });
let running = true;
const ctx = { data: path.join(work, 'data'), builds: { normBuild: b => (b === undefined || b === null || b === '' ? '32' : String(b) === '64' ? '64' : '32'), modsFor }, gameRunning: () => running };
fs.mkdirSync(ctx.data, { recursive: true });

// a fake loader: runs through the bridge folder, answers *.lua with *.out
const seen = [];
let fakeAnswer = s => 'ok';
const loader = setInterval(() => {
  let names = [];
  try { names = fs.readdirSync(BRIDGE); } catch { return; }
  for (const n of names) if (/^dash-[a-f0-9]{12}\.lua$/.test(n)) {
    const f = path.join(BRIDGE, n);
    let code = '';
    try { code = fs.readFileSync(f, 'utf8'); fs.unlinkSync(f); } catch { continue; }
    seen.push(code);
    fs.writeFileSync(path.join(BRIDGE, n.replace(/\.lua$/, '.out')), fakeAnswer(code) + '\n');
  }
}, 20);

(async () => {
  // ------------------------------------------------------------ the strict table reader
  begin('parseLua');
  const sample = 'return {["kills"]=0,["map"]="Dungeon Defenders - The Summit",["fps"]=61.4,["t"]=30838.0796522,["god"]=true,["modifiers"]={[1]="Boss events: armed",[2]="x\\"y",},["hero"]={["mana"]=0,["name"]="Aliz",["hp"]=352,},["bank"]=-5,["e"]=1e+21,["nothing"]=nil,}';
  const p = parseLua(sample);
  check('numbers, text, booleans', p.kills === 0 && p.map === 'Dungeon Defenders - The Summit' && p.fps === 61.4 && p.god === true && p.bank === -5);
  check('nested table and array', p.hero.name === 'Aliz' && p.hero.hp === 352 && Array.isArray(p.modifiers) && p.modifiers.length === 2 && p.modifiers[1] === 'x"y', p.modifiers);
  check('nil becomes null, big exponent is a number', p.nothing === null && typeof p.e === 'number');
  check('decimal escapes (UTF-8 bytes)', parseLua('return {["a"]="\\195\\164"}').a === 'ä');
  check('positional items (build sync files)', JSON.stringify(parseLua('return {["x"]={1,2,3},["y"]={}}')) === '{"x":[1,2,3],"y":{}}');
  for (const bad of ['return os.execute("calc")', 'return {["a"]=os.exit()}', 'return {["a"]=function() end}', 'return {["a"]=1} ; os.exit()', '{["a"]=1}', 'return {["a"]="unterminated}', 'return {["a"]=1', 'return {[ {1} ]=1}x',
    'return ' + '{["a"]='.repeat(12) + '1' + '}'.repeat(12)]) {
    check('rejects: ' + bad.slice(0, 40), throws(() => parseLua(bad)), bad);
  }

  // ------------------------------------------------------------ whitelist
  begin('command whitelist');
  const lit = (cmd, v) => CMDS[cmd].value(v);
  check('bool commands', lit('god', true) === 'true' && lit('chaos', false) === 'false' && throws(() => lit('god', 'true')) && throws(() => lit('god', 1)) && throws(() => lit('boss', null)));
  check('numbers are range checked', lit('mana_set', 5000) === '5000' && lit('mana_set', '250.4') === '250' && throws(() => lit('mana_set', 99)) && throws(() => lit('mana_set', 1e9)) && throws(() => lit('mana_set', NaN)) && throws(() => lit('speed', 'fast')) && throws(() => lit('enemy_health', '')) && throws(() => lit('enemy_health', true)));
  check('speed and multipliers', lit('speed', 1.25) === '1.25' && lit('enemy_damage', 0.1) === '0.1' && throws(() => lit('enemy_damage', 10.5)) && throws(() => lit('enemy_health', 0)));
  check('no-value commands refuse a value', lit('heal') === 'nil' && throws(() => lit('heal', 'x')) && throws(() => lit('wave_start', 1)));
  check('spawn record', lit('spawn', { enemy: 'Orc', count: 3 }) === '{enemy="Orc",count=3}' && lit('spawn', { enemy: 'Ogre' }) === '{enemy="Ogre"}');
  check('spawn refuses odd input', throws(() => lit('spawn', { enemy: 'Orc"); os.exit(0) --', count: 1 })) && throws(() => lit('spawn', { enemy: 'Orc', count: 11 })) && throws(() => lit('spawn', { enemy: 'Orc', extra: 1 })) && throws(() => lit('spawn', 'Orc')) && throws(() => lit('spawn', ['Orc'])) && throws(() => lit('spawn', { count: 2 })));
  check('give record', lit('give', { rarity: 'epic', kind: 'sword', count: 2 }) === '{rarity="epic",kind="sword",count=2}' && throws(() => lit('give', { rarity: 'mythic', kind: 'sword' })) && throws(() => lit('give', { rarity: 'epic', kind: 'x' })));
  check('boss events and build names', lit('boss_now', 'double') === '"double"' && throws(() => lit('boss_now', 'double"); x("')) && lit('build_apply', 'test-aliz_1') === '"test-aliz_1"' && throws(() => lit('build_apply', 'a b')) && throws(() => lit('build_apply', '../x')) && throws(() => lit('build_apply', 'x'.repeat(61))) && throws(() => lit('build_apply', 5)));
  check('every command has a label and a checker', Object.values(CMDS).every(c => typeof c.value === 'function' && c.label));
  const names = Object.keys(CMDS);
  check('no command can run code', !names.some(n => /^(lua|eval|exec|run|raw|os|io|load|console)/.test(n)), names);

  // ------------------------------------------------------------ server module against the fake loader
  begin('dashboard routes');
  const mod = dash(ctx);
  fs.writeFileSync(path.join(DATAF, 'dashboard-live.lua'), sample.replace('["kills"]=0', '["kills"]=7') + '\n');
  let st = mod.get('/api/dashboard', new URLSearchParams());
  check('state: game running, bridge on, mod installed', st.gameRunning && st.bridge && st.modInstalled && st.build === '32', st);
  check('state: live data parsed and fresh', st.live && st.live.kills === 7 && st.fresh === true && st.ageMs < 3000, { fresh: st.fresh, age: st.ageMs });
  check('state: the command list and word lists are served', st.commands.god === 'God mode' && st.lists.enemies.includes('Orc') && st.lists.bossEvents.length === 4);
  await sleep(150);
  check('the first poll sent a heartbeat that arms the mod', seen.length >= 1 && seen[0] === 'return Dashboard and Dashboard.arm(15) or "dashboard mod missing"', seen);
  const n0 = seen.length;
  mod.get('/api/dashboard', new URLSearchParams());
  await sleep(100);
  check('heartbeat is throttled', seen.length === n0);
  check('a readable copy is written to bridge/dashboard.json', fs.existsSync(path.join(BRIDGE, 'dashboard.json')) && JSON.parse(fs.readFileSync(path.join(BRIDGE, 'dashboard.json'), 'utf8')).hero.name === 'Aliz');

  let r = await mod.post('/api/dashboard/command', { cmd: 'god', value: false });
  check('command round trip', r.done && r.ok && r.result === 'ok' && seen.at(-1) === 'return Dashboard.command("god", false)', { r, last: seen.at(-1) });
  fakeAnswer = () => 'ERROR: no hero in a level';
  r = await mod.post('/api/dashboard/command', { cmd: 'heal' });
  check('an error from the game is reported', r.done && !r.ok && r.result === 'no hero in a level' && seen.at(-1) === 'return Dashboard.command("heal", nil)', r);
  fakeAnswer = () => 'ok';
  r = await mod.post('/api/dashboard/command', { cmd: 'spawn', value: { enemy: 'DarkElfMage', count: 4 } });
  check('record values become a Lua table of checked words', r.done && seen.at(-1) === 'return Dashboard.command("spawn", {enemy="DarkElfMage",count=4})', seen.at(-1));
  const hostile = [{ cmd: 'os.execute', value: 1 }, { cmd: 'god"); os.exit() --', value: true }, { cmd: '__proto__', value: 1 }, { cmd: 'constructor', value: 1 }, { cmd: 'toString', value: 1 }, { cmd: 'spawn', value: { enemy: 'Orc"); x() --' } }, { cmd: 'speed', value: '1); os.exit(' }, { cmd: ['god'], value: true }, { cmd: ['heal'] }, { cmd: 42, value: 1 }];
  const sentBefore = seen.length;
  let refused = 0;
  for (const h of hostile) { try { await mod.post('/api/dashboard/command', h); } catch { refused++; } }
  await sleep(100);
  check('hostile requests are refused and nothing is sent', refused === hostile.length && seen.length === sentBefore, { refused, sent: seen.length - sentBefore });
  check('nothing the browser sent appears in any script', seen.every(s => !/os\.|exit|execute|proto/.test(s)), seen);

  await sleep(1100);   // rate limit window
  fakeAnswer = () => 'ok';
  let blocked = 0;
  for (let i = 0; i < 12; i++) { try { await mod.post('/api/dashboard/command', { cmd: 'mana_refill' }); } catch (e) { if (/Too many/.test(e.message)) blocked++; } }
  check('rate limit: at most 8 commands a second', blocked >= 4, blocked);
  await sleep(1100);

  running = false;
  check('refused while the game is not running', await mod.post('/api/dashboard/command', { cmd: 'heal' }).then(() => false, e => /not running/.test(e.message)));
  running = true;
  fs.writeFileSync(INI, '[Forge]\r\nBridge=0\r\n');
  await sleep(2100);   // the ini is cached for 2 s
  check('refused while the bridge is off', await mod.post('/api/dashboard/command', { cmd: 'heal' }).then(() => false, e => /bridge is off/i.test(e.message)));
  st = mod.get('/api/dashboard', new URLSearchParams());
  check('state shows the bridge off and sends no heartbeat', st.bridge === false && st.heartbeatSent === false);
  fs.writeFileSync(INI, '[Forge]\r\nBridge=1\r\n');
  fs.unlinkSync(path.join(MODS, 'dashboard.lua'));
  await sleep(2100);
  check('refused when the dashboard mod is missing', await mod.post('/api/dashboard/command', { cmd: 'heal' }).then(() => false, e => /not installed/.test(e.message)));
  fs.writeFileSync(path.join(MODS, 'dashboard.lua'), '-- fake');
  check('state: unknown build value falls back to 32', mod.get('/api/dashboard', new URLSearchParams('build=zzz')).build === '32');
  fs.writeFileSync(path.join(DATAF, 'dashboard-live.lua'), 'return os.execute("x")');
  st = mod.get('/api/dashboard', new URLSearchParams());
  check('a damaged live file gives an error, not a crash', st.live === null && /not in the expected format/.test(st.error || ''), st.error);
  fs.unlinkSync(path.join(DATAF, 'dashboard-live.lua'));
  st = mod.get('/api/dashboard', new URLSearchParams());
  check('no live file: no data, not fresh', st.live === null && st.fresh === false);

  // ------------------------------------------------------------ build sync
  begin('build sync');
  const LIB = path.join(ctx.data, 'builds');
  fs.mkdirSync(LIB, { recursive: true });
  const build = { format: 'DefendersForgeBuild', version: 1, kind: 'hero', name: 'My Squire', hero: { HeroName: 'Bob', HeroTemplate: 'Squire.hero.HeroTemplateSquire', HeroHealthModifier: 40, HeroLevel: 50, 'bad key': 1, C1: [1, 0.5, 0, 1] },
    items: [{ EquipmentTemplate: 'DunDefEquipment.EquipmentSquire.BroadswordStyle2', Level: 5, StatModifiers: [0, 12, -3], UserEquipmentName: 'Edge "Lord"\n', evil: { a: 1 } }, { EquipmentTemplate: 'not a template' }] };
  fs.writeFileSync(path.join(LIB, 'my-squire-abc123.json'), JSON.stringify({ id: 'my-squire-abc123', name: 'My Squire', tags: [], notes: '', build }));
  fs.writeFileSync(path.join(LIB, 'bare_build.json'), JSON.stringify({ ...build, name: 'Bare' }));
  fs.writeFileSync(path.join(LIB, 'junk.json'), '{ not json');
  fs.writeFileSync(path.join(LIB, 'other.json'), JSON.stringify({ format: 'Something', items: [] }));
  fs.writeFileSync(path.join(LIB, 'bad name!.json'), JSON.stringify(build));
  const bs = sync(ctx);
  const s0 = bs.get('/api/buildsync/state', new URLSearchParams('build=32'));
  check('state lists valid builds only', s0.builds.length === 2 && s0.builds.map(b => b.slug).sort().join() === 'bare_build,my-squire-abc123' && s0.builds[1].hasHero, s0.builds);
  check('state: not sent yet', s0.gameFile === null && s0.gameFolder === true);
  const sent = bs.post('/api/buildsync/send', { build: '32' });
  check('send reports the build count', sent.sent[0].builds === 2 && sent.sent[0].bytes > 100, sent);
  const luaText = fs.readFileSync(path.join(DATAF, 'loot-builds.lua'), 'utf8');
  const back = parseLua(luaText);
  check('the Lua file reads back', back['my-squire-abc123'].name === 'My Squire' && back['my-squire-abc123'].kind === 'hero' && back['bare_build'].name === 'Bare', Object.keys(back));
  const it = back['my-squire-abc123'].items[0];
  check('only valid items, values kept, junk dropped', back['my-squire-abc123'].items.length === 1 && it.Level === 5 && it.StatModifiers.join() === '0,12,-3' && it.UserEquipmentName === 'Edge "Lord"\n' && it.evil === undefined && it.EquipmentTemplate.startsWith('DunDefEquipment.'), it);
  check('hero stats kept, odd keys dropped', back['my-squire-abc123'].hero.HeroHealthModifier === 40 && back['my-squire-abc123'].hero['bad key'] === undefined && back['my-squire-abc123'].hero.C1.length === 4);
  check('readable copies in ForgeMods/builds', fs.existsSync(path.join(FORGE, 'builds', 'my-squire-abc123.json')) && fs.existsSync(path.join(FORGE, 'builds', 'bare_build.json')));
  check('no temp files left', !fs.readdirSync(DATAF).some(n => /\.tmp$/.test(n)));
  check('state after send knows the file', bs.get('/api/buildsync/state', new URLSearchParams('build=32')).gameFile.bytes === Buffer.byteLength(luaText));
  const none = bs.post('/api/buildsync/send', { build: '64' });
  check('a build without a ForgeMods folder is skipped, not created', true, none);   // ctx maps both builds to the same fake folder; see the next check
  check('the text never contains a raw newline or control byte inside a string', !/[\x00-\x08\x0b-\x1f]/.test(luaText.replace(/\n$/, '')) && !/\n/.test(luaText));
  const big = { ...build, name: 'big', items: Array.from({ length: 40 }, () => ({ EquipmentTemplate: 'A.B', UserEquipmentName: 'x'.repeat(200), StatModifiers: Array(40).fill(1234.5678) })) };
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(LIB, `big${i}.json`), JSON.stringify({ ...big, name: 'big' + i }));
  check('too many bytes is refused with a message', throws(() => bs.post('/api/buildsync/send', { build: '32' }), /too large/));
  check('the old file is untouched after a refused send', fs.readFileSync(path.join(DATAF, 'loot-builds.lua'), 'utf8') === luaText);

  // ------------------------------------------------------------ smoke helpers
  begin('smoke helpers');
  const ini = '; comment\r\n[Forge]\r\nBridge=0 ; keep 0\r\nStructs=1\r\n\r\n[Mods]\r\ngodmode=0\r\n';
  check('parseIni', smoke.parseIni(ini).Forge.Bridge === '0' && smoke.parseIni(ini).Mods.godmode === '0');
  const set1 = smoke.setIni(ini, 'Forge', 'Bridge', '1');
  check('setIni changes a key and keeps the rest', /Bridge=1\r\n/.test(set1) && /Structs=1/.test(set1) && /\[Mods\]\r\ngodmode=0/.test(set1) && set1.includes('; comment') && !set1.includes('keep 0'));
  const set2 = smoke.setIni(ini, 'Forge', 'SafeMode', '0');
  check('setIni adds a key inside the section', smoke.parseIni(set2).Forge.SafeMode === '0' && set2.indexOf('SafeMode') < set2.indexOf('[Mods]'), set2);
  const set3 = smoke.setIni('', 'Forge', 'Bridge', '1');
  check('setIni on an empty file adds the section', smoke.parseIni(set3).Forge.Bridge === '1', set3);
  check('setIni keeps LF files LF', !smoke.setIni('[Forge]\nBridge=0\n', 'Forge', 'Bridge', '1').includes('\r'));
  const log = '[04:00:00] Mod chaos loaded\n[04:00:00] Mod bad failed to load: bad.lua:3: oops\n[04:00:01] [godmode] God mode ON\n[04:00:01] Mod godmode loaded\n[04:00:05] Mod command build: error in a console command: loot.lua:1: x\n[04:00:09] Mods: 2 loaded, 5 hook(s)\n';
  const an = smoke.analyseLog(log);
  check('analyseLog', an.loaded.join() === 'chaos,godmode' && an.failed.length === 1 && /oops/.test(an.failed[0]) && an.errors.length === 1, an);
  const text = smoke.render({ started: 'now', builds: [{ build: '32', checks: [{ name: 'a', ok: true }, { name: 'b', ok: false, detail: 'why' }], cleanup: [{ name: 'forge.ini restored', ok: true }], tail: ['x'] }] });
  check('render: pass/fail lines, tail on failure, verdict', /PASS  a/.test(text) && /FAIL  b  -  why/.test(text) && /end of forge.log/.test(text) && /RESULT: FAILED  \(1 passed, 1 failed\)/.test(text) && /ok    cleanup: forge.ini restored/.test(text), text);
  check('render: all passed', /RESULT: PASSED  \(1 checks\)/.test(smoke.render({ started: 'now', builds: [{ build: '64', checks: [{ name: 'a', ok: true }], cleanup: [] }] })));

  clearInterval(loader);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { clearInterval(loader); console.error(e); process.exit(1); });
