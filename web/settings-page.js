'use strict';
// Central Settings page. Reads /api/settings (schema read from the mods' Lua source + stored values) and writes through
// /api/settings/set. The server decides how (settings.ini when the game is off, the test bridge when it runs).
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
function toast(msg, bad, undo) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, undo ? { type: bad ? 'bad' : 'ok', action: { label: 'Undo', onClick: undo } } : !!bad);
  const t = $('#toast');
  t.replaceChildren(el('span', { textContent: msg }));
  if (undo) t.append(el('button', { textContent: 'Undo', onclick: () => { t.className = ''; undo(); } }));
  t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 8000 : undo ? 9000 : 3500);
}

let build = new URLSearchParams(location.search).get('build') === '64' ? '64' : '32';
let S = null;            // last state from the server
let sel = null;          // selected mod id
let query = '';
let onlyMod = false;
let capturing = null;    // key capture in progress
const rows = new Map();  // "mod.key" -> { row, s, m, update() }

const fmtVal = (s, v) => s.type === 'bool' ? (v ? 'on' : 'off') : s.type === 'number' ? String(+(+v).toPrecision(6)) : String(v);
const same = (a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a)) : a === b;
const hay = (m, s) => (m.label + ' ' + m.mod + ' ' + s.key + ' ' + s.label + ' ' + (s.desc || '') + ' ' + (s.group || '') + ' ' + (s.options || []).join(' ')).toLowerCase();
const terms = () => query.toLowerCase().split(/\s+/).filter(Boolean);
const hits = (m, s) => { const t = terms(); if (!t.length) return true; const h = hay(m, s); return t.every(x => h.includes(x)); };
const visible = (m, s) => hits(m, s) && (!onlyMod || s.modified);

function hl(text) {
  const t = terms();
  if (!t.length) return text;
  const lower = text.toLowerCase(), marks = [];
  for (const x of t) { let i = lower.indexOf(x); while (i >= 0) { marks.push([i, i + x.length]); i = lower.indexOf(x, i + x.length); } }
  if (!marks.length) return text;
  marks.sort((a, b) => a[0] - b[0]);
  const out = []; let at = 0;
  for (const [a, b] of marks) { if (b <= at) continue; const from = Math.max(a, at); if (from > at) out.push(text.slice(at, from)); out.push(el('span', { className: 'hl', textContent: text.slice(from, b) })); at = b; }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

// ---------------------------------------------------------------- writing
let undoStack = null;
async function send(changes, label) {
  const r = await api('/api/settings/set', { build, changes });
  if (r.rejected && r.rejected.length) throw new Error(r.rejected.slice(0, 2).map(x => `${x.mod}.${x.key} ${x.why}`).join('; '));
  const how = r.via === 'live' ? 'applied in the running game' : r.via === 'file' ? 'saved to settings.ini' : 'nothing to change';
  if (r.applied.length) {
    const back = r.applied.map(a => ({ mod: a.mod, key: a.key, value: a.previous === undefined ? null : a.previous }));
    toast(`${label || 'Changed'}: ${how}`, false, () => run(() => send(back, 'Undone')).then(() => refresh(true)));
  } else toast(`${label || 'Changed'}: already so`, false);
  return r;
}
async function run(fn) { try { return await fn(); } catch (e) { toast(e.message, true); await refresh(true).catch(() => {}); } }

async function setOpt(entry, value) {
  const { s, m } = entry;
  const r = await run(() => send([{ mod: m.mod, key: s.key, value }], value === null ? `${s.label} reset` : s.label));
  if (!r) return;
  const a = r.applied.find(x => x.mod === m.mod && x.key === s.key);
  if (a) {
    s.stored = a.value !== null;
    s.value = a.value === null ? s.default : a.value;
    s.modified = a.value === null ? false : !s.inferred ? !same(s.value, s.default) : true;
    entry.update(true);
    recount();
  } else await refresh(true);
}

// ---------------------------------------------------------------- controls
const keyFromEvent = e => {
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c[3];
  const digits = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  if (/^Digit\d$/.test(c)) return digits[+c[5]];
  if (/^Numpad\d$/.test(c)) return 'NumPad' + digits[+c[6]];
  if (/^F\d{1,2}$/.test(c)) return c;
  const map = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Space: 'SpaceBar', Enter: 'Enter', NumpadEnter: 'Enter', Backspace: 'BackSpace', Tab: 'Tab', Insert: 'Insert', Delete: 'Delete',
    Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', CapsLock: 'CapsLock', Minus: 'Underscore', Equal: 'Equals', Comma: 'Comma', Period: 'Period', Slash: 'Slash', Backslash: 'Backslash',
    Semicolon: 'Semicolon', Quote: 'Quote', BracketLeft: 'LeftBracket', BracketRight: 'RightBracket', Backquote: 'Tilde', ShiftLeft: 'LeftShift', ShiftRight: 'RightShift',
    ControlLeft: 'LeftControl', ControlRight: 'RightControl', AltLeft: 'LeftAlt', AltRight: 'RightAlt', NumpadAdd: 'Add', NumpadSubtract: 'Subtract', NumpadMultiply: 'Multiply', NumpadDivide: 'Divide', NumpadDecimal: 'Decimal' };
  return map[c] || null;
};
const toHex = v => /^#/.test(v) ? v.toLowerCase() : '#' + String(v).split(',').map(x => Math.max(0, Math.min(255, +x || 0)).toString(16).padStart(2, '0')).join('');
const fromHex = (hex, like) => /,/.test(like) ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',') : hex.toLowerCase();

