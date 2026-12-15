'use strict';
// Dev tools extension tests (server/ext/devtools.js), on a fake game tree. No game, no network, no package loading.
//   node tests/devtools-tests.js <empty work dir outside the game>
const fs = require('fs'), path = require('path'), os = require('os');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
const FORGE = path.join(work, 'Binaries', 'Win32', 'ForgeMods'), MODS = path.join(FORGE, 'mods'), DATA = path.join(work, 'data');
fs.mkdirSync(MODS, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
const INI = '; Forge settings\r\n[Forge]\r\nSkipLauncher=1\r\nBridge=0\r\n\r\n[Mods]\r\n';
fs.writeFileSync(path.join(FORGE, 'forge.ini'), INI);
fs.writeFileSync(path.join(work, 'Binaries', 'Win32', 'dinput8.dll'), Buffer.from('fake loader'));
const user = os.userInfo().username, home = os.homedir();
const LOG = ['[10:00:00] Forge loader started in ' + path.join(home, 'Game', 'DunDefGame.exe') + ' (pid 1), Lua 5.4.9',
  '[10:00:01] C++ exception thrown (3 parameters)', '[10:00:01] C++ exception thrown (3 parameters)', '[10:00:02] Mod godmode loaded',
  '[10:00:02] [godmode] God mode ON', '[10:00:03] Mod bad failed to load: boom', '[10:00:04] Mod hud: error in hook X', 'continuation of the error line',
  '[10:00:05] warning: slow thing for ' + user, '[10:00:06] Mods: 2 loaded, 1 hook(s), 0 command(s), 0 per-frame'].join('\n') + '\n';
fs.writeFileSync(path.join(FORGE, 'forge.log'), LOG);
fs.writeFileSync(path.join(MODS, 'godmode.lua'), '-- God mode. Version: 2.1\nforge.log("hi")\n');
const CRASH = `Forge crash report
==================
Time: 2026-12-15 03:00:00
Build: 32-bit loader
What happened: Unhandled exception

Exception: 0xc0000005 (access violation)
Address: 0x1234  (DunDefGame.exe+0x10)
It tried to read address 00000010  (a null object: something was missing)

Most likely cause
-----------------
Lua code from the mod "hud" was running (hook DunDefViewportClient.PostRender).
The last game function that mod called: Canvas.DrawTile on Canvas.
Try switching that mod off.

Last game script functions that ran (newest first)
---------------------------------------------------
  Canvas.DrawTile   (on a Canvas)
  Foo.Bar   (on a Foo)

The game's own error text
-------------------------
Something broke in ${home}

Mods installed
--------------
  hud.lua (100 bytes)

End of forge.log
----------------
[10:00:00] bye
`;
fs.writeFileSync(path.join(FORGE, 'crash-20261215-030000.txt'), CRASH);
fs.writeFileSync(path.join(FORGE, 'crash-20261215-020000.txt'), CRASH.replace('"hud"', '"other"'));
fs.writeFileSync(path.join(FORGE, 'notes.txt'), 'x');

let running = false;
const builds = require('../server/builds')(work, () => running);
const ctx = { game: work, data: DATA, root: path.resolve(__dirname, '..'), gameRunning: () => running, builds, mods: builds.mods, packs: builds.packs, saves: {}, pkg: {}, port: 0 };
const dt = require('../server/ext/devtools')(ctx);
const I = require('../server/ext/devtools').internals;
const get = (p, q = '') => dt.get('/api/devtools/' + p, new URLSearchParams(q));
const post = (p, b) => dt.post('/api/devtools/' + p, b);

let pass = 0, bad = 0;
const ok = (c, m) => { if (c) pass++; else { bad++; console.log('FAIL', m); } };
const rejects = async (f, re, m) => { try { await f(); bad++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { bad++; console.log('FAIL wrong error', m, '->', e.message); } } };
// crude Lua block balance check (no Lua interpreter on this machine): strings and comments are skipped
function balanced(src) {
  const s = src.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, ' ').replace(/--[^\n]*/g, ' ').replace(/"(?:\\.|[^"\\\n])*"/g, '""').replace(/'(?:\\.|[^'\\\n])*'/g, "''");
  let depth = 0, paren = 0, brace = 0;
  for (const m of s.matchAll(/\b(function|if|do|repeat|end|until)\b|[(){}]/g)) {
    const t = m[0];
    if (/^(function|if|do|repeat)$/.test(t)) depth++; else if (t === 'end' || t === 'until') depth--;
    else if (t === '(') paren++; else if (t === ')') paren--; else if (t === '{') brace++; else if (t === '}') brace--;
    if (depth < 0 || paren < 0 || brace < 0) return false;
  }
  return depth === 0 && paren === 0 && brace === 0;
}

