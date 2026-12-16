'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
// A friendly empty state from the shared design system (plain text if ui.js has not loaded yet)
const emptyState = o => (window.Forge && Forge.empty) ? Forge.empty(o) : el('div', { className: 'empty', textContent: o.title + (o.text ? '. ' + o.text : '') });
const MAX_SOURCE = 200 * 1024;
const T = (k, d, v) => Forge.t(k, d, v);
const pickModState = () => emptyState({ icon: 'scroll', title: T('mods.rt.pick_title', 'Pick a mod'), text: T('mods.rt.pick_text', 'Choose one on the left to read and edit its source. Use the switch beside a name to turn it on or off.') });

let data = null, selected = null, current = null, dirty = false, listJson = '', paused = false;
// 32-bit and 64-bit each have their own loader and ForgeMods folder; the choice is remembered
let build = localStorage.getItem('forgeBuild') === '64' ? '64' : '32';
const otherBuild = () => (build === '32' ? '64' : '32');

function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, !!bad);
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3500);
}
async function api(url, body) {
  if (/^\/api\/(mods|packs)/.test(url)) { // every mods and packages request is for the chosen build
    url += (url.includes('?') ? '&' : '?') + 'build=' + build;
    if (body && body.build === undefined) body = { ...body, build };
  }
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
const fmtSize = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB';
const fmtTime = ms => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// A modal question; resolves true when confirmed.
function ask(title, lines, yes, issues) {
  const d = $('#ask');
  return new Promise(resolve => {
    const done = v => { d.close(); resolve(v); };
    d.replaceChildren(...[el('h3', { textContent: title }),
      ...lines.map(l => el('p', { textContent: l })),
      issues && issues.length ? el('ul', { className: 'issuelist' }, ...issues.map(i => el('li', { textContent: i }))) : null,
      el('div', { className: 'presets' },
        el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => done(false) }),
        el('button', { className: 'primary', textContent: yes, onclick: () => done(true) }))].filter(Boolean));
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

// ---- game strip ----
function item(led, label, value, title) {
  return el('div', { className: 'item', title: title || '' }, el('span', { className: 'led ' + led }), label, value ? el('b', { textContent: value }) : null);
}
const SETTINGS = [
  ['SkipLauncher', () => T('mods.rt.skip_launcher', 'Skip launcher'), () => T('mods.rt.skip_launcher_tip', 'Press Play on the launcher automatically')],
  ['SkipIntro', () => T('mods.rt.skip_intro', 'Skip intro videos'), () => T('mods.rt.skip_intro_tip', 'Hide the startup videos while the game starts')],
  ['Bridge', () => T('mods.rt.bridge', 'Test bridge'), () => T('mods.rt.bridge_tip', 'Let test scripts in ForgeMods\\bridge run. Keep off normally.')],
];
function renderGame() {
  const g = data.game, nodes = [];
  nodes.push(item(g.running ? 'ok' : '', 'DunDefGame.exe', g.running ? T('mods.rt.running', 'running') : T('mods.rt.not_running', 'not running'), T('mods.rt.exe_tip', 'Both builds are called DunDefGame.exe, so this means a game of either build is running')));
  for (const b of data.builds || []) {
    const dir = b.build === '64' ? 'Win64' : 'Win32', mine = b.build === build;
    nodes.push(item(b.loaderInstalled ? 'ok' : 'bad', (mine ? '▸ ' : '') + T('mods.rt.loader', '{build}-bit loader', { build: b.build }), b.loaderInstalled ? T('mods.rt.installed', 'installed') : T('mods.rt.missing', 'missing'),
      (b.loaderInstalled ? '' : T('mods.rt.no_dll', 'Mods do nothing without Binaries\\{dir}\\dinput8.dll.', { dir }) + ' ') + T('mods.rt.mod_files_in', '{n, plural, one {# mod file} other {# mod files}} in Binaries\\{dir}\\ForgeMods\\mods', { n: b.mods, dir })));
  }
  nodes.push(item(g.lastStart ? 'ok' : 'warn', T('mods.rt.last_start', 'Last loader start'), g.lastStart ? g.lastStart.time : g.logExists ? T('mods.rt.not_in_log', 'not in log') : T('mods.rt.no_log', 'no log yet'),
    g.lastStart ? g.lastStart.text : T('mods.rt.log_written', 'forge.log is written by the game')));
  if (data.summary) nodes.push(item('ok', T('mods.rt.loaded', 'Loaded'), T('mods.rt.loaded_n', '{mods} mods, {hooks} hooks', { mods: data.summary.loaded, hooks: data.summary.hooks }), T('mods.rt.loaded_tip', 'From the last "Mods:" line in the log, at {time}', { time: data.summary.time })));
  nodes.push(el('div', { style: 'flex:1' }));
  for (const [key, text, title] of SETTINGS)
    nodes.push(el('label', { className: 'toggle', title: title() }, el('input', {
      type: 'checkbox', checked: !!g.settings[key],
      onchange: e => run(e.target, async () => { await api('/api/mods/setting', { key, value: e.target.checked ? 1 : 0 }); toast(T('mods.rt.setting_state', '{name}: {state}', { name: text(), state: e.target.checked ? T('settings.rt.on', 'On') : T('settings.rt.off', 'Off') })); await refresh(true); }),
    }), text()));
  $('#game').replaceChildren(...nodes);
}

// ---- list ----
function badge(m) {
  const s = m.status;
  if (!m.enabled) return el('span', { className: 'badge dim', textContent: T('mods.rt.badge_off', 'OFF'), title: s.state === 'loaded' && s.stale ? T('mods.rt.off_stale', 'Switched off in forge.ini; the game still has it loaded until the next reload') : T('mods.rt.off_ini', 'Switched off in forge.ini') });
  if (s.state === 'failed') return el('span', { className: 'badge block', textContent: T('mods.rt.badge_failed', 'FAILED'), title: s.error });
  if (s.state === 'loaded') return el('span', { className: 'badge ok', textContent: T('mods.rt.badge_loaded', 'LOADED'), title: T('mods.rt.loaded_at', 'Loaded at {time}', { time: s.time }) });
  if (s.state === 'off') return el('span', { className: 'badge dim', textContent: T('mods.rt.badge_waiting', 'WAITING'), title: T('mods.rt.last_saw_off', 'The game last saw it switched off') });
  return el('span', { className: 'badge dim', textContent: T('mods.rt.badge_notseen', 'NOT SEEN'), title: T('mods.rt.not_seen_tip', 'Not in the log yet. Start the game or press F1 and type "forge reload".') });
}
function renderList() {
  const nodes = [];
  if (!data.mods.length) nodes.push(emptyState({ icon: 'plug', compact: true, title: T('mods.rt.none_title', 'No mods installed yet'), text: T('mods.rt.none_text', 'Add a .lua mod file, or install the starter pack from the Workshop.'), actions: [{ label: T('mods.rt.install_mod', 'Install mod…'), primary: true, onClick: () => $('#installBtn').click() }, { label: T('mods.rt.open_workshop', 'Open Workshop'), href: 'workshop.html' }] }));
  for (const m of data.mods) {
    const s = m.status;
    const details = [fmtSize(m.size), fmtTime(m.modified), m.hooksInSource ? T('mods.rt.hooks_in_source', '{n, plural, one {# hook} other {# hooks}} in source', { n: m.hooksInSource }) : ''].filter(Boolean).join(' · ');
    nodes.push(el('div', { className: 'row' + (selected === m.name ? ' sel' : '') + (m.enabled ? '' : ' off'), onclick: () => pick(m.name) },
      el('input', {
        type: 'checkbox', checked: m.enabled, disabled: !m.manageable, title: m.enabled ? T('mods.rt.switch_off', 'Switch off') : T('mods.rt.switch_on', 'Switch on'),
        onclick: e => e.stopPropagation(),
        onchange: e => run(e.target, async () => { await api('/api/mods/toggle', { name: m.name, enabled: e.target.checked }); toast(e.target.checked ? T('mods.rt.switched_on', '{name} switched on', { name: m.name }) : T('mods.rt.switched_off', '{name} switched off', { name: m.name })); await refresh(true); }),
      }),
      el('div', { className: 't' },
        el('div', { textContent: m.name }),
        m.description ? el('small', { className: 'd', textContent: m.description }) : null,
        el('small', { textContent: details }),
        s.state === 'failed' && m.enabled ? el('small', { className: 'bad-text', style: 'white-space:normal;overflow:visible', textContent: s.error }) : null,
        s.problems.length ? el('small', { className: 'bad-text', style: 'white-space:normal;overflow:visible', textContent: s.problems.at(-1) }) : null,
        s.stale ? el('small', { textContent: T('mods.rt.waiting_reload', 'Waiting for the game to reload this change'), style: 'color:var(--gold)' }) : null,
        m.risky.length ? el('small', { className: 'bad-text', textContent: T('mods.rt.uses', 'Uses: {list}', { list: m.risky.join(', ') }) }) : null,
        m.manageable ? null : el('small', { className: 'bad-text', textContent: T('mods.rt.odd_name', 'Odd file name: cannot be managed here') })),
      badge(m)));
  }
  $('#modList').replaceChildren(...nodes);
  const n = data.mods.length, on = data.mods.filter(m => m.enabled).length;
  $('#status').textContent = T('mods.rt.mods_on', '{on}/{n} mods on', { on, n });
  $('#status').className = 'pill' + (data.game.running ? ' live' : '');
  $('#folder').textContent = data.folder;
  for (const b of document.querySelectorAll('#buildSwitch button')) b.classList.toggle('on', b.dataset.build === build);
  $('#syncAll').textContent = T('mods.rt.sync_all', 'Sync all mods to {build}-bit…', { build: otherBuild() });
}

async function refresh(force) {
  try {
    const d = await api('/api/mods');
    const json = JSON.stringify(d);
    if (json === listJson && !force) return;
    listJson = json; data = d;
    renderGame(); renderList();
    if (current && selected) {
      const m = d.mods.find(x => x.name === selected);
      $('#diskNote') && ($('#diskNote').hidden = !m || m.modified === current.modified);
    }
  } catch (e) { $('#status').textContent = T('mods.rt.unreachable', 'Server not reachable'); $('#status').className = 'pill'; }
}

// ---- editor ----
async function pick(name) {
  if (dirty && !await ask(T('mods.rt.discard_title', 'Discard your edits?'), [T('mods.rt.unsaved', '{name} has unsaved changes.', { name: selected })], T('mods.rt.discard', 'Discard'))) return;
  selected = name;
  await openMod();
  renderList();
}
async function openMod() {
  dirty = false;
  try { current = await api('/api/mods/source?name=' + encodeURIComponent(selected)); }
  catch (e) { current = null; $('#modEdit').replaceChildren(el('div', { className: 'empty', textContent: e.message })); return; }
  const m = data.mods.find(x => x.name === selected);
  const ta = el('textarea', { id: 'src', value: current.source, spellcheck: false, wrap: 'off' });
  const save = el('button', { className: 'primary', textContent: T('ui.save', 'Save'), disabled: true, onclick: async () => { await run(save, () => saveSource(false)); save.disabled = !dirty; } });
  ta.oninput = () => {
    dirty = ta.value !== current.source; save.disabled = !dirty;
    size.textContent = fmtSize(new Blob([ta.value]).size);
    size.className = 'note' + (new Blob([ta.value]).size > MAX_SOURCE ? ' bad' : '');
  };
  ta.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (dirty) save.click(); } };
  const size = el('span', { className: 'note', textContent: fmtSize(current.size) });
  $('#modEdit').replaceChildren(...[
    el('div', { className: 'bar' },
      el('h2', { textContent: current.name + '.lua' }), size,
      el('button', { className: 'chip', textContent: T('mods.rt.show_in_log', 'Show in log'), title: T('mods.rt.show_in_log_tip', 'Filter the log by this mod'), onclick: () => { $('#logFilter').value = current.name; loadLog(); } }),
      el('button', { textContent: T('mods.rt.reload_disk', 'Reload from disk'), onclick: async () => { if (!dirty || await ask(T('mods.rt.discard_title', 'Discard your edits?'), [T('mods.rt.reload_msg', 'Reload the file from disk.')], T('builds.reload', 'Reload'))) { await openMod(); } } }),
      el('button', { textContent: T('mods.rt.copy_to', 'Copy to {build}-bit', { build: otherBuild() }), title: T('mods.rt.copy_to_tip', "Copy this file to the other build's ForgeMods folder (the on/off switch is not copied)"), onclick: e => run(e.target, () => copyMod(current.name)) }),
      el('button', { className: 'ghost', textContent: T('mods.rt.delete_dots', 'Delete…'), onclick: () => removeMod(current.name) }),
      save),
    el('div', { id: 'diskNote', className: 'note', hidden: true, style: 'color:var(--gold)', textContent: T('mods.rt.disk_changed', 'This file changed on disk since you opened it. Use "Reload from disk", or save to overwrite.') }),
    m && m.status.state === 'failed' && m.enabled ? el('div', { className: 'note bad', textContent: T('mods.rt.last_failed', 'Last load failed: {error}', { error: m.status.error }) }) : null,
    ta].filter(Boolean));
}
async function saveSource(force) {
  const name = current.name;
  try {
    const r = await api('/api/mods/save', { name, source: $('#src').value, expect: current.modified, force });
    toast(T('mods.rt.saved', 'Saved {name}. The game reloads it within a couple of seconds.', { name }));
    if (r.warnings.length) toast(T('mods.rt.saved_risky', 'Saved, but this mod uses: {list}. The loader blocks these.', { list: r.warnings.join(', ') }), true);
    current.source = $('#src').value; current.modified = r.modified; current.size = r.size; dirty = false;
    $('#src').oninput(); await refresh(true);
  } catch (e) {
    if (e.data?.overridable === 'changed' && await ask(T('mods.rt.changed_title', 'File changed on disk'), [e.message, T('mods.rt.overwrite_msg', 'Overwrite it with what is in the editor?')], T('mods.rt.overwrite', 'Overwrite'))) return saveSource(true);
    if (e.data?.overridable !== 'changed') throw e;
  }
}
async function removeMod(name) {
  if (!await ask(T('mods.rt.remove_title', 'Remove {name}?', { name }), [T('mods.rt.remove_msg', 'The file is moved to ForgeMods\\mods-removed with a time stamp, so you can get it back. The game unloads it within a couple of seconds.')], T('builds.rt.remove', 'Remove'))) return;
  try {
    const r = await api('/api/mods/delete', { name });
    toast(T('mods.rt.moved_to', 'Moved to {path}', { path: r.movedTo }));
    selected = null; current = null; dirty = false;
    $('#modEdit').replaceChildren(pickModState());
    await refresh(true);
  } catch (e) { toast(e.message, true); }
}