function control(entry, locked) {
  const { s } = entry;
  const dis = locked;
  const put = v => setOpt(entry, v);
  const wrap = el('div', { className: 'ctrl' });
  let sync = () => {};
  switch (s.ui) {
    case 'toggle': {
      const cb = el('input', { type: 'checkbox', disabled: dis, onchange: () => put(cb.checked), ariaLabel: s.label });
      const state = el('span', { className: 'val' });
      wrap.append(el('label', { className: 'sw' }, cb, el('i')), state);
      sync = () => { cb.checked = !!s.value; state.textContent = s.value ? 'On' : 'Off'; };
      break;
    }
    case 'slider': {
      const r = el('input', { type: 'range', min: s.min, max: s.max, step: s.step, disabled: dis, ariaLabel: s.label });
      const n = el('input', { type: 'number', min: s.min, max: s.max, step: s.step, disabled: dis, ariaLabel: s.label + ' value' });
      r.oninput = () => { n.value = r.value; };
      r.onchange = () => put(+r.value);
      n.onchange = () => { if (n.value === '' || !isFinite(+n.value)) { sync(); return; } put(Math.max(s.min, Math.min(s.max, +n.value))); };
      wrap.append(r, n);
      sync = () => { r.value = s.value; n.value = s.type === 'number' ? +(+s.value).toPrecision(6) : s.value; };
      break;
    }
    case 'number': {
      const n = el('input', { type: 'number', step: s.step || 'any', disabled: dis, ariaLabel: s.label });
      if (s.min !== undefined && s.min !== null) n.min = s.min;
      if (s.max !== undefined && s.max !== null) n.max = s.max;
      n.onchange = () => { if (n.value === '' || !isFinite(+n.value)) { sync(); return; } put(+n.value); };
      wrap.append(n);
      sync = () => { n.value = s.value; };
      break;
    }
    case 'dropdown': {
      const sl = el('select', { disabled: dis, ariaLabel: s.label, onchange: () => put(sl.value) }, ...s.options.map(o => el('option', { value: o, textContent: o })));
      wrap.append(sl);
      sync = () => { sl.value = s.value; };
      break;
    }
    case 'radio': {
      const seg = el('div', { className: 'seg', role: 'radiogroup', ariaLabel: s.label });
      const btns = s.options.map(o => el('button', { type: 'button', textContent: o, disabled: dis, onclick: () => put(o) }));
      seg.append(...btns);
      wrap.append(seg);
      sync = () => btns.forEach(b => { b.className = b.textContent === String(s.value) ? 'on' : ''; b.setAttribute('aria-pressed', b.className === 'on'); });
      break;
    }
    case 'color': {
      const c = el('input', { type: 'color', className: 'col', disabled: dis, ariaLabel: s.label });
      const t = el('input', { type: 'text', disabled: dis, maxLength: 11, style: 'max-width:110px', ariaLabel: s.label + ' (text)' });
      c.onchange = () => put(fromHex(c.value, s.default));
      t.onchange = () => put(t.value.trim());
      wrap.append(c, t);
      sync = () => { c.value = toHex(s.value); t.value = s.value; };
      break;
    }
    case 'key': {
      const b = el('button', { type: 'button', className: 'keyb', disabled: dis, ariaLabel: s.label + ': click to set a key' });
      const stop = () => { capturing = null; b.classList.remove('cap'); sync(); document.removeEventListener('keydown', onKey, true); b.removeEventListener('blur', stop); };
      const onKey = e => {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') return stop();
        const k = keyFromEvent(e);
        if (!k) return;
        stop(); put(k);
      };
      b.onclick = () => { if (capturing) return; capturing = entry; b.classList.add('cap'); b.textContent = 'Press a key… (Esc cancels)'; document.addEventListener('keydown', onKey, true); b.addEventListener('blur', stop); };
      const clr = el('button', { type: 'button', className: 'ghost', textContent: 'Clear', disabled: dis, title: 'No key', onclick: () => put('') });
      wrap.append(b, clr);
      sync = () => { if (!b.classList.contains('cap')) b.textContent = s.value === '' ? '(none)' : s.value; };
      break;
    }
    default: {
      const t = el('input', { type: 'text', maxLength: 200, disabled: dis, ariaLabel: s.label, onchange: () => put(t.value) });
      wrap.append(t);
      sync = () => { t.value = s.value; };
    }
  }
  entry.sync = sync;
  sync();
  return wrap;
}

