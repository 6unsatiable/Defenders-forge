'use strict';
// Tests for server/ext/savebackup.js on a fake game tree:  node tests/savebackup-tests.js <work dir outside the game>
const fs = require('fs');
const path = require('path');
const work = process.argv[2];
if (!work) { console.error('usage: node tests/savebackup-tests.js <work dir>'); process.exit(2); }
const ROOT = path.resolve(__dirname, '..');
if (path.resolve(work).toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
const game = path.join(work, 'game'), data = path.join(work, 'data');
for (const w of ['Win32', 'Win64']) { fs.mkdirSync(path.join(game, 'Binaries', w, 'SteamData'), { recursive: true }); }
const dun = b => path.join(game, 'Binaries', b === '32' ? 'Win32' : 'Win64', 'DunDefHeroes.dun');
fs.writeFileSync(dun('32'), 'save-A'); fs.writeFileSync(dun('32') + '.bak', 'bak-A'); fs.writeFileSync(path.join(game, 'Binaries', 'Win32', 'SteamData', 'DunDefHeroes.dun'), 'steam-A');
fs.writeFileSync(dun('64'), 'save-64');
let running = false;
const mod = require('../server/ext/savebackup')({ game, data, gameRunning: () => running, noTimers: true });
let pass = 0, bad = 0;
const check = (n, ok, d) => { if (ok) pass++; else { bad++; console.log('  FAIL ' + n + (d !== undefined ? ': ' + JSON.stringify(d) : '')); } };
const I = mod.internals;

let r = I.backup('32', 'manual');
check('manual backup made', r.id && r.files === 3, r);
check('backup holds the 3 files', fs.readFileSync(path.join(data, 'autobackups', '32', r.id, 'SteamData', 'DunDefHeroes.dun'), 'utf8') === 'steam-A');
r = I.backup('32', 'game-start');
check('auto backup of identical content still made when newest is manual? (dedupe vs newest)', r.skipped || r.id, r);
fs.writeFileSync(dun('32'), 'save-B');
r = I.backup('32', 'game-start');
check('changed save is backed up', r.id, r);
r = I.backup('32', 'game-start');
check('unchanged save is skipped', r.skipped && /not changed/.test(r.skipped), r);
// prune
mod.post('/api/savebackup/config', { keep: 2 });
for (let i = 0; i < 5; i++) { fs.writeFileSync(dun('32'), 'save-' + i); I.backup('32', 'game-start'); }
let l = I.list('32');
check('only newest 2 auto backups kept', l.filter(x => x.auto).length === 2, l.map(x => x.id));
check('manual backup never pruned', l.filter(x => x.label === 'manual').length === 1);
try { mod.post('/api/savebackup/config', { keep: 0 }); check('keep=0 rejected', false); } catch (e) { check('keep=0 rejected', /1 to 200/.test(e.message)); }
// restore
const manual = l.find(x => x.label === 'manual');
running = true;
try { mod.post('/api/savebackup/restore', { build: '32', id: manual.id }); check('restore refused while the game runs', false); } catch (e) { check('restore refused while the game runs', /running/.test(e.message)); }
check('file untouched after refusal', fs.readFileSync(dun('32'), 'utf8') === 'save-4');
running = false;
r = mod.post('/api/savebackup/restore', { build: '32', id: manual.id });
check('restore ok', r.restored === manual.id && r.safety, r);
check('main file restored', fs.readFileSync(dun('32'), 'utf8') === 'save-A');
check('bak and steam restored', fs.readFileSync(dun('32') + '.bak', 'utf8') === 'bak-A' && fs.readFileSync(path.join(game, 'Binaries', 'Win32', 'SteamData', 'DunDefHeroes.dun'), 'utf8') === 'steam-A');
check('pre-restore backup holds the previous file', fs.readFileSync(path.join(data, 'autobackups', '32', r.safety, 'DunDefHeroes.dun'), 'utf8') === 'save-4');
check('no temp files left', !fs.existsSync(dun('32') + '.forge-tmp'));
// damaged backup refused, nothing written
fs.writeFileSync(path.join(data, 'autobackups', '32', manual.id, 'DunDefHeroes.dun'), 'tampered');
fs.writeFileSync(dun('32'), 'current');
try { mod.post('/api/savebackup/restore', { build: '32', id: manual.id }); check('damaged backup refused', false); } catch (e) { check('damaged backup refused', /damaged/.test(e.message)); }
check('current file untouched after damaged backup', fs.readFileSync(dun('32'), 'utf8') === 'current');
for (const bad2 of ['../x', 'zz', '20200101-000000-../a']) { try { mod.post('/api/savebackup/restore', { build: '32', id: bad2 }); check('bad id ' + bad2, false); } catch (e) { check('bad id ' + bad2 + ' rejected', /Bad backup id/.test(e.message)); } }
try { mod.post('/api/savebackup/delete', { build: '32', id: '../../x' }); check('delete traversal', false); } catch (e) { check('delete traversal rejected', /Bad backup id/.test(e.message)); }
r = mod.post('/api/savebackup/delete', { build: '32', id: manual.id });
check('delete ok', r.deleted && !fs.existsSync(path.join(data, 'autobackups', '32', manual.id)));
// 64 without steam copy
r = I.backup('64', 'manual'); check('64-bit backup with only the main file', r.files === 1, r);
fs.unlinkSync(dun('64'));
r = I.backup('64', 'manual'); check('missing save is skipped, not an error', !!r.skipped, r);
// state
const s = mod.get('/api/savebackup/state', new URLSearchParams('build=32'));
check('state lists backups and config', s.backups.length > 0 && s.config.keep === 2 && s.gameRunning === false, s.config);
// watcher transition
const mod2 = require('../server/ext/savebackup')({ game, data, gameRunning: () => running, noTimers: true });
fs.writeFileSync(dun('32'), 'game-run-save');
running = false; mod2.internals.tick(); const before = I.list('32')[0].id;
running = true; mod2.internals.tick();
const after = I.list('32')[0]; check('game start triggers a backup', after.id !== before && after.label === 'game-start');
mod2.internals.tick();
check('no second backup while it keeps running', I.list('32')[0].id === after.id);
// cli
mod2.post('/api/savebackup/config', { enabled: false });
running = false; mod2.internals.tick(); const b2 = I.list('32')[0].id; fs.writeFileSync(dun('32'), 'x2'); running = true; mod2.internals.tick();
check('disabled: no backup at game start', I.list('32')[0].id === b2);
console.log(`savebackup tests: ${pass} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
