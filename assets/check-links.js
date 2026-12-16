'use strict';
// Checks README.md and the community files (CODE_OF_CONDUCT, SECURITY, SUPPORT, REPO-SETUP, release notes): relative links, images and anchors exist;
// README version / gallery facts; issue forms are well-formed with known labels; every SVG in assets/ is well-formed XML.
//   node assets/check-links.js
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
let bad = 0;
const fail = m => { bad++; console.error('FAIL ' + m); };
const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
// Markdown files covered: the README plus every community / repo-setup file and the release notes.
const docs = ['README.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md', 'SUPPORT.md', 'REPO-SETUP.md', 'RELEASE-NOTES-' + version + '.md', '.github/pull_request_template.md']
  .filter(f => fs.existsSync(path.join(root, f)));
for (const need of ['README.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md', 'SUPPORT.md', 'REPO-SETUP.md', 'RELEASE-NOTES-' + version + '.md']) if (!docs.includes(need)) fail('missing file: ' + need);
let n = 0;
for (const doc of docs) {
  const base = path.dirname(path.join(root, doc));
  const md = fs.readFileSync(path.join(root, doc), 'utf8').replace(/```[\s\S]*?```/g, '');
  const refs = new Set();
  for (const m of md.matchAll(/\]\(([^)\s]+)\)/g)) refs.add(m[1]);
  for (const m of md.matchAll(/(?:src|srcset|href)="([^"]+)"/g)) refs.add(m[1]);
  for (let r of refs) {
    if (/^(https?:|mailto:|#)/i.test(r)) continue;
    if (path.isAbsolute(r) || /^[a-z]:/i.test(r)) { fail(doc + ': absolute path: ' + r); continue; }
    r = r.split('#')[0]; if (!r) continue; n++;
    if (!fs.existsSync(path.join(base, decodeURIComponent(r)))) fail(doc + ': missing: ' + r);
  }
  for (const m of md.matchAll(/\[[^\]]+\]\(#([^)]+)\)/g)) {
    const ok = [...md.matchAll(/^#{1,6}\s+(.+)$/gm)].some(h => h[1].toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-') === m[1]);
    if (!ok) fail(doc + ': missing anchor: #' + m[1]);
  }
  if (/[A-Za-z]:\\Users|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.(com|net|org)\b/.test(md.replace(/noreply@anthropic\.com/g, ''))) fail(doc + ': personal data pattern (path or e-mail address)');
}
// README facts that must match the repository
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
if (!readme.includes('version-' + version + '-')) fail('README version badge does not say ' + version);
if (!readme.includes('Version ' + version + '.')) fail('README status line does not say Version ' + version);
// The gallery block must match what is on disk (real screenshots if present, else the SVG illustrations)
try { require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'readme-gallery.js'), '--check'], { stdio: 'pipe' }); }
catch (e) { fail('README gallery out of date: node assets/readme-gallery.js'); }
// Issue forms: valid shape, unique ids, labels exist in .github/labels.yml, config present
const gh = path.join(root, '.github');
const labelsFile = path.join(gh, 'labels.yml');
const knownLabels = fs.existsSync(labelsFile) ? [...fs.readFileSync(labelsFile, 'utf8').matchAll(/^- name:\s*"?([^"\n]+?)"?\s*$/gm)].map(m => m[1]) : (fail('missing .github/labels.yml'), []);
const formsDir = path.join(gh, 'ISSUE_TEMPLATE');
let forms = 0;
if (!fs.existsSync(path.join(formsDir, 'config.yml'))) fail('missing .github/ISSUE_TEMPLATE/config.yml');
for (const f of fs.existsSync(formsDir) ? fs.readdirSync(formsDir).filter(f => f.endsWith('.yml') && f !== 'config.yml') : []) {
  forms++; const y = fs.readFileSync(path.join(formsDir, f), 'utf8');
  for (const k of ['name:', 'description:', 'body:']) if (!new RegExp('^' + k, 'm').test(y)) fail(f + ': missing top-level ' + k);
  if (/\t/.test(y)) fail(f + ': tab character (YAML needs spaces)');
  const ids = [...y.matchAll(/^\s+id:\s*(\S+)/gm)].map(m => m[1]);
  if (new Set(ids).size !== ids.length) fail(f + ': duplicate field id');
  const lab = y.match(/^labels:\s*\[([^\]]*)\]/m);
  if (!lab) fail(f + ': no labels'); else for (const l of lab[1].split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean)) if (!knownLabels.includes(l)) fail(f + ': label not in labels.yml: ' + l);
  if (!/required: true/.test(y)) fail(f + ': no required field');
}
console.log(docs.length + ' markdown files, ' + forms + ' issue forms');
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
