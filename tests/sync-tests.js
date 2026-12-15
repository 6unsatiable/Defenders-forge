'use strict';
/*
 * Tests for the 32-bit / 64-bit save sync (server/savesync.js, server/sync-saves.js, the /api/sync routes)
 * on a FAKE game tree. The two real hero saves are only READ (to use as realistic fixtures); nothing in the
 * real game folder is written, and the test proves that at the end.
 *
 *   node tests/sync-tests.js <work dir outside the game> [--game <real game dir>] [--port 8796] [--keep]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game', '--port'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
const PORT = +(opt('--port') || 8796);
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/sync-tests.js <work dir> [--game dir] [--port n] [--keep]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) || WORK.toLowerCase() === REAL.toLowerCase()) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const S = require('../server/save');
const createSync = require('../server/savesync');
const { planMerge, lossOf } = createSync.internals;

const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data'), BACKUPS = path.join(DATA, 'save-backups'), FLAG = path.join(DATA, 'auto-sync.on');
const dirOf = b => path.join(GAME, 'Binaries', b === '32' ? 'Win32' : 'Win64');
const mainOf = b => path.join(dirOf(b), 'DunDefHeroes.dun');
const copies = b => [mainOf(b), mainOf(b) + '.bak', path.join(dirOf(b), 'SteamData', 'DunDefHeroes.dun')];
const ALL = [...copies('32'), ...copies('64')];

const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const sha = b => crypto.createHash('sha1').update(b).digest('hex');
const rd = f => fs.readFileSync(f);
const hashes = () => Object.fromEntries(ALL.map(f => [f, fs.existsSync(f) ? sha(rd(f)) : null]));
const throwsRefusal = (fn, re) => { try { fn(); return false; } catch (e) { return !!e.refusal && re.test(e.message) ? e : false; } };
const realFile = rel => path.join(REAL, 'Binaries', rel);

// ---- fixtures: the two real saves, read once ----
const REAL32 = rd(realFile('Win32/DunDefHeroes.dun')), REAL64 = rd(realFile('Win64/DunDefHeroes.dun'));
const realBefore = { a: sha(REAL32), b: sha(REAL64) };
const realTree = () => { // every file under Binaries/Win32|Win64 save locations in the real game
  const out = {};
  for (const rel of ['Win32/DunDefHeroes.dun', 'Win32/DunDefHeroes.dun.bak', 'Win32/SteamData/DunDefHeroes.dun', 'Win64/DunDefHeroes.dun', 'Win64/DunDefHeroes.dun.bak', 'Win64/SteamData/DunDefHeroes.dun'])
    out[rel] = fs.existsSync(realFile(rel)) ? sha(rd(realFile(rel))) : null; // content only: the game itself may touch the real files while this runs
  return out;
};
const realSnapshot = JSON.stringify(realTree());

const parts = buf => { const { raw, unknown } = S.unpack(buf); return { raw, unknown, data: S.parse(raw) }; };
const file = (raw, unknown) => S.pack(raw, unknown);

function setTree(a, b, { ta, tb } = {}) { // a = 32-bit file bytes (or null), b = 64-bit
  fs.rmSync(WORK, { recursive: true, force: true });
  for (const [bld, bytes] of [['32', a], ['64', b]]) {
    fs.mkdirSync(path.join(dirOf(bld), 'SteamData'), { recursive: true });
    if (!bytes) continue;
    for (const f of copies(bld)) fs.writeFileSync(f, bytes);
  }
  fs.mkdirSync(BACKUPS, { recursive: true });
  const now = Date.now();
  const stamp = (bld, t) => t !== undefined && fs.existsSync(mainOf(bld)) && copies(bld).forEach(f => fs.utimesSync(f, new Date(t), new Date(t)));
  stamp('32', ta !== undefined ? ta : now - 600e3); stamp('64', tb !== undefined ? tb : now - 300e3);
}
const mk = (opts = {}) => createSync({ game: GAME, backups: BACKUPS, flag: FLAG, gameRunning: () => false, ...opts });

// synthetic variations of a real save
const seq = (() => { let n = 1000; return () => 1000000 + (n += 7919) * 3; })();
function variant(buf, request) { const p = parts(buf); return file(S.modify(p.raw, request, { random: seq }), p.unknown); }
// moves box item #i to the hero's equipment (the layout parse() expects: equipment directly after the hero record)
function equip(buf, boxIndex) {
  const p = parts(buf), d = p.data, box = d.groups.find(g => g.kind === 'box'), h = d.heroes[0], it = box.items[boxIndex], raw = p.raw;
  const n = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
  const cnt = h.spans.EquipmentCount[0];
  const out = Buffer.concat([raw.subarray(0, cnt), n(1), raw.subarray(cnt + 4, h.end), raw.subarray(it.start, it.end), raw.subarray(h.end, box.countAt), n(box.items.length - 1), raw.subarray(box.countAt + 4, it.start), raw.subarray(it.end)]);
  return file(out, p.unknown);
}
const level = (buf, lvl) => variant(buf, { changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: lvl }] });
const give = (buf, ...templates) => variant(buf, { give: templates.map(t => ({ template: t })) });
const summary = buf => { const p = parts(buf), h = p.data.heroes; return { heroes: h.map(x => [x.values.HeroName, x.values.HeroLevel, x.values.HeroExperience]), box: p.data.items.filter(i => i.group.kind === 'box').length, eq: p.data.items.filter(i => i.group.kind === 'equipped').length }; };
const ids = buf => parts(buf).data.items.filter(i => i.group.kind !== 'shop').map(i => createSync.internals.itemKey(i, parts(buf).raw)).sort();

// ---- server (for the routes) ----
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
  if (!server || server.exitCode !== null || server.signalCode !== null || server.killed) return resolve();
  server.removeAllListeners('exit'); server.on('exit', resolve); server.kill();
});
async function req(method, url, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}` + url, { method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: (res.headers.get('content-type') || '').includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const cli = (extra = [], env = {}) => spawnSync(process.execPath, [path.join(ROOT, 'server', 'sync-saves.js'), ...extra], { env: { ...process.env, DD_GAME: GAME, DD_DATA: DATA, DD_IGNORE_RUNNING_GAME: '1', ...env }, encoding: 'utf8' });

process.exitCode = 3;
async function main() {
  console.log('Work dir:', WORK);

  // ------------------------------------------------------------------
  begin('real saves: format comparison (read only)');
  const r32 = parts(REAL32), r64 = parts(REAL64);
  check('same save version and same unknown header word', REAL32.readUInt32LE(0) === REAL64.readUInt32LE(0) && r32.unknown === r64.unknown, [REAL32.readUInt32LE(0), r32.unknown, r64.unknown]);
  check('same 32 byte preamble and same hero/item layout offsets', r32.raw.subarray(0, 32).equals(r64.raw.subarray(0, 32)) && r32.data.heroes[0].start === r64.data.heroes[0].start &&
    JSON.stringify(r32.data.groups.map(g => [g.kind, g.items.length, g.items[0].start])) === JSON.stringify(r64.data.groups.map(g => [g.kind, g.items.length, g.items[0].start])));
  check('same section length word; only data after the item lists differs in size', r32.raw.readInt32LE(4) === r64.raw.readInt32LE(4) && r32.raw.length !== r64.raw.length, [r32.raw.length, r64.raw.length]);
  check('both parse with the validator without problems', S.check(r32.raw).length === 0 && S.check(r64.raw).length === 0, [S.check(r32.raw), S.check(r64.raw)]);
  console.log(`  (real pair: 32-bit ${r32.data.heroes[0].values.HeroName} L${r32.data.heroes[0].values.HeroLevel} ${r32.data.heroes[0].values.HeroExperience}xp, 64-bit L${r64.data.heroes[0].values.HeroLevel} ${r64.data.heroes[0].values.HeroExperience}xp)`);

  // ------------------------------------------------------------------
  begin('status');
  setTree(REAL32, REAL64, { ta: Date.now() - 600e3, tb: Date.now() - 300e3 });
  let sy = mk(), st = sy.status();
  check('both sides described: hero, level, xp, item counts, modified', st.sides['32'].heroes[0].name === 'Aliz' && st.sides['32'].heroes[0].xp === r32.data.heroes[0].values.HeroExperience && st.sides['64'].heroes[0].xp === r64.data.heroes[0].values.HeroExperience &&
    st.sides['32'].items.box === 5 && st.sides['32'].items.shop === 9 && st.sides['64'].modified > st.sides['32'].modified, st.sides);
  check('not identical, 64-bit newer, copies listed', !st.identical && st.newer === '64' && st.sides['32'].copies.length === 3 && st.sides['32'].copies.every(c => c.same));
  check('overwriting 32 with the newer 64 would lose the 32-bit xp (reported)', st.loss['64to32'].some(m => /further along in the 32-bit/.test(m)) && st.loss['32to64'].some(m => /further along in the 64-bit/.test(m)) === false, st.loss);
  check('merge is possible and takes the hero from the more advanced 32-bit save', st.merge.possible && st.merge.heroes[0].takenFrom === '32' && st.merge.itemsAdded === 0, st.merge);
  check('no sync yet: nothing to undo; auto-sync off', st.canUndo === false && st.lastSync === null && st.autoSync === false);

  // ------------------------------------------------------------------
  begin('merge of the real pair');
  const before = hashes();
  let r = sy.run({ mode: 'merge' });
  check('merge ran, verified, backup named', r.ok && r.action === 'merge' && r.verified && /^sync-\d{8}-\d{6}/.test(r.backup), r);
  const out = rd(mainOf('64'));
  const mp = parts(out);
  check('every copy on both builds holds the same bytes', ALL.every(f => rd(f).equals(out)), ALL.map(f => sha(rd(f)).slice(0, 6)));
  check('Aliz keeps the higher xp; 14 items; same hero count', mp.data.heroes.length === 1 && mp.data.heroes[0].values.HeroExperience === r32.data.heroes[0].values.HeroExperience && mp.data.items.length === 14);
  check('validator (inspect) finds zero problems in the merged real pair', S.check(mp.raw).length === 0);
  check('round trip through save.js: unpack(file).raw re-packs to a loadable file', parts(file(mp.raw, mp.unknown)).raw.equals(mp.raw));
  check('base was the newer (64-bit) save: its trailing data kept, section length consistent', mp.raw.length === r64.raw.length - 0 && mp.raw.readInt32LE(4) === r64.raw.readInt32LE(4));
  const bdir = path.join(BACKUPS, r.backup), man = JSON.parse(rd(path.join(bdir, 'manifest.json')));
  check('backup holds all six original files of both builds', man.files.filter(f => f.index !== null).length === 6 && man.files.every(f => f.index === null || sha(rd(path.join(bdir, String(f.index)))) === before[f.path]));
  check('again: nothing to do', mk().run({ mode: 'merge' }).action === 'none');
  check('undo restores every file byte for byte', (() => { const u = sy.undo(); return u.ok && JSON.stringify(hashes()) === JSON.stringify(before); })());
  check('undone backup is renamed and a before-undo copy exists', fs.readdirSync(BACKUPS).some(n => n.endsWith('-restored')) && fs.readdirSync(BACKUPS).some(n => n.endsWith('-before-undo')));
  check('undo with nothing left refuses', !!throwsRefusal(() => sy.undo(), /no sync to undo/));

  // ------------------------------------------------------------------
  begin('newest wins / direction copies');
  setTree(REAL32, REAL64);
  sy = mk(); const b0 = hashes();
  let e = throwsRefusal(() => sy.run({ mode: 'newest' }), /would lose progress/);
  check('newest (64 -> 32) refuses when it would lose progress, listing what', e && e.overridable === 'loss' && e.issues.length >= 1 && JSON.stringify(hashes()) === JSON.stringify(b0), e && e.issues);
  r = sy.run({ mode: 'newest', acceptLoss: true });
  check('accepted: 64-bit file copied over all three 32-bit copies; 64-bit untouched', r.action === 'copy' && r.from === '64' && copies('32').every(f => rd(f).equals(REAL64)) && copies('64').every((f, i) => sha(rd(f)) === b0[f]), r);
  check('re-parse equals the source', parts(rd(mainOf('32'))).raw.equals(r64.raw) && r.verified);
  check('backup covers both builds (all six files)', JSON.parse(rd(path.join(BACKUPS, r.backup, 'manifest.json'))).files.filter(f => f.index !== null).length === 6);
  sy.undo();
  check('undo restores', JSON.stringify(hashes()) === JSON.stringify(b0));
  r = sy.run({ direction: '32to64', mode: 'newest' });
  check('explicit 32to64 needs no loss confirmation here and copies the 32-bit save', r.action === 'copy' && copies('64').every(f => rd(f).equals(REAL32)) && copies('32').every(f => rd(f).equals(REAL32)), r);
  check('dry run writes nothing and says what it would do', (() => { sy.undo(); const h = hashes(); const d = sy.run({ direction: '64to32', acceptLoss: true, dryRun: true }); return d.dryRun && d.files.length === 3 && JSON.stringify(hashes()) === JSON.stringify(h); })());

  begin('refusals');
  setTree(REAL32, REAL64);
  const h0 = hashes();
  check('game running: refused, nothing written, no backup', (() => { const e2 = throwsRefusal(() => mk({ gameRunning: () => true }).run({ mode: 'merge' }), /Close Dungeon Defenders/); return e2 && JSON.stringify(hashes()) === JSON.stringify(h0) && fs.readdirSync(BACKUPS).length === 0; })());
  check('undo also refused while the game runs', !!throwsRefusal(() => mk({ gameRunning: () => true }).undo(), /Close/));
  setTree(REAL32, REAL64, { ta: 5000000, tb: 5000500 });
  check('same-time saves: "auto" refuses to guess', !!throwsRefusal(() => mk().run({ mode: 'newest' }), /same time/));
  check('bad direction / mode refused', !!throwsRefusal(() => mk().run({ direction: 'x' }), /direction/) && !!throwsRefusal(() => mk().run({ mode: 'x' }), /mode/));
  setTree(REAL32, Buffer.from('garbage'));
  check('a damaged 64-bit save is not used as source; copying the good one over it is allowed', !!throwsRefusal(() => mk().run({ direction: '64to32' }), /could not be read/) && mk().run({ direction: '32to64' }).action === 'copy' && rd(mainOf('64')).equals(REAL32));
  check('merge with a damaged side refuses', (() => { setTree(REAL32, Buffer.from('garbage')); return !!throwsRefusal(() => mk().run({ mode: 'merge' }), /could not be read/); })());

  begin('missing sides');
  setTree(REAL32, null);
  check('64-bit has no save: status says so; auto copies 32 -> 64 creating .dun and .dun.bak and the SteamData copy', (() => {
    const s = mk().status(); const r2 = mk().run({ mode: 'merge' });
    return !s.sides['64'].present && r2.action === 'copy' && r2.from === '32' && copies('64').every(f => rd(f).equals(REAL32));
  })());
  check('undo removes the files the sync created', (() => { mk().undo(); return !fs.existsSync(mainOf('64')) && !fs.existsSync(mainOf('64') + '.bak') && !fs.existsSync(copies('64')[2]) && rd(mainOf('32')).equals(REAL32); })());
  setTree(null, null);
  check('no saves anywhere: nothing to do', mk().run({}).action === 'none');
  setTree(REAL32, REAL64); fs.rmSync(dirOf('64'), { recursive: true });
  check('64-bit folder missing: refuses instead of creating it', !!throwsRefusal(() => mk().run({ direction: '32to64' }), /no 64-bit game folder/) && !fs.existsSync(dirOf('64')));
  setTree(REAL32, REAL32);
  check('identical saves: nothing to do', mk().run({ mode: 'merge' }).action === 'none' && mk().run({}).action === 'none');
  setTree(REAL32, REAL32); fs.rmSync(copies('64')[2]); fs.rmSync(path.dirname(copies('64')[2]), { recursive: true });
  check('side without SteamData: only .dun and .dun.bak are written', (() => { fs.writeFileSync(mainOf('32'), REAL64); fs.writeFileSync(mainOf('32') + '.bak', REAL64); const r2 = mk().run({ direction: '32to64', acceptLoss: true }); return r2.files.length === 2 && !fs.existsSync(path.dirname(copies('64')[2])) && rd(mainOf('64')).equals(REAL64); })());

  begin('write failure rolls back');
  setTree(REAL32, REAL64);
  const h1 = hashes();
  let failed = null;
  try { mk({ hooks: { beforeWrite: (f, n) => { if (n === 2) throw new Error('disk full (simulated)'); } } }).run({ mode: 'merge' }); } catch (x) { failed = x; }
  check('error reported, every file back as before', failed && /put back as they were/.test(failed.message) && JSON.stringify(hashes()) === JSON.stringify(h1), failed && failed.message);
  check('failed backup kept aside and not offered for undo', fs.readdirSync(BACKUPS).some(n => n.endsWith('-failed')) && !mk().status().canUndo);
  failed = null;
  try { mk({ hooks: { afterVerify: () => { throw new Error('verify failed (simulated)'); } } }).run({ direction: '32to64' }); } catch (x) { failed = x; }
  check('failure after writing also rolls back', failed && JSON.stringify(hashes()) === JSON.stringify(h1), failed && failed.message);
  check('no stray .tmp files', ALL.every(f => !fs.existsSync(f + '.tmp')));

  begin('undo safety');
  setTree(REAL32, REAL64); sy = mk();
  sy.run({ mode: 'merge' });
  const played = variant(rd(mainOf('32')), { changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: 15 }] });
  fs.writeFileSync(mainOf('32'), played);
  e = throwsRefusal(() => sy.undo(), /changed after the sync/);
  check('undo refuses when a synced save was changed afterwards (you played)', e && e.overridable === 'changed' && e.issues.length === 1 && rd(mainOf('32')).equals(played));
  check('with force it restores anyway', sy.undo({ force: true }).ok && rd(mainOf('32')).equals(REAL32));

  // ------------------------------------------------------------------
  begin('merge logic (synthetic saves built from the real one)');
  const A = REAL32;
  const T1 = 'DunDefEquipment_Test.Item_One', T2 = 'DunDefEquipment_Test.Item_Two';
  // items: other side has two items this side has not; this side has one the other has not
  const side32 = give(A, T1);
  const side64 = give(give(A, T2), T2);
  let m = planMerge({ build: '32', ...parts(side32) }, { build: '64', ...parts(side64) });
  check('union of boxes: nothing lost, nothing doubled', (() => { const raw = m.raw, d = S.parse(raw); const k = new Set(ids(side32).concat(ids(side64))); return d.items.filter(i => i.group.kind !== 'shop').length === k.size && m.summary.itemsAdded === 2; })(), m.summary);
  check('merged item box count word matches its items, section length grew by exactly the added bytes', (() => { const d = S.parse(m.raw), box = d.groups.find(g => g.kind === 'box'); return m.raw.readInt32LE(box.countAt) === box.items.length && m.raw.readInt32LE(4) === parts(side32).raw.readInt32LE(4) + (m.raw.length - parts(side32).raw.length); })());
  check('merged save passes verification (no new problems) and the validator', (() => { createSync.internals.verifyMerge(m, { build: '32', ...parts(side32) }, { build: '64', ...parts(side64) }); return S.check(m.raw).length === 0; })());
  check('items already on both sides are not duplicated (same ids)', (() => { const x = planMerge({ build: '32', ...parts(side32) }, { build: '64', ...parts(side32) }); return x.same && x.summary.itemsAdded === 0; })());
  // heroes: the other side is further along
  const adv = level(give(A, T1), 14);
  m = planMerge({ build: '32', ...parts(side32) }, { build: '64', ...parts(adv) });
  check('more advanced hero (level 14) replaces the base hero; base-only item stays', (() => { const d = S.parse(m.raw); return d.heroes[0].values.HeroLevel === 14 && m.summary.heroes[0].takenFrom === '64' && d.heroes[0].values.HeroExperience === parts(adv).data.heroes[0].values.HeroExperience; })(), m.summary);
  const lo = level(A, 5);
  m = planMerge({ build: '32', ...parts(A) }, { build: '64', ...parts(lo) });
  check('the less advanced other side changes nothing', m.same && m.summary.heroes[0].takenFrom === '32');
  // tie in level, higher xp wins
  const sameLvl = variant(A, { changes: [{ target: 'hero', id: 0, field: 'HeroExperience', value: parts(A).data.heroes[0].values.HeroExperience + 5 }] });
  m = planMerge({ build: '32', ...parts(A) }, { build: '64', ...parts(sameLvl) });
  check('same level: higher experience wins', S.parse(m.raw).heroes[0].values.HeroExperience === parts(A).data.heroes[0].values.HeroExperience + 5);
  // equipment
  const eqBase = equip(A, 0);           // base wears box item #0
  const eqOther = equip(level(A, 14), 1); // other (more advanced) wears box item #1; item #0 is still in its box
  const pb = { build: '32', ...parts(eqBase) }, po = { build: '64', ...parts(eqOther) };
  check('synthetic equipment fixtures parse as equipped', pb.data.items.filter(i => i.group.kind === 'equipped').length === 1 && po.data.items.filter(i => i.group.kind === 'equipped').length === 1 && pb.data.heroes[0].values.EquipmentCount === 1);
  m = planMerge(pb, po);
  check('hero unit (hero + worn items) replaced as a whole; the displaced worn item goes to the box, no loss, no dupes', (() => {
    const d = S.parse(m.raw), keys = d.items.filter(i => i.group.kind !== 'shop').map(i => createSync.internals.itemKey(i, m.raw));
    const want = new Set([...ids(eqBase), ...ids(eqOther)]);
    return d.heroes[0].values.HeroLevel === 14 && d.heroes[0].values.EquipmentCount === 1 && new Set(keys).size === keys.length && keys.length === want.size && keys.every(k => want.has(k));
  })(), m.summary);
  check('equipment merge passes verification (no problem the inputs did not already have; the synthetic fixtures themselves trigger I7 advice)', (() => { createSync.internals.verifyMerge(m, pb, po); return S.check(m.raw).every(i => i.rule === 'I7'); })(), S.check(m.raw).map(i => i.rule));
  // hero sets that differ
  const renamed = variant(A, { changes: [{ target: 'hero', id: 0, field: 'HeroName', value: 'Other' }] });
  e = (() => { try { planMerge({ build: '32', ...parts(A) }, { build: '64', ...parts(renamed) }); return null; } catch (x) { return x; } })();
  check('hero that exists on one side only: merge refuses with a reason', e && e.merge && /exists only in the 64-bit save/.test(e.message), e && e.message);

  begin('merge through run(): both builds written, all copies');
  setTree(side32, adv, { ta: Date.now() - 100e3, tb: Date.now() - 200e3 });
  sy = mk(); r = sy.run({ mode: 'merge' });
  check('base is the newer (32-bit) save, hero taken from the other', r.summary.base === '32' && r.summary.heroes[0].takenFrom === '64');
  check('all six files identical and equal to the merge', ALL.every(f => rd(f).equals(rd(mainOf('32')))) && summary(rd(mainOf('32'))).heroes[0][1] === 14);
  setTree(side32, renamed, { ta: Date.now() - 100e3, tb: Date.now() - 200e3 });
  e = (() => { try { mk().run({ mode: 'merge' }); } catch (x) { return x; } })();
  check('run(): impossible merge is refused with merge flag, nothing written', e && e.merge && e.refusal && mk().status().canUndo === false);

  // ------------------------------------------------------------------
  begin('command line');
  setTree(REAL32, REAL64);
  let c = cli(['--status']);
  check('--status prints JSON', c.status === 0 && JSON.parse(c.stdout).sides['32'].present);
  c = cli(['--auto', '--quiet'], { DD_FAKE_RUNNING: '1' });
  check('game running: exit 2, message on stderr, nothing written', c.status === 2 && /Close Dungeon Defenders/.test(c.stderr) && fs.readdirSync(BACKUPS).length === 0, [c.status, c.stderr]);
  c = cli(['--auto', '--quiet']);
  check('--auto --quiet merges: exit 0, no output', c.status === 0 && c.stdout === '' && c.stderr === '' && ALL.every(f => rd(f).equals(rd(mainOf('32')))), [c.status, c.stdout, c.stderr]);
  c = cli(['--auto']);
  check('second run: nothing to do, exit 0', c.status === 0 && /already the same/.test(c.stdout), c.stdout);
  setTree(side32, renamed, { ta: Date.now() - 100e3, tb: Date.now() - 200e3 });
  c = cli(['--auto', '--quiet']);
  check('merge impossible and "newest" would lose the renamed hero: exit 2, nothing written', c.status === 2 && /would lose progress/.test(c.stderr) && rd(mainOf('64')).equals(renamed), [c.status, c.stderr]);
  c = cli(['--auto', '--quiet', '--force']);
  check('--force accepts the loss: exit 0, 64-bit now equals the newer 32-bit save', c.status === 0 && rd(mainOf('64')).equals(side32), [c.status, c.stderr]);
  setTree(REAL32, REAL64);
  c = cli(['--64to32', '--newest']);
  check('--64to32 --newest that loses progress: exit 2', c.status === 2);
  c = cli(['--32to64', '--newest']);
  check('--32to64 --newest: exit 0, message', c.status === 0 && /copied 32-bit/.test(c.stdout) && rd(mainOf('64')).equals(REAL32), c.stdout);
  setTree(REAL32, REAL64, { ta: 5000000, tb: 5000100 });
  c = cli(['--auto', '--newest', '--quiet']);
  check('unclear which is newer: exit 2', c.status === 2 && /same time/.test(c.stderr), c.stderr);
  c = spawnSync(process.execPath, [path.join(ROOT, 'server', 'sync-saves.js'), '--auto', '--quiet'], { env: { ...process.env, DD_GAME: path.join(WORK, 'nowhere'), DD_DATA: DATA, DD_IGNORE_RUNNING_GAME: '1' }, encoding: 'utf8' });
  check('no game folder at all: exit 0, nothing to do', c.status === 0, [c.status, c.stderr]);

  begin('batch files');
  const readBat = n => fs.readFileSync(path.join(ROOT, n), 'latin1');
  const LINE = 'if exist "%~dp0data\\auto-sync.on" where node >nul 2>nul && node "%~dp0server\\sync-saves.js" --auto --quiet';
  for (const n of ['Play with Live Editing.bat', 'Play 64-bit with Mods.bat']) {
    const t = readBat(n);
    check(n + ' has the guarded sync line before the game starts, game lines kept', t.includes(LINE) && t.indexOf(LINE) < t.indexOf('start ""') && /DunDefGame\.exe -nostartupmovies/.test(t) && /__COMPAT_LAYER=RunAsInvoker/.test(t));
  }
  // run the guarded line itself (never the real .bat: it starts the game) in a scratch copy of the layout
  const SC = path.join(WORK, 'batchtest'); fs.mkdirSync(path.join(SC, 'server'), { recursive: true }); fs.mkdirSync(path.join(SC, 'data'), { recursive: true });
  fs.writeFileSync(path.join(SC, 'server', 'sync-saves.js'), "require('fs').writeFileSync(process.env.MARK, 'ran ' + process.argv.slice(2).join(' '));");
  fs.writeFileSync(path.join(SC, 'x.bat'), '@echo off\r\n' + LINE + '\r\n');
  const mark = path.join(SC, 'mark.txt');
  const bat = () => spawnSync('cmd', ['/c', path.join(SC, 'x.bat')], { env: { ...process.env, MARK: mark }, encoding: 'utf8' });
  bat(); check('flag file absent (default): the line does nothing', !fs.existsSync(mark));
  fs.writeFileSync(path.join(SC, 'data', 'auto-sync.on'), 'on');
  bat(); check('flag file present: runs sync-saves.js --auto --quiet', fs.existsSync(mark) && fs.readFileSync(mark, 'utf8') === 'ran --auto --quiet');
  fs.rmSync(mark);
  const noNode = spawnSync('cmd', ['/c', path.join(SC, 'x.bat')], { env: { ...process.env, MARK: mark, PATH: process.env.SystemRoot + '\\System32' }, encoding: 'utf8' });
  check('node missing from PATH: the line is skipped silently (no error text, no run)', !fs.existsSync(mark) && noNode.stderr.trim() === '', noNode.stderr);

  // ------------------------------------------------------------------
  begin('routes');
  setTree(REAL32, REAL64);
  for (const rel of ['UDKGame/CookedPCConsole/Startup_INT.upk', 'UDKGame/Config/UDKDundef.ini']) {
    const dst = path.join(GAME, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(path.join(REAL, rel), dst);
  }
  await start();
  let q = await req('GET', '/api/sync');
  check('GET /api/sync: status with merge preview using the server\'s catalog', q.status === 200 && q.data.both && !q.data.identical && q.data.merge.possible && q.data.running === false && q.data.autoSync === false, q.data);
  check('other pages untouched: /api/save still serves the newest save', (await req('GET', '/api/save')).status === 200);
  q = await req('POST', '/api/sync', { direction: 'auto', mode: 'newest' });
  check('POST newest that would lose progress: 400 with overridable loss and the list', q.status === 400 && q.data.overridable === 'loss' && q.data.issues.length >= 1, q.data);
  q = await req('POST', '/api/sync', { direction: 'auto', mode: 'merge' });
  check('POST merge: ok, verified, both builds equal', q.status === 200 && q.data.ok && q.data.verified && ALL.every(f => rd(f).equals(rd(mainOf('32')))), q.data);
  q = await req('GET', '/api/sync');
  check('status after: identical, can undo, last sync recorded', q.data.identical && q.data.canUndo && q.data.lastSync.mode === 'merge', q.data.lastSync);
  q = await req('POST', '/api/sync/undo', {});
  check('POST undo restores the originals', q.status === 200 && rd(mainOf('32')).equals(REAL32) && rd(mainOf('64')).equals(REAL64), q.data);
  q = await req('POST', '/api/sync/auto', { on: true });
  check('auto toggle on writes the flag file', q.status === 200 && q.data.autoSync === true && fs.existsSync(FLAG));
  q = await req('POST', '/api/sync/auto', { on: false });
  check('auto toggle off removes it', q.data.autoSync === false && !fs.existsSync(FLAG));
  check('auto toggle needs a boolean', (await req('POST', '/api/sync/auto', { on: 'yes' })).status === 400);
  check('item editor undo list is not disturbed by sync backups', (await req('GET', '/api/save')).data.backups === 0);
  await stop();

  begin('real game untouched');
  check('the real saves (read for fixtures) were not changed', JSON.stringify(realTree()) === realSnapshot && sha(rd(realFile('Win32/DunDefHeroes.dun'))) === realBefore.a && sha(rd(realFile('Win64/DunDefHeroes.dun'))) === realBefore.b);
}

main().catch(e => { check('test run finished', false, e.stack); }).finally(async () => {
  await stop();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(failed.map(f => ` - ${f.section} / ${f.name}`).join('\n'));
  if (!args.includes('--keep')) fs.rmSync(path.join(WORK, 'game', 'UDKGame'), { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
});
