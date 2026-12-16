'use strict';
/*
 * Tests for server/mapgen/patchmap.js (recipe based patching of a COPY of a map package).
 *
 *   node tests/patchmap-tests.js [work dir outside the game]
 *
 * Section 1-4 use a small synthetic package built in this file (no game files needed). Section 5 patches the real Frostdale package
 * (read only, from <game>\UDKGame\CookedPCConsole) and is reported as skipped when it is not there. Nothing is ever written into the game folder.
 * What this proves: recipes are validated, only the intended exports change, the output re-parses with both package readers, new imports
 * resolve, the source file is byte-identical afterwards, builds are deterministic, writes into the game folder are refused.
 * What it cannot prove: that the game loads the file and starts the intended game mode (research/limits/frostdale-test-plan.md).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const GAME = path.resolve(ROOT, '..');
const WORK = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) || path.join(os.tmpdir(), 'forge-patchmap-tests'));
if (WORK.toLowerCase().startsWith(GAME.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.mkdirSync(WORK, { recursive: true });

const pm = require('../server/mapgen/patchmap');
const { Pkg, TAG } = require('../server/mapgen/pkgmodel');
const upk = require('../server/upk');

const results = []; let section = '';
const check = (name, ok, detail) => {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''}`);
  return !!ok;
};
const begin = s => { section = s; console.log(`\n== ${s}`); };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
const md5 = b => crypto.createHash('md5').update(b).digest('hex');

// ---------------------------------------------------------------- synthetic package
// names: 0 None 1 Core 2 Package 3 Class 4 Engine 5 WorldInfo 6 World 7 Level 8 TheWorld 9 PersistentLevel 10 WorldInfo_6 11 SynthMap
//        12 GameTypesSupportedOnThisMap 13 ArrayProperty 14 MyMapInfo 15 ObjectProperty 16 DunDefSpecial 17 GameInfo_Delivery 18 DunDefMapInfo_Delivery
//        19 GameInfoClasses 20 DUPerWave 21 DunDefMapInfo_Delivery_0 22 UDKGame 23 DefaultMissionObjectiveText 24 StrProperty 25 WorldInfo_Other
function buildSynthetic(opts = {}) {
  const names = ['None', 'Core', 'Package', 'Class', 'Engine', 'WorldInfo', 'World', 'Level', 'TheWorld', 'PersistentLevel', 'WorldInfo_6', 'SynthMap',
    'GameTypesSupportedOnThisMap', 'ArrayProperty', 'MyMapInfo', 'ObjectProperty', 'DunDefSpecial', 'GameInfo_Delivery', 'DunDefMapInfo_Delivery',
    'GameInfoClasses', 'DUPerWave', 'DunDefMapInfo_Delivery_0', 'UDKGame', 'DefaultMissionObjectiveText', 'StrProperty', 'WorldInfo_Other'];
  const N = (s, inst = 0) => { const b = Buffer.alloc(8); b.writeInt32LE(names.indexOf(s), 0); b.writeInt32LE(inst, 4); return b; };
  const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
  const fstr = s => Buffer.concat([i32(s.length + 1), Buffer.from(s + '\0', 'latin1')]);
  const prop = (name, type, raw, sub) => Buffer.concat([N(name), N(type), i32(raw.length), i32(0), sub ? N(sub) : Buffer.alloc(0), raw]);
  const arr = vals => Buffer.concat([i32(vals.length), ...vals.map(i32)]);
  // imports (refs -1..-10): Engine(Package) Engine.WorldInfo Engine.World Engine.Level DunDefSpecial(Package) DunDefSpecial.GameInfo_Delivery DunDefSpecial.DunDefMapInfo_Delivery UDKGame(Package) Core(Package) Core.Package
  const imp = (pkgN, clsN, outer, nameN) => [N(pkgN), N(clsN), i32(outer), N(nameN)];
  const imports = [
    imp('Core', 'Package', 0, 'Engine'), imp('Core', 'Class', -1, 'WorldInfo'), imp('Core', 'Class', -1, 'World'), imp('Core', 'Class', -1, 'Level'),
    imp('Core', 'Package', 0, 'DunDefSpecial'), imp('Core', 'Class', -5, 'GameInfo_Delivery'), imp('Core', 'Class', -5, 'DunDefMapInfo_Delivery'),
    imp('Core', 'Package', 0, 'UDKGame'), imp('Core', 'Package', 0, 'Core'), imp('Core', 'Class', -9, 'Package'),
  ];
  const tail = Buffer.from('TAILBYTES!');
  const objHead = Buffer.alloc(4);
  const wiData = Buffer.concat([objHead, prop('GameTypesSupportedOnThisMap', 'ArrayProperty', arr([0])), prop('MyMapInfo', 'ObjectProperty', i32(5)), N('None'), tail]);
  const miData = Buffer.concat([objHead, prop('GameInfoClasses', 'ArrayProperty', arr([-6])), prop('DUPerWave', 'ArrayProperty', arr([30, 30])),
    prop('DefaultMissionObjectiveText', 'StrProperty', fstr('Deliver!')), N('None'), tail]);
  const pkgData = Buffer.concat([objHead, N('None')]);
  const plain = Buffer.concat([objHead, N('None')]);
  const guid = Buffer.from(opts.guid || '00112233445566778899aabbccddeeff', 'hex');
  const exp = (cls, outer, nameN, inst, data, g) => ({ cls, sup: 0, outer, name: [names.indexOf(nameN), inst], arch: 0, flags: 0n, data, guid: g || Buffer.alloc(16) });
  const exports = [
    exp(-10, 0, 'SynthMap', 0, pkgData, guid),                     // root package export, class = import 10 (Core.Package)
    exp(-3, 0, 'TheWorld', 0, plain), exp(-4, 2, 'PersistentLevel', 0, plain),
    exp(-2, 3, 'WorldInfo', 7, wiData),                              // name WorldInfo_6 (instance 6 + 1)
    exp(-7, 4, 'DunDefMapInfo_Delivery_0', 0, miData),
  ];
  // layout: header | names | imports | exports | depends | data
  const folder = fstr('None');
  const tables = (dataStart) => {
    const nameB = Buffer.concat(names.map(n => Buffer.concat([fstr(n), Buffer.alloc(8, 0x11)])));
    const impB = Buffer.concat(imports.map(r => Buffer.concat([r[0], r[1], r[2], r[3]])));
    let off = dataStart;
    for (const e of exports) { e.offset = off; e.size = e.data.length; off += e.size; }
    const expB = Buffer.concat(exports.map(e => Buffer.concat([i32(e.cls), i32(e.sup), i32(e.outer), N(names[e.name[0]], e.name[1]), i32(e.arch),
      (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(e.flags); return b; })(), i32(e.size), i32(e.offset), i32(0), i32(0), e.guid, i32(0)])));
    return { nameB, impB, expB, depB: Buffer.alloc(4 * exports.length) };
  };
  // header size is fixed: tag(4) ver(4) totalHeader(4) folder flags(4) 7 counts(28) 4 ints(16) guid(16) gen count(4) gen(12) eng(4) cook(4) comp(4) chunks(4) pkgSource(4) addl(4)
  const hdrLen = 4 + 4 + 4 + folder.length + 4 + 28 + 16 + 16 + 4 + 12 + 4 + 4 + 4 + 4 + 8;
  let t = tables(0);
  const nameOff = hdrLen, impOff = nameOff + t.nameB.length, expOff = impOff + t.impB.length, depOff = expOff + t.expB.length, total = depOff + t.depB.length;
  t = tables(total);
  const h = [];
  const w = v => h.push(i32(v));
  h.push(i32(TAG | 0)); w(679 | (2 << 16)); w(total); h.push(folder); h.push(Buffer.alloc(4));
  w(names.length); w(nameOff); w(exports.length); w(expOff); w(imports.length); w(impOff); w(depOff);
  w(0); w(0); w(0); w(0);
  h.push(guid); w(1); w(exports.length); w(names.length); w(0);
  w(6262); w(105); w(0); w(0); h.push(Buffer.alloc(8));
  const head = Buffer.concat(h);
  if (head.length !== hdrLen) throw new Error(`synthetic header length ${head.length} != ${hdrLen}`);
  return Buffer.concat([head, t.nameB, t.impB, t.expB, t.depB, ...exports.map(e => e.data)]);
}

const SYN_RECIPE = () => ({
  name: 'synthetic', source: 'SynthMap', output: 'SynthOut', package: { rename: true, guid: 'auto' },
  expectSource: { exports: 5 },
  rules: [{ op: 'setObjectArray', object: '@WorldInfo', prop: 'GameTypesSupportedOnThisMap', values: ['DunDefSpecial.GameInfo_Delivery'] }],
});

// ================================================================
begin('1 synthetic package parses');
const syn = buildSynthetic();
let sp = null;
try { sp = Pkg.fromRaw(syn); } catch (e) { check('synthetic package parses', false, e.message); }
if (sp) {
  check('5 exports, 10 imports', sp.exports.length === 5 && sp.imports.length === 10, [sp.exports.length, sp.imports.length]);
  const info = pm.inspectGameType(syn);
  check('inspect: WorldInfo path', info.worldInfo === 'TheWorld.PersistentLevel.WorldInfo_6', info.worldInfo);
  check('inspect: null game type', JSON.stringify(info.gameTypesSupported) === '[null]', info.gameTypesSupported);
  check('inspect: map info class and GameInfoClasses', info.mapInfoClass === 'DunDefMapInfo_Delivery' && JSON.stringify(info.mapInfoGameInfoClasses) === '["DunDefSpecial.GameInfo_Delivery"]', info);
}

// ================================================================
begin('2 recipe validation');
check('valid recipe has no errors', pm.validateRecipe(SYN_RECIPE()).length === 0);
check('not an object', pm.validateRecipe(null).length > 0 && pm.validateRecipe([]).length > 0);
check('missing rules', pm.validateRecipe({ source: 'A', output: 'B' }).some(e => /rules/.test(e)));
check('empty rules', pm.validateRecipe({ source: 'A', output: 'B', rules: [] }).length > 0);
check('bad source name (path traversal)', pm.validateRecipe({ source: '..\\x', output: 'B', rules: [{ op: 'deleteProp', object: '@WorldInfo', prop: 'A' }] }).some(e => /source/.test(e)));
check('bad output name', pm.validateRecipe({ source: 'A', output: 'a/b', rules: [{ op: 'deleteProp', object: '@WorldInfo', prop: 'A' }] }).some(e => /output/.test(e)));
check('unknown op', pm.validateRecipe({ source: 'A', output: 'B', rules: [{ op: 'explode', object: 'x' }] }).some(e => /unknown op/.test(e)));
check('setInt needs an integer', pm.validateRecipe({ source: 'A', output: 'B', rules: [{ op: 'setInt', object: '@WorldInfo', prop: 'X', value: 1.5 }] }).some(e => /integer/.test(e)));
check('setFloat rejects NaN', pm.validateRecipe({ source: 'A', output: 'B', rules: [{ op: 'setFloat', object: '@WorldInfo', prop: 'X', value: NaN }] }).length > 0);
check('setObjectArray values must be paths', pm.validateRecipe({ source: 'A', output: 'B', rules: [{ op: 'setObjectArray', object: '@WorldInfo', prop: 'X', values: [1] }] }).length > 0);
check('setBytes needs even hex', pm.validateRecipe({ source: 'A', output: 'B', rules: [{ op: 'setBytes', object: '@WorldInfo', prop: 'X', type: 'IntProperty', hex: 'abc' }] }).length > 0);
check('bad package.guid', pm.validateRecipe({ ...SYN_RECIPE(), package: { guid: 'xyz' } }).length > 0);
check('patchPackage throws on an invalid recipe', throws(() => pm.patchPackage(syn, { source: 'A' }), /invalid recipe/));
check('all documented ops are known', ['setObject', 'setObjectArray', 'setInt', 'setFloat', 'setBool', 'setName', 'setString', 'setIntArray', 'setFloatArray', 'setEnum', 'setBytes', 'deleteProp', 'setClass'].every(o => pm.OPS.has(o)));

// ================================================================
begin('3 patching the synthetic package');
const before = md5(syn);
const r1 = pm.patchPackage(syn, SYN_RECIPE());
check('source buffer untouched', md5(syn) === before);
check('verification ok', r1.report.verify.ok, r1.report.verify.errors);
check('only the WorldInfo changed', r1.report.changedExportPaths.length === 1 && r1.report.changedExportPaths[0] === 'TheWorld.PersistentLevel.WorldInfo_6', r1.report.changedExportPaths);
const out1 = r1.buffer;
const op = new Pkg(out1);
let gi = pm.inspectGameType(out1);
check('game type is now GameInfo_Delivery', JSON.stringify(gi.gameTypesSupported) === '["DunDefSpecial.GameInfo_Delivery"]', gi.gameTypesSupported);
check('the existing import was reused (no new import)', op.imports.length === 10 && r1.report.addedImports.length === 0, r1.report.addedImports);
check('map info untouched', JSON.stringify(gi.mapInfoGameInfoClasses) === '["DunDefSpecial.GameInfo_Delivery"]');
check('root package renamed', op.exports[0] && op.fname(op.exports[0].name) === 'SynthOut', op.fname(op.exports[0].name));
check('package GUID changed in header and root export', !op.guid.equals(sp.guid) && op.exports[0].guid.equals(op.guid));
check('GUID is a 16 byte value', op.guid.length === 16);
check('readable with server/upk.js', (() => { try { const q = new upk.Package(out1); return q.exports.length === 5; } catch (e) { return false; } })());
check('untouched export bytes identical', [2, 3, 5].every(k => sp.data(k).equals(op.data(k))));
check('object tail kept', op.parseObj(4).tail.equals(sp.parseObj(4).tail));
check('deterministic', md5(pm.patchPackage(syn, SYN_RECIPE()).buffer) === md5(out1));
check('different recipe gives a different GUID', pm.patchPackage(syn, { ...SYN_RECIPE(), name: 'other' }).report.package.guid !== r1.report.package.guid);
check('explicit GUID is used', pm.patchPackage(syn, { ...SYN_RECIPE(), package: { rename: true, guid: 'ab'.repeat(16) } }).report.package.guid === 'ab'.repeat(16));
check('re-patching the output works (tables already at the end)', (() => { const r = pm.patchPackage(out1, { ...SYN_RECIPE(), source: 'SynthOut', output: 'SynthOut2', rules: [{ op: 'setObjectArray', object: '@WorldInfo', prop: 'GameTypesSupportedOnThisMap', values: [] }] }); return r.report.verify.ok && pm.inspectGameType(r.buffer).gameTypesSupported.length === 0; })());

// every op
const ops = pm.patchPackage(syn, {
  source: 'SynthMap', output: 'SynthOps', package: { rename: false },
  rules: [
    { op: 'setClass', object: '@MyMapInfo', class: 'UDKGame.DunDefMapInfo' },
    { op: 'setObjectArray', object: '@MyMapInfo', prop: 'GameInfoClasses', values: ['UDKGame.Main'] },
    { op: 'deleteProp', object: '@MyMapInfo', prop: 'DUPerWave' },
    { op: 'setString', object: '@MyMapInfo', prop: 'DefaultMissionObjectiveText', value: 'Defend the crystal!' },
    { op: 'setInt', object: '@MyMapInfo', prop: 'WaveToStartAt', value: 3 },
    { op: 'setFloat', object: '@MyMapInfo', prop: 'WaveScoreMultiplier', value: 2.5 },
    { op: 'setBool', object: '@MyMapInfo', prop: 'bDelayedStart', value: true },
    { op: 'setName', object: '@MyMapInfo', prop: 'MissionTagOverride', value: 'FGTEST' },
    { op: 'setIntArray', object: '@MyMapInfo', prop: 'MaximumNumberOfEnemies', values: [10, 20, 30, 40] },
    { op: 'setFloatArray', object: '@MyMapInfo', prop: 'TimeLimits', values: [1.5, 2.5] },
    { op: 'setObject', object: { class: 'WorldInfo' }, prop: 'MyMapInfo', value: 'TheWorld.PersistentLevel.WorldInfo_6.DunDefMapInfo_Delivery_0' },
    { op: 'setBytes', object: '@MyMapInfo', prop: 'Extra', type: 'IntProperty', hex: '07000000' },
  ],
});
check('all ops apply and verify', ops.report.verify.ok, ops.report.verify.errors);
const mp = new Pkg(ops.buffer), mo = mp.parseObj(5);
const P = n => mp.getProp(mo, n);
check('setClass changed the class to a new import', mp.path(mp.exports[4].cls) === 'UDKGame.DunDefMapInfo' && ops.report.addedImports.includes('UDKGame.DunDefMapInfo'), mp.path(mp.exports[4].cls));
check('setObjectArray created the UDKGame.Main import', mp.path(P('GameInfoClasses').raw.readInt32LE(4)) === 'UDKGame.Main');
check('UDKGame package import reused, not duplicated', mp.imports.filter(m => mp.fname(m.name) === 'UDKGame').length === 1);
check('deleteProp removed it', !P('DUPerWave'));
check('setString', P('DefaultMissionObjectiveText').raw.toString('latin1', 4, 4 + 18) === 'Defend the crystal');
check('setInt', P('WaveToStartAt').raw.readInt32LE(0) === 3);
check('setFloat', P('WaveScoreMultiplier').raw.readFloatLE(0) === 2.5);
check('setBool', P('bDelayedStart').raw[0] === 1 && P('bDelayedStart').type === 'BoolProperty');
check('setName', mp.fname([P('MissionTagOverride').raw.readInt32LE(0), P('MissionTagOverride').raw.readInt32LE(4)]) === 'FGTEST');
check('setIntArray / setFloatArray', P('MaximumNumberOfEnemies').raw.readInt32LE(0) === 4 && P('MaximumNumberOfEnemies').raw.readInt32LE(16) === 40 && P('TimeLimits').raw.readFloatLE(8) === 2.5);
check('setBytes', P('Extra').raw.readInt32LE(0) === 7);
check('property order of old props kept, new ones appended', mo.props.map(p => p.name).slice(0, 2).join() === 'GameInfoClasses,DefaultMissionObjectiveText', mo.props.map(p => p.name).join());
check('package not renamed when rename is false', mp.fname(mp.exports[0].name) === 'SynthMap' && mp.guid.equals(sp.guid));
check('unrelated imports unchanged', JSON.stringify(mp.imports.slice(0, 10)) === JSON.stringify(sp.imports));

// rule errors
check('type mismatch rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setInt', object: '@WorldInfo', prop: 'GameTypesSupportedOnThisMap', value: 1 }] }), /is a ArrayProperty/));
check('missing object rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setInt', object: 'TheWorld.Nope', prop: 'A', value: 1 }] }), /not found/));
check('deleteProp of a missing property rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'deleteProp', object: '@WorldInfo', prop: 'Nope' }] }), /not present/));
check('unknown class path rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setObject', object: '@WorldInfo', prop: 'MyMapInfo', value: 'a.b.c' }] }), /not in the package/));
check('createImports=false rejects a new class import', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), createImports: false, rules: [{ op: 'setObjectArray', object: '@WorldInfo', prop: 'GameTypesSupportedOnThisMap', values: ['UDKGame.Main'] }] }), /createImports/));
check('setClass to the same class rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setClass', object: '@MyMapInfo', class: 'DunDefSpecial.DunDefMapInfo_Delivery' }] }), /already has class/));
check('selecting an import as the object is rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setInt', object: 'DunDefSpecial', prop: 'A', value: 1 }] }), /import/));
check('{class,index} out of range rejected', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setInt', object: { class: 'WorldInfo', index: 3 }, prop: 'A', value: 1 }] }), /no export/));
check('error names the failing rule', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [SYN_RECIPE().rules[0], { op: 'setInt', object: 'Nope', prop: 'A', value: 1 }] }), /rules\[1\] setInt/));
check('expectSource: wrong export count refused', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), expectSource: { exports: 6 } }), /expects 6/));
check('expectSource: wrong game types refused', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), expectSource: { worldInfoGameTypes: ['X'] } }), /GameTypesSupportedOnThisMap/));
check('wrong root package name refused', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), source: 'NotThis' }), /root Package export/));
check('review: Package.Class value whose package part is an export of the package is refused (typo guard)', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), rules: [{ op: 'setObject', object: '@WorldInfo', prop: 'MyMapInfo', value: 'TheWorld.Nope' }] }), /not a class package/));
check('review: root name shared with another export refuses the rename', throws(() => { const b = Buffer.from(syn); const q = Pkg.fromRaw(b); const nm = q.exports[0].name[0]; /* make export 2 use the root name index */ const e2 = q.exports[1]; e2.name[0] = nm; const raw = q.serialize(); return pm.patchPackage(raw, { ...SYN_RECIPE(), rules: SYN_RECIPE().rules }); }, /also used by/));
check('review: --help exits 0', spawnSync(process.execPath, [path.join(ROOT, 'server', 'mapgen', 'patchmap.js'), '--help'], { encoding: 'utf8' }).status === 0);
check('output name that already exists in the name table refused', throws(() => pm.patchPackage(syn, { ...SYN_RECIPE(), output: 'TheWorld' }), /already exists/));

