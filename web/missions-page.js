'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
// Toasts, dialogs and empty states come from the shared design system (ui.js, loaded by nav.js); plain fallbacks keep the page usable without it.
function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, bad ? 'bad' : 'ok');
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3500);
}
function ask(message, title, label, danger) {
  if (window.Forge && Forge.confirm) return Forge.confirm({ title: title || 'Are you sure?', message, confirmLabel: label || 'Continue', danger: !!danger });
  return Promise.resolve(confirm(message));
}
function whenUI(cb) {
  const ok = () => window.Forge && Forge.loaded;
  if (ok()) return cb();
  const t0 = Date.now(), t = setInterval(() => { if (ok() || Date.now() - t0 > 3000) { clearInterval(t); cb(); } }, 25);
}
function emptyState(o) {
  if (window.Forge && Forge.empty) return Forge.empty(o);
  const d = document.createElement('div'); d.className = 'empty'; d.textContent = o.title + (o.text ? '. ' + o.text : ''); return d;
}
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}

let data = null;
let sel = null; // { kind: 'stock'|'custom', tag }
let form = null; // { mode: 'clone'|'edit', base, tag(original, for edit), values }
let valTimer = 0;

const modeName = gi => gi ? gi.replace(/^.*\./, '').replace(/^GameInfo_?/i, '') || gi : 'Normal';
const stockByTag = tag => data.stock.find(e => e.EntryIdentifierTag === tag);

async function load(keep) {
  data = await api('/api/missions');
  renderStatus(); renderFilters(); renderList();
  if (!keep) renderEditor();
}
function renderStatus() {
  const m = data.missions, s = $('#status');
  s.textContent = `${m.count} custom` + (m.pending ? ' · not applied yet' : m.count ? ' · applied' : '');
  s.className = 'pill' + (m.pending ? ' dirty' : '');
  $('#sub').textContent = `${data.stock.length} stock missions · language ${data.language}`;
}
let filtersDone = false;
function renderFilters() {
  if (filtersDone) return;
  filtersDone = true;
  $('#fMode').replaceChildren(el('option', { value: '', textContent: 'All modes' }), el('option', { value: '\u0001', textContent: 'Normal' }),
    ...data.modes.map(m => el('option', { value: m, textContent: modeName(m) })));
  $('#fMap').replaceChildren(el('option', { value: '', textContent: 'All maps' }),
    ...data.stockFiles.map(f => el('option', { value: f, textContent: f.replace(/\.udk$/i, '') })));
}
function matches(e) {
  const q = $('#search').value.trim().toLowerCase(), m = $('#fMode').value, f = $('#fMap').value;
  if (m && (m === '\u0001' ? e.GameInfoClassOverride : e.GameInfoClassOverride !== m)) return false;
  if (f && e.LevelFileName !== f) return false;
  return !q || [e.LevelFriendlyName, e.EntryIdentifierTag, e.LevelFileName, e.GameInfoClassOverride].some(s => (s || '').toLowerCase().includes(q));
}
function row(e, kind, bad) {
  const tag = e.EntryIdentifierTag;
  return el('div', {
    className: 'row' + (sel && sel.kind === kind && sel.tag === tag ? ' sel' : ''),
    onclick: () => { sel = { kind, tag }; kind === 'custom' ? openCustom(tag) : openStock(tag); renderList(); },
  }, kind === 'custom' ? el('span', { className: 'dot' }) : null,
  el('div', { className: 't' }, el('div', { textContent: e.LevelFriendlyName || tag }),
    el('small', { textContent: `${tag} · ${(e.LevelFileName || '').replace(/\.udk$/i, '')} · ${modeName(e.GameInfoClassOverride)}${bad ? ' · PROBLEM' : ''}` })));
}
function renderList() {
  const nodes = [];
  nodes.push(el('div', { className: 'group', textContent: `Your missions (${data.custom.length})` }));
  if (!data.custom.length) nodes.push(el('div', { className: 'note', textContent: 'None yet. Pick a stock mission and press "Clone as new mission".' }));
  for (const c of data.custom) if (matches(c.set)) nodes.push(row({ ...stockByTag(c.base), ...c.set }, 'custom', c.errors.length));
  nodes.push(el('div', { className: 'group', textContent: 'Stock missions' }));
  for (const e of data.stock) if (matches(e)) nodes.push(row(e, 'stock'));
  $('#mList').replaceChildren(...nodes);
}

