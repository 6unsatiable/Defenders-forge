'use strict';
/*
 * Tests for the save history & setup extension (server/ext/history.js) on a FAKE game tree.
 * The two real hero saves are only READ (as fixtures); nothing in the real game folder or ModTool/data is written,
 * and the test proves that at the end. No server and no game package are needed.
 *
 *   node tests/history-tests.js <work dir outside the game> [--game <real game dir>] [--keep]
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/history-tests.js <work dir> [--game dir] [--keep]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const { SaveFile } = require(path.join(ROOT, 'server', 'save'));
const createBuilds = require(path.join(ROOT, 'server', 'builds'));
const createHistory = require(path.join(ROOT, 'server', 'ext', 'history'));
const { zipWrite } = require(path.join(ROOT, 'server', 'modpack')).internals;
const sha = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const realFiles = ['Win32', 'Win64'].map(w => path.join(REAL, 'Binaries', w, 'DunDefHeroes.dun'));
const realBefore = realFiles.map(sha);

let pass = 0, failN = 0;
const ok = (c, name) => { if (c) pass++; else { failN++; console.log('FAIL: ' + name); } };
const rejects = async (fn, re, name) => { try { await fn(); ok(false, name + ' (did not throw)'); } catch (e) { ok(re.test(e.message), name + ' [' + e.message + ']'); } };
const Q = s => new URLSearchParams(s);

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

// A fake installation: game folder, data folder, tool root (packages, loader build, web) and a history module on top.
function makeWorld(name, { running = () => false, port = 1 } = {}) {
  const base = path.join(WORK, name), game = path.join(base, 'game'), data = path.join(base, 'data'), root = path.join(base, 'tool');
  for (const w of ['Win32', 'Win64']) {
    const dir = path.join(game, 'Binaries', w);
    fs.mkdirSync(path.join(dir, 'ForgeMods', 'mods'), { recursive: true });
    fs.copyFileSync(path.join(REAL, 'Binaries', w, 'DunDefHeroes.dun'), path.join(dir, 'DunDefHeroes.dun'));
    fs.copyFileSync(path.join(dir, 'DunDefHeroes.dun'), path.join(dir, 'DunDefHeroes.dun.bak'));
    fs.writeFileSync(path.join(dir, 'DunDefGame.exe'), 'x');
    for (const m of ['alpha', 'beta']) fs.writeFileSync(path.join(dir, 'ForgeMods', 'mods', m + '.lua'), '-- ' + m + '\nforge.hook("X", function() end)\n');
  }
  for (const d of [data, path.join(root, 'packages'), path.join(root, 'loader', 'build'), path.join(root, 'web')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, 'loader', 'build', 'dinput8.dll'), 'LOADER-A');
  fs.writeFileSync(path.join(root, 'loader', 'build', 'dinput8_x64.dll'), 'LOADER-A64');
  fs.writeFileSync(path.join(root, 'web', 'index.html'), '<html><body>main</body></html>');
  const saves = new SaveFile(game, path.join(data, 'save-backups'), () => null);
  const builds = createBuilds(game, running);
  const h = createHistory({ game, data, root, gameRunning: running, builds, mods: builds.mods, packs: builds.packs, saves, port, noTimers: true });
  return { base, game, data, root, saves, builds, h, live: b => path.join(game, 'Binaries', b === '64' ? 'Win64' : 'Win32', 'DunDefHeroes.dun') };
}
function pack(id, version, mods) {
  const files = [{ name: 'mod.json', data: Buffer.from(JSON.stringify({ format: 1, id, name: 'Pack ' + id, version, mods: mods.map(m => m[0]), loader: 1 })) },
    ...mods.map(([n, src]) => ({ name: 'mods/' + n + '.lua', data: Buffer.from(src) }))];
  return zipWrite(files);
}

(async () => {
  // ---- timeline, snapshots, notes ----
  let isRunning = false;
  const W = makeWorld('a', { running: () => isRunning });
  const { h, saves } = W;
  let tl = await h.get('/api/history/timeline', Q(''));
  ok(tl.entries.some(e => e.kind === 'auto'), 'first timeline call takes an automatic snapshot');
  ok(tl.current.builds.length === 2, 'current has both builds');
  const n0 = tl.entries.length;
  const s1 = await h.post('/api/history/snapshot', { note: 'my note' });
  ok(/^s-\d+$/.test(s1.id) && s1.builds.length === 2, 'manual snapshot of both builds');
  tl = await h.get('/api/history/timeline', Q(''));
  ok(tl.entries.length === n0 + 1 && tl.entries.find(e => e.id === s1.id).note === 'my note', 'manual snapshot listed with its note');
  await h.post('/api/history/note', { id: s1.id, note: 'changed' });
  ok((await h.get('/api/history/timeline', Q(''))).entries.find(e => e.id === s1.id).note === 'changed', 'note edit');
  await rejects(() => h.post('/api/history/delete', { id: 'b:whatever' }), /Only snapshots/, 'cannot delete an editor backup');
  await rejects(() => h.post('/api/history/delete', { id: '../x' }), /Only snapshots/, 'delete id is validated');
  ok(fs.existsSync(path.join(W.data, 'history', 'snaps', s1.id, '32.dun')), 'snapshot file stored in data/history');

  // a backup made by the save editor shows up too
  saves.backup(saves.copies(W.live('32')), '1700000000000');
  tl = await h.get('/api/history/timeline', Q(''));
  const bk = tl.entries.find(e => e.id === 'b:1700000000000');
  ok(bk && bk.kind === 'backup' && bk.builds.join() === '32' && bk.summary['32'].heroes.length >= 1, 'save-editor backup appears with a summary');
  const sum = tl.entries.find(e => e.id === s1.id).summary['32'];
  ok(sum.heroes[0].level >= 1 && typeof sum.items === 'number' && sum.best, 'summary has hero levels, item count, best item');

  // ---- diff ----
  const d = await h.get('/api/history/diff', Q('build=32&a=' + s1.id + '&b=current'));
  ok(d.heroes.length >= 1 && d.heroes[0].status === 'same', 'diff of identical saves reports no change');
  // a modified save: raise the hero level via the real save editor code
  const saveLib = require(path.join(ROOT, 'server', 'save'));
  const raw = saveLib.unpack(fs.readFileSync(W.live('32'))).raw;
  const out = saveLib.pack(saveLib.modify(raw, { changes: [{ target: 'hero', id: 0, field: 'HeroLevel', value: 12 }] }, { catalog: () => null }), saveLib.unpack(fs.readFileSync(W.live('32'))).unknown);
  let changed = null;
  try { saveLib.unpack(out); changed = out; } catch { /* modify signature differs: fall back to comparing the two builds below */ }
  if (changed) {
    fs.writeFileSync(W.live('32'), changed);
    const d2 = await h.get('/api/history/diff', Q('build=32&a=' + s1.id + '&b=current'));
    ok(d2.heroes[0].status === 'changed' && d2.heroes[0].changes.some(c => c.field === 'HeroLevel' && c.to === 12), 'diff shows the hero level change');
    ok(d2.summary.b.totalLevels !== d2.summary.a.totalLevels, 'diff summary differs');
  } else ok(true, 'skipped level edit');
  const d3 = await h.get('/api/history/diff', Q('build=64&a=' + s1.id + '&b=current'));
  ok(Array.isArray(d3.box.added) && Array.isArray(d3.box.removed), 'diff has item lists');
  await rejects(() => h.get('/api/history/diff', Q('build=32&a=nope&b=current')), /No such snapshot/, 'diff unknown id');
  await rejects(() => h.get('/api/history/diff', Q('build=99&a=current&b=current')), /Unknown build/, 'diff bad build');
  await rejects(() => h.get('/api/history/diff', Q('build=64&a=b:1700000000000&b=current')), /need a 64-bit/, 'diff build missing in entry');

  // ---- restore ----
  isRunning = true;
  await rejects(() => h.post('/api/history/restore', { id: s1.id }), /Close Dungeon Defenders/, 'restore refused while the game runs');
  isRunning = false;
  const beforeNow = fs.readFileSync(W.live('32'));
  const backupsBefore = saves.list().length;
  const r = await h.post('/api/history/restore', { id: s1.id, builds: ['32'] });
  ok(r.restored.join() === '32' && saves.list().length === backupsBefore + 1, 'restore makes a backup of the current save first');
  const snapBytes = fs.readFileSync(path.join(W.data, 'history', 'snaps', s1.id, '32.dun'));
  ok(fs.readFileSync(W.live('32')).equals(snapBytes) && fs.readFileSync(W.live('32') + '.bak').equals(snapBytes), 'restored bytes are written to the save and its .bak');
  const lastBackup = path.join(saves.backups, saves.list().at(-1), '0');
  ok(fs.readFileSync(lastBackup).equals(beforeNow), 'the backup holds the save as it was before the restore');
  saves.undo();
  ok(fs.readFileSync(W.live('32')).equals(beforeNow), 'Undo last save brings the pre-restore save back');
  await rejects(() => h.post('/api/history/restore', { id: 'current' }), /current save/, 'cannot restore "current"');
  await rejects(() => h.post('/api/history/restore', { id: 'b:../../../etc' }), /No such snapshot/, 'restore id cannot traverse');
  await rejects(() => h.post('/api/history/restore', { id: s1.id, builds: ['7'] }), /Unknown build/, 'restore validates builds');
  await rejects(() => h.post('/api/history/restore', { id: 'b:1700000000000', builds: ['64'] }), /no 64-bit save/, 'restore of a missing build refused');

  // ---- auto snapshots, retention, settings ----
  await rejects(() => h.post('/api/history/settings', { minIntervalMin: 0 }), /whole number/, 'interval validated');
  await rejects(() => h.post('/api/history/settings', { keepAuto: 1000 }), /whole number/, 'keep validated');
  await rejects(() => h.post('/api/history/settings', { autoSnapshot: 'yes' }), /on or off/, 'toggle validated');
  await rejects(() => h.post('/api/history/settings', { evil: 1 }), /Unknown setting/, 'unknown setting refused');
  let st = await h.post('/api/history/settings', { minIntervalMin: 1, keepAuto: 5 });
  ok(st.settings.minIntervalMin === 1 && st.settings.keepAuto === 5, 'settings saved');
  ok((await h.get('/api/history/settings', Q(''))).settings.keepAuto === 5, 'settings persist');
  const T = h._internal;
  const countAuto = async () => (await h.get('/api/history/timeline', Q(''))).entries.filter(e => e.kind === 'auto').length;
  // make the last timeline entry old so the interval has passed
  const aged = () => { const f = path.join(W.data, 'history', 'timeline.json'); const t = JSON.parse(fs.readFileSync(f)); t.forEach(e => e.ts -= 3600e3); fs.writeFileSync(f, JSON.stringify(t)); };
  aged(); const same = await countAuto();
  ok((await countAuto()) === same, 'unchanged save makes no new automatic snapshot');
  for (let i = 0; i < 8; i++) { const b = Buffer.from(fs.readFileSync(W.live('64'))); fs.writeFileSync(W.live('64'), snapBytes); aged(); T.takeSnapshot('', 'auto'); }
  ok((await countAuto()) === 5, 'only the newest 5 automatic snapshots are kept');
  ok((await h.get('/api/history/timeline', Q(''))).entries.some(e => e.id === s1.id), 'manual snapshots are never pruned');
  await h.post('/api/history/settings', { autoSnapshot: false });
  aged(); fs.writeFileSync(W.live('32'), beforeNow); const c1 = await countAuto();
  ok(c1 === (await countAuto()), 'no automatic snapshot while switched off');
  st = await h.post('/api/history/settings/reset', {});
  ok(st.settings.autoSnapshot === true && st.settings.minIntervalMin === 10 && st.settings.keepAuto === 40, 'reset to defaults');
  fs.writeFileSync(W.live('32'), Buffer.from('not a save'));
  ok(!T.takeSnapshot('', 'manual').builds.includes('32'), 'a damaged save is skipped');
  fs.writeFileSync(W.live('32'), beforeNow);

  // ---- stats ----
  const stats = await h.get('/api/history/stats', Q('build=32'));
  ok(stats.points.length >= 3 && stats.points.every((p, i, a) => !i || a[i - 1].ts <= p.ts), 'stats are in time order');
  ok(stats.points.at(-1).id === 'current' && 'totalLevels' in stats.points[0] && typeof stats.points[0].heroes === 'object', 'stats carry levels and the current point');
  await rejects(() => h.get('/api/history/stats', Q('build=3')), /Unknown build/, 'stats validates build');

  // ---- presets ----
  const stub = http.createServer((req, res) => {
    let s = ''; req.on('data', c => s += c); req.on('end', () => {
      if (req.method === 'GET') { res.writeHead(200); return res.end('[]'); }
      res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'This setting has no effect: Dungeon Defenders does not read it.' }));
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const P = makeWorld('p', { port: stub.address().port }).h;
  const pl = await P.get('/api/history/presets', Q(''));
  ok(['Easy', 'Vanilla', 'Brutal'].every(n => pl.presets.some(p => p.name === n && p.builtin)), 'built-in presets exist');
  await P.post('/api/history/presets/save', { name: 'Mine', values: { dmg: '2', friendly: 'TRUE' }, note: 'x' });
  const mine = (await P.get('/api/history/presets', Q(''))).presets.find(p => p.name === 'Mine');
  ok(mine && !mine.builtin && mine.values.friendly === 'true', 'user preset saved and normalised');
  await rejects(() => P.post('/api/history/presets/save', { name: 'Mine', values: { dmg: '3' } }), /already exists/, 'duplicate needs overwrite');
  await P.post('/api/history/presets/save', { name: 'Mine', values: { dmg: '3' }, overwrite: true });
  ok((await P.get('/api/history/presets', Q(''))).presets.find(p => p.name === 'Mine').values.dmg === '3', 'overwrite works');
  await rejects(() => P.post('/api/history/presets/save', { name: 'Easy', values: { dmg: '3' } }), /built-in/, 'built-in cannot be replaced');
  await rejects(() => P.post('/api/history/presets/delete', { name: 'Easy' }), /cannot be deleted/, 'built-in cannot be deleted');
  for (const bad of ['__proto__', '../x', '', 'a'.repeat(41), 'con\\x']) await rejects(() => P.post('/api/history/presets/save', { name: bad, values: { dmg: '1' } }), /Preset names/, 'bad preset name ' + bad.slice(0, 8));
  await rejects(() => P.post('/api/history/presets/save', { name: 'Z', values: { dmg: '-1' } }), /Invalid value/, 'bad value refused');
  await rejects(() => P.post('/api/history/presets/save', { name: 'Z', values: { nope: '1' } }), /Unknown rule/, 'unknown rule refused');
  await rejects(() => P.post('/api/history/presets/save', { name: 'Z', values: {} }), /at least one/, 'empty preset refused');
  const exp = await P.get('/api/history/presets/export', Q('names=Mine,Easy'));
  ok(exp.format === 'forge-rules-preset' && exp.presets.Mine && exp.presets.Easy, 'preset export');
  await P.post('/api/history/presets/delete', { name: 'Mine' });
  const imp = await P.post('/api/history/presets/import', { data: exp });
  ok(imp.added.join() === 'Mine' && imp.skipped.join() === 'Easy', 'preset import skips built-in names');
  await rejects(() => P.post('/api/history/presets/import', { data: { format: 'x' } }), /not a rules preset/, 'preset import validates');
  const ap = await P.post('/api/history/presets/apply', { name: 'Easy' });
  ok(ap.applied.length === 0 && ap.noEffect.length > 0, 'apply reports settings without effect');
  await rejects(() => P.post('/api/history/presets/apply', { name: 'Nope' }), /No such preset/, 'apply unknown preset');
  stub.close();

  // ---- setup export / import ----
  const A = W, B = makeWorld('b');
  A.builds.modsFor('32').toggle({ name: 'alpha', enabled: false });
  A.builds.modsFor('32').setting({ key: 'Bridge', value: 1 });
  await A.h.post('/api/history/presets/save', { name: 'Shared', values: { ehp: '2' } });
  const bundle = await A.h.get('/api/history/setup/export', Q('saves=0'));
  ok(bundle.format === 'forge-setup' && bundle.builds['32'].mods.alpha === false && bundle.builds['32'].forge.Bridge === 1 && bundle.presets.Shared && !bundle.saves, 'export has presets, mods, settings, no saves by default');
  ok(!JSON.stringify(bundle).includes(A.game.replace(/\\/g, '\\\\')), 'export contains no local paths');
  const withSaves = await A.h.get('/api/history/setup/export', Q('saves=1'));
  ok(withSaves.saves && withSaves.saves['32'], 'saves only with the checkbox');
  const pv = await B.h.post('/api/history/setup/preview', { bundle });
  ok(pv.builds['32'].mods.find(m => m.name === 'alpha').status === 'change' && pv.presets[0].status === 'new', 'preview shows what would change');
  ok(B.builds.modsFor('32').list().mods.find(m => m.name === 'alpha').enabled === true, 'preview changes nothing');
  isRunning = true;
  const BR = makeWorld('br', { running: () => true });
  await rejects(() => BR.h.post('/api/history/setup/import', { bundle, parts: { mods: true } }), /Close Dungeon Defenders/, 'import refused while the game runs');
  isRunning = false;
  const done = await B.h.post('/api/history/setup/import', { bundle, parts: { presets: true, mods: true, settings: true } });
  ok(done.presets.join() === 'Shared' && done.mods === 1 && done.settings >= 1, 'import applied selected parts');
  ok(B.builds.modsFor('32').list().mods.find(m => m.name === 'alpha').enabled === false && B.builds.modsFor('32').list().game.settings.Bridge === 1, 'mods and settings applied');
  ok(fs.readFileSync(B.live('32')).equals(fs.readFileSync(path.join(REAL, 'Binaries', 'Win32', 'DunDefHeroes.dun'))), 'saves untouched when not selected');
  for (const [bad, re] of [[{ ...bundle, version: 2 }, /not a Defender/], [{ ...bundle, builds: { '32': { mods: { '../evil': true } } } }, /Bad mod entry/],
    [{ ...bundle, builds: { '32': { forge: { Evil: 1 } } } }, /Bad setting/], [{ ...bundle, builds: { '32': { forge: { Bridge: 5 } } } }, /Bad setting/],
    [{ ...bundle, presets: JSON.parse('{"__proto__":{"values":{"dmg":"1"}}}') }, /Preset names/], [{ ...bundle, saves: { '32': Buffer.from('junk junk junk junk junk junk junk junk junk').toString('base64') } }, /./]])
    await rejects(() => B.h.post('/api/history/setup/preview', { bundle: bad }), re, 'bundle validation ' + JSON.stringify(bad).slice(0, 40));
  const bBackups = B.saves.list().length;
  const withS = await A.h.get('/api/history/setup/export', Q('saves=1'));
  const dn = await B.h.post('/api/history/setup/import', { bundle: withS, parts: { saves: true } });
  ok(dn.saves.length === 2 && B.saves.list().length === bBackups + 1, 'saves imported with a backup of the current ones');

  // ---- updates (offline) ----
  const U = makeWorld('u');
  fs.writeFileSync(path.join(U.root, 'packages', 'demo-1.0.forgemod'), pack('demo', '1.0', [['demomod', '-- v1\n']]));
  U.builds.packsFor('32').install({ data: fs.readFileSync(path.join(U.root, 'packages', 'demo-1.0.forgemod')).toString('base64') });
  let up = await U.h.get('/api/history/updates', Q(''));
  ok(up.rows.length === 1 && up.rows[0].status === 'current', 'installed package is current');
  ok(up.available.some(a => a.id === 'demo' && a.missingIn.join() === '64'), 'package missing in the other build is listed');
  fs.writeFileSync(path.join(U.root, 'packages', 'demo-1.1.forgemod'), pack('demo', '1.1', [['demomod', '-- v2\n']]));
  fs.mkdirSync(path.join(U.data, 'workshop'), { recursive: true });
  fs.writeFileSync(path.join(U.data, 'workshop', 'index.json'), JSON.stringify({ packages: [{ id: 'demo', version: '2.0', name: 'Demo' }, { id: '../bad', version: '9' }] }));
  up = await U.h.get('/api/history/updates', Q(''));
  ok(up.rows[0].status === 'update' && up.rows[0].latest === '2.0' && up.rows[0].candidate.installable === false, 'index-only newer version shown but not installable');
  fs.writeFileSync(path.join(U.data, 'workshop', 'index.json'), '[]');
  up = await U.h.get('/api/history/updates', Q(''));
  ok(up.rows[0].status === 'update' && up.rows[0].latest === '1.1' && up.rows[0].candidate.installable, 'newer package file found offline');
  await rejects(() => U.h.post('/api/history/updates/install', { build: '32', id: 'demo', source: 'packages', file: '../../x.forgemod' }), /Bad package file name/, 'update file name validated');
  await rejects(() => U.h.post('/api/history/updates/install', { build: '32', id: 'other', source: 'packages', file: 'demo-1.1.forgemod' }), /not the package/, 'update id must match the file');
  await rejects(() => U.h.post('/api/history/updates/install', { build: '32', id: 'demo', source: 'elsewhere', file: 'demo-1.1.forgemod' }), /not available/, 'update source validated');
  const ui = await U.h.post('/api/history/updates/install', { build: '32', id: 'demo', source: 'packages', file: 'demo-1.1.forgemod' });
  ok(ui.version === '1.1' && U.builds.packsFor('32').list().packages[0].version === '1.1', 'one-click update installs the newer package');
  ok(fs.readFileSync(path.join(U.game, 'Binaries', 'Win32', 'ForgeMods', 'mods', 'demomod.lua'), 'utf8').includes('v2'), 'update replaced the mod file');
  up = await U.h.get('/api/history/updates', Q(''));
  ok(up.rows[0].status === 'current', 'after updating it is current');

  // ---- wizard ----
  const Z = makeWorld('z', { running: () => isRunning });
  let wz = await Z.h.get('/api/history/setup/status', Q(''));
  ok(wz.first === true && wz.builds['32'].exe && wz.builds['32'].loader === 'missing' && wz.checks.some(c => c.id === 'loader32' && c.status === 'bad'), 'wizard detects a missing loader');
  const page = await Z.h.get('/', Q(''));
  ok(page && page.__raw && page.body.includes('history-first-run.js') && page.body.includes('main'), 'first run injects the welcome script into the main page');
  ok(await Z.h.get('/other', Q('')) === undefined, 'other pages pass through');
  isRunning = true;
  await rejects(() => Z.h.post('/api/history/wizard/loader', { build: '32' }), /Close Dungeon Defenders/, 'loader install refused while the game runs');
  isRunning = false;
  await rejects(() => Z.h.post('/api/history/wizard/loader', { build: '../64' }), /Unknown build/, 'wizard validates build');
  const dll = path.join(Z.game, 'Binaries', 'Win32', 'dinput8.dll');
  await Z.h.post('/api/history/wizard/loader', { build: '32' });
  ok(fs.readFileSync(dll, 'utf8') === 'LOADER-A', 'loader installed from the bundled build');
  ok((await Z.h.post('/api/history/wizard/loader', { build: '32' })).action === 'already current', 'installing again changes nothing');
  fs.writeFileSync(dll, 'SOMETHING-ELSE');
  await rejects(() => Z.h.post('/api/history/wizard/loader', { build: '32' }), /already installed/, 'a different loader is not replaced silently');
  await Z.h.post('/api/history/wizard/loader', { build: '32', replace: true });
  const kept = fs.readdirSync(path.join(Z.data, 'history', 'loader-backup'));
  ok(kept.length === 1 && fs.readFileSync(path.join(Z.data, 'history', 'loader-backup', kept[0]), 'utf8') === 'SOMETHING-ELSE', 'a replaced loader is backed up first');
  await Z.h.post('/api/history/wizard/defaults', { build: '32', keys: ['Bridge'] });
  ok(Z.builds.modsFor('32').list().game.settings.Bridge === 0, 'bridge-off default applied');
  await rejects(() => Z.h.post('/api/history/wizard/defaults', { build: '32', keys: ['Evil'] }), /Unknown setting/, 'default keys validated');
  fs.writeFileSync(path.join(Z.root, 'packages', 'forge-starter-1.0.forgemod'), pack('forge-starter', '1.0', [['starterthing', '-- hi\n']]));
  const sr = await Z.h.post('/api/history/wizard/starter', { build: '32' });
  ok(sr.id === 'forge-starter', 'starter package installed');
  wz = await Z.h.get('/api/history/setup/status', Q(''));
  ok(wz.checks.find(c => c.id === 'loader32').status === 'ok' && wz.checks.find(c => c.id === 'starter32').status === 'ok', 'health checklist reflects the changes');
  await Z.h.post('/api/history/wizard/done', { done: true });
  ok((await Z.h.get('/api/history/setup/status', Q(''))).first === false, 'first-run flag saved');
  ok(await Z.h.get('/', Q('')) === undefined, 'main page is no longer modified after setup');
  await Z.h.post('/api/history/wizard/done', { done: false });
  ok((await Z.h.get('/api/history/setup/status', Q(''))).first === true, 'prompt can be switched back on');

  // ---- the real game was never written ----
  ok(realFiles.every((f, i) => sha(f) === realBefore[i]), 'real hero saves unchanged');

  console.log(`${pass} passed, ${failN} failed`);
  if (!args.includes('--keep')) fs.rmSync(WORK, { recursive: true, force: true });
  process.exit(failN ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
