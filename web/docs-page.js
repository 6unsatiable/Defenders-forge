'use strict';
// Docs page: loads pages from /api/docs, renders them with the shared markdown renderer (/api/docs/md.js).
(function () {
  const $ = id => document.getElementById(id);
  const T = (k, d, v) => Forge.t(k, d, v);
  const DEFAULTS = { size: 15, width: 'normal', wrap: false, toc: true, remember: true };
  const KEY = 'forge.docs.settings', LAST = 'forge.docs.last';
  const layout = document.querySelector('.docsLayout');
  let pages = [], index = null, current = null, settings = load();

  function load() {
    try { return clean(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return { ...DEFAULTS }; }
  }
  function clean(s) {   // anything unknown or out of range falls back to the default
    const size = Math.round(+s.size);
    return {
      size: size >= 12 && size <= 20 ? size : DEFAULTS.size,
      width: ['narrow', 'normal', 'wide'].includes(s.width) ? s.width : DEFAULTS.width,
      wrap: typeof s.wrap === 'boolean' ? s.wrap : DEFAULTS.wrap,
      toc: typeof s.toc === 'boolean' ? s.toc : DEFAULTS.toc,
      remember: typeof s.remember === 'boolean' ? s.remember : DEFAULTS.remember,
    };
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode: still works for this visit */ }
    const s = $('optSaved'); s.classList.add('on'); clearTimeout(save.t); save.t = setTimeout(() => s.classList.remove('on'), 1200);
  }
  function applySettings() {
    layout.style.setProperty('--fs', settings.size + 'px');
    layout.classList.remove('w-narrow', 'w-normal', 'w-wide');
    layout.classList.add('w-' + settings.width);
    layout.classList.toggle('wrap', settings.wrap);
    layout.classList.toggle('noToc', !settings.toc);
    $('optSize').value = settings.size; $('sizeOut').textContent = settings.size + ' px';
    $('optWidth').value = settings.width; $('optWrap').checked = settings.wrap;
    $('optToc').checked = settings.toc; $('optRemember').checked = settings.remember;
  }
  function bindSettings() {
    const set = (k, v) => { settings = clean({ ...settings, [k]: v }); applySettings(); save(); };
    $('optSize').oninput = e => set('size', +e.target.value);
    $('optWidth').onchange = e => set('width', e.target.value);
    $('optWrap').onchange = e => set('wrap', e.target.checked);
    $('optToc').onchange = e => set('toc', e.target.checked);
    $('optRemember').onchange = e => { set('remember', e.target.checked); if (!e.target.checked) try { localStorage.removeItem(LAST); } catch { } };
    $('optReset').onclick = () => { settings = { ...DEFAULTS }; applySettings(); save(); };
    const btn = $('settingsBtn'), panel = $('settingsPanel');
    const toggle = open => { panel.hidden = !open; btn.setAttribute('aria-expanded', open); };
    btn.onclick = e => { e.stopPropagation(); toggle(panel.hidden); };
    document.addEventListener('click', e => { if (!panel.hidden && !panel.contains(e.target) && e.target !== btn) toggle(false); });
  }

  async function api(path) {
    const r = await fetch(path, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return j;
  }
  const esc = s => DocsMd.esc(s);
  const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };   // a hand-typed bad %-escape must not break routing

  function renderNav() {
    const groups = [];
    for (const p of pages) { let g = groups.find(x => x.name === p.group); if (!g) groups.push(g = { name: p.group, list: [] }); g.list.push(p); }
    $('nav').innerHTML = groups.map(g => `<h4>${esc(g.name)}</h4>` + g.list.map(p => `<a href="#/${p.slug}" data-slug="${p.slug}">${esc(p.title)}</a>`).join('')).join('');
  }
  function markNav(slug) { document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.slug === slug)); }

  function linkHook(href) {
    const m = /^([a-z0-9-]+)\.md(?:#(.*))?$/.exec(href);
    return m ? '#/' + m[1] + (m[2] ? '/' + m[2] : '') : href;
  }

  async function show(slug, anchor) {
    const known = pages.find(p => p.slug === slug) ? slug : 'index';
    markNav(known);
    const box = $('content');
    try {
      const doc = await api('/api/docs/' + known);
      current = known;
      const r = DocsMd.render(doc.markdown, { linkHook });
      const i = pages.findIndex(p => p.slug === known), prev = pages[i - 1], next = pages[i + 1];
      box.innerHTML = '<div class="page">' + r.html + '<div class="pager"><span>' + (prev ? `<a href="#/${prev.slug}">← ${esc(prev.title)}</a>` : '') +
        '</span><span>' + (next ? `<a href="#/${next.slug}">${esc(next.title)} →</a>` : '') + '</span></div></div>';
      box.querySelectorAll('pre.code').forEach(pre => {
        const b = document.createElement('button'); b.className = 'copy ghost'; b.textContent = T('docs.rt.copy', 'Copy'); b.title = T('docs.rt.copy_code', 'Copy the code');
        b.onclick = async () => { try { await navigator.clipboard.writeText(pre.querySelector('code').textContent); b.textContent = T('ui.copiedshort', 'Copied'); } catch { b.textContent = T('docs.rt.press_ctrlc', 'Press Ctrl+C'); } setTimeout(() => b.textContent = T('docs.rt.copy', 'Copy'), 1400); };
        pre.appendChild(b);
      });
      $('toc').innerHTML = r.toc.filter(t => t.level > 1).length ? '<h4>' + esc(T('docs.rt.on_this_page', 'On this page')) + '</h4>' + r.toc.filter(t => t.level > 1).map(t => `<a class="l${t.level}" href="#/${known}/${t.id}">${esc(t.text)}</a>`).join('') : '';
      document.title = /^Defender's Forge/.test(doc.title) ? doc.title : "Defender's Forge — " + doc.title;
      if (settings.remember) try { localStorage.setItem(LAST, known); } catch { }
      const target = anchor && document.getElementById(anchor);
      if (target) target.scrollIntoView(); else box.scrollTop = 0;
    } catch (e) {
      box.innerHTML = `<div class="page"><div class="errbox">${esc(T('docs.rt.load_page_fail', 'Could not load this page: {msg}', { msg: e.message }))}</div></div>`;
    }
  }

  function route() {
    const m = /^#\/([a-z0-9-]+)(?:\/(.+))?$/.exec(location.hash);
    if (m) {
      const anchor = m[2] ? dec(m[2]) : '';
      if (m[1] === current && anchor) { const t = document.getElementById(anchor); if (t) { t.scrollIntoView(); return; } }
      return show(m[1], anchor);
    }
    let start = 'index';
    if (settings.remember) try { start = localStorage.getItem(LAST) || 'index'; } catch { }
    return show(start, '');
  }

  // ---- search ----
  let hits = [], sel = -1;
  function search() {
    const box = $('results'), t = $('q').value.trim().toLowerCase();
    if (t.length < 2 || !index) { box.hidden = true; return; }
    const words = t.split(/\s+/);
    hits = [];
    for (const p of index) {
      const title = p.title.toLowerCase(), text = p.text.toLowerCase();
      let score = 0;
      for (const w of words) { const inT = title.includes(w), at = text.indexOf(w); if (!inT && at < 0) { score = -1; break; } score += (inT ? 10 : 0) + (at >= 0 ? 1 : 0); }
      if (score > 0) {
        const at = Math.max(0, text.indexOf(words[0]) - 40);
        const raw = p.text.substr(at, 150);   // highlight the raw text, then escape each piece (so "amp" never cuts through "&amp;")
        const re = new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');
        const sn = raw.split(re).map((part, k) => k % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part)).join('');
        hits.push({ p, score, sn });
      }
    }
    hits.sort((a, b) => b.score - a.score); hits = hits.slice(0, 12); sel = hits.length ? 0 : -1;
    box.innerHTML = hits.length ? hits.map((h, i) => `<a href="#/${h.p.slug}" class="${i === 0 ? 'sel' : ''}"><b>${esc(h.p.title)}</b><small>${h.sn}</small></a>`).join('') : `<a><small>${esc(T('docs.rt.no_match', 'No page matches “{q}”', { q: t }))}</small></a>`;
    box.hidden = false;
  }
  function bindSearch() {
    const q = $('q');
    q.addEventListener('focus', async () => { if (!index) { try { index = (await api('/api/docs/search')).pages; search(); } catch { /* search stays off */ } } });
    q.addEventListener('input', search);
    q.addEventListener('keydown', e => {
      const items = [...$('results').querySelectorAll('a[href]')];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!items.length) return; sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((a, i) => a.classList.toggle('sel', i === sel)); }
      else if (e.key === 'Enter' && items[sel]) { location.hash = items[sel].getAttribute('href'); $('results').hidden = true; q.blur(); }
      else if (e.key === 'Escape') { $('results').hidden = true; q.blur(); }
    });
    $('results').addEventListener('click', () => { $('results').hidden = true; });
    document.addEventListener('keydown', e => { if (e.key === '/' && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); q.focus(); } });
    document.addEventListener('click', e => { if (!$('results').contains(e.target) && e.target !== q) $('results').hidden = true; });
  }

  async function init() {
    applySettings(); bindSettings(); bindSearch();
    // in-page anchors written as "#heading" inside a page
    $('content').addEventListener('click', e => {
      const a = e.target.closest('a[href]'); if (!a) return;
      const h = a.getAttribute('href');
      if (/^#[^/]/.test(h)) { e.preventDefault(); const t = document.getElementById(dec(h.slice(1))); if (t) t.scrollIntoView(); }
    });
    try {
      const j = await api('/api/docs');
      if (!j.available || !j.pages.length) { $('content').innerHTML = '<div class="page"><div class="errbox">' + esc(T('docs.rt.no_folder', 'The documentation folder (ModTool\\docs) was not found next to this tool, so there is nothing to show.')) + '</div></div>'; return; }
      pages = j.pages; renderNav();
      window.addEventListener('hashchange', route);
      route();
    } catch (e) {
      $('content').innerHTML = `<div class="page"><div class="errbox">${esc(T('docs.rt.load_list_fail', 'Could not load the documentation list: {msg}', { msg: e.message }))}</div></div>`;
    }
  }
  init();
})();