function optionRow(m, s, locked) {
  const entry = { m, s };
  const lab = el('div', { className: 'lab' });
  const dfl = el('div', { className: 'df' });
  lab.append(el('b', {}, ...[].concat(hl(s.label)), ' ', el('code', {}, ...[].concat(hl(s.key)))));
  if (s.desc) lab.append(el('div', { className: 'd' }, ...[].concat(hl(s.desc))));
  lab.append(dfl);
  const inv = el('div', { className: 'inv' });
  lab.append(inv);
  const rs = el('button', { className: 'rs', textContent: '↺', title: 'Back to the default', ariaLabel: 'Reset ' + s.label, onclick: () => setOpt(entry, null) });
  const row = el('div', { className: 'opt' + (locked ? ' locked' : '') });
  const c = control(entry, locked);
  row.append(lab, c, rs);
  entry.row = row;
  entry.update = () => {
    row.classList.toggle('mod', !!s.modified);
    row.classList.toggle('stored', !!s.stored);
    dfl.textContent = s.inferred ? 'Not declared by any mod file (value from settings.ini)' : (s.modified ? 'Changed. Default: ' : 'Default: ') + fmtVal(s, s.default) +
      (s.min !== undefined && s.max !== undefined && s.min !== null ? `  (range ${s.min} to ${s.max})` : '');
    inv.textContent = s.invalid ? s.invalid + ' (the game uses the default)' : '';
    entry.sync();
  };
  entry.update();
  rows.set(m.mod + '.' + s.key, entry);
  return row;
}

// ---------------------------------------------------------------- groups
function groupsOf(m, list) {
  const named = new Map();
  const plain = [];
  for (const s of list) { if (s.group) { if (!named.has(s.group)) named.set(s.group, []); named.get(s.group).push(s); } else plain.push(s); }
  if (!named.size && m.settings.length >= 6) {   // no explicit groups: group by key prefix (boss_*, rush_*), the rest under General
    const pre = new Map();
    for (const s of m.settings) { const p = s.key.includes('_') ? s.key.split('_')[0] : null; if (p) pre.set(p, (pre.get(p) || 0) + 1); }
    const out = new Map([['General', []]]);
    for (const s of list) {
      const p = s.key.includes('_') ? s.key.split('_')[0] : null;
      const g = p && pre.get(p) >= 2 ? p[0].toUpperCase() + p.slice(1) : 'General';
      if (!out.has(g)) out.set(g, []);
      out.get(g).push(s);
    }
    return [...out].filter(([, v]) => v.length);
  }
  const out = [];
  if (plain.length) out.push([named.size ? 'General' : '', plain]);
  for (const [g, v] of named) out.push([g, v]);
  return out;
}