// ================================================================
begin('4 verification catches damage and the write guard');
const v0 = pm.verifyPatched(Pkg.fromRaw(syn), out1, { changed: new Set([4]), recipe: SYN_RECIPE() });
check('clean output passes', v0.ok, v0.errors);
const bad1 = Buffer.from(out1); bad1.writeUInt32LE(0, 0);
check('bad tag fails', !pm.verifyPatched(Pkg.fromRaw(syn), bad1, { changed: new Set([4]) }).ok);
const bad2 = out1.subarray(0, out1.length - 3);
check('truncated file fails', !pm.verifyPatched(Pkg.fromRaw(syn), bad2, { changed: new Set([4]) }).ok);
const bad3 = Buffer.from(out1); const o5 = new Pkg(out1).exports[4].offset; bad3[o5 + 6] ^= 0xff;
check('changed byte in an untouched export fails', !pm.verifyPatched(Pkg.fromRaw(syn), bad3, { changed: new Set([4]) }).ok);
check('an export changed without being declared fails', !pm.verifyPatched(Pkg.fromRaw(syn), out1, { changed: new Set(), recipe: SYN_RECIPE() }).ok);
check('garbage input does not throw', pm.verifyPatched(Pkg.fromRaw(syn), Buffer.from('nonsense'), {}).ok === false);
check('non-buffer does not throw', pm.verifyPatched(Pkg.fromRaw(syn), 'x', {}).ok === false);

