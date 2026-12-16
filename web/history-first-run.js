'use strict';
// Offered once, on the first run: a small welcome card that leads to the setup wizard (served only while the flag is unset).
(() => {
  if (sessionStorage.getItem('forgeWelcomeLater')) return;
  const box = Object.assign(document.createElement('div'), { className: 'welcome' });
  box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Welcome');
  box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:20;width:340px;max-width:calc(100vw - 24px);background:linear-gradient(180deg,var(--panel2,#1b1e29),var(--panel,#14161e));border:1px solid var(--gold-line,#6a5126);border-radius:var(--r-lg,12px);padding:16px 18px;box-shadow:var(--shadow-3,0 8px 40px #000a),var(--glow-gold,none);animation:welcomeIn .32s ease-out both';
  if (!document.getElementById('welcomeAnim')) {
    const st = Object.assign(document.createElement('style'), { id: 'welcomeAnim', textContent: '@keyframes welcomeIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.welcome{animation:none!important}}' });
    document.head.append(st);
  }
  const h = Object.assign(document.createElement('b'), { textContent: 'Welcome to Defender\'s Forge' });
  h.style.cssText = 'display:block;font:700 17px var(--font-display,Georgia,serif);color:var(--gold,#e8b455);margin-bottom:6px';
  const p = Object.assign(document.createElement('div'), { textContent: 'Run the short setup to check your game folder, install the mod loader and see a health checklist. Every step is optional, and you can come back to it any time from History.' });
  p.style.cssText = 'color:var(--dim,#8d91a3);font-size:12.5px;line-height:1.5;margin-bottom:12px';
  const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const go = Object.assign(document.createElement('a'), { href: '/history.html#wizard', textContent: 'Start setup', className: 'link ui-btn primary' });
  const later = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Not now', onclick: () => { sessionStorage.setItem('forgeWelcomeLater', '1'); close(); } });
  const never = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Don\'t show again', className: 'ghost', onclick: () => {
    fetch('/api/history/wizard/done', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"done":true}' }).finally(close); } });
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { sessionStorage.setItem('forgeWelcomeLater', '1'); close(); } };
  document.addEventListener('keydown', onKey);
  row.append(go, later, never); box.append(h, p, row); document.body.append(box);
})();