// ---------------------------------------------------------------- render
function recount() {
  if (!S) return;
  for (const m of S.mods) m.modified = m.settings.filter(s => s.modified).length;
  S.counts.modified = S.mods.reduce((n, m) => n + m.modified, 0);
  renderSide();
}

function renderSide() {
  const list = $('#mods');
  const pos = list.scrollTop;
  list.replaceChildren();
  for (const m of S.mods) {
    const n = query || onlyMod ? m.settings.filter(s => visible(m, s)).length : m.settings.length;
    const it = el('div', { className: 'mi' + (m.mod === sel && !query ? ' sel' : '') + (n === 0 ? ' empty' : ''), role: 'option', tabIndex: 0, ariaSelected: m.mod === sel,
      onclick: () => { if (query) { query = ''; $('#q').value = ''; } sel = m.mod; renderPanel(); renderSide(); },
      onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); it.click(); } } },
      el('div', { className: 'n' }, m.label, el('small', {}, m.mod + (m.inferred ? ' (stored only)' : ''))),
      m.modified ? el('span', { className: 'badge mod', title: m.modified + ' changed from default', textContent: m.modified }) : null,
      query || onlyMod ? el('span', { className: 'badge hit', title: 'matching options', textContent: n }) : el('span', { className: 'badge', title: 'options', textContent: m.settings.length }));
    list.append(it);
  }
  list.scrollTop = pos;
  $('#foot').textContent = `${S.counts.mods} mods, ${S.counts.settings} options, ${S.counts.modified} changed`;
}

function renderNotes() {
  const n = $('#notes');
  n.replaceChildren();
  if (S.note) n.append(el('div', { className: 'note bad' }, S.note));
  if (!S.loaderInstalled) n.append(el('div', { className: 'note' }, `The ${S.build}-bit mod loader is not installed here; settings are still stored in its settings.ini and apply once it is.`));
  if (S.writeMode === 'live') n.append(el('div', { className: 'note' }, 'The game is running: changes go to the game through the test bridge and apply at once.', el('small', {}, 'The game only answers while its window is in the foreground.')));
  if (S.warnings.length) {
    const d = el('details', { className: 'note' }, el('summary', {}, `${S.warnings.length} mod source note(s): some options could not be read from the Lua files`));
    d.append(...S.warnings.slice(0, 20).map(w => el('small', {}, w)));
    n.append(d);
  }
}

function renderPanel() {
  rows.clear();
  const panel = $('#panel');
  panel.replaceChildren();
  const locked = !S.canWrite;
  const searching = terms().length > 0 || onlyMod;
  const mods = searching ? S.mods : S.mods.filter(m => m.mod === sel);
  if (!S.mods.length) { panel.append(window.Forge && Forge.empty ? Forge.empty({ icon: 'plug', title: 'No mod options yet', text: `No mod in the ${S.build}-bit mods folder has declared settings. Options show up here as soon as a Lua mod calls forge.settings.declare.`, actions: [{ label: 'Open Mods', href: 'mods.html', primary: true }, { label: 'Browse Workshop', href: 'workshop.html' }] }) : el('div', { className: 'none' }, `No mod declares settings yet in the ${S.build}-bit mods folder.`)); return; }
  let shown = 0;
  for (const m of mods) {
    const list = m.settings.filter(s => visible(m, s));
    if (!list.length && searching) continue;
    shown += list.length;
    const head = el('h2', { className: 'mt' }, ...[].concat(hl(m.label)), el('small', {}, `${m.mod}${m.file ? ' · ' + m.file : ''} · ${m.settings.length} options${m.modified ? ' · ' + m.modified + ' changed' : ''}`));
    panel.append(head);
    const tools = el('div', { className: 'mh' },
      el('button', { className: 'ghost', textContent: 'Reset this mod', disabled: locked || !m.settings.some(s => s.stored), title: 'Remove every stored value of this mod (back to defaults)', onclick: () => resetMod(m) }),
      el('button', { className: 'ghost', textContent: 'Export this mod', title: 'Download this mod\'s settings', onclick: () => exportJson(m.mod) }));
    panel.append(tools);
    for (const [g, items] of groupsOf(m, list)) {
      if (g) panel.append(el('div', { className: 'grp', textContent: g }));
      for (const s of items) panel.append(optionRow(m, s, locked));
    }
  }
  if (!shown) panel.append(el('div', { className: 'none' }, searching ? 'No option matches.' : 'This mod has no options.'));
}

