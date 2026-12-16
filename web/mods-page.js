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
        el('button', { textContent: 'Cancel', onclick: () => done(false) }),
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
  ['SkipLauncher', 'Skip launcher', 'Press Play on the launcher automatically'],
  ['SkipIntro', 'Skip intro videos', 'Hide the startup videos while the game starts'],
  ['Bridge', 'Test bridge', 'Let test scripts in ForgeMods\\bridge run. Keep off normally.'],
];
function renderGame() {
  const g = data.game, nodes = [];
  nodes.push(item(g.running ? 'ok' : '', 'DunDefGame.exe', g.running ? 'running' : 'not running', 'Both builds are called DunDefGame.exe, so this means a game of either build is running'));
  for (const b of data.builds || []) {
    const dir = b.build === '64' ? 'Win64' : 'Win32', mine = b.build === build;
    nodes.push(item(b.loaderInstalled ? 'ok' : 'bad', (mine ? '▸ ' : '') + b.build + '-bit loader', b.loaderInstalled ? 'installed' : 'missing',
      (b.loaderInstalled ? '' : 'Mods do nothing without Binaries\\' + dir + '\\dinput8.dll. ') + b.mods + ' mod file' + (b.mods === 1 ? '' : 's') + ' in Binaries\\' + dir + '\\ForgeMods\\mods'));
  }
  nodes.push(item(g.lastStart ? 'ok' : 'warn', 'Last loader start', g.lastStart ? g.lastStart.time : g.logExists ? 'not in log' : 'no log yet',
    g.lastStart ? g.lastStart.text : 'forge.log is written by the game'));
  if (data.summary) nodes.push(item('ok', 'Loaded', `${data.summary.loaded} mods, ${data.summary.hooks} hooks`, 'From the last "Mods:" line in the log, at ' + data.summary.time));
  nodes.push(el('div', { style: 'flex:1' }));
  for (const [key, text, title] of SETTINGS)
    nodes.push(el('label', { className: 'toggle', title }, el('input', {
      type: 'checkbox', checked: !!g.settings[key],
      onchange: e => run(e.target, async () => { await api('/api/mods/setting', { key, value: e.target.checked ? 1 : 0 }); toast(`${text}: ${e.target.checked ? 'on' : 'off'}`); await refresh(true); }),
    }), text));
  $('#game').replaceChildren(...nodes);
}

