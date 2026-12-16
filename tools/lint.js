#!/usr/bin/env node
'use strict';
/*
 * Defender's Forge linter. No dependencies; run with node.
 *
 *   node tools/lint.js [--json] [--verbose] [--max-warnings N] [--fail-on-warnings] [path ...]
 *
 * Errors (exit status 1):
 *   - syntax errors in any .js / .cjs / .mjs file under server, web, tools, tests, scripts, build-exe, docs (and assets)
 *   - banned patterns: eval(), new Function(), document.write(), innerHTML assignments in web/ui.js,
 *     child_process exec / execSync built from string concatenation or a template with ${} in server/ext
 * Warnings (reported, never fail unless --fail-on-warnings or --max-warnings is given):
 *   - unused variables and undefined globals (a conservative token-based heuristic, see below)
 *   - innerHTML / insertAdjacentHTML elsewhere in web/
 *   - trailing whitespace, mixed line endings, missing final newline, BOM
 * Info: the largest files (over 600 lines or 80 KB), so the next split is easy to choose.
 *
 * The unused / undefined check never parses the program. It removes strings, comments, regular expressions and template text,
 * then counts identifier tokens. A declared name that appears only once in its file is "unused"; a name used but never declared
 * anywhere (declaration, parameter list, destructuring, or in another web script) and not a known global is "undefined".
 * It is deliberately generous (a name in a parameter list or an object key counts as declared / used), so it misses things
 * rather than crying wolf. A `/* global a, b *\/` comment or `// lint-ignore-file unused` silences it for a file.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const ROOT = rootArg >= 0 ? path.resolve(argv[rootArg + 1]) : path.resolve(__dirname, '..'); // --root is for the linter's own tests
const DIRS = ['server', 'web', 'tools', 'tests', 'scripts', 'build-exe', 'docs', 'assets', 'loader'];
const SKIP_DIR = new Set(['node_modules', '.git', 'work', 'dist', 'research', 'screenshots']);
const SKIP_PREFIX = ['docs/site/', 'docs/site-index/', 'build-exe/work/']; // generated output
const JS = /\.(c|m)?js$/;
const LARGE_LINES = 600, LARGE_BYTES = 80 * 1024;

// ------------------------------------------------------------------ arguments
const flag = n => argv.includes(n);
const optVal = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const targets = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--max-warnings' && argv[i - 1] !== '--root');
const maxWarnings = optVal('--max-warnings') !== undefined ? +optVal('--max-warnings') : flag('--fail-on-warnings') ? 0 : Infinity;
if (flag('--help') || flag('-h')) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\n?/, '')); process.exit(0); }

// ------------------------------------------------------------------ files
const rel = f => path.relative(ROOT, f).split(path.sep).join('/');
function walk(dir, out) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of list) {
    const f = path.join(dir, d.name);
    if (d.isDirectory()) { if (!SKIP_DIR.has(d.name) && !SKIP_PREFIX.some(p => (rel(f) + '/').startsWith(p))) walk(f, out); }
    else if (JS.test(d.name) && !SKIP_PREFIX.some(p => rel(f).startsWith(p))) out.push(f);
  }
  return out;
}
let files = [];
if (targets.length) for (const t of targets) { const f = path.resolve(t); (fs.existsSync(f) && fs.statSync(f).isDirectory()) ? walk(f, files) : files.push(f); }
else for (const d of DIRS) walk(path.join(ROOT, d), files);
files = [...new Set(files)].sort();

const findings = []; // { level: 'error'|'warn', rule, file, line, msg }
const add = (level, rule, file, line, msg) => findings.push({ level, rule, file: rel(file), line, msg });

// ------------------------------------------------------------------ 1. syntax
function syntaxCheck(file, src) {
  const code = src.replace(/^#!.*/, '//');
  try {
    // CommonJS wrapper: allows top-level return / await-free scripts exactly as node would load them
    new vm.Script('(function (exports, require, module, __filename, __dirname) {' + code + '\n})', { filename: file });
    return;
  } catch (e) {
    if (!/\.mjs$/.test(file) && !/\b(import|export)\b/.test(code)) return report(e);
    // an ES module (or a script using import / export): let node decide
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (r.status !== 0) {
      const m = /:(\d+)\n/.exec(r.stderr || '');
      add('error', 'syntax', file, m ? +m[1] : 1, ((r.stderr || '').split(/\r?\n/).find(l => /Error/.test(l)) || 'syntax error').trim());
    }
  }
  function report(e) {
    // node --check is authoritative (it also knows the file may be a browser script with top-level await etc.)
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (r.status === 0) return;
    const m = /:(\d+)\n/.exec(r.stderr || '');
    add('error', 'syntax', file, m ? +m[1] : 1, ((r.stderr || '').split(/\r?\n/).find(l => /Error/.test(l)) || e.message).trim());
  }
}