(async () => {
  // ---- log parsing
  const r = I.parseLogText(LOG, { collapse: true, minLevel: 'debug', mod: '', search: '', limit: 100 });
  ok(r.total === 9 && r.rows.length === 9, 'collapse merges the two identical exception lines (' + r.total + ')');
  ok(r.rows.find(e => /C\+\+ exception/.test(e.text)).repeat === 2, 'repeat counter');
  ok(r.rows.find(e => /C\+\+ exception/.test(e.text)).level === 'debug', 'engine exception noise is debug');
  ok(r.rows.find(e => /failed to load/.test(e.text)).level === 'error' && r.rows.find(e => /^continuation/.test(e.text)).level === 'error', 'errors and continuation lines');
  ok(r.rows.find(e => /^warning/.test(e.text)).level === 'warn', 'warning level');
  ok(r.mods.includes('godmode') && r.mods.includes('hud'), 'mod tags found: ' + r.mods);
  ok(I.parseLogText(LOG, { collapse: false, minLevel: 'error', mod: '', search: '', limit: 100 }).rows.length === 3, 'error filter');
  ok(I.parseLogText(LOG, { collapse: false, minLevel: 'debug', mod: 'godmode', search: '', limit: 100 }).rows.length === 2, 'mod filter');
  ok(I.parseLogText(LOG, { collapse: false, minLevel: 'debug', mod: '', search: 'GOD MODE', limit: 100 }).rows.length === 1, 'search is case-insensitive');
  const lg = await get('log', 'level=info');
  ok(lg.exists && lg.rows.length > 0 && !lg.rows.some(e => e.level === 'debug'), 'log route');

  // ---- crashes
  const c = I.parseCrash(CRASH);
  ok(c.cause === 'mod' && c.blamed.mod === 'hud' && /PostRender/.test(c.blamed.what) && /DrawTile/.test(c.blamed.lastCall), 'crash blame');
  ok(c.exception.startsWith('0xc0000005') && c.lastFunctions.length === 2 && /null object/.test(c.access), 'crash fields');
  ok(c.mods.length === 1, 'crash mods');
  const list = (await get('crashes')).crashes;
  ok(list.length === 2 && list.every(x => /^crash-/.test(x.name)) && list[0].mod, 'crash list ignores other files');
  const one = await get('crash', 'name=crash-20261215-030000.txt');
  ok(one.parsed.blamed.mod === 'hud' && one.text.includes('Forge crash report'), 'crash detail');
  for (const bad of ['../forge.ini', 'crash-..\\x.txt', 'notes.txt', 'crash-1.txt/../../x', '']) await rejects(() => get('crash', 'name=' + encodeURIComponent(bad)), /crash report/i, 'bad crash name ' + bad);
  const ex = await get('crash/export', 'name=crash-20261215-030000.txt');
  ok(ex.__raw && !ex.body.includes(home) && ex.body.includes('%USERPROFILE%'), 'export scrubs home folder');
  running = true;
  await rejects(() => post('crash/delete', { name: 'crash-20261215-020000.txt' }), /Close Dungeon Defenders/, 'delete refused while running');
  running = false;
  await rejects(() => post('crash/delete', { name: '../x' }), /crash report/i, 'delete bad name');
  const del = await post('crash/delete', { name: 'crash-20261215-020000.txt' });
  ok(del.movedTo && fs.existsSync(path.join(FORGE, 'crash-removed')) && fs.readdirSync(FORGE).filter(n => /^crash-\d/.test(n)).length === 1, 'delete moves aside');

  // ---- settings
  let st = (await get('state')).settings;
  ok(st.log.lines === 300 && st.console.timeoutSec === 8 && st.bundle.keep === 20, 'defaults');
  st = (await post('settings', { section: 'log', values: { lines: 120, minLevel: 'warn' } })).settings;
  ok(st.log.lines === 120 && st.log.minLevel === 'warn' && JSON.parse(fs.readFileSync(path.join(DATA, 'devtools.json'), 'utf8')).settings.log.lines === 120, 'settings saved');
  await rejects(() => post('settings', { section: 'log', values: { lines: 5 } }), /whole number from 50/, 'range check');
  await rejects(() => post('settings', { section: 'log', values: { lines: 1.5 } }), /whole number/, 'int check');
  await rejects(() => post('settings', { section: 'log', values: { minLevel: 'loud' } }), /pick one of/, 'enum check');
  await rejects(() => post('settings', { section: 'log', values: { nope: 1 } }), /Unknown setting/, 'unknown key');
  await rejects(() => post('settings', { section: 'x', values: {} }), /Unknown settings section/, 'unknown section');
  await rejects(() => post('settings', { section: 'scaffold', values: { version: 'abc' } }), /expected form/, 'pattern check');
  st = (await post('settings/reset', { section: 'log' })).settings;
  ok(st.log.lines === 300, 'section reset');
  await post('settings', { section: 'scaffold', values: { author: 'Tester' } });
  fs.writeFileSync(path.join(DATA, 'devtools.json'), JSON.stringify({ settings: { log: { lines: 'many' } } }));
  // hand-edited bad file value falls back (the in-memory store is already loaded, so check via a fresh instance)
  const dt2 = require('../server/ext/devtools')(ctx);
  ok((await dt2.get('/api/devtools/state', new URLSearchParams())).settings.log.lines === 300, 'bad stored value falls back to default');
  ok((await get('state')).settings.scaffold.author === 'Tester', 'first instance unaffected');
  await post('settings', { section: 'scaffold', values: { author: '' } });

  // ---- scaffold templates
  const tpls = (await get('templates')).templates;
  ok(tpls.length === 6 && tpls.every(t => t.fields.every(f => f.key && f.label && f.help && f.default !== undefined)), 'six templates, every option has label, help, default');
  for (const t of tpls) {
    const g = await post('scaffold/preview', { template: t.id, options: {} });
    ok(balanced(g.source), t.id + ': blocks balanced');
    ok(/^-- .+\n/.test(g.source) && /Generated by Defender/.test(g.source) && !/\bos\.|\bio\.|\bloadfile|\bdofile|\brequire\b/.test(g.source), t.id + ': documented, no risky calls');
    const m = require('../server/mods').internals;
    ok(m.risky(g.source).length === 0, t.id + ': passes the mods risk check');
  }
  const gen = async (id, options) => (await post('scaffold/preview', { template: id, options })).source;
  let s = await gen('command', { action: 'say', message: 'He said "hi"\\n' });
  ok(s.includes('"He said \\"hi\\"\\\\n"') && balanced(s), 'strings are escaped');
  for (const a of ['mana', 'spawn', 'give']) ok(balanced(await gen('command', { action: a })), 'command ' + a);
  s = await gen('hook', { target: 'DunDefPlayer.TakeDamage', mode: 'set', argName: 'DamageAmount', argValue: 0, toggle: 'dmg' });
  ok(/forge\.hook\(TARGET/.test(s) && /call:set\("DamageAmount", 0\)/.test(s) && /forge\.command\("dmg"/.test(s), 'hook set');
  ok(/call:block\(\)/.test(await gen('hook', { mode: 'block' })), 'hook block');
  s = await gen('hook', { timing: 'after' }); ok(/forge\.after\(TARGET/.test(s), 'hook after');
  await rejects(() => gen('hook', { timing: 'after', mode: 'block' }), /before/, 'after+block refused');
  s = await gen('hud', { content: 'fps', color: '#ff0000', box: false, toggle: '' }); ok(/SetDrawColor", 255, 0, 0, 255/.test(s) && !/DrawTile/.test(s) && /forge\.tick/.test(s) && !/forge\.command/.test(s), 'hud fps, no box, no toggle');
  ok(/DrawTile/.test(await gen('hud', { box: true })), 'hud box');
  s = await gen('wave', { swapFrom: '' }); ok(!/WaveSpawnerCreateEnemy/.test(s), 'wave without swap');
  s = await gen('wave', { swapFrom: 'Kobold', swapTo: 'Ogre', healthMult: 3 }); ok(/WaveSpawnerCreateEnemy/.test(s) && /HEALTH, DAMAGE = 3, 1/.test(s), 'wave swap');
  s = await gen('settings', { settings: 'speed=2\non=false\nname=Bob "B"' }); ok(/speed = 2,/.test(s) && /on = false,/.test(s) && /name = "Bob \\"B\\"",/.test(s), 'settings defaults typed');
  await rejects(() => gen('settings', { settings: 'a=1\na=2' }), /twice/, 'duplicate setting');
  await rejects(() => gen('settings', { settings: 'end=1' }), /keyword/, 'keyword setting');
  await rejects(() => gen('settings', { settings: 'no equals' }), /name=default/, 'bad setting line');
  s = await gen('items', { items: 'a | A.B.C | My "A" | 10 | 5' }); ok(/a = \{/.test(s) && /My \\"A\\"/.test(s) && /WeaponDamageBonus = 10/.test(s), 'item pack');
  await rejects(() => gen('items', { items: 'a | bad path with spaces | n' }), /template path/, 'bad template path');
  await rejects(() => gen('items', { items: 'a | A.B | n | -4' }), /damage/, 'bad damage');
  await rejects(() => gen('items', { items: '' }), /at least one/, 'no items');
  await rejects(() => gen('command', { command: 'Bad Cmd' }), /expected form/, 'command name validated');
  await rejects(() => gen('command', { name: '../evil' }), /expected form/, 'path traversal in mod name');
  await rejects(() => gen('command', { name: 'con' }), /device name/, 'device name');
  await rejects(() => gen('hud', { x: 99999 }), /number from/, 'number range');
  await rejects(() => gen('hud', { color: 'red' }), /colour/, 'colour check');
  await rejects(() => gen('nope', {}), /Unknown template/, 'unknown template');
  await rejects(() => gen('command', { action: 'rm' }), /listed options/, 'select validated');
  s = await gen('command', { description: 'line1\nline2' }.description ? {} : {}); // sanity of default
  await rejects(() => gen('command', { description: 'a\nb' }), /one line/, 'multi-line description refused');
  await post('settings', { section: 'scaffold', values: { docs: 'short' } });
  ok(!/Reference: ModTool/.test(await gen('command', {})) && /Reference: ModTool/.test(await (async () => { await post('settings', { section: 'scaffold', values: { docs: 'full' } }); return gen('command', {}); })()), 'docs setting changes comments');

  // ---- scaffold create
  running = true;
  await rejects(() => post('scaffold/create', { template: 'command', options: { name: 'made' } }), /Close Dungeon Defenders/, 'create refused while running');
  running = false;
  const made = await post('scaffold/create', { template: 'command', options: { name: 'made', command: 'hi' } });
  ok(fs.existsSync(path.join(MODS, 'made.lua')) && made.size > 100, 'created');
  await rejects(() => post('scaffold/create', { template: 'command', options: { name: 'made' } }), /already exists/, 'no silent overwrite');
  try { await post('scaffold/create', { template: 'command', options: { name: 'made' } }); } catch (e) { ok(e.overridable === 'overwrite', 'overridable flag'); }
  const again = await post('scaffold/create', { template: 'command', options: { name: 'made', command: 'hi2' }, overwrite: true });
  ok(again.replaced && fs.existsSync(path.join(FORGE, 'mods-removed', again.replaced)), 'overwrite moves the old file away');
  ok(!fs.existsSync(path.join(work, 'made.lua')) && fs.readdirSync(MODS).every(n => !n.includes('..')), 'nothing outside the mods folder');

  // ---- console and bridge
  await rejects(() => post('console/run', { code: 'return 1' }), /switched off/, 'console off by default');
  await rejects(() => post('console/enable', { enabled: true }), /Confirm the warning/, 'needs acknowledgement');
  ok((await get('console')).enabled === false, 'off in state');
  ok((await post('console/enable', { enabled: true, acknowledged: true })).enabled === true, 'switched on');
  await rejects(() => post('console/run', { code: 'return 1' }), /game is not running/, 'needs a running game');
  running = true;
  await rejects(() => post('console/run', { code: 'return 1' }), /bridge is switched off/, 'needs Bridge=1');
  await rejects(() => post('console/bridge', { enabled: true }), /Close Dungeon Defenders/, 'bridge toggle refused while running');
  running = false;
  const br = await post('console/bridge', { enabled: true });
  ok(br.enabled === true && /Bridge=1/.test(fs.readFileSync(path.join(FORGE, 'forge.ini'), 'latin1')) && br.backup && fs.readFileSync(path.join(DATA, 'backup-forge-ini', br.backup), 'latin1') === INI, 'bridge enabled with a byte-exact backup');
  ok(fs.readFileSync(path.join(FORGE, 'forge.ini'), 'latin1') === INI.replace('Bridge=0', 'Bridge=1'), 'only the Bridge line changed');
  await post('settings', { section: 'console', values: { timeoutSec: 2 } });
  running = true;
  // a fake "game": answers bridge requests
  const bridge = path.join(FORGE, 'bridge'); let served = [];
  const timer = setInterval(() => { for (const n of fs.existsSync(bridge) ? fs.readdirSync(bridge) : []) if (/^dt-[a-f0-9]{12}\.lua$/.test(n) && !process.env.NOANSWER) {
    const code = fs.readFileSync(path.join(bridge, n), 'utf8'); served.push(code); fs.unlinkSync(path.join(bridge, n));
    fs.writeFileSync(path.join(bridge, n.replace(/\.lua$/, '.out')), /error/.test(code) ? 'ERROR: boom\n' : 'result:' + code.length + '\n'); } }, 40);
  let res = await post('console/run', { kind: 'lua', code: 'return 12345' });
  ok(res.done && res.output === 'result:12' && !res.error, 'lua run result: ' + JSON.stringify(res));
  res = await post('console/run', { kind: 'lua', code: 'error("x")' }); ok(res.done && res.error, 'error flagged');
  res = await post('console/run', { kind: 'command', code: 'maps "x"' });
  ok(res.done && served.at(-1) === 'return forge.call(forge.all("Console")[1], "ConsoleCommand", "maps \\"x\\"")', 'command wrapped and quoted: ' + served.at(-1));
  await rejects(() => post('console/run', { kind: 'command', code: 'a\nb' }), /one line/, 'multi-line command refused');
  await rejects(() => post('console/run', { code: 'x'.repeat(16001) }), /too long/, 'size limit');
  await rejects(() => post('console/run', { code: '   ' }), /Type something/, 'empty');
  ok(fs.readdirSync(bridge).every(n => !/\.(part|lua)$/.test(n)), 'no request files left behind');
  clearInterval(timer);
  res = await post('console/run', { code: 'return 1' }); // nobody answers
  ok(!res.done && res.cancelled && fs.readdirSync(bridge).filter(n => /\.lua$/.test(n)).length === 0, 'unanswered request is cancelled and removed');
  const h = (await get('console')).history; ok(h.length === 4 && h[0].ok === false || h.length >= 3, 'history kept (' + h.length + ')');
  await post('settings', { section: 'console', values: { historyMax: 10 } });
  await post('console/snippet', { name: 'one', kind: 'lua', code: 'return 1' });
  await post('console/snippet', { name: 'ONE', kind: 'command', code: 'maps' });
  let sn = (await get('console')).snippets; ok(sn.length === 1 && sn[0].kind === 'command', 'snippet upsert, case-insensitive name');
  await rejects(() => post('console/snippet', { name: '', code: 'x' }), /name/, 'snippet needs a name');
  sn = (await post('console/snippet/delete', { name: 'ONE' })).snippets; ok(sn.length === 0, 'snippet delete');
  ok((await post('console/history/clear', {})).history.length === 0, 'history clear');
  ok((await post('console/enable', { enabled: false })).enabled === false, 'switched off again');
  await rejects(() => post('console/run', { code: 'return 1' }), /switched off/, 'off again');
  // auto-off
  await post('settings', { section: 'console', values: { autoOffMinutes: 1 } });
  await post('console/enable', { enabled: true, acknowledged: true });
  const realNow = Date.now; Date.now = () => realNow() + 61000;
  ok((await get('console')).enabled === false, 'auto switch-off after the time limit');
  Date.now = realNow; running = false;

  // ---- bug report bundle
  const pv = await post('bundle/preview', {});
  const ids = pv.items.map(i => i.id);
  ok(['log', 'ini', 'mods', 'loader', 'system'].every(i => ids.includes(i)) && ids.some(i => i.startsWith('crash:')) && ids.includes('src:godmode'), 'preview lists everything: ' + ids);
  ok(pv.items.find(i => i.id === 'src:godmode').checked === false && pv.items.find(i => i.id === 'log').checked === true, 'sources unchecked by default');
  const logItem = pv.items.find(i => i.id === 'log');
  ok(!logItem.preview.includes(user) && !logItem.preview.includes(home) && /<name>/.test(logItem.preview) && logItem.scrubbed >= 2, 'log scrubbed (user ' + user + ')');
  ok(/godmode \| on \| loaded \| 2\.1/.test(pv.items.find(i => i.id === 'mods').preview), 'mod list has version and state: ' + pv.items.find(i => i.id === 'mods').preview.split('\n')[3]);
  ok(/sha1 [0-9a-f]{40}/.test(pv.items.find(i => i.id === 'loader').preview), 'loader build id');
  ok(/OS: /.test(pv.items.find(i => i.id === 'system').preview) && !new RegExp(os.hostname(), 'i').test(pv.items.find(i => i.id === 'system').preview), 'system info without host name');
  await post('settings', { section: 'bundle', values: { extraScrub: 'godmode' } });
  ok(!(await post('bundle/preview', {})).items.find(i => i.id === 'log').preview.includes('godmode'), 'extra scrub words');
  await post('settings', { section: 'bundle', values: { extraScrub: '' } });
  running = true; // allowed: the zip goes to data/, not the game folder
  const rep = await post('bundle/create', { ids: ['log', 'ini', 'mods', 'crash:crash-20261215-030000.txt'] });
  running = false;
  ok(/^bugreport-32-[\d-]+\.zip$/.test(rep.name) && fs.existsSync(path.join(DATA, 'bug-reports', rep.name)), 'zip written to data/bug-reports');
  const { zipRead } = require('../server/modpack').internals;
  const entries = zipRead(fs.readFileSync(path.join(DATA, 'bug-reports', rep.name)));
  ok(entries.map(e => e.name).sort().join() === 'README.txt,crash-20261215-030000.txt,forge.ini,forge.log,mods.txt', 'zip holds exactly what was ticked: ' + entries.map(e => e.name));
  ok(entries.every(e => !e.data.toString('utf8').includes(user) && !e.data.toString('utf8').includes(home)), 'no user name or home folder inside the zip');
  await rejects(() => post('bundle/create', { ids: [] }), /Tick at least one/, 'empty selection refused');
  await rejects(() => post('bundle/create', { ids: ['nonsense'] }), /Tick at least one/, 'unknown ids ignored');
  await rejects(() => post('bundle/create', { ids: [1] }), /Pick what/, 'bad ids');
  const reps = (await get('bundle/reports')).reports; ok(reps.length === 1, 'report list');
  const file = await get('bundle/file', 'name=' + rep.name); ok(file.__raw && file.type === 'application/zip' && file.body.length === rep.size, 'download');
  for (const bad of ['../data/devtools.json', 'bugreport-1.zip/..\\x', 'x.zip', '']) await rejects(() => get('bundle/file', 'name=' + encodeURIComponent(bad)), /bug report name/, 'bad report name ' + bad);
  await post('settings', { section: 'bundle', values: { keep: 1 } });
  await new Promise(r => setTimeout(r, 1100));
  await post('bundle/create', { ids: ['ini'] });
  ok((await get('bundle/reports')).reports.length === 1, 'keep limit prunes old reports');
  const only = (await get('bundle/reports')).reports[0].name;
  await post('bundle/delete', { name: only }); ok((await get('bundle/reports')).reports.length === 0, 'delete report');

  // ---- routing
  ok(await dt.get('/api/other', new URLSearchParams()) === undefined && await dt.post('/api/other', {}) === undefined, 'other routes pass through');
  ok(await dt.get('/api/devtools/nope', new URLSearchParams()) === undefined && await dt.post('/api/devtools/nope', {}) === undefined, 'unknown devtools routes pass through');
  await rejects(() => get('state', 'build=99'), /Unknown build/, 'bad build refused');

  console.log(`devtools tests: ${pass} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(1); });
