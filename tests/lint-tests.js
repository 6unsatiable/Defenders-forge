'use strict';
/*
 * Tests for tools/lint.js: every rule on small fixture trees (--root), false-positive guards for the tokenizer, exit statuses,
 * and the real repository (must have no lint errors).
 *
 *   node tests/lint-tests.js <work dir outside the game>
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WORK = path.resolve(process.argv[2] || '');
if (!process.argv[2] || WORK === path.resolve('')) { console.error('usage: node tests/lint-tests.js <work dir outside the game>'); process.exit(2); }
if (WORK.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
let passed = 0, failed = 0;
const check = (name, ok, detail) => { if (ok) passed++; else { failed++; console.log(`  FAIL ${name}${detail !== undefined ? ': ' + JSON.stringify(detail).slice(0, 400) : ''}`); } };

let n = 0;
/** lints a fixture tree { 'server/a.js': 'source', ... } and returns { status, errors, warnings } */
function lint(files, extra = []) {
  const root = path.join(WORK, 't' + (++n));
  fs.rmSync(root, { recursive: true, force: true });
  for (const [f, src] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), src); }
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'lint.js'), '--root', root, '--json', ...extra], { encoding: 'utf8' });
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* reported by the caller */ }
  return { status: r.status, errors: j ? j.errors : null, warnings: j ? j.warnings : null, large: j ? j.large : null, raw: r.stdout + r.stderr };
}
const has = (list, rule, re) => (list || []).some(f => f.rule === rule && (!re || re.test(f.msg)));

// ---- clean code, including things a naive scanner trips on
let r = lint({ 'server/ok.js': [
  "'use strict';",
  "const fs = require('fs');",
  "const { a, b: c } = require('./x'), d = 2, [e, f] = [1, 2];",
  "const re = /\\/\\/ not a comment \"quote\"/g, div = 10 / 2 / 5;",
  "const t = `outer ${a + `inner ${c}`} and ${d}`;",
  "const s = '/* not a comment */ eval(\"x\") new Function()'; // eval( in a comment",
  "/* eval('x') */",
  "function go(p, { q } = {}, ...rest) { return [p, q, rest, e, f, re, div, t, s, fs]; }",
  "const get = x => x, set = (x, y) => x + y;",
  "label: for (const k of [1]) { if (k) break label; }",
  "class K { method(z) { return z; } static make() { return new K(); } get v() { return 1; } }",
  "module.exports = { go, get, set, K };",
  '',
].join('\n') });
check('clean file: exit 0, no errors', r.status === 0 && r.errors && r.errors.length === 0, r.raw);
check('clean file: no unused / undefined warnings (tokenizer false positives)', r.warnings && !r.warnings.some(w => /unused|undefined/.test(w.rule)), r.warnings);

// ---- syntax
r = lint({ 'server/bad.js': 'const x = ;\n', 'server/good.js': 'module.exports = 1;\n' });
check('syntax error: exit 1, rule syntax, right file and line', r.status === 1 && has(r.errors, 'syntax') && r.errors[0].file === 'server/bad.js' && r.errors[0].line === 1, r.raw);
r = lint({ 'tools/shebang.js': '#!/usr/bin/env node\nmodule.exports = 1;\n' });
check('shebang line is fine', r.status === 0 && r.errors.length === 0 && !has(r.warnings, 'undefined'), r.raw);
r = lint({ 'scripts/m.mjs': 'import fs from "fs";\nexport const x = fs;\n' });
check('ES module is accepted', r.status === 0 && r.errors.length === 0, r.raw);

