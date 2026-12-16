'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
let build = localStorage.getItem('forgeBuild') === '64' ? '64' : '32';
let tab = 'packages', data = null, tag = '', compatData = null;

function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, !!bad);
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3500);
}
async function api(url, body) {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
function ask(title, lines, yes, issues) {
  const d = $('#ask');
  return new Promise(resolve => {
    const done = v => { d.close(); resolve(v); };
    d.replaceChildren(...[el('h3', { textContent: title }), ...lines.map(l => el('p', { textContent: l })),
      issues && issues.length ? el('ul', { className: 'issuelist' }, ...issues.map(i => el('li', { textContent: i }))) : null,
      el('div', { className: 'presets' }, el('button', { textContent: 'Cancel', onclick: () => done(false) }),
        el('button', { className: 'primary', textContent: yes, onclick: () => done(true) }))].filter(Boolean));
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}
// runs an action; when the server says "needs your OK" (risk, conflicts, downgrade, overwrite) asks and retries once with that consent
async function withConsent(path, body) {
  const flag = { risk: 'acceptRisk', conflicts: 'acceptConflicts', downgrade: 'acceptDowngrade', overwrite: 'overwrite', force: 'force' };
  for (let n = 0; n < 5; n++) {
    try { return await api(path, body); }
    catch (e) {
      const k = e.data && e.data.overridable;
      if (!k || !flag[k]) throw e;
      if (!await ask('Are you sure?', [e.message], 'Continue anyway', e.data.issues)) return null;
      body = { ...body, [flag[k]]: true };
    }
  }
  return null;
}
const fmtSize = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB';

// ---- tabs and build ----
function showTab(t) {
  tab = t;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === t);
  for (const s of ['packages', 'compat', 'safe', 'online']) $('#tab-' + s).hidden = s !== t;
  if (t === 'packages') loadPackages(); else if (t === 'compat') runCompat(); else if (t === 'safe') loadSafe(); else loadSettings();
}
function setBuild(b) {
  build = b; localStorage.setItem('forgeBuild', b);
  for (const x of document.querySelectorAll('#buildSwitch button')) x.classList.toggle('on', x.dataset.build === b);
  if (tab === 'packages') renderCards(); else if (tab === 'compat') runCompat();
}

// ---- packages ----
async function loadPackages() {
  try {
    data = await api('/api/workshop');
    $('#status').textContent = data.total + ' package' + (data.total === 1 ? '' : 's');
    renderTags(); renderCards();
    $('#problems').replaceChildren(...data.problems.map(p => el('div', { textContent: 'Skipped ' + p.file + ': ' + p.error })));
  } catch (e) { toast(e.message, true); }
}
function renderTags() {
  $('#tagBar').replaceChildren(...data.tags.map(t => el('button', { className: 'chip' + (t === tag ? ' on' : ''), textContent: t, onclick: () => { tag = tag === t ? '' : t; renderTags(); renderCards(); } })));
}
function matches(c) {
  const q = $('#q').value.trim().toLowerCase();
  if (tag && !c.tags.includes(tag)) return false;
  return !q || [c.name, c.id, c.author, c.description, ...c.tags, ...c.contents.mods].join(' ').toLowerCase().includes(q);
}
function renderCards() {
  if (!data) return;
  const list = data.packages.filter(matches);
  $('#cards').replaceChildren(...(list.length ? list.map(card) : [window.Forge && Forge.empty ? Forge.empty({ icon: 'folder', title: data.packages.length ? 'No packages match' : 'No packages yet', text: data.packages.length ? 'Try a different search or clear the tag filter.' : 'Drop a .forgemod file above, or put one in ' + data.folders.user + '.' }) : el('div', { className: 'note', textContent: 'No packages match.' })]));
}
function card(c) {
  const bi = c.builds[build], v = bi.verdict;
  const kinds = c.contents.kinds.length ? ' · ' + c.contents.kinds.join(', ') : '';
  const act = [];
  if (c.installable) {
    if (!bi.installed) act.push(el('button', { className: 'primary', textContent: 'Install', onclick: () => doInstall(c, 'Installed ') }));
    else if (bi.updateAvailable) act.push(el('button', { className: 'primary', textContent: 'Update to ' + c.version, onclick: () => doInstall(c, 'Updated ') }));
  }
  if (bi.installed) act.push(el('button', { textContent: 'Uninstall', onclick: () => doUninstall(c) }));
  return el('div', { className: 'card' },
    el('h3', {}, c.name, el('small', { textContent: 'v' + (c.version || '?') + (bi.installed ? ' · installed ' + bi.installedVersion : '') })),
    el('div', { className: 'by', textContent: (c.author ? 'by ' + c.author + ' · ' : '') + c.id + ' · ' + (c.source === 'listed' ? 'listed only' : c.source) + (c.size ? ' · ' + fmtSize(c.size) : '') }),
    el('div', { className: 'desc', textContent: c.description || '(no description)' }),
    el('div', { className: 'row2' }, ...c.tags.map(t => el('span', { className: 'ui-badge', textContent: t }))),
    el('div', { className: 'contents', textContent: c.contents.mods.length + ' mod' + (c.contents.mods.length === 1 ? '' : 's') + ': ' + c.contents.mods.join(', ') + kinds }),
    el('div', { className: 'row2' }, el('span', { className: 'v ' + v.state, textContent: build + '-bit: ' + (v.state === 'ok' ? 'compatible' : v.state === 'warn' ? 'check notes' : 'problems') }),
      bi.updateAvailable ? el('span', { className: 'v warn', textContent: 'update available' }) : null,
      c.checksum === 'mismatch' ? el('span', { className: 'v bad', textContent: 'checksum differs from index' }) : null),
    v.reasons.length ? el('ul', { className: 'reasons' }, ...v.reasons.map(r => el('li', { textContent: r }))) : null,
    c.url ? el('div', { className: 'note', textContent: 'Download by hand: ' + c.url }) : null,
    el('div', { className: 'row2' }, ...act));
}
async function doInstall(c, word) {
  try {
    const r = await withConsent('/api/workshop/install', { id: c.id, build });
    if (r) { toast(word + c.name + ' (' + r.installed.join(', ') + ') on the ' + build + '-bit game.'); await loadPackages(); }
  } catch (e) { toast(e.message, true); }
}
async function doUninstall(c) {
  if (!await ask('Uninstall ' + c.name + '?', ['Its mods are moved to mods-removed, not deleted.'], 'Uninstall')) return;
  try { const r = await withConsent('/api/workshop/uninstall', { id: c.id, build }); if (r) { toast('Uninstalled ' + c.name); await loadPackages(); } }
  catch (e) { toast(e.message, true); }
}
async function doImport(body) {
  try {
    const r = await withConsent('/api/workshop/import', body);
    if (r) { toast('Added ' + r.imported + ' to the workshop folder'); $('#importPath').value = ''; await loadPackages(); }
  } catch (e) { toast(e.message, true); }
}
function readFile(file) {
  if (!/\.(forgemod|zip)$/i.test(file.name)) return toast('Choose a .forgemod file.', true);
  if (file.size > 3 * 1024 * 1024) return toast('That package is too big.', true);
  const fr = new FileReader();
  fr.onload = () => doImport({ data: String(fr.result).split(',')[1] || '', filename: file.name });
  fr.readAsDataURL(file);
}

// ---- compatibility ----
async function runCompat() {
  try {
    const r = await api('/api/workshop/compat?build=' + build);
    compatData = r.builds[build]; renderCompat();
  } catch (e) { toast(e.message, true); }
}
function renderCompat() {
  const r = compatData; if (!r) return;
  const s = r.summary;
  $('#status').textContent = s.errors + ' error' + (s.errors === 1 ? '' : 's') + ', ' + s.warnings + ' warning' + (s.warnings === 1 ? '' : 's');
  $('#compatSummary').textContent = `${build}-bit: ${s.errors} errors, ${s.warnings} warnings, ${s.infos} notes · ${r.mods.length} mods`;
  const list = r.findings.filter(f => f.severity !== 'info' || $('#showInfo').checked);
  $('#findings').replaceChildren(...(list.length ? list.map(f => el('div', { className: 'sev ' + f.severity },
    el('b', { textContent: f.severity.toUpperCase() + ' · ' + f.title }),
    f.detail ? el('div', { className: 'd', textContent: f.detail }) : null,
    f.fix ? el('div', { className: 'f', textContent: 'Fix: ' + f.fix }) : null,
    f.mods.length ? el('div', { className: 'm', textContent: f.mods.join(' · ') }) : null))
    : [el('div', { className: 'note', textContent: 'Nothing found. (Static checks only: the game log is the final word.)' })]));
  const head = ['#', 'Mod', 'On', 'Hooks', 'Commands', 'Globals / fields', 'Needs', 'Stores'];
  $('#overview').replaceChildren(el('table', { className: 'ov' },
    el('tr', {}, ...head.map(h => el('th', { textContent: h }))),
    ...r.mods.slice().sort((a, b) => (a.loadOrder || 999) - (b.loadOrder || 999) || a.name.localeCompare(b.name)).map(m => el('tr', {},
      el('td', { textContent: m.loadOrder || '–' }), el('td', { textContent: m.name }), el('td', { textContent: m.enabled ? 'yes' : 'off' }),
      el('td', { textContent: m.hooks.map(h => (h.kind === 'after' ? 'after ' : '') + h.target).join(', ') + (m.ticks ? ' +' + m.ticks + ' tick' : '') }),
      el('td', { textContent: m.commands.join(', ') }), el('td', { textContent: [...m.globals.map(g => g.name), ...m.fields].join(', ') }),
      el('td', { textContent: m.uses.join(', ') }), el('td', { textContent: m.stores.join(', ') })))));
}

// ---- safe mode ----
async function loadSafe() {
  try {
    const s = await api('/api/workshop/safe');
    $('#safeBoxes').replaceChildren(...['32', '64'].map(b => safeBox(s.builds[b])));
  } catch (e) { toast(e.message, true); }
}
function safeBox(x) {
  const act = async (path, body, msg) => { try { const r = await api(path, { build: x.build, ...body }); toast(msg(r)); await loadSafe(); } catch (e) { toast(e.message, true); } };
  return el('div', { className: 'safe' },
    el('h3', { textContent: x.build + '-bit game' + (x.safeMode ? ' — SAFE MODE IS ON' : '') }),
    el('div', { textContent: `${x.mods} mod file(s), ${x.enabledMods} switched on.` + (x.loaderInstalled ? '' : ' The loader is not installed in this build.') }),
    x.loaderInstalled && x.loaderKnowsSafeMode === false ? el('div', { className: 'note', textContent: 'This loader build does not mention SafeMode yet, so the switch is saved but ignored until the loader is updated.' }) : null,
    x.saved ? el('div', { className: 'note', textContent: `Saved set from ${new Date(x.saved.at).toLocaleString()}: ${x.saved.wasEnabled} of ${x.saved.count} mods were on.` }) : null,
    x.error ? el('div', { className: 'note', textContent: x.error }) : null,
    el('div', { className: 'row2' },
      el('button', { className: x.safeMode ? '' : 'primary', textContent: x.safeMode ? 'Turn safe mode off' : 'Turn safe mode on', onclick: () => act('/api/workshop/safe/set', { enabled: !x.safeMode }, r => 'Safe mode ' + (r.safeMode ? 'on' : 'off') + ' (' + x.build + '-bit). Applies at the next game start or forge reload.') }),
      el('button', { textContent: 'Disable all mods', disabled: !x.mods, onclick: async () => { if (await ask('Disable all ' + x.build + '-bit mods?', ['Every mod is switched off in forge.ini. Which ones were on is remembered so you can restore them.'], 'Disable all')) act('/api/workshop/safe/disable-all', {}, r => r.disabled.length + ' mods switched off'); } }),
      el('button', { textContent: 'Restore previous set', disabled: !x.saved, onclick: () => act('/api/workshop/safe/restore', {}, r => r.restored.length + ' mods restored') })));
}

// ---- settings ----
async function loadSettings() {
  try {
    if (!data) data = await api('/api/workshop');
    $('#indexUrl').value = data.settings.indexUrl; $('#fetchOn').checked = data.settings.fetchEnabled;
    $('#folders').textContent = 'Package folders: ' + data.folders.bundled + '  ·  ' + data.folders.user;
  } catch (e) { toast(e.message, true); }
}

// ---- wiring ----
for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => showTab(b.dataset.tab);
for (const b of document.querySelectorAll('#buildSwitch button')) b.onclick = () => setBuild(b.dataset.build);
$('#q').oninput = renderCards;
$('#showInfo').onchange = renderCompat;
$('#runCompat').onclick = runCompat;
$('#importBtn').onclick = () => { const p = $('#importPath').value.trim(); if (p) doImport({ path: p }); else toast('Type or paste a file path first.', true); };
$('#importPath').onkeydown = e => { if (e.key === 'Enter') $('#importBtn').click(); };
$('#pickBtn').onclick = () => $('#pickFile').click();
$('#pickFile').onchange = e => { if (e.target.files[0]) readFile(e.target.files[0]); e.target.value = ''; };
for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, e => { e.preventDefault(); $('#drop').classList.add('over'); });
for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, e => { e.preventDefault(); $('#drop').classList.remove('over'); });
document.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) { showTab('packages'); readFile(f); } });
$('#saveSettings').onclick = async () => { try { await api('/api/workshop/settings', { indexUrl: $('#indexUrl').value.trim(), fetchEnabled: $('#fetchOn').checked }); data = null; toast('Saved'); await loadSettings(); } catch (e) { toast(e.message, true); } };
$('#refreshRemote').onclick = async () => { try { const r = await api('/api/workshop/refresh-remote', {}); data = null; toast(r.entries + ' entries read from the index'); } catch (e) { toast(e.message, true); } };
$('#genIndex').onclick = async () => { try { const r = await api('/api/workshop/index/generate', {}); toast('Wrote ' + r.packages + ' package(s) to packages\\index.json'); } catch (e) { toast(e.message, true); } };
setBuild(build);
showTab('packages');

// "/" jumps to the search box (like Settings); listed under the ? shortcut help
(() => {
  const target = () => document.querySelector('#q');
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || '')) || e.target.isContentEditable) return;
    const t = target(); if (t) { e.preventDefault(); t.focus(); t.select && t.select(); }
  });
  const reg = () => window.Forge && Forge.registerShortcut && Forge.registerShortcut({ keys: ['/'], label: 'Search packages', group: 'This page' });
  if (window.Forge && Forge.ready) Forge.ready(reg); else addEventListener('load', () => window.Forge && Forge.ready && Forge.ready(reg));
})();