// ------------------------------------------------------------------ 2. tokenizer (strings, comments, regexes and template text removed)
const KEYWORDS = new Set('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return super switch this throw try typeof var void while with yield async await static get set null true false undefined NaN Infinity arguments'.split(' '));
// words that can still be variable names (const get = ...): not reserved
const SOFT = new Set(['get', 'set', 'static', 'async', 'of', 'await', 'yield']);
const REGEX_PREV_KW = new Set('return typeof instanceof in of new delete void throw case do else yield await'.split(' '));
/** @returns {{tokens: {t: string, v: string, line: number, i: number}[], globalsComment: Set<string>}} */
function tokenize(src) {
  src = src.replace(/^#!.*/, '');
  const tokens = [], globalsComment = new Set();
  let i = 0, line = 1;
  const n = src.length;
  const push = (t, v, at) => tokens.push({ t, v, line, i: at });
  const stack = []; // template nesting: brace depth at which a ${ opened
  let brace = 0;
  const isIdStart = c => /[A-Za-z_$\u0080-￿]/.test(c), isId = c => /[A-Za-z0-9_$\u0080-￿]/.test(c);
  function template() { // after the opening backtick or a closing } of ${ : read text up to ` or ${
    while (i < n) {
      const c = src[i];
      if (c === '\\') { if (src[i + 1] === '\n') line++; i += 2; continue; }
      if (c === '\n') line++;
      if (c === '`') { i++; push('str', '``', i); return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; push('tpl', '${', i); stack.push(brace); brace++; push('punct', '(', i); return; }
      i++;
    }
  }
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') {
      let j = src.indexOf('\n', i); if (j < 0) j = n;
      i = j; continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let j = src.indexOf('*/', i + 2); if (j < 0) j = n;
      const text = src.slice(i, j);
      const g = /^\/\*\s*(?:global|globals|exported)\s+([^*]*)/.exec(text);
      if (g) for (const w of g[1].split(/[\s,]+/)) { const name = w.replace(/:.*/, ''); if (name) globalsComment.add(name); }
      for (const ch of text) if (ch === '\n') line++;
      i = j + 2; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const text = src.slice(i, j + 1);
      i = j + 1; push('str', text, i); continue;
    }
    if (c === '`') { i++; template(); continue; }
    if (isIdStart(c)) {
      let j = i + 1; while (j < n && isId(src[j])) j++;
      push('id', src.slice(i, j), i); i = j; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i + 1; while (j < n && /[0-9A-Za-z_.]/.test(src[j])) { if ((src[j] === 'e' || src[j] === 'E') && /[+-]/.test(src[j + 1] || '')) j++; j++; }
      push('num', src.slice(i, j), i); i = j; continue;
    }
    if (c === '/') { // regex literal or division?
      const prev = tokens[tokens.length - 1];
      const isRegex = !prev || (prev.t === 'punct' && !/^[)\]}]$/.test(prev.v)) || (prev.t === 'id' && REGEX_PREV_KW.has(prev.v));
      if (isRegex) {
        let j = i + 1, cls = false;
        while (j < n && src[j] !== '\n') {
          const d = src[j];
          if (d === '\\') { j += 2; continue; }
          if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break;
          j++;
        }
        j++; while (j < n && /[a-z]/.test(src[j])) j++;
        i = j; push('str', '/re/', i); continue;
      }
    }
    if (c === '{') { brace++; push('punct', c, i); i++; continue; }
    if (c === '}') {
      brace--;
      if (stack.length && stack[stack.length - 1] === brace) { stack.pop(); push('punct', ')', i); i++; template(); continue; }
      push('punct', c, i); i++; continue;
    }
    // multi-char punctuation that matters here
    const two = src.substr(i, 3);
    if (two === '...') { push('punct', '...', i); i += 3; continue; }
    const pair = src.substr(i, 2);
    if (pair === '=>' || pair === '?.') { push('punct', pair, i); i += 2; continue; }
    push('punct', c, i); i++;
  }
  return { tokens, globalsComment };
}

