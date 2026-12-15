'use strict';
// node tests/structs-tests.js <empty work dir outside the game>
// Installing a mod (or package) that uses the struct/list API switches [Forge] Structs=1 on in that build's forge.ini, byte-preserving.
const fs = require('fs'), path = require('path');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
const FORGE = path.join(work, 'Binaries', 'Win32', 'ForgeMods'), MODS = path.join(FORGE, 'mods'), INI = path.join(FORGE, 'forge.ini');
fs.mkdirSync(MODS, { recursive: true });
const BASE = '; Forge settings\r\n[Forge]\r\nSkipLauncher=1\r\nStructs=0\r\nBridge=0\r\n\r\n[Mods]\r\nold=0';   // no final newline on purpose
const mods = require('../server/mods')(work, () => false);
const packs = require('../server/modpack')(mods);
const { needsStructs } = require('../server/mods').internals;
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const ini = () => fs.readFileSync(INI, 'latin1');

ok(needsStructs('local a = obj:array("X")'), 'obj:array detected');
ok(needsStructs('local s = st:struct("Y")'), 'struct detected');
ok(needsStructs('forge.callx(o, "F")'), 'forge.callx detected');
ok(needsStructs('-- Needs: Structs\nprint(1)'), 'header detected');
ok(!needsStructs('-- uses obj:array( in a comment\nprint("x:array(")\nforge.hook("A.B", function() end)'), 'comments and strings ignored');
ok(!needsStructs('forge.hook("A.B", function() end)'), 'plain mod does not need it');

// no forge.ini yet: never created
let r = mods.install({ name: 'first', source: 'local a = o:array("P")' });
ok(!fs.existsSync(INI) && /no forge.ini/.test(r.structs), 'does not create forge.ini');

fs.writeFileSync(INI, BASE);
r = mods.install({ name: 'plain', source: 'forge.hook("A.B", function() end)' });
ok(ini() === BASE && r.structs === 'not needed', 'plain mod leaves forge.ini untouched');
r = mods.install({ name: 'uses', source: 'local a = o:array("P")' });
ok(r.structs === 'switched on' && ini() === BASE.replace('Structs=0', 'Structs=1'), 'struct mod sets Structs=1, rest byte-identical');
const after = ini();
r = mods.install({ name: 'uses2', source: '-- Needs: Structs\nprint(1)' });
ok(r.structs === 'already on' && ini() === after, 'second install changes nothing');

// key missing, LF endings
fs.writeFileSync(INI, '[Forge]\nBridge=0\n[Mods]\n');
mods.install({ name: 'uses3', source: 'forge.callx(o,"F")', overwrite: true });
ok(ini() === '[Forge]\nBridge=0\nStructs=1\n[Mods]\n', 'missing key added inside [Forge] with LF kept: ' + JSON.stringify(ini()));

// package install
fs.writeFileSync(INI, BASE);
const pk = packs.export({ id: 'st-pack', name: 'St', version: '1.0.0', mods: ['uses'] });
fs.writeFileSync(INI, BASE);
r = packs.install({ data: pk.data, overwrite: true });
ok(ini() === BASE.replace('Structs=0', 'Structs=1'), 'package with a struct mod sets Structs=1');
console.log(`${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);
