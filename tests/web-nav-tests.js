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
// 404.html and styleguide.html are reachable but not part of the editor navigation (the command palette lists the style guide)
const NOT_IN_NAV = new Set(['404.html', 'styleguide.html']);
const navPages = htmls.filter(f => !NOT_IN_NAV.has(f));
ok(pages.length === navPages.length, `nav lists every page (${pages.length} entries, ${navPages.length} html files)`);
ok(pages.every(p => ['Edit', 'Mods', 'Play', 'Care'].includes(p[3])), 'every nav entry belongs to a group');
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
// ---- design system ----
const rd = f => fs.readFileSync(path.join(WEB, f), 'utf8');
for (const f of ['ui.css', 'ui.js', 'brand.js', 'favicon.svg', '404.html', 'styleguide.html', 'styleguide.js', 'error-page.js']) ok(fs.existsSync(path.join(WEB, f)), 'design system file exists: ' + f);
for (const f of ['ui.js', 'brand.js', 'styleguide.js', 'error-page.js', 'nav.js']) { try { new vm.Script(rd(f), { filename: f }); ok(true, f); } catch (e) { ok(false, f + ' has a syntax error: ' + e.message); } }
ok(/ui\.css/.test(navSrc) && /\/ui\.js/.test(navSrc) && /\/brand\.js/.test(navSrc), 'nav.js loads ui.css, brand.js and ui.js on every page');
ok(/aria-current/.test(navSrc) && /aria-expanded/.test(navSrc) && /skip-link/.test(navSrc), 'nav has aria-current, a menu toggle with aria-expanded, and a skip link');
const css = rd('style.css'), ui = rd('ui.css');
for (const v of ['--bg', '--panel', '--panel2', '--line', '--text', '--dim', '--gold', '--gold2', '--blue', '--green', '--red']) ok(new RegExp(v + ':#').test(css), 'original colour token kept: ' + v);
for (const v of ['--focus', '--s-4', '--r-lg', '--shadow-2', '--fs-md', '--font-ui', '--dur-2', '--ok-bg', '--bad-line']) ok(css.includes(v + ':'), 'new design token defined: ' + v);
ok(/prefers-reduced-motion/.test(css) && /prefers-reduced-motion/.test(ui), 'reduced motion is honoured in style.css and ui.css');
ok(/:focus-visible/.test(css) && /forced-colors/.test(css), 'focus-visible ring and forced-colors styles exist');
// WCAG AA: the main text colours must reach 4.5:1 on the panel colours
const tok = n => new RegExp('--' + n + ':(#[0-9a-f]{6})', 'i').exec(css)[1];
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(tok(a)), y = lum(tok(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
for (const [a, b] of [['text', 'bg'], ['text', 'panel'], ['dim', 'bg'], ['dim', 'panel'], ['dim', 'panel2'], ['faint', 'bg'], ['faint', 'panel'], ['gold', 'panel'], ['green', 'panel'], ['red', 'panel'], ['blue', 'panel'], ['ink', 'gold2'], ['focus', 'bg']]) ok(ratio(a, b) >= 4.5, `contrast ${a} on ${b} is ${ratio(a, b).toFixed(2)} (needs 4.5)`);
// every ui- class the style guide uses is defined in ui.css
const used = new Set(); for (const m of rd('styleguide.html').matchAll(/class="([^"]+)"/g)) for (const c of m[1].split(/\s+/)) if (c.startsWith('ui-')) used.add(c);
for (const c of used) ok(ui.includes('.' + c), 'styleguide class defined in ui.css: ' + c);
// ui.js never writes markup from data
ok(!/\.innerHTML\s*=/.test(rd('ui.js').replace(/\/\/.*$/gm, '')), 'ui.js does not assign innerHTML');
ok(fs.existsSync(path.join(__dirname, '..', 'docs', 'design-system.md')), 'docs/design-system.md exists');

const rp = fs.readFileSync(path.join(WEB, 'replay-page.js'), 'utf8');
ok(/function refresh\([^)]*\) \{ if \(!rep\) return;/.test(rp), 'replay refresh is guarded when there is no replay');
ok(/#scrub'\)\.oninput = \(\) => \{ if \(!rep\) return;/.test(rp), 'replay scrubber guarded');
console.log(`web nav tests: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