check('guard: UDKGame\\CookedPCConsole refused', !!pm.forbiddenOutput(path.join(GAME, 'UDKGame', 'CookedPCConsole')));
check('guard: any CookedPCConsole segment refused', !!pm.forbiddenOutput(path.join(WORK, 'CookedPCConsole', 'x')));
check('guard: game Binaries refused', !!pm.forbiddenOutput(path.join(GAME, 'Binaries', 'Win32', 'ForgeMods')));
check('guard: game UDKGame refused', !!pm.forbiddenOutput(path.join(GAME, 'UDKGame', 'Anything')));
check('guard: a work dir outside the game is allowed', pm.forbiddenOutput(WORK) === null, pm.forbiddenOutput(WORK));
check('guard: the project folder itself is allowed (it is not game data)', pm.forbiddenOutput(path.join(ROOT, 'research', 'limits')) === null);
const synDir = path.join(WORK, 'syn'); fs.mkdirSync(synDir, { recursive: true });
fs.writeFileSync(path.join(synDir, 'SynthMap.upk'), syn);
check('patchFile writes <output>.upk into the out dir', (() => { const r = pm.patchFile(SYN_RECIPE(), { srcDir: synDir, outDir: path.join(WORK, 'syn-out') }); return fs.existsSync(path.join(WORK, 'syn-out', 'SynthOut.upk')) && r.report.verify.ok; })());
check('patchFile --dry writes nothing', (() => { pm.patchFile({ ...SYN_RECIPE(), output: 'DryOut' }, { srcDir: synDir, outDir: path.join(WORK, 'syn-dry'), dry: true }); return !fs.existsSync(path.join(WORK, 'syn-dry')); })());
check('patchFile refuses an out dir in the game folder', throws(() => pm.patchFile(SYN_RECIPE(), { srcDir: synDir, outDir: path.join(GAME, 'UDKGame', 'CookedPCConsole') }), /refusing to write/));
check('patchFile refuses to overwrite the source', throws(() => pm.patchFile({ ...SYN_RECIPE(), output: 'SynthMap' }, { srcDir: synDir, outDir: synDir }), /overwrite the source/));
check('patchFile reports a missing source', throws(() => pm.patchFile({ ...SYN_RECIPE(), source: 'Missing' }, { srcDir: synDir, outDir: path.join(WORK, 'x') }), /not found/));
check('source file untouched by patchFile', md5(fs.readFileSync(path.join(synDir, 'SynthMap.upk'))) === before);
const cli = spawnSync(process.execPath, [path.join(ROOT, 'server', 'mapgen', 'patchmap.js'), '--inspect', path.join(synDir, 'SynthMap.upk')], { encoding: 'utf8' });
check('CLI --inspect prints JSON', cli.status === 0 && JSON.parse(cli.stdout).gameTypesSupported[0] === null, cli.stderr);
fs.writeFileSync(path.join(WORK, 'r.json'), JSON.stringify(SYN_RECIPE()));
const cli2 = spawnSync(process.execPath, [path.join(ROOT, 'server', 'mapgen', 'patchmap.js'), path.join(WORK, 'r.json'), '--src-dir', synDir, '--out', path.join(WORK, 'cli-out')], { encoding: 'utf8' });
check('CLI patch run writes the file', cli2.status === 0 && fs.existsSync(path.join(WORK, 'cli-out', 'SynthOut.upk')), cli2.stderr || cli2.stdout);
const cli3 = spawnSync(process.execPath, [path.join(ROOT, 'server', 'mapgen', 'patchmap.js'), path.join(WORK, 'r.json'), '--src-dir', synDir, '--out', path.join(GAME, 'UDKGame', 'CookedPCConsole')], { encoding: 'utf8' });
check('CLI refuses the game folder (exit 1)', cli3.status === 1 && /refusing/.test(cli3.stderr), cli3.stderr);

