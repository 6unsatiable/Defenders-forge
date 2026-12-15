'use strict';
/*
 * Tests for the wave editor and mission builder (web/wavedit-core.js, server/ext/wavedit.js, languages() in server/missions.js).
 *
 *   node tests/wavedit-tests.js <work dir outside the game> [--game <real game dir>] [--port 8798] [--keep] [--quick]
 *
 * Everything runs on copies under the work dir (Startup_INT.upk and Startup_DEU.upk are copied; the real game folder is only read,
 * its two packages are hashed before and after). --quick skips the parts that need the packages (core and extension tests only).
 * No network use other than the local test server.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Package, decompress } = require('../server/upk');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const QUICK = args.includes('--quick');
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game', '--port'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
const PORT = +(opt('--port') || 8798);
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/wavedit-tests.js <work dir> [--game dir] [--port n] [--keep] [--quick]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) || WORK.toLowerCase() === REAL.toLowerCase()) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

const core = require('../web/wavedit-core.js');
const ext = require('../server/ext/wavedit.js');
const missionsLib = require('../server/missions.js');

const rdStr = b => { const n = b.readInt32LE(0); return n === 0 ? '' : n < 0 ? b.toString('utf16le', 4, 4 + (-n - 1) * 2) : b.toString('latin1', 4, 4 + n - 1); };
function readTags(file) {
  const P = new Package(decompress(fs.readFileSync(file)));
  const arr = P.parseExport(P.findPath('DunDefPlayers.heroManager')).props.find(p => p.name === 'CampaignLevelEntries').raw;
  const n = arr.readInt32LE(0); let o = 4; const tags = [];
  for (let i = 0; i < n; i++) { const rp = P.readProps(arr, o); tags.push(rdStr(rp.props.find(p => p.name === 'EntryIdentifierTag').raw)); o = rp.end; }
  return { tags, exact: o === arr.length, exports: P.exports.length };
}

const good = () => {
  const s = core.defaultScript();
  s.name = 'test_waves'; s.title = 'Test waves'; s.map = { tag: 'XMTEST', file: 'DD_Lev_02.udk' };
  s.waves = core.generate({ waves: 6 });
  return s;
};

// ------------------------------------------------------------------ core
function coreTests() {
  begin('core: script model');
  let r = core.normalize(good());
  check('a generated script is valid', r.errors.length === 0, r.errors);
  check('six waves with stats', r.script.waves.length === 6 && r.stats.waves.length === 6 && r.stats.totalEnemies > 0);
  check('multipliers resolved into every wave', r.script.waves.every(w => w.mult && w.mult.health === 1 && w.mult.count === 1));
  check('format and version stamped', r.script.format === 'forge-waves' && r.script.version === 1);
  const again = core.normalize(JSON.parse(JSON.stringify(r.script)));
  check('normalising twice gives the same file', JSON.stringify(again.script) === JSON.stringify(r.script));

  const bad = (mut, re, label) => { const s = good(); mut(s); const x = core.normalize(s); return check(label, x.errors.some(e => re.test(e)), x.errors); };
  bad(s => { s.name = '../evil'; }, /File name/, 'path in the name refused');
  bad(s => { s.name = 'Upper'; }, /File name/, 'upper case name refused');
  bad(s => { s.name = 'a'.repeat(41); }, /File name/, 'name over 40 refused');
  bad(s => { s.name = ''; }, /File name/, 'empty name refused');
  bad(s => { s.title = '   '; }, /title is required/, 'blank title refused');
  bad(s => { s.title = 'a\nb'; }, /one line/, 'multi-line title refused');
  bad(s => { s.title = 'a\u0001b'; }, /control characters/, 'control characters refused');
  bad(s => { s.description = 'x'.repeat(401); }, /longer than/, 'long description refused');
  bad(s => { s.map.file = '../x.udk'; }, /Map file/, 'bad map file refused');
  bad(s => { s.map.tag = 'lower'; }, /tag/i, 'bad tag refused');
  bad(s => { s.waves = []; }, /1 to 200 waves/, 'no waves refused');
  bad(s => { s.waves = undefined; }, /Missing waves/, 'missing waves refused');
  bad(s => { s.waves = new Array(201).fill(core.defaultWave()); }, /1 to 200 waves/, '201 waves refused');
  bad(s => { s.waves[0].groups[0].enemy = 'Dragon'; }, /unknown enemy/, 'unknown enemy refused');
  bad(s => { s.waves[0].groups[0].enemy = '__proto__'; }, /unknown enemy/, 'proto enemy refused');
  bad(s => { s.waves[0].groups[0].enemy = 'custom:'; }, /unknown enemy/, 'empty custom name refused');
  bad(s => { s.waves[0].groups[0].enemy = 'custom:a b'; }, /unknown enemy/, 'custom name with a space refused');
  bad(s => { s.waves[0].groups[0].enemy = 'custom:' + 'x'.repeat(33); }, /unknown enemy/, 'custom name over 32 characters refused');
  { const sc = good(); sc.waves[0].groups[0].enemy = 'custom:Brute_2'; const r = core.normalize(sc); check('custom enemy name accepted', r.ok !== false && r.script && r.script.waves[0].groups[0].enemy === 'custom:Brute_2'); }

  bad(s => { s.waves[0].groups[0].count = 0; }, /count/, 'count 0 refused');
  bad(s => { s.waves[0].groups[0].count = 501; }, /count/, 'count 501 refused');
  bad(s => { s.waves[0].groups[0].count = 2.5; }, /whole number/, 'fractional count refused');
  bad(s => { s.waves[0].groups[0].count = 'x'; }, /not a number/, 'text count refused');
  bad(s => { s.waves[0].groups[0].interval = -1; }, /interval/, 'negative interval refused');
  bad(s => { s.waves[0].groups[0].delay = 601; }, /delay/, 'huge delay refused');
  bad(s => { s.waves[0].groups[0].health = 0; }, /health factor/, 'health factor 0 refused');
  bad(s => { s.waves[0].groups[0].boss = 'yes'; }, /boss must be/, 'non-boolean boss refused');
  bad(s => { s.waves[0].bossWave = 1; }, /boss wave must be/, 'non-boolean boss wave refused');
  bad(s => { s.waves[0].buildSeconds = -5; }, /build time/, 'negative build time refused');
  bad(s => { s.waves[0].groups = new Array(25).fill(core.defaultGroup()); }, /at most 24 groups/, '25 groups refused');
  bad(s => { s.format = 'other'; }, /Unknown format/, 'foreign format refused');
  bad(s => { s.version = 2; }, /Unsupported version/, 'future version refused');
  check('non-object refused', core.normalize(null).errors.length > 0 && core.normalize([]).errors.length > 0 && core.normalize('x').errors.length > 0);
  check('numbers given as text are accepted', core.normalize((() => { const s = good(); s.waves[0].groups[0].count = '12'; return s; })()).errors.length === 0);
  const unk = good(); unk.evil = { a: 1 }; unk.waves[0].extra = 1; unk.waves[0].groups[0].x = 1;
  const un = core.normalize(unk);
  check('unknown keys are dropped', un.script.evil === undefined && un.script.waves[0].extra === undefined && un.script.waves[0].groups[0].x === undefined);
  const w = good(); w.waves[0].groups = [];
  check('an empty wave is only a warning', (x => x.errors.length === 0 && x.warnings.some(m => /no enemies/.test(m)))(core.normalize(w)));
  const nomap = good(); nomap.map = { tag: '', file: '' };
  check('no map is only a warning', (x => x.errors.length === 0 && x.warnings.some(m => /No map/.test(m)))(core.normalize(nomap)));
  const bw = good(); bw.waves[0].bossWave = true; bw.waves[0].groups.forEach(g => { g.boss = false; });
  check('boss wave without a boss group warns', core.normalize(bw).warnings.some(m => /boss wave/.test(m)));
  const big = good(); big.waves[0].groups = [{ ...core.defaultGroup('Goblin'), count: 400 }];
  check('a huge wave warns', core.normalize(big).warnings.some(m => /400 enemies/.test(m)));

  begin('core: scaling curves');
  const c = (type, o) => Object.assign(core.defaultCurve(), { type }, o);
  check('flat', core.curveValue(c('flat', { start: 2 }), 5, 10) === 2);
  check('linear ends', core.curveValue(c('linear', { start: 1, end: 3 }), 1, 5) === 1 && core.curveValue(c('linear', { start: 1, end: 3 }), 5, 5) === 3 && core.curveValue(c('linear', { start: 1, end: 3 }), 3, 5) === 2);
  check('exponential geometric middle', Math.abs(core.curveValue(c('exponential', { start: 1, end: 4 }), 2, 3) - 2) < 1e-9);
  const st3 = c('step', { start: 1, every: 3, inc: 0.5 });
  check('steps', core.curveValue(st3, 1, 20) === 1 && core.curveValue(st3, 4, 20) === 1.5 && core.curveValue(st3, 9, 20) === 2);
  const pts = c('custom', { points: [{ wave: 2, value: 1 }, { wave: 6, value: 5 }] });
  check('custom points interpolate and clamp', core.curveValue(pts, 1, 10) === 1 && core.curveValue(pts, 4, 10) === 3 && core.curveValue(pts, 9, 10) === 5);
  check('one wave does not divide by zero', core.curveValue(c('linear', { start: 1, end: 3 }), 1, 1) === 1);
  const s = good(); s.scaling.health = c('linear', { start: 1, end: 7 }); s.scaling.speed = c('linear', { start: 1, end: 100 });
  const sr = core.normalize(s);
  check('values outside the allowed range are refused', sr.errors.some(e => /Enemy speed end/.test(e)), sr.errors);
  s.scaling.speed = core.defaultCurve();
  const ok = core.normalize(s);
  check('health curve ends at 7 on the last wave', ok.script.waves[5].mult.health === 7 && ok.script.waves[0].mult.health === 1);
  const cm = good(); cm.scaling.count = c('linear', { start: 1, end: 2 });
  check('count curve raises enemy numbers', core.normalize(cm).stats.waves[5].enemies > core.normalize(good()).stats.waves[5].enemies);
  const ex = good(); ex.scaling.health = c('exponential', { start: 0.5, end: 8 });
  check('exponential accepted', core.normalize(ex).errors.length === 0);
  const ce = good(); ce.scaling.health = c('custom', { points: [] });
  check('custom with no points refused', core.normalize(ce).errors.some(e => /at least one point/.test(e)));
  const ct = good(); ct.scaling.health = { type: 'wobble' };
  check('unknown curve type refused', core.normalize(ct).errors.some(e => /unknown curve type/.test(e)));
  const huge = good(); huge.scaling.health = c('step', { start: 1, every: 1, inc: 1000 });
  check('mult never leaves the allowed range', core.normalize(huge).script.waves.every(x => x.mult.health <= 1000));

  begin('core: auto-fill');
  const gw = core.generate({ waves: 12, enemies: ['Goblin', 'Orc', 'Wyvern'], bossEvery: 4, bossEnemy: 'Ogre', introEvery: 2, firstCount: 5, growth: 10 });
  check('12 waves', gw.length === 12);
  check('new type every 2 waves', gw[0].groups.length === 1 && gw[2].groups.filter(g => !g.boss).length === 2 && gw[5].groups.filter(g => !g.boss).length === 3);
  check('boss every 4th wave', gw.filter(x => x.bossWave).length === 3 && gw[3].groups.some(g => g.boss && g.enemy === 'Ogre') && !gw[2].bossWave);
  const gs = core.defaultScript(); gs.waves = gw;
  check('generated waves validate', core.normalize(gs).errors.length === 0);
  check('no boss when 0', core.generate({ waves: 5, bossEvery: 0 }).every(x => !x.bossWave));
  check('wave count is clamped', core.generate({ waves: 9999 }).length === 200 && core.generate({ waves: -3 }).length === 1);
  check('unknown enemies are ignored', core.generate({ waves: 2, enemies: ['Nope', 'Orc'] })[0].groups[0].enemy === 'Orc');
}

// ------------------------------------------------------------------ extension on a fake tree
function extTests() {
  begin('extension: files (fake game, no server)');
  const base = path.join(WORK, 'ext');
  fs.rmSync(base, { recursive: true, force: true });
  const game = path.join(base, 'game'), data = path.join(base, 'data');
  fs.mkdirSync(path.join(game, 'Binaries', 'Win32', 'ForgeMods'), { recursive: true });
  fs.mkdirSync(path.join(game, 'Binaries', 'Win64'), { recursive: true }); // no ForgeMods here
  fs.mkdirSync(path.join(game, 'UDKGame', 'CookedPCConsole'), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  let running = false;
  const mk = () => ext({ game, data, root: ROOT, gameRunning: () => running });
  const x = mk();
  const P = (p, b) => x.post(p, b);
  const G = (p, q = {}) => x.get(p, new URLSearchParams(q));
  const wavesDir = path.join(game, 'Binaries', 'Win32', 'ForgeMods', 'waves');
  const libDir = path.join(data, 'wavedit', 'scripts');

  const st = G('/api/wavedit/state');
  check('state: defaults', st.config.deployOnSave === true && st.config.keepBackups === 10 && st.config.syncLanguages === true && st.library.length === 0 && st.enemies.length === 9);
  check('state: builds reported', st.builds.find(b => b.id === '32').forgeMods === true && st.builds.find(b => b.id === '64').forgeMods === false);
  check('state: every option has a spec with label, help and default', st.configSpec.every(s => s.label && s.help && s.def !== undefined) && st.configSpec.length === 5);
  check('state: spec defaults equal the config defaults', st.configSpec.every(s => JSON.stringify(st.defaults[s.key]) === JSON.stringify(s.def)));

  const v = P('/api/wavedit/validate', { script: good() });
  check('validate: ok script', v.errors.length === 0 && v.stats.waves.length === 6);
  check('validate: errors returned, nothing thrown', P('/api/wavedit/validate', { script: { name: 'x' } }).errors.length > 0);

  let r = P('/api/wavedit/save', { script: good() });
  check('save: library file written', fs.existsSync(path.join(libDir, 'test_waves.json')) && r.saved === 'test_waves');
  check('save: copied to 32-bit ForgeMods\\waves', fs.existsSync(path.join(wavesDir, 'test_waves.json')) && r.done.length === 1 && r.done[0].build === '32');
  check('save: 64-bit skipped without a ForgeMods folder', r.skipped.length === 1 && r.skipped[0].build === '64' && !fs.existsSync(path.join(game, 'Binaries', 'Win64', 'ForgeMods')));
  const deployed = JSON.parse(fs.readFileSync(path.join(wavesDir, 'test_waves.json'), 'utf8'));
  check('deployed file is the canonical script with resolved multipliers', deployed.format === 'forge-waves' && deployed.waves.length === 6 && deployed.waves[0].mult.health === 1);
  check('save twice without overwrite refused', (() => { try { P('/api/wavedit/save', { script: good() }); return false; } catch (e) { return e.exists === true; } })());
  const s2 = good(); s2.title = 'Second version';
  P('/api/wavedit/save', { script: s2, overwrite: true });
  check('overwrite works', JSON.parse(fs.readFileSync(path.join(libDir, 'test_waves.json'), 'utf8')).title === 'Second version');
  const bk = d => { try { return fs.readdirSync(path.join(data, 'wavedit', 'backups', d)); } catch { return []; } };
  check('overwrite backs up the library copy and the deployed copy', bk('library').length === 1 && bk('32').length === 1 && JSON.parse(fs.readFileSync(path.join(data, 'wavedit', 'backups', '32', bk('32')[0]), 'utf8')).title === 'Test waves');
  r = P('/api/wavedit/deploy', { name: 'test_waves' });
  check('deploy of an unchanged script makes no extra backup', r.done[0].unchanged === true && bk('32').length === 1);
  check('no temp files left behind', !fs.readdirSync(wavesDir).some(f => f.endsWith('.tmp')) && !fs.readdirSync(libDir).some(f => f.endsWith('.tmp')));

  const lib = G('/api/wavedit/state').library;
  check('library lists it with deployed flags', lib.length === 1 && lib[0].title === 'Second version' && lib[0].waves === 6 && lib[0].deployed['32'] === true && lib[0].deployed['64'] === false);
  check('script route returns it', G('/api/wavedit/script', { name: 'test_waves' }).script.title === 'Second version');

  check('bad names refused on read', throws(() => G('/api/wavedit/script', { name: '../../data/x' }), /Bad script name/) && throws(() => G('/api/wavedit/script', { name: 'Up' }), /Bad script name/));
  check('bad names refused on delete / deploy / undeploy', ['delete', 'deploy', 'undeploy'].every(k => throws(() => P('/api/wavedit/' + k, { name: '..\\evil' }), /Bad script name/)));
  check('missing script refused', throws(() => G('/api/wavedit/script', { name: 'nothere' }), /No such script/));
  check('save with errors refused, nothing written', (() => { const s = good(); s.name = 'broken'; s.waves[0].groups[0].enemy = 'x'; return throws(() => P('/api/wavedit/save', { script: s }), /unknown enemy/) && !fs.existsSync(path.join(libDir, 'broken.json')); })());

  const lo = good(); lo.name = 'only_lib';
  const rl = P('/api/wavedit/save', { script: lo, deploy: false });
  check('deploy:false writes the library only', !rl.done && fs.existsSync(path.join(libDir, 'only_lib.json')) && !fs.existsSync(path.join(wavesDir, 'only_lib.json')));
  P('/api/wavedit/deploy', { name: 'only_lib', builds: ['32'] });
  check('deploy on demand', fs.existsSync(path.join(wavesDir, 'only_lib.json')));
  r = P('/api/wavedit/undeploy', { name: 'only_lib' });
  check('undeploy removes the game copy, keeps the library copy', r.removed.join() === '32' && !fs.existsSync(path.join(wavesDir, 'only_lib.json')) && fs.existsSync(path.join(libDir, 'only_lib.json')));
  r = P('/api/wavedit/delete', { name: 'only_lib' });
  check('delete keeps a backup', r.deleted === 'only_lib' && !fs.existsSync(path.join(libDir, 'only_lib.json')) && bk('library').some(f => f.startsWith('only_lib-')));
  r = P('/api/wavedit/delete', { name: 'test_waves', removeDeployed: true });
  check('delete can remove the game copy too', r.removed.join() === '32' && !fs.existsSync(path.join(wavesDir, 'test_waves.json')));

  begin('extension: backups are pruned');
  P('/api/wavedit/config', { config: { keepBackups: 2 } });
  for (let i = 0; i < 6; i++) { const s = good(); s.name = 'prune'; s.title = 'v' + i; P('/api/wavedit/save', { script: s, overwrite: true }); }
  check('only 2 backups kept per script', bk('library').filter(f => f.startsWith('prune-')).length === 2 && bk('32').filter(f => f.startsWith('prune-')).length === 2);
  check('the newest version is in the library', JSON.parse(fs.readFileSync(path.join(libDir, 'prune.json'), 'utf8')).title === 'v5');

  begin('extension: settings');
  r = P('/api/wavedit/config', { config: { deployOnSave: false, deployBuilds: ['64'], keepBackups: 5, syncLanguages: false, languages: ['DEU', 'DEU', 'FRA'] } });
  check('saved and normalised', r.config.deployOnSave === false && r.config.deployBuilds.join() === '64' && r.config.keepBackups === 5 && r.config.syncLanguages === false && r.config.languages.join() === 'DEU,FRA');
  check('persisted and read back by a new instance', mk().get('/api/wavedit/state', new URLSearchParams()).config.keepBackups === 5);
  check('bad values refused', [{ keepBackups: 0 }, { keepBackups: 101 }, { keepBackups: 2.5 }, { deployOnSave: 'yes' }, { deployBuilds: ['16'] }, { languages: ['de'] }, { languages: 'DEU' }].every(c => throws(() => P('/api/wavedit/config', { config: c }))));
  check('refused values did not change the saved settings', G('/api/wavedit/state').config.keepBackups === 5);
  const lb = good(); lb.name = 'libonly';
  const rb = P('/api/wavedit/save', { script: lb });
  check('with deploy off a save only writes the library', !rb.done && fs.existsSync(path.join(libDir, 'libonly.json')) && !fs.existsSync(path.join(wavesDir, 'libonly.json')));
  r = P('/api/wavedit/config/reset', {});
  check('reset restores every default', JSON.stringify(r.config) === JSON.stringify(G('/api/wavedit/state').defaults) && r.config.keepBackups === 10 && r.config.deployOnSave === true);
  fs.writeFileSync(path.join(data, 'wavedit', 'config.json'), '{nope');
  check('damaged settings file falls back to defaults', G('/api/wavedit/state').config.keepBackups === 10);

  begin('extension: import');
  r = P('/api/wavedit/import', { text: JSON.stringify(good()) });
  check('import returns the checked script and writes nothing', r.errors.length === 0 && r.script.name === 'test_waves' && !fs.existsSync(path.join(libDir, 'test_waves.json')));
  check('invalid JSON refused', throws(() => P('/api/wavedit/import', { text: '{x' }), /Not valid JSON/));
  check('oversized import refused', throws(() => P('/api/wavedit/import', { text: ' '.repeat((1 << 20) + 1) }), /too large/));
  check('import of a script with problems still opens, with errors', P('/api/wavedit/import', { text: JSON.stringify({ name: 'x', waves: [] }) }).errors.length > 0);

  begin('extension: refuses while the game runs');
  running = true;
  const rx = mk();
  const refused = (p, b) => throws(() => rx.post(p, b), /Close Dungeon Defenders/);
  check('save', refused('/api/wavedit/save', { script: good() }));
  check('delete', refused('/api/wavedit/delete', { name: 'prune' }));
  check('deploy', refused('/api/wavedit/deploy', { name: 'prune' }));
  check('undeploy', refused('/api/wavedit/undeploy', { name: 'prune' }));
  check('config', refused('/api/wavedit/config', { config: {} }));
  check('config reset', refused('/api/wavedit/config/reset', {}));
  check('language apply / restore', refused('/api/wavedit/langs/apply', {}) && refused('/api/wavedit/langs/restore', {}));
  check('nothing changed by the refused calls', fs.existsSync(path.join(libDir, 'prune.json')));
  check('reading and checking still work', rx.get('/api/wavedit/state', new URLSearchParams()).gameRunning === true && rx.post('/api/wavedit/validate', { script: good() }).errors.length === 0);
  check('install / restore hooks do nothing and pass on', rx.post('/api/install', {}) === undefined && rx.post('/api/restore', {}) === undefined);
  running = false;
  check('other paths are passed on', x.post('/api/other', {}) === undefined && x.get('/api/other', new URLSearchParams()) === undefined);
}

// ------------------------------------------------------------------ languages (direct) and server integration
let server = null;
function start(game, data) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DD_GAME: game, DD_DATA: data, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' };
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
  const once = () => fetch(`http://127.0.0.1:${PORT}` + url, {
    method, headers: { host: `localhost:${PORT}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  let res; try { res = await once(); } catch (e) { if (!(e.cause && /ECONNRESET|UND_ERR_SOCKET/.test(e.cause.code || ''))) throw e; res = await once(); }
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const get = u => req('GET', u), post = (u, b) => req('POST', u, b);

const OGRE = { base: 'CAMPDW', set: {
  EntryIdentifierTag: 'XMWAVE', LevelFriendlyName: 'Wave Test', LevelDescription: 'From the wave editor tests.', KismetSwitch: 1, MaxWaveOverride: 6,
  RecommendedHeroLevel: 20, ExperienceMultiplier: 1.5, AlwaysUnlocked: true } };

async function packageTests() {
  const rel = n => `UDKGame/CookedPCConsole/Startup_${n}.upk`;
  const GAME = path.join(WORK, 'game');
  const cooked = path.join(GAME, 'UDKGame', 'CookedPCConsole');
  const realBefore = { INT: md5(path.join(REAL, rel('INT'))), DEU: md5(path.join(REAL, rel('DEU'))) };

  begin('languages: setup (copies)');
  fs.rmSync(GAME, { recursive: true, force: true });
  for (const f of [rel('INT'), rel('DEU'), 'UDKGame/Config/UDKDundef.ini']) { fs.mkdirSync(path.dirname(path.join(GAME, f)), { recursive: true }); fs.copyFileSync(path.join(REAL, f), path.join(GAME, f)); }
  fs.writeFileSync(path.join(cooked, 'DD_Lev_02.upk'), '');
  const orig = { INT: md5(path.join(GAME, rel('INT'))), DEU: md5(path.join(GAME, rel('DEU'))) };
  check('copies match the real packages', orig.INT === realBefore.INT && orig.DEU === realBefore.DEU);
  const baseDEU = readTags(path.join(GAME, rel('DEU')));
  check('original DEU: stock missions only, clean tail', baseDEU.tags.length === 142 && baseDEU.exact && !baseDEU.tags.includes('XMWAVE'));

  begin('languages: patch other languages (no server)');
  const ldata = path.join(WORK, 'ldata');
  fs.rmSync(ldata, { recursive: true, force: true }); fs.mkdirSync(ldata, { recursive: true });
  const L = missionsLib.languages({ cooked, data: ldata, main: 'INT' });
  let st = L.status();
  const deu = () => md5(path.join(cooked, 'Startup_DEU.upk'));
  check('finds both languages, INT is main', st.length === 2 && st.find(s => s.lang === 'INT').main === true && st.find(s => s.lang === 'DEU').main === false);
  check('both start as originals', st.every(s => !s.modified && !s.hasBackup));
  check('nothing to do without custom missions', L.apply().every(d => d.action === 'unchanged') && deu() === orig.DEU);
  fs.writeFileSync(path.join(ldata, 'missions.json'), JSON.stringify({ custom: [OGRE], applied: '' }));
  check('pending before apply', L.status().find(s => s.lang === 'DEU').pending === true);
  let res = L.apply();
  check('DEU patched', res.length === 1 && res[0].lang === 'DEU' && res[0].action === 'patched' && res[0].custom === 1, res);
  const dTags = readTags(path.join(cooked, 'Startup_DEU.upk'));
  check('DEU has 143 entries, the custom one last, clean tail', dTags.tags.length === 143 && dTags.tags[142] === 'XMWAVE' && dTags.exact);
  check('DEU entries before it are unchanged', baseDEU.tags.every((t, i) => dTags.tags[i] === t));
  check('same export count as the original', dTags.exports === baseDEU.exports);
  check('DEU backup is the untouched original', md5(path.join(ldata, 'backup', 'Startup_DEU.upk')) === orig.DEU);
  check('INT (main language) was not touched by this call', md5(path.join(cooked, 'Startup_INT.upk')) === orig.INT && !fs.existsSync(path.join(ldata, 'backup', 'Startup_INT.upk')));
  st = L.status();
  check('status: patched, backed up, no longer pending', st.find(s => s.lang === 'DEU').modified && st.find(s => s.lang === 'DEU').hasBackup && st.find(s => s.lang === 'DEU').pending === false);
  const once = deu();
  L.apply();
  check('applying again gives the identical file (built from the original, not stacked)', deu() === once && readTags(path.join(cooked, 'Startup_DEU.upk')).tags.length === 143);
  check('backup still the original after a second apply', md5(path.join(ldata, 'backup', 'Startup_DEU.upk')) === orig.DEU);
  const second = { ...OGRE, set: { ...OGRE.set, EntryIdentifierTag: 'XMWAV2', LevelFriendlyName: 'Second' } };
  fs.writeFileSync(path.join(ldata, 'missions.json'), JSON.stringify({ custom: [OGRE, second], applied: '' }));
  check('changed list is pending again', L.status().find(s => s.lang === 'DEU').pending === true);
  L.apply();
  const d2 = readTags(path.join(cooked, 'Startup_DEU.upk'));
  check('two custom missions in order', d2.tags.length === 144 && d2.tags[142] === 'XMWAVE' && d2.tags[143] === 'XMWAV2');
  const vr = L.verify();
  check('verify reads each package back', vr.find(v => v.lang === 'DEU').ok && vr.find(v => v.lang === 'DEU').custom === 2 && vr.find(v => v.lang === 'INT').ok && vr.find(v => v.lang === 'INT').custom === 0, vr);
  fs.writeFileSync(path.join(ldata, 'missions.json'), JSON.stringify({ custom: [], applied: '' }));
  res = L.apply();
  check('with no custom missions apply puts the original back', res[0].action === 'restored' && deu() === orig.DEU);
  fs.writeFileSync(path.join(ldata, 'missions.json'), JSON.stringify({ custom: [OGRE], applied: '' }));
  L.apply();
  res = L.restore();
  check('restore puts the original back byte for byte', res[0].action === 'restored' && deu() === orig.DEU);
  check('restore twice is harmless', L.restore()[0].action === 'unchanged' && deu() === orig.DEU);
  check('restore left the backup in place', fs.existsSync(path.join(ldata, 'backup', 'Startup_DEU.upk')));
  check('a pick list that names no installed language does nothing', L.apply(['ZZZ']).length === 0);

  begin('languages: safety');
  const busy = missionsLib.languages({ cooked, data: ldata, main: 'INT', gameRunning: () => true });
  check('refused while the game runs', throws(() => busy.apply(), /Close Dungeon Defenders/) && throws(() => busy.restore(), /Close Dungeon Defenders/));
  check('refusal changed nothing', deu() === orig.DEU);
  // a language file that is neither the shipped original nor ours must stop the whole run before anything is written
  fs.writeFileSync(path.join(cooked, 'Startup_ESN.upk'), Buffer.alloc(4096));
  let err = null; try { L.apply(); } catch (e) { err = e; }
  check('a foreign file stops the run with its language named', err && /ESN/.test(err.message) && /not the original/.test(err.message), err && err.message);
  check('all or nothing: DEU was not written either', deu() === orig.DEU && !fs.existsSync(path.join(ldata, 'backup', 'Startup_ESN.upk')));
  check('the foreign file is untouched', fs.readFileSync(path.join(cooked, 'Startup_ESN.upk')).equals(Buffer.alloc(4096)));
  check('picking only DEU still works', L.apply(['DEU'])[0].action === 'patched');
  L.restore();
  fs.unlinkSync(path.join(cooked, 'Startup_ESN.upk'));
  check('no stray temp files', !fs.readdirSync(cooked).some(f => f.endsWith('.tmp')) && !fs.readdirSync(path.join(ldata, 'backup')).some(f => f.endsWith('.tmp')));
  fs.writeFileSync(path.join(cooked, 'Startup_ITA.upk'), Buffer.from('not a package'));
  err = null; try { L.apply(); } catch (e) { err = e; }
  try { fs.unlinkSync(path.join(cooked, 'Startup_ITA.upk')); } catch { /* */ }
  check('a damaged Startup file is reported, not patched', err && /ITA/.test(err.message), err && err.message);
  check('DEU still the original', deu() === orig.DEU);

  // ---- server integration ----
  begin('server: pages and routes');
  const sdata = path.join(WORK, 'sdata');
  fs.rmSync(sdata, { recursive: true, force: true }); fs.mkdirSync(sdata, { recursive: true });
  fs.mkdirSync(path.join(GAME, 'Binaries', 'Win32', 'ForgeMods'), { recursive: true });
  await start(GAME, sdata);
  for (const f of ['/wavedit.html', '/wavedit-page.js', '/wavedit-core.js']) check('serves ' + f, (await get(f)).status === 200);
  const page = fs.readFileSync(path.join(ROOT, 'web', 'wavedit-page.js'), 'utf8');
  check('the page never uses innerHTML or document.write', !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(page));
  const html = fs.readFileSync(path.join(ROOT, 'web', 'wavedit.html'), 'utf8');
  check('the page links the shared style and both scripts', /style\.css/.test(html) && /wavedit-core\.js/.test(html) && /wavedit-page\.js/.test(html) && /viewport/.test(html));
  let r = await get('/api/wavedit/state');
  check('state via the server', r.status === 200 && r.data.mainLang === 'INT' && r.data.languages.length === 2 && r.data.languages.find(l => l.lang === 'DEU').modified === false);
  check('save via the server', (await post('/api/wavedit/save', { script: good() })).status === 200 && fs.existsSync(path.join(GAME, 'Binaries', 'Win32', 'ForgeMods', 'waves', 'test_waves.json')));
  r = await post('/api/wavedit/save', { script: { name: 'x' } });
  check('bad save is a 400 with a message and issues', r.status === 400 && r.data.error && Array.isArray(r.data.issues));
  r = await get('/api/missions');
  check('the Missions API gives the page what it needs (stock list, maps, modes)', r.data.stock.length === 142 && r.data.stockFiles.includes('DD_Lev_02.udk') && r.data.modes.length > 0 && Array.isArray(r.data.custom));

  begin('server: mission + Apply patches every language');
  r = await post('/api/missions/add', OGRE);
  check('mission added through the normal API', r.status === 200 && r.data.missions.count === 1, r.data);
  r = await post('/api/wavedit/config', { config: { syncLanguages: false } });
  check('sync switched off', r.status === 200 && r.data.config.syncLanguages === false);
  r = await post('/api/install', {});
  check('Apply with sync off patches only the main language', r.status === 200 && readTags(path.join(cooked, 'Startup_INT.upk')).tags.length === 143 && deu() === orig.DEU);
  await post('/api/restore', {});
  check('restore after that', md5(path.join(cooked, 'Startup_INT.upk')) === orig.INT && deu() === orig.DEU);
  await post('/api/wavedit/config/reset', {});
  r = await post('/api/install', {});
  check('Apply with sync on', r.status === 200);
  const iT = readTags(path.join(cooked, 'Startup_INT.upk')), dT = readTags(path.join(cooked, 'Startup_DEU.upk'));
  check('INT and DEU both have 143 entries with the same custom tag', iT.tags.length === 143 && dT.tags.length === 143 && iT.tags[142] === 'XMWAVE' && dT.tags[142] === 'XMWAVE' && iT.exact && dT.exact);
  check('backups of both originals exist and match', md5(path.join(sdata, 'backup', 'Startup_INT.upk')) === orig.INT && md5(path.join(sdata, 'backup', 'Startup_DEU.upk')) === orig.DEU);
  r = await get('/api/wavedit/state');
  check('state shows DEU patched, last run recorded', r.data.languages.find(l => l.lang === 'DEU').modified === true && r.data.lastSync && r.data.lastSync.ok === true);
  r = await post('/api/wavedit/langs/restore', {});
  check('manual restore of one language', r.status === 200 && deu() === orig.DEU && readTags(path.join(cooked, 'Startup_INT.upk')).tags.length === 143);
  r = await post('/api/wavedit/langs/apply', { languages: ['DEU'] });
  check('manual apply of one language', r.status === 200 && readTags(path.join(cooked, 'Startup_DEU.upk')).tags[142] === 'XMWAVE');
  r = await post('/api/restore', {});
  check('Restore puts every language back, byte for byte', r.status === 200 && md5(path.join(cooked, 'Startup_INT.upk')) === orig.INT && deu() === orig.DEU);
  check('restore ran even though sync is on (it always restores)', (await get('/api/wavedit/state')).data.languages.every(l => !l.modified));

  begin('real game untouched');
  await stop();
  check('real Startup_INT.upk unchanged', md5(path.join(REAL, rel('INT'))) === realBefore.INT);
  check('real Startup_DEU.upk unchanged', md5(path.join(REAL, rel('DEU'))) === realBefore.DEU);
}

process.exitCode = 3;
(async () => {
  console.log('Work dir:', WORK);
  fs.mkdirSync(WORK, { recursive: true });
  coreTests();
  extTests();
  if (!QUICK) await packageTests();
})().catch(e => { check('test run finished', false, e.stack); }).finally(async () => {
  await stop();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(failed.map(f => ` - ${f.section} / ${f.name}`).join('\n'));
  if (!args.includes('--keep')) fs.rmSync(path.join(WORK, 'game', 'UDKGame'), { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
});
