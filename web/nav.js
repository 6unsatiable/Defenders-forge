'use strict';
// One shared navigation bar for every editor page. Each page just loads this script (deferred);
// it removes any leftover per-page links, inserts the same bar under the header, and loads the shared design system
// (ui.css, brand.js, ui.js) so every page gets the same components, shortcuts (Ctrl+K, ?) and friendly errors.
// Pages are grouped into four sections. On narrow screens the bar becomes a Menu button.
(function () {
  const PAGES = [
    ['/', 'Items', 'Item, pet, armour and hero editor (changes the game package)', 'Edit'],
    ['/save.html', 'My items', 'Edit your own items and heroes, or give yourself items', 'Edit'],
    ['/builds.html', 'Builds', 'Save, share and compare hero builds, check your save', 'Edit'],
    ['/missions.html', 'Missions', 'Add your own selectable missions on existing maps', 'Edit'],
    ['/wavedit.html', 'Wave editor', 'Visual wave editor and mission builder', 'Edit'],
    ['/leveledit.html', 'Level editor', 'Paint generated maps, check, build and install them', 'Edit'],
    ['/assets.html', 'Assets', 'Import your own meshes (OBJ) and textures (PNG) and build asset packages', 'Edit'],
    ['/balance.html', 'Balance', 'Compare item power, find outliers, tune and apply', 'Edit'],
    ['/mods.html', 'Mods', 'Install, switch and edit in-game Lua mods', 'Mods'],
    ['/workshop.html', 'Workshop', 'Package index, mod compatibility check, safe mode', 'Mods'],
    ['/modindex.html', 'Mod index', 'Static package index site, tool update check (online parts are opt-in)', 'Mods'],
    ['/settings.html', 'Settings', "Every mod's options, profiles, import and export", 'Mods'],
    ['/play.html', 'Play', 'Join friends by address or invite code, host, lobbies', 'Play'],
    ['/dashboard.html', 'Dashboard', 'Live numbers from the running game and quick controls', 'Play'],
    ['/perf.html', 'Profiler', 'Per-mod frame cost', 'Play'],
    ['/replay.html', 'Replays', 'Recorded timelines of past runs', 'Play'],
    ['/backups.html', 'Backups', 'Automatic save backups and restore', 'Care'],
    ['/history.html', 'History', 'Save snapshots, progress, rules presets, setup backup and updates', 'Care'],
    ['/devtools.html', 'Dev tools', 'Logs, Lua console, mod scaffolds and bug reports', 'Care'],
    ['/docs.html', 'Docs', 'Guides, Lua API reference and cookbook', 'Care'],
  ];
  window.FORGE_PAGES = PAGES;
  const F = (window.Forge = window.Forge || {});
  const T = F.t || ((k, d) => d); // i18n.js loads first; English text is the fallback either way
  const pid = href => (href === '/' ? 'items' : href.replace(/^\//, '').replace(/\.html$/, ''));
  F.pageTitle = p => T('nav.' + pid(p[0]) + '.t', p[1]);
  F.pageHint = p => T('nav.' + pid(p[0]) + '.d', p[2]);
  F.groupName = g => T('nav.group.' + g.toLowerCase(), g);
  if (!F._q) { F._q = []; F.ready = fn => { F._q.push(fn); }; } // replaced by ui.js once it has loaded

  const CSS =
    '#siteNav{position:relative;display:flex;align-items:center;gap:8px;padding:0 12px;flex:none;background:linear-gradient(180deg,#131621,#0e1017);border-bottom:1px solid var(--line,#282c3a);z-index:30;font-family:var(--font-ui,inherit)}' +
    '#siteNav .nav-scroll{flex:1;min-width:0;display:flex;align-items:center;gap:2px;overflow-x:auto;scrollbar-width:none;padding:5px 0;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 var(--fl,0px),#000 calc(100% - var(--fr,0px)),transparent 100%);mask-image:linear-gradient(90deg,transparent 0,#000 var(--fl,0px),#000 calc(100% - var(--fr,0px)),transparent 100%)}' +
    '#siteNav .nav-scroll::-webkit-scrollbar{display:none}' +
    '#siteNav .nav-grp{display:flex;align-items:center;gap:1px;flex:none;margin-left:8px;padding-left:10px;border-left:1px solid var(--line,#282c3a)}' +
    '#siteNav .nav-grp:first-child{margin-left:0;padding-left:0;border-left:0}' +
    '#siteNav .nav-gl{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1.3px;color:var(--faint,#7b8096);padding:0 7px 0 2px;user-select:none}' +
    '#siteNav .nav-grp.here .nav-gl{color:var(--gold,#e8b455)}' +
    '#siteNav a.nav-a{position:relative;color:var(--dim,#8d91a3);text-decoration:none;font-size:12.5px;padding:5px 10px;border-radius:7px;border:1px solid transparent;flex:none;transition:color .12s,background .12s,border-color .12s}' +
    '#siteNav a.nav-a:hover{color:var(--text,#e8e6df);background:var(--panel2,#1b1e29)}' +
    '#siteNav a.nav-a:focus-visible{outline:2px solid var(--focus,#ffd983);outline-offset:1px}' +
    '#siteNav a.nav-a.cur{color:var(--gold,#e8b455);border-color:var(--gold-line,#6a5126);background:var(--gold-soft,#2a2214);font-weight:600}' +
    '#siteNav .nav-lang{flex:none;background:var(--panel,#14161e);border:1px solid var(--line,#282c3a);border-radius:99px;color:var(--dim,#8d91a3);padding:4px 8px;font-size:12px;max-width:150px;cursor:pointer}#siteNav .nav-lang:hover{border-color:var(--gold2,#c8862f);color:var(--text,#e8e6df)}#siteNav .nav-lang:focus-visible{outline:2px solid var(--focus,#ffd983);outline-offset:2px}' +
    '#siteNav .nav-find,#siteNav .nav-menu{flex:none;display:inline-flex;align-items:center;gap:8px;background:var(--panel,#14161e);border:1px solid var(--line,#282c3a);border-radius:99px;color:var(--dim,#8d91a3);padding:4px 11px;font-size:12px;cursor:pointer;transition:border-color .12s,color .12s}' +
    '#siteNav .nav-find:hover,#siteNav .nav-menu:hover{border-color:var(--gold2,#c8862f);color:var(--text,#e8e6df);background:var(--panel,#14161e)}' +
    '#siteNav .nav-find:focus-visible,#siteNav .nav-menu:focus-visible{outline:2px solid var(--focus,#ffd983);outline-offset:2px}' +
    '#siteNav .nav-find svg{width:14px;height:14px}' +
    '#siteNav .nav-find kbd{font:600 10.5px/1.4 var(--font-mono,monospace);border:1px solid var(--line-strong,#3a4058);border-radius:4px;padding:0 5px;color:var(--faint,#7b8096)}' +
    '#siteNav .nav-menu,#siteNav .nav-here{display:none}' +
    '@media(max-width:760px){' +
    'body>header{flex-wrap:wrap;padding:8px 10px}body>header .brand small{display:none}body>header .spacer{flex-basis:100%;height:0}body>header>*{min-width:0}body>header button,body>header select{padding:5px 9px}' +
    '#siteNav{padding:5px 10px;justify-content:space-between}#siteNav .nav-menu{display:inline-flex}#siteNav .nav-here{display:block;flex:1;min-width:0;font-weight:700;color:var(--gold,#e8b455);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#siteNav .nav-find kbd,#siteNav .nav-find span{display:none}#siteNav .nav-find{padding:6px 9px}' +
    '#siteNav .nav-scroll{display:none;position:absolute;left:0;right:0;top:100%;flex-direction:column;align-items:stretch;gap:4px;padding:10px 12px 14px;max-height:72vh;overflow-y:auto;background:#0e1017;border-bottom:1px solid var(--gold-line,#6a5126);box-shadow:0 18px 40px #000c;-webkit-mask-image:none;mask-image:none}' +
    '#siteNav.open .nav-scroll{display:flex}' +
    '#siteNav .nav-grp{flex-wrap:wrap;margin:6px 0 0;padding:0;border:0;gap:4px}#siteNav .nav-gl{flex:0 0 100%;padding:4px 2px}' +
    '#siteNav a.nav-a{flex:1 1 calc(50% - 4px);padding:9px 10px;font-size:13.5px;border-color:var(--line,#282c3a);background:var(--panel,#14161e)}' +
    '}' +
    '@media(prefers-reduced-motion:reduce){#siteNav *{transition:none!important}}';

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }

  function build() {
    if (document.getElementById('siteNav')) return;
    const header = document.querySelector('body > header') || document.querySelector('header');
    for (const a of document.querySelectorAll('header a.link')) a.remove(); // old per-page links
    let here = location.pathname;
    if (here === '/index.html') here = '/';

    const nav = el('nav'); nav.id = 'siteNav'; nav.setAttribute('aria-label', T('nav.aria', 'Editor pages'));
    const scroll = el('div', 'nav-scroll'); scroll.id = 'siteNavList';
    let curLabel = '', grp = null, grpName = null;
    for (const [href, label, title, group] of PAGES) {
      if (group !== grpName) {
        grpName = group; grp = el('div', 'nav-grp'); grp.setAttribute('role', 'group'); grp.setAttribute('aria-label', F.groupName(group));
        const gl = el('span', 'nav-gl', F.groupName(group)); gl.setAttribute('aria-hidden', 'true'); grp.appendChild(gl); scroll.appendChild(grp);
      }
      const tl = F.pageTitle([href, label]); const a = el('a', 'nav-a', tl); a.href = href; a.title = F.pageHint([href, label, title]);
      if (href === here) { a.setAttribute('aria-current', 'page'); a.classList.add('cur'); grp.classList.add('here'); curLabel = tl; }
      grp.appendChild(a);
    }
    const mac = /Mac|iPhone|iPad/.test((navigator.platform || '') + (navigator.userAgent || ''));
    const find = el('button', 'nav-find');
    find.type = 'button'; find.setAttribute('aria-label', T('nav.search.aria', 'Search pages and actions')); find.title = T('nav.search.title', 'Search pages and actions ({key})', { key: (mac ? 'Cmd' : 'Ctrl') + '+K' });
    find.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.500-4.500"/></svg><span>' + T('nav.search', 'Search') + '</span><kbd>' + (mac ? '⌘K' : 'Ctrl K') + '</kbd>';
    find.addEventListener('click', () => { nav.classList.remove('open'); F.ready(f => f.palette && f.palette.open()); });
    const menu = el('button', 'nav-menu', T('nav.menu', 'Menu'));
    menu.type = 'button'; menu.setAttribute('aria-expanded', 'false'); menu.setAttribute('aria-controls', 'siteNavList');
    const hereEl = el('span', 'nav-here', curLabel);
    const setOpen = on => { nav.classList.toggle('open', on); menu.setAttribute('aria-expanded', String(on)); };
    menu.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); menu.focus(); } });
    document.addEventListener('click', e => { if (nav.classList.contains('open') && !nav.contains(e.target)) setOpen(false); });
    const lang = el('select', 'nav-lang'); lang.setAttribute('aria-label', T('nav.language', 'Language')); lang.title = T('nav.language', 'Language');
    if (F.i18n) F.i18n.mountSwitcher(lang);
    nav.append(hereEl, scroll, find, lang, menu);

    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    if (header && header.parentNode) header.parentNode.insertBefore(nav, header.nextSibling);
    else document.body.insertBefore(nav, document.body.firstChild);

    // fade the edges while the bar scrolls sideways; the mouse wheel scrolls it too
    const fades = () => {
      const max = scroll.scrollWidth - scroll.clientWidth, x = scroll.scrollLeft;
      scroll.style.setProperty('--fl', max > 2 && x > 2 ? '28px' : '0px');
      scroll.style.setProperty('--fr', max > 2 && x < max - 2 ? '28px' : '0px');
    };
    scroll.addEventListener('scroll', fades, { passive: true });
    scroll.addEventListener('wheel', e => { if (e.deltaX || scroll.scrollWidth <= scroll.clientWidth || getComputedStyle(scroll).position === 'absolute') return; scroll.scrollLeft += e.deltaY; e.preventDefault(); }, { passive: false });
    addEventListener('resize', fades);
    const cur = scroll.querySelector('a.cur');
    if (cur && scroll.scrollWidth > scroll.clientWidth) { try { scroll.scrollLeft = Math.max(0, cur.offsetLeft - scroll.clientWidth / 2 + cur.offsetWidth / 2); } catch (e) { /* ignore */ } }
    fades();

    // the page title in the header is the page's h1 (the markup is a styled <b>)
    const brandTitle = document.querySelector('header .brand b');
    if (brandTitle && !document.querySelector('h1')) { brandTitle.setAttribute('role', 'heading'); brandTitle.setAttribute('aria-level', '1'); }

    // landmarks and a skip link for keyboard users
    const main = document.querySelector('main, [role=main]');
    if (main) {
      if (!main.id) main.id = 'main';
      main.setAttribute('tabindex', '-1'); main.style.outline = 'none';
      const skip = el('a', 'skip-link', T('nav.skip', 'Skip to main content')); skip.href = '#' + main.id;
      skip.addEventListener('click', e => { e.preventDefault(); main.focus(); });
      document.body.insertBefore(skip, document.body.firstChild);
    }

    // shared design system (components, shortcuts, friendly errors)
    if (!document.querySelector('link[href$="ui.css"]')) { const l = el('link'); l.rel = 'stylesheet'; l.href = '/ui.css'; document.head.appendChild(l); }
    for (const src of ['/i18n.js', '/brand.js', '/ui.js']) {
      if (document.querySelector('script[src$="' + src + '"]')) continue;
      const s = document.createElement('script'); s.src = src; s.async = false; document.head.appendChild(s);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
