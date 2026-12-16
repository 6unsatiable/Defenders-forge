/* Defender's Forge docs: static site behaviour. No dependencies. Copied to docs/site/site.js by build-docs.js. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  // ---- copy buttons ----
  $$('.codebox').forEach(function (box) {
    var btn = $('.copy', box), code = $('code', box);
    if (!btn || !code) return;
    btn.addEventListener('click', function () {
      var text = code.textContent, done = function (ok) {
        btn.textContent = ok ? 'Copied' : 'Press Ctrl+C'; btn.classList.toggle('done', ok);
        setTimeout(function () { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { sel(); done(false); });
      else { sel(); done(false); }
      function sel() { var r = document.createRange(); r.selectNodeContents(code); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    });
  });

  // ---- mobile nav ----
  var mb = $('.menubtn');
  if (mb) {
    var set = function (open) { document.body.classList.toggle('navopen', open); mb.setAttribute('aria-expanded', open); };
    mb.addEventListener('click', function (e) { e.stopPropagation(); set(!document.body.classList.contains('navopen')); });
    document.addEventListener('click', function (e) { if (document.body.classList.contains('navopen') && !e.target.closest('nav.side')) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
  }
  var cur = $('nav.side a[aria-current="page"]');
  if (cur && cur.scrollIntoView) { var n = $('nav.side'); if (n && cur.offsetTop > n.clientHeight - 80) n.scrollTop = cur.offsetTop - 120; }

  // ---- on-page outline: highlight the section being read ----
  var links = $$('aside.toc a'), heads = links.map(function (a) { return document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1))); });
  if (links.length && 'IntersectionObserver' in window) {
    var visible = {};
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
      var first = null;
      for (var i = 0; i < heads.length; i++) if (heads[i] && visible[heads[i].id]) { first = i; break; }
      if (first === null) { // none in the band: the last heading above it
        for (var j = heads.length - 1; j >= 0; j--) if (heads[j] && heads[j].getBoundingClientRect().top < 120) { first = j; break; }
      }
      links.forEach(function (a, k) { a.classList.toggle('on', k === first); });
    }, { rootMargin: '-70px 0px -65% 0px' });
    heads.forEach(function (h) { if (h) io.observe(h); });
  }

  // ---- search ----
  var q = $('#q'), box = $('#results'), idx = window.DOCS_INDEX || [], sel = -1, shown = [];
  if (!q || !box) return;
  function rx(words) { return new RegExp('(' + words.map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')', 'ig'); }
  function mark(raw, words) { return raw.split(rx(words)).map(function (p, i) { return i % 2 ? '<mark>' + esc(p) + '</mark>' : esc(p); }).join(''); }
  function run() {
    var t = q.value.trim().toLowerCase();
    sel = -1;
    if (t.length < 2) { box.hidden = true; return; }
    var words = t.split(/\s+/), hits = [];
    idx.forEach(function (p) {
      var title = p.title.toLowerCase(), text = p.text.toLowerCase(), score = 0, ok = true;
      words.forEach(function (w) {
        var inT = title.indexOf(w) >= 0, inX = text.indexOf(w) >= 0;
        if (!inT && !inX) ok = false;
        score += (inT ? 10 : 0) + (inX ? 1 : 0);
      });
      (p.heads || []).forEach(function (h) {
        var ht = h.text.toLowerCase();
        if (words.every(function (w) { return ht.indexOf(w) >= 0; })) hits.push({ score: 14 + (p.slug === 'index' ? 0 : 1), href: p.slug + '.html#' + h.id, title: h.text, where: p.title, sn: '' });
      });
      if (ok && score > 0) {
        var at = Math.max(0, text.indexOf(words[0]) - 45);
        hits.push({ score: score, href: p.slug + '.html', title: p.title, where: p.group, sn: mark(p.text.substr(at, 150), words) });
      }
    });
    hits.sort(function (a, b) { return b.score - a.score; });
    shown = hits.slice(0, 14);
    box.innerHTML = shown.length ? shown.map(function (h) {
      return '<a href="' + esc(h.href) + '"><span class="where">' + esc(h.where) + '</span><b>' + mark(h.title, words) + '</b>' + (h.sn ? '<small>' + h.sn + '</small>' : '') + '</a>';
    }).join('') : '<div class="none">Nothing found for &ldquo;' + esc(t) + '&rdquo;. Try a function name such as <code>forge.hook</code>, or a word like <i>save</i>.</div>';
    box.hidden = false;
  }
  function move(d) {
    var items = $$('a', box); if (!items.length) return;
    sel = (sel + d + items.length) % items.length;
    items.forEach(function (a, i) { a.classList.toggle('sel', i === sel); if (i === sel) a.scrollIntoView({ block: 'nearest' }); });
  }
  q.addEventListener('input', run);
  q.addEventListener('focus', run);
  q.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { var items = $$('a', box); var a = items[sel >= 0 ? sel : 0]; if (a) { e.preventDefault(); location.href = a.getAttribute('href'); } }
    else if (e.key === 'Escape') { box.hidden = true; q.blur(); }
  });
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); q.focus(); q.select(); }
  });
  document.addEventListener('click', function (e) { if (!box.contains(e.target) && e.target !== q) box.hidden = true; });
})();
