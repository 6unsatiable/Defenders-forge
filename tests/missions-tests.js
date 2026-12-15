'use strict';
/*
 * Tests for custom missions (server/missions.js + routes + the Apply/Restore pipeline) on a COPY of the game files.
 *
 *   node tests/missions-tests.js <work dir> [--game <real game dir>] [--port 8797] [--keep]
 *
 * The work dir gets a copy of Startup_INT.upk and the ini; a server is started on it. The real game folder is only
 * read (its Startup_INT.upk is hashed before and after to prove it is untouched).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Package, decompress } = require('../server/upk');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game', '--port'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
const PORT = +(opt('--port') || 8797);
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/missions-tests.js <work dir> [--game dir] [--port n] [--keep]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) || WORK.toLowerCase() === REAL.toLowerCase()) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data');
const REL = 'UDKGame/CookedPCConsole/Startup_INT.upk';
const PKG = path.join(GAME, REL), REALPKG = path.join(REAL, REL);
const BACKUP = path.join(DATA, 'backup', 'Startup_INT.upk');

const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');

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
  server.removeAllListeners('exit'); server.on('exit', resolve); server.kill(); server = null;
});
async function req(method, url, body) {
  // the server closes idle keep-alive sockets after 5 s; a long test step can make the next request hit a dead one
  const once = () => fetch(`http://127.0.0.1:${PORT}` + url, {
    method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let res; try { res = await once(); } catch (e) { if (!(e.cause && /ECONNRESET|UND_ERR_SOCKET/.test(e.cause.code || ''))) throw e; res = await once(); }
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const get = u => req('GET', u), post = (u, b) => req('POST', u, b);

// ---- reading the mission array out of a package file, independently of server/missions.js ----
const rdStr = b => { const n = b.readInt32LE(0); return n === 0 ? '' : n < 0 ? b.toString('utf16le', 4, 4 + (-n - 1) * 2) : b.toString('latin1', 4, 4 + n - 1); };
function readEntries(file) {
  const P = new Package(decompress(fs.readFileSync(file)));
  const ref = P.findPath('DunDefPlayers.heroManager');
  const x = P.parseExport(ref);
  const arr = x.props.find(p => p.name === 'CampaignLevelEntries').raw;
  const n = arr.readInt32LE(0);
  let o = 4; const out = [];
  for (let i = 0; i < n; i++) {
    const rp = P.readProps(arr, o);
    const e = { _bytes: arr.subarray(o, rp.end) };
    for (const p of rp.props) {
      if (p.type === 'StrProperty') e[p.name] = rdStr(p.raw);
      else if (p.type === 'IntProperty') e[p.name] = p.raw.readInt32LE(0);
      else if (p.type === 'FloatProperty') e[p.name] = p.raw.readFloatLE(0);
      else if (p.type === 'BoolProperty') e[p.name] = !!p.raw[0];
      else if (p.type === 'ArrayProperty') e[p.name] = p.raw.readInt32LE(0);
    }
    out.push(e); o = rp.end;
  }
  return { P, n, entries: out, exact: o === arr.length, exports: P.exports.length, others: P.exports.map(e => e.size + ':' + e.offset).join(','), ref };
}

const OGRE = { base: 'CAMPDW', set: {
  EntryIdentifierTag: 'XMOGRE', LevelFriendlyName: 'Deeper Well - Ogre Rush', LevelDescription: 'Custom mission: ogres only, bigger rewards.',
  GameInfoClassOverride: 'DunDefSpecial.GameInfo_OgreAlly', KismetSwitch: 1, IsSpecialMission: true, MaxWaveOverride: 12, StartWaveOverride: 3,
  RecommendedHeroLevel: 30, TowerUnitsOverride: 150, ExperienceMultiplier: 2.5, ExtraBuildTimeMultiplier: 0.5 } };

process.exitCode = 3;
async function main() {
  console.log('Work dir:', WORK);
  const realBefore = md5(REALPKG);
  fs.rmSync(WORK, { recursive: true, force: true });
  for (const rel of [REL, 'UDKGame/Config/UDKDundef.ini']) { fs.mkdirSync(path.dirname(path.join(GAME, rel)), { recursive: true }); fs.copyFileSync(path.join(REAL, rel), path.join(GAME, rel)); }
  fs.mkdirSync(DATA, { recursive: true });
  // the validator checks map files against UDKGame/CookedPCConsole/*.upk: stand in empty files for a few names
  for (const n of ['DD_Lev_02', 'SomeUnlistedMap']) fs.writeFileSync(path.join(GAME, 'UDKGame/CookedPCConsole', n + '.upk'), '');
  const orig = md5(PKG);
  check('copy matches the real package', orig === realBefore);
  const base = readEntries(PKG);
  check('original has 142 entries, clean tail', base.n === 142 && base.exact);
  await start();

  begin('list');
  let r = await get('/api/missions');
  check('GET /api/missions ok', r.status === 200);
  const L = r.data;
  check('142 stock entries', L.stock.length === 142, L.stock.length);
  check('no custom yet', L.custom.length === 0 && L.missions.count === 0 && L.missions.pending === false);
  check('stock tags match the package', L.stock.every((e, i) => e.EntryIdentifierTag === base.entries[i].EntryIdentifierTag));
  check('fields table present', L.fields.EntryIdentifierTag && L.fields.ExperienceMultiplier.type === 'float');
  check('game modes include NoTowers/OgreAlly', L.modes.includes('DunDefSpecial.GameInfo_NoTowers') && L.modes.includes('DunDefSpecial.GameInfo_OgreAlly'));
  check('stock map files listed', L.stockFiles.includes('DD_Lev_02.udk'));

  begin('validation');
  const V = async (set, b = 'CAMPDW') => (await post('/api/missions/validate', { base: b, set })).data;
  const has = (v, re) => v.errors.some(e => re.test(e));
  let v = await V(OGRE.set);
  check('the example is valid', v.errors.length === 0, v);
  check('lower-case tag rejected', has(await V({ ...OGRE.set, EntryIdentifierTag: 'xmogre' }), /Tag must/));
  check('too long tag rejected', has(await V({ ...OGRE.set, EntryIdentifierTag: 'ABCDEFGHI' }), /Tag must/));
  check('too short tag rejected', has(await V({ ...OGRE.set, EntryIdentifierTag: 'AB' }), /Tag must/));
  check('tag starting with a digit rejected', has(await V({ ...OGRE.set, EntryIdentifierTag: '1ABC' }), /Tag must/));
  check('stock tag clash rejected', has(await V({ ...OGRE.set, EntryIdentifierTag: 'CAMPDW' }), /stock mission/));
  check('missing tag rejected', has(await V({ LevelFriendlyName: 'x' }), /tag is required/));
  check('missing name rejected', has(await V({ EntryIdentifierTag: 'XMNONE' }), /name is required/));
  check('unknown field refused', has(await V({ ...OGRE.set, Bogus: 1 }), /Unknown field Bogus/));
  check('premium flag is not editable', has(await V({ ...OGRE.set, IsPremiumLevel: true }), /Unknown field/));
  check('unknown map refused', has(await V({ ...OGRE.set, LevelFileName: 'Nope_Map.udk' }), /does not exist/));
  check('bad map name refused', has(await V({ ...OGRE.set, LevelFileName: '../x.udk' }), /Map file must/));
  check('existing unlisted map accepted with warning', (x => !x.errors.length && x.warnings.some(w => /not used by any stock/.test(w)))(await V({ ...OGRE.set, LevelFileName: 'SomeUnlistedMap.udk' })));
  check('unknown game mode refused', has(await V({ ...OGRE.set, GameInfoClassOverride: 'Evil.GameInfo' }), /Game mode/));
  check('blank game mode accepted', (await V({ ...OGRE.set, GameInfoClassOverride: '' })).errors.length === 0);
  check('float as text refused', has(await V({ ...OGRE.set, ExperienceMultiplier: 'abc' }), /not a number/));
  check('negative multiplier refused', has(await V({ ...OGRE.set, ExperienceMultiplier: -1 }), /between/));
  check('fraction in an integer field refused', has(await V({ ...OGRE.set, KismetSwitch: 1.5 }), /whole number/));
  check('NaN-ish refused', has(await V({ ...OGRE.set, MaxWaveOverride: null }), /not a number/));
  check('bool must be bool', has(await V({ ...OGRE.set, IsSpecialMission: 1 }), /true or false/));
  check('start after last wave refused', has(await V({ ...OGRE.set, StartWaveOverride: 20, MaxWaveOverride: 10 }), /Start wave/));
  check('control characters refused', has(await V({ ...OGRE.set, LevelFriendlyName: 'a\u0001b' }), /control/));
  check('long name refused', has(await V({ ...OGRE.set, LevelFriendlyName: 'x'.repeat(81) }), /longer/));
  check('unknown base refused', has(await V(OGRE.set, 'NOPE'), /not a stock mission/));
  check('locked mission warns', (await V({ ...OGRE.set, AlwaysUnlocked: false })).warnings.some(w => /locked/.test(w)));

  begin('add / update / delete');
  r = await post('/api/missions/add', OGRE);
  check('add ok', r.status === 200 && r.data.missions.count === 1 && r.data.missions.pending === true, r.data);
  r = await post('/api/missions/add', OGRE);
  check('duplicate tag refused', r.status === 400 && /already used by another custom/.test(r.data.error), r.data);
  r = await post('/api/missions/add', { base: 'SPECDW', set: { EntryIdentifierTag: 'XMTWO', LevelFriendlyName: 'Second', LevelFileName: 'bad.udk' } });
  check('bad add refused and not stored', r.status === 400 && (await get('/api/missions')).data.custom.length === 1);
  r = await post('/api/missions/add', { base: 'SPECDW', set: { EntryIdentifierTag: 'XMTWO', LevelFriendlyName: 'No Towers, Longer', MaxWaveOverride: 30, LevelDescription: 'Unicode é中 test' } });
  check('second mission (clone of a special mission) added', r.status === 200 && r.data.missions.count === 2, r.data);
  r = await post('/api/missions/update', { tag: 'XMTWO', base: 'SPECDW', set: { EntryIdentifierTag: 'XMTWO', LevelFriendlyName: 'No Towers, Much Longer', MaxWaveOverride: 40, LevelDescription: 'Unicode \u00e9\u4e2d test' } });
  check('update ok', r.status === 200, r.data);
  r = await post('/api/missions/update', { tag: 'XMTWO', base: 'SPECDW', set: { EntryIdentifierTag: 'XMOGRE', LevelFriendlyName: 'clash' } });
  check('update into another custom tag refused', r.status === 400);
  r = await post('/api/missions/update', { tag: 'NOSUCH', base: 'SPECDW', set: { EntryIdentifierTag: 'XMZZ', LevelFriendlyName: 'x' } });
  check('update of unknown mission refused', r.status === 400);
  let L2 = (await get('/api/missions')).data;
  check('list shows both with no problems', L2.custom.length === 2 && L2.custom.every(c => !c.errors.length) && L2.custom[1].set.MaxWaveOverride === 40);
  check('persisted to data/missions.json', JSON.parse(fs.readFileSync(path.join(DATA, 'missions.json'), 'utf8')).custom.length === 2);

  begin('apply');
  check('package untouched before apply', md5(PKG) === orig);
  r = await post('/api/install', {});
  check('install ok', r.status === 200 && r.data.installed === true && r.data.missions.pending === false, r.data);
  check('backup is the original', md5(BACKUP) === orig);
  check('game file changed', md5(PKG) !== orig);
  const mod = readEntries(PKG);
  check('144 entries, clean tail', mod.n === 144 && mod.exact, mod.n);
  check('export table has the same number of exports', mod.exports === base.exports);
  check('stock entries byte-identical', base.entries.every((e, i) => e._bytes.equals(mod.entries[i]._bytes)));
  const [m1, m2] = mod.entries.slice(142), cdw = mod.entries.find(e => e.EntryIdentifierTag === 'CAMPDW');
  check('appended tags in order', m1.EntryIdentifierTag === 'XMOGRE' && m2.EntryIdentifierTag === 'XMTWO');
  check('custom fields written', m1.LevelFriendlyName === 'Deeper Well - Ogre Rush' && m1.GameInfoClassOverride === 'DunDefSpecial.GameInfo_OgreAlly' &&
    m1.KismetSwitch === 1 && m1.IsSpecialMission === true && m1.MaxWaveOverride === 12 && m1.StartWaveOverride === 3 && m1.RecommendedHeroLevel === 30 &&
    m1.TowerUnitsOverride === 150 && Math.abs(m1.ExperienceMultiplier - 2.5) < 1e-6 && Math.abs(m1.ExtraBuildTimeMultiplier - 0.5) < 1e-6, m1);
  check('inherited fields kept from base', m1.LevelFileName === cdw.LevelFileName && m1.EquipmentQualityMultiplier === cdw.EquipmentQualityMultiplier && m1.RuthlessMaxWaveOverride === cdw.RuthlessMaxWaveOverride);
  check('clone is unlocked and not premium', m1.AlwaysUnlocked === true && m1.IsPremiumLevel === false);
  check('clone of a locked special mission is unlocked', m2.AlwaysUnlocked === true && m2.GameInfoClassOverride === 'DunDefSpecial.GameInfo_NoTowers' && m2.MaxWaveOverride === 40);
  check('unicode description survives', m2.LevelDescription === 'Unicode é中 test', m2.LevelDescription);
  check('clone does not carry unlock chains', m1.AdditionalUnlocks === undefined || m1.AdditionalUnlocks === 0);
  check('base entry still chains (stock unchanged)', cdw.AdditionalUnlocks === 1);
  r = await post('/api/install', {});
  check('apply twice gives the same file', r.status === 200 && readEntries(PKG).n === 144 && md5(BACKUP) === orig);
  const applied2 = md5(PKG);
  r = await get('/api/missions');
  check('applied mission is not pending', r.data.missions.pending === false);

  begin('apply together with a template edit');
  // find any plain integer property on an item, edit it, apply, and check both took effect
  const items = (await get('/api/items')).data.items;
  let target = null;
  for (const it of items.slice(0, 400)) {
    const view = (await get('/api/item?ref=' + it.ref)).data;
    const p = view.main.props.find(q => q.kind === 'int' && !q.inherited && Number.isInteger(q.value));
    if (p) { target = { item: it.ref, object: view.main.path, path: [[p.name, p.index]], value: p.value + 1, old: p.value }; break; }
  }
  check('found an int property to edit', !!target);
  if (target) {
    r = await post('/api/edit', { item: target.item, changes: [{ object: target.object, path: target.path, value: target.value }] });
    check('edit stored', r.status === 200, r.data);
    r = await post('/api/install', {});
    check('install with edit + missions', r.status === 200, r.data);
    const both = readEntries(PKG);
    check('missions still present', both.n === 144 && both.entries[142].EntryIdentifierTag === 'XMOGRE');
    const P2 = both.P, ref = P2.findPath(target.object);
    const prop = P2.parseExport(ref).props.find(q => q.name === target.path[0][0] && q.index === target.path[0][1]);
    check('template edit applied too', prop && prop.raw.readInt32LE(0) === target.value, prop && prop.raw);
    r = await post('/api/revert', { all: true });
    check('discard edits keeps the missions', (await get('/api/missions')).data.custom.length === 2);
  }

  begin('restart keeps missions');
  await stop(); await start();
  L2 = (await get('/api/missions')).data;
  check('2 custom after restart, 142 stock (source is still the original)', L2.custom.length === 2 && L2.stock.length === 142);
  check('not pending after restart', L2.missions.pending === false);

  begin('restore');
  r = await post('/api/restore', {});
  check('restore ok, no longer installed', r.status === 200 && r.data.installed === false, r.data);
  check('original package back, byte-identical', md5(PKG) === orig, md5(PKG));
  check('original md5 equals the real file', md5(PKG) === realBefore);
  L2 = (await get('/api/missions')).data;
  check('custom missions stay in the tool and are pending again', L2.custom.length === 2 && L2.missions.pending === true);
  r = await post('/api/install', {});
  check('re-apply after restore', r.status === 200 && readEntries(PKG).n === 144);

  begin('delete');
  r = await post('/api/missions/delete', { tag: 'XMOGRE' });
  check('delete one', r.status === 200 && r.data.missions.count === 1);
  check('delete unknown refused', (await post('/api/missions/delete', { tag: 'XMOGRE' })).status === 400);
  r = await post('/api/install', {});
  const one = readEntries(PKG);
  check('apply after delete: 143 entries, XMTWO last', one.n === 143 && one.entries[142].EntryIdentifierTag === 'XMTWO');
  await post('/api/missions/delete', { tag: 'XMTWO' });
  r = await post('/api/install', {});
  check('no custom + no edits: original restored by apply', md5(PKG) === orig, md5(PKG));
  r = await post('/api/restore', {});
  check('restore after that is fine', r.status === 200 && md5(PKG) === orig);

  begin('real game untouched');
  check('real Startup_INT.upk unchanged', md5(REALPKG) === realBefore);
}

main().catch(e => { check('test run finished', false, e.stack); }).finally(async () => {
  await stop();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(failed.map(f => ` - ${f.section} / ${f.name}`).join('\n'));
  if (!args.includes('--keep')) fs.rmSync(path.join(WORK, 'game', 'UDKGame'), { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
});
