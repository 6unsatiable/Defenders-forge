'use strict';
/*
 * Offline tests for the profiler extension (server/ext/perf.js, web/perf.html, web/perf-page.js). No game, no network.
 *   node tests/perf-tests.js <work dir outside the game>
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const work = process.argv[2] && path.resolve(process.argv[2]);
if (!work) { console.error('usage: node tests/perf-tests.js <work dir outside the game>'); process.exit(2); }
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) { if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`); } }

const perf = require('../server/ext/perf.js');
const { sanitize, generatePerf, DEFAULTS, LIMITS, MAX_HISTORY } = perf.internals;
const FORGE = path.join(work, 'game', 'Binaries', 'Win32', 'ForgeMods'), MODS = path.join(FORGE, 'mods'), BRIDGE = path.join(FORGE, 'bridge');
fs.mkdirSync(MODS, { recursive: true }); fs.mkdirSync(BRIDGE, { recursive: true });
fs.writeFileSync(path.join(FORGE, 'forge.ini'), '[Forge]\r\nBridge=1\r\n');
fs.writeFileSync(path.join(MODS, 'perfprobe.lua'), '-- fake');   // the real mod's file name (the page used to look for perf.lua and always said "not installed")
let running = true;
const ctx = { data: path.join(work, 'data'), gameRunning: () => running, builds: { normBuild: b => (String(b) === '64' ? '64' : '32'), modsFor: () => ({ paths: { FORGE, MODS, INI: path.join(FORGE, 'forge.ini'), LOADER: path.join(FORGE, '..', 'dinput8.dll') } }) } };
const Q = o => new URLSearchParams(o);
const out = path.join(BRIDGE, 'perf.json');

begin('generator');
const a = generatePerf(3, 10), b = generatePerf(3, 10), c = generatePerf(3, 11);
check('deterministic', JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) !== JSON.stringify(c));
check('labelled demo', a.demo === true);
check('realistic shape', a.mods.length >= 10 && a.mods.every(m => m.name && m.avgMs > 0 && m.maxMs >= m.avgMs && m.hooks >= 1) && a.frameMs > a.totalMs && a.fps > 10 && a.fps < 200, a);
check('survives sanitize unchanged', JSON.stringify(sanitize(a).mods) === JSON.stringify(a.mods));
check('spike option produces a heavy combathud', generatePerf(1, 5, { spike: true }).mods.find(m => m.name === 'combathud').avgMs > generatePerf(1, 5, { spike: false }).mods.find(m => m.name === 'combathud').avgMs * 2);

begin('sanitize');
const s = sanitize({ version: 1, time: 5, frameMs: -3, fps: 'x', mods: [{ name: 'a\nb<script>', avgMs: 1e99, maxMs: 'no', hooks: 3.7, calls: -5, drawCalls: null, errors: true }, null, 5, { avgMs: 1 }, { name: '' }] });
check('bad numbers are clamped', s.frameMs === 0 && s.fps === 0 && s.mods.length === 1 && s.mods[0].avgMs === 10000 && s.mods[0].maxMs === 0 && s.mods[0].hooks === 4 && s.mods[0].calls === 0 && s.mods[0].drawCalls === 0 && s.mods[0].errors === 0, s);
check('control characters removed', !/[\n]/.test(s.mods[0].name));
check('total is the sum when missing', sanitize({ mods: [{ name: 'x', avgMs: 1 }, { name: 'y', avgMs: 0.5 }] }).totalMs === 1.5);
check('rejects non-objects', ['x', null, [], 5].every(v => { try { sanitize(v); return false; } catch { return true; } }));
check('mod list capped', sanitize({ mods: Array.from({ length: 500 }, (_, i) => ({ name: 'm' + i })) }).mods.length === 200);
check('defaults inside limits', Object.keys(DEFAULTS).every(k => DEFAULTS[k] >= LIMITS[k][0] && DEFAULTS[k] <= LIMITS[k][1]));

begin('routes');
const mod = perf(ctx);
let st = mod.get('/api/perf', Q({}));
check('no file yet', st.perf === null && st.fresh === false && st.gameRunning && st.bridge && st.modInstalled && st.demo === false, st);
fs.writeFileSync(out, JSON.stringify(generatePerf(1, 1)));
st = mod.get('/api/perf', Q({ build: '32' }));
check('reads perf.json', st.perf && st.perf.mods.length > 5 && st.fresh && st.history.length === 1 && st.history[0].m.combathud > 0, { fresh: st.fresh, err: st.error });
st = mod.get('/api/perf', Q({}));
check('same sample is not added twice', st.history.length === 1);
for (let i = 2; i < 8; i++) { fs.writeFileSync(out, JSON.stringify(generatePerf(1, i))); mod.get('/api/perf', Q({})); }
check('history grows', mod.get('/api/perf', Q({ n: '9999' })).history.length === 7);
for (let i = 8; i < 16; i++) { fs.writeFileSync(out, JSON.stringify(generatePerf(1, i))); mod.get('/api/perf', Q({})); }
check('n limits it (at least 10)', mod.get('/api/perf', Q({ n: '12' })).history.length === 12 && mod.get('/api/perf', Q({ n: '1' })).history.length === 10);
fs.writeFileSync(out, '{not json');
st = mod.get('/api/perf', Q({}));
check('broken file gives an error, not a crash', st.error && /could not be read/.test(st.error) && st.perf === null && !st.fresh, st.error);
fs.writeFileSync(out, 'x'.repeat(600 * 1024));
check('oversized file refused', /too large/.test(mod.get('/api/perf', Q({})).error));
fs.writeFileSync(out, JSON.stringify(generatePerf(1, 20)));
running = false;
st = mod.get('/api/perf', Q({}));
check('not fresh while the game is not running', st.fresh === false && st.perf && st.gameRunning === false);
running = true;
fs.writeFileSync(path.join(FORGE, 'forge.ini'), '[Forge]\r\nBridge=0\r\n');
check('bridge off is reported', (() => { const orig = Date.now; Date.now = () => orig() + 3000; try { return mod.get('/api/perf', Q({})).bridge === false; } finally { Date.now = orig; } })());
check('64-bit build with no folder is just empty', (() => { const x = mod.get('/api/perf', Q({ build: '64' })); return x.build === '64'; })());
check('defaults route', mod.get('/api/perf/defaults').defaults.warnMs === DEFAULTS.warnMs);
check('unrelated paths pass', mod.get('/api/other', Q({})) === undefined);
check('no write routes at all', mod.post === undefined);

begin('demo mode');
const d1 = mod.get('/api/perf', Q({ demo: '1' })), d2 = mod.get('/api/perf', Q({ demo: '1' }));
check('labelled demo, one new sample per call', d1.demo === true && d1.perf.demo === true && d2.history.length === d1.history.length + 1 && d2.perf.time !== d1.perf.time);
check('demo does not read or write the game folder', JSON.parse(fs.readFileSync(out, 'utf8')).time === 1800000020);
let big; for (let i = 0; i < MAX_HISTORY + 50; i++) big = mod.get('/api/perf', Q({ demo: '1', n: '600' }));
check('history is capped', big.history.length === MAX_HISTORY);
check('leaving demo resets it', mod.get('/api/perf', Q({})).demo === false && mod.get('/api/perf', Q({ demo: '1' })).history.length === 1);

begin('page files');
const html = fs.readFileSync(path.join(ROOT, 'web', 'perf.html'), 'utf8'), js = fs.readFileSync(path.join(ROOT, 'web', 'perf-page.js'), 'utf8');
check('page script compiles', (() => { try { new vm.Script(js); return true; } catch (e) { return e.message; } })() === true);
check('no innerHTML in the page', !/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js));
const ids = [...js.matchAll(/\$\('#([A-Za-z0-9_]+)'\)/g)].map(m => m[1]).filter(i => !/^(f_|e_)/.test(i));
check('every id used by the script exists in the page', ids.every(i => html.includes(`id="${i}"`)), ids.filter(i => !html.includes(`id="${i}"`)));
check('demo is labelled in the page', /DEMO/.test(html) && /DEMO/.test(js));
check('nav links to the sibling pages', /nav\.js/.test(html) && /'\/replay\.html'/.test(fs.readFileSync(path.join(ROOT, 'web', 'nav.js'), 'utf8')) && /'\/dashboard\.html'/.test(fs.readFileSync(path.join(ROOT, 'web', 'nav.js'), 'utf8')));
check('every threshold in the page spec has a limit', [...js.matchAll(/^\s+\['([A-Za-z]+)', '/gm)].every(m => m[1] in LIMITS));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
