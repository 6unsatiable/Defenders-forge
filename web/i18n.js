'use strict';
// Defender's Forge interface translation runtime. Dependency free; loaded first on every page (nav.js adds it if a page forgot).
//
//   Forge.t(key, 'English text', {vars})     text-only result. The English text is the fallback, so a page never shows a bare key.
//   Forge.th(key, 'English <b>text</b>', {vars})  same, but returns a SAFE html string (only b, i, em, strong, code, kbd, br survive;
//                                             variables are escaped). Use only for keys that end in "_html".
//   <span data-i18n="key">English</span>                   replaces the text
//   <input data-i18n-attr="placeholder:key;title:key2">    replaces attributes
//   <p data-i18n="key_html" data-i18n-html>...</p>         html flag (see th)
//   Forge.i18n.lang / .setLang(code) / .languages / .dir / .fmt.number(n) / .fmt.date(d) / .fmt.relative(ms)
//
// Message syntax ("ICU-lite"):  {name}   {n, number}   {d, date}   {n, plural, =0 {none} one {# item} other {# items}}
//   Inside a plural branch "#" is the number. A literal brace is written as the character sequence '{' ... not supported: avoid braces in text.
// Language choice: ?lang=xx (remembered) > saved choice (localStorage "forge.lang") > browser languages > English.
// Bundles are web/lang/<code>.json ({ "key": "text" }) with a flat copy web/lang-<code>.json for the flat file server; loaded once at start. Missing key -> English text.
(function () {
  const F = (window.Forge = window.Forge || {});
  if (F.i18n) return;
  const LANGS = [
    ['en', 'English'], ['es', 'Español'], ['de', 'Deutsch'], ['fr', 'Français'],
    ['pt-BR', 'Português (Brasil)'], ['ru', 'Русский'], ['zh-CN', '简体中文'],
  ];
  const RTL = /^(ar|he|fa|ur|ps|yi|dv|ckb)(-|$)/i;
  const KEY = 'forge.lang';
  const codes = LANGS.map(l => l[0]);

  function store(v) { try { if (v == null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch (e) { /* storage may be blocked */ } }
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  const valid = c => typeof c === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(c);
  function match(c) { // map a browser code onto a shipped one
    if (!c) return null; c = String(c).replace('_', '-');
    const exact = codes.find(x => x.toLowerCase() === c.toLowerCase()); if (exact) return exact;
    const base = c.split('-')[0].toLowerCase();
    if (base === 'zh') return /hant|tw|hk|mo/i.test(c) ? null : 'zh-CN'; // only Simplified Chinese is shipped
    if (base === 'pt') return 'pt-BR';
    return codes.find(x => x.toLowerCase() === base) || null;
  }
  function detect() {
    let q = null; try { q = new URLSearchParams(location.search).get('lang'); } catch (e) { /* ignore */ }
    if (q === 'auto' || q === 'default') { store(null); q = null; }
    if (q && valid(q)) { const m = match(q) || q; store(m); return m; }
    const s = stored(); if (s && valid(s)) return match(s) || s;
    const nav = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]).filter(Boolean);
    for (const c of nav) { const m = match(c); if (m) return m; }
    return 'en';
  }

  let lang = detect(), dict = {};
  function fetchJson(url) {
    try {
      const x = new XMLHttpRequest(); x.open('GET', url, false); x.send();
      if (x.status === 200) { const o = JSON.parse(x.responseText); if (o && typeof o === 'object' && !Array.isArray(o)) return o; }
    } catch (e) { /* offline, missing or invalid bundle */ }
    return null;
  }
  function load(code) {
    if (code === 'en') return {};
    // One small same-origin file at page start: synchronous on purpose so the first paint is already translated.
    // The tool's file server serves web/ as a flat folder, so every bundle web/lang/<code>.json has a copy at web/lang-<code>.json
    // (made by "node tests/i18n-tests.js --write-en"; the test checks they are identical). If a server serves subfolders, /lang/ works too.
    const c = encodeURIComponent(code);
    return fetchJson('/lang-' + c + '.json') || fetchJson('/lang/' + c + '.json') || {};
  }
  dict = load(lang);
  const dir = RTL.test(lang) ? 'rtl' : 'ltr';
  const root = document.documentElement;
  // the lang attribute names the language of the text on screen: with no bundle the text is English even if the layout direction follows the chosen code
root.setAttribute('lang', lang !== 'en' && !Object.keys(dict).length ? 'en' : lang); root.setAttribute('dir', dir);

  // ---------- formatting ----------
  let plural = null, nf = null, df = null;
  try { plural = new Intl.PluralRules(lang); nf = new Intl.NumberFormat(lang); df = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { /* unknown locale: English rules */ }
  try { if (!plural) plural = new Intl.PluralRules('en'); if (!nf) nf = new Intl.NumberFormat('en'); if (!df) df = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { /* ignore */ }
  const fmt = {
    number(n, o) { n = Number(n); if (!isFinite(n)) return String(n); try { return o ? new Intl.NumberFormat(lang, o).format(n) : nf.format(n); } catch (e) { return String(n); } },
    date(d, o) { const x = d instanceof Date ? d : new Date(d); if (isNaN(x)) return String(d); try { return (o ? new Intl.DateTimeFormat(lang, o) : df).format(x); } catch (e) { return x.toISOString(); } },
    relative(ms) { // e.g. -90000 -> "1 minute ago"
      const s = Math.round(ms / 1000), a = Math.abs(s);
      const [v, u] = a < 60 ? [s, 'second'] : a < 3600 ? [Math.round(s / 60), 'minute'] : a < 86400 ? [Math.round(s / 3600), 'hour'] : [Math.round(s / 86400), 'day'];
      try { return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(v, u); } catch (e) { return String(v) + ' ' + u; }
    },
  };

  // Parse one message into a list of parts; a branch is parsed recursively.
  function parse(src) {
    let i = 0;
    function text(stop) {
      const out = []; let buf = '';
      while (i < src.length) {
        const c = src[i];
        if (c === '{') { if (buf) { out.push(buf); buf = ''; } out.push(arg()); continue; }
        if (c === '}' && stop) break;
        if (c === '#' && stop === 'plural') { if (buf) { out.push(buf); buf = ''; } out.push({ hash: true }); i++; continue; }
        buf += c; i++;
      }
      if (buf) out.push(buf);
      return out;
    }
    function arg() { // at "{"
      i++; let j = i, depth = 0;
      while (j < src.length && (depth > 0 || (src[j] !== '}' && src[j] !== ','))) j++;
      const name = src.slice(i, j).trim(); i = j;
      if (src[i] === '}') { i++; return { name }; }
      i++; // comma
      let k = i; while (k < src.length && src[k] !== ',' && src[k] !== '}') k++;
      const type = src.slice(i, k).trim(); i = k;
      if (src[i] === '}') { i++; return { name, type }; }
      i++; // comma
      if (type !== 'plural') { let m = i; while (m < src.length && src[m] !== '}') m++; i = m + 1; return { name, type }; }
      const cases = {};
      while (i < src.length && src[i] !== '}') {
        while (i < src.length && /\s/.test(src[i])) i++;
        let s = i; while (i < src.length && !/[\s{}]/.test(src[i])) i++;
        const sel = src.slice(s, i);
        while (i < src.length && /\s/.test(src[i])) i++;
        if (src[i] !== '{') break;
        i++; cases[sel] = text('plural');
        if (src[i] === '}') i++;
        while (i < src.length && /\s/.test(src[i])) i++;
      }
      if (src[i] === '}') i++;
      return { name, type, cases };
    }
    return text(null);
  }
  const cache = new Map();
  function render(parts, vars, n) {
    let out = '';
    for (const p of parts) {
      if (typeof p === 'string') { out += p; continue; }
      if (p.hash) { out += fmt.number(n); continue; }
      const v = vars ? vars[p.name] : undefined;
      if (p.type === 'plural') {
        const num = Number(v) || 0;
        const c = p.cases['=' + num] || p.cases[plural.select(num)] || p.cases.other || [];
        out += render(c, vars, num);
      } else if (p.type === 'number') out += fmt.number(v);
      else if (p.type === 'date') out += fmt.date(v);
      else out += v == null ? '' : String(v);
    }
    return out;
  }
  function format(msg, vars) {
    msg = String(msg);
    if (msg.indexOf('{') < 0) return msg;
    let parts = cache.get(msg);
    if (!parts) { try { parts = parse(msg); } catch (e) { parts = [msg]; } cache.set(msg, parts); }
    return render(parts, vars, 0);
  }

  function t(key, def, vars) {
    const raw = Object.prototype.hasOwnProperty.call(dict, key) && typeof dict[key] === 'string' ? dict[key] : (def == null ? key : def);
    return format(raw, vars);
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const ALLOWED = /^(b|i|em|strong|code|kbd|br)$/i;
  function sanitize(html) { // keep only plain allowed tags without attributes
    return String(html).replace(/<(\/?)([a-z0-9]+)([^>]*)>/gi, (m, slash, tag, rest) => (ALLOWED.test(tag) && !rest.trim() ? '<' + slash + tag.toLowerCase() + '>' : esc(m)));
  }
  function th(key, def, vars) {
    const safe = {}; for (const k of Object.keys(vars || {})) safe[k] = esc(vars[k]);
    return sanitize(t(key, def, safe));
  }

  // ---------- DOM ----------
  function applyAttrs(el) {
    const spec = el.getAttribute('data-i18n-attr'); if (!spec) return;
    for (const part of spec.split(';')) {
      const [attr, key] = part.split(':').map(s => s && s.trim()); if (!attr || !key) continue;
      if (!el.hasAttribute('data-i18n-' + attr + '-en')) el.setAttribute('data-i18n-' + attr + '-en', el.getAttribute(attr) || '');
      el.setAttribute(attr, t(key, el.getAttribute('data-i18n-' + attr + '-en')));
    }
  }
  function applyOne(el) {
    const key = el.getAttribute('data-i18n');
    if (key) {
      if (!el.hasAttribute('data-i18n-en')) el.setAttribute('data-i18n-en', el.hasAttribute('data-i18n-html') ? el.innerHTML.trim() : el.textContent.trim());
      const def = el.getAttribute('data-i18n-en');
      if (el.hasAttribute('data-i18n-html')) el.innerHTML = th(key, def); // sanitised: allowed tags only, variables escaped
      else if (lang !== 'en' || Object.prototype.hasOwnProperty.call(dict, key)) el.textContent = t(key, def);
    }
    applyAttrs(el);
  }
  function apply(rootEl) {
    const r = rootEl || document;
    if (r.nodeType === 1 && (r.hasAttribute('data-i18n') || r.hasAttribute('data-i18n-attr'))) applyOne(r);
    if (!r.querySelectorAll) return;
    for (const el of r.querySelectorAll('[data-i18n],[data-i18n-attr]')) applyOne(el);
    const title = document.querySelector('title[data-i18n]');
    if (title) document.title = title.textContent;
  }
  function onReady() {
    apply(document);
    for (const s of document.querySelectorAll('select[data-lang-switch]')) mountSwitcher(s);
    if (typeof MutationObserver === 'function' && document.body) {
      new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) apply(n); }).observe(document.body, { childList: true, subtree: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady); else onReady();

  // ---------- switching ----------
  function setLang(code) {
    if (code === 'auto' || !code) store(null); else if (valid(code)) store(match(code) || code); else return false;
    // Pages build most of their text while loading, so a switch starts the page again in the new language.
    try { const u = new URL(location.href); u.searchParams.delete('lang'); location.replace(u.toString()); } catch (e) { location.reload(); }
    return true;
  }
  function mountSwitcher(sel) {
    if (sel.__forgeLang) return; sel.__forgeLang = true;
    if (!sel.options.length) for (const [c, n] of LANGS) { const o = document.createElement('option'); o.value = c; o.textContent = n; o.lang = c; sel.appendChild(o); }
    if (![...sel.options].some(o => o.value === lang)) { const o = document.createElement('option'); o.value = lang; o.textContent = lang; sel.appendChild(o); }
    sel.value = lang;
    sel.addEventListener('change', () => setLang(sel.value));
  }

  F.t = t; F.th = th;
  F.i18n = { lang, dir, languages: LANGS.map(l => ({ code: l[0], name: l[1] })), setLang, apply, format, fmt, mountSwitcher, has: k => Object.prototype.hasOwnProperty.call(dict, k), _dict: () => dict };
})();