// Known globals (ES, node, browser). Union is used for every file: being generous only hides real problems, never invents them.
const GLOBALS = new Set(('Object Array String Number Boolean Symbol BigInt Function Date RegExp Error TypeError RangeError ReferenceError SyntaxError EvalError URIError AggregateError ' +
  'Math JSON Promise Proxy Reflect Map Set WeakMap WeakSet WeakRef FinalizationRegistry Intl ArrayBuffer SharedArrayBuffer DataView Atomics ' +
  'Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array BigInt64Array BigUint64Array ' +
  'parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI escape unescape globalThis queueMicrotask structuredClone ' +
  'require module exports __dirname __filename process Buffer console global setTimeout clearTimeout setInterval clearInterval setImmediate clearImmediate ' +
  'URL URLSearchParams TextEncoder TextDecoder AbortController AbortSignal Event EventTarget fetch Headers Request Response FormData Blob File performance crypto atob btoa ' +
  'window document navigator location history localStorage sessionStorage alert confirm prompt requestAnimationFrame cancelAnimationFrame ' +
  'Image Audio HTMLElement Element Node NodeList MutationObserver IntersectionObserver ResizeObserver CustomEvent KeyboardEvent MouseEvent WebSocket Worker ' +
  'XMLHttpRequest CanvasRenderingContext2D OffscreenCanvas ImageData Path2D DOMParser Option getComputedStyle matchMedia screen self top parent frames ' +
  'WebGLRenderingContext WebGL2RenderingContext SVGElement DOMException BroadcastChannel MessageChannel Notification IDBKeyRange indexedDB createImageBitmap ' +
  'ReadableStream WritableStream TransformStream CompressionStream DecompressionStream CSS CSSStyleSheet FileReader Selection Range DataTransfer ' +
  'eval getSelection scrollTo scrollBy scrollX scrollY innerWidth innerHeight outerWidth outerHeight devicePixelRatio addEventListener removeEventListener dispatchEvent postMessage ' +
  'requestIdleCallback cancelIdleCallback visualViewport customElements speechSynthesis Intl DOMMatrix DOMPoint DOMRect Uint8Array TextDecoderStream ImageBitmap ' +
  'test describe it before after suite').split(' '));

/** Names a file declares: declaration keywords, parameter lists, destructuring, arrow params, catch bindings, labels. */
const isReserved = w => KEYWORDS.has(w) && !SOFT.has(w);
function declared(tokens) {
  const names = new Set();
  names.simple = new Set(); // plain `const x` bindings (not patterns): the ones reported when unused
  const closeOf = { '(': ')', '[': ']', '{': '}' };
  const matching = (k) => { // index of the bracket closing tokens[k]
    const open = tokens[k].v, close = closeOf[open]; let d = 0;
    for (let j = k; j < tokens.length; j++) { if (tokens[j].t === 'punct') { if (tokens[j].v === open) d++; else if (tokens[j].v === close && --d === 0) return j; } }
    return tokens.length - 1;
  };
  const addRange = (a, b) => { for (let j = a; j <= b; j++) if (tokens[j].t === 'id' && !isReserved(tokens[j].v)) names.add(tokens[j].v); };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.t === 'id') {
      if (t.v === 'const' || t.v === 'let' || t.v === 'var') {
        // const a = 1, { b, c: d } = o, [e] = l;  for (const k of ...)
        let j = k + 1;
        for (;;) {
          const u = tokens[j];
          if (!u) break;
          if (u.t === 'punct' && (u.v === '{' || u.v === '[')) { const e = matching(j); addRange(j, e); j = e + 1; }
          else if (u.t === 'id' && !isReserved(u.v)) { names.add(u.v); names.simple.add(u.v); j++; }
          else break;
          if (tokens[j] && tokens[j].v === '=' && tokens[j].t === 'punct') { // skip the initialiser up to a comma or the end of the statement
            let depth = 0;
            for (j++; j < tokens.length; j++) {
              const v = tokens[j];
              if (v.t === 'punct') {
                if ('([{'.includes(v.v)) depth++; else if (')]}'.includes(v.v)) { if (depth === 0) break; depth--; }
                else if ((v.v === ',' || v.v === ';') && depth === 0) break;
              } else if (v.t === 'id' && depth === 0 && (v.v === 'of' || v.v === 'in')) break;
              const nx = tokens[j + 1];
              if (depth === 0 && nx && nx.line > v.line && nx.t === 'id' && /^(const|let|var|function|class|if|for|while|return|throw|try|switch|export|import|break|continue)$/.test(nx.v)) { j++; break; } // no semicolon
            }
          }
          if (tokens[j] && tokens[j].t === 'punct' && tokens[j].v === ',') j++; else break;
        }
      } else if (t.v === 'break' || t.v === 'continue') {
        if (tokens[k + 1] && tokens[k + 1].t === 'id' && tokens[k + 1].line === t.line && !isReserved(tokens[k + 1].v)) names.add(tokens[k + 1].v);
      } else if (t.v === 'function' || t.v === 'class') {
        let j = k + 1; if (tokens[j] && tokens[j].v === '*') j++;
        if (tokens[j] && tokens[j].t === 'id' && !isReserved(tokens[j].v)) names.add(tokens[j].v);
      }
    } else if (t.t === 'punct' && t.v === '(') {
      const e = matching(k), nx = tokens[e + 1];
      if (nx && ((nx.t === 'punct' && (nx.v === '{' || nx.v === '=>')))) addRange(k + 1, e - 1); // parameter list (or an if/for/catch head: generous)
    } else if (t.t === 'punct' && t.v === '=>') {
      const p = tokens[k - 1]; if (p && p.t === 'id') names.add(p.v);
    } else if (t.t === 'id' && tokens[k + 1] && tokens[k + 1].v === ':' && (k === 0 || tokens[k - 1].v === ';' || tokens[k - 1].v === '{' || tokens[k - 1].v === '}')) names.add(t.v); // label
  }
  return names;
}