function renderBar() {
  const g = $('#pGame'), w = $('#pWrite');
  g.textContent = S.gameRunning ? 'Game: running' : 'Game: not running'; g.className = 'pill ' + (S.gameRunning ? 'warn' : '');
  w.textContent = S.writeMode === 'live' ? 'Changes: live in the game' : S.writeMode === 'file' ? 'Changes: saved to settings.ini' : 'Changes: blocked';
  w.className = 'pill ' + (S.writeMode === 'blocked' ? 'bad' : 'ok');
  $('#build').value = S.build;
  const p = $('#prof'), keep = p.value;
  p.replaceChildren(el('option', { value: '', textContent: '(choose…)' }));
  if (S.profiles.length) p.append(el('optgroup', { label: 'Your profiles' }, ...S.profiles.map(x => el('option', { value: 'p:' + x.id, textContent: (x.active ? '★ ' : '') + x.name + `  (${x.options})` }))));
  p.append(el('optgroup', { label: 'Built-in presets' }, ...S.builtin.map(x => el('option', { value: 'b:' + x.id, textContent: x.name, title: x.desc }))));
  p.value = keep && [...p.options].some(o => o.value === keep) ? keep : (S.profiles.find(x => x.active) ? 'p:' + S.profiles.find(x => x.active).id : '');
  const dis = !S.canWrite;
  for (const id of ['#profApply', '#btnResetAll', '#btnImport']) $(id).disabled = dis;
  $('#btnCopy').textContent = 'Copy to ' + (S.build === '32' ? '64' : '32') + '-bit';
}

function renderAll() { renderBar(); renderNotes(); renderSide(); renderPanel(); }

let rev = null, busy = false;
async function refresh(force) {
  if (busy) return;
  busy = true;
  try {
    const s = await api('/api/settings?build=' + build);
    if (!force && s.rev === rev) return;
    rev = s.rev; S = s;
    if (!sel || !S.mods.some(m => m.mod === sel)) sel = (S.mods.find(m => m.modified) || S.mods[0] || {}).mod || null;
    renderAll();
  } finally { busy = false; }
}

// ---------------------------------------------------------------- dialogs and actions
function dialog(title, body, buttons) {
  const d = $('#dlg');
  d.replaceChildren(el('h3', { textContent: title }), body, el('div', { className: 'btns' }, ...buttons.map(b => el('button', { textContent: b.text, className: b.primary ? 'primary' : 'ghost', id: b.id, onclick: async () => { const keep = await b.onclick?.(d); if (keep !== 'keep') d.close(); } }))));
  if (!d.open) d.showModal();
  return d;
}
const closeBtn = { text: 'Close' };
function changeTable(items) {
  const t = el('table', { className: 'tableish' }, el('tr', {}, el('th', { textContent: 'Option' }), el('th', { textContent: 'Now' }), el('th', { textContent: 'New' })));
  for (const c of items.slice(0, 300)) t.append(el('tr', {}, el('td', { textContent: `${c.mod}.${c.key}` }), el('td', { textContent: c.from === null || c.from === undefined ? '(default)' : String(c.from) }), el('td', { textContent: c.to === null || c.to === undefined ? '(default)' : String(c.to) })));
  return el('div', { className: 'scroll' }, t);
}
function previewBody(r, intro) {
  const b = el('div', {}, el('p', { textContent: intro }));
  b.append(el('p', { textContent: `${r.changes.length} option(s) would change, ${r.unchanged} already match.` }));
  if (r.changes.length) b.append(changeTable(r.changes));
  if (r.rejected && r.rejected.length) b.append(el('p', { style: 'color:var(--red)', textContent: `${r.rejected.length} entry/entries skipped: ` + r.rejected.slice(0, 5).map(x => `${x.mod}.${x.key} (${x.why})`).join(', ') + (r.rejected.length > 5 ? '…' : '') }));
  return b;
}

