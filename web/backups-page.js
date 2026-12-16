'use strict';
const $ = s => document.querySelector(s);
const T = (k, d, v) => Forge.t(k, d, v);
// Toasts and dialogs come from the shared design system (ui.js); plain fallbacks keep the page usable if it did not load.
function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, bad ? 'bad' : 'ok');
  const t = $('#toast'); if (t) { t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); }
}
function ask(message, title, label, danger) {
  if (window.Forge && Forge.confirm) return Forge.confirm({ title, message, confirmLabel: label, danger: !!danger });
  return Promise.resolve(confirm(message));
}
// ui.js is loaded by nav.js after this script runs; start once it is ready (or after 3 s without it).
function whenUI(cb) {
  const ok = () => window.Forge && Forge.loaded;
  if (ok()) return cb();
  const t0 = Date.now(), t = setInterval(() => { if (ok() || Date.now() - t0 > 3000) { clearInterval(t); cb(); } }, 25);
}
function emptyState(o) {
  if (window.Forge && Forge.empty) return Forge.empty(o);
  const d = document.createElement('div'); d.className = 'note'; d.textContent = o.title + (o.text ? '. ' + o.text : ''); return d;
}
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || res.statusText);
  return out;
}
const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return T('ui.just_now', 'just now');
  return Forge.i18n.fmt.relative(-s * 1000);
}
const KIND = { auto: T('backups.rt.kind_auto', 'Automatic'), manual: T('backups.rt.kind_manual', 'Manual'), 'pre-restore': T('backups.rt.kind_pre', 'Before restore') };
let st = null, lastSig = '', cfgDirty = false, loadedOnce = false;

