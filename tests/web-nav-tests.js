'use strict';
// Static checks on the editor pages: one shared navigation (web/nav.js) on every page, no leftover per-page link lists,
// every nav target exists, pages load their scripts, and the replay page guards its handlers when there is no replay.
//   node tests/web-nav-tests.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const WEB = path.join(__dirname, '..', 'web');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log('FAIL: ' + n); } };

const navSrc = fs.readFileSync(path.join(WEB, 'nav.js'), 'utf8');
let pages = null;
vm.runInNewContext(navSrc, { window: {}, document: { readyState: 'complete', getElementById: () => ({}), }, location: { pathname: '/' } });
const m = /const PAGES = (\[[\s\S]*?\n  \]);/.exec(navSrc);
pages = vm.runInNewContext(m[1]);
const htmls = fs.readdirSync(WEB).filter(f => f.endsWith('.html'));
ok(pages.length === htmls.length, `nav lists every page (${pages.length} entries, ${htmls.length} html files)`);
ok(new Set(pages.map(p => p[0])).size === pages.length, 'no duplicate nav entries');
for (const [href, label] of pages) {
  const file = href === '/' ? 'index.html' : href.slice(1);
  ok(fs.existsSync(path.join(WEB, file)), 'nav target exists: ' + href);
  ok(!!label && label.length < 20, 'nav label short: ' + label);
}
for (const f of htmls) {
  const h = fs.readFileSync(path.join(WEB, f), 'utf8');
  ok(/<script src="\/nav\.js" defer><\/script>/.test(h), f + ' loads the shared nav');
  ok(!/<header[\s\S]*?<a [^>]*class="link"[\s\S]*?<\/header>/.test(h), f + ' header has no per-page link list');
  ok(/<meta name="viewport"/.test(h), f + ' has a viewport meta tag');
  for (const s of h.matchAll(/<script src="([^"]+)"/g)) ok(s[1].startsWith('/api/') || fs.existsSync(path.join(WEB, s[1].replace(/^\//, ''))), f + ' script exists: ' + s[1]);
}
const rp = fs.readFileSync(path.join(WEB, 'replay-page.js'), 'utf8');
ok(/function refresh\([^)]*\) \{ if \(!rep\) return;/.test(rp), 'replay refresh is guarded when there is no replay');
ok(/#scrub'\)\.oninput = \(\) => \{ if \(!rep\) return;/.test(rp), 'replay scrubber guarded');
console.log(`web nav tests: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