function lintNames(file, src, webDeclared, webText) {
  if (/lint-ignore-file\s+(unused|names)/.test(src)) return;
  const { tokens, globalsComment } = tokenize(src);
  const decl = declared(tokens);
  const isWeb = rel(file).startsWith('web/');
  const uses = new Map(); // name -> count of non-property identifier tokens
  const firstLine = new Map();
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.t !== 'id') continue;
    const p = tokens[k - 1];
    if (p && p.t === 'punct' && (p.v === '.' || p.v === '?.') && !(tokens[k - 2] && tokens[k - 2].v === '.' && p.v === '.')) continue; // property access
    uses.set(t.v, (uses.get(t.v) || 0) + 1);
    if (!firstLine.has(t.v)) firstLine.set(t.v, t.line);
  }
  // unused: declared by a declaration keyword, mentioned once only. Parameters and destructured names are not reported.
  const simple = new Set(decl.simple);
  for (let k = 0; k < tokens.length - 1; k++) {
    const t = tokens[k], nx = tokens[k + 1];
    if (t.t !== 'id') continue;
    if ((t.v === 'const' || t.v === 'let' || t.v === 'var') && nx.t === 'id' && !isReserved(nx.v)) simple.add(nx.v);
    const before = tokens[k - 1]; // a named function expression (module.exports = function name) is not a declaration
    if ((t.v === 'function' || t.v === 'class') && nx.t === 'id' && !isReserved(nx.v) && (!before || /^[;{}]$/.test(before.v) || (before.t === 'id' && /^(export|async|default)$/.test(before.v)) || before.v === ')')) simple.add(nx.v);
  }
  // a name written as a plain `{ name }` object shorthand or exported through exports.name counts as used because it is mentioned twice
  for (const name of simple) {
    const elsewhere = isWeb && new RegExp('\\b' + name.replace(/\$/g, '\\$') + '\\b').test(webText(file)); // used by another script tag
    if (uses.get(name) === 1 && !name.startsWith('_') && !globalsComment.has(name) && !elsewhere) add('warn', 'unused', file, firstLine.get(name), `'${name}' is declared but never used`);
  }
  // undefined: used, never declared in this file (or any web script for web/), not a global
  const reported = new Set();
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.t !== 'id' || KEYWORDS.has(t.v) || GLOBALS.has(t.v) || decl.has(t.v) || globalsComment.has(t.v) || reported.has(t.v)) continue;
    const p = tokens[k - 1], nx = tokens[k + 1];
    if (p && p.t === 'punct' && (p.v === '.' || p.v === '?.')) continue;
    if (nx && nx.t === 'punct' && nx.v === ':') continue;                          // object key (or ternary: generous)
    if (nx && nx.t === 'punct' && nx.v === '(' && p && (p.v === '{' || p.v === ',' || p.v === '}' || p.v === ';' || p.t === 'id' && /^(get|set|async|static)$/.test(p.v)) && tokens[tokens.findIndex((u, ix) => ix > k && u.v === ')' ) + 1]?.v === '{') continue; // method shorthand
    if (p && p.t === 'id' && /^(get|set|static|async)$/.test(p.v)) continue;
    if (isWeb && webDeclared.has(t.v)) continue;
    if (/^[A-Z][A-Z0-9_]*$/.test(t.v) && isWeb) { /* constants shared by script tags are caught by webDeclared above */ }
    reported.add(t.v);
    add('warn', 'undefined', file, t.line, `'${t.v}' is not defined (no declaration, parameter or known global)`);
  }
}