function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else n.setAttribute(k, v); }
  n.append(...kids.filter(Boolean)); return n;
}
function validKeep() {
  const v = +$('#keep').value, bad = !Number.isInteger(v) || v < 1 || v > 200;
  $('#keepErr').hidden = !bad; $('#keepErr').textContent = bad ? T('backups.rt.keep_err', 'Enter a whole number from 1 to 200.') : '';
  $('#keep').toggleAttribute('aria-invalid', bad); if (bad) $('#keep').setAttribute('aria-invalid', 'true');
  return !bad;
}
function renderStatus() {
  const pill = $('#status');
  pill.textContent = st.gameRunning ? T('backups.rt.game_running', 'Game running: restore is locked') : T('ui.game_not_running', 'Game not running'); pill.className = 'pill ' + (st.gameRunning ? 'bad' : 'ok');
}
function renderConfig() {
  const c = st.config;
  if (!cfgDirty) {
    $('#enabled').checked = c.enabled; $('#keep').value = c.keep;
    $('#b32').checked = c.builds.includes('32'); $('#b64').checked = c.builds.includes('64');
  }
  $('#folder').textContent = st.folder;
}
function renderList() {
  const box = $('#list'); box.replaceChildren(); box.removeAttribute('aria-busy');
  $('#info').textContent = st.saveExists ? '' : T('backups.rt.no_save', 'No DunDefHeroes.dun found for this build.');
  $('#now').disabled = !st.saveExists;
  if (!st.backups.length) {
    box.append(emptyState({
      icon: 'shield', title: T('backups.rt.empty_title', 'No backups for this build yet'),
      text: st.saveExists ? T('backups.rt.empty_text', 'Press "Back up now" to keep a copy of your save. Automatic backups also appear here after the game starts.') : T('backups.rt.empty_nosave', 'Start the game once so it creates a hero save, then come back. Nothing is lost: this list fills itself.'),
      compact: true,
    }));
    return;
  }
  const table = el('table', { class: 'ui-table bk-table' }, el('caption', { class: 'sr-only', text: T('backups.rt.caption', 'Save backups') }));
  table.append(el('thead', {}, el('tr', {}, ...[T('backups.rt.th_when', 'When'), T('backups.rt.th_kind', 'Kind'), T('backups.rt.th_files', 'Files'), T('backups.rt.th_size', 'Size'), ''].map(h => el('th', { scope: 'col', text: h })))));
  const tb = el('tbody'); table.append(tb);
  for (const b of st.backups) {
    const tr = tb.insertRow();
    const when = tr.insertCell(); when.className = 'bk-when'; when.append(el('span', { text: new Date(b.time).toLocaleString() }), el('small', { text: ago(b.time) }));
    const k = tr.insertCell(); k.dataset.l = T('backups.rt.th_kind', 'Kind'); k.append(el('span', { class: 'ui-badge bk-kind ' + b.label, text: KIND[b.label] || b.label }));
    const f = tr.insertCell(); f.dataset.l = T('backups.rt.th_files', 'Files'); f.textContent = b.files.length;
    const z = tr.insertCell(); z.dataset.l = T('backups.rt.th_size', 'Size'); z.textContent = kb(b.bytes);
    const a = tr.insertCell(); a.className = 'act';
    const when2 = new Date(b.time).toLocaleString();
    const r = el('button', { type: 'button', text: T('ui.restore', 'Restore'), 'aria-label': T('backups.rt.restore_aria', 'Restore the backup from {when}', { when: when2 }) }); r.disabled = st.gameRunning;
    if (st.gameRunning) r.setAttribute('data-tip', T('backups.rt.close_game_first', 'Close the game first: it rewrites the save when it exits.'));
    r.onclick = async () => {
      if (await ask(T('backups.rt.restore_msg', 'Replace the current {build}-bit save with the backup from {when}? The current save is backed up first, so you can undo this.', { build: $('#build').value, when: when2 }), T('backups.rt.restore_title', 'Restore this backup?'), T('ui.restore', 'Restore')))
        act(r, '/api/savebackup/restore', { build: $('#build').value, id: b.id }, T('backups.rt.restored', 'Backup restored.'));
    };
    const d = el('button', { type: 'button', class: 'ghost', text: T('ui.delete', 'Delete'), 'aria-label': T('backups.rt.delete_aria', 'Delete the backup from {when}', { when: when2 }) });
    d.onclick = async () => {
      if (await ask(T('backups.rt.delete_msg', 'Delete the backup from {when}? This cannot be undone.', { when: when2 }), T('backups.rt.delete_title', 'Delete this backup?'), T('ui.delete', 'Delete'), true))
        act(d, '/api/savebackup/delete', { build: $('#build').value, id: b.id }, T('backups.rt.deleted', 'Backup deleted.'));
    };
    a.append(r, d);
  }
  box.append(el('div', { class: 'ui-table-wrap' }, table));
}
function render() {
  renderStatus(); renderConfig();
  const sig = JSON.stringify([st.backups, st.saveExists, st.gameRunning, $('#build').value]);
  if (sig !== lastSig) { lastSig = sig; renderList(); }
}
async function load(first) {
  if (first && window.Forge && Forge.skeleton) { const l = $('#list'); l.setAttribute('aria-busy', 'true'); l.replaceChildren(Forge.skeleton.list(3)); }
  try { st = await api('/api/savebackup/state?build=' + $('#build').value); render(); loadedOnce = true; }
  catch (e) { if (!loadedOnce) { $('#list').replaceChildren(emptyState({ icon: 'alert', title: T('backups.rt.load_fail', 'Could not load backups'), text: e.message, compact: true, actions: [{ label: T('ui.tryagain', 'Try again'), primary: true, onClick: () => load(true) }] })); } else toast(e.message, true); }
}
async function act(btn, url, body, ok) {
  const run = async () => { try { const r = await api(url, body); toast(r.skipped || ok); } catch (e) { toast(e.message, true); } lastSig = ''; await load(); };
  return window.Forge && Forge.busy && btn ? Forge.busy(btn, run) : run();
}
for (const id of ['enabled', 'keep', 'b32', 'b64']) $('#' + id).addEventListener('input', () => { cfgDirty = true; $('#cfgState').textContent = T('ui.unsaved', 'Unsaved changes'); if (id === 'keep') validKeep(); });
$('#build').onchange = () => { lastSig = ''; load(true); };
$('#now').onclick = e => act(e.currentTarget, '/api/savebackup/now', { build: $('#build').value }, T('backups.rt.made', 'Backup made.'));
async function saveCfg() {
  if (!validKeep()) { $('#keep').focus(); return; }
  await act($('#saveCfg'), '/api/savebackup/config', { build: $('#build').value, enabled: $('#enabled').checked, keep: +$('#keep').value, builds: ['32', '64'].filter(b => $('#b' + b).checked) }, T('ui.settings_saved', 'Settings saved.'));
  cfgDirty = false; $('#cfgState').textContent = ''; renderConfig();
}
$('#saveCfg').onclick = saveCfg;
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveCfg(); } });
whenUI(() => window.Forge && Forge.registerShortcut && Forge.registerShortcut({ keys: ['Ctrl', 'S'], label: T('backups.rt.sc_save', 'Save backup settings'), group: T('ui.g.page', 'This page') }));
whenUI(() => load(true)); setInterval(() => { if (!document.hidden && st) load(); }, 5000);
