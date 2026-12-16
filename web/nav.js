'use strict';
// One shared navigation bar for every editor page. Each page just loads this script (deferred);
// it removes any leftover per-page links and inserts the same bar under the header.
(function () {
  const PAGES = [
    ['/', 'Items', 'Item, pet, armour and hero editor (changes the game package)'],
    ['/save.html', 'My items', 'Edit your own items and heroes, or give yourself items'],
    ['/builds.html', 'Builds', 'Save, share and compare hero builds, check your save'],
    ['/missions.html', 'Missions', 'Add your own selectable missions on existing maps'],
    ['/wavedit.html', 'Wave editor', 'Visual wave editor and mission builder'],
    ['/leveledit.html', 'Level editor', 'Paint generated maps, check, build and install them'],
    ['/assets.html', 'Assets', 'Import your own meshes (OBJ) and textures (PNG) and build asset packages'],
    ['/balance.html', 'Balance', 'Compare item power, find outliers, tune and apply'],
    ['/mods.html', 'Mods', 'Install, switch and edit in-game Lua mods'],
    ['/workshop.html', 'Workshop', 'Package index, mod compatibility check, safe mode'],
    ['/modindex.html', 'Mod index', 'Static package index site, tool update check (online parts are opt-in)'],
    ['/settings.html', 'Settings', "Every mod's options, profiles, import and export"],
    ['/play.html', 'Play', 'Join friends by address or invite code, host, lobbies'],
    ['/dashboard.html', 'Dashboard', 'Live numbers from the running game and quick controls'],
    ['/perf.html', 'Profiler', 'Per-mod frame cost'],
    ['/replay.html', 'Replays', 'Recorded timelines of past runs'],
    ['/backups.html', 'Backups', 'Automatic save backups and restore'],
    ['/history.html', 'History', 'Save snapshots, progress, rules presets, setup backup and updates'],
    ['/devtools.html', 'Dev tools', 'Logs, Lua console, mod scaffolds and bug reports'],
    ['/docs.html', 'Docs', 'Guides, Lua API reference and cookbook'],
  ];
  window.FORGE_PAGES = PAGES;
  function build() {
    if (document.getElementById('siteNav')) return;
    const header = document.querySelector('body > header') || document.querySelector('header');
    for (const a of document.querySelectorAll('header a.link')) a.remove(); // old per-page links
    let here = location.pathname;
    if (here === '/index.html') here = '/';
    const nav = document.createElement('nav');
    nav.id = 'siteNav';
    nav.setAttribute('aria-label', 'Editor pages');
    for (const [href, label, title] of PAGES) {
      const a = document.createElement('a');
      a.href = href; a.textContent = label; a.title = title;
      if (href === here) { a.setAttribute('aria-current', 'page'); a.className = 'cur'; }
      nav.appendChild(a);
    }
    const st = document.createElement('style');
    st.textContent = '#siteNav{display:flex;gap:2px;align-items:center;padding:4px 12px;overflow-x:auto;white-space:nowrap;flex:none;background:#101219;border-bottom:1px solid #282c3a;scrollbar-width:thin}' +
      '#siteNav a{color:#8d91a3;text-decoration:none;font-size:12.5px;padding:4px 10px;border-radius:7px;border:1px solid transparent;flex:none}' +
      '#siteNav a:hover{color:#e8e6df;background:#1b1e29}' +
      '#siteNav a:focus-visible{outline:2px solid #e8b455;outline-offset:1px}' +
      '#siteNav a.cur{color:#e8b455;border-color:#6a5126;background:#2a2214}' +
      '@media(max-width:760px){body>header{flex-wrap:wrap;padding:8px 10px}body>header .brand small{display:none}body>header .spacer{flex-basis:100%;height:0}body>header>*{min-width:0}body>header button,body>header select{padding:5px 9px}}';
    document.head.appendChild(st);
    if (header && header.parentNode) header.parentNode.insertBefore(nav, header.nextSibling);
    else document.body.insertBefore(nav, document.body.firstChild);
    const cur = nav.querySelector('a.cur'); if (cur && cur.scrollIntoView) { try { cur.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
