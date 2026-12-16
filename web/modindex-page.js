'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const UI_KEY = 'forgeModIndexUI';
const ui = Object.assign({ tab: 'index', q: '' }, (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; } })());
const saveUI = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* storage off */ } };
let data = null, form = null, upd = null;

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
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
function ask(title, lines, yes) {
  const d = $('#ask');
  return new Promise(resolve => {
    const done = v => { d.close(); resolve(v); };
    d.replaceChildren(el('h3', { textContent: title }), ...lines.map(l => el('p', { textContent: l })),
      el('div', { className: 'presets' }, el('button', { textContent: 'Cancel', onclick: () => done(false) }), el('button', { className: 'primary', textContent: yes, onclick: () => done(true) })));
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

const TABS = ['index', 'site', 'update', 'online'];
function showTab(t) {
  ui.tab = TABS.includes(t) ? t : 'index'; saveUI();
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === ui.tab);
  for (const s of TABS) $('#tab-' + s).hidden = s !== ui.tab;
  guard(async () => {
    if (ui.tab === 'index') await loadIndex();
    else if (ui.tab === 'update') await loadUpdate();
    else await loadForm();
  })();
}

// ---------------------------------------------------------------- packages
async function loadIndex() {
  data = await api('/api/modindex');
  const s = data.settings;
  $('#status').textContent = 'Tool ' + (data.version || '?') + (s.fetchEnabled || s.updateEnabled ? ' · online features on' : ' · offline');
  $('#status').className = 'pill' + (s.fetchEnabled || s.updateEnabled ? ' dirty' : '');
  $('#offBanner').className = 'banner' + (s.fetchEnabled ? '' : ' off');
  $('#offBanner').textContent = s.fetchEnabled ? 'Remote index fetching is ON: the Refresh button downloads one small index.json from ' + (s.indexUrl || '(no address set)') + '. Package files are never downloaded.' : 'Offline: this page reads only files on this computer. Nothing is downloaded unless you switch it on in Online settings and press a button.';
  $('#refreshRemote').disabled = !s.fetchEnabled || !s.indexUrl;
  $('#refreshRemote').title = s.fetchEnabled ? (s.indexUrl ? 'Downloads one small index.json from ' + s.indexUrl : 'Set the address in Online settings first') : 'Switched off in Online settings';
  $('#q').value = ui.q;
  renderCards();
}
function card(p, local) {
  const kids = [el('h3', {}, p.name, el('small', { textContent: p.version }))];
  kids.push(el('div', { className: 'by', textContent: [p.author && 'by ' + p.author, p.id, local ? (p.mods.length + ' mod' + (p.mods.length === 1 ? '' : 's')) : '', local && p.builds && p.builds.length ? p.builds.join(' / ') + '-bit' : ''].filter(Boolean).join(' · ') }));
  if (p.description) kids.push(el('div', { textContent: p.description }));
  if (p.tags && p.tags.length) kids.push(el('div', {}, ...p.tags.map(t => el('span', { className: 'tag', textContent: t }))));
  if (local && p.depends && p.depends.length) kids.push(el('div', { className: 'note', textContent: 'Needs: ' + p.depends.join(', ') }));
  if (p.sha256) kids.push(el('div', { className: 'hash', textContent: 'sha256 ' + p.sha256 }));
  if (local) {
    kids.push(el('div', { className: 'note', textContent: p.file + ' · ' + fmtSize(p.size) }));
    kids.push(el('details', { className: 'mods' }, el('summary', { textContent: 'Mods inside' }), el('table', {}, ...p.mods.map(m => el('tr', {}, el('td', {}, el('b', { textContent: m.name })), el('td', { textContent: m.description || '' }), el('td', { textContent: m.commands.length ? m.commands.join(', ') : '' }))))));
  } else if (p.url || p.homepage) {
    kids.push(el('div', { className: 'note', textContent: (p.url ? 'Download: ' + p.url : '') + (p.homepage ? ' Homepage: ' + p.homepage : '') + ' (copy the address; open it yourself)' }));
  }
  return el('div', { className: 'card' }, ...kids);
}
function renderCards() {
  const t = ui.q.trim().toLowerCase();
  const hit = p => !t || [p.name, p.id, p.author, p.description, ...(p.tags || []), ...(p.mods || []).map(m => m.name || m)].join(' ').toLowerCase().includes(t);
  const list = data.packages.filter(hit);
  $('#count').textContent = `${list.length} of ${data.packages.length} packages · ${data.docs.length} documentation pages`;
  $('#cards').replaceChildren(...(list.length ? list.map(p => card(p, true)) : [window.Forge && Forge.empty ? Forge.empty({ icon: 'folder', title: data.packages.length ? 'No packages match' : 'No packages indexed yet', text: data.packages.length ? 'Try a different search.' : 'Packages in the workshop folder appear here. Add a .forgemod file on the Workshop page.', actions: data.packages.length ? [] : [{ label: 'Open Workshop', href: 'workshop.html', primary: true }] }) : el('div', { className: 'note', textContent: 'No packages.' })]));
  $('#problems').textContent = data.problems.length ? 'Skipped: ' + data.problems.map(p => p.file + ' (' + p.error + ')').join('; ') : '';
  const r = data.remote;
  $('#remoteTitle').hidden = !r; $('#remote').replaceChildren();
  if (r) { $('#remoteTitle').textContent = `Remote index (cached ${r.fetchedAt ? new Date(r.fetchedAt).toLocaleString() : ''}, ${r.entries.length} entries)`; $('#remote').replaceChildren(...r.entries.filter(hit).map(p => card(p, false))); }
}

// ---------------------------------------------------------------- settings form (shared by Static site and Online settings)
async function loadForm() {
  const r = await api('/api/modindex/settings');
  form = { fields: r.fields, defaults: r.defaults, saved: { ...r.values }, cur: { ...r.values }, bad: {} };
  renderForms();
}
function renderForms() {
  const mk = groups => groups.map(g => el('div', { className: 'panel' }, el('h3', { textContent: g }), ...form.fields.filter(f => f.group === g).map(fieldRow)));
  $('#siteForm').replaceChildren(...form.fields.filter(f => f.group === 'Static index site').map(fieldRow));
  $('#onForm').replaceChildren(...mk(['Online mod index', 'Tool updates']));
  const s = form.cur;
  const on = form.saved.fetchEnabled || form.saved.updateEnabled;
  $('#onBanner').className = 'banner' + (on ? '' : ' off');
  $('#onBanner').textContent = on ? 'Some online features are ON (saved). They only run when you press their button; nothing runs in the background.' : 'Everything online is OFF. Nothing on this page contacts the internet.';
  dirty();
}
function fieldRow(f) {
  const cur = form.cur[f.key];
  let input;
  if (f.type === 'bool') input = el('input', { type: 'checkbox', checked: cur, id: 'f-' + f.key });
  else if (f.type === 'int') input = el('input', { type: 'number', min: f.min, max: f.max, step: 1, value: cur, id: 'f-' + f.key });
  else input = el('input', { type: 'text', value: cur, maxLength: f.type === 'text' ? f.max : 400, spellcheck: false, autocomplete: 'off', id: 'f-' + f.key, placeholder: f.type === 'url' ? 'https://…' : '' });
  const row = el('div', { className: 'fld' });
  const err = el('div', { className: 'err', hidden: true });
  const reset = el('button', { className: 'rs', textContent: '↺', title: 'Reset to the default (' + (f.def === '' ? 'empty' : String(f.def)) + ')', onclick: () => { form.cur[f.key] = f.def; renderForms(); } });
  const sync = () => {
    let v = f.type === 'bool' ? input.checked : input.value, msg = '';
    if (f.type === 'int') { v = v === '' ? NaN : Number(v); if (!Number.isInteger(v) || v < f.min || v > f.max) msg = `Whole number from ${f.min} to ${f.max}.`; }
    else if (f.type === 'url') { v = v.trim(); if (v && !/^https:\/\/[^\s"'<>]{1,400}$/i.test(v)) msg = 'Must start with https:// and contain no spaces.'; }
    else if (f.type === 'text') { v = v.trim(); if (!v) msg = 'Cannot be empty.'; }
    err.hidden = !msg; err.textContent = msg; row.classList.toggle('bad', !!msg); form.bad[f.key] = !!msg;
    if (!msg) form.cur[f.key] = v;
    row.classList.toggle('changed', !msg && form.cur[f.key] !== f.def);
    dirty();
  };
  input.addEventListener(f.type === 'bool' ? 'change' : 'input', sync);
  row.append(el('label', { htmlFor: input.id }, f.label, el('small', { textContent: f.help })), input, reset, err);
  row.classList.toggle('changed', cur !== f.def);
  return row;
}
const changedKeys = () => form.fields.filter(f => form.cur[f.key] !== form.saved[f.key]).map(f => f.key);
function dirty() {
  const n = changedKeys().length, bad = Object.values(form.bad).some(Boolean);
  const msg = bad ? 'Fix the highlighted values first.' : n ? n + ' unsaved change' + (n === 1 ? '' : 's') : 'Saved.';
  $('#sInfo').textContent = msg; $('#sSave').disabled = bad || !n;
  $('#siteInfo').textContent = $('#siteInfo').dataset.result || (n ? 'Unsaved changes here are saved when you press Generate site.' : '');
}
async function saveForm() {
  const values = Object.fromEntries(changedKeys().map(k => [k, form.cur[k]]));
  const r = await api('/api/modindex/settings', { values });
  form.saved = { ...r.values }; form.cur = { ...r.values }; renderForms(); toast('Settings saved.');
}

// ---------------------------------------------------------------- static site
async function generate() {
  if (changedKeys().length) await saveForm();
  const r = await api('/api/modindex/generate', {});
  $('#siteInfo').dataset.result = `Wrote ${r.files} files for ${r.packages} package(s) to ${r.out}` + (r.problems.length ? ` (${r.problems.length} skipped)` : '');
  $('#siteInfo').textContent = $('#siteInfo').dataset.result; toast('Site generated.');
}

// ---------------------------------------------------------------- updates
async function loadUpdate() {
  upd = await api('/api/modindex/update');
  const s = upd.settings;
  $('#curVer').textContent = upd.version || 'unknown';
  $('#updFolder').textContent = upd.folder;
  $('#updBanner').className = 'banner' + (s.updateEnabled ? '' : ' off');
  $('#updBanner').textContent = s.updateEnabled ? 'Update checks are ON. "Check now" asks ' + (s.releasesUrl || '(no address set)') + ' for the newest release. Nothing is installed automatically.' : 'Update checks are OFF (the default). Turn them on in Online settings if you want a Check now button that works.';
  $('#checkNow').disabled = !s.updateEnabled || !s.releasesUrl;
  $('#checkNow').title = !s.updateEnabled ? 'Switched off in Online settings' : !s.releasesUrl ? 'Set the releases address in Online settings' : 'Asks the releases address once';
  renderRelease(); renderDownloads();
}
function renderRelease() {
  const last = upd.last, box = $('#release');
  if (!last) { box.replaceChildren(el('p', { className: 'note', textContent: 'No check yet.' })); $('#checkInfo').textContent = upd.settings.releasesUrl ? '' : (upd.hint ? 'Hint: ' + upd.hint : ''); return; }
  const r = last.release;
  $('#checkInfo').textContent = 'Last checked ' + new Date(last.checkedAt).toLocaleString();
  const head = last.newer === true ? el('span', { className: 'tag warn', textContent: 'Newer version available' }) : last.newer === false ? el('span', { className: 'tag ok', textContent: 'You are up to date' }) : el('span', { className: 'tag', textContent: 'Could not compare versions' });
  box.replaceChildren(
    el('div', {}, head, ' ', el('b', { textContent: r.name || r.tag }), ' ', el('span', { className: 'note', textContent: `version ${r.version}${r.prerelease ? ' (pre-release)' : ''}${r.published ? ', ' + r.published.slice(0, 10) : ''}` })),
    r.url ? el('div', { className: 'note', textContent: 'Release page (open it yourself): ' + r.url }) : null,
    r.notes ? el('div', { className: 'notes', textContent: r.notes }) : null,
    el('h4', { textContent: 'Files in this release', style: 'margin:10px 0 4px' }),
    r.assets.length ? el('table', { className: 'dl' }, ...r.assets.map(a => el('tr', {}, el('td', { textContent: a.name }), el('td', { textContent: fmtSize(a.size) }), el('td', { textContent: a.digest ? 'sha256 published by the server' : 'sha256 from a checksum file or notes, if the release has one' }),
      el('td', {}, el('button', { textContent: 'Download and verify', onclick: guard(() => download(a)) }))))) : el('p', { className: 'note', textContent: 'The release lists no downloadable files.' }));
}
async function download(a) {
  if (!await ask('Download this file?', [`${a.name} (${fmtSize(a.size)}) will be downloaded from the release server and saved in the updates folder.`, 'Its sha256 is checked against the published value. It is not installed or run.'], 'Download')) return;
  toast('Downloading…');
  const r = await api('/api/modindex/update/download', { name: a.name });
  toast(r.message, r.status !== 'verified'); await loadUpdate();
}
function renderDownloads() {
  const rows = upd.downloads;
  $('#dlRows').replaceChildren(...(rows.length ? rows.map(d => {
    const ok = d.status === 'verified', bad = d.status === 'mismatch';
    const typed = el('input', { type: 'text', placeholder: 'paste expected sha256', style: 'width:200px;margin-right:6px', spellcheck: false });
    return el('tr', {}, el('td', {}, d.name, el('div', { className: 'note', textContent: fmtSize(d.size) + (d.version ? ' · version ' + d.version : '') })),
      el('td', {}, el('span', { className: 'tag ' + (ok ? 'ok' : bad ? 'bad' : 'warn'), textContent: ok ? 'verified' : bad ? 'MISMATCH' : 'not verified' })),
      el('td', { className: 'hash', textContent: d.sha256 || '' }),
      el('td', {}, typed, el('button', { textContent: 'Check', title: 'Compare the file with a hash you paste', onclick: guard(async () => { const r = await api('/api/modindex/update/verify', { name: d.name, sha256: typed.value }); toast(r.match === null ? 'No expected hash to compare with.' : r.match ? 'Matches.' : 'Does NOT match.', r.match !== true); await loadUpdate(); }) }),
        ' ', el('button', { className: 'ghost', textContent: 'Remove', onclick: guard(async () => { if (!await ask('Remove this download?', [d.name + ' will be deleted from the updates folder.'], 'Remove')) return; await api('/api/modindex/update/forget', { name: d.name }); await loadUpdate(); }) })));
  }) : [el('tr', {}, el('td', { colSpan: 4, className: 'note', textContent: 'Nothing downloaded.' }))]));
}

// ---------------------------------------------------------------- wiring
$('#tabs').onclick = e => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); };
$('#q').addEventListener('input', () => { ui.q = $('#q').value; saveUI(); if (data) renderCards(); });
$('#refreshRemote').onclick = guard(async () => { const r = await api('/api/modindex/refresh-remote', {}); toast(`Fetched ${r.count} entries` + (r.skipped ? ` (${r.skipped} invalid skipped)` : '')); await loadIndex(); });
$('#generate').onclick = guard(generate);
$('#checkNow').onclick = guard(async () => { await api('/api/modindex/update/check', {}); await loadUpdate(); const l = upd.last; toast(l.newer ? 'Version ' + l.release.version + ' is available.' : 'You are up to date.'); });
$('#sSave').onclick = guard(saveForm);
$('#sReset').onclick = guard(async () => {
  if (!await ask('Reset all settings?', ['Every option on this page, including the online switches, goes back to its default (off).'], 'Reset')) return;
  const r = await api('/api/modindex/settings', { reset: true }); form.saved = { ...r.values }; form.cur = { ...r.values }; form.bad = {}; renderForms(); toast('Defaults restored.');
});
window.addEventListener('beforeunload', e => { if (form && changedKeys().length) e.preventDefault(); });
showTab(ui.tab);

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
