#!/usr/bin/env node
'use strict';
/*
 * One command for "is the project healthy": lint, workflow files, links, docs build, release dry run, then the whole test suite.
 *
 *   node tools/check-all.js [--work <dir outside the game folder>] [--quick] [--no-tests] [--keep]
 *
 * --quick     lint and the checks that need no game data only (what CI runs on every push)
 * --no-tests  skip tests/all.js (the full suite needs the game data and takes a few minutes)
 * --work      scratch folder for the test trees (default: a new folder in the system temp folder, removed afterwards unless --keep)
 * Exit status 0 only when every step passed. Every step prints one line: "ok" / "FAIL" / "skip", the time it took, and for a failure the tail of its output.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const quick = flag('--quick');
const work = path.resolve(opt('--work') || fs.mkdtempSync(path.join(os.tmpdir(), 'forge-check-')));
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work folder must be outside the game folder: ' + work); process.exit(2); }
fs.mkdirSync(work, { recursive: true });

const node = (...a) => [process.execPath, a];
const T = f => path.join(ROOT, f);
const steps = [
  ['lint', node(T('tools/lint.js'))],
  ['workflow files', node(T('scripts/check-workflows.js')), T('scripts/check-workflows.js')],
  ['README, community files, links', node(T('assets/check-links.js')), T('assets/check-links.js')],
  ['documentation builds', node(T('docs/build-docs.js'), '--check', '--out', path.join(work, 'docs-site')), T('docs/build-docs.js')],
  ['release script (dry run)', node(T('scripts/make-release.js'), '--out', path.join(work, 'release'), '--verify'), T('scripts/make-release.js')],
  ['executable build plan', node(T('build-exe/build.js'), '--ci', '--dry-run'), T('build-exe/build.js')],
  ['tests that need no game files', null],
  ['full test suite', node(T('tests/all.js'), path.join(work, 'all'))],
];

let failed = 0;
const t0 = Date.now();
function run(name, cmd, file) {
  if (file && !fs.existsSync(file)) { console.log(`skip ${name} (${path.relative(ROOT, file)} not found)`); return; }
  const t = Date.now();
  const r = spawnSync(cmd[0], cmd[1], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  const ok = r.status === 0;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${secs}s)`);
  if (!ok) { failed++; console.log(((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).slice(-25).map(l => '       ' + l).join('\n')); }
}
for (const [name, cmd, file] of steps) {
  if (name === 'tests that need no game files') {
    for (const [n, f] of [['docs', 'docs-tests.js'], ['pack', 'pack-tests.js'], ['workshop', 'workshop-tests.js'], ['devtools', 'devtools-tests.js'], ['dashboard', 'dashboard-tests.js'], ['lint', 'lint-tests.js']])
      run(`${n} tests`, node(T('tests/' + f), path.join(work, n)), T('tests/' + f));
    continue;
  }
  if (name === 'full test suite' && (quick || flag('--no-tests'))) { console.log('skip full test suite (--quick / --no-tests)'); continue; }
  run(name, cmd, file);
}
console.log(`\n${failed ? failed + ' step(s) failed' : 'all steps passed'} in ${((Date.now() - t0) / 1000).toFixed(0)}s (work folder: ${work})`);
if (!opt('--work') && !flag('--keep')) { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* temp folder: the system cleans it */ } }
process.exit(failed ? 1 : 0);