// ---- editor ----
function revealEditor(sel) { if (window.matchMedia && matchMedia('(max-width: 760px)').matches) { const n = document.querySelector(sel); if (n) n.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }
function openStock(tag) {
  const e = stockByTag(tag);
  const grid = Object.entries(data.fields).filter(([k]) => e[k] !== undefined && k !== 'LevelDescription')
    .map(([k, f]) => el('span', { className: 'stat' }, f.label, el('b', { textContent: String(e[k]) === '' ? '(blank)' : String(e[k]) })));
  $('#mEdit').replaceChildren(
    el('div', { className: 'mhead' }, el('h2', { textContent: e.LevelFriendlyName }), el('span', { className: 'tag', textContent: tag }),
      el('button', { className: 'primary', textContent: 'Clone as new mission', onclick: () => startClone(tag) })),
    el('div', { className: 'note', textContent: e.LevelDescription || '' }),
    el('div', { className: 'stats' }, ...grid));
  revealEditor('#mEdit');
}
const suggestTag = () => {
  const used = new Set([...data.stock, ...data.custom.map(c => c.set)].map(e => e.EntryIdentifierTag));
  for (let i = 1; i < 100; i++) { const t = 'XM' + String(i).padStart(2, '0'); if (!used.has(t)) return t; }
  return 'XMNEW';
};
function startClone(base) {
  const e = stockByTag(base);
  const values = {};
  for (const k of Object.keys(data.fields)) if (e[k] !== undefined) values[k] = e[k];
  values.EntryIdentifierTag = suggestTag();
  values.LevelFriendlyName = e.LevelFriendlyName + ' (custom)';
  values.AlwaysUnlocked = true;
  form = { mode: 'clone', base, values, orig: { ...values } };
  sel = null; renderList(); renderForm(); validateSoon(); revealEditor('#mEdit');
}
function openCustom(tag) {
  const c = data.custom.find(x => x.set.EntryIdentifierTag === tag);
  const e = stockByTag(c.base);
  const values = {};
  for (const k of Object.keys(data.fields)) if (e[k] !== undefined) values[k] = e[k];
  Object.assign(values, c.set);
  values.AlwaysUnlocked = c.set.AlwaysUnlocked !== undefined ? c.set.AlwaysUnlocked : true;
  const orig = { ...values };
  form = { mode: 'edit', base: c.base, tag, values, orig };
  renderForm(); validateSoon();
}

function control(k, f) {
  const v = form.values[k];
  const set = val => { form.values[k] = val; fieldClass(k); validateSoon(); };
  if (f.type === 'bool') return el('input', { type: 'checkbox', checked: !!v, onchange: e => set(e.target.checked) });
  if (f.type === 'int' || f.type === 'float') return el('input', { type: 'number', value: v, min: f.min, max: f.max, step: f.type === 'int' ? 1 : 'any', oninput: e => set(e.target.value === '' ? '' : +e.target.value) });
  if (k === 'GameInfoClassOverride') {
    const s = el('select', { onchange: e => set(e.target.value) }, el('option', { value: '', textContent: 'Normal campaign (blank)' }),
      ...data.modes.map(m => el('option', { value: m, textContent: `${modeName(m)}  (${m})` })));
    s.value = v || '';
    return s;
  }
  if (k === 'LevelFileName') return el('input', { type: 'text', value: v || '', oninput: e => set(e.target.value) });
  if (f.multiline) return el('textarea', { value: v || '', oninput: e => set(e.target.value) });
  return el('input', { type: 'text', value: v || '', maxLength: f.max || 200, oninput: e => { if (k === 'EntryIdentifierTag') e.target.value = e.target.value.toUpperCase(); set(e.target.value); } });
}
function fieldClass(k) {
  const d = document.querySelector(`[data-k="${k}"]`);
  if (d) d.classList.toggle('changed', form.values[k] !== form.orig[k]);
}
function renderForm() {
  const groups = {};
  for (const [k, f] of Object.entries(data.fields)) (groups[f.group] ||= []).push([k, f]);
  const dl = el('datalist', { id: 'mapList' }, ...data.stockFiles.map(f => el('option', { value: f })), ...data.otherMaps.map(n => el('option', { value: n + '.udk' })));
  const body = [];
  for (const g of ['Identity', 'Map', 'Availability', 'Waves', 'Rewards']) {
    if (!groups[g]) continue;
    const det = el('details', { open: g !== 'Rewards' && g !== 'Availability' || false });
    det.open = g === 'Identity' || g === 'Map' || g === 'Waves';
    det.append(el('summary', { textContent: g }));
    const inner = el('div', { className: 'body' });
    for (const [k, f] of groups[g]) {
      if (form.values[k] === undefined && f.type !== 'str') continue; // field the base entry does not have: still addable below via base
      const c = control(k, f);
      if (k === 'LevelFileName') c.setAttribute('list', 'mapList');
      inner.append(el('div', { className: 'mf', id: 'f_' + k }, el('label', { textContent: f.label, title: k }), c,
        f.help ? el('div', { className: 'h', textContent: f.help }) : null));
      inner.lastChild.dataset.k = k;
    }
    det.append(inner); body.push(det);
  }
  const base = stockByTag(form.base);
  $('#mEdit').replaceChildren(
    el('div', { className: 'mhead' },
      el('h2', { textContent: form.mode === 'clone' ? 'New mission' : 'Edit mission' }),
      el('span', { className: 'tag', textContent: `based on ${base.EntryIdentifierTag} · ${base.LevelFriendlyName}` })),
    el('div', { id: 'issues' }),
    ...body, dl,
    el('div', { className: 'mhead', style: 'margin-top:12px' },
      el('button', { id: 'saveM', className: 'primary', textContent: form.mode === 'clone' ? 'Add mission' : 'Save changes', onclick: saveForm }),
      form.mode === 'edit' ? el('button', { textContent: 'Delete mission', onclick: deleteForm }) : null,
      el('button', { className: 'ghost', textContent: 'Cancel', onclick: () => { form = null; sel = null; renderList(); renderEditor(); } })),
    el('div', { id: 'applyNote', textContent: 'Adding or changing a mission only stores it in the tool. Press "Apply to game" (game closed) to write it into the game files. Cloned missions are added at the end of the mission list.' }));
  for (const k of Object.keys(data.fields)) fieldClass(k);
}
function renderEditor() {
  if (form) return renderForm();
  $('#mEdit').replaceChildren(emptyState({ icon: 'scroll', title: 'Pick a mission', text: 'Choose a stock mission on the left and press "Clone as new mission" to make your own version, or pick one of your own missions to edit it. Nothing reaches the game until you press Apply to game.' }));
}
function payload() {
  // send only fields that differ from the base entry, plus identity fields
  const base = stockByTag(form.base), set = {};
  for (const [k, v] of Object.entries(form.values)) {
    if (v === '' && data.fields[k].type !== 'str') { set[k] = v; continue; }
    if (['EntryIdentifierTag', 'LevelFriendlyName', 'AlwaysUnlocked'].includes(k) || v !== base[k]) set[k] = v;
  }
  return { base: form.base, tag: form.tag, set };
}
function validateSoon() {
  clearTimeout(valTimer);
  valTimer = setTimeout(async () => {
    if (!form) return;
    let r;
    try {
      r = await api('/api/missions/validate', { ...payload(), ignoreTag: form.tag });
    } catch (e) { r = { errors: [e.message], warnings: [] }; }
    const box = $('#issues');
    if (!box || !form) return;
    box.replaceChildren(
      ...(r.errors.length ? [el('div', { className: 'mbox err' }, ...r.errors.map(t => el('div', { className: 'e', textContent: t })))] : []),
      ...(r.warnings.length ? [el('div', { className: 'mbox wrn' }, ...r.warnings.map(t => el('div', { className: 'w', textContent: t })))] : []));
    const b = $('#saveM'); if (b) b.disabled = !!r.errors.length;
  }, 250);
}
async function saveForm() {
  try {
    const url = form.mode === 'clone' ? '/api/missions/add' : '/api/missions/update';
    await api(url, payload());
    const tag = form.values.EntryIdentifierTag;
    toast(`Saved ${tag}. Press "Apply to game" to put it in the game.`);
    form = null; sel = { kind: 'custom', tag };
    await load(true); openCustom(tag); renderList();
  } catch (e) { toast(e.message, true); }
}
async function deleteForm() {
  if (!(await ask(`Delete the custom mission ${form.tag}? It stays in the game files until you press Apply to game.`, 'Delete this mission?', 'Delete mission', true))) return;
  try {
    await api('/api/missions/delete', { tag: form.tag });
    toast('Deleted. Press "Apply to game" to remove it from the game files.');
    form = null; sel = null; await load();
  } catch (e) { toast(e.message, true); }
}

// ---- apply / restore: the same pipeline as the main page ----
async function run(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
}
$('#install').onclick = e => run(e.target, async () => {
  const n = data.custom.filter(c => c.errors.length).length;
  if (n) throw new Error(`${n} custom mission(s) have problems. Fix or delete them first.`);
  await api('/api/install', {});
  toast('Applied to the game files. Start the game to see your missions.');
  await load(true);
});
$('#restore').onclick = e => run(e.target, async () => {
  if (!(await ask('Put the original game files back? This also removes your custom missions from the game. They stay in the tool, so you can apply them again.', 'Restore the original game?', 'Restore original', true))) return;
  await api('/api/restore', {});
  toast('Original game files restored.');
  await load(true);
});
$('#search').oninput = renderList; $('#fMode').onchange = renderList; $('#fMap').onchange = renderList;
load().catch(e => { $('#status').textContent = 'Error'; $('#mList').replaceChildren(el('div', { className: 'note bad', textContent: 'Could not load missions: ' + e.message })); toast(e.message, true); });
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && form) { e.preventDefault(); saveForm(); return; }
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $('#search').focus(); } });
whenUI(() => { if (window.Forge && Forge.registerShortcut) Forge.registerShortcut({ keys: ['/'], label: 'Search missions', group: 'This page' }); if (data && !form && !sel) renderEditor(); });