// ------------------------------------------------------------------ 3. banned patterns (work on the token stream, so strings and comments never match)
function lintBanned(file, src) {
  const r = rel(file);
  if (/^tests\//.test(r) && /lint/.test(r)) return;
  const { tokens } = tokenize(src);
  const inExt = r.startsWith('server/ext/'), isUi = r === 'web/ui.js', isWeb = r.startsWith('web/');
  const lineOf = k => tokens[k].line;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k], p = tokens[k - 1], nx = tokens[k + 1];
    if (t.t !== 'id') continue;
    const prop = p && p.t === 'punct' && (p.v === '.' || p.v === '?.');
    if (!prop && t.v === 'eval' && nx && nx.v === '(' && !r.startsWith('tests/')) add('error', 'no-eval', file, t.line, 'eval() is banned');
    if (t.v === 'Function' && p && p.v === 'new' && nx && nx.v === '(' && !r.startsWith('tests/')) add('error', 'no-new-function', file, t.line, 'new Function() is banned');
    if (prop && t.v === 'write' && p && tokens[k - 2] && tokens[k - 2].v === 'document' && isWeb) add('error', 'no-document-write', file, t.line, 'document.write() is banned');
    if (prop && t.v === 'innerHTML' && nx && nx.t === 'punct' && nx.v === '=' && tokens[k + 2] && tokens[k + 2].v !== '=') {
      if (isUi) add('error', 'no-innerhtml', file, t.line, 'innerHTML assignment in web/ui.js (build nodes with el() / textContent)');
      else if (isWeb) add('warn', 'innerhtml', file, t.line, 'innerHTML assignment (check that no user or file text reaches it unescaped)');
    }
    if (prop && t.v === 'innerHTML' && nx && nx.v === '+' && tokens[k + 2] && tokens[k + 2].v === '=') {
      if (isUi) add('error', 'no-innerhtml', file, t.line, 'innerHTML += in web/ui.js');
      else if (isWeb) add('warn', 'innerhtml', file, t.line, 'innerHTML += assignment');
    }
    if (prop && t.v === 'insertAdjacentHTML' && isWeb) add(isUi ? 'error' : 'warn', isUi ? 'no-innerhtml' : 'innerhtml', file, t.line, 'insertAdjacentHTML');
    if (inExt && (t.v === 'exec' || t.v === 'execSync') && nx && nx.v === '(' && (!prop || /child_process|cp|childProcess/.test(tokens[k - 2]?.v || ''))) {
      // scan the first argument for concatenation or a template with ${}
      let depth = 0, bad = false;
      for (let j = k + 1; j < tokens.length; j++) {
        const u = tokens[j];
        if (u.t === 'punct') { if (u.v === '(' || u.v === '[' || u.v === '{') depth++; else if (u.v === ')' || u.v === ']' || u.v === '}') { depth--; if (depth === 0) break; } else if (u.v === ',' && depth === 1) break; else if (u.v === '+' && depth === 1) bad = true; }
        if (u.t === 'tpl' && depth === 1) bad = true; // template with ${}
      }
      if (bad) add('error', 'no-shell-concat', file, lineOf(k), `${t.v}() with a command built from strings: use execFile / spawn with an argument array`);
    }
  }
}

// ------------------------------------------------------------------ 4. whitespace and size
const stats = { files: 0, lines: 0, crlf: 0, lf: 0, trailing: 0 };
function lintWhitespace(file, buf, src) {
  const isCrlf = /\r\n/.test(src), isLf = /(^|[^\r])\n/.test(src);
  stats.files++;
  if (isCrlf && isLf) {
    const crlf = (src.match(/\r\n/g) || []).length, lf = (src.match(/(^|[^\r])\n/g) || []).length;
    add('warn', 'mixed-eol', file, 1, `mixed line endings (${crlf} CRLF, ${lf} LF)`);
  }
  if (isCrlf) stats.crlf++; else stats.lf++;
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) add('warn', 'bom', file, 1, 'UTF-8 byte order mark');
  const lines = src.split(/\r?\n/);
  stats.lines += lines.length;
  let n = 0, first = 0;
  lines.forEach((l, i) => { if (/[ \t]+$/.test(l)) { n++; if (!first) first = i + 1; } });
  if (n) { stats.trailing += n; add('warn', 'trailing-space', file, first, `${n} line${n > 1 ? 's' : ''} with trailing whitespace`); }
  if (src.length && !src.endsWith('\n')) add('warn', 'final-newline', file, lines.length, 'no newline at end of file');
}

