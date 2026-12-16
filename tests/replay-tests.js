'use strict';
/*
 * Offline tests for the replay viewer extension (server/ext/replay.js, web/replay.html, web/replay-page.js). No game, no network.
 *   node tests/replay-tests.js <work dir outside the game>
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const work = process.argv[2] && path.resolve(process.argv[2]);
if (!work) { console.error('usage: node tests/replay-tests.js <work dir outside the game>'); process.exit(2); }
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) { if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`); } }
const rejects = async (fn, re) => { try { await fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

const replay = require('../server/ext/replay.js');
const { sanitize, generateReplay, stats, summary, parseFilter, TYPES } = replay.internals;
const FORGE = path.join(work, 'game', 'Binaries', 'Win32', 'ForgeMods'), MODS = path.join(FORGE, 'mods'), DIR = path.join(FORGE, 'replays');
fs.mkdirSync(MODS, { recursive: true });
let running = false;
const ctx = { data: path.join(work, 'data'), gameRunning: () => running, builds: { normBuild: b => (String(b) === '64' ? '64' : '32'), modsFor: () => ({ paths: { FORGE, MODS, INI: path.join(FORGE, 'forge.ini'), LOADER: path.join(FORGE, '..', 'dinput8.dll') } }) } };
const Q = o => new URLSearchParams(o);
const F = o => parseFilter(Q(o));

(async () => {
  begin('generator');
  const r1 = generateReplay(2), r1b = generateReplay(2), r2 = generateReplay(3);
  check('deterministic per seed', JSON.stringify(r1) === JSON.stringify(r1b) && JSON.stringify(r1) !== JSON.stringify(r2));
  check('realistic content', r1.events.length > 40 && r1.players.length >= 1 && r1.duration > 100 && TYPES.every(t => t === 'error' || t === 'death' || r1.events.some(e => e.type === t)) && r1.events.every((e, i, a) => !i || a[i - 1].t <= e.t), { n: r1.events.length });
  check('wave starts and ends pair up', r1.events.filter(e => e.type === 'wave_start').length === r1.events.filter(e => e.type === 'wave_end').length);
  check('generated replay is stable through sanitize', JSON.stringify(sanitize(JSON.parse(JSON.stringify(r1)), r1.id).events) === JSON.stringify(r1.events));

  begin('sanitize');
  const s = sanitize({ players: [{ name: 'A\n' }, null], events: [{ t: 5, type: 'kill', player: 'x', damage: 1e99, rarity: 'mythic', wave: -4 }, { t: 1, type: 'bogus' }, { t: 'a', type: 'mod', mod: 'm'.repeat(300) }, null, { t: 2, type: 'drop', rarity: 'epic' }] }, 'id1');
  check('unknown types dropped, sorted by time', s.events.length === 3 && s.events[0].t === 0 && s.events[2].t === 5, s.events);
  check('values clamped', s.events[2].damage === 1e12 && s.events[2].wave === 0 && s.events[1].rarity === 'epic' && s.events[0].mod.length === 60);
  check('duration falls back to last event', s.duration === 5 && s.players.length === 2 && s.players[1].name === 'Player');
  check('rejects non-objects', ['x', null, [], 3].every(v => { try { sanitize(v); return false; } catch { return true; } }));
  check('event count capped', sanitize({ events: Array.from({ length: 30000 }, () => ({ t: 1, type: 'kill' })) }).events.length === 20000);

  begin('stats and filters');
  const all = stats(r1, F({}));
  check('totals add up', all.byType.kill === r1.events.filter(e => e.type === 'kill').length && all.players.reduce((a, p) => a + p.kills, 0) === all.byType.kill && all.enemies.reduce((a, e) => a + e.kills, 0) === all.byType.kill && all.matched === r1.events.length);
  check('waves tally', all.waves.length === r1.events.filter(e => e.type === 'wave_start').length && all.waves.reduce((a, w) => a + w.kills, 0) === all.byType.kill && all.waves.every(w => w.start !== null && w.end !== null));
  const w1 = r1.events.filter(e => e.type === 'wave_start')[0].t;
  const win = stats(r1, F({ from: String(w1), to: String(w1 + 30) }));
  check('window restricts events', win.matched < all.matched && win.matched > 0 && win.windowSeconds === 30);
  check('type filter', stats(r1, F({ types: 'death,error' })).matched === (all.byType.death || 0) + (all.byType.error || 0));
  check('empty type list ("none") matches nothing', stats(r1, F({ types: 'none' })).matched === 0);
  check('player filter', stats(r1, F({ player: r1.players[0].name })).byType.kill === all.players.find(p => p.name === r1.players[0].name).kills);
  check('text search', stats(r1, F({ q: 'goblin' })).matched === r1.events.filter(e => e.enemy === 'Goblin').length);
  check('hostile filter values are harmless', (() => { const f = F({ from: 'x', to: '-5', types: '__proto__,kill', player: 'a'.repeat(500), q: '<b>' }); return f.from === 0 && f.to === 0 && f.types.length === 1 && f.player.length === 60; })());
  const txt = summary(r1, F({}), { maxEvents: 10 });
  check('summary has the sections', /^# Replay summary/.test(txt) && /## Players/.test(txt) && /## Waves/.test(txt) && /## Enemies/.test(txt) && /## Mods/.test(txt) && /Events \(first 10/.test(txt));
  check('summary of demo data says DEMO', /DEMO data/.test(summary(generateReplay(1, { demo: true }), F({}))) && !/DEMO data/.test(txt));
  check('summary mentions the filter', /Filter: .*player Aliz/.test(summary(r1, F({ player: 'Aliz', types: 'kill' }))));
  check('kills left out of the event list by default', !/ kill /.test(summary(r1, F({}), { maxEvents: 100 }).split('## Events')[1]) && / kill /.test(summary(r1, F({}), { maxEvents: 100, kills: true }).split('## Events')[1]));

  begin('routes, demo');
  const mod = replay(ctx);
  const dl = mod.get('/api/replays', Q({ demo: '1' }));
  check('demo list is labelled', dl.demo && dl.replays.length === 4 && dl.replays.every(r => r.demo && /^demo-\d+$/.test(r.id)));
  const dr = mod.get('/api/replay', Q({ demo: '1', id: 'demo-2' }));
  check('demo replay loads and is labelled', dr.replay.demo && dr.replay.events.length > 40 && dr.types.length === 7);
  check('unknown demo id refused', await rejects(() => mod.get('/api/replay', Q({ demo: '1', id: 'demo-99' })), /No such demo/));
  check('demo cannot be deleted', await rejects(() => mod.post('/api/replay/delete', { id: 'demo-1' }), /nothing to delete/));
  check('stats route', mod.get('/api/replay/stats', Q({ demo: '1', id: 'demo-1', types: 'kill' })).matched > 0);
  const sr = mod.get('/api/replay/summary', Q({ demo: '1', id: 'demo-1', max: '5' }));
  check('summary route is raw text', sr.__raw && /text\/plain/.test(sr.type) && /DEMO/.test(sr.body));

  begin('routes, real folder');
  let l = mod.get('/api/replays', Q({}));
  check('no folder yet', l.replays.length === 0 && l.folderExists === false && l.demo === false);
  fs.mkdirSync(DIR, { recursive: true });
  const write = (id, o) => fs.writeFileSync(path.join(DIR, id + '.json'), typeof o === 'string' ? o : JSON.stringify(o));
  write('20261215-100000', { ...generateReplay(1), started: 1800000100 });
  write('20261215-110000', { ...generateReplay(2), started: 1800000900 });
  write('broken', '{nope');
  write('big', JSON.stringify({ events: [], pad: 'x'.repeat(9 * 1024 * 1024) }));
  fs.writeFileSync(path.join(DIR, 'bad name.json'), '{}'); fs.writeFileSync(path.join(DIR, 'note.txt'), 'hi');
  l = mod.get('/api/replays', Q({}));
  check('lists valid files newest first, counts unreadable', l.replays.length === 2 && l.replays[0].id === '20261215-110000' && l.skipped === 2 && l.folderExists, { n: l.replays.length, skipped: l.skipped });
  check('list carries counts', l.replays[0].kills > 0 && l.replays[0].waves > 3 && l.replays[0].size > 100);
  const one = mod.get('/api/replay', Q({ id: '20261215-100000' }));
  check('loads one replay', one.replay.id === '20261215-100000' && one.replay.events.length > 40 && one.replay.demo === false);
  check('bad ids refused', await Promise.all(['../x', '..\\x', 'a/b', 'x.json', '', 'a'.repeat(65), 'bad name', null, 5, ['a']].map(id => rejects(() => mod.get('/api/replay', Q({ id: id === null || typeof id === 'number' || Array.isArray(id) ? String(id) === 'null' ? '' : String(id).replace(',', '/') : id }))))).then(r => r.every(Boolean)));
  check('missing, broken and oversized files give errors', await rejects(() => mod.get('/api/replay', Q({ id: 'nope' })), /No such/) && await rejects(() => mod.get('/api/replay', Q({ id: 'broken' })), /could not be read/) && await rejects(() => mod.get('/api/replay', Q({ id: 'big' })), /too large/));
  check('64-bit build looks in its own folder', mod.get('/api/replays', Q({ build: '64' })).build === '64');

  begin('delete');
  running = true;
  check('refused while the game runs', await rejects(() => mod.post('/api/replay/delete', { build: '32', id: '20261215-100000' }), /game first/) && fs.existsSync(path.join(DIR, '20261215-100000.json')));
  running = false;
  check('bad ids refused', await rejects(() => mod.post('/api/replay/delete', { id: '../forge' })) && await rejects(() => mod.post('/api/replay/delete', {})) && await rejects(() => mod.post('/api/replay/delete', { id: 'nope' }), /No such/));
  fs.writeFileSync(path.join(FORGE, 'keep.json'), '{}');
  const r = await mod.post('/api/replay/delete', { build: '32', id: '20261215-100000' });
  check('deletes only that file', r.ok && !fs.existsSync(path.join(DIR, '20261215-100000.json')) && fs.existsSync(path.join(DIR, '20261215-110000.json')) && fs.existsSync(path.join(FORGE, 'keep.json')));
  check('unrelated routes pass', mod.get('/api/other', Q({})) === undefined && mod.post('/api/other', {}) === undefined);

  begin('page files');
  const html = fs.readFileSync(path.join(ROOT, 'web', 'replay.html'), 'utf8'), js = fs.readFileSync(path.join(ROOT, 'web', 'replay-page.js'), 'utf8');
  check('page script compiles', (() => { try { new vm.Script(js); return true; } catch (e) { return e.message; } })() === true);
  check('no innerHTML in the page', !/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js));
  const ids = [...js.matchAll(/\$\('#([A-Za-z0-9_]+)'\)/g)].map(m => m[1]);
  check('every id used by the script exists in the page', ids.every(i => html.includes(`id="${i}"`)), ids.filter(i => !html.includes(`id="${i}"`)));
  check('demo is labelled in the page', /DEMO/.test(html) && /DEMO/.test(js));
  check('colours and labels cover every event type', TYPES.every(t => js.includes(t + ':')));
  check('nav links to the sibling pages', /nav\.js/.test(html) && /'\/perf\.html'/.test(fs.readFileSync(path.join(ROOT, 'web', 'nav.js'), 'utf8')) && /'\/dashboard\.html'/.test(fs.readFileSync(path.join(ROOT, 'web', 'nav.js'), 'utf8')));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
