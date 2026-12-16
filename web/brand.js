'use strict';
// Branding for every page: favicon (an inline data URI, so there is no extra request and no 404 for /favicon.ico),
// theme colour for browser chrome, and Forge.brand.mark() for pages that want to draw the emblem.
// The mark is original art for this project. It is not taken from the game.
(function () {
  const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><defs><linearGradient id="bg1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6d58a"/><stop offset=".55" stop-color="#e8b455"/><stop offset="1" stop-color="#b87722"/></linearGradient><linearGradient id="bc1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c4e4ff"/><stop offset=".5" stop-color="#62b0ff"/><stop offset="1" stop-color="#2a6bb8"/></linearGradient></defs><path d="M32 3 57 11v21c0 15-11 24-25 29C18 56 7 47 7 32V11z" fill="url(#bg1)"/><path d="M32 8 52 14.500v17.500c0 12-9 19.500-20 24-11-4.500-20-12-20-24V14.500z" fill="#10131d"/><path d="M32 14l6 11-6 13-6-13z" fill="url(#bc1)" stroke="#d6ecff" stroke-width="1" stroke-linejoin="round"/><path d="M32 14l6 11-6 13z" fill="#fff" opacity=".2"/><path d="M20 42h24c0 3.500-2.500 5.500-6 6v3h5v3H21v-3h5v-3c-3.500-.500-6-2.500-6-6z" fill="#232738" stroke="url(#bg1)" stroke-width="1.800" stroke-linejoin="round"/></svg>';
  const FAVICON = 'data:image/svg+xml,' + encodeURIComponent(MARK.replace(/ aria-hidden="true" focusable="false"/, '').replace(/bg1/g, 'g').replace(/bc1/g, 'c'));
  const NAME = "Defender's Forge";
  const DISCLAIMER = "Defender's Forge is an unofficial, fan-made tool. It is not affiliated with or endorsed by the makers or publishers of Dungeon Defenders.";
  function head() {
    if (!document.head) return;
    if (!document.querySelector('link[rel~="icon"]')) {
      const l = document.createElement('link'); l.rel = 'icon'; l.type = 'image/svg+xml'; l.href = FAVICON; document.head.appendChild(l);
    }
    if (!document.querySelector('meta[name="theme-color"]')) {
      const m = document.createElement('meta'); m.name = 'theme-color'; m.content = '#10131d'; document.head.appendChild(m);
    }
    if (!document.querySelector('meta[name="color-scheme"]')) {
      const m = document.createElement('meta'); m.name = 'color-scheme'; m.content = 'dark'; document.head.appendChild(m);
    }
  }
  function mark(size) {
    const d = document.createElement('span');
    d.innerHTML = MARK;
    const s = d.firstChild; s.removeAttribute('width');
    s.style.width = s.style.height = (size || 32) + 'px';
    s.style.display = 'block';
    return s;
  }
  const F = (window.Forge = window.Forge || {});
  F.brand = { name: NAME, disclaimer: DISCLAIMER, favicon: FAVICON, markSvg: MARK, mark };
  head();
})();