// ------------------------------------------------------------------ run
const sources = new Map();
for (const f of files) {
  let buf; try { buf = fs.readFileSync(f); } catch (e) { add('error', 'read', f, 1, e.message); continue; }
  sources.set(f, { buf, src: buf.toString('utf8') });
}
// names declared anywhere in web/*.js: those scripts share one global scope on the page
const webDeclared = new Set();
for (const [f, { src }] of sources) if (rel(f).startsWith('web/') && !/lint-ignore-file/.test(src)) for (const n of declared(tokenize(src).tokens)) webDeclared.add(n);
// ... and also what docs pages and the web pages define with window.x = / globalThis.x =
for (const [f, { src }] of sources) for (const m of src.matchAll(/\b(?:window|globalThis|self|root|this)\.([A-Za-z_$][\w$]*)\s*=[^=]/g)) webDeclared.add(m[1]); // (also docs/md.js and friends, which web pages load as scripts)

// text of every other web script and page (a top-level name may be used by another script tag)
const webAll = [...sources].filter(([f]) => rel(f).startsWith('web/')).map(([f, v]) => [f, v.src]);
const htmlText = (() => { try { return fs.readdirSync(path.join(ROOT, 'web')).filter(n => n.endsWith('.html')).map(n => fs.readFileSync(path.join(ROOT, 'web', n), 'utf8')).join('\n'); } catch { return ''; } })();
const webText = file => webAll.filter(([f]) => f !== file).map(([, t]) => t).join('\n') + '\n' + htmlText;

for (const [f, { buf, src }] of sources) {
  syntaxCheck(f, src);
  if (findings.some(x => x.file === rel(f) && x.rule === 'syntax')) continue; // the token checks would only repeat the error
  lintBanned(f, src);
  lintNames(f, src, webDeclared, webText);
  lintWhitespace(f, buf, src);
}

// big files
const big = [];
for (const [f, { buf, src }] of sources) {
  const lines = src.split('\n').length;
  if (lines > LARGE_LINES || buf.length > LARGE_BYTES) big.push({ file: rel(f), lines, kb: Math.round(buf.length / 1024) });
}
big.sort((a, b) => b.lines - a.lines);

// ------------------------------------------------------------------ report
const errors = findings.filter(f => f.level === 'error'), warns = findings.filter(f => f.level === 'warn');
if (flag('--json')) {
  console.log(JSON.stringify({ files: stats.files, errors, warnings: warns, large: big, stats }, null, 1));
} else {
  const show = (list, label) => { for (const f of list) console.log(`${label} ${f.file}:${f.line}  [${f.rule}] ${f.msg}`); };
  show(errors, 'error');
  if (flag('--verbose')) show(warns, 'warn ');
  else {
    // summarise warnings per rule, with the first few examples
    const byRule = new Map();
    for (const w of warns) (byRule.get(w.rule) || byRule.set(w.rule, []).get(w.rule)).push(w);
    for (const [rule, list] of [...byRule].sort()) {
      console.log(`warn  ${rule}: ${list.length} in ${new Set(list.map(x => x.file)).size} files`);
      for (const w of list.slice(0, 3)) console.log(`        ${w.file}:${w.line}  ${w.msg}`);
      if (list.length > 3) console.log(`        ... ${list.length - 3} more (--verbose lists all)`);
    }
  }
  if (big.length) {
    console.log(`info  large files (over ${LARGE_LINES} lines or ${LARGE_BYTES / 1024} KB):`);
    for (const b of big.slice(0, 12)) console.log(`        ${b.file}  ${b.lines} lines, ${b.kb} KB`);
    if (big.length > 12) console.log(`        ... ${big.length - 12} more`);
  }
  console.log(`info  line endings: ${stats.lf} LF files, ${stats.crlf} CRLF files; ${stats.trailing} lines with trailing whitespace`);
  console.log(`${stats.files} files checked: ${errors.length} error${errors.length === 1 ? '' : 's'}, ${warns.length} warning${warns.length === 1 ? '' : 's'}`);
}
process.exit(errors.length || warns.length > maxWarnings ? 1 : 0);