// ---- list ----
function badge(m) {
  const s = m.status;
  if (!m.enabled) return el('span', { className: 'badge dim', textContent: 'OFF', title: s.state === 'loaded' && s.stale ? 'Switched off in forge.ini; the game still has it loaded until the next reload' : 'Switched off in forge.ini' });
  if (s.state === 'failed') return el('span', { className: 'badge block', textContent: 'FAILED', title: s.error });
  if (s.state === 'loaded') return el('span', { className: 'badge ok', textContent: 'LOADED', title: 'Loaded at ' + s.time });
  if (s.state === 'off') return el('span', { className: 'badge dim', textContent: 'WAITING', title: 'The game last saw it switched off' });
  return el('span', { className: 'badge dim', textContent: 'NOT SEEN', title: 'Not in the log yet. Start the game or press F1 and type "forge reload".' });
}
function renderList() {
  const nodes = [];
  if (!data.mods.length) nodes.push(emptyState({ icon: 'plug', compact: true, title: 'No mods installed yet', text: 'Add a .lua mod file, or install the starter pack from the Workshop.', actions: [{ label: 'Install mod…', primary: true, onClick: () => $('#installBtn').click() }, { label: 'Open Workshop', href: 'workshop.html' }] }));
  for (const m of data.mods) {
    const s = m.status;
    const details = [fmtSize(m.size), fmtTime(m.modified), m.hooksInSource ? m.hooksInSource + ' hook' + (m.hooksInSource > 1 ? 's' : '') + ' in source' : ''].filter(Boolean).join(' · ');
    nodes.push(el('div', { className: 'row' + (selected === m.name ? ' sel' : '') + (m.enabled ? '' : ' off'), onclick: () => pick(m.name) },
      el('input', {
        type: 'checkbox', checked: m.enabled, disabled: !m.manageable, title: m.enabled ? 'Switch off' : 'Switch on',
        onclick: e => e.stopPropagation(),
        onchange: e => run(e.target, async () => { await api('/api/mods/toggle', { name: m.name, enabled: e.target.checked }); toast(`${m.name} switched ${e.target.checked ? 'on' : 'off'}`); await refresh(true); }),
      }),
      el('div', { className: 't' },
        el('div', { textContent: m.name }),
        m.description ? el('small', { className: 'd', textContent: m.description }) : null,
        el('small', { textContent: details }),
        s.state === 'failed' && m.enabled ? el('small', { className: 'bad-text', style: 'white-space:normal;overflow:visible', textContent: s.error }) : null,
        s.problems.length ? el('small', { className: 'bad-text', style: 'white-space:normal;overflow:visible', textContent: s.problems.at(-1) }) : null,
        s.stale ? el('small', { textContent: 'Waiting for the game to reload this change', style: 'color:var(--gold)' }) : null,
        m.risky.length ? el('small', { className: 'bad-text', textContent: 'Uses: ' + m.risky.join(', ') }) : null,
        m.manageable ? null : el('small', { className: 'bad-text', textContent: 'Odd file name: cannot be managed here' })),
      badge(m)));
  }
  $('#modList').replaceChildren(...nodes);
  const n = data.mods.length, on = data.mods.filter(m => m.enabled).length;
  $('#status').textContent = `${on}/${n} mods on`;
  $('#status').className = 'pill' + (data.game.running ? ' live' : '');
  $('#folder').textContent = data.folder;
  for (const b of document.querySelectorAll('#buildSwitch button')) b.classList.toggle('on', b.dataset.build === build);
  $('#syncAll').textContent = `Sync all mods to ${otherBuild()}-bit…`;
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
  } catch (e) { $('#status').textContent = 'Server not reachable'; $('#status').className = 'pill'; }
}

// ---- editor ----
async function pick(name) {
  if (dirty && !await ask('Discard your edits?', [`${selected} has unsaved changes.`], 'Discard')) return;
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
  const save = el('button', { className: 'primary', textContent: 'Save', disabled: true, onclick: async () => { await run(save, () => saveSource(false)); save.disabled = !dirty; } });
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
      el('button', { className: 'chip', textContent: 'Show in log', title: 'Filter the log by this mod', onclick: () => { $('#logFilter').value = current.name; loadLog(); } }),
      el('button', { textContent: 'Reload from disk', onclick: async () => { if (!dirty || await ask('Discard your edits?', ['Reload the file from disk.'], 'Reload')) { await openMod(); } } }),
      el('button', { textContent: `Copy to ${otherBuild()}-bit`, title: 'Copy this file to the other build\'s ForgeMods folder (the on/off switch is not copied)', onclick: e => run(e.target, () => copyMod(current.name)) }),
      el('button', { className: 'ghost', textContent: 'Delete…', onclick: () => removeMod(current.name) }),
      save),
    el('div', { id: 'diskNote', className: 'note', hidden: true, style: 'color:var(--gold)', textContent: 'This file changed on disk since you opened it. Use "Reload from disk", or save to overwrite.' }),
    m && m.status.state === 'failed' && m.enabled ? el('div', { className: 'note bad', textContent: 'Last load failed: ' + m.status.error }) : null,
    ta].filter(Boolean));
}
async function saveSource(force) {
  const name = current.name;
  try {
    const r = await api('/api/mods/save', { name, source: $('#src').value, expect: current.modified, force });
    toast(`Saved ${name}. The game reloads it within a couple of seconds.`);
    if (r.warnings.length) toast(`Saved, but this mod uses: ${r.warnings.join(', ')}. The loader blocks these.`, true);
    current.source = $('#src').value; current.modified = r.modified; current.size = r.size; dirty = false;
    $('#src').oninput(); await refresh(true);
  } catch (e) {
    if (e.data?.overridable === 'changed' && await ask('File changed on disk', [e.message, 'Overwrite it with what is in the editor?'], 'Overwrite')) return saveSource(true);
    if (e.data?.overridable !== 'changed') throw e;
  }
}
async function removeMod(name) {
  if (!await ask('Remove ' + name + '?', ['The file is moved to ForgeMods\\mods-removed with a time stamp, so you can get it back. The game unloads it within a couple of seconds.'], 'Remove')) return;
  try {
    const r = await api('/api/mods/delete', { name });
    toast(`Moved to ${r.movedTo}`);
    selected = null; current = null; dirty = false;
    $('#modEdit').replaceChildren(emptyState({ icon: 'scroll', title: 'Pick a mod', text: 'Choose one on the left to read and edit its source. Use the switch beside a name to turn it on or off.' }));
    await refresh(true);
  } catch (e) { toast(e.message, true); }
}

