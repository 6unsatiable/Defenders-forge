'use strict';
// Runs the tool's tests in one go, each on its own fake tree under <work dir>:
//   node tests/all.js <work dir outside the game>
const { spawnSync } = require('child_process');
const path = require('path');
const work = process.argv[2];
if (!work) { console.error('usage: node tests/all.js <work dir outside the game>'); process.exit(2); }
const t = f => path.join(__dirname, f);
const root = (...f) => path.join(__dirname, '..', ...f);
const runs = [
  ['pack tests', [t('pack-tests.js'), path.join(work, 'pack')]],
  ['mods tests (32/64 builds, copy, sync)', [t('mods-tests.js'), path.join(work, 'mods'), '--port', '8793']],
  ['save sync tests', [t('sync-tests.js'), path.join(work, 'sync'), '--port', '8796']],
  ['end-to-end (quick)', [t('run-tests.js'), path.join(work, 'e2e'), '--quick']],
  ['workshop tests', [t('workshop-tests.js'), path.join(work, 'workshop')]],
  ['buildlib tests', [t('buildlib-tests.js'), path.join(work, 'buildlib')]],
  ['dashboard tests', [t('dashboard-tests.js'), path.join(work, 'dashboard')]],
  ['settings tests', [t('settings-tests.js'), path.join(work, 'settings'), '--port', '8797']],
  ['devtools tests', [t('devtools-tests.js'), path.join(work, 'devtools')]],
  ['devtools review tests', [t('devtools-review-tests.js')]],
  ['docs tests', [t('docs-tests.js'), path.join(work, 'docs')]],
  ['history tests', [t('history-tests.js'), path.join(work, 'history')]],
  ['missions tests', [t('missions-tests.js'), path.join(work, 'missions'), '--port', '8794']],
  ['save load tests', [t('saveload-tests.js'), path.join(work, 'saveload')]],
  ['save backup tests', [t('savebackup-tests.js'), path.join(work, 'savebackup')]],
  ['structs auto-enable tests', [t('structs-tests.js'), path.join(work, 'structs')]],
  ['wavedit tests', [t('wavedit-tests.js'), path.join(work, 'wavedit'), '--port', '8798', '--quick']],
  ['wavedit review tests', [t('wavedit-review-tests.js'), path.join(work, 'wavedit-review')]],
  ['balance tests', [t('balance-tests.js'), path.join(work, 'balance'), '--port', '8799']],
  ['review ext tests', [t('review-ext-tests.js'), (require('fs').mkdirSync(path.join(work, 'review-ext'), { recursive: true }), path.join(work, 'review-ext'))]],
  ['modindex tests', [t('modindex-tests.js'), path.join(work, 'modindex')]],
  ['mapgen tests', [t('mapgen-tests.js'), path.join(work, 'mapgen')]],
  ['lobby tests', [t('lobby-tests.js'), path.join(work, 'lobby')]],
  ['tunnel tests', [t('tunnel-tests.js'), path.join(work, 'tunnel')]],
  ['level editor tests', [t('leveledit-tests.js'), path.join(work, 'leveledit'), '--port', '8801', '--quick']],
  ['patchmap tests', [t('patchmap-tests.js'), path.join(work, 'patchmap')]],
  ['asset mesh tests', [t('assetgen-mesh-tests.js'), path.join(work, 'assetgen-mesh'), '--quick']],
  ['asset texture tests', [t('assetgen-texture-tests.js'), path.join(work, 'assetgen-texture')]],
  ['asset import tests', [t('assets-import-tests.js'), path.join(work, 'assets-import'), '--quick', '--port', '8795']],
  ['modcli tests', [t('modcli-tests.js'), path.join(work, 'modcli')]],
  ['perf tests', [t('perf-tests.js'), path.join(work, 'perf')]],
  ['replay tests', [t('replay-tests.js'), path.join(work, 'replay')]],
  ['menu tests', [t('menu-tests.js')]],
  ['screenshot tests', [t('screenshot-tests.js'), path.join(work, 'screenshot')]],
  ['web nav tests', [t('web-nav-tests.js')]],
  ['forgenet logic (skips without Lua 5.4)', [t('forgenet-tests.js')]],
  ['content mods logic (skips without Lua 5.4)', [t('content-tests.js')]],
  ['logo tests (texture package, guarded install, forgelogo mod)', [t('logo-tests.js'), path.join(work, 'logo')]],
  ['server http tests', [t('server-tests.js'), path.join(work, 'server'), '--port', '8811']],
  ['security tests (port and port+1)', [t('security-tests.js'), path.join(work, 'security'), '--quick', '--port', '8808']],
  ['fuzz tests (quick)', [t('fuzz-tests.js'), path.join(work, 'fuzz'), '--quick', '--port', '8807']],
  ['luasim mod and behaviour tests (quick)', [t('luasim-tests.js'), path.join(work, 'luasim'), '--quick']],
  ['contrib gameplay mods', [t('contrib-mods-tests.js'), path.join(work, 'contrib-mods'), '--quick']],
  ['contrib accessibility mods', [t('contrib-access-tests.js'), path.join(work, 'contrib-access'), '--quick']],
  ['contrib content pack', [t('contrib-content-tests.js'), path.join(work, 'contrib-content')]],
  ['docs cookbook examples', [t('docs-examples-tests.js'), path.join(work, 'docs-examples')]],
  ['translation tests', [t('i18n-tests.js')]],
  ['lint tool tests', [t('lint-tests.js'), path.join(work, 'lint')]],
  ['lint', [root('tools', 'lint.js')]],
  ['workflow files', [root('scripts', 'check-workflows.js')]],
  ['workflow checker self-test', [root('scripts', 'check-workflows.js'), '--self-test']],
];
let bad = 0;
for (const [name, args] of runs) {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const last = (r.stdout || '').trim().split(/\r?\n/).filter(l => /passed|failed|error\(s\)|ok$/i.test(l)).pop() || (r.stdout || '').trim().split(/\r?\n/).pop() || '(no summary)';
  console.log(`${r.status === 0 ? 'ok  ' : 'FAIL'} ${name}: ${last}`);
  if (r.status !== 0) { bad++; console.log((r.stdout || '').split(/\r?\n/).filter(l => /FAIL/.test(l)).join('\n') + (r.stderr || '')); }
}
process.exit(bad ? 1 : 0);
