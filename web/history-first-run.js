'use strict';
// Offered once, on the first run: a small welcome card that leads to the setup wizard (served only while the flag is unset).
(() => {
  if (sessionStorage.getItem('forgeWelcomeLater')) return;
  const box = Object.assign(document.createElement('div'), { className: 'welcome' });
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Welcome');
  box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:20;width:340px;max-width:92vw;background:#14161e;border:1px solid #c8862f;border-radius:12px;padding:14px 16px;box-shadow:0 8px 40px #000a';
  const h = Object.assign(document.createElement('b'), { textContent: 'Welcome to Defender\'s Forge' });
  h.style.cssText = 'display:block;font:700 16px Georgia,serif;color:#e8b455;margin-bottom:4px';
  const p = Object.assign(document.createElement('div'), { textContent: 'Run the short setup to check your game folder, install the mod loader and see a health checklist. Every step is optional.' });
  p.style.cssText = 'color:#8d91a3;font-size:12.5px;margin-bottom:10px';
  const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
  const go = Object.assign(document.createElement('a'), { href: '/history.html#wizard', textContent: 'Start setup', className: 'link' });
  go.style.cssText = 'background:#2a2214;font-weight:700';
  const later = Object.assign(document.createElement('button'), { textContent: 'Not now', onclick: () => { sessionStorage.setItem('forgeWelcomeLater', '1'); box.remove(); } });
  const never = Object.assign(document.createElement('button'), { textContent: 'Don\'t show again', className: 'ghost', onclick: () => {
    fetch('/api/history/wizard/done', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"done":true}' }).finally(() => box.remove()); } });
  row.append(go, later, never); box.append(h, p, row); document.body.append(box);
})();
