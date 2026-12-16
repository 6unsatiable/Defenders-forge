'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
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
      el('div', { className: 'presets' }, el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => done(false) }), el('button', { className: 'primary', textContent: yes, onclick: () => done(true) })));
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
  $('#status').textContent = (s.fetchEnabled || s.updateEnabled ? T('modindex.rt.tool_online', 'Tool {version} · online features on', { version: data.version || '?' }) : T('modindex.rt.tool_offline', 'Tool {version} · offline', { version: data.version || '?' }));
  $('#status').className = 'pill' + (s.fetchEnabled || s.updateEnabled ? ' dirty' : '');
  $('#offBanner').className = 'banner' + (s.fetchEnabled ? '' : ' off');
  $('#offBanner').textContent = s.fetchEnabled ? T('modindex.rt.remote_index_fetching_is', 'Remote index fetching is ON: the Refresh button downloads one small index.json from {url}. Package files are never downloaded.', { url: s.indexUrl || T('modindex.rt.no_address_set', '(no address set)') }) : T('modindex.offline_this_page_reads', 'Offline: this page reads only files on this computer. Nothing is downloaded unless you switch it on in Online settings and press a button.');
  $('#refreshRemote').disabled = !s.fetchEnabled || !s.indexUrl;
  $('#refreshRemote').title = s.fetchEnabled ? (s.indexUrl ? T('modindex.rt.downloads_one_small_index', 'Downloads one small index.json from {url}', { url: s.indexUrl }) : T('modindex.rt.set_the_address_in', 'Set the address in Online settings first')) : T('modindex.rt.switched_off_in_online', 'Switched off in Online settings');
  $('#q').value = ui.q;
  renderCards();
}
function card(p, local) {
  const kids = [el('h3', {}, p.name, el('small', { textContent: p.version }))];
  kids.push(el('div', { className: 'by', textContent: [p.author && T('modindex.rt.by_author', 'by {author}', { author: p.author }), p.id, local ? T('modindex.rt.n_mods', '{n, plural, one {# mod} other {# mods}}', { n: p.mods.length }) : '', local && p.builds && p.builds.length ? T('modindex.rt.builds_bit', '{builds}-bit', { builds: p.builds.join(' / ') }) : ''].filter(Boolean).join(' · ') }));
  if (p.description) kids.push(el('div', { textContent: p.description }));
  if (p.tags && p.tags.length) kids.push(el('div', {}, ...p.tags.map(t => el('span', { className: 'tag', textContent: t }))));
  if (local && p.depends && p.depends.length) kids.push(el('div', { className: 'note', textContent: T('modindex.rt.needs', 'Needs: {list}', { list: p.depends.join(', ') }) }));
  if (p.sha256) kids.push(el('div', { className: 'hash', textContent: 'sha256 ' + p.sha256 }));
  if (local) {
    kids.push(el('div', { className: 'note', textContent: p.file + ' · ' + fmtSize(p.size) }));
    kids.push(el('details', { className: 'mods' }, el('summary', { textContent: T('modindex.rt.mods_inside', 'Mods inside') }), el('table', {}, ...p.mods.map(m => el('tr', {}, el('td', {}, el('b', { textContent: m.name })), el('td', { textContent: m.description || '' }), el('td', { textContent: m.commands.length ? m.commands.join(', ') : '' }))))));
  } else if (p.url || p.homepage) {
    kids.push(el('div', { className: 'note', textContent: [p.url ? T('modindex.rt.download', 'Download: {url}', { url: p.url }) : '', p.homepage ? T('modindex.rt.homepage', 'Homepage: {url}', { url: p.homepage }) : '', T('modindex.rt.copy_the_address_open', '(copy the address; open it yourself)')].filter(Boolean).join(' ') }));
  }
  return el('div', { className: 'card' }, ...kids);
}
function renderCards() {
  const t = ui.q.trim().toLowerCase();
  const hit = p => !t || [p.name, p.id, p.author, p.description, ...(p.tags || []), ...(p.mods || []).map(m => m.name || m)].join(' ').toLowerCase().includes(t);
  const list = data.packages.filter(hit);
  $('#count').textContent = T('modindex.rt.length_of_v1_packages', '{length} of {v1} packages · {v2} documentation pages', { length: list.length, v1: data.packages.length, v2: data.docs.length });
  $('#cards').replaceChildren(...(list.length ? list.map(p => card(p, true)) : [window.Forge && Forge.empty ? Forge.empty({ icon: 'folder', title: data.packages.length ? T('workshop.rt.no_match', 'No packages match') : T('modindex.rt.no_packages_indexed_yet', 'No packages indexed yet'), text: data.packages.length ? T('modindex.rt.try_a_different_search', 'Try a different search.') : T('modindex.rt.packages_in_the_workshop', 'Packages in the workshop folder appear here. Add a .forgemod file on the Workshop page.'), actions: data.packages.length ? [] : [{ label: T('mods.rt.open_workshop', 'Open Workshop'), href: 'workshop.html', primary: true }] }) : el('div', { className: 'note', textContent: T('modindex.rt.no_packages', 'No packages.') })]));
  $('#problems').textContent = data.problems.length ? T('modindex.rt.skipped', 'Skipped: {list}', { list: data.problems.map(p => p.file + ' (' + p.error + ')').join('; ') }) : '';
  const r = data.remote;
  $('#remoteTitle').hidden = !r; $('#remote').replaceChildren();
  if (r) { $('#remoteTitle').textContent = T('modindex.rt.remote_index_cached_tolocalestring', 'Remote index (cached {when}, {n, plural, one {# entry} other {# entries}})', { when: r.fetchedAt ? new Date(r.fetchedAt).toLocaleString() : '', n: r.entries.length }); $('#remote').replaceChildren(...r.entries.filter(hit).map(p => card(p, false))); }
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
  $('#onForm').replaceChildren(...mk([T('modindex.rt.online_mod_index', 'Online mod index'), T('modindex.tool_updates', 'Tool updates')]));
  const s = form.cur;
  const on = form.saved.fetchEnabled || form.saved.updateEnabled;
  $('#onBanner').className = 'banner' + (on ? '' : ' off');
  $('#onBanner').textContent = on ? T('modindex.rt.some_online_features_are', 'Some online features are ON (saved). They only run when you press their button; nothing runs in the background.') : T('modindex.rt.everything_online_is_off', 'Everything online is OFF. Nothing on this page contacts the internet.');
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
  const reset = el('button', { className: 'rs', textContent: '↺', title: T('modindex.rt.reset_to_the_default', 'Reset to the default ({value})', { value: f.def === '' ? T('modindex.rt.empty', 'empty') : String(f.def) }), onclick: () => { form.cur[f.key] = f.def; renderForms(); } });
  const sync = () => {
    let v = f.type === 'bool' ? input.checked : input.value, msg = '';
    if (f.type === 'int') { v = v === '' ? NaN : Number(v); if (!Number.isInteger(v) || v < f.min || v > f.max) msg = T('modindex.rt.whole_number_from_min', 'Whole number from {min} to {max}.', { min: f.min, max: f.max }); }
    else if (f.type === 'url') { v = v.trim(); if (v && !/^https:\/\/[^\s"'<>]{1,400}$/i.test(v)) msg = T('modindex.rt.must_start_with_https', 'Must start with https:// and contain no spaces.'); }
    else if (f.type === 'text') { v = v.trim(); if (!v) msg = T('modindex.rt.cannot_be_empty', 'Cannot be empty.'); }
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
  const msg = bad ? T('modindex.rt.fix_the_highlighted_values', 'Fix the highlighted values first.') : n ? T('modindex.rt.unsaved_changes', '{n, plural, one {# unsaved change} other {# unsaved changes}}', { n }) : T('builds.rt.saved', 'Saved.');
  $('#sInfo').textContent = msg; $('#sSave').disabled = bad || !n;
  $('#siteInfo').textContent = $('#siteInfo').dataset.result || (n ? T('modindex.rt.unsaved_changes_here_are', 'Unsaved changes here are saved when you press Generate site.') : '');
}
async function saveForm() {
  const values = Object.fromEntries(changedKeys().map(k => [k, form.cur[k]]));
  const r = await api('/api/modindex/settings', { values });
  form.saved = { ...r.values }; form.cur = { ...r.values }; renderForms(); toast(T('ui.settings_saved', 'Settings saved.'));
}

// ---------------------------------------------------------------- static site
async function generate() {
  if (changedKeys().length) await saveForm();
  const r = await api('/api/modindex/generate', {});
  $('#siteInfo').dataset.result = `Wrote ${r.files} files for ${r.packages} package(s) to ${r.out}` + (r.problems.length ? ` (${r.problems.length} skipped)` : '');
  $('#siteInfo').textContent = $('#siteInfo').dataset.result; toast(T('modindex.rt.site_generated', 'Site generated.'));
}

// ---------------------------------------------------------------- updates
async function loadUpdate() {
  upd = await api('/api/modindex/update');
  const s = upd.settings;
  $('#curVer').textContent = upd.version || 'unknown';
  $('#updFolder').textContent = upd.folder;
  $('#updBanner').className = 'banner' + (s.updateEnabled ? '' : ' off');
  $('#updBanner').textContent = s.updateEnabled ? T('modindex.rt.update_checks_are_on', 'Update checks are ON. "Check now" asks {url} for the newest release. Nothing is installed automatically.', { url: s.releasesUrl || T('modindex.rt.no_address_set', '(no address set)') }) : T('modindex.rt.update_checks_are_off', 'Update checks are OFF (the default). Turn them on in Online settings if you want a Check now button that works.');
  $('#checkNow').disabled = !s.updateEnabled || !s.releasesUrl;
  $('#checkNow').title = !s.updateEnabled ? T('modindex.rt.switched_off_in_online', 'Switched off in Online settings') : !s.releasesUrl ? T('modindex.rt.set_the_releases_address', 'Set the releases address in Online settings') : T('modindex.rt.asks_the_releases_address', 'Asks the releases address once');
  renderRelease(); renderDownloads();
}
function renderRelease() {
  const last = upd.last, box = $('#release');
  if (!last) { box.replaceChildren(el('p', { className: 'note', textContent: T('modindex.rt.no_check_yet', 'No check yet.') })); $('#checkInfo').textContent = upd.settings.releasesUrl ? '' : (upd.hint ? T('modindex.rt.hint', 'Hint: {hint}', { hint: upd.hint }) : ''); return; }
  const r = last.release;
  $('#checkInfo').textContent = T('modindex.rt.last_checked', 'Last checked {when}', { when: new Date(last.checkedAt).toLocaleString() });
  const head = last.newer === true ? el('span', { className: 'tag warn', textContent: T('modindex.rt.newer_version_available', 'Newer version available') }) : last.newer === false ? el('span', { className: 'tag ok', textContent: T('modindex.rt.you_are_up_to', 'You are up to date') }) : el('span', { className: 'tag', textContent: T('modindex.rt.could_not_compare_versions', 'Could not compare versions') });
  box.replaceChildren(
    el('div', {}, head, ' ', el('b', { textContent: r.name || r.tag }), ' ', el('span', { className: 'note', textContent: T('modindex.rt.version_n', 'version {version}', { version: r.version }) + (r.prerelease ? ' ' + T('modindex.rt.prerelease', '(pre-release)') : '') + (r.published ? ', ' + r.published.slice(0, 10) : '') })),
    r.url ? el('div', { className: 'note', textContent: T('modindex.rt.release_page_open_it', 'Release page (open it yourself): ') + r.url }) : null,
    r.notes ? el('div', { className: 'notes', textContent: r.notes }) : null,
    el('h4', { textContent: T('modindex.rt.files_in_this_release', 'Files in this release'), style: 'margin:10px 0 4px' }),
    r.assets.length ? el('table', { className: 'dl' }, ...r.assets.map(a => el('tr', {}, el('td', { textContent: a.name }), el('td', { textContent: fmtSize(a.size) }), el('td', { textContent: a.digest ? T('modindex.rt.sha256_published_by_the', 'sha256 published by the server') : T('modindex.rt.sha256_from_a_checksum', 'sha256 from a checksum file or notes, if the release has one') }),
      el('td', {}, el('button', { textContent: T('modindex.rt.download_and_verify', 'Download and verify'), onclick: guard(() => download(a)) }))))) : el('p', { className: 'note', textContent: T('modindex.rt.the_release_lists_no', 'The release lists no downloadable files.') }));
}
async function download(a) {
  if (!await ask(T('modindex.rt.download_this_file', 'Download this file?'), [T('modindex.rt.name_size_will_be', '{name} ({size}) will be downloaded from the release server and saved in the updates folder.', { name: a.name, size: fmtSize(a.size) }), T('modindex.rt.its_sha256_is_checked', 'Its sha256 is checked against the published value. It is not installed or run.')], T('devtools.rt.download', 'Download'))) return;
  toast(T('modindex.rt.downloading', 'Downloading…'));
  const r = await api('/api/modindex/update/download', { name: a.name });
  toast(r.message, r.status !== 'verified'); await loadUpdate();
}
function renderDownloads() {
  const rows = upd.downloads;
  $('#dlRows').replaceChildren(...(rows.length ? rows.map(d => {
    const ok = d.status === 'verified', bad = d.status === 'mismatch';
    const typed = el('input', { type: 'text', placeholder: T('modindex.rt.paste_expected_sha256', 'paste expected sha256'), style: 'width:200px;margin-right:6px', spellcheck: false });
    return el('tr', {}, el('td', {}, d.name, el('div', { className: 'note', textContent: fmtSize(d.size) + (d.version ? ' · ' + T('modindex.rt.version_n', 'version {version}', { version: d.version }) : '') })),
      el('td', {}, el('span', { className: 'tag ' + (ok ? 'ok' : bad ? 'bad' : 'warn'), textContent: ok ? T('modindex.rt.verified', 'verified') : bad ? T('modindex.rt.mismatch', 'MISMATCH') : T('modindex.rt.not_verified', 'not verified') })),
      el('td', { className: 'hash', textContent: d.sha256 || '' }),
      el('td', {}, typed, el('button', { textContent: T('play.check', 'Check'), title: T('modindex.rt.compare_the_file_with', 'Compare the file with a hash you paste'), onclick: guard(async () => { const r = await api('/api/modindex/update/verify', { name: d.name, sha256: typed.value }); toast(r.match === null ? T('modindex.rt.no_expected_hash_to', 'No expected hash to compare with.') : r.match ? T('modindex.rt.matches', 'Matches.') : T('modindex.rt.does_not_match', 'Does NOT match.'), r.match !== true); await loadUpdate(); }) }),
        ' ', el('button', { className: 'ghost', textContent: T('builds.rt.remove', 'Remove'), onclick: guard(async () => { if (!await ask(T('modindex.rt.remove_this_download', 'Remove this download?'), [T('modindex.rt.will_be_deleted_from', '{name} will be deleted from the updates folder.', { name: d.name })], T('builds.rt.remove', 'Remove'))) return; await api('/api/modindex/update/forget', { name: d.name }); await loadUpdate(); }) })));
  }) : [el('tr', {}, el('td', { colSpan: 4, className: 'note', textContent: T('modindex.rt.nothing_downloaded', 'Nothing downloaded.') }))]));
}

// ---------------------------------------------------------------- wiring
$('#tabs').onclick = e => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); };
$('#q').addEventListener('input', () => { ui.q = $('#q').value; saveUI(); if (data) renderCards(); });
$('#refreshRemote').onclick = guard(async () => { const r = await api('/api/modindex/refresh-remote', {}); toast(T('modindex.rt.fetched_count_entries', 'Fetched {n, plural, one {# entry} other {# entries}}', { n: r.count }) + (r.skipped ? T('modindex.rt.skipped_invalid_skipped', ' ({skipped} invalid skipped)', { skipped: r.skipped }) : '')); await loadIndex(); });
$('#generate').onclick = guard(generate);
$('#checkNow').onclick = guard(async () => { await api('/api/modindex/update/check', {}); await loadUpdate(); const l = upd.last; toast(l.newer ? T('modindex.rt.version_available', 'Version {version} is available.', { version: l.release.version }) : T('modindex.rt.you_are_up_to_2', 'You are up to date.')); });
$('#sSave').onclick = guard(saveForm);
$('#sReset').onclick = guard(async () => {
  if (!await ask(T('modindex.rt.reset_all_settings', 'Reset all settings?'), [T('modindex.rt.every_option_on_this', 'Every option on this page, including the online switches, goes back to its default (off).')], T('settings.rt.reset', 'Reset'))) return;
  const r = await api('/api/modindex/settings', { reset: true }); form.saved = { ...r.values }; form.cur = { ...r.values }; form.bad = {}; renderForms(); toast(T('play.rt.defaults_restored', 'Defaults restored.'));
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
  const reg = () => window.Forge && Forge.registerShortcut && Forge.registerShortcut({ keys: ['/'], label: T('workshop.rt.sc_search', 'Search packages'), group: T('ui.g.page', 'This page') });
  if (window.Forge && Forge.ready) Forge.ready(reg); else addEventListener('load', () => window.Forge && Forge.ready && Forge.ready(reg));
})();