// ---- other build ----
async function copyMod(name, overwrite) {
  try {
    const r = await api('/api/mods/copy', { name, overwrite });
    toast(r.action === 'same' ? T('mods.rt.copy_same', '{name} is already the same in the {to}-bit build', { name, to: r.to }) : T('mods.rt.copied', 'Copied {name} to the {to}-bit build.', { name, to: r.to }) + (r.replaced ? ' ' + T('mods.rt.old_kept', '(old copy kept in its mods-removed)') : '') + ' ' + T('mods.rt.switch_unchanged', 'Its on/off switch there is unchanged.'));
    await refresh(true);
  } catch (e) {
    if (e.data?.overridable === 'overwrite' && !overwrite && await ask(T('mods.rt.replace_in_title', 'Replace {name} in the {build}-bit build?', { name, build: otherBuild() }), [e.message, T('mods.rt.replace_in_msg', 'The file there is moved to its mods-removed folder first.')], T('mods.rt.replace', 'Replace'))) return copyMod(name, true);
    if (e.data?.overridable !== 'overwrite') throw e;
  }
}
async function syncAll() {
  const plan = await api('/api/mods/sync', { dryRun: true });
  const lines = [T('mods.rt.sync_from', 'From the {from}-bit build to the {to}-bit build.', { from: build, to: plan.to }), T('mods.rt.sync_nothing_deleted', 'Nothing is deleted, and on/off switches in forge.ini are not copied.'),
    T('mods.rt.sync_counts', '{a} new, {b} newer (the old file is kept in mods-removed), {c} already the same.', { a: plan.copied.length, b: plan.updated.length, c: plan.same.length })];
  const notes = [...plan.copied.map(n => T('mods.rt.note_new', 'new: {name}', { name: n })), ...plan.updated.map(n => T('mods.rt.note_newer', 'newer: {name}', { name: n })), ...plan.skippedNewer.map(n => T('mods.rt.note_skipped', '{name}: newer in the other build, left alone', { name: n })), ...plan.failed.map(f => f.name + ': ' + f.error)];
  if (!plan.copied.length && !plan.updated.length) { toast(notes.length ? T('mods.rt.nothing_to_copy', 'Nothing to copy. {n, plural, one {# note} other {# notes}}: {list}', { n: notes.length, list: notes.join('; ') }) : T('mods.rt.same_mods', 'Both builds already have the same mods.')); return; }
  if (!await ask(T('mods.rt.sync_title', 'Sync mods to the {to}-bit build?', { to: plan.to }), lines, T('settings.rt.copy', 'Copy'), notes)) return;
  const r = await api('/api/mods/sync', {});
  toast(T('mods.rt.synced', 'Copied {a}, updated {b} in the {to}-bit build.', { a: r.copied.length, b: r.updated.length, to: r.to }) + (r.failed.length ? ' ' + T('mods.rt.n_failed', '{n} failed.', { n: r.failed.length }) : ''), r.failed.length > 0);
  await refresh(true);
}
$('#syncAll').onclick = e => run(e.target, syncAll);
async function switchBuild(b) {
  if (b === build) return;
  if (dirty && !await ask(T('mods.rt.discard_title', 'Discard your edits?'), [T('mods.rt.unsaved', '{name} has unsaved changes.', { name: selected })], T('mods.rt.discard', 'Discard'))) return;
  build = b; localStorage.setItem('forgeBuild', b);
  selected = null; current = null; dirty = false; data = null; listJson = ''; loadLog.sig = null;
  $('#modEdit').replaceChildren(pickModState());
  for (const x of document.querySelectorAll('#buildSwitch button')) x.classList.toggle('on', x.dataset.build === build);
  await refresh(true); await loadPacks(); await loadLog();
}
for (const b of document.querySelectorAll('#buildSwitch button')) b.onclick = () => switchBuild(b.dataset.build);
for (const x of document.querySelectorAll('#buildSwitch button')) x.classList.toggle('on', x.dataset.build === build);

