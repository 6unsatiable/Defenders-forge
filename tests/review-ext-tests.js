'use strict';
// Regression tests from the independent review of balance / modindex / mod-cli / build-index. Offline, no game, no network.
// node tests/review-ext-tests.js <work dir>
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL ' + m); } };
const bal = require('../server/ext/balance').internals;
const mi = require('../server/ext/modindex');
const cli = require('../tools/mod-cli');
const s = { ...bal.DEFAULTS };
const it = { path: 'a', ref: 1, name: 'x', group: 'g', maxLevel: 10, damage: 100, dmgMult: 1, alt: 0, elem: 0, sell: 5, stats: Array(11).fill(0), rnd: { stats: [] } };
// field mode must work for fields whose minimum is above 0
const r = bal.makePlan([it], new Map(), s, { mode: 'field', field: 'MaxEquipmentLevel', index: 0, value: 20, op: 'set' })[0];
ok(r.changes.length === 1 && r.changes[0].value === 20, 'max level can be set in field mode');
ok((() => { try { bal.makePlan([it], new Map(), s, { mode: 'field', field: 'MaxEquipmentLevel', value: 500 }); return false; } catch { return true; } })(), 'max level out of range still refused');
// Windows device names and trailing dots are not valid downloaded asset names
const src = fs.readFileSync(path.join(ROOT, 'server', 'ext', 'modindex.js'), 'utf8');
const re = eval(/const ASSET_RE = (\/.*\/i?);/.exec(src)[1]);
for (const n of ['CON', 'nul.txt', 'com1.zip', 'x.', 'a/b', '..\\x', '-a']) ok(!re.test(n), 'asset name refused: ' + n);
for (const n of ['a.forgemod', 'Setup 1.0.exe', 'console.zip']) ok(re.test(n), 'asset name accepted: ' + n);
ok(mi.internals.cleanSetting(mi.internals.FIELDS.find(f => f.key === 'siteTitle'), 'ok') === 'ok', 'title ok');
ok((() => { try { mi.internals.cleanSetting(mi.internals.FIELDS.find(f => f.key === 'siteTitle'), 'a\r\nb'); return false; } catch { return true; } })(), 'title with line break refused');
// mod-cli: BOM in mod.json, non-object manifest, duplicate mod names
const tmp = fs.mkdtempSync(path.join(process.argv[2] || os.tmpdir(), 'rv-'));
try {
  const p = path.join(tmp, 'p'); fs.mkdirSync(path.join(p, 'mods'), { recursive: true });
  fs.writeFileSync(path.join(p, 'mods', 'a.lua'), '-- hi\r\nprint(1)\r\n');
  const man = o => fs.writeFileSync(path.join(p, 'mod.json'), o);
  man('\uFEFF' + JSON.stringify({ format: 1, id: 'p', name: 'p', version: '1.0', mods: ['a'] }));
  ok(cli.readProject(p).mods.length === 1, 'BOM mod.json reads');
  man('null'); ok((() => { try { cli.readProject(p); return false; } catch (e) { return /object/.test(e.message); } })(), 'null manifest refused cleanly');
  man(JSON.stringify({ format: 1, id: 'p', name: 'p', version: '1.0', mods: ['a', 'A'] })); ok((() => { try { cli.readProject(p); return false; } catch (e) { return /twice/.test(e.message); } })(), 'duplicate mod name refused');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);
