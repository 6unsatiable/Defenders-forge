'use strict';
// Regression tests from the Dev tools review: node tests/devtools-review-tests.js
const path = require('path'), fs = require('fs'), os = require('os');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dtrev-'));
const ctx = { game: work, data: path.join(work, 'data'), root: path.resolve(__dirname, '..'), gameRunning: () => false, builds: require('../server/builds')(work, () => false), port: 0 };
const dt = require('../server/ext/devtools')(ctx), I = require('../server/ext/devtools').internals;
let pass = 0, bad = 0;
const ok = (c, m) => { if (c) pass++; else { bad++; console.log('FAIL', m); } };
(async () => {
  for (const [t, key] of [['items', 'end | A.B.C | X | 1 | 1'], ['settings', 'end=1']]) {
    try { I.normalizeOptions; await dt.post('/api/devtools/scaffold/preview', { template: t, options: { [t === 'items' ? 'items' : 'settings']: key } }); ok(false, t + ': Lua keyword accepted'); }
    catch (e) { ok(/Lua keyword/.test(e.message), t + ': keyword refused'); }
  }
  const r = await dt.post('/api/devtools/settings', { section: 'scaffold', values: { version: ' 1.2 ' } });
  ok(r.settings.scaffold.version === '1.2', 'settings text is trimmed');
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`devtools review tests: ${pass} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
