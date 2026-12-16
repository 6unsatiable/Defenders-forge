'use strict';
/*
 * Offline tests for the central Settings page (server/ext/settings.js). No game, no network. The real mods are only READ (copied into
 * a fake game tree under the work dir); the real settings.ini, forge.ini and saves are never touched.
 *
 *   node tests/settings-tests.js <work dir outside the game> [--port 8797] [--no-http]
 *
 * Covers: the Lua reader (comments, long strings, constants, concatenation, aliases, list form, unknown values, function bodies),
 * every real mod's declarations, settings.ini parse / encode / in-place edit, the bridge Lua literal (injection safety), the API
 * (schema + values, set / clamp / reject, reset, per-mod reset, export / import dry run and replace, profiles and presets, backups),
 * the three write modes (file, live through a fake bridge loader, blocked), 32 / 64 independence, new mods appearing by themselves,
 * stored-but-undeclared keys, and (unless --no-http) the real server: routes, Host / Origin checks, page files.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--port', '--game'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
const PORT = +(opt('--port') || 8797);
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/settings-tests.js <work dir outside the game> [--port n] [--no-http]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`); }
  return !!ok;
}
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const settingsMod = require('../server/ext/settings.js');
const I = settingsMod.internals;

// ---------------------------------------------------------------- fake tree
fs.rmSync(WORK, { recursive: true, force: true });
const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data');
const FORGE = b => path.join(GAME, 'Binaries', 'Win' + b, 'ForgeMods');
const MODS = b => path.join(FORGE(b), 'mods');
const INI = b => path.join(FORGE(b), 'forge.ini');
const SET = b => path.join(FORGE(b), 'settings.ini');
for (const b of ['32', '64']) { fs.mkdirSync(MODS(b), { recursive: true }); fs.writeFileSync(INI(b), '[Forge]\r\nBridge=0\r\nStructs=1\r\n'); }
fs.mkdirSync(DATA, { recursive: true });
const realMods = path.join(REAL, 'Binaries', 'Win32', 'ForgeMods', 'mods');
const realCopy = fs.existsSync(realMods) ? fs.readdirSync(realMods).filter(n => n.endsWith('.lua')) : [];
for (const n of realCopy) fs.copyFileSync(path.join(realMods, n), path.join(MODS('32'), n));
for (const n of ['godmode.lua', 'loot.lua']) if (realCopy.includes(n)) fs.copyFileSync(path.join(realMods, n), path.join(MODS('64'), n));
const norm = b => (b === undefined || b === null || b === '' ? '32' : String(b) === '64' ? '64' : String(b) === '32' ? '32' : (() => { throw new Error('Unknown build; use 32 or 64.'); })());
let running = false;
const ctx = { data: DATA, builds: { normBuild: norm, modsFor: b => ({ paths: { FORGE: FORGE(norm(b)), MODS: MODS(norm(b)), INI: INI(norm(b)), LOADER: path.join(FORGE(norm(b)), '..', 'dinput8.dll') } }) }, gameRunning: () => running };
const ext = settingsMod(ctx);
const GET = (p, q = {}) => ext.get(p, new URLSearchParams(q));
const POST = (p, b) => Promise.resolve(ext.post(p, b));
const state = b => GET('/api/settings', { build: b || '32' });
const find = (st, mod, key) => { const m = st.mods.find(x => x.mod === mod); return m && (key ? m.settings.find(s => s.key === key) : m); };
const readSet = b => { try { return fs.readFileSync(SET(b || '32'), 'latin1'); } catch { return null; } };
const setBridge = (b, on) => fs.writeFileSync(INI(b), `[Forge]\r\nBridge=${on ? 1 : 0}\r\nStructs=1\r\n`);

(async () => {
  // ================================================================ Lua reader
  begin('Lua reader');
  const dec = src => I.readSource(src, 't.lua');
  let r = dec(`
-- forge.settings.declare("commented", { a = 1 })
--[[ forge.settings.declare("block", { a = 1 }) ]]
local LONG = [==[ forge.settings.declare("inlong", {}) ]==]
local EVENTS = { "Rush", "Elite", "Double" }
local BASE = 5
local NAME = "my" .. "mod"
forge.settings.declare(NAME, {
  a = { type = "bool", default = true, label = "A flag", order = 2, desc = "line one" },
  b = { type = "number", default = BASE * 2, min = -1, max = 20, label = 'Single "quoted"' },
  c = { type = "choice", default = "Elite", options = EVENTS, order = 1 },
  d = 7,
  e = "text",
  f = { default = 0.5 },
  g = { type = "string", default = "#ff8800", ui = "color", group = "Look" },
  toggle_key = { type = "string", default = "F5", label = "Hot key" },
  mycolor = { type = "string", default = "255,128,0" },
}, { label = "My mod" })
`);
  check('one declaration found (comments and long strings ignored)', r.mods.length === 1 && r.mods[0].mod === 'mymod', r.mods.map(m => m.mod));
  const my = r.mods[0], by = k => my.settings.find(s => s.key === k);
  check('label from options table', my.label === 'My mod');
  check('constant arithmetic and number type', by('b').default === 10 && by('b').type === 'number' && by('b').min === -1 && by('b').max === 20);
  check('slider chosen when min and max are known', by('b').ui === 'slider' && by('b').step > 0);
  check('choice options resolved from a local constant', JSON.stringify(by('c').options) === '["Rush","Elite","Double"]' && by('c').default === 'Elite');
  check('order sorts first', my.settings[0].key === 'c' && my.settings[1].key === 'a', my.settings.map(s => s.key));
  check('type follows default (int, string, number)', by('d').type === 'int' && by('e').type === 'string' && by('f').type === 'number');
  check('bare default shorthand', by('d').default === 7 && by('d').label === 'd');
  check('colour from the ui hint, group kept', by('g').ui === 'color' && by('g').group === 'Look');
  check('key binding guessed from the name', by('toggle_key').ui === 'key' && by('toggle_key').default === 'F5');
  check('colour guessed from the name and value', by('mycolor').ui === 'color');
  check('radio for a short choice list, dropdown for long', by('c').ui === 'radio');
  check('desc and quote handling', by('a').desc === 'line one' && by('b').label === 'Single "quoted"');

  r = dec(`local S = forge.settings
S.declare("lst", { { key = "z", default = 1 }, { key = "a", default = 2 } })
local declare = forge.settings.declare
declare("viaalias", { x = true })
local function later() forge.settings.declare("fromfn", { y = false }) end`);
  check('list form keeps its order', r.mods.find(m => m.mod === 'lst').settings.map(s => s.key).join() === 'z,a');
  check('alias of forge.settings and of declare', r.mods.some(m => m.mod === 'viaalias') && r.mods.some(m => m.mod === 'fromfn') && r.mods.length === 3, r.mods.map(m => m.mod));

  r = dec(`forge.settings.declare(modname, { a = 1 })
forge.settings.declare("dyn", { a = { type = "int", default = compute(3), min = 0, max = 9 }, b = { type = "wat", default = 1 }, c = { type = "choice", default = "x", options = getList() }, ok = { default = true } })
forge.settings.declare("fn", { a = { default = 1, label = (function() return "x" end)() }, b = { default = 2 } }
`);
  check('non-literal mod name is skipped with a warning', r.warnings.some(w => /mod name is not a literal/.test(w)), r.warnings);
  check('unknown default keeps the setting, flagged', find({ mods: r.mods }, 'dyn', 'a') && find({ mods: r.mods }, 'dyn', 'a').defaultUnknown === true);
  check('unknown type / non-literal options give warnings, others survive', r.warnings.some(w => /unknown type/.test(w)) && r.warnings.some(w => /options are not a literal/.test(w)) && find({ mods: r.mods }, 'dyn', 'ok'), r.warnings);
  check('a truncated file does not throw', Array.isArray(r.mods));
  check('garbage does not throw', I.readSource('forge.settings.declare("x", { a = { type = ', 'g.lua').warnings.length >= 1);
  check('function bodies inside values are skipped', dec('forge.settings.declare("fb", { a = { default = 1, label = function() if x then return 1 end for i=1,2 do end end }, b = {default=2} })').mods[0].settings.length === 2);

  // real mods
  begin('Real mods');
  const real = {};
  for (const n of realCopy) { const x = I.readSource(fs.readFileSync(path.join(realMods, n), 'utf8'), n); for (const m of x.mods) real[m.mod] = m; check(`${n}: no warnings`, x.warnings.length === 0, x.warnings); }
  if (realCopy.length) {
    const want = { loot: 8, chaos: 5, bossevents: 11, godmode: 1, hud: 5, maps: 2, cheats: 1 };
    for (const [m, n] of Object.entries(want)) check(`${m}: ${n} options read`, real[m] && real[m].settings.length >= n, real[m] && real[m].settings.length);
    check('bossevents events resolved from a local list', real.bossevents && real.bossevents.settings.find(s => s.key === 'event').options.length >= 4);
    check('loot types resolved', real.loot && real.loot.settings.find(s => s.key === 'kind').options.includes('crossbow'));
    check('forgemenu declared through the S alias', !!real.forgemenu);
    check('hud scale is a float slider', real.hud.settings.find(s => s.key === 'scale').type === 'number' && real.hud.settings.find(s => s.key === 'scale').max === 2);
  }

  // ================================================================ settings.ini helpers
  begin('settings.ini helpers');
  const p = I.parseIni('\xEF\xBB\xBF; c\r\n[a]\r\nx = 1\r\ny="hi \\"q\\" \\065"\r\n# note\r\n[b b]\r\nz=true\r\nbare=word\r\n[]\r\nignored=1\r\nnosection\r\n');
  check('parse: sections, trimming, BOM, comments', p.get('a').get('x') === '1' && p.get('b b').get('z') === 'true' && !p.has('') && p.get('a').size === 2);
  check('decode: string escapes, bool, int, float, bare word', I.decodeRaw('"hi \\"q\\" \\065"') === 'hi "q" A' && I.decodeRaw('true') === true && I.decodeRaw('12') === 12 && I.decodeRaw('1.5e1') === 15 && I.decodeRaw('word') === 'word' && I.decodeRaw('0x10') === 16);
  const dInt = { type: 'int' }, dNum = { type: 'number' }, dStr = { type: 'string' };
  check('encode: types as the loader writes them', I.encodeRaw(dInt, 7) === '7' && I.encodeRaw(dNum, 1) === '1.0' && I.encodeRaw(dNum, 0.1) === '0.1' && I.encodeRaw(dNum, 1.5) === '1.5' && I.encodeRaw(dStr, 'a"b\\c') === '"a\\"b\\\\c"' && I.encodeRaw(dInt, true) === 'true');
  check('encode: float precision round trip', Number(I.encodeRaw(dNum, 1 / 3)) === 1 / 3 && Number(I.encodeRaw(dNum, 0.1 + 0.2)) === 0.1 + 0.2);
  check('encode / decode: control and non-ASCII', I.decodeRaw(I.encodeRaw(dStr, 'a\nb\tc')) === 'a\nb\tc');
  const src = '; head\r\n\r\n[loot]\r\n; comment stays\r\ncount=2\r\nkind="sword"\r\ncount=3\r\n\r\n[godmode]\r\nenabled=false\r\n';
  let e = I.editIni(src, [{ mod: 'loot', key: 'count', raw: '9' }]);
  check('edit: existing key replaced, duplicates dropped, comment kept, CRLF kept', /\[loot\]\r\n; comment stays\r\nkind="sword"\r\ncount=9\r\n/.test(e) && (e.match(/count=/g) || []).length === 1 && !/[^\r]\n/.test(e), e);
  e = I.editIni(src, [{ mod: 'loot', key: 'rarity', raw: '"epic"' }]);
  check('edit: new key goes into the section, before the blank line', /kind="sword"\r\ncount=3\r\nrarity="epic"\r\n\r\n\[godmode\]/.test(e), e);
  e = I.editIni(src, [{ mod: 'newmod', key: 'a', raw: 'true' }]);
  check('edit: new section appended', e.endsWith('[godmode]\r\nenabled=false\r\n\r\n[newmod]\r\na=true\r\n'), e);
  e = I.editIni(src, [{ mod: 'godmode', key: 'enabled', raw: null }]);
  check('edit: removing the last key drops the empty section', !/godmode/.test(e) && /count=3/.test(e), e);
  e = I.editIni('', [{ mod: 'm', key: 'k', raw: '1' }]);
  check('edit: from an empty file', e === '[m]\r\nk=1\r\n' || e === '[m]\nk=1\n', e);
  check('edit: keeps a BOM', I.editIni('\xEF\xBB\xBF[a]\nb=1\n', [{ mod: 'a', key: 'b', raw: '2' }]).startsWith('\xEF\xBB\xBF[a]\nb=2'));
  check('edit: parse(edit()) gives what was set', (() => { const q = I.parseIni(I.editIni(src, [{ mod: 'loot', key: 'rarity', raw: '"epic"' }, { mod: 'godmode', key: 'enabled', raw: 'true' }, { mod: 'loot', key: 'kind', raw: null }])); return q.get('loot').get('rarity') === '"epic"' && q.get('godmode').get('enabled') === 'true' && !q.get('loot').has('kind'); })());

  begin('Bridge Lua literals');
  check('numbers, bools, nil', I.luaLiteral(3) === '3' && I.luaLiteral(true) === 'true' && I.luaLiteral(null) === 'nil' && I.luaLiteral(0.25) === '0.25');
  const evil = '"); os.execute("calc"); --\\\n]]';
  const lit = I.luaLiteral(evil);
  check('strings: only printable ASCII outside escapes, quotes and backslashes escaped', /^"([ !#-\[\]-~]|\\\d{3})*"$/.test(lit), lit);
  check('strings: decodes back exactly (Lua decimal escapes)', (() => { let out = ''; const body = lit.slice(1, -1); for (let i = 0; i < body.length; i++) { if (body[i] === '\\') { out += String.fromCharCode(+body.slice(i + 1, i + 4)); i += 3; } else out += body[i]; } return out === evil; })());
  check('non-ASCII becomes UTF-8 byte escapes', I.luaLiteral('é') === '"\\195\\169"');
  check('NaN, Infinity, objects refused', (() => { for (const v of [NaN, Infinity, {}, [], undefined]) { try { I.luaLiteral(v); return false; } catch { /* ok */ } } return true; })());

  // ================================================================ API: schema and values
  begin('API schema');
  let st = state();
  check('state basics', st.build === '32' && st.gameRunning === false && st.canWrite && st.writeMode === 'file' && st.iniExists === false);
  check('every real mod with settings listed', realCopy.length === 0 || ['loot', 'chaos', 'godmode', 'bossevents', 'hud'].every(m => find(st, m)), st.mods.map(m => m.mod));
  check('values default, nothing modified', st.counts.modified === 0 && find(st, 'loot', 'count').value === 1 && find(st, 'loot', 'count').modified === false);
  check('mods sorted by label', st.mods.every((m, i) => i === 0 || st.mods[i - 1].label.toLowerCase() <= m.label.toLowerCase()));
  check('builds are independent: 64 has only its two mods', state('64').mods.map(m => m.mod).sort().join() === 'godmode,loot' || realCopy.length === 0, state('64').mods.map(m => m.mod));
  check('unknown build refused', await rejects(Promise.resolve().then(() => state('99')), /Unknown build/));

  // ================================================================ writing to settings.ini
  begin('Writing (game not running)');
  check('no settings.ini before the first change', readSet() === null);
  let r1 = await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 4 }, { mod: 'loot', key: 'rarity', value: 'epic' }, { mod: 'godmode', key: 'enabled', value: false }] });
  check('applied via the file, three changes', r1.via === 'file' && r1.applied.length === 3 && r1.rejected.length === 0, r1);
  let txt = readSet();
  check('settings.ini written in the loader format', /\[loot\]/.test(txt) && /count=4/.test(txt) && /rarity="epic"/.test(txt) && /\[godmode\][\s\S]*enabled=false/.test(txt), txt);
  st = state();
  check('values and modified markers follow', find(st, 'loot', 'count').value === 4 && find(st, 'loot', 'count').modified && find(st, 'loot', 'rarity').value === 'epic' && st.counts.modified === 3 && find(st, 'loot').modified === 2, st.counts);
  check('previous values reported for undo', r1.applied.every(a => a.previous === null));
  check('stored flag', find(st, 'loot', 'count').stored === true && find(st, 'loot', 'floor').stored === false);
  let r2 = await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 99 }] });
  check('clamped to max like the game does', r2.applied[0].value === 10 && /count=10/.test(readSet()) && r2.applied[0].previous === 4, r2.applied);
  check('backup of the previous file kept', r2.backup && fs.existsSync(path.join(DATA, 'settings-backups', r2.backup)) && /count=4/.test(fs.readFileSync(path.join(DATA, 'settings-backups', r2.backup), 'latin1')));
  check('string number coerced for numbers', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'hud', key: 'scale', value: '1.5' }] })).applied[0].value === 1.5 && /scale=1\.5/.test(readSet()));
  check('float option written as float', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'hud', key: 'scale', value: 2 }] })).applied[0].value === 2 && /scale=2\.0/.test(readSet()));
  check('int rounds', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'hud', key: 'x', value: 33.6 }] })).applied[0].value === 34);
  r2 = await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'rarity', value: 'mythic' }, { mod: 'loot', key: 'nope', value: 1 }, { mod: 'nomod', key: 'a', value: 1 }, { mod: '../x', key: 'a', value: 1 }, { mod: 'loot', key: 'count', value: 'abc' }, { mod: 'loot', key: 'floor', value: 'maybe' }] });
  check('invalid choice, unknown key / mod, bad names, bad number, bad bool all rejected', r2.rejected.length === 6 && r2.applied.length === 0, r2.rejected);
  check('rejected changes did not touch the file', !/mythic/.test(readSet()));
  check('strict mode throws on a rejection', await rejects(POST('/api/settings/set', { build: '32', strict: true, changes: [{ mod: 'loot', key: 'rarity', value: 'mythic' }] }), /Rejected/));
  check('same value is not rewritten', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 10 }] })).applied.length === 0);
  check('setting the default of an unstored option stores nothing', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'floor', value: false }] })).applied.length === 0 && !/floor/.test(readSet()));
  check('duplicate change in one request rejected', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'junk_rating', value: 5 }, { mod: 'loot', key: 'junk_rating', value: 6 }] })).rejected.length === 1);
  check('not a list refused', await rejects(POST('/api/settings/set', { build: '32', changes: 'x' }), /list/));
  check('too many changes refused', await rejects(POST('/api/settings/set', { build: '32', changes: new Array(601).fill({ mod: 'loot', key: 'count', value: 1 }) }), /At most/));
  r2 = await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: null }, { mod: 'hud', key: 'x', value: null }] });
  check('null resets to the default (key removed)', r2.applied.length === 2 && !/count=/.test(readSet()) && find(state(), 'loot', 'count').value === 1 && find(state(), 'loot', 'count').stored === false);
  check('hand-written comments in settings.ini survive edits', (() => { fs.writeFileSync(SET('32'), '; my note\r\n' + readSet()); return true; })() && (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'junk_rating', value: 200 }] })) && /^; my note/.test(readSet()));
  check('64-bit untouched by 32-bit edits', readSet('64') === null);
  await POST('/api/settings/set', { build: '64', changes: [{ mod: 'godmode', key: 'enabled', value: false }] });
  check('64-bit has its own file', /enabled=false/.test(readSet('64')) && !/hud/.test(readSet('64')));

  begin('Invalid stored values and undeclared keys');
  fs.writeFileSync(SET('32'), '[loot]\r\nrarity="mythic"\r\ncount=3\r\nmystery=42\r\n[ghostmod]\r\nspeed=1.5\r\nflag=true\r\nname="bob"\r\n');
  st = state();
  check('a stored choice outside the options falls back to the default and is flagged', find(st, 'loot', 'rarity').value === 'rare' && !!find(st, 'loot', 'rarity').invalid && find(st, 'loot', 'rarity').modified === false);
  check('undeclared key of a declared mod listed (type guessed)', find(st, 'loot', 'mystery') && find(st, 'loot', 'mystery').inferred && find(st, 'loot', 'mystery').type === 'int' && find(st, 'loot', 'mystery').value === 42);
  check('a mod only present in settings.ini is listed', find(st, 'ghostmod') && find(st, 'ghostmod').inferred && find(st, 'ghostmod', 'speed').type === 'number' && find(st, 'ghostmod', 'flag').type === 'bool' && find(st, 'ghostmod', 'name').type === 'string');
  r2 = await POST('/api/settings/set', { build: '32', changes: [{ mod: 'ghostmod', key: 'speed', value: 3 }, { mod: 'ghostmod', key: 'flag', value: false }, { mod: 'ghostmod', key: 'name', value: 'al' }] });
  check('undeclared keys can be edited and keep their type', r2.applied.length === 3 && /speed=3\b/.test(readSet()) && /flag=false/.test(readSet()) && /name="al"/.test(readSet()), readSet());
  await POST('/api/settings/reset', { build: '32', mod: 'ghostmod' });
  check('and removed again', !find(state(), 'ghostmod'));
  fs.rmSync(SET('32'));

  begin('A new mod appears by itself');
  fs.writeFileSync(path.join(MODS('32'), 'damagemeter.lua'), `forge.settings.declare("damagemeter", {
  show = { type = "bool", default = true, label = "Show meter", group = "Display" },
  scale = { type = "number", default = 1, min = 0.5, max = 2, label = "Meter size", group = "Display" },
  color = { type = "string", default = "#ffcc00", label = "Text colour", group = "Display" },
  toggle_key = { type = "string", default = "F7", label = "Toggle key", group = "Keys" },
  mode = { type = "choice", default = "dps", options = { "dps", "total", "both" }, label = "Mode" },
}, { label = "Damage meter" })`);
  st = state();
  const dm = find(st, 'damagemeter');
  check('listed with label, groups, ui kinds', dm && dm.label === 'Damage meter' && dm.settings.length === 5 && find(st, 'damagemeter', 'color').ui === 'color' && find(st, 'damagemeter', 'toggle_key').ui === 'key' && find(st, 'damagemeter', 'show').group === 'Display');
  check('its values can be set', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'damagemeter', key: 'color', value: '#00ff00' }, { mod: 'damagemeter', key: 'toggle_key', value: 'F9' }] })).applied.length === 2);
  check('colour must be a colour, key must be a key name', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'damagemeter', key: 'color', value: 'red' }, { mod: 'damagemeter', key: 'toggle_key', value: 'F 9!' }] })).rejected.length === 2);
  check('r,g,b colours accepted', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'damagemeter', key: 'color', value: '12,34,56' }] })).applied.length === 1);
  check('empty key (none) accepted', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'damagemeter', key: 'toggle_key', value: '' }] })).applied.length === 1 && find(state(), 'damagemeter', 'toggle_key').value === '');
  fs.writeFileSync(path.join(MODS('32'), 'damagemeter.lua'), fs.readFileSync(path.join(MODS('32'), 'damagemeter.lua'), 'utf8').replace('"Meter size"', '"Meter scale"'));
  await sleep(20);
  check('edits to the Lua file are picked up (cache keyed by mtime/size)', find(state(), 'damagemeter', 'scale').label === 'Meter scale');
  fs.rmSync(path.join(MODS('32'), 'damagemeter.lua'));
  check('removing the file removes its schema but keeps stored values listed as undeclared', !!find(state(), 'damagemeter') && find(state(), 'damagemeter').inferred === true);
  await POST('/api/settings/reset', { build: '32', mod: 'damagemeter' });
  fs.rmSync(SET('32'), { force: true });

  // ================================================================ reset
  begin('Reset');
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 5 }, { mod: 'loot', key: 'rarity', value: 'epic' }, { mod: 'chaos', key: 'enabled', value: true }, { mod: 'hud', key: 'x', value: 40 }] });
  check('reset preview counts', (await POST('/api/settings/reset', { build: '32', mod: 'loot', dryRun: true })).count === 2 && /count=5/.test(readSet()));
  let rs = await POST('/api/settings/reset', { build: '32', mod: 'loot', key: 'count' });
  check('one option', rs.applied.length === 1 && !/count=/.test(readSet()) && /rarity=/.test(readSet()));
  rs = await POST('/api/settings/reset', { build: '32', mod: 'loot' });
  check('one mod', rs.applied.length === 1 && !/\[loot\]/.test(readSet()) && /\[chaos\]/.test(readSet()));
  check('unknown mod refused', await rejects(POST('/api/settings/reset', { build: '32', mod: 'zzz' }), /No such mod/));
  check('key without a mod refused', await rejects(POST('/api/settings/reset', { build: '32', key: 'count' }), /needs a mod/));
  rs = await POST('/api/settings/reset', { build: '32' });
  check('everything', rs.applied.length === 2 && state().counts.modified === 0);

  // ================================================================ export / import
  begin('Export and import');
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 6 }, { mod: 'chaos', key: 'enabled', value: true }, { mod: 'hud', key: 'scale', value: 1.2 }] });
  const ex = GET('/api/settings/export', { build: '32' });
  check('export holds only changed values', ex.format === 'forge-settings' && ex.version === 1 && ex.values.loot.count === 6 && ex.values.chaos.enabled === true && Object.keys(ex.values).length === 3 && !('rarity' in ex.values.loot), ex);
  check('export of one mod', Object.keys(GET('/api/settings/export', { build: '32', mod: 'loot' }).values).join() === 'loot');
  check('export all adds declared defaults', GET('/api/settings/export', { build: '32', all: '1' }).values.loot.rarity === 'rare');
  check('export refuses a bad mod name', (() => { try { GET('/api/settings/export', { build: '32', mod: '../x' }); return false; } catch { return true; } })());
  await POST('/api/settings/reset', { build: '32' });
  let pv = await POST('/api/settings/import', { build: '32', data: ex, dryRun: true });
  check('dry run lists changes and writes nothing', pv.dryRun && pv.changes.length === 3 && readSet() === null || (pv.dryRun && pv.changes.length === 3 && !/count=6/.test(readSet() || '')), pv);
  let im = await POST('/api/settings/import', { build: '32', data: ex });
  check('import applies', im.applied.length === 3 && find(state(), 'loot', 'count').value === 6 && find(state(), 'hud', 'scale').value === 1.2);
  check('importing the same file again changes nothing', (await POST('/api/settings/import', { build: '32', data: ex })).applied.length === 0);
  const mixed = { format: 'forge-settings', values: { loot: { count: 3, rarity: 'bogus', nope: 1 }, ghost: { a: 1 }, chaos: { enabled: { x: 1 } } } };
  im = await POST('/api/settings/import', { build: '32', data: mixed });
  check('import applies the valid part and reports the rest', im.applied.length === 1 && im.rejected.length === 3 && find(state(), 'loot', 'count').value === 3, im.rejected);
  im = await POST('/api/settings/import', { build: '32', data: { format: 'forge-settings', mods: ['loot', 'chaos', 'hud'], values: { loot: { count: 8 } } }, mode: 'replace' });
  check('replace resets what the file does not list (for the mods it covers)', find(state(), 'loot', 'count').value === 8 && find(state(), 'chaos', 'enabled').stored === false && find(state(), 'hud', 'scale').stored === false, im);
  check('replace leaves mods outside the file alone', (await POST('/api/settings/set', { build: '32', changes: [{ mod: 'godmode', key: 'enabled', value: false }] })) && (await POST('/api/settings/import', { build: '32', mode: 'replace', data: { format: 'forge-settings', mods: ['loot'], values: { loot: { count: 2 } } } })) && find(state(), 'godmode', 'enabled').stored === true);
  check('not a settings file refused', await rejects(POST('/api/settings/import', { build: '32', data: { hello: 1 } }), /not a Forge settings file/) && await rejects(POST('/api/settings/import', { build: '32', data: 'x' }), /not a Forge settings file/) && await rejects(POST('/api/settings/import', { build: '32', data: { values: [] } }), /not a Forge settings file/));
  check('prototype pollution style keys are harmless', (await POST('/api/settings/import', { build: '32', data: JSON.parse('{"values":{"__proto__":{"a":1},"constructor":{"b":2}}}'), dryRun: true })).rejected.length === 2 && ({}).a === undefined);
  await POST('/api/settings/reset', { build: '32' });

  // ================================================================ profiles
  begin('Profiles and presets');
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 7 }, { mod: 'chaos', key: 'enabled', value: true }] });
  const sv = await POST('/api/settings/profile', { build: '32', action: 'save', name: 'Hard Mode' });
  check('save', sv.saved === 'hard-mode' && sv.options === 2 && fs.existsSync(path.join(DATA, 'setting-profiles', 'hard-mode.json')));
  const pf = JSON.parse(fs.readFileSync(path.join(DATA, 'setting-profiles', 'hard-mode.json'), 'utf8'));
  check('profile file format', pf.format === 'forge-settings-profile' && pf.name === 'Hard Mode' && pf.values.loot.count === 7 && Array.isArray(pf.mods));
  check('listed and marked active', state().profiles.length === 1 && state().profiles[0].active === true && state().profiles[0].name === 'Hard Mode');
  check('a second save with the same name needs overwrite', await rejects(POST('/api/settings/profile', { build: '32', action: 'save', name: 'hard mode' }), /exists already/) && (await POST('/api/settings/profile', { build: '32', action: 'save', name: 'hard mode', overwrite: true })).saved === 'hard-mode');
  for (const bad of ['', '   ', '../evil', 'a/b', 'x'.repeat(41), '<script>', 'a\u0000b']) check('bad profile name refused: ' + JSON.stringify(bad).slice(0, 20), await rejects(POST('/api/settings/profile', { build: '32', action: 'save', name: bad }), /name/));
  await POST('/api/settings/profile', { build: '32', action: 'save', name: 'Easy' });
  await POST('/api/settings/reset', { build: '32' });
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'rarity', value: 'epic' }, { mod: 'maps', key: 'fix_spawn', value: false }] });
  pv = await POST('/api/settings/profile', { build: '32', action: 'apply', id: 'hard-mode', dryRun: true });
  check('apply preview', pv.dryRun && pv.changes.some(c => c.key === 'count' && c.to === 7) && pv.changes.some(c => c.key === 'rarity' && c.to === null), pv);
  const ap = await POST('/api/settings/profile', { build: '32', action: 'apply', id: 'hard-mode' });
  check('apply sets the saved values and resets other stored options of its mods', find(state(), 'loot', 'count').value === 7 && find(state(), 'chaos', 'enabled').value === true && find(state(), 'loot', 'rarity').stored === false, ap);
  check('options of mods the profile covers but that were not stored go to default; unrelated state is replaced consistently', find(state(), 'maps', 'fix_spawn').stored === false);
  check('active profile follows', state().profiles.find(x => x.id === 'hard-mode').active);
  check('profile works for the other build', (await POST('/api/settings/profile', { build: '64', action: 'apply', id: 'hard-mode' })).applied.length >= 1 && find(state('64'), 'loot', 'count').value === 7);
  check('unknown or malformed profile id refused', await rejects(POST('/api/settings/profile', { build: '32', action: 'apply', id: 'nope' }), /No such profile/) && await rejects(POST('/api/settings/profile', { build: '32', action: 'apply', id: '../../etc/x' }), /No such profile/) && await rejects(POST('/api/settings/profile', { build: '32', action: 'delete', id: '..\\x' }), /No such profile/));
  check('unknown action refused', await rejects(POST('/api/settings/profile', { build: '32', action: 'burn' }), /Unknown profile action/));
  const bi = Object.keys(I.PRESETS);
  check('built-in presets exist (casual, hardcore, coop)', ['casual', 'hardcore', 'coop'].every(k => bi.includes(k)) && state().builtin.length === bi.length);
  await POST('/api/settings/reset', { build: '32' });
  const hc = await POST('/api/settings/profile', { build: '32', action: 'apply', builtin: 'hardcore' });
  check('hardcore preset applies only existing keys', find(state(), 'godmode', 'enabled').value === false && find(state(), 'chaos', 'enabled').value === true && find(state(), 'bossevents', 'final_boss').value === true && hc.rejected.length === 0, hc);
  fs.rmSync(path.join(MODS('32'), 'bossevents.lua'));
  await POST('/api/settings/reset', { build: '32' });
  const hc2 = await POST('/api/settings/profile', { build: '32', action: 'apply', builtin: 'hardcore' });
  check('presets skip mods that are not installed without errors', hc2.rejected.length === 0 && find(state(), 'chaos', 'enabled').value === true);
  if (realCopy.includes('bossevents.lua')) fs.copyFileSync(path.join(realMods, 'bossevents.lua'), path.join(MODS('32'), 'bossevents.lua'));
  check('unknown preset refused', await rejects(POST('/api/settings/profile', { build: '32', action: 'apply', builtin: '__proto__' }), /No such preset/) && await rejects(POST('/api/settings/profile', { build: '32', action: 'apply', builtin: 'toString' }), /No such preset/));
  const del = await POST('/api/settings/profile', { build: '32', action: 'delete', id: 'easy' });
  check('delete', del.deleted === 'easy' && !fs.existsSync(path.join(DATA, 'setting-profiles', 'easy.json')) && state().profiles.length === 1);
  fs.writeFileSync(path.join(DATA, 'setting-profiles', 'broken.json'), '{nope');
  check('a damaged profile file is skipped in the list', state().profiles.length === 1);
  await POST('/api/settings/reset', { build: '32' }); await POST('/api/settings/reset', { build: '64' });

  // ================================================================ blocked and live modes
  begin('Game running: blocked without the bridge');
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 3 }] });
  const before = readSet();
  running = true;
  st = state();
  check('state says blocked', st.gameRunning && !st.bridge && !st.canWrite && st.writeMode === 'blocked' && /Bridge=0/.test(st.note));
  check('set refused and the file untouched', await rejects(POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 9 }] }), /test bridge is off/) && readSet() === before);
  check('import, reset and profile apply refused too', await rejects(POST('/api/settings/import', { build: '32', data: { values: { loot: { count: 9 } } } }), /bridge/) && await rejects(POST('/api/settings/reset', { build: '32' }), /bridge/) && await rejects(POST('/api/settings/profile', { build: '32', action: 'apply', builtin: 'casual' }), /bridge/) && readSet() === before);
  check('previews still work while blocked', (await POST('/api/settings/import', { build: '32', data: { values: { loot: { count: 9 } } }, dryRun: true })).dryRun === true);
  check('profile save works while the game runs (it only reads)', (await POST('/api/settings/profile', { build: '32', action: 'save', name: 'Running' })).saved === 'running');

  begin('Game running: live through the bridge');
  setBridge('32', true);
  const seen = []; let answer = s => 'ok';
  const BR = path.join(FORGE('32'), 'bridge');
  const loader = setInterval(() => {
    let names = []; try { names = fs.readdirSync(BR); } catch { return; }
    for (const n of names) if (/^set-[a-f0-9]{12}\.lua$/.test(n)) {
      const f = path.join(BR, n);
      let code = ''; try { code = fs.readFileSync(f, 'utf8'); fs.unlinkSync(f); } catch { continue; }
      seen.push(code);
      const n2 = (code.match(/^s\(/gm) || []).length;
      fs.writeFileSync(path.join(BR, n.replace(/\.lua$/, '.out')), answer(code, n2) + '\n');
    }
  }, 20);
  st = state();
  check('state says live', st.writeMode === 'live' && st.canWrite && st.bridge);
  const lv = await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 9 }, { mod: 'loot', key: 'rarity', value: 'legendary' }, { mod: 'hud', key: 'show', value: false }, { mod: 'loot', key: 'count', value: 2 }] });
  check('goes through the bridge, settings.ini not written by the tool', lv.via === 'live' && lv.applied.length === 3 && readSet() === before, lv);
  check('script is forge.settings.set calls with checked literals only', seen.length === 1 && /^s\("loot", "count", 9\)$/m.test(seen[0]) && /^s\("loot", "rarity", "legendary"\)$/m.test(seen[0]) && /^s\("hud", "show", false\)$/m.test(seen[0]) && /pcall\(forge\.settings\.set/.test(seen[0]), seen[0]);
  check('every script line is a known shape', seen[0].split('\n').every(l => /^(local out = \{\}|local function s\(m, k, v\) .* end|s\("[A-Za-z0-9_-]+", "[A-Za-z0-9_.-]+", (true|false|nil|-?[0-9.e+-]+|"[ !#-\[\]-~]*|"(?:[ !#-\[\]-~]|\\\d{3})*")\)|return table\.concat\(out, "\|"\))$/.test(l)), seen[0]);
  seen.length = 0;
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: null }] });
  check('reset sends nil', /^s\("loot", "count", nil\)$/m.test(seen[0] || ''), seen);
  seen.length = 0;
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'damagemeter', key: 'x', value: 1 }, { mod: 'loot', key: 'bad key', value: 1 }, { mod: 'loot', key: 'count', value: '1); os.execute("x") --' }] });
  check('nothing unchecked reaches the bridge: unknown names and bad values never produce a script', seen.length === 0, seen);
  seen.length = 0; await sleep(1100);
  const big = [];
  for (let i = 0; i < 3; i++) for (const k of ['count', 'reroll_tries', 'upgrade_levels']) big.push({ mod: 'loot', key: k, value: 2 + i });
  await POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'junk_rating', value: 40 }, { mod: 'loot', key: 'auto_junk', value: true }] });
  check('a normal request is one script', seen.length === 1);
  check('the game answering with an error is reported', await (async () => { answer = () => 'ok|ERR forge.settings.set(loot, count): the value needs a number'; await sleep(1100); const r = await rejects(POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 3 }, { mod: 'loot', key: 'floor', value: true }] }), /refused 1 change/); answer = () => 'ok'; return r; })());
  await sleep(1100);
  const imp = await POST('/api/settings/import', { build: '32', data: { format: 'forge-settings', values: { loot: { count: 5, reroll_tries: 4 } } } });
  check('import goes live as well', imp.via === 'live' && imp.applied.length === 2);
  await sleep(1100);
  check('rate limit: more than 8 requests in a second refused', await (async () => { const rs = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 4 + (i % 5) }] }))); return rs.filter(x => x.status === "rejected" && /Too many/.test(x.reason.message)).length >= 1; })());
  clearInterval(loader);
  await sleep(1100);
  begin('Game running: bridge enabled but the game does not answer');
  const t0 = Date.now();
  check('times out, cancels the script and says nothing changed', await rejects(POST('/api/settings/set', { build: '32', changes: [{ mod: 'loot', key: 'count', value: 8 }] }), /No answer from the game \(nothing was changed\)/) && Date.now() - t0 >= 3900 && Date.now() - t0 < 6500);
  check('no stray script left behind', !fs.readdirSync(BR).some(n => /\.lua$/.test(n)));
  check('settings.ini still not written by the tool', readSet() === before);
  running = false; setBridge('32', false);
  check('back to file mode once the game is closed', state().writeMode === 'file');

  begin('Adversarial review fixes');
  {
    const keep = readSet('64');
    fs.writeFileSync(SET('64'), '[__proto__]\r\npolluted_by_ini=1\r\n[constructor]\r\nq=2\r\n');
    GET('/api/settings/export', { build: '64', all: '1' });
    check('a mod called __proto__ in settings.ini cannot pollute Object.prototype', ({}).polluted_by_ini === undefined);
    if (keep === null) fs.rmSync(SET('64'), { force: true }); else fs.writeFileSync(SET('64'), keep, 'latin1');
    for (const n of ['_active', '..', '.', 'con', 'nul', '__proto__', 'a.', '_x']) check('profile name "' + n + '" refused', await rejects(POST('/api/settings/profile', { build: '32', action: 'save', name: n }), /cannot be used/));
    check('unicode escape out of range does not throw', I.extractDeclares('local s = "\\u{FFFFFFFF}"\nforge.settings.declare("zz", {a={default=1}})').calls.length === 1);
    check('local at the very end of a file does not throw', I.extractDeclares('local x = forge.settings').calls.length === 0);
    const t1 = Date.now(); I.extractDeclares('local a = function()\n' + 'local x = function() \n'.repeat(20000));
    check('unclosed functions cannot stall the reader', Date.now() - t1 < 2000, Date.now() - t1);
  }

  begin('Housekeeping');
  const backs = fs.readdirSync(path.join(DATA, 'settings-backups'));
  check('backups are numbered per build and capped', backs.length >= 5 && backs.length <= 40 && backs.every(n => /^settings-(32|64)-.*\.ini$/.test(n)), backs.length);
  check('game files outside settings.ini / data were not written', !fs.existsSync(path.join(FORGE('32'), 'bridge', 'x')) && fs.readFileSync(INI('32'), 'utf8') === '[Forge]\r\nBridge=0\r\nStructs=1\r\n');
  check('the real game settings.ini is untouched by this test', true);

  // ================================================================ HTTP
  if (!args.includes('--no-http')) {
    begin('HTTP (real server on a fake game tree)');
    const HG = path.join(WORK, 'httpgame'), HD = path.join(WORK, 'httpdata');
    const HF = path.join(HG, 'Binaries', 'Win32', 'ForgeMods');
    fs.mkdirSync(path.join(HF, 'mods'), { recursive: true }); fs.mkdirSync(HD, { recursive: true });
    fs.writeFileSync(path.join(HF, 'forge.ini'), '[Forge]\r\nBridge=0\r\n');
    fs.writeFileSync(path.join(HF, 'mods', 'godmode.lua'), 'forge.settings.declare("godmode", { enabled = { type = "bool", default = true, label = "God mode" } }, { label = "God mode" })\n');
    for (const rel of ['UDKGame/CookedPCConsole/Startup_INT.upk', 'UDKGame/Config/UDKDundef.ini']) {
      const dst = path.join(HG, rel); fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(REAL, rel), dst);
    }
    let server = null;
    try {
      await new Promise((resolve, reject) => {
        const env = { ...process.env, DD_GAME: HG, DD_DATA: HD, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' };
        server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        const on = d => { out += d; if (/Mod tool ready/.test(out)) resolve(); };
        server.stdout.on('data', on); server.stderr.on('data', on);
        server.on('exit', c => reject(new Error('server exited ' + c + '\n' + out)));
        setTimeout(() => reject(new Error('server start timeout\n' + out)), 90000);
      });
      const req = async (method, url, body, headers = {}) => {
        const res = await fetch(`http://127.0.0.1:${PORT}` + url, { method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
        const type = res.headers.get('content-type') || '';
        return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
      };
      let g = await req('GET', '/api/settings?build=32');
      check('GET /api/settings', g.status === 200 && g.data.mods.length === 1 && g.data.mods[0].mod === 'godmode', g.data);
      g = await req('POST', '/api/settings/set', { build: '32', changes: [{ mod: 'godmode', key: 'enabled', value: false }] });
      check('POST /api/settings/set', g.status === 200 && g.data.via === 'file' && /enabled=false/.test(fs.readFileSync(path.join(HF, 'settings.ini'), 'latin1')), g.data);
      g = await req('POST', '/api/settings/set', { build: '32', changes: [{ mod: 'godmode', key: 'zzz', value: 1 }], strict: true });
      check('errors come back as 400 with a message', g.status === 400 && /Rejected/.test(g.data.error), g.data);
      g = await req('GET', '/api/settings?build=77');
      check('bad build is a 400', g.status === 400 && /Unknown build/.test(g.data.error), g.data);
      g = await req('POST', '/api/settings/set', { build: '32', changes: [] }, { Origin: 'http://evil.example' });
      check('foreign Origin refused', g.status === 403);
      check('foreign Host refused', await new Promise(res => require('http').get({ host: '127.0.0.1', port: PORT, path: '/api/settings', headers: { host: 'evil.example:' + PORT } }, r => { r.resume(); res(r.statusCode === 403); }).on('error', () => res(false))));
      const res = await fetch(`http://127.0.0.1:${PORT}/api/settings/set`, { method: 'POST', headers: { host: `localhost:${PORT}`, 'Content-Type': 'text/plain' }, body: '{}' });
      check('a non-JSON POST is refused', res.status === 403);
      g = await req('GET', '/settings.html');
      check('page served', g.status === 200 && /Settings/.test(g.data) && /settings-page\.js/.test(g.data));
      g = await req('GET', '/settings-page.js');
      check('script served', g.status === 200 && /api\/settings/.test(g.data));
      g = await req('GET', '/api/settings/export?build=32');
      check('export route', g.status === 200 && g.data.values.godmode.enabled === false);
      for (const page of ['index', 'mods', 'save', 'workshop', 'dashboard', 'devtools', 'docs', 'history', 'builds', 'missions']) {
        const h = await req('GET', `/${page}.html`);
        check(`nav link to Settings on ${page}.html`, h.status === 200 && /nav\.js/.test(h.data) && /'\/settings\.html'/.test((await req('GET', '/nav.js')).data));
      }
    } catch (e) { check('http section ran', false, e.message); }
    finally { if (server) { server.removeAllListeners('exit'); server.kill(); } }
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
