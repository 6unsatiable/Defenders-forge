'use strict';
/*
 * Tests for the Mods manager (server/mods.js + its routes) on a FAKE game tree.
 *
 *   node tests/mods-tests.js <work dir> [--game <real game dir>] [--port 8792] [--keep]
 *
 * The work dir gets Binaries/Win32/ForgeMods/{mods,forge.ini,forge.log} written by this script and a read-only
 * copy of the package and ini (the server needs them to start). Nothing in the real game folder is written.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game', '--port'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
const PORT = +(opt('--port') || 8792);
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/mods-tests.js <work dir> [--game dir] [--port n] [--keep]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) || WORK.toLowerCase() === REAL.toLowerCase()) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data');
const WIN32 = path.join(GAME, 'Binaries', 'Win32'), FORGE = path.join(WIN32, 'ForgeMods');
const MODS = path.join(FORGE, 'mods'), REMOVED = path.join(FORGE, 'mods-removed');
const INI = path.join(FORGE, 'forge.ini'), LOG = path.join(FORGE, 'forge.log'), LOADER = path.join(WIN32, 'dinput8.dll');

const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const sha = b => crypto.createHash('sha1').update(b).digest('hex');

// ---- fake tree ----
const INI_TEXT = '; Forge settings. Changes apply within 2 seconds.\r\n[Forge]\r\n; 1 = press Play\r\nSkipLauncher=1\r\nSkipIntro=1\r\nBridge=0\r\n\r\n; Switch single mods off with <modname>=0\r\n[Mods]\r\nglowunlock=0\r\nGodMode=1\r\n';
const LUA = {
  godmode: '-- God mode: heroes take no damage.\nforge.hook("DunDefPlayer.TakeDamage", function(call) call:set("DamageAmount", 0) end)\nforge.after("DunDefEnemy.Died", function(call) end)\n',
  glowunlock: '-- Glow unlock: lets hero colours go above 2.0\nforge.log("hi")\n',
  broken: '-- Broken on purpose\nlocal x = \n',
  fresh: '--[[ A mod the game has not seen ]]\nforge.hook("A.B", function() end)\n',
  nodesc: 'forge.log("no comment header")\n',
  later: '-- Edited after the log was written\n',
};
function buildTree() {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(MODS, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
  for (const [k, v] of Object.entries(LUA)) fs.writeFileSync(path.join(MODS, k + '.lua'), v);
  fs.writeFileSync(path.join(MODS, 'trace.lua.off'), '-- off file, not a mod\n');
  fs.writeFileSync(INI, INI_TEXT, 'latin1');
  const log = [];
  for (let i = 0; i < 400; i++) log.push(`[22:01:${String(i % 60).padStart(2, '0')}] C++ exception thrown (3 parameters, object 0180D6BC) from: DINPUT8.dll+0x170f`);
  log.push('[22:01:47] Forge loader started in D:\\x\\DunDefGame.exe (pid 13060), Lua 5.4.9',
    '[22:01:57] Mod glowunlock is switched off',
    '[22:01:57] [godmode] God mode ON',
    '[22:01:57] Mod godmode loaded',
    '[22:01:57] Mod broken failed to load: broken.lua:2: unexpected symbol near <eof>',
    '[22:01:57] Mod nodesc loaded',
    '[22:01:57] Mod later loaded',
    '[22:01:57] Mods: 2 loaded, 3 hook(s), 1 command(s), 0 per-frame',
    '[22:02:03] Mod godmode: error in hook DunDefPlayer.TakeDamage: boom');
  fs.writeFileSync(LOG, log.join('\r\n') + '\r\n');
  const old = new Date(Date.now() - 3600e3); // the log is older than 'later.lua' only
  fs.utimesSync(LOG, old, old);
  const older = new Date(Date.now() - 7200e3);
  for (const f of fs.readdirSync(MODS)) if (f !== 'later.lua') fs.utimesSync(path.join(MODS, f), older, older);
  // the server needs the package and ini to start (read-only copy from the real game)
  for (const rel of ['UDKGame/CookedPCConsole/Startup_INT.upk', 'UDKGame/Config/UDKDundef.ini']) {
    const dst = path.join(GAME, rel); fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(REAL, rel), dst);
  }
  fs.writeFileSync(path.join(WIN32, 'sentinel.txt'), 'outside');
}
// everything outside ForgeMods, to prove it never changes (the server's own bookkeeping aside)
function outside() {
  const out = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (f === FORGE) continue;
      if (e.isDirectory()) walk(f); else out[path.relative(GAME, f)] = sha(fs.readFileSync(f));
    }
  })(GAME);
  return out;
}

// ---- server ----
let server = null;
function start() {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DD_GAME: GAME, DD_DATA: DATA, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' };
    server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const on = d => { out += d; if (/Mod tool ready/.test(out)) resolve(); };
    server.stdout.on('data', on); server.stderr.on('data', on);
    server.on('exit', code => reject(new Error('server exited ' + code + '\n' + out)));
  });
}
const stop = () => new Promise(resolve => {
  if (!server || server.exitCode !== null) return resolve();
  server.removeAllListeners('exit'); server.on('exit', resolve); server.kill();
});
async function req(method, url, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${PORT}` + url, {
    method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const get = u => req('GET', u), post = (u, b) => req('POST', u, b);
const mod = (list, n) => list.mods.find(m => m.name === n);
const iniNow = () => fs.readFileSync(INI, 'latin1');
const modsDir = () => fs.readdirSync(MODS).sort();
const read = n => fs.readFileSync(path.join(MODS, n + '.lua'), 'utf8');
const all = async list => (await Promise.all(list)).every(Boolean);

process.exitCode = 3;
async function main() {
  console.log('Work dir:', WORK);
  buildTree();
  const before = outside();

  // ---- pure helpers ----
  begin('ini editing (unit)');
  const { iniSet, iniGet, risky, description, stripLua } = require('../server/mods').internals;
  check('enable keeps CRLF and every other line', iniSet(INI_TEXT, 'Mods', 'glowunlock', 1) === INI_TEXT.replace('glowunlock=0', 'glowunlock=1'));
  check('key match is case-insensitive', iniSet(INI_TEXT, 'Mods', 'godmode', 0) === INI_TEXT.replace('GodMode=1', 'GodMode=0'));
  check('new key appended inside [Mods] with CRLF', iniSet(INI_TEXT, 'Mods', 'x', 0) === INI_TEXT + 'x=0\r\n');
  check('new key in [Forge] goes after its last key', iniSet(INI_TEXT, 'Forge', 'Extra', 1).includes('Bridge=0\r\nExtra=1\r\n\r\n'));
  check('missing [Mods] section is created', iniSet('[Forge]\nBridge=0\n', 'Mods', 'a', 0) === '[Forge]\nBridge=0\n\n[Mods]\na=0\n');
  check('empty file gets a section', iniSet('', 'Mods', 'a', 0) === '[Mods]\r\na=0\r\n');
  check('no trailing newline handled (LF)', iniSet('[Mods]\na=1', 'Mods', 'b', 0) === '[Mods]\na=1\nb=0\n');
  check('same key in another section untouched', iniSet('[Forge]\na=1\n[Mods]\na=1\n', 'Mods', 'a', 0) === '[Forge]\na=1\n[Mods]\na=0\n');
  check('commented key is not a key', iniSet('[Mods]\n; a=1\n', 'Mods', 'a', 0) === '[Mods]\na=0\n; a=1\n');
  check('mixed endings keep their own', iniSet('[Mods]\r\na=1\nb=1\r\n', 'Mods', 'b', 0) === '[Mods]\r\na=1\nb=0\r\n');
  check('iniGet', iniGet(INI_TEXT, 'Mods', 'godmode') === 1 && iniGet(INI_TEXT, 'Mods', 'glowunlock') === 0 && iniGet(INI_TEXT, 'Mods', 'none') === undefined && iniGet(INI_TEXT, 'Nope', 'a') === undefined);
  const families = ['io.open("x")', 'os.execute("x")', 'loadfile("x")', 'dofile("x")', 'require("x")', 'require "x"', 'package.path = 1', 'debug.getinfo(1)', 'load("x")', 'loadstring("x")'];
  check('risky finds each family', families.every(s => risky('local a = ' + s).length === 1), families.filter(s => risky('local a = ' + s).length !== 1));
  const calm = '-- io.open\n--[[ os.execute ]] forge.log("io.open load(")\nlocal t = os.time() + os.clock() + forge.load(1) + x:load(2) + obj.package + myio.open';
  check('risky ignores comments, strings, fields and os.time', risky(calm).length === 0, risky(calm));
  check('description variants', description('-- A: b\ncode') === 'A: b' && description('--[[ Hello ]]\n') === 'Hello' && description('\n\n-- late\n') === 'late' && description('code\n-- x') === '' && description('--\n-- second\n') === 'second');
  check('stripLua keeps code', stripLua('a = 1 -- c\nb = "x" c = 2').includes('a = 1') && stripLua('a = 1 -- c\nb = "x" c = 2').includes('c = 2'));

  await start();

  // ---- pages and http basics ----
  begin('http');
  check('mods page and script served', (await get('/mods.html')).status === 200 && (await get('/mods-page.js')).status === 200);
  check('index and save pages link to Mods', /nav\.js/.test((await get('/')).data.toString()) && /nav\.js/.test((await get('/save.html')).data.toString()) && /'\/mods\.html'/.test((await get('/nav.js')).data.toString()));
  check('POST without JSON content type refused', (await req('POST', '/api/mods/toggle', 'x', { 'Content-Type': 'text/plain' })).status === 403);
  check('POST from foreign origin refused', (await req('POST', '/api/mods/install', {}, { origin: 'http://evil.example' })).status === 403);
  check('foreign Host refused', await new Promise(res => http.get({ host: '127.0.0.1', port: PORT, path: '/api/mods', headers: { host: 'evil.example:' + PORT } }, r => { r.resume(); res(r.statusCode === 403); }).on('error', () => res(false))));
  check('malformed JSON gives 400', (await req('POST', '/api/mods/toggle', '{nope')).status === 400);
  check('unknown mods route 404', (await get('/api/mods/nothing')).status === 404 && (await post('/api/mods/nothing', {})).status === 404);

  // ---- list ----
  begin('list');
  let r = await get('/api/mods'), L = r.data;
  check('200 and shape', r.status === 200 && Array.isArray(L.mods) && L.game && L.folder === MODS, L.folder);
  check('only .lua files listed', L.mods.map(m => m.name).join() === 'broken,fresh,glowunlock,godmode,later,nodesc', L.mods.map(m => m.name));
  const g = mod(L, 'godmode');
  check('godmode: description, size, loaded, enabled, hooks', g.description === 'God mode: heroes take no damage.' && g.size === LUA.godmode.length && g.status.state === 'loaded' && g.enabled && g.hooksInSource === 2, g);
  check('godmode: later log error shown as a problem', g.status.problems.length === 1 && /boom/.test(g.status.problems[0]), g.status);
  check('glowunlock: off in ini and "switched off" in the log, not stale', mod(L, 'glowunlock').enabled === false && mod(L, 'glowunlock').status.state === 'off' && !mod(L, 'glowunlock').status.stale);
  check('broken: failed with the loader message', mod(L, 'broken').status.state === 'failed' && /unexpected symbol/.test(mod(L, 'broken').status.error), mod(L, 'broken').status);
  check('fresh: not seen yet; block comment description', mod(L, 'fresh').status.state === 'unseen' && mod(L, 'fresh').description === 'A mod the game has not seen' && mod(L, 'fresh').enabled);
  check('nodesc: empty description', mod(L, 'nodesc').description === '');
  check('later: file newer than log -> waiting for reload', mod(L, 'later').status.stale === true);
  check('summary line parsed', L.summary && L.summary.loaded === 2 && L.summary.hooks === 3 && L.summary.commands === 1 && L.summary.perFrame === 0, L.summary);
  check('game: not running (test override), loader missing, last start, settings', L.game.running === false && L.game.loaderInstalled === false && L.game.lastStart.time === '22:01:47' &&
    L.game.settings.SkipLauncher === 1 && L.game.settings.SkipIntro === 1 && L.game.settings.Bridge === 0, L.game);
  fs.writeFileSync(LOADER, 'stub');
  check('game: loader detected once dinput8.dll exists', (await get('/api/mods')).data.game.loaderInstalled === true);
  fs.unlinkSync(LOADER);
  check('tree outside ForgeMods untouched by listing', JSON.stringify(outside()) === JSON.stringify(before));
  const base = outside();

  // ---- toggle ----
  begin('toggle');
  r = await post('/api/mods/toggle', { name: 'godmode', enabled: false });
  check('switch off ok', r.status === 200 && iniNow() === INI_TEXT.replace('GodMode=1', 'GodMode=0'), iniNow());
  L = (await get('/api/mods')).data;
  check('list shows it off and waiting for the game', mod(L, 'godmode').enabled === false && mod(L, 'godmode').status.stale === true);
  r = await post('/api/mods/toggle', { name: 'godmode', enabled: true });
  check('switch on restores the original bytes', r.status === 200 && iniNow() === INI_TEXT, iniNow());
  r = await post('/api/mods/toggle', { name: 'fresh', enabled: false });
  check('mod without a line gets one at the end of [Mods], CRLF kept', r.status === 200 && iniNow() === INI_TEXT + 'fresh=0\r\n', iniNow());
  await post('/api/mods/toggle', { name: 'fresh', enabled: true });
  check('and can be switched back on', iniNow() === INI_TEXT + 'fresh=1\r\n' && mod((await get('/api/mods')).data, 'fresh').enabled === true);
  fs.writeFileSync(INI, '[Forge]\nBridge=0\n');
  await post('/api/mods/toggle', { name: 'fresh', enabled: false });
  check('missing [Mods] section is added (LF file)', iniNow() === '[Forge]\nBridge=0\n\n[Mods]\nfresh=0\n', iniNow());
  fs.rmSync(INI);
  r = await post('/api/mods/toggle', { name: 'fresh', enabled: false });
  check('missing forge.ini is created', r.status === 200 && iniNow() === '[Mods]\r\nfresh=0\r\n', iniNow());
  fs.writeFileSync(INI, INI_TEXT, 'latin1');
  check('unknown mod refused', (await post('/api/mods/toggle', { name: 'nope', enabled: false })).status === 400);
  check('non-boolean refused', (await post('/api/mods/toggle', { name: 'godmode', enabled: 'no' })).status === 400);
  const evil = ['../x', '..\\x', 'a/b', 'a\\b', '..', '', 'x\0y', 'C:\\x', 'con', 'NUL.lua', 'a=b', 'a\nb'];
  check('traversal and odd names refused', await all(evil.map(async n => (await post('/api/mods/toggle', { name: n, enabled: false })).status === 400)));
  check('ini unchanged after refusals', iniNow() === INI_TEXT);
  fs.writeFileSync(INI, Buffer.from([0xff, 0xfe, 0x5b, 0, 0x4d, 0]));
  check('UTF-16 ini refused, not mangled', (await post('/api/mods/toggle', { name: 'godmode', enabled: false })).status === 400 && fs.readFileSync(INI).length === 6);
  fs.writeFileSync(INI, INI_TEXT, 'latin1');
  check('no .tmp left behind', !fs.readdirSync(FORGE).some(f => f.endsWith('.tmp')));

  begin('forge settings');
  r = await post('/api/mods/setting', { key: 'Bridge', value: 1 });
  check('Bridge on', r.status === 200 && iniNow() === INI_TEXT.replace('Bridge=0', 'Bridge=1') && (await get('/api/mods')).data.game.settings.Bridge === 1, iniNow());
  await post('/api/mods/setting', { key: 'SkipIntro', value: 0 });
  check('SkipIntro off, other lines intact', iniNow() === INI_TEXT.replace('Bridge=0', 'Bridge=1').replace('SkipIntro=1', 'SkipIntro=0'));
  fs.writeFileSync(INI, '[Mods]\r\na=1\r\n');
  await post('/api/mods/setting', { key: 'SkipLauncher', value: 0 });
  check('missing [Forge] section created', iniNow() === '[Mods]\r\na=1\r\n\r\n[Forge]\r\nSkipLauncher=0\r\n', iniNow());
  fs.writeFileSync(INI, INI_TEXT, 'latin1');
  check('unknown key / bad value refused', await all([['Evil', 1], ['Bridge', 2], ['__proto__', 1], ['toString', 1], ['Bridge', '1']].map(async ([key, value]) => (await post('/api/mods/setting', { key, value })).status === 400)));
  check('ini unchanged after refusals', iniNow() === INI_TEXT);

  // ---- install ----
  begin('install');
  const GOOD = '-- Hello: a new mod\nforge.log("hi")\n';
  r = await post('/api/mods/install', { name: 'hello', source: GOOD });
  check('installs', r.status === 200 && read('hello') === GOOD && r.data.size === GOOD.length, r.data);
  check('name with .lua suffix accepted', (await post('/api/mods/install', { name: 'hello2.lua', source: GOOD })).status === 200 && fs.existsSync(path.join(MODS, 'hello2.lua')));
  r = await post('/api/mods/install', { name: 'hello', source: GOOD + '-- v2\n' });
  check('overwrite refused without confirmation (overridable=overwrite)', r.status === 400 && r.data.overridable === 'overwrite' && read('hello') === GOOD, r.data);
  check('overwrite refusal is case-insensitive', (await post('/api/mods/install', { name: 'HELLO', source: 'x' })).data.overridable === 'overwrite');
  r = await post('/api/mods/install', { name: 'hello', source: GOOD + '-- v2\n', overwrite: true });
  const kept = fs.existsSync(REMOVED) ? fs.readdirSync(REMOVED) : [];
  check('confirmed overwrite replaces and keeps the old copy', r.status === 200 && read('hello').endsWith('-- v2\n') && r.data.replaced && kept.length === 1 &&
    /^hello\.\d{8}-\d{6}\.replaced\.lua$/.test(kept[0]) && fs.readFileSync(path.join(REMOVED, kept[0]), 'utf8') === GOOD, kept);
  const badNames = { dots: 'a.b', slash: 'a/b', backslash: 'a\\b', parent: '../evil', absolute: 'C:\\evil', space: 'a b', unicode: 'caf\u00e9', empty: '', reserved: 'COM1', long: 'a'.repeat(101), number: 5, stream: 'a:b' };
  for (const [label, name] of Object.entries(badNames)) check('bad name refused: ' + label, (await post('/api/mods/install', { name, source: GOOD })).status === 400);
  check('100 chars is the limit', (await post('/api/mods/install', { name: 'a'.repeat(100), source: GOOD })).status === 200);
  check('empty / missing / NUL source refused', (await post('/api/mods/install', { name: 'e1', source: '' })).status === 400 && (await post('/api/mods/install', { name: 'e2' })).status === 400 &&
    (await post('/api/mods/install', { name: 'e3', source: 'a\0b' })).status === 400 && !fs.existsSync(path.join(MODS, 'e1.lua')));
  const big = '-- big\n' + 'x'.repeat(200 * 1024 - 7);
  check('exactly 200 KB accepted', (await post('/api/mods/install', { name: 'edge', source: big })).status === 200 && fs.statSync(path.join(MODS, 'edge.lua')).size === 200 * 1024);
  check('200 KB + 1 refused', (await post('/api/mods/install', { name: 'toobig', source: big + 'x' })).status === 400 && !fs.existsSync(path.join(MODS, 'toobig.lua')));
  check('multi-byte size counted in bytes', (await post('/api/mods/install', { name: 'wide', source: '\u00e9'.repeat(110 * 1024) })).status === 400);
  for (const s of ['io.open("x")', 'os.execute("calc")', 'loadfile("x")', 'dofile("x")', 'require("x")', 'package.loadlib()', 'debug.sethook()', 'load("x")']) {
    r = await post('/api/mods/install', { name: 'risky', source: s });
    check('risky refused: ' + s, r.status === 400 && r.data.overridable === 'risk' && r.data.issues.length >= 1 && !fs.existsSync(path.join(MODS, 'risky.lua')), r.data);
  }
  r = await post('/api/mods/install', { name: 'risky', source: 'io.open("x")', acceptRisk: true });
  check('risky installs after the user accepts, with warnings echoed', r.status === 200 && r.data.warnings.length === 1 && fs.existsSync(path.join(MODS, 'risky.lua')));
  check('harmless mentions are not flagged', (await post('/api/mods/install', { name: 'calm', source: '-- uses io.open? no\nforge.log("os.execute and load(")\nlocal t = os.time()' })).status === 200);
  check('nothing escaped the mods folder', JSON.stringify(outside()) === JSON.stringify(base) && !fs.existsSync(path.join(FORGE, 'evil.lua')) && !fs.existsSync(path.join(WORK, 'evil.lua')) && !modsDir().some(f => f.endsWith('.tmp')));
  L = (await get('/api/mods')).data;
  check('installed mod appears as unseen with description; risky flagged', mod(L, 'hello').status.state === 'unseen' && mod(L, 'hello').description === 'Hello: a new mod' && mod(L, 'risky').risky.length === 1);

  // ---- source / save ----
  begin('source and save');
  r = await get('/api/mods/source?name=godmode');
  check('source returned', r.status === 200 && r.data.source === LUA.godmode && typeof r.data.modified === 'number', r.data);
  check('source of missing / traversal / none refused', (await get('/api/mods/source?name=nope')).status === 400 && (await get('/api/mods/source?name=..%2f..%2fforge.ini')).status === 400 &&
    (await get('/api/mods/source?name=..%5c..%5cforge.ini')).status === 400 && (await get('/api/mods/source')).status === 400);
  const mt = r.data.modified;
  r = await post('/api/mods/save', { name: 'godmode', source: LUA.godmode + '-- edit\n', expect: mt });
  check('save writes the text and returns new mtime', r.status === 200 && read('godmode') === LUA.godmode + '-- edit\n' && typeof r.data.modified === 'number', r.data);
  check('stale copy refused (overridable=changed), file untouched', (await post('/api/mods/save', { name: 'godmode', source: 'x', expect: mt - 5000 })).data.overridable === 'changed' && read('godmode') === LUA.godmode + '-- edit\n');
  check('force overrides', (await post('/api/mods/save', { name: 'godmode', source: '-- forced\n', expect: mt - 5000, force: true })).status === 200 && read('godmode') === '-- forced\n');
  check('save does not validate Lua', (await post('/api/mods/save', { name: 'godmode', source: 'this is not lua (((' })).status === 200);
  check('save warns about blocked calls but still writes', (await post('/api/mods/save', { name: 'godmode', source: 'io.open("x")' })).data.warnings.length === 1 && read('godmode') === 'io.open("x")');
  check('save refuses oversize, NUL, missing mod, bad name; creates nothing', (await post('/api/mods/save', { name: 'godmode', source: 'x'.repeat(200 * 1024 + 1) })).status === 400 &&
    (await post('/api/mods/save', { name: 'godmode', source: 'a\0' })).status === 400 && (await post('/api/mods/save', { name: 'nope', source: 'x' })).status === 400 &&
    (await post('/api/mods/save', { name: '../x', source: 'x' })).status === 400 && !fs.existsSync(path.join(MODS, 'nope.lua')));
  check('save keeps UTF-8 and leaves no tmp file', (await post('/api/mods/save', { name: 'godmode', source: '-- caf\u00e9 \u2713\n' })).status === 200 && read('godmode') === '-- caf\u00e9 \u2713\n' && !modsDir().some(f => f.endsWith('.tmp')));

  // ---- delete ----
  begin('delete');
  r = await post('/api/mods/delete', { name: 'hello2' });
  const moved = fs.readdirSync(REMOVED).filter(f => f.startsWith('hello2.'));
  check('moved to mods-removed with a timestamp, not deleted', r.status === 200 && !fs.existsSync(path.join(MODS, 'hello2.lua')) && moved.length === 1 && /^hello2\.\d{8}-\d{6}\.lua$/.test(moved[0]) &&
    fs.readFileSync(path.join(REMOVED, moved[0]), 'utf8') === GOOD, [r.data, moved]);
  await post('/api/mods/install', { name: 'hello2', source: GOOD });
  await post('/api/mods/delete', { name: 'hello2' });
  check('same name removed twice in one second keeps both', fs.readdirSync(REMOVED).filter(f => f.startsWith('hello2.')).length === 2);
  check('delete of missing / bad name refused', (await post('/api/mods/delete', { name: 'hello2' })).status === 400 && (await post('/api/mods/delete', { name: '../ForgeMods/forge' })).status === 400 && (await post('/api/mods/delete', {})).status === 400);
  check('forge.ini, forge.log and the other mods still there', fs.existsSync(INI) && fs.existsSync(LOG) && fs.existsSync(path.join(MODS, 'godmode.lua')) && fs.existsSync(path.join(MODS, 'trace.lua.off')));

  // ---- log ----
  begin('log');
  r = await get('/api/mods/log');
  check('default is the last 200 lines', r.status === 200 && r.data.lines.length === 200 && /boom/.test(r.data.lines.at(-1)) && r.data.total === 409, [r.data.lines.length, r.data.total]);
  check('lines param', (await get('/api/mods/log?lines=3')).data.lines.length === 3);
  check('lines clamped to 1000 (log has 409)', (await get('/api/mods/log?lines=999999')).data.lines.length === 409);
  r = await get('/api/mods/log?q=GODMODE');
  check('filter by mod name (case-insensitive)', r.data.lines.length === 3 && r.data.lines.every(l => /godmode/i.test(l)), r.data.lines);
  check('filter with no match', (await get('/api/mods/log?q=zzzz')).data.lines.length === 0);
  fs.appendFileSync(LOG, '[22:09:09] [live] appended line\r\n');
  check('log picks up new lines', /appended line/.test((await get('/api/mods/log?lines=1')).data.lines[0]));
  fs.rmSync(LOG);
  r = await get('/api/mods/log');
  check('missing log is an empty list, not an error', r.status === 200 && r.data.lines.length === 0);
  L = (await get('/api/mods')).data;
  check('list works without a log; everything unseen', L.game.logExists === false && L.game.lastStart === null && L.mods.every(m => m.status.state === 'unseen') && L.summary === null);

  begin('outside the folder');
  check('nothing outside ForgeMods changed', JSON.stringify(outside()) === JSON.stringify(base));
  check('server stayed up', (await get('/api/mods')).status === 200);

  // ---- 32-bit / 64-bit builds ----
  begin('builds: 64-bit manager and the build parameter');
  const WIN64 = path.join(GAME, 'Binaries', 'Win64'), FORGE64 = path.join(WIN64, 'ForgeMods'), MODS64 = path.join(FORGE64, 'mods'), INI64 = path.join(FORGE64, 'forge.ini');
  const tree = d => { const o = {}; (function walk(x) { if (!fs.existsSync(x)) return; for (const e of fs.readdirSync(x, { withFileTypes: true })) { const f = path.join(x, e.name); if (e.isDirectory()) walk(f); else o[path.relative(d, f)] = sha(fs.readFileSync(f)); } })(d); return o; };
  const names64 = () => fs.existsSync(MODS64) ? fs.readdirSync(MODS64).sort() : [];
  const state32 = () => JSON.stringify(tree(FORGE));
  r = await get('/api/mods?build=64');
  check('64-bit with no folder yet: empty list, build and folder reported, no loader', r.status === 200 && r.data.mods.length === 0 && r.data.build === '64' && r.data.game.build === '64' && r.data.folder === MODS64 && r.data.game.loaderInstalled === false, r.data.game);
  check('summary of both builds is always included', r.data.builds.length === 2 && r.data.builds[0].build === '32' && r.data.builds[0].mods > 0 && r.data.builds[1].mods === 0, r.data.builds);
  r = await get('/api/mods');
  check('default (no build) is still the 32-bit build', r.data.build === '32' && r.data.folder === MODS && r.data.game.build === '32');
  check('?build=32 is the same as the default', (await get('/api/mods?build=32')).data.folder === MODS);
  check('unknown build refused (query and body)', (await get('/api/mods?build=16')).status === 400 && (await post('/api/mods/install', { name: 'x', source: 'x', build: '16' })).status === 400 && (await get('/api/packs?build=abc')).status === 400);
  check('64-bit loader detected from Win64\\dinput8.dll only', (() => { fs.mkdirSync(WIN64, { recursive: true }); fs.writeFileSync(path.join(WIN64, 'dinput8.dll'), 'stub'); return true; })() &&
    (await get('/api/mods?build=64')).data.game.loaderInstalled === true && (await get('/api/mods')).data.game.loaderInstalled === false);
  fs.rmSync(path.join(WIN64, 'dinput8.dll'));

  const s32 = state32();
  r = await post('/api/mods/install', { name: 'only64', source: '-- only in 64\nforge.log("x")\n', build: '64' });
  check('install with build 64 goes to Win64 only', r.status === 200 && names64().join() === 'only64.lua' && state32() === s32, names64());
  r = await post('/api/mods/toggle', { name: 'only64', enabled: false, build: '64' });
  check('toggle writes the 64-bit forge.ini, never the 32-bit one', r.status === 200 && /only64=0/.test(fs.readFileSync(INI64, 'latin1')) && iniNow() === fs.readFileSync(INI, 'latin1') && !/only64/.test(iniNow()) && state32() === s32);
  r = await post('/api/mods/save', { name: 'only64', source: '-- only in 64 v2\n', build: '64' });
  check('save, source and delete honour the build', r.status === 200 && (await get('/api/mods/source?name=only64&build=64')).data.source === '-- only in 64 v2\n' && (await get('/api/mods/source?name=only64')).status === 400);
  fs.writeFileSync(path.join(FORGE64, 'forge.log'), '[10:00:00] Forge loader started in X (pid 1), Lua 5.4.9\r\n[10:00:01] Mod only64 loaded\r\n');
  check('log and status come from the 64-bit forge.log', (await get('/api/mods/log?build=64')).data.lines.length === 2 && mod((await get('/api/mods?build=64')).data, 'only64').status.state === 'loaded' && (await get('/api/mods/log?q=only64')).data.lines.length === 0);
  await post('/api/mods/toggle', { name: 'only64', enabled: true, build: '64' });

  begin('builds: copy a mod to the other build');
  const src32 = fs.readFileSync(path.join(MODS, 'godmode.lua'));
  r = await post('/api/mods/copy', { name: 'godmode', build: '32' });
  check('copy 32 -> 64: new file, same bytes, reported as copy', r.status === 200 && r.data.action === 'copy' && r.data.to === '64' && fs.readFileSync(path.join(MODS64, 'godmode.lua')).equals(src32), r.data);
  check('copy leaves the source build untouched and does not touch either forge.ini', state32() === s32 && !/godmode/i.test(fs.readFileSync(INI64, 'latin1')));
  r = await post('/api/mods/copy', { name: 'godmode', build: '32' });
  check('copying again with identical content is a no-op', r.status === 200 && r.data.action === 'same');
  fs.writeFileSync(path.join(MODS64, 'godmode.lua'), '-- edited in 64\n');
  r = await post('/api/mods/copy', { name: 'godmode', build: '32' });
  check('a different file in the target is not overwritten without asking', r.status === 400 && r.data.overridable === 'overwrite' && fs.readFileSync(path.join(MODS64, 'godmode.lua'), 'utf8') === '-- edited in 64\n');
  r = await post('/api/mods/copy', { name: 'godmode', build: '32', overwrite: true });
  check('with overwrite: the old file is moved to mods-removed (.replaced) first', r.status === 200 && r.data.action === 'update' && /^godmode\.\d{8}-\d{6}\.replaced\.lua$/.test(r.data.replaced) &&
    fs.readFileSync(path.join(FORGE64, 'mods-removed', r.data.replaced), 'utf8') === '-- edited in 64\n' && fs.readFileSync(path.join(MODS64, 'godmode.lua')).equals(src32), r.data);
  check('copy from 64 to 32 works the other way round', (await post('/api/mods/copy', { name: 'only64', build: '64' })).data.action === 'copy' && fs.existsSync(path.join(MODS, 'only64.lua')));
  fs.rmSync(path.join(MODS, 'only64.lua'));
  check('bad / missing names refused', (await post('/api/mods/copy', { name: '../x', build: '32' })).status === 400 && (await post('/api/mods/copy', { name: 'nope', build: '32' })).status === 400 && (await post('/api/mods/copy', { build: '32' })).status === 400);
  fs.writeFileSync(path.join(MODS, 'risky.lua'), '-- risky\nio.open("x")\n');
  r = await post('/api/mods/copy', { name: 'risky', build: '32' });
  check('a mod already in one build is copied even if it uses blocked features (it is not newly accepted from outside)', r.status === 200 && fs.existsSync(path.join(MODS64, 'risky.lua')), r.data);
  fs.writeFileSync(path.join(MODS, 'bytes.lua'), Buffer.from([0x2d, 0x2d, 0x20, 0xe9, 0xff, 0x0a])); // not valid UTF-8
  r = await post('/api/mods/copy', { name: 'bytes', build: '32' });
  check('bytes arrive exactly, even when they are not valid UTF-8', r.status === 200 && fs.readFileSync(path.join(MODS64, 'bytes.lua')).equals(fs.readFileSync(path.join(MODS, 'bytes.lua'))), r.data);

  begin('builds: sync all mods to the other build');
  const old = new Date(Date.now() - 86400e3), fresh = new Date();
  for (const n of ['s_new', 's_same', 's_upd', 's_tgtnewer']) fs.writeFileSync(path.join(MODS, n + '.lua'), `-- ${n} v32\n`);
  fs.writeFileSync(path.join(MODS64, 's_same.lua'), '-- s_same v32\n');
  fs.writeFileSync(path.join(MODS64, 's_upd.lua'), '-- s_upd old\n'); fs.utimesSync(path.join(MODS64, 's_upd.lua'), old, old);
  fs.writeFileSync(path.join(MODS64, 's_tgtnewer.lua'), '-- s_tgtnewer edited in 64\n'); fs.utimesSync(path.join(MODS, 's_tgtnewer.lua'), old, old); fs.utimesSync(path.join(MODS64, 's_tgtnewer.lua'), fresh, fresh);
  fs.writeFileSync(path.join(MODS64, 's_only64.lua'), '-- only here\n');
  fs.writeFileSync(path.join(MODS, 's_big.lua'), '-- ' + 'x'.repeat(250 * 1024) + '\n');
  const tree64 = tree(MODS64), s32b = state32();
  r = await post('/api/mods/sync', { build: '32', dryRun: true });
  check('dry run: reports the plan, writes nothing', r.status === 200 && r.data.dryRun && r.data.copied.includes('s_new') && r.data.updated.includes('s_upd') && r.data.same.includes('s_same') && r.data.skippedNewer.includes('s_tgtnewer') &&
    r.data.failed.some(f => f.name === 's_big') && JSON.stringify(tree(MODS64)) === JSON.stringify(tree64) && state32() === s32b, r.data);
  r = await post('/api/mods/sync', { build: '32' });
  check('sync 32 -> 64: copies missing, updates older, skips identical and newer, reports the too-big file', r.status === 200 && !r.data.dryRun && fs.existsSync(path.join(MODS64, 's_new.lua')) &&
    fs.readFileSync(path.join(MODS64, 's_upd.lua'), 'utf8') === '-- s_upd v32\n' && fs.readFileSync(path.join(MODS64, 's_tgtnewer.lua'), 'utf8') === '-- s_tgtnewer edited in 64\n' && !fs.existsSync(path.join(MODS64, 's_big.lua')), r.data);
  check('never deletes: the 64-only mod is still there; the replaced one is in mods-removed', fs.existsSync(path.join(MODS64, 's_only64.lua')) && fs.existsSync(path.join(MODS64, 'only64.lua')) && fs.readdirSync(path.join(FORGE64, 'mods-removed')).some(f => /^s_upd\..*\.replaced\.lua$/.test(f)));
  check('source build and both forge.ini files untouched by sync', state32() === s32b && !/s_new|s_upd/.test(fs.readFileSync(INI64, 'latin1')));
  r = await post('/api/mods/sync', { build: '32' });
  check('running it again: nothing left to copy', r.data.copied.length === 0 && r.data.updated.length === 0);
  r = await post('/api/mods/sync', { build: '64' });
  check('sync 64 -> 32 copies the 64-only mods back', r.status === 200 && r.data.to === '32' && fs.existsSync(path.join(MODS, 's_only64.lua')) && fs.existsSync(path.join(MODS, 'only64.lua')) && fs.readFileSync(path.join(MODS, 's_tgtnewer.lua'), 'utf8') === '-- s_tgtnewer edited in 64\n', r.data);
  fs.rmSync(path.join(MODS, 's_big.lua'));

  begin('builds: packages per build');
  const pk = (await post('/api/packs/export', { id: 'b-pack', name: 'B', version: '1.0', mods: ['only64'], build: '64' })).data;
  r = await post('/api/packs/install', { data: pk.data, build: '32', overwrite: true });
  check('package installs into the chosen build only; registry is per build', r.status === 200 && fs.existsSync(path.join(FORGE, 'packages.json')) && !fs.existsSync(path.join(FORGE64, 'packages.json')) &&
    (await get('/api/packs')).data.packages.some(p => p.id === 'b-pack') && (await get('/api/packs?build=64')).data.packages.length === 0, r.data);
  r = await post('/api/packs/install', { data: pk.data, build: '64', overwrite: true });
  check('and into 64-bit', r.status === 200 && fs.existsSync(path.join(FORGE64, 'packages.json')) && (await get('/api/packs?build=64')).data.packages[0].id === 'b-pack', r.data);
  check('uninstall honours the build', (await post('/api/packs/uninstall', { id: 'b-pack', build: '64' })).status === 200 && (await get('/api/packs?build=64')).data.packages.length === 0 && (await get('/api/packs')).data.packages.length === 1);
  check('nothing outside the two ForgeMods folders changed', (() => { const now = outside(); const keys = Object.keys(now).filter(k => !k.startsWith('Binaries\\Win64\\ForgeMods')); return keys.every(k => now[k] === base[k]) && Object.keys(base).every(k => k in now); })());
}

main().catch(e => { check('test run finished', false, e.stack); }).finally(async () => {
  await stop();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(failed.map(f => ` - ${f.section} / ${f.name}`).join('\n'));
  if (!args.includes('--keep')) fs.rmSync(path.join(WORK, 'game', 'UDKGame'), { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
});
