'use strict';
// Docs page polish that sits on top of docs-page.js without changing it: breadcrumb, heading links, outline highlight,
// a skeleton while a page loads and a Retry button on errors. Everything here is optional: if this file fails the docs still work.
(function () {
  const content = document.getElementById('content'), nav = document.getElementById('nav'), toc = document.getElementById('toc');
  if (!content || !nav) return;
  const T = (k, d, v) => Forge.t(k, d, v);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let spy = null;

  function slugNow() { const m = /^#\/([a-z0-9-]+)/.exec(location.hash); return m ? m[1] : null; }

  function decorate() {
    const page = content.querySelector('.page');
    if (!page || page.dataset.polished) return;
    page.dataset.polished = '1';
    // breadcrumb: Docs / group / page, taken from the sidebar
    const on = nav.querySelector('a.on');
    if (on && on.dataset.slug !== 'index') {
      let h = on.previousElementSibling; while (h && h.tagName !== 'H4') h = h.previousElementSibling;
      const first = h && h.nextElementSibling;
      const crumbs = document.createElement('nav');
      crumbs.className = 'crumbs'; crumbs.setAttribute('aria-label', 'Breadcrumb');
      crumbs.innerHTML = '<a href="#/index">Docs</a><span class="sep" aria-hidden="true">/</span>' +
        (h && first ? '<a href="#/' + first.dataset.slug + '">' + esc(h.textContent) + '</a><span class="sep" aria-hidden="true">/</span>' : '') +
        '<span aria-current="page">' + esc(on.textContent) + '</span>';
      page.insertBefore(crumbs, page.firstChild);
    }
    // a link on every h2 and h3 that copies the address of that section
    const slug = slugNow();
    page.querySelectorAll('h2[id],h3[id]').forEach(hd => {
      const a = document.createElement('a'); a.className = 'anchor'; a.href = '#/' + slug + '/' + hd.id; a.textContent = '#'; a.setAttribute('aria-label', T('docs.rt.link_section', 'Link to this section'));
      hd.appendChild(a);
    });
    // pager as two cards
    const p = page.querySelector('.pager');
    if (p) {
      const spans = p.querySelectorAll('span');
      const mk = (el, cls, label) => { const a = el && el.querySelector('a'); if (!a) return ''; return '<a class="' + cls + '" href="' + esc(a.getAttribute('href')) + '"><small>' + label + '</small><b>' + a.innerHTML + '</b></a>'; };
      p.innerHTML = mk(spans[0], 'pv', 'Previous') + mk(spans[1], 'nx', 'Next');
    }
    // outline highlight: the heading nearest the top of the scrolling column
    if (spy) spy.disconnect();
    const links = toc ? [...toc.querySelectorAll('a')] : [];
    if (links.length && 'IntersectionObserver' in window) {
      const heads = links.map(a => { try { return document.getElementById(decodeURIComponent(a.getAttribute('href').split('/').pop())); } catch { return null; } });
      const vis = new Set();
      spy = new IntersectionObserver(es => {
        es.forEach(e => e.isIntersecting ? vis.add(e.target) : vis.delete(e.target));
        let cur = heads.findIndex(h => h && vis.has(h));
        if (cur < 0) { for (let i = heads.length - 1; i >= 0; i--) if (heads[i] && heads[i].getBoundingClientRect().top < 100) { cur = i; break; } }
        links.forEach((a, i) => a.classList.toggle('cur', i === cur));
      }, { root: content, rootMargin: '0px 0px -70% 0px' });
      heads.forEach(h => h && spy.observe(h));
    }
  }

  // errors get a Retry button
  function errors() {
    const e = content.querySelector('.errbox:not([data-retry])');
    if (!e) return;
    e.dataset.retry = '1';
    const b = document.createElement('button'); b.textContent = T('ui.tryagain', 'Try again');
    b.onclick = () => location.reload();
    e.appendChild(b);
  }

  new MutationObserver(() => { decorate(); errors(); }).observe(content, { childList: true });
  decorate(); errors();

  // a skeleton instead of the bare "Loading" line, and a hint of "/" in the search box
  const loading = content.querySelector('.muted');
  if (loading && !content.querySelector('.page')) content.innerHTML = '<div class="skeleton" aria-busy="true" aria-label="' + esc(T('docs.rt.loading_page', 'Loading the page')) + '"><i class="t"></i><i class="m"></i><i class="s"></i><i class="m"></i><i class="s"></i></div>';
  const sb = document.querySelector('.searchBox');
  if (sb && !sb.querySelector('.kbd')) { const k = document.createElement('span'); k.className = 'kbd'; k.setAttribute('aria-hidden', 'true'); k.textContent = '/'; sb.appendChild(k); }
})();
