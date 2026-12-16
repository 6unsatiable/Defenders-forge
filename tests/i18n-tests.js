'use strict';
// Tests for the interface translation system (web/i18n.js, web/lang/*.json, data-i18n markup, t() calls).
//   node tests/i18n-tests.js              run the checks
//   node tests/i18n-tests.js --write-en   regenerate web/lang/en.json from the source (the English text in the pages and code is the source of truth)
// Does not touch the game folder and needs no server.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..'), WEB = path.join(ROOT, 'web'), LANG = path.join(WEB, 'lang');
const SHIPPED = ['es', 'de', 'fr', 'pt-BR', 'ru', 'zh-CN'];
// Pages whose static text is extracted (data-i18n). Other pages work untranslated (English) and are listed in docs/localization.md.
const PAGES = ['settings', 'mods', 'workshop', 'play', 'index', 'dashboard', 'docs', 'history', 'backups', 'missions', 'builds', 'save', 'devtools', '404', 'wavedit', 'leveledit', 'assets', 'balance', 'modindex', 'perf', 'replay', 'styleguide'];
const RUNTIME_BUDGET = 54; // English literals page scripts still show without t(); lower it when you convert some. Game terms (enemy names) and default script titles are not counted.
const SCRIPTS = ['ui.js', 'nav.js', 'settings-page.js', 'mods-page.js', 'workshop-page.js', 'play-page.js', 'app.js', 'dashboard-page.js', 'docs-page.js', 'docs-extra.js', 'history-page.js', 'backups-page.js', 'missions-page.js', 'builds-page.js', 'save-page.js', 'devtools-page.js', 'wavedit-core.js', 'wavedit-page.js', 'leveledit-page.js', 'assets-render.js', 'assets-page.js', 'balance-page.js', 'modindex-page.js', 'perf-page.js', 'replay-page.js', 'styleguide.js'];

