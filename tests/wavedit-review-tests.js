'use strict';
/* Adversarial review tests for server/ext/wavedit.js (fake game tree, no server, no network).
 *   node tests/wavedit-review-tests.js <work dir outside the game folder> */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const W = path.resolve(process.argv[2] || '');
if (!process.argv[2] || W.toLowerCase().startsWith(path.join(ROOT, '..').toLowerCase() + path.sep)) { console.error('usage: node tests/wavedit-review-tests.js <work dir outside the game folder>'); process.exit(2); }
fs.rmSync(W, { recursive: true, force: true });
fs.mkdirSync(path.join(W, 'game/Binaries/Win32/ForgeMods'), { recursive: true }); fs.mkdirSync(path.join(W, 'data'), { recursive: true });
let running = false;
const x = require('../server/ext/wavedit.js')({ game: path.join(W, 'game'), data: path.join(W, 'data'), gameRunning: () => running });
const core = require('../web/wavedit-core.js');
let bad = 0, n = 0;
const check = (name, ok) => { n++; if (!ok) { bad++; console.log('FAIL ' + name); } };
const throws = (name, fn, re) => { try { fn(); check(name, false); } catch (e) { check(name, !re || re.test(e.message)); } };
const sc = core.defaultScript(); sc.name = 't1';
for (const nm of ['../x', '..\\x', 'a/b', '', 'x'.repeat(41), 'A', {}, ['a']]) {
  throws('get ' + JSON.stringify(nm), () => x.get('/api/wavedit/script', new URLSearchParams('name=' + encodeURIComponent(typeof nm === 'string' ? nm : JSON.stringify(nm)))), /Bad script name/);
  throws('delete ' + JSON.stringify(nm), () => x.post('/api/wavedit/delete', { name: nm }), /Bad script name/);
}
for (const nm of ['con', 'nul', 'com1', 'lpt9', 'aux', 'prn']) {
  throws('reserved ' + nm, () => x.post('/api/wavedit/save', { script: { ...sc, name: nm } }), /reserved/);
  throws('reserved deploy ' + nm, () => x.post('/api/wavedit/deploy', { name: nm }), /reserved/);
  throws('reserved undeploy ' + nm, () => x.post('/api/wavedit/undeploy', { name: nm }), /reserved/);
}
check('save ok', x.post('/api/wavedit/save', { script: sc }).saved === 't1');
throws('save dup refused', () => x.post('/api/wavedit/save', { script: sc }), /already exists/);
for (const s of [null, 'x', []]) throws('save junk', () => x.post('/api/wavedit/save', { script: s }), /Not a wave script/);
throws('save builds string', () => x.post('/api/wavedit/save', { script: { ...sc, name: 't2' }, builds: '32', deploy: true }), /Builds must/);
throws('save builds bogus', () => x.post('/api/wavedit/save', { script: { ...sc, name: 't2' }, builds: ['99'], deploy: true }), /Builds must/);
throws('save deploy string', () => x.post('/api/wavedit/save', { script: { ...sc, name: 't2' }, deploy: 'yes' }), /true or false/);
check('refused save wrote nothing', !fs.existsSync(path.join(W, 'data/wavedit/scripts/t2.json')));
throws('langs apply bad', () => x.post('/api/wavedit/langs/apply', { languages: ['../x'] }), /three-letter/);
throws('langs restore string', () => x.post('/api/wavedit/langs/restore', { languages: 'DEU' }), /three-letter/);
const withBom = '\ufeff' + JSON.stringify(sc, null, 1).replace(/\n/g, '\r\n');
check('import with BOM and CRLF', x.post('/api/wavedit/import', { text: withBom }).errors.length === 0);
throws('import too large', () => x.post('/api/wavedit/import', { text: 'x'.repeat(2e6) }), /too large/);
throws('import deep nesting', () => x.post('/api/wavedit/import', { text: '['.repeat(100000) }), /Not valid JSON|Maximum call/);
running = true;
for (const p of ['save', 'delete', 'deploy', 'undeploy', 'config', 'config/reset', 'langs/apply', 'langs/restore']) throws('running ' + p, () => x.post('/api/wavedit/' + p, { script: sc, name: 't1', config: {} }), /Close Dungeon Defenders/);
check('validate works while running', Array.isArray(x.post('/api/wavedit/validate', { script: sc }).errors));
console.log(`${n - bad}/${n} checks passed`); process.exit(bad ? 1 : 0);