// ---- install ----
function suggestName(file) {
  return file.replace(/\.lua$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100) || 'mod';
}
async function install(file) {
  if (file.size > MAX_SOURCE) return toast(T('mods.rt.too_big', '{name} is {size}; the limit is {max}.', { name: file.name, size: fmtSize(file.size), max: fmtSize(MAX_SOURCE) }), true);
  const source = await file.text();
  const body = { name: suggestName(file.name), source };
  for (let tries = 0; tries < 3; tries++) {
    try {
      const r = await api('/api/mods/install', body);
      toast(T('mods.rt.installed_toast', 'Installed {name}.', { name: r.name }) + (r.replaced ? ' ' + T('mods.rt.old_kept2', '(old copy kept in mods-removed)') : '') + ' ' + T('mods.rt.loads_soon', 'It loads within a couple of seconds.'));
      selected = r.name; await refresh(true); await openMod(); renderList();
      return;
    } catch (e) {
      const kind = e.data?.overridable;
      if (kind === 'overwrite') {
        if (!await ask(T('mods.rt.replace_title', 'Replace {name}?', { name: body.name }), [T('mods.rt.replace_msg', 'A mod with that name is installed. The old file is moved to mods-removed first.')], T('mods.rt.replace', 'Replace'))) return;
        body.overwrite = true;
      } else if (kind === 'risk') {
        if (!await ask(T('mods.rt.risk_title', 'This mod uses blocked features'), [T('mods.rt.risk_msg', 'The loader runs mods in a sandbox that blocks these, so the mod may fail or misbehave. Only install mods you trust.')], T('mods.rt.install_anyway', 'Install anyway'), e.data.issues)) return;
        body.acceptRisk = true;
      } else return toast(e.message, true);
    }
  }
}

