'use strict';
// Small script for 404.html: shows the missing address (as text) and wires the buttons.
(function () {
  const p = document.getElementById('path'); if (p) p.textContent = location.pathname;
  const b = document.getElementById('back');
  if (b) b.addEventListener('click', () => { if (history.length > 1) history.back(); else location.href = '/'; });
  const f = document.getElementById('find');
  if (f) f.addEventListener('click', () => window.Forge && window.Forge.ready(F => F.palette.open()));
})();