async function resetMod(m) {
  const r = await run(() => api('/api/settings/reset', { build, mod: m.mod, dryRun: true }));
  if (!r) return;
  dialog(`Reset ${m.label}?`, el('p', { textContent: `${r.count} stored value(s) of this mod are removed; the mod uses its defaults again.` }), [closeBtn,
    { text: 'Reset', primary: true, onclick: async () => { const x = await run(() => api('/api/settings/reset', { build, mod: m.mod })); if (x) { toast(`${m.label} reset (${x.via === 'live' ? 'in the game' : 'settings.ini'})`); await refresh(true); } } }]);
}
function resetAll() {
  run(() => api('/api/settings/reset', { build, dryRun: true })).then(r => {
    if (!r) return;
    dialog('Reset every option?', el('p', { textContent: `${r.count} stored value(s) across all mods are removed. A copy of settings.ini is kept in data\\settings-backups.` }), [closeBtn,
      { text: 'Reset all', primary: true, onclick: async () => { const x = await run(() => api('/api/settings/reset', { build })); if (x) { toast('Everything is back to defaults'); await refresh(true); } } }]);
  });
}

async function exportJson(mod) {
  const doc = await run(() => api(`/api/settings/export?build=${build}${mod ? '&mod=' + encodeURIComponent(mod) : ''}`));
  if (!doc) return;
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })), download: `forge-settings-${mod || 'all'}-${build}bit.json` });
  document.body.append(a); a.click(); a.remove();
  toast(`Exported ${Object.values(doc.values).reduce((n, kv) => n + Object.keys(kv).length, 0)} option(s)`);
}

function importDialog(preset) {
  const ta = el('textarea', { placeholder: 'Paste a Forge settings JSON here, or choose a file', spellcheck: false, value: preset ? JSON.stringify(preset, null, 2) : '' });
  const file = el('input', { type: 'file', accept: '.json,application/json', onchange: async () => { if (file.files[0]) ta.value = await file.files[0].text(); } });
  const mode = el('select', {}, el('option', { value: 'merge', textContent: 'Merge (change only what the file lists)' }), el('option', { value: 'replace', textContent: 'Replace (also reset what the file does not list)' }));
  const out = el('div');
  const parse = () => { try { return JSON.parse(ta.value); } catch { throw new Error('That is not valid JSON.'); } };
  let ready = null;
  const d = dialog('Import settings', el('div', {}, el('label', { className: 'f' }, 'File ', file), ta, el('label', { className: 'f' }, 'Mode ', mode), out), [closeBtn,
    { text: 'Preview', onclick: async () => {
      const r = await run(() => api('/api/settings/import', { build, data: parse(), mode: mode.value, dryRun: true }));
      if (!r) return 'keep';
      out.replaceChildren(previewBody(r, 'This is a preview. Nothing is written yet.')); ready = r.changes.length > 0;
      d.querySelector('#impGo').disabled = !ready;
      return 'keep';
    } },
    { text: 'Import', primary: true, id: 'impGo', onclick: async () => {
      const r = await run(() => api('/api/settings/import', { build, data: parse(), mode: mode.value }));
      if (!r) return 'keep';
      toast(`Imported ${r.applied.length} option(s) (${r.via === 'live' ? 'live in the game' : 'settings.ini'})`); await refresh(true);
    } }]);
  d.querySelector('#impGo').disabled = true;
  ta.oninput = () => { d.querySelector('#impGo').disabled = true; };
}

async function copyOther() {
  const to = build === '32' ? '64' : '32';
  const doc = await run(() => api(`/api/settings/export?build=${build}`));
  if (!doc) return;
  const r = await run(() => api('/api/settings/import', { build: to, data: doc, mode: 'merge', dryRun: true }));
  if (!r) return;
  dialog(`Copy to the ${to}-bit build`, previewBody(r, `Changed options are copied from the ${build}-bit settings into the ${to}-bit settings.`), [closeBtn,
    { text: 'Copy', primary: true, onclick: async () => { const x = await run(() => api('/api/settings/import', { build: to, data: doc, mode: 'merge' })); if (x) toast(`Copied ${x.applied.length} option(s) to the ${to}-bit build`); } }]);
}