// ================================================================
begin('5 the real Frostdale package (read only)');
const frost = path.join(pm.COOKED, 'Frostdale.upk');
const recipeDir = path.join(ROOT, 'research', 'limits', 'frostdale-recipes');
if (!fs.existsSync(frost)) console.log('  SKIPPED: Frostdale.upk not found in ' + pm.COOKED);
else {
  const frostMd5 = md5(fs.readFileSync(frost));
  const info = pm.inspectGameType(fs.readFileSync(frost));
  check('stock Frostdale: GameTypesSupportedOnThisMap = [null]', JSON.stringify(info.gameTypesSupported) === '[null]', info.gameTypesSupported);
  check('stock Frostdale: map info is the Delivery one with GameInfoClasses [GameInfo_Delivery]', info.mapInfoClass === 'DunDefMapInfo_Delivery' && JSON.stringify(info.mapInfoGameInfoClasses) === '["DunDefSpecial.GameInfo_Delivery"]', info);
  const outDir = path.join(WORK, 'frost-out');
  for (const [file, outName, expectMapClass, expectGame] of [['FG_Frostdale.recipe.json', 'FG_Frostdale', 'DunDefMapInfo_Delivery', ['DunDefSpecial.GameInfo_Delivery']], ['FG_FrostdaleCampaign.recipe.json', 'FG_FrostdaleCampaign', 'DunDefMapInfo_Delivery', []]]) {
    const rp = path.join(recipeDir, file);
    check(`${file} exists and is valid`, fs.existsSync(rp) && pm.validateRecipe(JSON.parse(fs.readFileSync(rp, 'utf8'))).length === 0);
    if (!fs.existsSync(rp)) continue;
    const recipe = JSON.parse(fs.readFileSync(rp, 'utf8'));
    let res;
    try { res = pm.patchFile(recipe, { outDir }); } catch (e) { check(`${outName} patched`, false, e.message); continue; }
    check(`${outName}: verification ok`, res.report.verify.ok, res.report.verify.errors);
    check(`${outName}: file written`, fs.existsSync(path.join(outDir, outName + '.upk')));
    const o = fs.readFileSync(path.join(outDir, outName + '.upk'));
    const gi2 = pm.inspectGameType(o);
    check(`${outName}: game type list ${JSON.stringify(expectGame)}`, JSON.stringify(gi2.gameTypesSupported) === JSON.stringify(expectGame), gi2.gameTypesSupported);
    check(`${outName}: map info class ${expectMapClass}`, gi2.mapInfoClass === expectMapClass, gi2.mapInfoClass);
    const q = new Pkg(o), s = Pkg.fromRaw(fs.readFileSync(frost));
    check(`${outName}: root package renamed`, q.exports.some(e => e.outer === 0 && q.nameOf(e.cls) === 'Package' && q.fname(e.name) === outName));
    check(`${outName}: no old root name left in the name table`, !q.names.some(n => n.s === 'Frostdale'));
    check(`${outName}: export count unchanged (${s.exports.length})`, q.exports.length === s.exports.length);
    check(`${outName}: Kismet and actors byte-identical (all but the changed exports)`, res.report.verify.info.identicalExports >= s.exports.length - 3, res.report.verify.info);
    check(`${outName}: only the WorldInfo and the map info changed`, res.report.changedExports.length <= 2, res.report.changedExportPaths);
    check(`${outName}: version header kept (${(s.buf.readUInt32LE(4) & 0xffff)}/${s.buf.readUInt32LE(4) >>> 16})`, o.readUInt32LE(4) === s.buf.readUInt32LE(4));
    check(`${outName}: deterministic`, md5(pm.patchFile(recipe, { outDir, dry: true }).buffer) === md5(o));
  }
  check('stock Frostdale.upk unchanged after patching', md5(fs.readFileSync(frost)) === frostMd5);
  check('game folder got no new file', !fs.existsSync(path.join(pm.COOKED, 'FG_Frostdale.upk')) && !fs.existsSync(path.join(pm.COOKED, 'FG_FrostdaleCampaign.upk')));
  check('recipe with a wrong expectSource is refused on the real file', throws(() => pm.patchPackage(fs.readFileSync(frost), { ...JSON.parse(fs.readFileSync(path.join(recipeDir, 'FG_Frostdale.recipe.json'), 'utf8')), expectSource: { exports: 1 } }), /expects 1/));
  const camp = path.join(pm.COOKED, 'DD_SilentNight_Campaign.upk');
  if (fs.existsSync(camp)) {
    const ci = pm.inspectGameType(fs.readFileSync(camp));
    check('reference DD_SilentNight_Campaign: Delivery map info with an empty game type list (plain Main game)', ci.mapInfoClass === 'DunDefMapInfo_Delivery' && ci.gameTypesSupported.length === 0 && ci.mapInfoGameInfoClasses.length === 0, ci);
  }
  // the DD_Christmas reference: the stock map this recipe copies the game-type declaration from
  const xmas = path.join(pm.COOKED, 'DD_Christmas.upk');
  if (fs.existsSync(xmas)) {
    const xi = pm.inspectGameType(fs.readFileSync(xmas));
    check('reference DD_Christmas declares [GameInfo_Delivery] the same way', JSON.stringify(xi.gameTypesSupported) === '["DunDefSpecial.GameInfo_Delivery"]' && xi.mapInfoClass === 'DunDefMapInfo_Delivery', xi);
  }
}

// ================================================================
const bySection = {}; for (const r of results) bySection[r.section] = (bySection[r.section] || 0) + 1;
console.log('\nchecks per section: ' + JSON.stringify(bySection));
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
