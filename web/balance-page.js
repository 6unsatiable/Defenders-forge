'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const UI_KEY = 'forgeBalanceUI';
const ui = Object.assign({ tab: 'items', q: '', cat: '', group: '', flag: '', sort: 'z', dir: -1, sel: [], tMode: 'median', tVal: '', cQual: 0.5, cMode: 'items' }, (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; } })());
const saveUI = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* storage off */ } };
let data = null, settings = null, plan = null, shown = 200, statusInfo = null;

const whenForge = fn => { const F = (window.Forge = window.Forge || {}); if (!F.loaded && !F._q) { F._q = []; F.ready = f => { F._q.push(f); }; } F.ready(fn); }; // runs once the shared UI script (ui.js) is ready
function toast(msg, bad) {
  if (window.Forge && Forge.loaded) return Forge.toast(msg, bad ? 'bad' : 'ok');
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
  if (window.Forge && Forge.loaded) { const body = el('div', {}, ...lines.map(l => el('p', { textContent: l }))); return Forge.confirm({ title, body, confirmLabel: yes, danger: /^(Discard|Reset|Write|Undo)/.test(yes) }); }
  const d = $('#ask');
  return new Promise(resolve => {
    const done = v => { d.close(); resolve(v); };
    d.replaceChildren(el('h3', { textContent: title }), ...lines.map(l => el('p', { textContent: l })),
      el('div', { className: 'presets' }, el('button', { textContent: 'Cancel', onclick: () => done(false) }), el('button', { className: 'primary', textContent: yes, onclick: () => done(true) })));
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}
const fmt = n => n === null || n === undefined || Number.isNaN(n) ? '–' : Math.abs(n) >= 1000 ? Math.round(n).toLocaleString() : String(Math.round(n * 100) / 100);
const q2 = o => new URLSearchParams(o).toString();

// ---------------------------------------------------------------- status / header
async function loadStatus() {
  try { statusInfo = await api('/api/balance/status'); } catch { statusInfo = null; }
  const s = $('#status');
  if (!statusInfo) { s.textContent = 'Tool server not answering'; s.className = 'pill bad'; return; }
  const bits = [statusInfo.gameRunning ? 'Game running' + (statusInfo.live ? ' (Live on)' : ' (Live off)') : 'Game closed'];
  if (statusInfo.editedObjects) bits.push(statusInfo.editedObjects + ' edited object' + (statusInfo.editedObjects === 1 ? '' : 's'));
  s.textContent = bits.join(' · ');
  s.className = 'pill ' + (statusInfo.gameRunning && !statusInfo.live ? 'bad' : statusInfo.gameRunning ? 'ok' : '');
  $('#tUndo').disabled = !statusInfo.undo;
  $('#tUndo').title = statusInfo.undo ? `Undo ${statusInfo.undo.values} value(s) changed ${new Date(statusInfo.undo.at).toLocaleString()}` : 'Nothing to undo yet';
}
function updateSel() {
  $('#selPill').textContent = ui.sel.length + ' selected';
  $('#selPill').className = 'pill' + (ui.sel.length ? ' dirty' : '');
}

// ---------------------------------------------------------------- tabs
const TABS = ['items', 'curves', 'compare', 'tune', 'settings'];
function showTab(t) {
  ui.tab = TABS.includes(t) ? t : 'items'; saveUI();
  for (const b of document.querySelectorAll('#tabs button')) { const on = b.dataset.tab === ui.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
  for (const s of TABS) $('#tab-' + s).hidden = s !== ui.tab;
  guard(async () => {
    if (ui.tab === 'items') await loadItems();
    else if (ui.tab === 'curves') await drawCurves();
    else if (ui.tab === 'compare') await loadCompare();
    else if (ui.tab === 'tune') { renderTuneForm(); await loadStatus(); }
    else await loadSettingsForm();
  })();
}

// ---------------------------------------------------------------- items tab
const COLS = [['name', 'Item'], ['group', 'Group'], ['level', 'Level', 1], ['score', 'Power', 1], ['ratio', 'vs median', 1], ['z', 'Deviation', 1], ['flag', 'Status']];
function renderHead() {
  $('#thead').replaceChildren(el('tr', {}, el('th', { className: 'nosort' }), ...COLS.map(([k, label, n]) => el('th', { className: n ? 'num' : '', textContent: label + (ui.sort === k ? (ui.dir > 0 ? ' ▲' : ' ▼') : ''), title: 'Sort', tabIndex: 0, ariaSort: ui.sort === k ? (ui.dir > 0 ? 'ascending' : 'descending') : 'none', onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.currentTarget.click(); } }, onclick: () => { ui.dir = ui.sort === k ? -ui.dir : (k === 'name' || k === 'group' ? 1 : -1); ui.sort = k; saveUI(); renderRows(); renderHead(); setTimeout(() => { const h = [...document.querySelectorAll('#thead th')].find(x => x.textContent.startsWith(label)); if (h && document.activeElement === document.body) h.focus(); }); } }))));
}
async function loadItems() {
  const o = {};
  if ($('#oLevel').value) o.level = $('#oLevel').value;
  if ($('#oQual').value) o.quality = $('#oQual').value;
  data = await api('/api/balance?' + q2(o));
  settings = data.settings;
  const cats = [...new Set(data.items.map(i => i.category))].sort();
  fillSelect($('#fCat'), 'All categories', cats, ui.cat);
  fillSelect($('#fGroup'), 'All groups', data.groups.map(g => g.group), ui.group);
  $('#fFlag').value = ui.flag; $('#q').value = ui.q;
  renderHead(); renderRows(); renderGroups(); await loadStatus();
}
function fillSelect(sel, first, values, cur) {
  sel.replaceChildren(el('option', { value: '', textContent: first }), ...values.map(v => el('option', { value: v, textContent: v })));
  sel.value = values.includes(cur) ? cur : '';
}
function visible() {
  const t = ui.q.trim().toLowerCase();
  const rows = data.items.filter(i => (!t || (i.name + ' ' + i.path).toLowerCase().includes(t)) && (!ui.cat || i.category === ui.cat) && (!ui.group || i.group === ui.group)
    && (!ui.flag || (ui.flag === 'out' ? i.flag === 'high' || i.flag === 'low' : ui.flag === 'edited' ? i.edited : i.flag === ui.flag)));
  const k = ui.sort, d = ui.dir;
  rows.sort((a, b) => { const x = a[k], y = b[k]; return (typeof x === 'string' || typeof y === 'string' ? String(x || '').localeCompare(String(y || '')) : (x ?? -1e9) - (y ?? -1e9)) * d; });
  return rows;
}
function renderRows() {
  const rows = visible(), part = rows.slice(0, shown);
  const sel = new Set(ui.sel);
  $('#count').textContent = `${rows.length} of ${data.items.length} items shown · ${data.flagged} flagged as outliers · ${data.total - data.items.length} hidden without power data`;
  $('#more').hidden = rows.length <= shown;
  if (!part.length) {
    const none = window.Forge && Forge.loaded ? Forge.empty({ icon: 'search', title: 'No items match', text: 'Try another search, or clear the filters to see every item again.', compact: true, actions: [{ label: 'Clear filters', onClick: () => { ui.q = ''; ui.cat = ''; ui.group = ''; ui.flag = ''; $('#q').value = ''; $('#fCat').value = ''; $('#fGroup').value = ''; $('#fFlag').value = ''; saveUI(); renderRows(); } }] }) : document.createTextNode('No items match.');
    $('#rows').replaceChildren(el('tr', {}, el('td', { colSpan: 8 }, none)));
    return;
  }
  $('#rows').replaceChildren(...part.map(i => {
    const cb = el('input', { type: 'checkbox', checked: sel.has(i.path), title: 'Include in compare, curves and tune', ariaLabel: 'Include ' + i.name + ' in compare, curves and tune', onchange: () => toggle(i.path, cb.checked, tr) });
    const tr = el('tr', { className: sel.has(i.path) ? 'sel' : '' },
      el('td', {}, cb),
      el('td', { className: 'name', title: i.path }, i.edited ? el('span', { className: 'dotE', title: 'You have edited this item' }) : null, el('a', { textContent: i.name, href: '#', title: 'Compare only this item', onclick: ev => { ev.preventDefault(); ui.sel = [i.path]; saveUI(); updateSel(); showTab('compare'); } })),
      el('td', { textContent: i.group }), el('td', { className: 'num', textContent: i.level + '/' + i.maxLevel }), el('td', { className: 'num', textContent: fmt(i.score) }),
      el('td', { className: 'num', textContent: i.ratio === null ? '–' : '×' + i.ratio }), el('td', { className: 'num', textContent: i.z === null ? '–' : (i.z > 0 ? '+' : '') + i.z }),
      el('td', {}, i.flag ? el('span', { className: 'flag ' + i.flag, textContent: { high: 'too strong', low: 'too weak', nodata: 'no data' }[i.flag] }) : ''));
    return tr;
  }));
}
function toggle(p, on, tr) {
  const s = new Set(ui.sel);
  if (on) s.add(p); else s.delete(p);
  ui.sel = [...s]; saveUI(); updateSel(); if (tr) tr.className = on ? 'sel' : '';
}
function renderGroups() {
  $('#groups').replaceChildren(...data.groups.map(g => el('tr', {},
    el('td', {}, el('a', { href: '#', textContent: g.group, style: 'color:var(--text);text-decoration:none', onclick: e => { e.preventDefault(); ui.group = g.group; saveUI(); $('#fGroup').value = g.group; renderRows(); scrollTo(0, 0); } })),
    el('td', { className: 'num', textContent: g.count }), el('td', { className: 'num', textContent: g.counted }), el('td', { className: 'num', textContent: fmt(g.median) }),
    el('td', { className: 'num', textContent: fmt(g.spread) }), el('td', { className: 'num', textContent: fmt(g.min) }), el('td', { className: 'num', textContent: fmt(g.max) }),
    el('td', { textContent: g.judged ? 'yes' : 'too few (below ' + settings.minGroup + ')' }))));
}

// ---------------------------------------------------------------- curves
const COLORS = ['#e8b455', '#62b0ff', '#6fd58a', '#ff6f6f', '#c58bff', '#ff9d5c'];
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
async function drawCurves() {
  const box = $('#chartBox');
  $('#cMode').value = ui.cMode; $('#cQual').value = ui.cQual; $('#cQualBox').hidden = ui.cMode === 'quality';
  if (!ui.sel.length) { box.replaceChildren(el('p', { className: 'note', textContent: 'Tick one or more items on the Items tab first.' })); $('#legend').replaceChildren(); $('#chartNote').textContent = ''; return; }
  const quals = ui.cMode === 'quality' ? '0,0.25,0.5,0.75,1' : String(ui.cQual);
  const paths = (ui.cMode === 'quality' ? ui.sel.slice(0, 1) : ui.sel.slice(0, 6));
  const r = await api('/api/balance/curve?' + q2({ paths: paths.join('|'), qualities: quals }));
  const series = [];
  for (const [i, c] of r.curves.entries()) {
    if (ui.cMode === 'quality') c.lines.forEach((l, k) => series.push({ label: `${c.name}, quality ${l.quality}`, color: COLORS[k], pts: l.points }));
    else series.push({ label: c.name, color: COLORS[i], pts: c.lines[0].points });
  }
  const med = r.curves[0].groupMedian;
  const all = series.flatMap(s => s.pts).concat(med);
  const W = 860, H = 360, L = 58, B = 34, T = 14, R = 14;
  const xmax = Math.max(...series.map(s => s.pts.length), med.length, 2), ymax = Math.max(...all, 1) * 1.08;
  const X = lv => L + (lv - 1) / (xmax - 1) * (W - L - R), Y = v => H - B - v / ymax * (H - B - T);
  const svg = sv('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Power against level' });
  for (let k = 0; k <= 5; k++) { const v = ymax * k / 5; svg.append(sv('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: '#282c3a' }), sv('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, document.createTextNode(ymax > 20 ? Math.round(v).toLocaleString() : fmt(v)))); }
  const step = Math.max(1, Math.ceil(xmax / 12));
  for (let lv = 1; lv <= xmax; lv += step) svg.append(sv('text', { x: X(lv), y: H - B + 16, 'text-anchor': 'middle' }, document.createTextNode(lv)));
  svg.append(sv('text', { x: (L + W) / 2, y: H - 4, 'text-anchor': 'middle' }, document.createTextNode('Level')));
  const line = (pts, color, dash) => {
    svg.append(sv('polyline', { fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-dasharray': dash || '', points: pts.map((v, i) => `${X(i + 1)},${Y(v)}`).join(' ') }));
    if (!dash) pts.forEach((v, i) => { const c = sv('circle', { cx: X(i + 1), cy: Y(v), r: 3.2, fill: color }); c.append(sv('title', {}, document.createTextNode(`level ${i + 1}: ${fmt(v)}`))); svg.append(c); });
  };
  line(med, '#8d91a3', '6 5');
  series.forEach(s => line(s.pts, s.color));
  box.replaceChildren(svg);
  $('#legend').replaceChildren(...series.map(s => el('span', {}, el('i', { style: 'background:' + s.color }), s.label)), el('span', {}, el('i', { style: 'background:#8d91a3' }), `Group median (${r.curves[0].group}, ${r.curves[0].peers} items)`));
  $('#chartNote').textContent = ui.sel.length > paths.length ? `Showing ${paths.length} of ${ui.sel.length} ticked items.` : '';
}

// ---------------------------------------------------------------- compare
const FIELD_ORDER = ['WeaponDamageBonus', 'WeaponDamageMultiplier', 'WeaponAltDamageBonus', 'WeaponAdditionalDamageAmount', 'MaxEquipmentLevel', 'MinimumSellWorth'];
async function loadCompare() {
  const t = $('#cmpTable');
  if (!ui.sel.length) { t.replaceChildren(el('tbody', {}, el('tr', {}, el('td', { textContent: 'Tick one or more items on the Items tab first (up to 8).' })))); $('#cmpInfo').textContent = ''; return; }
  const r = await api('/api/balance/compare?' + q2({ paths: ui.sel.slice(0, 8).join('|') }));
  const rows = r.items;
  $('#cmpInfo').textContent = ui.sel.length > 8 ? 'Showing the first 8 ticked items.' : `${rows.length} item${rows.length === 1 ? '' : 's'}`;
  const tr = (label, cells, cls) => el('tr', { className: cls || '' }, el('td', { textContent: label }), ...cells);
  const same = vals => vals.every(v => v === vals[0]);
  const body = [];
  body.push(tr('Power', rows.map(x => el('td', { className: 'num', textContent: fmt(x.score) + (x.flag === 'high' ? ' (too strong)' : x.flag === 'low' ? ' (too weak)' : '') })), 'sub0'));
  body.push(tr('Group median', rows.map(x => el('td', { className: 'num', textContent: x.group_stats ? fmt(x.group_stats.median) + ' (' + x.group_stats.count + ' items)' : '–' }))));
  body.push(tr('Group', rows.map(x => el('td', { textContent: x.group }))));
  body.push(tr('Level used', rows.map(x => el('td', { className: 'num', textContent: x.level + '/' + x.maxLevel }))));
  body.push(el('tr', { className: 'sub' }, el('td', { colSpan: rows.length + 1, textContent: 'Fields (editable)' })));
  for (const f of FIELD_ORDER) body.push(tr(r.fieldInfo[f].label, rows.map((x, i) => editCell(x, f, 0, x.fields[f], rows, i)), ''));
  body.push(el('tr', { className: 'sub' }, el('td', { colSpan: rows.length + 1, textContent: 'Stat slots (StatModifiers)' })));
  r.statNames.forEach((n, k) => { const vals = rows.map(x => x.stats[k]); if (vals.every(v => v === 0) && k === 10) return; body.push(tr(n, rows.map((x, i) => editCell(x, 'StatModifiers', k, x.stats[k], rows, i)))); });
  body.push(el('tr', { className: 'sub' }, el('td', { colSpan: rows.length + 1, textContent: 'Where the power comes from' })));
  const labels = [...new Set(rows.flatMap(x => x.parts.map(p => p.label)))];
  for (const l of labels) { const vals = rows.map(x => (x.parts.find(p => p.label === l) || { value: 0 }).value); body.push(tr(l, vals.map(v => el('td', { className: 'num' + (!same(vals) && v === Math.max(...vals) ? ' best' : ''), textContent: fmt(v) })))); }
  body.push(tr('Random bonus range (damage)', rows.map(x => el('td', { className: 'num', textContent: fmt(x.randomizers.damage) }))));
  t.replaceChildren(el('thead', {}, el('tr', {}, el('th', { className: 'nosort', textContent: '' }), ...rows.map(x => el('th', { className: 'nosort', title: x.path }, (x.edited ? '● ' : '') + x.name, ' ', el('a', { href: '#', textContent: '✕', title: 'Remove from comparison', style: 'color:var(--dim);text-decoration:none', onclick: e => { e.preventDefault(); ui.sel = ui.sel.filter(p => p !== x.path); saveUI(); updateSel(); loadCompare(); } }))))), el('tbody', {}, ...body));
}
function editCell(x, field, index, value, rows, col) {
  const vals = rows.map(r => field === 'StatModifiers' ? r.stats[index] : r.fields[field]);
  const info = field === 'StatModifiers' ? { min: -11500, max: 11500, type: 'int' } : { min: 0, max: 1e6, type: 'int' };
  const inp = el('input', { type: 'number', value: value, step: field === 'WeaponDamageMultiplier' ? 0.05 : 1, title: x.name, className: '' });
  inp.addEventListener('keydown', guard(async e => {
    if (e.key !== 'Enter') return;
    const v = Number(inp.value);
    if (!Number.isFinite(v)) throw new Error('Enter a number.');
    const res = await api('/api/balance/apply', { changes: [{ object: x.path, field, index, value: v }], note: 'manual edit' });
    toast(`Changed ${x.name}${res.live ? ' (sent to the running game)' : ''}. Undo is on the Tune tab.`);
    await loadCompare(); loadStatus();
  }));
  return el('td', { className: vals.some(v => v !== vals[0]) ? 'diff' : '' }, inp);
}

// ---------------------------------------------------------------- tune
const MODE_HELP = {
  median: 'Moves the power of each ticked item to the median of its group, scaling only the chosen fields. A single step never moves a value more than the limit set in Model settings.',
  percent: 'Raises (positive) or lowers (negative) the power of each ticked item by this percent, by scaling the chosen fields.',
  target: 'Scales the chosen fields of each ticked item so its power reaches this score (same limit on the size of a step).',
  field: 'Sets one field to a value, or changes it by a percent, on every ticked item. This ignores the power model.',
};
function renderTuneForm() {
  const m = $('#tMode'); m.value = ui.tMode; $('#tVal').value = ui.tVal;
  const one = ui.tMode === 'field';
  $('#tFieldsBox').hidden = one; $('#tOneBox').hidden = !one; $('#tValBox').hidden = ui.tMode === 'median';
  $('#tHelp').textContent = MODE_HELP[ui.tMode] + (ui.sel.length ? '' : ' Tick items on the Items tab first.');
  if (!$('#tField').options.length) {
    $('#tField').replaceChildren(...[...FIELD_ORDER, 'StatModifiers'].map(f => el('option', { value: f, textContent: f })));
    $('#tIndex').replaceChildren(...Array.from({ length: 11 }, (_, i) => el('option', { value: i, textContent: 'slot ' + i })));
    $('#tField').onchange = () => { $('#tIndex').hidden = $('#tField').value !== 'StatModifiers'; };
  }
  $('#tIndex').hidden = $('#tField').value !== 'StatModifiers';
  $('#tInfo').textContent = ui.sel.length + ' item' + (ui.sel.length === 1 ? '' : 's') + ' ticked';
}
function tuneBody() {
  const b = { mode: ui.tMode, paths: ui.sel };
  if (ui.tMode !== 'median') b.value = $('#tVal').value === '' ? undefined : Number($('#tVal').value);
  if (ui.tMode === 'field') { b.field = $('#tField').value; b.index = +$('#tIndex').value; b.op = $('#tOp').value; if (b.field !== 'StatModifiers') b.index = 0; }
  else { b.fields = [$('#tDamage').checked && 'damage', $('#tAlt').checked && 'alt', $('#tElem').checked && 'elem', $('#tStats').checked && 'stats'].filter(Boolean); if (!b.fields.length) throw new Error('Choose at least one field to scale.'); }
  return b;
}
async function preview() {
  if (!ui.sel.length) throw new Error('Tick items on the Items tab first.');
  const b = tuneBody();
  if (ui.tMode !== 'median' && (b.value === undefined || Number.isNaN(b.value))) throw new Error('Enter a value.');
  plan = await api('/api/balance/plan', b);
  renderPlan();
}
function renderPlan() {
  $('#planBox').hidden = false; $('#applyBar').hidden = false;
  plan.rows.forEach(r => { if (r.include === undefined) r.include = r.changes.length > 0; });
  $('#planRows').replaceChildren(...plan.rows.map(r => {
    const cb = el('input', { type: 'checkbox', checked: r.include, disabled: !r.changes.length, onchange: () => { r.include = cb.checked; sumPlan(); } });
    return el('tr', {}, el('td', {}, cb), el('td', { className: 'name', title: r.path }, r.name, el('small', { style: 'display:block;color:var(--dim)', textContent: r.group })),
      el('td', {}, ...(r.changes.length ? r.changes.map(c => el('div', { textContent: `${c.field === 'StatModifiers' ? 'Stat ' + c.index : c.field}: ${fmt(c.from)} → ${fmt(c.value)}` })) : [el('span', { className: 'note', textContent: r.skipped || 'No change' })])),
      el('td', { className: 'num before', textContent: fmt(r.before) }), el('td', { className: 'num after', textContent: r.changes.length ? fmt(r.after) : '–' }));
  }));
  sumPlan();
}
function sumPlan() {
  const rows = plan.rows.filter(r => r.include && r.changes.length);
  $('#applyInfo').textContent = `${rows.length} item(s), ${rows.reduce((n, r) => n + r.changes.length, 0)} value(s) will change. Largest single step: ${plan.maxChangePct} %.`;
  $('#tApply').disabled = !rows.length;
}
async function applyPlan() {
  const rows = plan.rows.filter(r => r.include && r.changes.length);
  const n = rows.reduce((k, r) => k + r.changes.length, 0);
  await loadStatus();
  const live = statusInfo && statusInfo.gameRunning && statusInfo.live;
  if (!await ask('Apply these changes?', [`${n} value(s) on ${rows.length} item(s) will be stored as edits.`, live ? 'Live editing is on: they are sent to the running game now.' : 'They are not written into the game files until you press Apply on the main page or "Write edits into game files" here.', 'You can undo this once with "Undo last apply".'], 'Apply')) return;
  const res = await api('/api/balance/apply', { changes: rows.flatMap(r => r.changes.map(c => ({ object: r.path, field: c.field, index: c.index, value: c.value }))), note: ui.tMode });
  toast(`Applied ${res.values} value(s) on ${res.applied} item(s)` + (res.live ? ' (live)' : ''));
  plan = null; $('#planBox').hidden = true; $('#applyBar').hidden = true;
  await loadStatus();
}

// ---------------------------------------------------------------- settings form
let form = null;
async function loadSettingsForm() {
  const r = await api('/api/balance/settings');
  form = { fields: r.fields, defaults: r.defaults, saved: { ...r.values }, cur: { ...r.values } };
  renderForm();
}
function renderForm() {
  const groups = [...new Set(form.fields.map(f => f.group))];
  $('#form').replaceChildren(...groups.map(g => el('div', { className: 'panel' }, el('h3', { textContent: g }),
    el('div', { className: 'grid2' }, ...form.fields.filter(f => f.group === g).map(fieldRow)))));
  dirtyInfo();
}
function fieldRow(f) {
  const cur = form.cur[f.key];
  let input;
  if (f.type === 'bool') input = el('input', { type: 'checkbox', checked: cur });
  else if (f.type === 'enum') { input = el('select', {}, ...f.options.map(([v, l]) => el('option', { value: v, textContent: l }))); input.value = cur; }
  else input = el('input', { type: 'number', min: f.min, max: f.max, step: f.step || 1, value: cur });
  const row = el('div', { className: 'fld' + (f.type === 'enum' ? ' wide' : '') });
  const err = el('div', { className: 'err', hidden: true });
  const reset = el('button', { className: 'rs', textContent: '↺', title: 'Reset to the default (' + (f.type === 'enum' ? f.def : String(f.def)) + ')', onclick: () => { form.cur[f.key] = f.def; renderForm(); } });
  const sync = () => {
    const raw = f.type === 'bool' ? input.checked : input.value;
    let v = raw, msg = '';
    if (f.type === 'number' || f.type === 'int') { v = raw === '' ? NaN : Number(raw); if (!Number.isFinite(v)) msg = 'Not a number.'; else if (v < f.min || v > f.max) msg = `Between ${f.min} and ${f.max}.`; else if (f.type === 'int' && !Number.isInteger(v)) msg = 'Whole number.'; }
    err.hidden = !msg; err.textContent = msg; row.classList.toggle('bad', !!msg);
    if (!msg) form.cur[f.key] = v; form.bad = form.bad || {}; form.bad[f.key] = !!msg;
    row.classList.toggle('changed', !msg && form.cur[f.key] !== f.def);
    dirtyInfo();
  };
  input.addEventListener(f.type === 'bool' || f.type === 'enum' ? 'change' : 'input', sync);
  row.append(el('label', {}, f.label, el('small', { textContent: f.help })), input, reset, err);
  row.classList.toggle('changed', cur !== f.def);
  return row;
}
function dirtyInfo() {
  const n = form.fields.filter(f => form.cur[f.key] !== form.saved[f.key]).length, bad = Object.values(form.bad || {}).some(Boolean);
  $('#sInfo').textContent = bad ? 'Fix the highlighted values first.' : n ? n + ' unsaved change' + (n === 1 ? '' : 's') : 'Saved.';
  $('#sSave').disabled = bad || !n;
}
async function saveSettings() {
  const values = Object.fromEntries(form.fields.filter(f => form.cur[f.key] !== form.saved[f.key]).map(f => [f.key, form.cur[f.key]]));
  const r = await api('/api/balance/settings', { values });
  form.saved = { ...r.values }; form.cur = { ...r.values }; renderForm(); toast('Settings saved. Scores are recalculated.');
}

// ---------------------------------------------------------------- wiring
function wire() {
  $('#tabs').onclick = e => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); };
  $('#tabs').onkeydown = e => {   // WAI-ARIA tabs: arrows, Home, End
    const bs = [...document.querySelectorAll('#tabs button')], i = bs.indexOf(document.activeElement); if (i < 0) return;
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: bs.length - 1 }[e.key]; if (n === undefined) return;
    e.preventDefault(); const b = bs[(n + bs.length) % bs.length]; showTab(b.dataset.tab); b.focus();
  };
  const upd = () => { ui.q = $('#q').value; ui.cat = $('#fCat').value; ui.group = $('#fGroup').value; ui.flag = $('#fFlag').value; shown = 200; saveUI(); if (data) renderRows(); };
  for (const id of ['#q', '#fCat', '#fGroup', '#fFlag']) $(id).addEventListener(id === '#q' ? 'input' : 'change', upd);
  for (const id of ['#oLevel', '#oQual']) $(id).addEventListener('change', guard(loadItems));
  $('#clearOver').onclick = guard(async () => { $('#oLevel').value = ''; $('#oQual').value = ''; await loadItems(); });
  $('#more').onclick = () => { shown += 300; renderRows(); };
  $('#selShown').onclick = () => { ui.sel = [...new Set([...ui.sel, ...visible().map(i => i.path)])].slice(0, 500); saveUI(); updateSel(); renderRows(); toast(ui.sel.length + ' ticked' + (ui.sel.length >= 500 ? ' (limit 500)' : '')); };
  $('#selNone').onclick = () => { ui.sel = []; saveUI(); updateSel(); renderRows(); };
  $('#selOut').onclick = () => { ui.sel = [...new Set([...ui.sel, ...visible().filter(i => i.flag === 'high' || i.flag === 'low').map(i => i.path)])].slice(0, 500); saveUI(); updateSel(); renderRows(); };
  $('#cMode').onchange = guard(async () => { ui.cMode = $('#cMode').value; saveUI(); await drawCurves(); });
  $('#cQual').onchange = () => { const v = Number($('#cQual').value); if (v >= 0 && v <= 1) { ui.cQual = v; saveUI(); } };
  $('#cDraw').onclick = guard(drawCurves);
  $('#cmpRefresh').onclick = guard(loadCompare);
  $('#tMode').onchange = () => { ui.tMode = $('#tMode').value; saveUI(); renderTuneForm(); $('#planBox').hidden = true; $('#applyBar').hidden = true; };
  $('#tVal').oninput = () => { ui.tVal = $('#tVal').value; saveUI(); };
  $('#tPreview').onclick = guard(preview);
  $('#tApply').onclick = guard(applyPlan);
  $('#planAll').onchange = () => { if (!plan) return; plan.rows.forEach(r => { r.include = $('#planAll').checked && r.changes.length > 0; }); renderPlan(); };
  $('#tUndo').onclick = guard(async () => {
    if (!await ask('Undo the last apply?', [statusInfo && statusInfo.undo ? `This puts back ${statusInfo.undo.values} value(s).` : 'This puts back the values the last apply replaced.'], 'Undo')) return;
    const r = await api('/api/balance/undo', {}); toast(`Put back ${r.restored} value(s).`); await loadStatus();
  });
  $('#gInstall').onclick = guard(async () => {
    if (!await ask('Write edits into the game files?', ['This is the same as Apply on the main page. The game must be closed. A backup of the original is kept and Restore on the main page undoes it.'], 'Write')) return;
    await api('/api/install', {}); toast('Edits written into the game files.');
  });
  $('#gRevertAll').onclick = guard(async () => {
    if (!await ask('Discard all pending edits?', ['Every edit made in the editor and here that has not been written to the game files is removed. This cannot be undone.'], 'Discard all')) return;
    await api('/api/revert', { all: true }); toast('All pending edits discarded.'); if (ui.tab === 'items') await loadItems(); await loadStatus();
  });
  $('#sSave').onclick = guard(saveSettings);
  $('#sReset').onclick = guard(async () => {
    if (!await ask('Reset all model settings?', ['Every weight and threshold goes back to its default.'], 'Reset')) return;
    const r = await api('/api/balance/settings', { reset: true }); form.saved = { ...r.values }; form.cur = { ...r.values }; form.bad = {}; renderForm(); toast('Defaults restored.');
  });
  window.addEventListener('beforeunload', e => { if (ui.tab === 'settings' && form && form.fields.some(f => form.cur[f.key] !== form.saved[f.key])) e.preventDefault(); });
}
wire(); updateSel(); showTab(ui.tab);
whenForge(f => {
  for (const [id, label] of [['items', 'Items'], ['curves', 'Curves'], ['compare', 'Compare'], ['tune', 'Tune'], ['settings', 'Model settings']]) f.registerCommand({ id: 'bal-' + id, title: 'Balance: ' + label + ' tab', group: 'Balance', run: () => showTab(id) });
  f.registerShortcut({ keys: ['Arrow keys'], label: 'Move between the tabs (tab bar focused)', group: 'Balance' });
  f.registerShortcut({ keys: ['Enter'], label: 'Sort by the focused column', group: 'Balance' });
  if (data && ui.tab === 'items') renderRows();
});