async function profApply() {
  const v = $('#prof').value;
  if (!v) return toast('Choose a profile or preset first', true);
  const body = v.startsWith('b:') ? { builtin: v.slice(2) } : { id: v.slice(2) };
  const r = await run(() => api('/api/settings/profile', { build, action: 'apply', dryRun: true, ...body }));
  if (!r) return;
  dialog(`Apply "${r.name}"?`, previewBody(r, v.startsWith('b:') ? 'Built-in presets change only the options they list (mods you do not have are skipped).' : 'A profile sets the saved options and puts the other stored options of those mods back to default.'), [closeBtn,
    { text: 'Apply', primary: true, onclick: async () => { const x = await run(() => api('/api/settings/profile', { build, action: 'apply', ...body })); if (x) { toast(`"${x.name}" applied: ${x.applied.length} option(s) (${x.via === 'live' ? 'live' : 'settings.ini'})`); await refresh(true); } } }]);
}
function profSave() {
  const name = el('input', { type: 'text', maxLength: 40, placeholder: 'Profile name, e.g. Casual', style: 'width:100%', onkeydown: e => { if (e.key === 'Enter') $('#psGo').click(); } });
  const over = el('input', { type: 'checkbox' });
  dialog('Save the current settings as a profile', el('div', {}, el('p', { textContent: `Saves the ${S.counts.modified} changed option(s) of the ${build}-bit build into data\\setting-profiles. A profile works for both builds.` }), name,
    el('label', { className: 'f' }, over, ' Replace a profile with the same name')), [closeBtn,
    { text: 'Save', primary: true, id: 'psGo', onclick: async () => {
      try {
        const r = await api('/api/settings/profile', { build, action: 'save', name: name.value, overwrite: over.checked });
        toast(`Profile "${r.name}" saved (${r.options} option(s))`); await refresh(true);
      } catch (e) { toast(e.message, true); return 'keep'; }
    } }]);
  setTimeout(() => name.focus(), 50);
}
function profDel() {
  const v = $('#prof').value;
  if (!v.startsWith('p:')) return toast('Choose one of your own profiles to delete', true);
  const name = $('#prof').selectedOptions[0].textContent.replace(/^★ /, '').replace(/\s+\(\d+\)$/, '');
  dialog('Delete profile?', el('p', { textContent: `"${name}" is deleted. Your current settings are not changed.` }), [closeBtn,
    { text: 'Delete', primary: true, onclick: async () => { const x = await run(() => api('/api/settings/profile', { build, action: 'delete', id: v.slice(2) })); if (x) { toast('Profile deleted'); await refresh(true); } } }]);
}

// ---------------------------------------------------------------- wiring
$('#build').onchange = () => { build = $('#build').value; history.replaceState(null, '', '?build=' + build); rev = null; sel = null; refresh(true).catch(e => toast(e.message, true)); };
$('#q').oninput = () => { query = $('#q').value; renderSide(); renderPanel(); };
$('#onlyMod').onchange = () => { onlyMod = $('#onlyMod').checked; renderSide(); renderPanel(); };
$('#profApply').onclick = profApply; $('#profSave').onclick = profSave; $('#profDel').onclick = profDel;
$('#btnExport').onclick = () => exportJson(); $('#btnImport').onclick = () => importDialog(); $('#btnCopy').onclick = copyOther; $('#btnResetAll').onclick = resetAll;
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !capturing) { e.preventDefault(); $('#q').focus(); } });

refresh(true).catch(e => toast(e.message, true));
setInterval(() => {
  if (document.hidden || $('#dlg').open || capturing || document.activeElement && document.activeElement.closest && document.activeElement.closest('.opt')) return;
  refresh(false).catch(() => {});
}, 2500);

// the shared UI helpers load a moment after this script; redraw the empty states once they are there
(function waitForge(n) { if (window.Forge && Forge.empty) { try { if (S && !S.mods.length) renderPanel(); } catch (e) { /* cosmetic */ } } else if (n < 60) setTimeout(waitForge, 50, n + 1); })(0);
