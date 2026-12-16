'use strict';
// node tests/pack-tests.js <empty work dir outside the game>
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
const MODS = path.join(work, 'Binaries', 'Win32', 'ForgeMods', 'mods'); fs.mkdirSync(MODS, { recursive: true });
fs.writeFileSync(path.join(MODS, '..', 'forge.ini'), '[Forge]\nBridge=0\n\n[Mods]\n');
const mods = require('../server/mods')(work, () => false);
const packs = require('../server/modpack')(mods);
const { zipWrite, zipRead, crc32, hookTargets, commandNames, cmpVer } = require('../server/modpack').internals;
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const throws = (f, re, m) => { try { f(); failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };
const put = (n, s) => fs.writeFileSync(path.join(MODS, n + '.lua'), s);

// zip
const z = zipWrite([{ name: 'a.txt', data: Buffer.from('hello hello hello hello') }, { name: 'b.bin', data: Buffer.from([0, 1, 2, 3]) }, { name: 'e', data: Buffer.alloc(0) }]);
const r = zipRead(z); ok(r.length === 3 && r[0].data.toString() === 'hello hello hello hello' && r[2].data.length === 0, 'zip round trip');
ok(crc32(Buffer.from('123456789')) === 0xCBF43926, 'crc32 check value');
const bad = Buffer.from(z); bad[40] ^= 0xFF; throws(() => zipRead(bad), /damaged|checksum|too|not/i, 'corrupt zip refused');
throws(() => zipRead(Buffer.from('not a zip at all')), /not a mod package/, 'non-zip refused');
throws(() => zipRead(zipWrite(Array.from({ length: 202 }, (_, i) => ({ name: 'f' + i, data: Buffer.from('x') })))), /too many/, 'entry cap');
throws(() => zipRead(zipWrite([{ name: 'big', data: Buffer.alloc(300 * 1024, 65) }])), /too large/, 'file cap');
// bomb: header says small, data inflates big
{ const big = zlib.deflateRawSync(Buffer.alloc(5 * 1024 * 1024)); const lh = zipWrite([{ name: 'x', data: Buffer.from('y') }]);
  ok(typeof lh.length === 'number' && big.length < 10000, 'bomb setup'); }

// a package may hold many mods: the starter package has more than the old limit of 60
{ const many = Array.from({ length: 70 }, (_, i) => 'bulk' + i);
  for (const n of many) put(n, '-- ' + n + '\nforge.log("x")\n');
  const e = packs.export({ id: 'bulk', name: 'Bulk', version: '1', mods: many });
  ok(packs.inspect({ data: e.data }).mods.length === 70, '70 mods export and read back');
  throws(() => packs.export({ id: 'bulk', name: 'Bulk', version: '1', mods: Array.from({ length: 201 }, (_, i) => 'bulk' + (i % 70)) }), /safe names/, 'more than 200 mods refused');
  for (const n of many) fs.rmSync(path.join(MODS, n + '.lua')); }

// helpers
ok(JSON.stringify(hookTargets('forge.hook("A.B", f) forge.after( \'C.D\', g)')) === '["A.B","C.D"]', 'hook targets');
ok(JSON.stringify(commandNames('forge.command("God", f)')) === '["god"]', 'commands lowercased');
ok(cmpVer('1.2', '1.10') < 0 && cmpVer('2', '1.9.9') > 0 && cmpVer('1.0', '1.0.0') === 0, 'version compare');

// export -> inspect -> install
put('alpha', '-- Alpha mod\nforge.command("alpha", function() end)\nforge.hook("X.Y", function() end)\n');
put('beta', '-- Beta\nforge.log("hi")\n');
const ex = packs.export({ id: 'my-pack', name: 'My Pack', version: '1.0', author: 'me', mods: ['alpha', 'beta'] });
ok(ex.filename === 'my-pack-1.0.forgemod', 'filename');
throws(() => packs.export({ id: 'Bad Id', name: 'x', version: '1', mods: ['alpha'] }), /id must be/, 'bad id');
throws(() => packs.export({ id: 'ok', name: 'x', version: 'v1', mods: ['alpha'] }), /Version/, 'bad version');
throws(() => packs.export({ id: 'ok', name: 'x', version: '1', mods: [] }), /at least one/, 'no mods');
throws(() => packs.export({ id: 'ok', name: 'x', version: '1', mods: ['../x'] }), /safe names|name/i, 'traversal name');
const rep = packs.inspect({ data: ex.data });
ok(rep.relation === 'new' && rep.mods.length === 2 && rep.mods[0].exists, 'inspect new, mods exist');
fs.rmSync(path.join(MODS, 'alpha.lua')); fs.rmSync(path.join(MODS, 'beta.lua'));
const inst = packs.install({ data: ex.data });
ok(inst.installed.join() === 'alpha,beta' && fs.existsSync(path.join(MODS, 'alpha.lua')), 'install writes mods');
ok(packs.list().packages[0].id === 'my-pack', 'registry');
ok(fs.readFileSync(path.join(MODS, 'alpha.lua'), 'utf8').includes('forge.command("alpha"'), 'content intact');

// update / downgrade / same
const v2 = packs.export({ id: 'my-pack', name: 'My Pack', version: '1.1', mods: ['alpha', 'beta'] });
ok(packs.inspect({ data: v2.data }).relation === 'update', 'update');
ok(packs.install({ data: v2.data }).relation === 'update', 'update installs over own mods without overwrite flag');
throws(() => packs.install({ data: ex.data }), /older/, 'downgrade needs consent');
ok(packs.install({ data: ex.data, acceptDowngrade: true }).relation === 'downgrade', 'downgrade allowed');

// existing mod not from the package needs overwrite
put('gamma', '-- mine\nforge.log("x")\n');
const g = packs.export({ id: 'g-pack', name: 'G', version: '1', mods: ['gamma'] });
fs.writeFileSync(path.join(MODS, 'gamma.lua'), '-- someone elses\n');
throws(() => packs.install({ data: g.data }), /already exist/, 'foreign mod overwrite needs consent');
ok(packs.install({ data: g.data, overwrite: true }).installed[0] === 'gamma', 'overwrite with consent');
ok(fs.readdirSync(path.join(MODS, '..', 'mods-removed')).some(f => f.startsWith('gamma')), 'old copy kept');

// overlap detection
put('delta', 'forge.command("alpha", function() end)\nforge.hook("X.Y", function() end)\n');
const d = packs.export({ id: 'd-pack', name: 'D', version: '1', mods: ['delta'] }); fs.rmSync(path.join(MODS, 'delta.lua'));
put('other', 'forge.command("alpha", function() end)\nforge.hook("X.Y", function() end)\n');
const ov = packs.inspect({ data: d.data }).mods[0].overlaps;
const o1 = ov.find(x => x.mod === 'other'), o2 = ov.find(x => x.mod === 'alpha');
ok(o1 && o1.hooks[0] === 'X.Y' && o1.commands[0] === 'alpha' && o2 && !ov.some(x => x.mod === 'delta' || x.mod === 'gamma'), 'overlap reported');

// depends / conflicts
const dep = packs.export({ id: 'needs', name: 'N', version: '1', mods: ['gamma'], depends: ['nonexistent'] });
throws(() => packs.install({ data: dep.data, overwrite: true }), /Missing required/, 'missing dependency');
const con = packs.export({ id: 'clash', name: 'C', version: '1', mods: ['gamma'], conflicts: ['my-pack'] });
throws(() => packs.install({ data: con.data, overwrite: true }), /Conflicts/, 'conflict refused');
ok(packs.install({ data: con.data, overwrite: true, acceptConflicts: true }).id === 'clash', 'conflict accepted');
const dep2 = packs.export({ id: 'needs2', name: 'N2', version: '1', mods: ['gamma'], depends: ['my-pack'] });
packs.install({ data: dep2.data, overwrite: true });
throws(() => packs.uninstall({ id: 'my-pack' }), /need this one/, 'uninstall blocked by dependant');
ok(packs.uninstall({ id: 'my-pack', force: true }).removed.length === 2 && !fs.existsSync(path.join(MODS, 'alpha.lua')), 'uninstall removes mods');
ok(!packs.list().packages.some(p => p.id === 'my-pack'), 'registry updated');

// risky source
put('risk', 'os.execute("calc")\n');
const rk = packs.export({ id: 'risky', name: 'R', version: '1', mods: ['risk'] });
throws(() => packs.install({ data: rk.data, overwrite: true }), /dangerous/, 'risky refused');
ok(packs.install({ data: rk.data, overwrite: true, acceptRisk: true }).id === 'risky', 'risky with consent');

// malicious packages
const man = (o) => Buffer.from(JSON.stringify(Object.assign({ format: 1, id: 'evil', name: 'E', version: '1', mods: ['a'] }, o)));
const mk = (files) => zipWrite(files).toString('base64');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man() }, { name: 'mods/a.lua', data: Buffer.from('x') }, { name: '../../evil.dll', data: Buffer.from('x') }]) }), /not allowed/, 'path traversal entry');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man() }, { name: 'mods/a.lua', data: Buffer.from('x') }, { name: 'mods/extra.lua', data: Buffer.from('x') }]) }), /unlisted/, 'unlisted file');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man() }]) }), /does not contain/, 'listed but missing');
throws(() => packs.inspect({ data: mk([{ name: 'mods/a.lua', data: Buffer.from('x') }]) }), /no mod.json/, 'no manifest');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: Buffer.from('{bad') }]) }), /valid JSON/, 'bad json');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man({ format: 2 }) }, { name: 'mods/a.lua', data: Buffer.from('x') }]) }), /newer mod tool/, 'future format');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man({ loader: 9 }) }, { name: 'mods/a.lua', data: Buffer.from('x') }]) }), /newer loader/, 'future loader');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man({ mods: ['../a'] }) }, { name: 'mods/a.lua', data: Buffer.from('x') }]) }), /safe names/, 'unsafe mod name in manifest');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man({ mods: ['con'] }) }, { name: 'mods/con.lua', data: Buffer.from('x') }]) }) && packs.install({ data: mk([{ name: 'mod.json', data: man({ mods: ['con'] }) }, { name: 'mods/con.lua', data: Buffer.from('x') }]) }), /device|name/i, 'device name refused');
throws(() => packs.inspect({ data: mk([{ name: 'mod.json', data: man() }, { name: 'mods/a.lua', data: Buffer.from([0x61, 0, 0x62]) }]) }), /text file/, 'binary lua');
throws(() => packs.inspect({}), /No package/, 'no data');
throws(() => packs.uninstall({ id: 'nope' }), /No such/, 'uninstall unknown');
// 64-bit build: its own mods folder and its own package registry
{
  const m64 = require('../server/mods')(work, () => false, '64'), p64 = require('../server/modpack')(m64);
  ok(m64.paths.FORGE.endsWith(path.join('Win64', 'ForgeMods')) && m64.build === '64' && mods.build === '32', 'build paths');
  throws(() => require('../server/mods')(work, () => false, '16'), /Unknown build/, 'bad build refused');
  m64.install({ name: 'only64', source: '-- 64\nforge.log(1)\n' });
  const e64 = p64.export({ id: 'p64', name: 'P64', version: '1.0', mods: ['only64'] });
  fs.rmSync(path.join(m64.paths.MODS, 'only64.lua'));
  p64.install({ data: e64.data });
  ok(fs.existsSync(path.join(m64.paths.MODS, 'only64.lua')) && fs.existsSync(path.join(m64.paths.FORGE, 'packages.json')), '64-bit package installed into Win64');
  ok(p64.list().packages.length === 1 && p64.list().packages[0].id === 'p64' && !packs.list().packages.some(p => p.id === 'p64') && !fs.existsSync(path.join(MODS, 'only64.lua')), 'registries and folders are separate');
  p64.uninstall({ id: 'p64' });
  ok(p64.list().packages.length === 0 && !fs.existsSync(path.join(m64.paths.MODS, 'only64.lua')), '64-bit uninstall');
}
// nothing outside mods/ was created
const all = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : all.push(path.relative(work, p)); } })(work);
ok(all.every(f => /^Binaries[\\/]Win(32|64)[\\/]ForgeMods[\\/]/.test(f)), 'only ForgeMods touched: ' + all.filter(f => !/ForgeMods/.test(f)).join(','));
console.log(`${pass} passed, ${failn} failed`); process.exit(failn ? 1 : 0);