// ---- banned patterns
r = lint({ 'server/e.js': "const x = eval('1');\nmodule.exports = x;\n" });
check('eval() is an error', r.status === 1 && has(r.errors, 'no-eval'), r.raw);
r = lint({ 'web/e.js': "const f = new Function('a', 'return a');\nf();\n" });
check('new Function() is an error', r.status === 1 && has(r.errors, 'no-new-function'), r.raw);
r = lint({ 'server/s.js': "const a = 'eval(1)'; // eval(2)\n/* new Function('x') */\nconst o = { eval: 1 }; o.eval(3);\nmodule.exports = [a, o];\n" });
check('eval in strings, comments, as a property is not an error', r.status === 0 && r.errors.length === 0, r.errors);
r = lint({ 'web/ui.js': "const el = document.body;\nel.innerHTML = '<b>x</b>';\nel.innerHTML += 'y';\nel.insertAdjacentHTML('beforeend', 'z');\n" });
check('innerHTML = / += / insertAdjacentHTML in web/ui.js are errors', r.status === 1 && r.errors.filter(e => e.rule === 'no-innerhtml').length === 3, r.errors);
r = lint({ 'web/ui.js': "const el = document.body;\nconst same = el.innerHTML === 'x';\nel.textContent = same ? 'a' : 'b';\n" });
check('reading innerHTML / comparing is fine', r.status === 0 && r.errors.length === 0, r.errors);
r = lint({ 'web/page.js': "const el = document.body;\nel.innerHTML = '<i></i>';\n" });
check('innerHTML elsewhere in web/ is a warning only', r.status === 0 && has(r.warnings, 'innerhtml') && r.errors.length === 0, r.raw);
r = lint({ 'web/page.js': "document.write('x');\n" });
check('document.write is an error in web/', r.status === 1 && has(r.errors, 'no-document-write'), r.raw);
r = lint({ 'server/ext/x.js': "const { execSync } = require('child_process');\nconst y = process.argv[2];\nexecSync('dir ' + y);\nexecSync(`dir ${y}`);\nexecSync('echo fixed');\n" });
check('execSync with concatenation or ${} in server/ext is an error (2), a fixed string is not', r.status === 1 && r.errors.filter(e => e.rule === 'no-shell-concat').length === 2, r.errors);
r = lint({ 'server/ext/x.js': "const cp = require('child_process');\nconst y = process.argv[2];\ncp.exec('dir ' + y);\ncp.execFile('dir', [y]);\n/re/.exec(y);\n" });
check('cp.exec concatenation is an error; execFile and RegExp.exec are not', r.status === 1 && r.errors.length === 1 && r.errors[0].line === 3, r.errors);
r = lint({ 'server/other.js': "const { execSync } = require('child_process');\nexecSync('dir ' + process.argv[2]);\n" });
check('the shell rule only applies to server/ext', r.status === 0 && r.errors.length === 0, r.errors);

// ---- names
r = lint({ 'server/n.js': "const used = 1, unusedOne = 2;\nconst o = { used };\nfunction neverCalled() {}\nundefinedThing();\nmodule.exports = o;\n" });
check('unused variable and function reported', has(r.warnings, 'unused', /unusedOne/) && has(r.warnings, 'unused', /neverCalled/) && !has(r.warnings, 'unused', /'used'/), r.warnings);
check('undefined global reported', has(r.warnings, 'undefined', /undefinedThing/), r.warnings);
check('names are warnings: exit 0', r.status === 0, r.raw);
r = lint({ 'server/n.js': "const unusedOne = 1;\nfoo();\n" }, ['--fail-on-warnings']);
check('--fail-on-warnings turns warnings into exit 1', r.status === 1, r.raw);
r = lint({ 'server/n.js': "const unusedOne = 1;\nfoo();\n" }, ['--max-warnings', '5']);
check('--max-warnings above the count is exit 0', r.status === 0, r.raw);
r = lint({ 'web/a.js': "const shared = 1;\nfunction helper() {}\n", 'web/b.js': "console.log(shared); helper();\nwindow.exposed = 1;\n", 'web/c.js': "console.log(exposed);\n" });
check('web scripts share one global scope (names declared in another script)', !has(r.warnings, 'undefined') && !has(r.warnings, 'unused'), r.warnings);
r = lint({ 'server/g.js': "/* global injected */\ninjected();\n" });
check('/* global x */ comment declares a name', !has(r.warnings, 'undefined'), r.warnings);

// ---- whitespace and size
r = lint({ 'server/w.js': "const a = 1; \nmodule.exports = a;" });
check('trailing whitespace and missing final newline reported', has(r.warnings, 'trailing-space') && has(r.warnings, 'final-newline') && r.status === 0, r.warnings);
r = lint({ 'server/m.js': "const a = 1;\r\nconst b = 2;\nmodule.exports = [a, b];\n" });
check('mixed line endings reported', has(r.warnings, 'mixed-eol'), r.warnings);
r = lint({ 'server/crlf.js': "const a = 1;\r\nmodule.exports = a;\r\n" });
check('consistent CRLF is not reported', !has(r.warnings, 'mixed-eol') && !has(r.warnings, 'trailing-space'), r.warnings);
r = lint({ 'server/big.js': 'module.exports = [\n' + '  1,\n'.repeat(700) + '];\n' });
check('large file listed', r.large && r.large.some(b => b.file === 'server/big.js' && b.lines > 600), r.large);
r = lint({ 'node_modules/x/y.js': 'syntax error here', 'server/ok.js': 'module.exports = 1;\n' });
check('node_modules is skipped', r.status === 0, r.raw);

// ---- the repository itself
const real = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'lint.js'), '--json'], { encoding: 'utf8' });
let rj = null; try { rj = JSON.parse(real.stdout); } catch { /* shown below */ }
check('the repository has no lint errors', real.status === 0 && rj && rj.errors.length === 0, rj ? rj.errors : real.stdout + real.stderr);
check('the repository check covers the main folders', rj && rj.files > 100, rj && rj.files);

console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