// ---- other build ----
async function copyMod(name, overwrite) {
  try {
    const r = await api('/api/mods/copy', { name, overwrite });
    toast(r.action === 'same' ? `${name} is already the same in the ${r.to}-bit build` : `Copied ${name} to the ${r.to}-bit build${r.replaced ? ' (old copy kept in its mods-removed)' : ''}. Its on/off switch there is unchanged.`);
    await refresh(true);
  } catch (e) {
    if (e.data?.overridable === 'overwrite' && !overwrite && await ask('Replace ' + name + ' in the ' + otherBuild() + '-bit build?', [e.message, 'The file there is moved to its mods-removed folder first.'], 'Replace')) return copyMod(name, true);
    if (e.data?.overridable !== 'overwrite') throw e;
  }
}
async function syncAll() {
  const plan = await api('/api/mods/sync', { dryRun: true });
  const lines = [`From the ${build}-bit build to the ${plan.to}-bit build.`, 'Nothing is deleted, and on/off switches in forge.ini are not copied.',
    `${plan.copied.length} new, ${plan.updated.length} newer (the old file is kept in mods-removed), ${plan.same.length} already the same.`];
  const notes = [...plan.copied.map(n => 'new: ' + n), ...plan.updated.map(n => 'newer: ' + n), ...plan.skippedNewer.map(n => n + ': newer in the other build, left alone'), ...plan.failed.map(f => f.name + ': ' + f.error)];
  if (!plan.copied.length && !plan.updated.length) { toast(notes.length ? 'Nothing to copy. ' + notes.length + ' note' + (notes.length > 1 ? 's' : '') + ': ' + notes.join('; ') : 'Both builds already have the same mods.'); return; }
  if (!await ask('Sync mods to the ' + plan.to + '-bit build?', lines, 'Copy', notes)) return;
  const r = await api('/api/mods/sync', {});
  toast(`Copied ${r.copied.length}, updated ${r.updated.length} in the ${r.to}-bit build${r.failed.length ? '; ' + r.failed.length + ' failed' : ''}.`, r.failed.length > 0);
  await refresh(true);
}
$('#syncAll').onclick = e => run(e.target, syncAll);
async function switchBuild(b) {
  if (b === build) return;
  if (dirty && !await ask('Discard your edits?', [`${selected} has unsaved changes.`], 'Discard')) return;
  build = b; localStorage.setItem('forgeBuild', b);
  selected = null; current = null; dirty = false; data = null; listJson = ''; loadLog.sig = null;
  $('#modEdit').replaceChildren(emptyState({ icon: 'scroll', title: 'Pick a mod', text: 'Choose one on the left to read and edit its source. Use the switch beside a name to turn it on or off.' }));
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
  if (file.size > MAX_SOURCE) return toast(`${file.name} is ${fmtSize(file.size)}; the limit is ${fmtSize(MAX_SOURCE)}.`, true);
  const source = await file.text();
  const body = { name: suggestName(file.name), source };
  for (let tries = 0; tries < 3; tries++) {
    try {
      const r = await api('/api/mods/install', body);
      toast(`Installed ${r.name}${r.replaced ? ' (old copy kept in mods-removed)' : ''}. It loads within a couple of seconds.`);
      selected = r.name; await refresh(true); await openMod(); renderList();
      return;
    } catch (e) {
      const kind = e.data?.overridable;
      if (kind === 'overwrite') {
        if (!await ask('Replace ' + body.name + '?', ['A mod with that name is installed. The old file is moved to mods-removed first.'], 'Replace')) return;
        body.overwrite = true;
      } else if (kind === 'risk') {
        if (!await ask('This mod uses blocked features', ['The loader runs mods in a sandbox that blocks these, so the mod may fail or misbehave. Only install mods you trust.'], 'Install anyway', e.data.issues)) return;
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
    if (!r.lines.length) { box.replaceChildren(el('div', { className: 'dim', textContent: $('#logFilter').value.trim() ? 'No log lines match that filter.' : 'Nothing logged yet. Start the game with the loader installed and mod messages show up here.' })); $('#logInfo').textContent = 'no matching lines'; return; }
    box.replaceChildren(...r.lines.map(l => el('div', {
      textContent: l,
      className: /failed|error|\berr\b|switched off after/i.test(l) ? 'err' : /^\[[\d:]+\] \[/.test(l) ? 'mod' : /C\+\+ exception/.test(l) ? 'dim' : '',
    })));
    if (atEnd) box.scrollTop = box.scrollHeight;
    $('#logInfo').textContent = r.lines.length ? `last ${r.lines.length} of ${r.total} lines` : 'no matching lines';
  } catch (e) { $('#logInfo').textContent = 'Log not reachable'; }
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
    $('#packList').replaceChildren(...(p.length ? [el('h4', { textContent: 'Installed packages' })] : []),
      ...p.map(x => el('div', { className: 'pack' },
        el('b', { textContent: x.name }), el('span', { className: 'note', textContent: ` v${x.version}${x.author ? ' · ' + x.author : ''} · ${x.mods.join(', ')}` }),
        el('button', { className: 'chip', textContent: 'Uninstall', onclick: async e => run(e.target, async () => {
          if (!await ask('Uninstall ' + x.name + '?', ['Its mods are moved to mods-removed.'], 'Uninstall')) return;
          for (let t = 0; t < 2; t++) { try { await api('/api/packs/uninstall', { id: x.id, force: t > 0 }); break; } catch (er) {
            if (er.data?.overridable === 'force' && await ask('Other packages need this', [er.message], 'Uninstall anyway')) continue; throw er; } }
          toast('Uninstalled ' + x.name); await refresh(true); await loadPacks();
        }) }))));
  } catch (e) { /* older server */ }
}
async function exportPack() {
  const names = data.mods.map(m => m.name);
  const f = { id: el('input', { placeholder: 'my-pack' }), name: el('input', { placeholder: 'Display name' }), version: el('input', { value: '1.0' }), author: el('input', { placeholder: 'Your name' }), desc: el('input', { placeholder: 'What it does' }) };
  const checks = names.map(n => el('input', { type: 'checkbox', value: n, checked: n === selected }));
  const d = $('#ask');
  const go = await new Promise(resolve => {
    d.replaceChildren(el('h3', { textContent: 'Export a mod package' }),
      ...[['Id', f.id], ['Name', f.name], ['Version', f.version], ['Author', f.author], ['Description', f.desc]].map(([l, i]) => el('label', { className: 'row' }, el('span', { textContent: l }), i)),
      el('p', { textContent: 'Mods to include:' }),
      ...names.map((n, i) => el('label', { className: 'row' }, checks[i], el('span', { textContent: n }))),
      el('div', { className: 'presets' }, el('button', { textContent: 'Cancel', onclick: () => { d.close(); resolve(false); } }),
        el('button', { className: 'primary', textContent: 'Export', onclick: () => { d.close(); resolve(true); } })));
    d.oncancel = () => resolve(false); d.showModal();
  });
  if (!go) return;
  const r = await api('/api/packs/export', { id: f.id.value.trim(), name: f.name.value.trim(), version: f.version.value.trim(), author: f.author.value.trim(), description: f.desc.value.trim(), mods: checks.filter(c => c.checked).map(c => c.value) });
  const blob = new Blob([Uint8Array.from(atob(r.data), c => c.charCodeAt(0))], { type: 'application/zip' });
  const a = el('a', { href: URL.createObjectURL(blob), download: r.filename }); document.body.append(a); a.click(); a.remove();
  toast(`Saved ${r.filename} (${fmtSize(r.size)}) to your downloads.`);
}
async function installPack(file) {
  const body = { data: b64(await file.arrayBuffer()) };
  const rep = await api('/api/packs/inspect', body);
  const m = rep.manifest;
  const lines = [`${m.name} v${m.version}${m.author ? ' by ' + m.author : ''}`, m.description || '',
    rep.relation === 'new' ? 'Not installed yet.' : rep.relation === 'update' ? `Updates the installed v${rep.installedVersion}.` : rep.relation === 'same' ? 'Same version is already installed (reinstalls).' : `Older than the installed v${rep.installedVersion}.`,
    ...rep.mods.map(x => `• ${x.name}: ${x.hooks.length} hook(s), ${x.commands.length} command(s)${x.exists ? ' (replaces the installed file)' : ''}`)].filter(Boolean);
  const notes = [...rep.missingDepends.map(d => 'Needs package: ' + d), ...rep.conflictsWith.map(c => 'Conflicts with: ' + c),
    ...rep.mods.flatMap(x => x.overlaps.map(o => `${x.name} overlaps ${o.mod} (${[...o.hooks, ...o.commands.map(c => 'command ' + c)].join(', ')})`)), ...rep.risky];
  if (!await ask('Install this package?', lines, 'Install', notes)) return;
  for (let t = 0; t < 6; t++) {
    try { const r = await api('/api/packs/install', body); toast(`Installed ${m.name} (${r.installed.length} mod${r.installed.length > 1 ? 's' : ''}). They load within a couple of seconds.`); await refresh(true); await loadPacks(); return; }
    catch (e) {
      const k = e.data?.overridable;
      const key = { overwrite: 'overwrite', risk: 'acceptRisk', conflicts: 'acceptConflicts', downgrade: 'acceptDowngrade' }[k];
      if (!key || !await ask(e.message, ['Continue anyway?'], 'Continue', e.data.issues)) { if (key) return; throw e; }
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
$('#logPause').onclick = e => { paused = !paused; e.target.classList.toggle('on', paused); e.target.textContent = paused ? 'Paused' : 'Pause'; if (!paused) loadLog(); };
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

refresh(true).then(loadLog);
setInterval(() => { if (!document.hidden) { refresh(); loadLog(); } }, 2000);

// the shared UI helpers load a moment after this script; redraw the empty states once they are there
(function waitForge(n) { if (window.Forge && Forge.empty) { try { if (data) renderList(); const e = $('#modEdit'); if (!current && e.firstElementChild && e.firstElementChild.className === 'empty') e.replaceChildren(emptyState({ icon: 'scroll', title: 'Pick a mod', text: 'Choose one on the left to read and edit its source. Use the switch beside a name to turn it on or off.' })); } catch (e) { /* cosmetic */ } } else if (n < 60) setTimeout(waitForge, 50, n + 1); })(0);