// ---- log ----
async function loadLog() {
  if (paused) return;
  try {
    const q = encodeURIComponent($('#logFilter').value.trim());
    const r = await api(`/api/mods/log?lines=200&q=${q}`);
    const box = $('#log'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    const sig = r.lines.join('\n');
    if (loadLog.sig === sig) return;
    loadLog.sig = sig;
    if (!r.lines.length) { box.replaceChildren(el('div', { className: 'dim', textContent: $('#logFilter').value.trim() ? T('mods.rt.log_no_match', 'No log lines match that filter.') : T('mods.rt.log_empty', 'Nothing logged yet. Start the game with the loader installed and mod messages show up here.') })); $('#logInfo').textContent = T('mods.rt.no_lines', 'no matching lines'); return; }
    box.replaceChildren(...r.lines.map(l => el('div', {
      textContent: l,
      className: /failed|error|\berr\b|switched off after/i.test(l) ? 'err' : /^\[[\d:]+\] \[/.test(l) ? 'mod' : /C\+\+ exception/.test(l) ? 'dim' : '',
    })));
    if (atEnd) box.scrollTop = box.scrollHeight;
    $('#logInfo').textContent = r.lines.length ? T('mods.rt.last_lines', 'last {n} of {total} lines', { n: r.lines.length, total: r.total }) : T('mods.rt.no_lines', 'no matching lines');
  } catch (e) { $('#logInfo').textContent = T('mods.rt.log_unreachable', 'Log not reachable'); }
}

// one place for button work, so a failure shows up and the control comes back
async function run(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); await refresh(true); }
  finally { btn.disabled = false; }
}