// ---------- extraction ----------
const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
function fromHtml(file, out, problems) {
  const h = fs.readFileSync(path.join(WEB, file), 'utf8');
  const add = (k, v, where) => { if (out[k] != null && out[k] !== v) problems.push(file + ': key ' + k + ' has two English texts (' + where + ')'); out[k] = v; };
  let m;
  const re = /<([a-z0-9]+)((?:\s[^<>]*?)?)>([^<>]*)<\/\1>/gi;
  while ((m = re.exec(h))) { const k = /\sdata-i18n="([^"]+)"/.exec(m[2]); if (k) add(k[1], decode(m[3].trim()), 'text'); }
  const reHtml = /<([a-z0-9]+)((?:\s[^<>]*?)?\sdata-i18n-html(?:\s[^<>]*?)?)>([\s\S]*?)<\/\1>/gi; // elements with inline <code>/<b>... (key ends with _html)
  while ((m = reHtml.exec(h))) { const k = /\sdata-i18n="([^"]+)"/.exec(m[2]); if (k) add(k[1], m[3].trim(), 'html'); }
  const tags = /<([a-z0-9]+)((?:\s[^<>]*?)?)\/?>/gi;
  while ((m = tags.exec(h))) {
    const spec = /\sdata-i18n-attr="([^"]+)"/.exec(m[2]); if (!spec) continue;
    for (const part of spec[1].split(';')) {
      const [a, k] = part.split(':'); const v = new RegExp('\\s' + a + '="([^"]*)"').exec(m[2]);
      if (!v) problems.push(file + ': data-i18n-attr names ' + a + ' but the tag has none'); else add(k, decode(v[1]), a);
    }
  }
}
function fromJs(file, out, problems) {
  const s = fs.readFileSync(path.join(WEB, file), 'utf8');
  const re = /(?<![\w$.])(?:F\.|Forge\.|window\.Forge\.)?(?:T|t|th)\(\s*(['"])([A-Za-z0-9_.\-]+)\1\s*,\s*(['"])((?:\\.|(?!\3)[^\\\n])*)\3/g;
  let m;
  while ((m = re.exec(s))) {
    let v; try { v = new Function('return ' + m[3] + m[4] + m[3])(); } catch (e) { problems.push(file + ': cannot read default of ' + m[2]); continue; }
    if (out[m[2]] != null && out[m[2]] !== v) problems.push(file + ': key ' + m[2] + ' has two English texts');
    out[m[2]] = v;
  }
}
function navKeys(out) { // nav.js builds page keys from its PAGES list
  const s = fs.readFileSync(path.join(WEB, 'nav.js'), 'utf8');
  const re = /^\s*\['([^']+)', '([^']+)', ("[^"]*"|'[^']*'), '([A-Za-z]+)'\],?$/gm; let m; const groups = new Set();
  while ((m = re.exec(s))) {
    const id = m[1] === '/' ? 'items' : m[1].replace(/^\//, '').replace(/\.html$/, '');
    out['nav.' + id + '.t'] = m[2]; out['nav.' + id + '.d'] = new Function('return ' + m[3])(); groups.add(m[4]);
  }
  for (const g of groups) out['nav.group.' + g.toLowerCase()] = g;
  return groups.size;
}
function extract() {
  const out = {}, problems = [];
  for (const p of PAGES) fromHtml(p + '.html', out, problems);
  for (const j of SCRIPTS) fromJs(j, out, problems);
  const ng = navKeys(out);
  const sorted = {}; for (const k of Object.keys(out).sort()) sorted[k] = out[k];
  return { en: sorted, problems, navGroups: ng };
}

if (process.argv.includes('--write-en')) {
  const { en, problems } = extract();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  fs.mkdirSync(LANG, { recursive: true });
  fs.writeFileSync(path.join(LANG, 'en.json'), JSON.stringify(en, null, 1) + '\n');
  for (const f of fs.readdirSync(LANG)) if (f.endsWith('.json') && f !== 'en.json') fs.copyFileSync(path.join(LANG, f), path.join(WEB, 'lang-' + f)); // flat copies for the flat file server
  console.log('wrote web/lang/en.json with ' + Object.keys(en).length + ' keys and flat copies of the other bundles');
  process.exit(0);
}

if (process.argv.includes('--missing')) { // keys of the source that some shipped bundle still lacks: translators start here
  const { en } = extract(), out = {};
  for (const c of SHIPPED) { let d = {}; try { d = JSON.parse(fs.readFileSync(path.join(LANG, c + '.json'), 'utf8')); } catch (e) { /* none yet */ } for (const k of Object.keys(en)) if (!(k in d)) out[k] = en[k]; }
  console.log(JSON.stringify(out, null, 1)); process.exit(0);
}

// ---------- tiny harness ----------
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log('FAIL  ' + name + (extra ? '\n      ' + extra : '')); } };
const eq = (a, b, name) => ok(a === b, name, 'got ' + JSON.stringify(a) + ' expected ' + JSON.stringify(b));
const varsOf = s => [...String(s).matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map(m => m[1]).sort().join(',');
const ALLOWED_TAG = /^(b|i|em|strong|code|kbd|br)$/i;

// ---------- load the runtime in a sandbox ----------
function runtime(lang, dict, search) {
  const store = {}; if (lang) store['forge.lang'] = lang;
  const doc = { readyState: 'complete', documentElement: { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, body: null };
  const sb = {
    window: null, document: doc, location: { search: search || '', href: 'http://x/' }, navigator: { languages: ['en-US'], language: 'en-US' },
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    XMLHttpRequest: function () { this.open = () => {}; this.send = () => { this.status = dict ? 200 : 404; this.responseText = JSON.stringify(dict || {}); }; },
    URLSearchParams, Intl, console, URL, encodeURIComponent, MutationObserver: undefined,
  };
  sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(WEB, 'i18n.js'), 'utf8'), sb, { filename: 'i18n.js' });
  return { F: sb.Forge, doc, store };
}

// ---------- 1. runtime behaviour ----------
{
  const { F, doc } = runtime(null, null);
  eq(F.t('x.k', 'Hello {name}', { name: 'Ann' }), 'Hello Ann', 't: variables');
  eq(F.t('x.missing', 'Fallback text'), 'Fallback text', 't: English fallback for a missing key');
  eq(F.t('x.nodef'), 'x.nodef', 't: key as last resort');
  const p = '{n, plural, =0 {no files} one {# file} other {# files}}';
  eq(F.t('x.p', p, { n: 0 }), 'no files', 'plural =0');
  eq(F.t('x.p', p, { n: 1 }), '1 file', 'plural one');
  eq(F.t('x.p', p, { n: 1234 }), '1,234 files', 'plural other with formatted number');
  eq(F.t('x.n', '{n, number} items', { n: 1234567 }), '1,234,567 items', '{n, number}');
  eq(F.th('x.h', 'Hi <b>{n}</b>', { n: '<img src=x onerror=alert(1)>' }), 'Hi <b>&lt;img src=x onerror=alert(1)&gt;</b>', 'th escapes variables');
  const dirty = F.th('x.h3', 'a <script>alert(1)</script> <a href="x">l</a> <b onclick="z">x</b> <br>');
  ok(!/<script|<a |onclick=\"|<b onclick/i.test(dirty) && dirty.includes('<br>'), 'th keeps only plain allowed tags', dirty);
  eq(F.i18n.lang, 'en', 'default language');
  eq(doc.documentElement.attrs.dir, 'ltr', 'ltr for English');
  ok(F.t('x.html', '<b>x</b>') === '<b>x</b>', 't returns text as is (callers use textContent)');
}
{
  const { F, doc } = runtime('de', { 'a.b': 'Hallo {name}', 'a.p': '{n, plural, one {# Datei} other {# Dateien}}' });
  eq(F.i18n.lang, 'de', 'stored language is used');
  eq(F.t('a.b', 'Hello {name}', { name: 'X' }), 'Hallo X', 'bundle text used');
  eq(F.t('a.p', 'x', { n: 2 }), '2 Dateien', 'bundle plural');
  eq(F.t('a.none', 'English only'), 'English only', 'missing key falls back to English');
  eq(F.t('__proto__', 'safe'), 'safe', 'prototype keys are not looked up');
  eq(doc.documentElement.attrs.lang, 'de', 'html lang set');
}
{
  const r = runtime('ar', null); eq(r.doc.documentElement.attrs.dir, 'rtl', 'Arabic sets dir=rtl');
  const h = runtime('he', null); eq(h.doc.documentElement.attrs.dir, 'rtl', 'Hebrew sets dir=rtl');
  eq(runtime(null, null, '?lang=fr').F.i18n.lang, 'fr', '?lang= wins');
  eq(runtime(null, null, '?lang=pt').F.i18n.lang, 'pt-BR', 'pt maps to pt-BR');
  eq(runtime(null, null, '?lang=zh-Hans').F.i18n.lang, 'zh-CN', 'zh-Hans maps to zh-CN');
  eq(runtime(null, null, '?lang=<script>').F.i18n.lang, 'en', 'a hostile ?lang= is ignored');
  eq(runtime(null, { 'a': '{' }).F.t('a', 'x'), 'x', 'sanity (english, bundle not loaded)');
  const bad = runtime('de', { 'k': '{n, plural, one {# a}' }); // broken message must not throw
  ok(typeof bad.F.t('k', 'x', { n: 1 }) === 'string', 'a broken message does not throw');
}

// ---------- 2. source extraction ----------
const { en, problems } = extract();
ok(problems.length === 0, 'English texts in pages and code agree', problems.join('; '));
const keys = Object.keys(en);
ok(keys.length > 300, 'extracted at least 300 keys (got ' + keys.length + ')');
for (const k of keys) if (!/^[a-z0-9_.\-]+$/i.test(k)) ok(false, 'key format ' + k);

// ---------- 3. bundles ----------
let enFile = null;
try { enFile = JSON.parse(fs.readFileSync(path.join(LANG, 'en.json'), 'utf8')); ok(true, 'en.json parses'); } catch (e) { ok(false, 'en.json parses', e.message); }
if (enFile) {
  const a = Object.keys(enFile).sort().join('\n'), b = keys.slice().sort().join('\n');
  ok(a === b, 'en.json lists exactly the keys used by the source (run: node tests/i18n-tests.js --write-en)', 'differs: ' + keys.filter(k => !(k in enFile)).slice(0, 5).join(', ') + ' | ' + Object.keys(enFile).filter(k => !(k in en)).slice(0, 5).join(', '));
  for (const k of keys) if (enFile[k] !== en[k]) { ok(false, 'en.json text of ' + k + ' is stale (run --write-en)'); break; }
}
const files = fs.existsSync(LANG) ? fs.readdirSync(LANG).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(c => c !== 'en') : [];
for (const c of SHIPPED) ok(files.includes(c), 'bundle shipped: ' + c);
const rules = {};
for (const c of files) {
  let d; try { d = JSON.parse(fs.readFileSync(path.join(LANG, c + '.json'), 'utf8')); } catch (e) { ok(false, c + ': valid JSON', e.message); continue; }
  ok(d && typeof d === 'object' && !Array.isArray(d), c + ': is an object');
  const missing = keys.filter(k => !(k in d)), extra = Object.keys(d).filter(k => !(k in en));
  ok(missing.length === 0, c + ': has every key', missing.length + ' missing, e.g. ' + missing.slice(0, 6).join(', '));
  ok(extra.length === 0, c + ': has no unknown keys', extra.slice(0, 6).join(', '));
  let bad = 0, same = 0;
  for (const k of keys) {
    const v = d[k]; if (v == null) continue;
    if (typeof v !== 'string' || !v.trim()) { ok(false, c + ': ' + k + ' is a non-empty string'); continue; }
    if (varsOf(v) !== varsOf(en[k])) { ok(false, c + ': ' + k + ' placeholders match', 'en {' + varsOf(en[k]) + '} vs {' + varsOf(v) + '}'); bad++; }
    // balanced braces and a plural "other" branch
    let depth = 0, neg = false; for (const ch of v) { if (ch === '{') depth++; else if (ch === '}') { depth--; if (depth < 0) neg = true; } }
    if (depth !== 0 || neg) ok(false, c + ': ' + k + ' has balanced braces');
    if (/plural/.test(en[k])) {
      const base = c.split('-')[0], need = new Intl.PluralRules(base).resolvedOptions().pluralCategories.filter(x => x !== 'many' || /^(ru|uk|pl|ar)$/.test(base)); // es/fr/pt "many" is only for millions: falls back to "other"
      for (const cat of need) if (!new RegExp('(^|[\\s,])' + cat + '\\s*\\{').test(v)) ok(false, c + ': ' + k + ' has the plural form "' + cat + '"');
      ok(/other\s*\{/.test(v), c + ': ' + k + ' has an "other" branch');
    }
    if (/<|>/.test(v) && !(/_html$/.test(k))) ok(false, c + ': ' + k + ' contains markup but is not an _html key');
    for (const t of v.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)) if (!ALLOWED_TAG.test(t[1]) || t[2].trim()) ok(false, c + ': ' + k + ' uses a tag that is not allowed (' + t[0] + ')');
    if (v === en[k] && /[a-z]{4}/.test(v)) same++;
  }
  ok(bad === 0, c + ': placeholders are intact');
  // a translation that is identical to English for most strings is a copy, not a translation
  ok(same < keys.length * 0.35, c + ': most strings are really translated', same + ' of ' + keys.length + ' equal English');
  // terms that must stay as they are
  for (const k of keys) { for (const term of ['Dungeon Defenders', 'Lua', 'Forge', 'forge.ini', '.forgemod']) if (en[k].includes(term) && !(d[k] || '').includes(term) && !/^nav\./.test(k) && term !== 'Forge') ok(false, c + ': ' + k + ' keeps "' + term + '"'); }
  rules[c] = d;
  let flat = null; try { flat = fs.readFileSync(path.join(WEB, 'lang-' + c + '.json'), 'utf8'); } catch (e) { /* missing */ }
  ok(flat === fs.readFileSync(path.join(LANG, c + '.json'), 'utf8'), c + ': web/lang-' + c + '.json is an identical copy (run --write-en)');
}
// bundles used by the runtime give the text back in each language
for (const c of Object.keys(rules)) {
  const { F } = runtime(c, rules[c]);
  eq(F.t('nav.group.edit', 'Edit'), rules[c]['nav.group.edit'], c + ': runtime serves the bundle');
  eq(F.i18n.dir, 'ltr', c + ': ltr');
}

// ---------- 4. lint: static text on extracted pages that is neither translated nor deliberately English ----------
const LEFT_OK = [
  /^[\d\s\-–—·•×x%/:.,()+*=<>!?#|~^_&;"'“”’‘…★☆▲▼◀▶✓✕✖-]*$/, /^\d/, /^[A-Za-z0-9_.\\\/:-]+\.(js|json|lua|ini|forgemod|md)$/, /: \?$/, /^(loading|working)\W*$/i,
  /^(UDP|STUN|JSON|Lua|OBJ|PNG|ini|DD_Lev_02|forge\.log)$/i, /^[a-z]{1,3}$/i,
];
let lintCount = 0; const lintList = [];
for (const p of PAGES) {
  const raw = fs.readFileSync(path.join(WEB, p + '.html'), 'utf8');
  const h = raw.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  ok(/<script src="\/i18n\.js"><\/script>/.test(raw), p + '.html loads i18n.js');
  const re = /<([a-z0-9]+)((?:\s[^<>]*?)?)>([^<>]+)<\/\1>/gi; let m;
  while ((m = re.exec(h))) {
    const t = decode(m[3]).trim(); if (!/[A-Za-z]{3}/.test(t)) continue;
    if (/\sdata-i18n="/.test(m[2]) || /^(code|kbd|pre|samp|option)$/i.test(m[1]) && /^[\w.\-]+$/.test(t)) continue;
    if (/\sid="(status|age|sub|folder)"/.test(m[2])) continue; // filled in by the page script
    if (LEFT_OK.some(r => r.test(t))) continue;
    if (/\sdata-keep-en\b/.test(m[2])) continue;
    lintCount++; lintList.push(p + ': ' + t.slice(0, 60));
  }
}
// The budget documents how much static English text is still outside the extraction (examples, game terms, text the page script writes).
ok(lintCount <= 60, 'few static English strings are left outside the translation (' + lintCount + ' left, limit 60)', lintList.slice(0, 40).join('\n      '));
if (process.argv.includes('--lint')) console.log(lintList.join('\n'));

// ---------- 4b. lint: English text that page scripts still show without t() ----------
// Counts string literals that go straight into a visible spot (toast, textContent, title, placeholder, label, aria-label) and look like English words.
// Text that comes from the server (mod names, item names, messages) is not a literal, so it is not counted. The budget only goes down.
const RUNTIME_SINKS = /(?:\btoast(?:\.\w+)?\(|\btextContent\s*[:=]|\btitle:|\bplaceholder:|\blabel:|\bconfirmLabel:|aria-label['"]?\s*[:,]|\.textContent\s*=)\s*(['"])([A-Z][a-z]+[^'"\n]{3,})\1/g;
let runtimeLeft = 0; const runtimeList = [];
for (const j of SCRIPTS) {
  const s = fs.readFileSync(path.join(WEB, j), 'utf8').split('\n');
  s.forEach((line, i) => { RUNTIME_SINKS.lastIndex = 0; let m; while ((m = RUNTIME_SINKS.exec(line))) { if (/^(Forge|Defender|Dungeon|Lua|DunDef|Goblin|Kobold|Skeleton|Dark Elf|Wyvern|Ogre|My waves)/.test(m[2])) continue; runtimeLeft++; runtimeList.push(j + ':' + (i + 1) + ': ' + m[2].slice(0, 50)); } });
}
ok(runtimeLeft <= RUNTIME_BUDGET, 'few English texts built by page scripts are left outside t() (' + runtimeLeft + ' left, limit ' + RUNTIME_BUDGET + ')', runtimeList.slice(0, 40).join('\n      '));
if (process.argv.includes('--lint')) console.log(runtimeList.join('\n'));

// ---------- 5. no t()/th() text goes into innerHTML ----------
for (const j of SCRIPTS) {
  const s = fs.readFileSync(path.join(WEB, j), 'utf8');
  const bad = [...s.matchAll(/innerHTML\s*=[^;\n]*\b(?:F\.|Forge\.)?t\(/g)];
  ok(bad.length === 0, j + ': t() output is never written with innerHTML (use textContent, or th() for an _html key)');
}

// ---------- 6. switcher, build ----------
const nav = fs.readFileSync(path.join(WEB, 'nav.js'), 'utf8');
ok(/nav-lang/.test(nav) && /mountSwitcher/.test(nav), 'the navigation bar has a language switcher');
ok(/data-lang-switch/.test(fs.readFileSync(path.join(WEB, 'settings.html'), 'utf8')), 'Settings has a language switcher');
const css = fs.readFileSync(path.join(WEB, 'ui.css'), 'utf8');
ok(/\[dir=rtl\]/.test(css), 'ui.css has right-to-left rules');
const build = fs.readFileSync(path.join(ROOT, 'build-exe', 'build.js'), 'utf8');
ok(/addDir\(path\.join\(ROOT, 'web'\), 'web'\)/.test(build), 'the exe build embeds every file under web/ (including web/lang)');
const hk = fs.readFileSync(path.join(ROOT, 'server', 'httpkit.js'), 'utf8');
ok(/'\.json': 'application\/json/.test(hk), 'the file server can serve .json files');

console.log((fail ? 'FAILED ' : 'ok  ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
