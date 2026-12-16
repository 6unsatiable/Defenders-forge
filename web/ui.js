'use strict';
// Defender's Forge shared UI helpers. Loaded on every page by nav.js (or directly by a page). No dependencies.
//   Forge.toast(msg, {type, title, duration, action})      Forge.confirm / alert / prompt / modal   Forge.tip ([data-tip] tooltips)
//   Forge.skeleton / busy / empty                           Forge.copy ([data-copy] buttons)         Forge.icon(name)
//   Forge.registerCommand / registerShortcut / palette.open() / help.open()                            Forge.ready(fn)
// Everything is built with textContent, never innerHTML, so text from a mod or a save can never inject markup.
(function () {
  if (window.Forge && window.Forge.ui) return;
  const F = (window.Forge = window.Forge || {});
  const doc = document;
  const T = F.t || ((k, d, v) => String(d).replace(/\{(\w+)\}/g, (m, n) => (v && v[n] != null ? v[n] : m))); // i18n.js (loaded first) supplies the real one

  // ---------- small helpers ----------
  function el(tag, attrs, ...kids) {
    const n = doc.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    const add = k => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) return k.forEach(add);
      n.appendChild(k.nodeType ? k : doc.createTextNode(String(k)));
    };
    kids.forEach(add);
    return n;
  }
  let uid = 0;
  const nid = p => 'ui-' + p + '-' + (++uid);
  const isTyping = t => !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);

  // ---------- icons (original, simple 24px line icons) ----------
  const ICONS = {
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.5-4.5',
    shield: 'M12 3l7 2.500v6c0 4.500-3 7.500-7 9.500-4-2-7-5-7-9.500v-6z',
    gem: 'M12 3l5 6-5 12L7 9zM7 9h10',
    scroll: 'M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8.500 9h7M8.500 13h7M8.500 17h4',
    plug: 'M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5',
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    check: 'M5 12.500l4.500 4.500L19 7.500',
    alert: 'M12 4l9 16H3zM12 10v4.500M12 17.500v.5',
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.500v.5',
    keyboard: 'M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM6 10h.5M10 10h.5M14 10h.5M18 10h.5M7 14h10',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    anvil: 'M4 6h16c0 3.500-3 5-6 5l-1 2v3h4v3H7v-3h4v-3l-1-2c-3 0-6-1.500-6-5z',
  };
  function icon(name, size) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = doc.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    if (size) { s.setAttribute('width', size); s.setAttribute('height', size); }
    const p = doc.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name] || ICONS.info); s.appendChild(p);
    return s;
  }

  // ---------- toasts ----------
  const TYPES = { ok: 'ok', success: 'ok', good: 'ok', bad: 'bad', error: 'bad', danger: 'bad', warn: 'warn', warning: 'warn', info: 'info' };
  let toastBox = null;
  function toast(msg, opts) {
    if (typeof opts === 'string') opts = { type: opts };
    else if (typeof opts === 'boolean') opts = { type: opts ? 'bad' : 'ok' }; // same (msg, bad) shape the old per-page toast used
    opts = opts || {};
    const type = TYPES[opts.type] || 'info';
    const text = String(msg == null ? '' : msg);
    if (!toastBox) {
      toastBox = el('div', { class: 'ui-toasts', role: 'region', 'aria-label': T('ui.notifications', 'Notifications') });
      doc.body.appendChild(toastBox);
    }
    for (const t of [...toastBox.children]) if (t._key === type + '|' + text) t._close(true); // never stack duplicates
    while (toastBox.children.length >= 5) toastBox.firstElementChild._close(true);
    const ms = opts.duration != null ? opts.duration : opts.action ? 9000 : type === 'bad' ? 7500 : type === 'warn' ? 6000 : 3800;
    const body = el('div', { class: 'ui-toast-body' }, opts.title ? el('b', { text: opts.title }) : null, el('span', { text }));
    const node = el('div', { class: 'ui-toast ' + type, role: type === 'bad' || type === 'warn' ? 'alert' : 'status' }, body);
    node._key = type + '|' + text;
    if (opts.action) {
      body.appendChild(el('div', {}, el('button', { class: 'ui-toast-act ghost', type: 'button', text: opts.action.label, onclick: () => { close(); if (opts.action.onClick) opts.action.onClick(); } })));
    }
    node.appendChild(el('button', { class: 'ui-toast-x', type: 'button', 'aria-label': T('ui.dismiss', 'Dismiss notification'), text: '×', onclick: () => close() }));
    let timer = null, left = ms, started = 0, done = false;
    function arm() { if (!ms) return; started = Date.now(); clearTimeout(timer); timer = setTimeout(() => close(), left); }
    function close(now) {
      if (done) return; done = true; clearTimeout(timer);
      if (now) return node.remove();
      node.classList.add('out'); setTimeout(() => node.remove(), 220);
    }
    node._close = close;
    if (ms) {
      node.appendChild(el('i', { class: 'ui-toast-bar', style: { '--t': ms + 'ms' } }));
      node.addEventListener('mouseenter', () => { clearTimeout(timer); left = Math.max(1200, left - (Date.now() - started)); });
      node.addEventListener('mouseleave', arm);
      node.addEventListener('focusin', () => { clearTimeout(timer); left = Math.max(1200, left - (Date.now() - started)); });
      node.addEventListener('focusout', arm);
      arm();
    }
    toastBox.appendChild(node);
    return { close: () => close() };
  }
  toast.ok = toast.success = (m, o) => toast(m, Object.assign({}, o, { type: 'ok' }));
  toast.error = (m, o) => toast(m, Object.assign({}, o, { type: 'bad' }));
  toast.warn = (m, o) => toast(m, Object.assign({}, o, { type: 'warn' }));
  toast.info = (m, o) => toast(m, Object.assign({}, o, { type: 'info' }));

  // ---------- modal dialogs ----------
  function paragraphs(text) { return String(text).split(/\n{2,}/).map(p => el('p', { text: p })); }
  function modal(o) {
    o = o || {};
    const titleId = nid('title');
    const dlg = el('dialog', { class: 'ui-dialog' + (o.wide ? ' wide' : '') + (o.narrow ? ' narrow' : '') + (o.danger ? ' danger' : ''), 'aria-labelledby': titleId });
    if (typeof dlg.showModal !== 'function') return { el: dlg, close() {}, closed: Promise.resolve(undefined) };
    const bodyEl = el('div', { class: 'ui-dialog-body' });
    const b = o.body;
    if (b == null) { /* nothing */ } else if (typeof b === 'string') paragraphs(b).forEach(p => bodyEl.appendChild(p)); else bodyEl.appendChild(b);
    const head = el('div', { class: 'ui-dialog-head' }, el('h3', { id: titleId, text: o.title || '' }));
    const dismissible = o.dismissible !== false;
    if (dismissible) head.appendChild(el('button', { class: 'ui-dialog-x', type: 'button', 'aria-label': T('ui.close', 'Close'), text: '×', onclick: () => close(o.cancelValue) }));
    dlg.append(head, bodyEl);
    const btns = [];
    if (o.actions && o.actions.length) {
      const foot = el('div', { class: 'ui-dialog-foot' });
      for (const a of o.actions) {
        const btn = el('button', { type: 'button', class: (a.primary ? 'primary ' : '') + (a.danger ? 'danger ' : '') + (a.ghost ? 'ghost' : ''), text: a.label });
        btn.addEventListener('click', async () => {
          if (a.onClick) { const r = await a.onClick(close); if (r === false) return; }
          close(a.value);
        });
        btn._a = a; btns.push(btn); foot.appendChild(btn);
      }
      dlg.appendChild(foot);
    }
    let result, finished;
    const closed = new Promise(r => { finished = r; });
    function close(v) { result = v; if (dlg.open) dlg.close(); else done(); }
    function done() { if (dlg._gone) return; dlg._gone = true; dlg.remove(); if (o.onClose) o.onClose(result); finished(result); }
    dlg.addEventListener('close', done);
    dlg.addEventListener('cancel', e => { if (!dismissible) e.preventDefault(); else result = o.cancelValue; });
    dlg.addEventListener('mousedown', e => { if (e.target === dlg && dismissible) dlg._down = true; });
    dlg.addEventListener('click', e => { if (e.target === dlg && dlg._down) close(o.cancelValue); dlg._down = false; });
    doc.body.appendChild(dlg);
    dlg.showModal();
    const first = (o.initialFocus && (typeof o.initialFocus === 'string' ? dlg.querySelector(o.initialFocus) : o.initialFocus)) ||
      bodyEl.querySelector('input,select,textarea') ||
      (o.danger ? btns.find(x => !x._a.danger && !x._a.primary) : btns.find(x => x._a.primary)) || btns[0] || dlg.querySelector('.ui-dialog-x');
    if (first) first.focus();
    return { el: dlg, close, closed, body: bodyEl };
  }
  const opt = (x, d) => (typeof x === 'string' ? Object.assign({}, d, { message: x }) : Object.assign({}, d, x));
  function confirm(o) {
    o = opt(o, { title: T('ui.sure', 'Are you sure?'), confirmLabel: T('ui.ok', 'OK'), cancelLabel: T('ui.cancel', 'Cancel') });
    return modal({
      title: o.title, body: o.body || o.message, danger: o.danger, narrow: !o.wide, cancelValue: false,
      actions: [{ label: o.cancelLabel, value: false, ghost: true }, { label: o.confirmLabel, value: true, primary: !o.danger, danger: !!o.danger }],
    }).closed.then(v => v === true);
  }
  function alertDlg(o) {
    o = opt(o, { title: T('ui.headsup', 'Heads up'), confirmLabel: T('ui.ok', 'OK') });
    return modal({ title: o.title, body: o.body || o.message, narrow: true, danger: o.danger, actions: [{ label: o.confirmLabel, value: true, primary: true }] }).closed.then(() => true);
  }
  function prompt(o) {
    o = opt(o, { title: T('ui.entervalue', 'Enter a value'), confirmLabel: T('ui.ok', 'OK'), cancelLabel: T('ui.cancel', 'Cancel'), value: '' });
    const id = nid('in'), errId = nid('err');
    const input = el('input', { id, type: o.type || 'text', value: o.value, placeholder: o.placeholder || '', autocomplete: 'off', maxlength: o.maxLength || null, 'aria-describedby': errId });
    const err = el('div', { id: errId, class: 'ui-error', hidden: true });
    const wrap = el('div', { class: 'ui-field' }, o.message ? el('p', { text: o.message }) : null, o.label ? el('label', { for: id, text: o.label }) : null, input, err);
    if (!o.label) input.setAttribute('aria-label', o.title);
    const submit = close => {
      const v = input.value;
      const bad = o.validate ? o.validate(v) : (o.required !== false && !v.trim() ? T('ui.pleaseenter', 'Please enter a value.') : '');
      if (bad) { err.textContent = bad; err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); return false; }
      close(v);
    };
    const m = modal({
      title: o.title, body: wrap, narrow: true, cancelValue: null,
      actions: [{ label: o.cancelLabel, value: null, ghost: true }, { label: o.confirmLabel, primary: true, onClick: c => { submit(c); return false; } }],
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(m.close); } });
    input.addEventListener('input', () => { err.hidden = true; input.removeAttribute('aria-invalid'); });
    input.select();
    return m.closed.then(v => (v === undefined ? null : v));
  }

  // ---------- tooltips ([data-tip]) ----------
  let tipEl = null, tipTimer = 0, tipFor = null;
  function showTip(target) {
    const text = target.getAttribute('data-tip'); if (!text) return;
    if (!tipEl) { tipEl = el('div', { class: 'ui-tip', role: 'tooltip', id: 'uiTip' }); doc.body.appendChild(tipEl); }
    tipEl.textContent = text; tipFor = target;
    target.setAttribute('aria-describedby', 'uiTip');
    const r = target.getBoundingClientRect(), tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    let top = r.top - th - 8; if (top < 6) top = r.bottom + 8;
    let left = r.left + r.width / 2 - tw / 2; left = Math.max(6, Math.min(left, innerWidth - tw - 6));
    tipEl.style.top = top + 'px'; tipEl.style.left = left + 'px';
    tipEl.classList.add('on');
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (tipEl) tipEl.classList.remove('on');
    if (tipFor) { tipFor.removeAttribute('aria-describedby'); tipFor = null; }
  }
  doc.addEventListener('mouseover', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (!t || t === tipFor) return; hideTip(); tipTimer = setTimeout(() => showTip(t), 380); });
  doc.addEventListener('mouseout', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t && !t.contains(e.relatedTarget)) hideTip(); });
  doc.addEventListener('focusin', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (t && t.matches(':focus-visible')) showTip(t); });
  doc.addEventListener('focusout', hideTip);
  doc.addEventListener('mousedown', hideTip, true);
  addEventListener('scroll', hideTip, true);

  // ---------- skeletons, busy buttons, empty states ----------
  const skeleton = {
    lines(n) { const w = el('div', { role: 'status', 'aria-label': T('ui.loading', 'Loading') }); for (let i = 0; i < (n || 3); i++) w.appendChild(el('span', { class: 'ui-skel line' + (i === (n || 3) - 1 ? ' short' : ''), 'aria-hidden': 'true' })); return w; },
    list(n) { const w = el('div', { role: 'status', 'aria-label': T('ui.loading', 'Loading') }); for (let i = 0; i < (n || 6); i++) w.appendChild(el('div', { class: 'ui-skel-row', 'aria-hidden': 'true' }, el('span', { class: 'ui-skel circle' }), el('div', {}, el('span', { class: 'ui-skel line' }), el('span', { class: 'ui-skel line short' })))); return w; },
    block(h) { const s = el('span', { class: 'ui-skel block', role: 'status', 'aria-label': T('ui.loading', 'Loading') }); if (h) s.style.height = h + 'px'; return s; },
    // Fill a container with a skeleton and mark it busy; call skeleton.done(container) (or just replace the content) when data arrives.
    show(container, kind, n) { container.setAttribute('aria-busy', 'true'); container.replaceChildren(skeleton[kind || 'lines'](n)); return container; },
    done(container) { container.removeAttribute('aria-busy'); },
  };
  async function busy(btn, work, label) {
    if (!btn) return typeof work === 'function' ? work() : work;
    const prev = [...btn.childNodes];
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    const w = btn.offsetWidth; btn.style.minWidth = w + 'px';
    btn.replaceChildren(el('span', { class: 'ui-spinner', 'aria-hidden': 'true' }), ' ' + (label || btn.textContent.trim() || T('ui.working', 'Working')));
    try { return await (typeof work === 'function' ? work() : work); }
    finally { btn.replaceChildren(...prev); btn.style.minWidth = ''; btn.disabled = false; btn.removeAttribute('aria-busy'); }
  }
  function empty(o) {
    o = o || {};
    const n = el('div', { class: 'ui-empty' + (o.compact ? ' compact' : ''), role: 'status' },
      el('div', { class: 'ui-empty-icon' }, icon(o.icon || 'scroll')),
      el('h3', { text: o.title || T('ui.nothingyet', 'Nothing here yet') }),
      o.text ? el('p', { text: o.text }) : null);
    if (o.actions && o.actions.length) {
      const row = el('div', { class: 'ui-row' });
      for (const a of o.actions) {
        const b = a.href ? el('a', { class: 'ui-btn ' + (a.primary ? 'primary' : ''), href: a.href, text: a.label }) : el('button', { type: 'button', class: a.primary ? 'primary' : 'ghost', text: a.label, onclick: a.onClick });
        row.appendChild(b);
      }
      n.appendChild(row);
    }
    return n;
  }

  // ---------- clipboard ----------
  async function copy(text, o) {
    o = o || {};
    let ok = false;
    try { if (navigator.clipboard && window.isSecureContext !== false) { await navigator.clipboard.writeText(text); ok = true; } } catch (e) { /* fall through */ }
    if (!ok) {
      const ta = el('textarea', { 'aria-hidden': 'true', readonly: '', style: { position: 'fixed', left: '-9999px', top: '0' } });
      ta.value = text; doc.body.appendChild(ta); ta.select();
      try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
    }
    if (!o.quiet) toast(ok ? (o.message || T('ui.copied', 'Copied to the clipboard')) : T('ui.copyfail', 'Could not copy. Select the text and press Ctrl+C.'), ok ? 'ok' : 'bad');
    return ok;
  }
  doc.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-copy],[data-copy-from]'); if (!b) return;
    let text = b.getAttribute('data-copy');
    const from = b.getAttribute('data-copy-from');
    if (from) { const s = doc.querySelector(from); text = s ? ('value' in s ? s.value : s.textContent) : ''; }
    if (text == null || text === '') return toast(T('ui.nothingcopy', 'There is nothing to copy yet.'), 'warn');
    copy(text, { quiet: true }).then(ok => {
      if (!ok) return toast(T('ui.copyfail', 'Could not copy. Select the text and press Ctrl+C.'), 'bad');
      const old = b.textContent; if (!b.hasAttribute('data-icon-only')) { b.textContent = T('ui.copiedshort', 'Copied'); setTimeout(() => { b.textContent = old; }, 1400); }
      toast(T('ui.copied', 'Copied to the clipboard'), { type: 'ok', duration: 1800 });
    });
  });

  // ---------- commands, shortcuts, palette, help ----------
  const commands = [];
  const shortcuts = [
    { keys: ['Ctrl', 'K'], label: 'Search pages and actions (command palette)', group: 'Everywhere' },
    { keys: ['?'], label: 'Show this list of shortcuts', group: 'Everywhere' },
    { keys: ['Esc'], label: 'Close a dialog, menu or the palette', group: 'Everywhere' },
    { keys: ['Tab'], label: 'Move to the next control (Shift+Tab goes back)', group: 'Everywhere' },
  ];
  function registerCommand(c) { commands.push(c); return () => { const i = commands.indexOf(c); if (i >= 0) commands.splice(i, 1); }; }
  function registerShortcut(s) { shortcuts.push(s); return () => { const i = shortcuts.indexOf(s); if (i >= 0) shortcuts.splice(i, 1); }; }
  function allCommands() {
    const out = [];
    for (const c of commands) out.push(Object.assign({ group: T('ui.g.page', 'This page') }, c));
    out.push(
      { id: 'help', group: T('ui.g.actions', 'Actions'), title: T('ui.a.help', 'Show keyboard shortcuts'), keywords: 'keys help', hint: '?', run: () => help.open() },
      { id: 'reload', group: T('ui.g.actions', 'Actions'), title: T('ui.a.reload', 'Reload this page'), keywords: 'refresh', run: () => location.reload() },
      { id: 'copylink', group: T('ui.g.actions', 'Actions'), title: T('ui.a.copylink', 'Copy link to this page'), keywords: 'url share', run: () => copy(location.href, { message: T('ui.linkcopied', 'Link copied') }) },
      { id: 'top', group: T('ui.g.actions', 'Actions'), title: T('ui.a.top', 'Scroll to top'), keywords: 'up', run: () => { const m = doc.querySelector('main') || doc.scrollingElement; if (m && m.scrollTo) m.scrollTo({ top: 0 }); if (doc.scrollingElement) doc.scrollingElement.scrollTop = 0; } });
    const cur = location.pathname === '/index.html' ? '/' : location.pathname;
    for (const p of (window.FORGE_PAGES || [])) {
      if (p[0] === cur) continue;
      out.push({ id: 'go:' + p[0], group: T('ui.g.goto', 'Go to'), title: F.pageTitle ? F.pageTitle(p) : p[1], sub: F.pageHint ? F.pageHint(p) : p[2], keywords: (p[3] || '') + ' page open', run: () => { location.href = p[0]; } });
    }
    out.push({ id: 'go:/styleguide.html', group: T('ui.g.goto', 'Go to'), title: T('nav.styleguide.t', 'Style guide'), sub: T('nav.styleguide.d', 'Colours, components and design rules'), keywords: 'design system components', run: () => { location.href = '/styleguide.html'; } });
    return out;
  }
  function score(c, q) {
    if (!q) return 1;
    const t = c.title.toLowerCase(), k = (c.keywords || '').toLowerCase(), s = (c.sub || '').toLowerCase();
    if (t === q) return 120;
    if (t.startsWith(q)) return 100;
    if (t.split(/\s+/).some(w => w.startsWith(q))) return 80;
    if (t.includes(q)) return 60;
    if (k.includes(q)) return 45;
    if (s.includes(q)) return 35;
    let i = 0; for (const ch of t) if (ch === q[i]) i++; // subsequence ("wvedt" finds Wave editor)
    return i === q.length ? 20 : 0;
  }
  function recent() { try { return JSON.parse(localStorage.getItem('forge.recent') || '[]'); } catch (e) { return []; } }
  function remember(id) { try { const r = [id, ...recent().filter(x => x !== id)].slice(0, 3); localStorage.setItem('forge.recent', JSON.stringify(r)); } catch (e) { /* storage may be blocked */ } }
  function highlight(text, q) {
    const i = q ? text.toLowerCase().indexOf(q) : -1;
    if (i < 0) return [text];
    return [text.slice(0, i), el('mark', { text: text.slice(i, i + q.length) }), text.slice(i + q.length)];
  }
  const palette = {
    open() {
      if (doc.querySelector('dialog.ui-palette[open]')) return;
      const lid = nid('plist');
      const input = el('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': lid, 'aria-autocomplete': 'list', 'aria-label': T('nav.search.aria', 'Search pages and actions'), placeholder: T('nav.search.aria', 'Search pages and actions'), autocomplete: 'off', spellcheck: 'false' });
      const list = el('ul', { class: 'ui-palette-list', role: 'listbox', id: lid, 'aria-label': T('ui.results', 'Results') });
      const live = el('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
      const dlg = el('dialog', { class: 'ui-dialog ui-palette', 'aria-label': T('ui.palette', 'Command palette') },
        el('div', { class: 'ui-palette-in' }, icon('search'), input),
        list, live,
        el('div', { class: 'ui-palette-foot' }, el('span', {}, el('kbd', { text: '↑' }), ' ', el('kbd', { text: '↓' }), ' ' + T('ui.move', 'move')), el('span', {}, el('kbd', { text: 'Enter' }), ' ' + T('ui.open', 'open')), el('span', {}, el('kbd', { text: 'Esc' }), ' ' + T('ui.closelow', 'close'))));
      let items = [], sel = 0;
      function render() {
        const q = input.value.trim().toLowerCase();
        let cs = allCommands();
        if (q) cs = cs.map(c => [score(c, q), c]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).map(x => x[1]);
        else { const r = recent(); const rec = r.map(id => cs.find(c => c.id === id)).filter(Boolean).map(c => Object.assign({}, c, { group: T('ui.g.recent', 'Recent') })); cs = [...rec, ...cs.filter(c => !r.includes(c.id))]; }
        items = cs.slice(0, 40); sel = Math.min(sel, Math.max(0, items.length - 1));
        list.replaceChildren();
        if (!items.length) { list.appendChild(el('li', { class: 'ui-palette-empty', role: 'presentation', text: T('ui.nomatch', 'Nothing matches "{q}". Try a page name such as Mods or Settings.', { q: input.value.trim() }) })); input.removeAttribute('aria-activedescendant'); live.textContent = T('ui.noresults', 'No results'); return; }
        let lastG = null;
        items.forEach((c, i) => {
          if (c.group !== lastG) { lastG = c.group; list.appendChild(el('li', { class: 'ui-palette-group', role: 'presentation', text: c.group })); }
          const li = el('li', { class: 'ui-palette-item', role: 'option', id: lid + '-' + i, 'aria-selected': i === sel ? 'true' : 'false' },
            el('div', { class: 't' }, el('b', {}, highlight(c.title, q)), c.sub ? el('small', { text: c.sub }) : null),
            c.hint ? el('span', { class: 'k', text: c.hint }) : null);
          li.addEventListener('mousemove', () => { if (sel !== i) { sel = i; mark(); } });
          li.addEventListener('click', () => run(i));
          list.appendChild(li);
        });
        input.setAttribute('aria-activedescendant', lid + '-' + sel);
        live.textContent = T('ui.nresults', '{n, plural, one {# result} other {# results}}', { n: items.length });
      }
      function mark() {
        [...list.querySelectorAll('.ui-palette-item')].forEach((li, i) => li.setAttribute('aria-selected', i === sel ? 'true' : 'false'));
        input.setAttribute('aria-activedescendant', lid + '-' + sel);
        const cur = list.querySelector('[aria-selected=true]'); if (cur) cur.scrollIntoView({ block: 'nearest' });
      }
      function run(i) {
        const c = items[i]; if (!c) return;
        remember(c.id); dlg.close();
        setTimeout(() => { try { c.run(); } catch (e) { toast(T('ui.actionfail', 'That action failed: {msg}', { msg: e.message }), 'bad'); } }, 0);
      }
      input.addEventListener('input', () => { sel = 0; render(); });
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { sel = (sel + 1) % items.length; mark(); } }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { sel = (sel - 1 + items.length) % items.length; mark(); } }
        else if (e.key === 'Home' && !input.value) { sel = 0; mark(); }
        else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
      });
      dlg.addEventListener('mousedown', e => { if (e.target === dlg) dlg._down = true; });
      dlg.addEventListener('click', e => { if (e.target === dlg && dlg._down) dlg.close(); dlg._down = false; });
      dlg.addEventListener('close', () => dlg.remove());
      doc.body.appendChild(dlg); dlg.showModal(); render(); input.focus();
    },
  };
  const SHLAB = {
    'Search pages and actions (command palette)': () => T('ui.sh.search', 'Search pages and actions (command palette)'),
    'Show this list of shortcuts': () => T('ui.sh.help', 'Show this list of shortcuts'),
    'Close a dialog, menu or the palette': () => T('ui.sh.esc', 'Close a dialog, menu or the palette'),
    'Move to the next control (Shift+Tab goes back)': () => T('ui.sh.tab', 'Move to the next control (Shift+Tab goes back)'),
  };
  const help = {
    open() {
      if (doc.querySelector('dialog.ui-help[open]')) return;
      const body = el('div', {});
      const groups = {}; const GN = { Everywhere: () => T('ui.g.everywhere', 'Everywhere'), 'This page': () => T('ui.g.page', 'This page') };
      for (const s of shortcuts) (groups[s.group || 'This page'] = groups[s.group || 'This page'] || []).push(s);
      for (const g of Object.keys(groups)) {
        body.appendChild(el('div', { class: 'ui-keys-h', text: GN[g] ? GN[g]() : g }));
        const dl = el('dl', { class: 'ui-keys' });
        for (const s of groups[g]) dl.append(el('dt', {}, s.keys.map((k, i) => [i ? el('span', { class: 'ui-faint', text: '+' }) : null, el('kbd', { text: k })])), el('dd', { text: SHLAB[s.label] ? SHLAB[s.label]() : s.label }));
        body.appendChild(dl);
      }
      body.appendChild(el('p', { class: 'ui-fine', text: (F.brand && F.brand.disclaimer) || '' }));
      const m = modal({ title: T('ui.shortcuts', 'Keyboard shortcuts'), body, wide: false, actions: [{ label: T('ui.close', 'Close'), primary: true, value: true }] });
      m.el.classList.add('ui-help');
    },
  };
  doc.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); palette.open(); return; }
    if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target) && !doc.querySelector('dialog[open]')) { e.preventDefault(); help.open(); }
  });

  // ---------- connection awareness and friendly errors ----------
  let banner = null, downSince = 0;
  function markDown() {
    if (banner) return;
    downSince = Date.now();
    const retry = el('button', { type: 'button', class: 'primary', text: T('ui.tryagain', 'Try again') });
    banner = el('div', { class: 'ui-banner', role: 'alert' },
      icon('plug', 20),
      el('span', {}, el('b', { text: T('ui.down.t', "Can't reach Defender's Forge.") + ' ' }), T('ui.down.d', 'Its window may have been closed. Start it again, then press Try again.')), retry);
    retry.addEventListener('click', () => busy(retry, async () => {
      try { const r = await nativeFetch(location.origin + '/', { method: 'HEAD', cache: 'no-store' }); if (r.ok) { markUp(true); } else toast(T('ui.stillno', 'Still no answer from the tool (HTTP {status}).', { status: r.status }), 'bad'); }
      catch (e) { toast(T('ui.stillno2', "Still no answer. Check that the Defender's Forge window is open."), 'bad'); }
    }, T('ui.checking', 'Checking')));
    doc.body.appendChild(banner);
  }
  function markUp(announce) {
    if (!banner) return;
    banner.remove(); banner = null;
    if (announce) toast(T('ui.connected', 'Connected again.'), 'ok');
  }
  const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch && !window.fetch.__forge) {
    const wrapped = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const same = !/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith(location.origin);
      const p = nativeFetch(input, init);
      if (!same) return p;
      return p.then(r => { if (banner) markUp(true); return r; }, e => { if (!(e && e.name === 'AbortError')) { if (doc.body) markDown(); } throw e; });
    };
    wrapped.__forge = true;
    window.fetch = wrapped;
  }
  let errCount = 0; const seen = new Set();
  function report(msg) {
    msg = String(msg || '').replace(/^Uncaught (\w*Error: )?/, '').slice(0, 160);
    if (!msg || /ResizeObserver|Failed to fetch|NetworkError|Load failed|AbortError/i.test(msg) || seen.has(msg) || errCount >= 3) return;
    seen.add(msg); errCount++;
    toast(T('ui.err.d', 'This page hit a problem and may not work fully. Reload it to try again. If it keeps happening, open Dev tools and create a bug report.'), { type: 'bad', title: T('ui.err.t', 'Something went wrong'), duration: 10000, action: { label: T('ui.reloadpage', 'Reload page'), onClick: () => location.reload() } });
    console.warn('[Forge] ' + msg);
  }
  addEventListener('error', e => { if (e.target && e.target !== window) return; report(e.message || (e.error && e.error.message)); });
  addEventListener('unhandledrejection', e => report(e.reason && (e.reason.message || e.reason)));

  // ---------- accessibility fixes for markup the pages write themselves ----------
  function a11y() {
    for (const n of doc.querySelectorAll('button[title]:not([aria-label]),a[title]:not([aria-label])')) if (!n.textContent.trim() && !n.querySelector('img[alt]:not([alt=""])')) n.setAttribute('aria-label', n.getAttribute('title'));
    for (const n of doc.querySelectorAll('input:not([type=hidden]):not([aria-label]):not([aria-labelledby]),select:not([aria-label]):not([aria-labelledby]),textarea:not([aria-label]):not([aria-labelledby])')) {
      if ((n.labels && n.labels.length) || n.closest('label')) continue;
      const name = n.getAttribute('placeholder') || n.getAttribute('title');
      if (name) n.setAttribute('aria-label', name);
    }
    for (const d of doc.querySelectorAll('dialog:not([aria-label]):not([aria-labelledby])')) {
      const h = d.querySelector('h1,h2,h3'); if (!h) continue;
      if (!h.id) h.id = nid('dlg'); d.setAttribute('aria-labelledby', h.id);
    }
    const t = doc.getElementById('toast'); if (t && !t.getAttribute('role')) { t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); t.setAttribute('aria-atomic', 'true'); }
    for (const n of doc.querySelectorAll('.tabs>button,button.chip,.seg>button')) { const on = n.classList.contains('on'); if (n.getAttribute('aria-pressed') !== String(on)) n.setAttribute('aria-pressed', String(on)); }
    for (const n of doc.querySelectorAll('.led:not([role])')) { n.setAttribute('role', 'img'); n.setAttribute('aria-label', n.classList.contains('ok') ? 'OK' : n.classList.contains('bad') ? 'Problem' : n.classList.contains('warn') ? 'Warning' : 'Off'); }
  }
  let a11yTimer = 0;
  function schedule() { clearTimeout(a11yTimer); a11yTimer = setTimeout(a11y, 150); }
  function startObserver() {
    a11y();
    new MutationObserver(m => {
      for (const r of m) { if (r.type === 'childList' || (r.type === 'attributes' && r.target.matches && r.target.matches('.tabs>button,button.chip,.seg>button'))) return schedule(); }
    }).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', startObserver); else startObserver();

  // ---------- tabs (WAI-ARIA tab pattern: arrow keys, Home/End, roving tabindex) ----------
  function tabs(root, o) {
    const list = root.matches('[role=tablist]') ? root : root.querySelector('[role=tablist]');
    const ts = [...list.querySelectorAll('[role=tab]')];
    function select(t, focus) {
      ts.forEach(x => {
        const on = x === t; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
        const p = doc.getElementById(x.getAttribute('aria-controls')); if (p) p.hidden = !on;
      });
      if (focus) t.focus();
      if (o && o.onChange) o.onChange(t);
    }
    list.addEventListener('click', e => { const t = e.target.closest('[role=tab]'); if (t && ts.includes(t)) select(t); });
    list.addEventListener('keydown', e => {
      const i = ts.indexOf(doc.activeElement); if (i < 0) return;
      const to = { ArrowRight: (i + 1) % ts.length, ArrowLeft: (i - 1 + ts.length) % ts.length, Home: 0, End: ts.length - 1 }[e.key];
      if (to == null) return; e.preventDefault(); select(ts[to], true);
    });
    select(ts.find(t => t.getAttribute('aria-selected') === 'true') || ts[0]);
    return { select: i => select(ts[i], false) };
  }

  Object.assign(F, { ui: true, tabs, el, icon, toast, modal, confirm, alert: alertDlg, prompt, tip: { show: showTip, hide: hideTip }, skeleton, busy, empty, copy, registerCommand, registerShortcut, palette, help, loaded: true });
  const q = F._q || []; F._q = [];
  for (const fn of q) { try { fn(F); } catch (e) { console.error(e); } }
  F.ready = fn => { try { fn(F); } catch (e) { console.error(e); } };
})();