// ---- packages ----
const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
async function loadPacks() {
  try {
    const p = (await api('/api/packs')).packages;
    $('#packList').replaceChildren(...(p.length ? [el('h4', { textContent: T('mods.rt.installed_packages', 'Installed packages') })] : []),
      ...p.map(x => el('div', { className: 'pack' },
        el('b', { textContent: x.name }), el('span', { className: 'note', textContent: ` v${x.version}${x.author ? ' · ' + x.author : ''} · ${x.mods.join(', ')}` }),
        el('button', { className: 'chip', textContent: T('workshop.rt.uninstall', 'Uninstall'), onclick: async e => run(e.target, async () => {
          if (!await ask(T('workshop.rt.uninstall_title', 'Uninstall {name}?', { name: x.name }), [T('mods.rt.uninstall_msg', 'Its mods are moved to mods-removed.')], T('workshop.rt.uninstall', 'Uninstall'))) return;
          for (let t = 0; t < 2; t++) { try { await api('/api/packs/uninstall', { id: x.id, force: t > 0 }); break; } catch (er) {
            if (er.data?.overridable === 'force' && await ask(T('mods.rt.others_need', 'Other packages need this'), [er.message], T('mods.rt.uninstall_anyway', 'Uninstall anyway'))) continue; throw er; } }
          toast(T('workshop.rt.uninstalled', 'Uninstalled {name}', { name: x.name })); await refresh(true); await loadPacks();
        }) }))));
  } catch (e) { /* older server */ }
}
async function exportPack() {
  const names = data.mods.map(m => m.name);
  const f = { id: el('input', { placeholder: 'my-pack' }), name: el('input', { placeholder: T('mods.rt.ph_display', 'Display name') }), version: el('input', { value: '1.0' }), author: el('input', { placeholder: T('mods.rt.ph_author', 'Your name') }), desc: el('input', { placeholder: T('mods.rt.ph_desc', 'What it does') }) };
  const checks = names.map(n => el('input', { type: 'checkbox', value: n, checked: n === selected }));
  const d = $('#ask');
  const go = await new Promise(resolve => {
    d.replaceChildren(el('h3', { textContent: T('mods.rt.export_title', 'Export a mod package') }),
      ...[[T('mods.rt.f_id', 'Id'), f.id], [T('builds.rt.name', 'Name'), f.name], [T('mods.rt.f_version', 'Version'), f.version], [T('mods.rt.f_author', 'Author'), f.author], [T('mods.rt.f_desc', 'Description'), f.desc]].map(([l, i]) => el('label', { className: 'row' }, el('span', { textContent: l }), i)),
      el('p', { textContent: T('mods.rt.mods_include', 'Mods to include:') }),
      ...names.map((n, i) => el('label', { className: 'row' }, checks[i], el('span', { textContent: n }))),
      el('div', { className: 'presets' }, el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => { d.close(); resolve(false); } }),
        el('button', { className: 'primary', textContent: T('mods.rt.export', 'Export'), onclick: () => { d.close(); resolve(true); } })));
    d.oncancel = () => resolve(false); d.showModal();
  });
  if (!go) return;
  const r = await api('/api/packs/export', { id: f.id.value.trim(), name: f.name.value.trim(), version: f.version.value.trim(), author: f.author.value.trim(), description: f.desc.value.trim(), mods: checks.filter(c => c.checked).map(c => c.value) });
  const blob = new Blob([Uint8Array.from(atob(r.data), c => c.charCodeAt(0))], { type: 'application/zip' });
  const a = el('a', { href: URL.createObjectURL(blob), download: r.filename }); document.body.append(a); a.click(); a.remove();
  toast(T('mods.rt.pack_saved', 'Saved {file} ({size}) to your downloads.', { file: r.filename, size: fmtSize(r.size) }));
}
async function installPack(file) {
  const body = { data: b64(await file.arrayBuffer()) };
  const rep = await api('/api/packs/inspect', body);
  const m = rep.manifest;
  const lines = [m.name + ' v' + m.version + (m.author ? ' ' + T('workshop.rt.by', 'by {author}', { author: m.author }) : ''), m.description || '',
    rep.relation === 'new' ? T('mods.rt.rel_new', 'Not installed yet.') : rep.relation === 'update' ? T('mods.rt.rel_update', 'Updates the installed v{version}.', { version: rep.installedVersion }) : rep.relation === 'same' ? T('mods.rt.rel_same', 'Same version is already installed (reinstalls).') : T('mods.rt.rel_older', 'Older than the installed v{version}.', { version: rep.installedVersion }),
    ...rep.mods.map(x => '• ' + T('mods.rt.pack_mod_line', '{name}: {hooks} hook(s), {cmds} command(s)', { name: x.name, hooks: x.hooks.length, cmds: x.commands.length }) + (x.exists ? ' ' + T('mods.rt.replaces_file', '(replaces the installed file)') : ''))].filter(Boolean);
  const notes = [...rep.missingDepends.map(d => T('mods.rt.needs_pkg', 'Needs package: {name}', { name: d })), ...rep.conflictsWith.map(c => T('mods.rt.conflicts', 'Conflicts with: {name}', { name: c })),
    ...rep.mods.flatMap(x => x.overlaps.map(o => T('mods.rt.overlaps', '{a} overlaps {b} ({list})', { a: x.name, b: o.mod, list: [...o.hooks, ...o.commands.map(c => 'command ' + c)].join(', ') }))), ...rep.risky];
  if (!await ask(T('mods.rt.install_pkg_title', 'Install this package?'), lines, T('workshop.rt.install', 'Install'), notes)) return;
  for (let t = 0; t < 6; t++) {
    try { const r = await api('/api/packs/install', body); toast(T('mods.rt.pkg_installed', 'Installed {name} ({n, plural, one {# mod} other {# mods}}). They load within a couple of seconds.', { name: m.name, n: r.installed.length })); await refresh(true); await loadPacks(); return; }
    catch (e) {
      const k = e.data?.overridable;
      const key = { overwrite: 'overwrite', risk: 'acceptRisk', conflicts: 'acceptConflicts', downgrade: 'acceptDowngrade' }[k];
      if (!key || !await ask(e.message, [T('mods.rt.continue_q', 'Continue anyway?')], T('ui.continue', 'Continue'), e.data.issues)) { if (key) return; throw e; }
      body[key] = true;
    }
  }
}
$('#packBtn').onclick = e => run(e.target, exportPack);
$('#unpackBtn').onclick = () => $('#unpackFile').click();
$('#unpackFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) run($('#unpackBtn'), () => installPack(f)); };
loadPacks();

$('#installBtn').onclick = () => $('#installFile').click();
$('#installFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await install(f); };
$('#logFilter').oninput = () => { loadLog.sig = null; loadLog(); };
$('#logPause').onclick = e => { paused = !paused; e.target.classList.toggle('on', paused); e.target.textContent = paused ? T('mods.rt.paused', 'Paused') : T('mods.rt.pause', 'Pause'); if (!paused) loadLog(); };
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

refresh(true).then(loadLog);
setInterval(() => { if (!document.hidden) { refresh(); loadLog(); } }, 2000);

// the shared UI helpers load a moment after this script; redraw the empty states once they are there
(function waitForge(n) { if (window.Forge && Forge.empty) { try { if (data) renderList(); const e = $('#modEdit'); if (!current && e.firstElementChild && e.firstElementChild.className === 'empty') e.replaceChildren(pickModState()); } catch (e) { /* cosmetic */ } } else if (n < 60) setTimeout(waitForge, 50, n + 1); })(0);
