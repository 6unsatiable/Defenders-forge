'use strict';
// Checks README.md: every relative link / image / srcset target exists, and every SVG in assets/ is well-formed XML.
//   node assets/check-links.js
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
let bad = 0;
const fail = m => { bad++; console.error('FAIL ' + m); };
const md = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const refs = new Set();
for (const m of md.matchAll(/\]\(([^)\s]+)\)/g)) refs.add(m[1]);
for (const m of md.matchAll(/(?:src|srcset|href)="([^"]+)"/g)) refs.add(m[1]);
let n = 0;
for (let r of refs) {
  if (/^(https?:|mailto:|#)/i.test(r)) continue;
  if (path.isAbsolute(r) || /^[a-z]:/i.test(r)) { fail('absolute path: ' + r); continue; }
  r = r.split('#')[0]; if (!r) continue; n++;
  if (!fs.existsSync(path.join(root, decodeURIComponent(r)))) fail('missing: ' + r);
}
for (const m of md.matchAll(/\[[^\]]+\]\(#([^)]+)\)/g)) {
  const ok = [...md.matchAll(/^#{1,6}\s+(.+)$/gm)].some(h => h[1].toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-') === m[1]);
  if (!ok) fail('missing anchor: #' + m[1]);
}
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
let svgs = 0;
for (const f of walk(__dirname).filter(f => f.endsWith('.svg'))) {
  svgs++; const s = fs.readFileSync(f, 'utf8');
  if (s.length > 60000) fail('too big (>60KB): ' + f);
  if (/[A-Za-z]:\\Users|@[a-z0-9-]+\.(com|net)/i.test(s)) fail('personal data pattern: ' + f);
  // minimal well-formedness: tag balance + unique attributes per element
  const stack = []; const re = /<(\/?)([A-Za-z][\w:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g; let m; let pos = 0;
  const stripped = s.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '');
  while ((m = re.exec(stripped))) {
    const [, close, name, attrs, self] = m;
    if (close) { if (stack.pop() !== name) { fail('tag mismatch </' + name + '> in ' + f); break; } }
    else {
      const names = [...attrs.matchAll(/\s([\w:-]+)\s*=/g)].map(a => a[1]);
      if (new Set(names).size !== names.length) fail('duplicate attribute in <' + name + '> in ' + f);
      if (!self) stack.push(name);
    }
  }
  if (stack.length) fail('unclosed tags in ' + f);
  if (!/<svg[^>]+xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(s)) fail('no xmlns: ' + f);
  if (!/aria-label=/.test(s)) fail('no aria-label: ' + f);
}
console.log(`${n} relative references checked, ${svgs} SVGs checked, ${bad} problem(s)`);
process.exit(bad ? 1 : 0);
