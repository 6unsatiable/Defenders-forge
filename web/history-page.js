'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const TABS = ['timeline', 'progress', 'rules', 'setup', 'updates', 'wizard'];
const TAB_FROM_HASH = { '#setup': 'wizard', '#wizard': 'wizard', '#updates': 'updates', '#rules': 'rules', '#progress': 'progress' };
let tab = TAB_FROM_HASH[location.hash] || (TABS.includes(localStorage.getItem('histTab')) ? localStorage.getItem('histTab') : 'timeline');
let build = localStorage.getItem('forgeBuild') === '64' ? '64' : '32';
const S = { tl: null, picked: [], diff: null, stats: null, metric: 'totalLevels', rules: null, preset: null, editing: null, upd: null, wiz: null, preview: null, bundle: null };

// Toasts, dialogs and empty states come from the shared design system (ui.js, loaded by nav.js); plain fallbacks keep the page usable without it.
function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, bad ? 'bad' : 'ok');
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3500);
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
// runs an action, shows its errors as a toast
async function act(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); return r; }
  catch (e) { toast(e.message, true); return null; }
}
const fmtTime = ms => new Date(ms).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
function ask(title, lines, yes, opts = {}) {
  if (window.Forge && Forge.confirm) return Forge.confirm({ title, message: lines.join('\n\n'), confirmLabel: yes, danger: !!opts.danger });
  const d = $('#ask');
  return new Promise(resolve => {
    const done = v => { d.close(); resolve(v); };
    d.replaceChildren(el('h3', { textContent: title }), ...lines.map(l => el('p', { textContent: l })),
      el('div', { className: 'presets' }, el('button', { textContent: Forge.t('ui.cancel', 'Cancel'), onclick: () => done(false) }),
        el('button', { className: opts.danger ? '' : 'primary', textContent: yes, onclick: () => done(true) })));
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}
function field(label, input, help, error) {
  if (input && input.setAttribute && !input.getAttribute('aria-label')) input.setAttribute('aria-label', label);
  return el('div', { className: 'f' + (error ? ' invalid' : '') }, el('label', {}, label), input, help ? el('small', { textContent: help }) : null, el('div', { className: 'err', textContent: error || '' }));
}
const card = (title, help, ...kids) => el('div', { className: 'card' }, el('h3', { textContent: title }), help ? el('div', { className: 'help', textContent: help }) : null, ...kids);
const heroLine = s => !s ? 'no save' : s.error ? 'unreadable: ' + s.error : s.heroes.map(h => `${h.name} L${h.level}`).join(', ') + ` · ${plural(s.items, 'item')}`;
const LABELS = { HeroLevel: 'Level', HeroExperience: 'Experience', ManaPower: 'Mana power', HeroHealthModifier: 'Health stat', HeroSpeedModifier: 'Speed stat', HeroDamageModifier: 'Damage stat', HeroCastingModifier: 'Casting stat', HeroAbilityOneModifier: 'Ability 1 stat', HeroAbilityTwoModifier: 'Ability 2 stat', HeroDefenseHealthModifier: 'Defense health stat', HeroDefenseAttackRateModifier: 'Defense rate stat', HeroDefenseDamageModifier: 'Defense damage stat', HeroDefenseAreaOfEffectModifier: 'Defense area stat' };

// ---- shell ----
function setTab(t) {
  tab = t; localStorage.setItem('histTab', t);
  for (const b of document.querySelectorAll('#tabbar button')) { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', String(b.dataset.tab === t)); b.tabIndex = b.dataset.tab === t ? 0 : -1; }
  render();
}
function setBuild(b) {
  build = b; localStorage.setItem('forgeBuild', b);
  for (const x of document.querySelectorAll('#buildSwitch button')) x.classList.toggle('on', x.dataset.build === b);
  S.stats = null; S.diff = null; S.picked = [];
  render();
}
async function render() {
  const v = $('#view');
  try {
    if (tab === 'timeline') await viewTimeline(v);
    else if (tab === 'progress') await viewProgress(v);
    else if (tab === 'rules') await viewRules(v);
    else if (tab === 'setup') viewSetup(v);
    else if (tab === 'updates') await viewUpdates(v);
    else await viewWizard(v);
  } catch (e) { v.replaceChildren(el('div', { className: 'wrap' }, el('div', { className: 'badbox', textContent: e.message }))); }
}
async function badge() {
  try {
    const u = await api('/api/history/updates'); S.upd = u;
    const n = u.rows.filter(r => r.status === 'update').length, b = $('#updN');
    b.hidden = !n; b.textContent = n;
  } catch { /* badge only */ }
}

// ---- timeline ----
async function viewTimeline(v) {
  const tl = S.tl = await api('/api/history/timeline');
  $('#status').textContent = tl.running ? 'Game running' : plural(tl.entries.length, 'snapshot');
  $('#status').className = 'pill' + (tl.running ? ' dirty' : '');
  const wrap = el('div', { className: 'wrap' });
  // on-demand snapshot
  const note = el('input', { type: 'text', className: 'grow', placeholder: Forge.t('history.rt.optional_note', 'Optional note'), maxLength: 200 });
  const snapBtn = el('button', { className: 'primary', textContent: Forge.t('history.rt.snapshot_now', 'Snapshot now'), onclick: () => act(async () => { await api('/api/history/snapshot', { note: note.value }); note.value = ''; await render(); }, Forge.t('history.rt.snapshot_saved', 'Snapshot saved')) });
  wrap.append(card('Snapshots', 'A snapshot copies your hero saves (32-bit and 64-bit) into the tool\'s own folder. It never touches the game. Saves made by the save editor are listed here too.', el('div', { className: 'bar' }, note, snapBtn)));
  wrap.append(settingsCard(tl));
  // compare bar
  const cmp = el('div', { className: 'bar' },
    el('span', { className: 'grow', textContent: S.picked.length ? `Selected: ${S.picked.length} of 2 to compare` : 'Tick two entries to compare them, or use "Compare with now" on one.', style: 'color:var(--dim)' }),
    el('button', { textContent: Forge.t('history.rt.compare_selected', 'Compare selected'), disabled: S.picked.length !== 2, onclick: () => runDiff(S.picked[0], S.picked[1]) }),
    el('button', { className: 'ghost', textContent: Forge.t('settings.rt.clear', 'Clear'), disabled: !S.picked.length, onclick: () => { S.picked = []; S.diff = null; render(); } }));
  wrap.append(cmp);
  if (S.diff) wrap.append(diffCard(S.diff));
  const list = el('div', { style: 'display:flex;flex-direction:column;gap:8px' });
  const cur = tl.current;
  list.append(entryRow({ id: 'current', kind: 'current', ts: Date.now(), label: Forge.t('history.rt.save_now', 'Your save right now'), note: '', builds: cur.builds, summary: cur.summary }, true));
  if (!tl.entries.length) list.append(emptyState({ icon: 'shield', title: Forge.t('history.rt.no_snaps_title', 'No snapshots yet'), text: Forge.t('history.rt.no_snaps_text', 'A snapshot is a safe copy of your hero saves. Press "Snapshot now" to make the first one, then compare it with later ones or restore it.'), compact: true }));
  for (const e of tl.entries) list.append(entryRow(e));
  wrap.append(list);
  v.replaceChildren(wrap);
}
function settingsCard(tl) {
  const s0 = tl.settings, d = tl.defaults, L = tl.limits;
  const auto = el('input', { type: 'checkbox', checked: s0.autoSnapshot });
  const every = el('input', { type: 'number', min: L.minIntervalMin[0], max: L.minIntervalMin[1], step: 1, value: s0.minIntervalMin });
  const keep = el('input', { type: 'number', min: L.keepAuto[0], max: L.keepAuto[1], step: 1, value: s0.keepAuto });
  const e1 = el('div', { className: 'err' }), e2 = el('div', { className: 'err' });
  const save = el('button', { className: 'primary', textContent: Forge.t('history.rt.save_settings', 'Save settings') }), reset = el('button', { textContent: Forge.t('history.rt.reset_defaults', 'Reset to defaults') });
  const read = () => ({ autoSnapshot: auto.checked, minIntervalMin: every.valueAsNumber, keepAuto: keep.valueAsNumber });
  const valid = () => {
    const x = read(); let ok = true;
    const chk = (inp, err, key) => { const bad = !Number.isInteger(x[key]) || x[key] < L[key][0] || x[key] > L[key][1]; err.textContent = bad ? `Whole number from ${L[key][0]} to ${L[key][1]}.` : ''; inp.parentElement.classList.toggle('invalid', bad); if (bad) ok = false; };
    chk(every, e1, 'minIntervalMin'); chk(keep, e2, 'keepAuto');
    const same = JSON.stringify(x) === JSON.stringify(s0);
    save.disabled = !ok || same; reset.disabled = JSON.stringify(s0) === JSON.stringify(d);
    return ok;
  };
  for (const i of [auto, every, keep]) i.oninput = valid;
  save.onclick = () => valid() && act(async () => { await api('/api/history/settings', read()); await render(); }, 'Settings saved');
  reset.onclick = () => act(async () => { await api('/api/history/settings/reset', {}); await render(); }, 'Settings reset to defaults');
  const f = el('div', { className: 'form' },
    el('div', { className: 'f' }, el('label', { className: 'check' }, auto, Forge.t('history.rt.auto_snap', 'Take snapshots automatically')), el('small', { textContent: Forge.t('history.rt.auto_snap_note', 'When your save changed, a snapshot is added while this tool is open.') })),
    (() => { const w = field(Forge.t('history.rt.min_minutes', 'Minimum minutes between automatic snapshots'), every, Forge.t('history.rt.min_minutes_help', 'Default {n}. Stops a busy session from filling the list.', { n: d.minIntervalMin })); w.querySelector('.err').replaceWith(e1); return w; })(),
    (() => { const w = field(Forge.t('history.rt.keep_auto', 'Automatic snapshots to keep'), keep, Forge.t('history.rt.keep_auto_help', 'Default {n}. The oldest automatic ones are deleted; manual ones and save-editor backups are never deleted.', { n: d.keepAuto })); w.querySelector('.err').replaceWith(e2); return w; })());
  const c = card(Forge.t('history.rt.auto_snaps_title', 'Automatic snapshots'), Forge.t('history.rt.auto_snaps_note', 'Settings are saved on this computer and apply immediately.'), f, el('div', { className: 'bar' }, save, reset));
  valid();
  return c;
}
function entryRow(e, isCurrent) {
  const has = e.builds.includes(build);
  const picked = S.picked.includes(e.id);
  const cb = el('input', { type: 'checkbox', checked: picked, disabled: !has, title: has ? Forge.t('history.rt.tick_compare', 'Tick to compare') : Forge.t('history.rt.no_build_save', 'No {build}-bit save in this entry', { build }), onchange: () => {
    S.picked = cb.checked ? [...S.picked, e.id].slice(-2) : S.picked.filter(x => x !== e.id); render(); } });
  const note = isCurrent ? null : el('input', { className: 'note-in', value: e.note || '', placeholder: Forge.t('history.rt.add_note', 'Add a note…'), maxLength: 200,
    onchange: ev => act(() => api('/api/history/note', { id: e.id, note: ev.target.value }), 'Note saved') });
  const acts = el('div', { className: 'acts' });
  if (!isCurrent) {
    acts.append(el('button', { textContent: Forge.t('history.rt.compare_now', 'Compare with now'), disabled: !has, onclick: () => runDiff(e.id, 'current') }));
    acts.append(el('button', { textContent: Forge.t('history.rt.restore_dots', 'Restore…'), disabled: !e.builds.length || S.tl.running, title: S.tl.running ? Forge.t('history.rt.close_game_first', 'Close the game first') : Forge.t('history.rt.restore_tip', 'Back up your current save, then put this one back'), onclick: () => doRestore(e) }));
    if (/^s-/.test(e.id)) acts.append(el('button', { className: 'ghost', textContent: Forge.t('ui.delete', 'Delete'), onclick: async () => { if (await ask(Forge.t('history.rt.del_snap_title', 'Delete this snapshot?'), [Forge.t('history.rt.del_snap_msg', 'Your current save is not affected. This cannot be undone.')], Forge.t('ui.delete', 'Delete'), { danger: true })) act(async () => { await api('/api/history/delete', { id: e.id }); S.picked = S.picked.filter(x => x !== e.id); await render(); }, Forge.t('history.rt.snap_deleted', 'Snapshot deleted')); } }));
  }
  const sums = Object.keys(e.summary || {}).sort().map(b => el('div', { className: 'sum' }, el('span', { className: 'tag', textContent: b + '-bit' }), heroLine(e.summary[b])));
  return el('div', { className: 'entry' + (picked ? ' sel' : '') }, isCurrent ? el('span') : cb,
    el('div', {}, el('div', { className: 'when' }, isCurrent ? 'Now' : fmtTime(e.ts), el('span', { className: 'kind ' + (isCurrent ? 'manual' : e.kind), textContent: isCurrent ? 'CURRENT' : e.kind === 'auto' ? 'AUTO' : e.kind === 'manual' ? 'MANUAL' : 'EDITOR BACKUP' }), el('span', { style: 'margin-left:8px;color:var(--dim);font-weight:400', textContent: e.label })), note, ...sums), acts);
}
async function runDiff(a, b) {
  try { S.diff = await api(`/api/history/diff?build=${build}&a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`); await render(); $('#view').scrollTo({ top: 0, behavior: 'smooth' }); }
  catch (e) { toast(e.message, true); }
}
function diffCard(d) {
  const body = el('div', { className: 'diff' });
  const sa = d.summary.a, sb = d.summary.b;
  body.append(el('div', { className: 'help', textContent: `${d.a.label} (${fmtTime(d.a.ts)}) → ${d.b.label} (${fmtTime(d.b.ts)}), ${build}-bit save` }));
  body.append(el('div', {}, el('span', { className: 'tag', textContent: `Items ${sa.items} → ${sb.items}` }), el('span', { className: 'tag', textContent: `Best item power ${sa.best ? sa.best.power : 0} → ${sb.best ? sb.best.power : 0}` }), el('span', { className: 'tag', textContent: `Total levels ${sa.totalLevels} → ${sb.totalLevels}` })));
  for (const h of d.heroes) {
    body.append(el('h4', {}, h.name, el('span', { className: 'tag', style: 'margin-left:8px', textContent: h.status === 'same' ? 'no changes' : h.status === 'changed' ? 'changed' : h.status === 'added' ? 'only in the second' : 'only in the first' })));
    if (h.changes.length) {
      const t = el('table'); t.append(el('tr', {}, el('th', { textContent: Forge.t('history.rt.th_stat', 'Stat') }), el('th', { textContent: Forge.t('history.rt.th_before', 'Before') }), el('th', { textContent: Forge.t('history.rt.th_after', 'After') })));
      for (const c of h.changes) t.append(el('tr', {}, el('td', { textContent: LABELS[c.field] || c.field }), el('td', { textContent: c.from }), el('td', { className: c.to > c.from ? 'up' : 'down', textContent: c.to + (typeof c.to === 'number' ? ` (${c.to > c.from ? '+' : ''}${Math.round((c.to - c.from) * 100) / 100})` : '') })));
      body.append(t);
    }
    if (h.equipped) itemLists(body, h.equipped, 'Equipped');
  }
  if (!d.heroes.length) body.append(emptyState({ icon: 'scroll', title: Forge.t('history.rt.no_heroes_title', 'No heroes in either save'), text: Forge.t('history.rt.no_heroes_text', 'Play until the game saves once, then take a snapshot.'), compact: true }));
  body.append(el('h4', { textContent: `Item box (${d.boxCount[0]} → ${d.boxCount[1]} items)` }));
  itemLists(body, d.box, 'Item box');
  if (!d.box.added.length && !d.box.removed.length) body.append(el('div', { className: 'same', textContent: Forge.t('history.rt.box_same', 'Item box is the same.') }));
  return el('div', { className: 'card' }, el('div', { className: 'bar' }, el('h3', { className: 'grow', textContent: Forge.t('history.rt.comparison', 'Comparison') }), el('button', { className: 'ghost', textContent: Forge.t('ui.close', 'Close'), onclick: () => { S.diff = null; render(); } })), body);
}
function itemLists(body, x, what) {
  for (const [list, cls, sign] of [[x.added, 'add', '+'], [x.removed, 'rem', '−']]) {
    if (!list.length) continue;
    body.append(el('div', {}, ...list.slice(0, 40).map(i => el('div', { className: cls, textContent: `${sign} ${i.count > 1 ? i.count + '× ' : ''}${i.text}` })), list.length > 40 ? el('div', { className: 'same', textContent: `… and ${list.length - 40} more` }) : null));
  }
}
async function doRestore(e) {
  const builds = e.builds;
  if (!(await ask(Forge.t('history.rt.restore_title', 'Restore this snapshot?'), [e.label + ', ' + fmtTime(e.ts) + '.', Forge.t('history.rt.restore_msg', 'This puts back the {builds} hero save. Your current save is backed up first, and "Undo last save" on My items can bring it back.', { builds: builds.map(b => Forge.t('history.rt.bit', '{n}-bit', { n: b })).join(Forge.t('history.rt.and', ' and ')) })], Forge.t('ui.restore', 'Restore')))) return;
  const r = await act(() => api('/api/history/restore', { id: e.id, builds }), 'Restored. Your previous save was backed up.');
  if (r) render();
}

// ---- progress chart ----
const PALETTE = ['#e8b455', '#62b0ff', '#6fd58a', '#ff6f6f', '#c79bff', '#4fd1c5', '#ff9f5a', '#9aa3b8'];
const METRICS = { totalLevels: 'Total hero levels', maxLevel: 'Highest hero level', items: 'Items owned', bestPower: 'Best item power', heroes: 'Level of each hero' };
async function viewProgress(v) {
  const st = S.stats = await api('/api/history/stats?build=' + build);
  $('#status').textContent = plural(st.points.length, 'data point'); $('#status').className = 'pill';
  const wrap = el('div', { className: 'wrap' });
  const sel = el('select', { onchange: () => { S.metric = sel.value; localStorage.setItem('histMetric', S.metric); draw(); } },
    ...Object.entries(METRICS).map(([k, l]) => el('option', { value: k, textContent: l, selected: k === S.metric })));
  const canvas = el('canvas', { id: 'chart' }), legend = el('div', { className: 'legend' }), tip = el('div', { className: 'note', textContent: Forge.t('history.rt.hover_point', 'Hover a point for details.') });
  wrap.append(card('Progress over time', 'Each point is one snapshot or save-editor backup of the ' + build + '-bit save. "Best item power" is the sum of an item\'s stat modifiers, ignoring the shop.',
    field('Show', sel), canvas, legend, tip));
  const tbl = el('table', { className: 't' }, el('tr', {}, ...['When', 'Entry', 'Heroes', 'Items', 'Best item', 'Power'].map(h => el('th', { textContent: h }))));
  for (const p of [...st.points].reverse()) tbl.append(el('tr', {}, el('td', { textContent: p.id === 'current' ? 'Now' : fmtTime(p.ts) }), el('td', { textContent: p.label }), el('td', { textContent: Object.entries(p.heroes).map(([n, l]) => `${n} L${l}`).join(', ') }), el('td', { textContent: p.items }), el('td', { textContent: p.best }), el('td', { textContent: p.bestPower })));
  wrap.append(card(Forge.t('history.rt.data', 'Data'), Forge.t('history.rt.data_note', 'The same numbers as the chart.'), st.points.length ? tbl : emptyState({ icon: 'scroll', title: Forge.t('history.rt.no_data', 'No data yet'), text: Forge.t('history.rt.no_data_text', 'Take a snapshot on the Timeline tab to start the history.'), compact: true })));
  v.replaceChildren(wrap);
  const m = localStorage.getItem('histMetric'); if (METRICS[m]) { S.metric = m; sel.value = m; }
  let hit = [];
  function draw() {
    const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const g = canvas.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    const pts = st.points; hit = [];
    legend.replaceChildren();
    if (pts.length < 1) { g.fillStyle = '#8d91a3'; g.font = '13px Segoe UI'; g.fillText('No data yet', W / 2 - 30, H / 2); return; }
    let series;
    if (S.metric === 'heroes') {
      const names = [...new Set(pts.flatMap(p => Object.keys(p.heroes)))];
      series = names.map((n, i) => ({ name: n, color: PALETTE[i % PALETTE.length], pts: pts.filter(p => n in p.heroes).map(p => ({ p, y: p.heroes[n] })) }));
    } else series = [{ name: METRICS[S.metric], color: PALETTE[0], pts: pts.map(p => ({ p, y: p[S.metric] })) }];
    const L = 52, R = 16, T = 14, B = 30, w = W - L - R, h = H - T - B;
    const t0 = pts[0].ts, t1 = Math.max(pts.at(-1).ts, t0 + 1);
    const all = series.flatMap(s => s.pts.map(q => q.y)); let lo = Math.min(...all), hi = Math.max(...all);
    if (lo === hi) { lo -= 1; hi += 1; } lo = Math.min(lo, 0) === 0 && lo >= 0 && lo < hi * 0.5 ? 0 : lo;
    const X = t => L + (pts.length === 1 ? w / 2 : (t - t0) / (t1 - t0) * w), Y = y => T + h - (y - lo) / (hi - lo) * h;
    g.strokeStyle = '#282c3a'; g.fillStyle = '#8d91a3'; g.font = '11px Segoe UI'; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { const y = T + h * i / 4, val = hi - (hi - lo) * i / 4; g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.fillText(String(Math.round(val * 10) / 10), 6, y + 4); }
    for (let i = 0; i <= 3; i++) { const t = t0 + (t1 - t0) * i / 3; const d = new Date(t); g.fillText(d.toLocaleDateString([], { month: 'short', day: 'numeric' }), Math.min(X(t) - 14, W - 60), H - 10); }
    for (const s of series) {
      g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath();
      s.pts.forEach((q, i) => { const x = X(q.p.ts), y = Y(q.y); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
      g.fillStyle = s.color;
      for (const q of s.pts) { const x = X(q.p.ts), y = Y(q.y); g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill(); hit.push({ x, y, s, q }); }
      legend.append(el('span', {}, el('i', { style: 'background:' + s.color }), s.name));
    }
  }
  canvas.onmousemove = ev => {
    const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = null, bd = 18 * 18;
    for (const h of hit) { const d = (h.x - x) ** 2 + (h.y - y) ** 2; if (d < bd) { bd = d; best = h; } }
    tip.textContent = best ? `${best.s.name}: ${best.q.y} · ${best.q.p.id === 'current' ? 'now' : fmtTime(best.q.p.ts)} · ${best.q.p.label}` : 'Hover a point for details.';
    canvas.style.cursor = best ? 'pointer' : '';
  };
  canvas.onclick = ev => {
    const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const h = hit.find(h => (h.x - x) ** 2 + (h.y - y) ** 2 < 18 * 18);
    if (h && h.q.p.id !== 'current') { S.picked = [h.q.p.id]; setTab('timeline'); }
  };
  draw();
  if (!viewProgress.rs) { viewProgress.rs = true; window.addEventListener('resize', () => { if (tab === 'progress') render(); }); }
}

// ---- rules presets ----
async function viewRules(v) {
  const data = S.rules = await api('/api/history/presets');
  $('#status').textContent = plural(data.presets.length, 'preset'); $('#status').className = 'pill';
  const wrap = el('div', { className: 'wrap' });
  const dead = data.rules.every(r => r.dead);
  if (dead) wrap.append(el('div', { className: 'warnbox', textContent: Forge.t('history.rt.dead_rules', 'Dungeon Defenders does not read these ini multipliers, so the game ignores them. You can still keep presets, compare and share them; applying reports which settings the game would not use.') }));
  if (!S.preset || !data.presets.some(p => p.name === S.preset)) S.preset = data.presets[0]?.name;
  const chosen = data.presets.find(p => p.name === S.preset);
  const list = el('div', { className: 'bar' }, ...data.presets.map(p => el('button', { className: 'chip' + (p.name === S.preset ? ' on' : ''), textContent: p.name + (p.builtin ? '' : ' •'), title: p.note || '', onclick: () => { S.preset = p.name; S.editing = null; render(); } })));
  const cmpTable = el('table', { className: 't' }, el('tr', {}, ...['Rule', 'Current', chosen ? chosen.name : 'Preset', ''].map(h => el('th', { textContent: h }))));
  let differs = 0;
  for (const r of data.rules) {
    const want = chosen && chosen.values[r.id], same = want === undefined || want === null ? true : String(r.current) === String(want);
    if (!same) differs++;
    cmpTable.append(el('tr', { className: same ? '' : 'diffrow' }, el('td', { textContent: r.label }), el('td', { textContent: r.current ?? 'not set' }), el('td', { textContent: want ?? 'unchanged' }), el('td', { className: 'same', textContent: r.dead ? 'no effect in game' : '' })));
  }
  const acts = el('div', { className: 'bar' },
    el('button', { className: 'primary', textContent: Forge.t('history.rt.apply_preset', 'Apply preset'), disabled: !chosen || data.running, onclick: () => applyPreset(chosen) }),
    el('button', { textContent: Forge.t('history.rt.edit_copy', 'Edit as a copy…'), disabled: !chosen, onclick: () => { S.editing = { name: chosen.builtin ? Forge.t('history.rt.copy_suffix', '{name} copy', { name: chosen.name }) : chosen.name, note: chosen.note, values: { ...chosen.values }, overwrite: !chosen.builtin }; render(); } }),
    el('button', { textContent: Forge.t('devtools.rt.export', 'Export…'), disabled: !chosen, onclick: async () => { const j = await api('/api/history/presets/export?names=' + encodeURIComponent(chosen.name)); download(`rules-preset-${chosen.name.replace(/\W+/g, '-')}.json`, JSON.stringify(j, null, 1)); } }),
    el('button', { textContent: Forge.t('ui.delete', 'Delete'), disabled: !chosen || chosen.builtin, title: chosen && chosen.builtin ? Forge.t('history.rt.builtin_nodel', 'Built-in presets cannot be deleted') : '', onclick: async () => { if (await ask(Forge.t('history.rt.del_preset_title', 'Delete preset {name}?', { name: chosen.name }), [Forge.t('history.rt.cannot_undo', 'This cannot be undone.')], Forge.t('ui.delete', 'Delete'), { danger: true })) act(async () => { await api('/api/history/presets/delete', { name: chosen.name }); S.preset = null; await render(); }, Forge.t('history.rt.preset_deleted', 'Preset deleted')); } }),
    el('span', { className: 'grow' }),
    el('button', { textContent: Forge.t('history.rt.save_as_preset', 'Save current values as preset…'), onclick: () => { S.editing = { name: '', note: '', values: Object.fromEntries(data.rules.filter(r => r.current !== null && r.current !== undefined).map(r => [r.id, String(r.current)])), overwrite: false }; render(); } }),
    el('button', { textContent: Forge.t('settings.rt.import', 'Import') + '…', onclick: () => $('#presetFile').click() }));
  const file = el('input', { type: 'file', id: 'presetFile', accept: '.json', hidden: true, onchange: async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    let j; try { j = JSON.parse(await f.text()); } catch { return toast(Forge.t('history.rt.bad_json', 'That file is not valid JSON.'), true); }
    act(async () => { const r = await api('/api/history/presets/import', { data: j }); await render(); return r; }, r => `Imported ${r.added.length}${r.skipped.length ? ', skipped ' + r.skipped.join(', ') : ''}`);
  } });
  wrap.append(card('Game rules presets', 'Built-in presets cannot be changed; edit a copy to make your own (user presets are marked •). Applying sets the values in the tool; use "Apply to game" on the main page to write them into the game while it is closed.',
    list, chosen && chosen.note ? el('div', { className: 'note', textContent: chosen.note }) : null, cmpTable,
    el('div', { className: 'note', textContent: differs ? plural(differs, 'rule') + ' would change.' : 'This preset matches the current values.' }), acts, file));
  if (S.editing) wrap.append(presetEditor(data));
  v.replaceChildren(wrap);
}
function validRule(r, val) {
  val = String(val).trim();
  if (val === '') return null;
  return (r.kind === 'bool' ? /^(true|false)$/i.test(val) : r.kind === 'int' ? /^[1-9]\d?$/.test(val) : /^\d{1,6}(\.\d{1,4})?$/.test(val)) ? null :
    r.kind === 'bool' ? 'Use true or false.' : r.kind === 'int' ? 'A whole number from 1 to 99.' : 'A number like 1 or 1.5 (up to 6 digits, 4 decimals).';
}
function presetEditor(data) {
  const e = S.editing;
  const name = el('input', { type: 'text', value: e.name, maxLength: 40, placeholder: Forge.t('history.rt.ph_preset', 'e.g. Weekend raid') }), note = el('input', { type: 'text', value: e.note || '', maxLength: 120 });
  const nameErr = el('div', { className: 'err' });
  const inputs = {}, errs = {};
  const save = el('button', { className: 'primary', textContent: Forge.t('history.rt.save_preset', 'Save preset') });
  const form = el('div', { className: 'form' });
  for (const r of data.rules) {
    const inp = el('input', { type: 'text', value: e.values[r.id] ?? '', placeholder: r.kind === 'bool' ? 'true / false' : Forge.t('history.rt.unchanged', 'unchanged') });
    const err = el('div', { className: 'err' }); inputs[r.id] = inp; errs[r.id] = err;
    const w = field(r.label, inp, 'Leave empty to leave this rule alone.'); w.querySelector('.err').replaceWith(err); form.append(w);
  }
  const check = () => {
    let ok = true;
    const nm = name.value.trim();
    const nameBad = !/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/.test(nm) ? 'Letters, digits, spaces, - _ . (up to 40).' : data.presets.some(p => p.builtin && p.name === nm) ? 'That is a built-in preset name.' : '';
    nameErr.textContent = nameBad; if (nameBad) ok = false;
    let any = false;
    for (const r of data.rules) { const m = validRule(r, inputs[r.id].value); errs[r.id].textContent = m || ''; inputs[r.id].parentElement.classList.toggle('invalid', !!m); if (m) ok = false; if (inputs[r.id].value.trim()) any = true; }
    save.disabled = !ok || !any; return ok;
  };
  for (const i of [name, ...Object.values(inputs)]) i.oninput = check;
  save.onclick = async () => {
    if (!check()) return;
    const values = Object.fromEntries(Object.entries(inputs).filter(([, i]) => i.value.trim()).map(([k, i]) => [k, i.value.trim()]));
    const exists = data.presets.some(p => p.name === name.value.trim());
    if (exists && !(await ask(Forge.t('history.rt.replace_preset_title', 'Replace preset {name}?', { name: name.value.trim() }), [Forge.t('history.rt.replace_preset_msg', 'A preset with this name exists. Its values will be replaced.')], Forge.t('mods.rt.replace', 'Replace')))) return;
    act(async () => { await api('/api/history/presets/save', { name: name.value.trim(), note: note.value, values, overwrite: exists }); S.preset = name.value.trim(); S.editing = null; await render(); }, 'Preset saved');
  };
  const nameWrap = field('Preset name', name, 'Shown on the buttons above.'); nameWrap.querySelector('.err').replaceWith(nameErr);
  const c = card('Edit preset', 'Empty fields are left unchanged when the preset is applied.', el('div', { className: 'form' }, nameWrap, field('Description', note)), form,
    el('div', { className: 'bar' }, save, el('button', { textContent: Forge.t('ui.cancel', 'Cancel'), onclick: () => { S.editing = null; render(); } })));
  check();
  return c;
}
async function applyPreset(p) {
  if (!(await ask(Forge.t('history.rt.apply_preset_title', 'Apply preset {name}?', { name: p.name }), [Forge.t('history.rt.apply_preset_msg', 'Rules not in the preset go back to their default. Nothing is written to the game until you press "Apply to game" on the main page.')], Forge.t('settings.rt.apply', 'Apply')))) return;
  const r = await act(() => api('/api/history/presets/apply', { name: p.name }));
  if (!r) return;
  if (r.noEffect.length) toast(Forge.t('history.rt.applied_noeffect', 'Applied {n}. {m} setting(s) have no effect in this game, so the tool kept none of them.', { n: r.applied.length, m: r.noEffect.length }), r.applied.length === 0);
  else toast(Forge.t('history.rt.applied_n', '{n, plural, one {Applied # setting.} other {Applied # settings.}}', { n: r.applied.length }) + (r.failed.length ? ' ' + Forge.t('history.rt.problems', 'Problems: {list}', { list: r.failed.map(f => f.id + ': ' + f.error).join('; ') }) : ''), r.failed.length > 0);
  render();
}
function download(name, text) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---- export / import setup ----
function viewSetup(v) {
  $('#status').textContent = Forge.t('history.rt.setup_file', 'Setup file'); $('#status').className = 'pill';
  const wrap = el('div', { className: 'wrap' });
  const box = (label, help, checked = true) => { const i = el('input', { type: 'checkbox', checked }); return { i, node: el('div', { className: 'f' }, el('label', { className: 'check' }, i, label), el('small', { textContent: help })) }; };
  const parts = { presets: box('Rules presets you made', 'Your own presets (the built-in ones are always there).'), mods: box('Which mods are switched on', 'The on/off list of mods, for each build. The mod files themselves are not included.'),
    forge: box('Loader settings', 'SkipLauncher, SkipIntro and Bridge from forge.ini, for each build.'), packages: box('Installed packages list', 'Package names and versions, so a new computer knows what to install. No files.'),
    saves: box('My hero saves (includes your heroes and items)', 'Off by default. Only tick this to move your characters to another computer.', false) };
  const exp = el('button', { className: 'primary', textContent: Forge.t('history.rt.export_setup', 'Export my whole setup'), onclick: () => act(async () => {
    const j = await api('/api/history/setup/export?saves=' + (parts.saves.i.checked ? 1 : 0));
    if (!parts.presets.i.checked) j.presets = {};
    for (const b of Object.values(j.builds)) { if (!parts.mods.i.checked) b.mods = {}; if (!parts.forge.i.checked) b.forge = {}; if (!parts.packages.i.checked) b.packages = []; }
    if (!parts.saves.i.checked) delete j.saves;
    const d = new Date(), p = n => String(n).padStart(2, '0');
    download(`forge-setup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.json`, JSON.stringify(j, null, 1));
  }, Forge.t('history.rt.setup_saved', 'Setup file saved to your downloads')) });
  wrap.append(card(Forge.t('history.rt.export_setup', 'Export my whole setup'), Forge.t('history.rt.export_note', 'One file with your settings. No game files are ever included.'), el('div', { className: 'form' }, ...Object.values(parts).map(x => x.node)), el('div', { className: 'bar' }, exp)));
  const imp = card(Forge.t('history.rt.import_setup', 'Import a setup'), Forge.t('history.rt.import_note', 'Choose a file to see exactly what would change. Nothing is applied until you press Apply.'));
  const file = el('input', { type: 'file', accept: '.json', hidden: true, onchange: async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    let j; try { j = JSON.parse(await f.text()); } catch { return toast(Forge.t('history.rt.bad_json', 'That file is not valid JSON.'), true); }
    const r = await act(() => api('/api/history/setup/preview', { bundle: j })); if (!r) return;
    S.bundle = j; S.preview = r; render();
  } });
  imp.append(el('div', { className: 'bar' }, el('button', { textContent: Forge.t('history.rt.choose_setup', 'Choose setup file…'), onclick: () => file.click() })), file);
  wrap.append(imp);
  if (S.preview) wrap.append(previewCard(S.preview, S.bundle));
  v.replaceChildren(wrap);
}
function previewCard(pv, bundle) {
  const sel = {}, body = el('div', { className: 'diff' });
  const sect = (key, title, rows, checked = true) => {
    const i = el('input', { type: 'checkbox', checked: checked && rows.length > 0, disabled: !rows.length }); sel[key] = i;
    body.append(el('h4', {}, el('label', { className: 'check' }, i, title)));
    const t = el('table'); for (const r of rows) t.append(r); body.append(rows.length ? t : el('div', { className: 'same', textContent: Forge.t('history.rt.nothing_in_file', 'Nothing in the file.') }));
  };
  const tr = (...c) => el('tr', {}, ...c.map(x => el('td', { className: x && x.cls, textContent: x && x.t !== undefined ? x.t : x })));
  sect('presets', 'Rules presets', pv.presets.map(p => tr(p.name, { t: { new: 'new', same: 'already the same', differs: 'differs from yours (kept unless "overwrite" is ticked)', builtin: 'built-in name, skipped' }[p.status], cls: p.status === 'new' ? 'up' : 'same' })));
  const modRows = [], setRows = [], pkRows = [];
  for (const [b, x] of Object.entries(pv.builds)) {
    for (const m of x.mods.filter(m => m.status !== 'same' || x.mods.length < 6)) modRows.push(tr(b + '-bit', m.name, { t: m.status === 'same' ? 'no change' : m.status === 'missing' ? 'not installed here, skipped' : (m.wanted ? 'switch on' : 'switch off'), cls: m.status === 'change' ? 'up' : 'same' }));
    for (const s of x.forge) setRows.push(tr(b + '-bit', s.key, { t: s.status === 'same' ? 'no change' : `${s.now} → ${s.wanted}`, cls: s.status === 'change' ? 'up' : 'same' }));
    for (const p of x.packages) pkRows.push(tr(b + '-bit', `${p.id} ${p.version}`, { t: { same: 'installed', installable: 'will install from the packages folder', unavailable: 'not available offline, skipped' }[p.status], cls: p.status === 'installable' ? 'up' : 'same' }));
  }
  sect('mods', 'Mods switched on/off (unchanged ones are hidden)', modRows); sect('settings', 'Loader settings', setRows); sect('packages', 'Packages', pkRows);
  const savesRows = Object.entries(pv.saves).map(([b, s]) => tr(b + '-bit', heroLine(s.summary), { t: s.now ? 'replaces: ' + heroLine(s.now) : 'no save here yet', cls: 'down' }));
  sect('saves', 'Hero saves (your current save is backed up first)', savesRows, false);
  const over = el('input', { type: 'checkbox' });
  const apply = el('button', { className: 'primary', textContent: Forge.t('history.rt.apply_selected', 'Apply selected'), onclick: async () => {
    const parts = Object.fromEntries(Object.entries(sel).map(([k, i]) => [k, i.checked]));
    if (!Object.values(parts).some(Boolean)) return toast(Forge.t('history.rt.tick_section', 'Tick at least one section.'), true);
    if (!(await ask(Forge.t('history.rt.apply_setup_title', 'Apply this setup?'), [Forge.t('history.rt.apply_setup_msg', 'Close the game first. Hero saves are backed up before they are replaced.')], Forge.t('settings.rt.apply', 'Apply')))) return;
    const r = await act(() => api('/api/history/setup/import', { bundle, parts, overwritePresets: over.checked }));
    if (!r) return;
    toast(Forge.t('history.rt.setup_done', 'Done: {presets} preset(s), {mods} mod switch(es), {settings} setting(s), {packages} package(s), {saves} save(s).', { presets: r.presets.length, mods: r.mods, settings: r.settings, packages: r.packages.length, saves: r.saves.length }) + (r.skipped.length ? ' ' + Forge.t('history.rt.skipped', 'Skipped: {list}', { list: r.skipped.join('; ') }) : ''));
    S.preview = null; S.bundle = null; render();
  } });
  return card('Preview', 'This is what the file would do here.', body, el('label', { className: 'check' }, over, 'Overwrite presets that have the same name'),
    el('div', { className: 'bar', style: 'margin-top:8px' }, apply, el('button', { textContent: Forge.t('ui.cancel', 'Cancel'), onclick: () => { S.preview = null; render(); } })));
}

// ---- updates ----
async function viewUpdates(v) {
  const u = S.upd = await api('/api/history/updates'); badge();
  const n = u.rows.filter(r => r.status === 'update').length;
  $('#status').textContent = n ? plural(n, 'update') + ' available' : 'Up to date'; $('#status').className = 'pill' + (n ? ' dirty' : '');
  const wrap = el('div', { className: 'wrap' });
  const t = el('table', { className: 't' }, el('tr', {}, ...['Build', 'Package', 'Installed', 'Available', '', ''].map(h => el('th', { textContent: h }))));
  for (const r of u.rows) t.append(el('tr', {}, el('td', { textContent: r.build + '-bit' }), el('td', { textContent: r.name + ' (' + r.id + ')' }), el('td', { textContent: r.installed }),
    el('td', { className: r.status === 'update' ? 'up' : 'same', textContent: r.latest || '—' }),
    el('td', { className: 'same', textContent: r.status === 'update' ? (r.candidate.installable ? 'update available' : 'listed in the workshop index, file not downloaded') : r.status === 'current' ? 'up to date' : 'no newer copy found' }),
    el('td', {}, r.status === 'update' && r.candidate.installable ? el('button', { className: 'primary', textContent: Forge.t('history.rt.update', 'Update'), disabled: S.tl && S.tl.running, onclick: () => installUpdate(r) }) : null)));
  wrap.append(card('Installed packages', 'Compares what is installed with the files in the packages folder and the workshop library. This never goes online.',
    u.rows.length ? t : emptyState({ icon: 'plug', title: Forge.t('history.rt.no_pkgs_title', 'No packages installed'), text: Forge.t('history.rt.no_pkgs_text', 'Install mods from the Mods or Workshop page; their updates are listed here.'), compact: true }),
    el('div', { className: 'bar', style: 'margin-top:8px' }, el('button', { className: 'primary', textContent: Forge.t('history.rt.update_all', 'Update all'), disabled: !n, onclick: async () => {
      if (!(await ask(Forge.t('history.rt.update_n_title', '{n, plural, one {Update # package?} other {Update # packages?}}', { n }), [Forge.t('history.rt.update_n_msg', 'Each package is installed over the old version. Close the game first.')], Forge.t('history.rt.update_all', 'Update all')))) return;
      for (const r of u.rows.filter(r => r.status === 'update' && r.candidate.installable)) await installUpdate(r, true);
      render();
    } }), el('button', { textContent: Forge.t('history.rt.check_again', 'Check again'), onclick: render }))));
  if (u.available.length) {
    const t2 = el('table', { className: 't' }, el('tr', {}, ...['Package', 'Version', 'From', 'Missing in', ''].map(h => el('th', { textContent: h }))));
    for (const a of u.available) t2.append(el('tr', {}, el('td', { textContent: a.name + ' (' + a.id + ')' }), el('td', { textContent: a.version }), el('td', { textContent: a.source }), el('td', { textContent: a.missingIn.map(b => b + '-bit').join(', ') }),
      el('td', {}, ...(a.installable ? a.missingIn.map(b => el('button', { textContent: Forge.t('history.rt.install_bit', 'Install {n}-bit', { n: b }), onclick: () => installUpdate({ build: b, id: a.id, name: a.name, candidate: { source: a.source, file: a.file, version: a.version } }) })) : []))));
    wrap.append(card('Available but not installed', 'Packages found offline that this build does not have yet.', t2));
  }
  v.replaceChildren(wrap);
}
async function installUpdate(r, quiet) {
  const out = await installFlow('/api/history/updates/install', { build: r.build, id: r.id, source: r.candidate.source, file: r.candidate.file });
  if (out && !quiet) { toast(Forge.t('history.rt.pkg_installed', '{name} {version} installed ({build}-bit).', { name: r.name, version: out.version, build: r.build })); render(); }
  return out;
}

// ---- wizard ----
// Installs a package through one of our routes, asking about each thing the package manager wants confirmed.
const FLAGS = { risk: ['acceptRisk', 'This package uses risky features'], overwrite: ['overwrite', 'Some mods already exist'], conflicts: ['acceptConflicts', 'This package conflicts with another one'] };
async function installFlow(url, body, quiet) {
  for (let i = 0; i < 4; i++) {
    try { return await api(url, body); }
    catch (e) {
      const f = e.data && FLAGS[e.data.overridable];
      if (!f || body[f[0]]) { toast(e.message, true); return null; }
      const lines = [e.message].concat((e.data.issues || []).slice(0, 8), [e.data.overridable === 'overwrite' ? 'The old files are moved to mods-removed, not deleted. Continue?' : 'Install anyway?']);
      if (!(await ask(f[1], lines, 'Continue'))) return null;
      body = { ...body, [f[0]]: true };
    }
  }
  return null;
}
async function installStarter(b) {
  const r = await installFlow('/api/history/wizard/starter', { build: b });
  if (r) { toast(Forge.t('history.rt.starter_installed', 'Starter package installed')); render(); }
}
async function viewWizard(v) {
  const w = S.wiz = await api('/api/history/setup/status');
  $('#status').textContent = w.first ? 'First run' : 'Setup'; $('#status').className = 'pill' + (w.first ? ' dirty' : '');
  const wrap = el('div', { className: 'wrap' });
  const bs = Object.values(w.builds);
  const present = bs.filter(b => b.exe);
  wrap.append(w.first ? el('div', { className: 'warnbox', textContent: Forge.t('history.rt.welcome', "Welcome to Defender's Forge. This checks your game folder and gets the mod loader ready. Every step is optional and nothing is changed until you press its button.") }) : null);
  // 1 detect
  wrap.append(card('1. Your game', 'Where the tool found Dungeon Defenders.', el('div', { className: 'mono', textContent: w.game }),
    el('div', { style: 'margin-top:6px' }, ...bs.map(b => el('span', { className: 'tag', textContent: `${b.build}-bit: ${b.exe ? 'found' : 'not found'}` })))));
  // 2 loader
  const loaderRows = bs.map(b => el('div', { className: 'chk' }, el('span', { className: 'led ' + (!b.exe ? '' : b.loader === 'missing' ? 'bad' : b.loader === 'current' || b.loader === 'installed' ? 'ok' : 'warn') }),
    el('div', { className: 'd' }, el('b', { textContent: b.build + '-bit loader' }), el('small', { textContent: !b.exe ? 'No game here.' : { missing: 'Not installed.', current: 'Installed and up to date.', installed: 'Installed.', older: 'Installed; the bundled build is newer.', different: 'Installed; it differs from the bundled build.' }[b.loader] + (b.bundledLoader ? '' : ' (no bundled build to install)') })),
    b.exe && b.bundledLoader && b.loader !== 'current' ? el('button', { className: 'primary', textContent: b.loader === 'missing' ? 'Install' : 'Update', disabled: w.running, title: w.running ? 'Close the game first' : '', onclick: async () => {
      const replace = b.loader !== 'missing';
      if (replace && !(await ask(Forge.t('history.rt.replace_loader_title', 'Replace the {build}-bit loader?', { build: b.build }), [Forge.t('history.rt.replace_loader_msg', "The current dinput8.dll is copied to the tool's loader-backup folder first.")], Forge.t('mods.rt.replace', 'Replace')))) return;
      act(async () => { await api('/api/history/wizard/loader', { build: b.build, replace }); await render(); }, 'Loader installed');
    } }) : null));
  wrap.append(card('2. Loader', 'The loader (dinput8.dll) lets the game run Lua mods. Replaced files are backed up first.', ...loaderRows));
  // 3 defaults + starter
  const defs = ['SkipLauncher', 'SkipIntro', 'Bridge'], defVals = { SkipLauncher: 1, SkipIntro: 1, Bridge: 0 };
  const defHelp = { SkipLauncher: 'Press Play on the launcher automatically (default on).', SkipIntro: 'Skip the startup videos (default on).', Bridge: 'Test bridge. Keep it OFF unless you are testing the loader (default off).' };
  const boxes = {}; const cards3 = [];
  for (const b of present) {
    boxes[b.build] = {};
    const rows = defs.map(k => { const i = el('input', { type: 'checkbox', checked: b.settings ? b.settings[k] !== defVals[k] : true }); boxes[b.build][k] = i;
      return el('label', { className: 'check' }, i, el('span', {}, `${k} = ${defVals[k]}`, el('small', { style: 'display:block;color:var(--dim)', textContent: `${defHelp[k]} Now: ${b.settings ? b.settings[k] : 'not set'}.` }))); });
    const starter = b.starter;
    cards3.push(el('div', { className: 'f' }, el('div', { className: 'lbl', textContent: b.build + '-bit' }), ...rows,
      el('div', { className: 'bar' }, el('button', { textContent: Forge.t('history.rt.apply_defaults', 'Apply defaults'), disabled: w.running, onclick: () => {
        const keys = defs.filter(k => boxes[b.build][k].checked); if (!keys.length) return toast(Forge.t('history.rt.tick_setting', 'Tick at least one setting.'), true);
        act(async () => { await api('/api/history/wizard/defaults', { build: b.build, keys }); await render(); }, 'Defaults applied'); } }),
      starter ? el('button', { className: starter.installed ? '' : 'primary', textContent: starter.installed ? 'Starter installed' : `Install ${starter.id} ${starter.version}`, disabled: starter.installed || w.running,
        onclick: () => installStarter(b.build) }) : el('span', { className: 'note', textContent: Forge.t('history.rt.no_starter', 'No starter package found.') }))));
  }
  wrap.append(card('3. Defaults and starter package', 'Pick what to apply for each build. Ticked settings are put back to their default value.', el('div', { className: 'form' }, ...cards3)));
  // 4 health
  const checks = w.checks.map(c => el('div', { className: 'chk' }, el('span', { className: 'led ' + c.status }), el('div', { className: 'd' }, el('b', { textContent: c.label }), el('small', { textContent: c.detail }))));
  const bad = w.checks.filter(c => c.status === 'bad').length, warn = w.checks.filter(c => c.status === 'warn').length;
  wrap.append(card('4. Health checklist', bad ? plural(bad, 'problem') + ' to fix.' : warn ? plural(warn, 'thing') + ' worth a look.' : 'Everything looks good.', ...checks,
    el('div', { className: 'bar', style: 'margin-top:8px' }, el('button', { textContent: Forge.t('history.rt.check_again', 'Check again'), onclick: render }),
      el('button', { className: 'primary', textContent: w.done ? 'Setup finished (mark again)' : 'Finish setup', onclick: () => act(async () => { await api('/api/history/wizard/done', { done: true }); await render(); }, 'Setup marked as done. The welcome prompt will not appear again.') }),
      w.done ? el('button', { className: 'ghost', textContent: Forge.t('history.rt.show_welcome', 'Show the welcome prompt again'), onclick: () => act(async () => { await api('/api/history/wizard/done', { done: false }); await render(); }, Forge.t('history.rt.welcome_next', 'The prompt will appear next time the main page opens')) }) : null)));
  v.replaceChildren(wrap);
}

// ---- start ----
$('#tabbar').setAttribute('role', 'tablist'); $('#tabbar').setAttribute('aria-label', 'History sections');
for (const b of document.querySelectorAll('#tabbar button')) { b.setAttribute('role', 'tab'); b.onclick = () => setTab(b.dataset.tab); }
$('#tabbar').addEventListener('keydown', e => { const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!k) return; const bs = [...document.querySelectorAll('#tabbar button')], i = bs.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); const n = bs[(i + k + bs.length) % bs.length]; n.focus(); setTab(n.dataset.tab); });
for (const b of document.querySelectorAll('#buildSwitch button')) b.onclick = () => setBuild(b.dataset.build);
for (const x of document.querySelectorAll('#buildSwitch button')) x.classList.toggle('on', x.dataset.build === build);
for (const b of document.querySelectorAll('#tabbar button')) { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', String(b.dataset.tab === tab)); b.tabIndex = b.dataset.tab === tab ? 0 : -1; }
render(); badge();
whenUI(() => { if (window.Forge && Forge.registerShortcut) Forge.registerShortcut({ keys: ['←', '→'], label: 'Switch history section (when a tab is focused)', group: 'This page' }); });
