'use strict';
const $ = s => document.querySelector(s);
const T = (k, d, v) => Forge.t(k, d, v);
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
      el('div', { className: 'presets' }, el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => done(false) }),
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
      if (!await ask(T('ui.sure', 'Are you sure?'), [e.message], T('workshop.rt.continue_anyway', 'Continue anyway'), e.data.issues)) return null;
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
    $('#status').textContent = T('workshop.rt.n_packages', '{n, plural, one {# package} other {# packages}}', { n: data.total });
    renderTags(); renderCards();
    $('#problems').replaceChildren(...data.problems.map(p => el('div', { textContent: T('workshop.rt.skipped', 'Skipped {file}: {error}', { file: p.file, error: p.error }) })));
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
  $('#cards').replaceChildren(...(list.length ? list.map(card) : [window.Forge && Forge.empty ? Forge.empty({ icon: 'folder', title: data.packages.length ? T('workshop.rt.no_match', 'No packages match') : T('workshop.rt.no_packages', 'No packages yet'), text: data.packages.length ? T('workshop.rt.try_other', 'Try a different search or clear the tag filter.') : T('workshop.rt.drop_text', 'Drop a .forgemod file above, or put one in {folder}.', { folder: data.folders.user }) }) : el('div', { className: 'note', textContent: T('workshop.rt.no_match_dot', 'No packages match.') })]));
}
function card(c) {
  const bi = c.builds[build], v = bi.verdict;
  const kinds = c.contents.kinds.length ? ' · ' + c.contents.kinds.join(', ') : '';
  const act = [];
  if (c.installable) {
    if (!bi.installed) act.push(el('button', { className: 'primary', textContent: T('workshop.rt.install', 'Install'), onclick: () => doInstall(c, false) }));
    else if (bi.updateAvailable) act.push(el('button', { className: 'primary', textContent: T('workshop.rt.update_to', 'Update to {version}', { version: c.version }), onclick: () => doInstall(c, true) }));
  }
  if (bi.installed) act.push(el('button', { textContent: T('workshop.rt.uninstall', 'Uninstall'), onclick: () => doUninstall(c) }));
  return el('div', { className: 'card' },
    el('h3', {}, c.name, el('small', { textContent: 'v' + (c.version || '?') + (bi.installed ? ' · ' + T('workshop.rt.installed_ver', 'installed {version}', { version: bi.installedVersion }) : '') })),
    el('div', { className: 'by', textContent: (c.author ? T('workshop.rt.by', 'by {author}', { author: c.author }) + ' · ' : '') + c.id + ' · ' + (c.source === 'listed' ? T('workshop.rt.listed_only', 'listed only') : c.source) + (c.size ? ' · ' + fmtSize(c.size) : '') }),
    el('div', { className: 'desc', textContent: c.description || T('workshop.rt.no_desc', '(no description)') }),
    el('div', { className: 'row2' }, ...c.tags.map(t => el('span', { className: 'ui-badge', textContent: t }))),
    el('div', { className: 'contents', textContent: T('workshop.rt.n_mods', '{n, plural, one {# mod} other {# mods}}', { n: c.contents.mods.length }) + ': ' + c.contents.mods.join(', ') + kinds }),
    el('div', { className: 'row2' }, el('span', { className: 'v ' + v.state, textContent: T('workshop.rt.bit_state', '{build}-bit: {state}', { build, state: v.state === 'ok' ? T('workshop.rt.compatible', 'compatible') : v.state === 'warn' ? T('workshop.rt.check_notes', 'check notes') : T('workshop.rt.problems', 'problems') }) }),
      bi.updateAvailable ? el('span', { className: 'v warn', textContent: T('workshop.rt.update_available', 'update available') }) : null,
      c.checksum === 'mismatch' ? el('span', { className: 'v bad', textContent: T('workshop.rt.checksum', 'checksum differs from index') }) : null),
    v.reasons.length ? el('ul', { className: 'reasons' }, ...v.reasons.map(r => el('li', { textContent: r }))) : null,
    c.url ? el('div', { className: 'note', textContent: T('workshop.rt.download_by_hand', 'Download by hand: {url}', { url: c.url }) }) : null,
    el('div', { className: 'row2' }, ...act));
}
async function doInstall(c, update) {
  try {
    const r = await withConsent('/api/workshop/install', { id: c.id, build });
    if (r) { { const a = { name: c.name, mods: r.installed.join(', '), build }; toast(update ? T('workshop.rt.updated', 'Updated {name} ({mods}) on the {build}-bit game.', a) : T('workshop.rt.installed', 'Installed {name} ({mods}) on the {build}-bit game.', a)); } await loadPackages(); }
  } catch (e) { toast(e.message, true); }
}
async function doUninstall(c) {
  if (!await ask(T('workshop.rt.uninstall_title', 'Uninstall {name}?', { name: c.name }), [T('workshop.rt.uninstall_msg', 'Its mods are moved to mods-removed, not deleted.')], T('workshop.rt.uninstall', 'Uninstall'))) return;
  try { const r = await withConsent('/api/workshop/uninstall', { id: c.id, build }); if (r) { toast(T('workshop.rt.uninstalled', 'Uninstalled {name}', { name: c.name })); await loadPackages(); } }
  catch (e) { toast(e.message, true); }
}
async function doImport(body) {
  try {
    const r = await withConsent('/api/workshop/import', body);
    if (r) { toast(T('workshop.rt.added', 'Added {name} to the workshop folder', { name: r.imported })); $('#importPath').value = ''; await loadPackages(); }
  } catch (e) { toast(e.message, true); }
}
function readFile(file) {
  if (!/\.(forgemod|zip)$/i.test(file.name)) return toast(T('workshop.rt.choose_file', 'Choose a .forgemod file.'), true);
  if (file.size > 3 * 1024 * 1024) return toast(T('workshop.rt.too_big', 'That package is too big.'), true);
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
  $('#status').textContent = T('workshop.rt.status_compat', '{e, plural, one {# error} other {# errors}}, {w, plural, one {# warning} other {# warnings}}', { e: s.errors, w: s.warnings });
  $('#compatSummary').textContent = T('workshop.rt.compat_summary', '{build}-bit: {e} errors, {w} warnings, {i} notes · {m} mods', { build, e: s.errors, w: s.warnings, i: s.infos, m: r.mods.length });
  const list = r.findings.filter(f => f.severity !== 'info' || $('#showInfo').checked);
  $('#findings').replaceChildren(...(list.length ? list.map(f => el('div', { className: 'sev ' + f.severity },
    el('b', { textContent: f.severity.toUpperCase() + ' · ' + f.title }),
    f.detail ? el('div', { className: 'd', textContent: f.detail }) : null,
    f.fix ? el('div', { className: 'f', textContent: T('workshop.rt.fix', 'Fix: {text}', { text: f.fix }) }) : null,
    f.mods.length ? el('div', { className: 'm', textContent: f.mods.join(' · ') }) : null))
    : [el('div', { className: 'note', textContent: T('workshop.rt.nothing_found', 'Nothing found. (Static checks only: the game log is the final word.)') })]));
  const head = ['#', T('workshop.rt.th_mod', 'Mod'), T('workshop.rt.th_on', 'On'), T('workshop.rt.th_hooks', 'Hooks'), T('workshop.rt.th_commands', 'Commands'), T('workshop.rt.th_globals', 'Globals / fields'), T('workshop.rt.th_needs', 'Needs'), T('workshop.rt.th_stores', 'Stores')];
  $('#overview').replaceChildren(el('table', { className: 'ov' },
    el('tr', {}, ...head.map(h => el('th', { textContent: h }))),
    ...r.mods.slice().sort((a, b) => (a.loadOrder || 999) - (b.loadOrder || 999) || a.name.localeCompare(b.name)).map(m => el('tr', {},
      el('td', { textContent: m.loadOrder || '–' }), el('td', { textContent: m.name }), el('td', { textContent: m.enabled ? T('workshop.rt.yes', 'yes') : T('workshop.rt.off', 'off') }),
      el('td', { textContent: m.hooks.map(h => (h.kind === 'after' ? T('workshop.rt.after', 'after') + ' ' : '') + h.target).join(', ') + (m.ticks ? ' ' + T('workshop.rt.ticks', '+{n} tick', { n: m.ticks }) : '') }),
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
    el('h3', { textContent: T('workshop.rt.bit_game', '{build}-bit game', { build: x.build }) + (x.safeMode ? ' — ' + T('workshop.rt.safe_on', 'SAFE MODE IS ON') : '') }),
    el('div', { textContent: T('workshop.rt.mod_files', '{n, plural, one {# mod file} other {# mod files}}, {on} switched on.', { n: x.mods, on: x.enabledMods }) + (x.loaderInstalled ? '' : ' ' + T('workshop.rt.no_loader', 'The loader is not installed in this build.')) }),
    x.loaderInstalled && x.loaderKnowsSafeMode === false ? el('div', { className: 'note', textContent: T('workshop.rt.no_safemode', 'This loader build does not mention SafeMode yet, so the switch is saved but ignored until the loader is updated.') }) : null,
    x.saved ? el('div', { className: 'note', textContent: T('workshop.rt.saved_set', 'Saved set from {when}: {on} of {n} mods were on.', { when: new Date(x.saved.at).toLocaleString(), on: x.saved.wasEnabled, n: x.saved.count }) }) : null,
    x.error ? el('div', { className: 'note', textContent: x.error }) : null,
    el('div', { className: 'row2' },
      el('button', { className: x.safeMode ? '' : 'primary', textContent: x.safeMode ? T('workshop.rt.safe_off_btn', 'Turn safe mode off') : T('workshop.rt.safe_on_btn', 'Turn safe mode on'), onclick: () => act('/api/workshop/safe/set', { enabled: !x.safeMode }, r => r.safeMode ? T('workshop.rt.safe_now_on', 'Safe mode on ({build}-bit). Applies at the next game start or forge reload.', { build: x.build }) : T('workshop.rt.safe_now_off', 'Safe mode off ({build}-bit). Applies at the next game start or forge reload.', { build: x.build })) }),
      el('button', { textContent: T('workshop.rt.disable_all', 'Disable all mods'), disabled: !x.mods, onclick: async () => { if (await ask(T('workshop.rt.disable_title', 'Disable all {build}-bit mods?', { build: x.build }), [T('workshop.rt.disable_msg', 'Every mod is switched off in forge.ini. Which ones were on is remembered so you can restore them.')], T('workshop.rt.disable_label', 'Disable all'))) act('/api/workshop/safe/disable-all', {}, r => T('workshop.rt.n_off', '{n, plural, one {# mod} other {# mods}} switched off', { n: r.disabled.length })); } }),
      el('button', { textContent: T('workshop.rt.restore_set', 'Restore previous set'), disabled: !x.saved, onclick: () => act('/api/workshop/safe/restore', {}, r => T('workshop.rt.n_restored', '{n, plural, one {# mod} other {# mods}} restored', { n: r.restored.length })) })));
}

// ---- settings ----
async function loadSettings() {
  try {
    if (!data) data = await api('/api/workshop');
    $('#indexUrl').value = data.settings.indexUrl; $('#fetchOn').checked = data.settings.fetchEnabled;
    $('#folders').textContent = T('workshop.rt.folders', 'Package folders: {a}  ·  {b}', { a: data.folders.bundled, b: data.folders.user });
  } catch (e) { toast(e.message, true); }
}

// ---- wiring ----
for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => showTab(b.dataset.tab);
for (const b of document.querySelectorAll('#buildSwitch button')) b.onclick = () => setBuild(b.dataset.build);
$('#q').oninput = renderCards;
$('#showInfo').onchange = renderCompat;
$('#runCompat').onclick = runCompat;
$('#importBtn').onclick = () => { const p = $('#importPath').value.trim(); if (p) doImport({ path: p }); else toast(T('workshop.rt.type_path', 'Type or paste a file path first.'), true); };
$('#importPath').onkeydown = e => { if (e.key === 'Enter') $('#importBtn').click(); };
$('#pickBtn').onclick = () => $('#pickFile').click();
$('#pickFile').onchange = e => { if (e.target.files[0]) readFile(e.target.files[0]); e.target.value = ''; };
for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, e => { e.preventDefault(); $('#drop').classList.add('over'); });
for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, e => { e.preventDefault(); $('#drop').classList.remove('over'); });
document.addEventListener('drop', e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) { showTab('packages'); readFile(f); } });
$('#saveSettings').onclick = async () => { try { await api('/api/workshop/settings', { indexUrl: $('#indexUrl').value.trim(), fetchEnabled: $('#fetchOn').checked }); data = null; toast(T('workshop.rt.saved', 'Saved')); await loadSettings(); } catch (e) { toast(e.message, true); } };
$('#refreshRemote').onclick = async () => { try { const r = await api('/api/workshop/refresh-remote', {}); data = null; toast(T('workshop.rt.entries', '{n, plural, one {# entry} other {# entries}} read from the index', { n: r.entries })); } catch (e) { toast(e.message, true); } };
$('#genIndex').onclick = async () => { try { const r = await api('/api/workshop/index/generate', {}); toast(T('workshop.rt.wrote_index', '{n, plural, one {Wrote # package} other {Wrote # packages}} to packages\\index.json', { n: r.packages })); } catch (e) { toast(e.message, true); } };
setBuild(build);
showTab('packages');

// "/" jumps to the search box (like Settings); listed under the ? shortcut help
(() => {
  const target = () => document.querySelector('#q');
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || '')) || e.target.isContentEditable) return;
    const t = target(); if (t) { e.preventDefault(); t.focus(); t.select && t.select(); }
  });
  const reg = () => window.Forge && Forge.registerShortcut && Forge.registerShortcut({ keys: ['/'], label: T('workshop.rt.sc_search', 'Search packages'), group: T('ui.g.page', 'This page') });
  if (window.Forge && Forge.ready) Forge.ready(reg); else addEventListener('load', () => window.Forge && Forge.ready && Forge.ready(reg));
})();
