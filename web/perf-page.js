'use strict';
// Profiler page. Polls /api/perf; thresholds, build, demo and sort are saved in localStorage (nothing here writes to the game).
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k !== null && k !== undefined && k !== false)); return e; };
const whenForge = fn => { const F = (window.Forge = window.Forge || {}); if (!F.loaded && !F._q) { F._q = []; F.ready = f => { F._q.push(f); }; } F.ready(fn); }; // runs once the shared UI script (ui.js) is ready
function toast(msg, bad) { if (window.Forge && Forge.loaded) return Forge.toast(msg, bad ? 'bad' : 'ok'); const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 6000 : 2500); }

// Styled dialogs from the shared design system (ui.js), native ones only as a fallback if it has not loaded.
const ask = (message, o) => { if (!(window.Forge && Forge.loaded)) return Promise.resolve(confirm(message)); const body = document.createElement('div'); body.style.whiteSpace = 'pre-line'; body.textContent = message; return Forge.confirm(Object.assign({ body }, o)); };
const emptyBox = (o, fallback) => (window.Forge && Forge.loaded ? Forge.empty(o) : el('div', { className: 'empty', textContent: fallback }));
async function api(url) { const res = await fetch(url); const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || res.statusText); return out; }
const store = { get(k, d) { try { const v = localStorage.getItem('forge.perf.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('forge.perf.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };

const SPEC = [   // key, label, help, unit, step
  ['warnMs', 'Mod warning', 'A mod whose average cost per frame passes this turns amber.', 'ms', 0.05],
  ['critMs', 'Mod critical', 'Passing this turns the mod red. Must be at least the warning level.', 'ms', 0.1],
  ['totalWarnMs', 'All mods together', 'Warn when the sum of all mods passes this.', 'ms', 0.5],
  ['frameWarnMs', 'Frame time', 'Warn when a whole frame takes longer than this (20 ms is about 50 fps).', 'ms', 1],
  ['hookWarn', 'Hooks per mod', 'Warn when one mod installs more hooks than this.', 'hooks', 1],
  ['drawWarn', 'Draw calls per mod', 'Warn when one mod draws more than this each frame.', 'draws', 10],
  ['historyLen', 'History length', 'How many samples the graphs keep (one per second).', 'samples', 10],
  ['refreshMs', 'Refresh every', 'How often this page asks for new numbers.', 'ms', 100],
];
let defaults = null, limits = null, thr = null, last = null, paused = false, timer = 0, sortKey = store.get('sort', 'avgMs'), sortDir = store.get('sortDir', -1);
const fmtMs = n => n === undefined || n === null ? '-' : (n < 10 ? n.toFixed(2) : n.toFixed(1));

function level(avg) { return avg >= thr.critMs ? 'crit' : avg >= thr.warnMs ? 'warn' : ''; }
function validate(vals) {
  const errs = {};
  for (const [k] of SPEC) {
    const v = vals[k], [lo, hi] = limits[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) errs[k] = 'Enter a number.';
    else if (v < lo || v > hi) errs[k] = `Use a value from ${lo} to ${hi}.`;
  }
  if (!errs.warnMs && !errs.critMs && vals.critMs < vals.warnMs) errs.critMs = 'The critical level must not be below the warning level.';
  return errs;
}
function buildSettings() {
  const box = $('#set'); box.replaceChildren();
  for (const [k, label, help, unit, step] of SPEC) {
    const input = el('input', { type: 'number', id: 'f_' + k, step, min: limits[k][0], max: limits[k][1], value: thr[k] });
    const err = el('div', { className: 'err', id: 'e_' + k });
    input.oninput = () => {
      const vals = { ...thr, [k]: input.value === '' ? NaN : Number(input.value) }, errs = validate(vals);
      for (const [kk] of SPEC) { $('#e_' + kk).textContent = errs[kk] || ''; $('#f_' + kk).parentElement.parentElement.classList.toggle('bad', !!errs[kk]); }
      if (!Object.keys(errs).length) { thr = vals; store.set('thr', thr); $('#setNote').textContent = 'Saved.'; if (last) render(last); } else $('#setNote').textContent = 'Not saved: fix the red fields.';
    };
    box.append(el('div', { className: 'fld' }, el('label', { htmlFor: 'f_' + k, textContent: label }), el('div', { className: 'in' }, input, el('span', { className: 'unit', textContent: unit + ' (default ' + defaults[k] + ')' })), el('div', { className: 'help', textContent: help }), err));
  }
}
function loadThr() {
  const saved = store.get('thr', null), t = { ...defaults };
  if (saved && typeof saved === 'object') for (const [k] of SPEC) if (typeof saved[k] === 'number') t[k] = saved[k];
  thr = Object.keys(validate(t)).length ? { ...defaults } : t;
}

function spark(canvas, values, color, ceil) {
  const c = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  if (values.length < 2) return;
  const max = Math.max(ceil || 0, ...values, 0.001) * 1.1;
  c.strokeStyle = color; c.lineWidth = 2; c.beginPath();
  values.forEach((v, i) => { const x = i / (values.length - 1) * (w - 4) + 2, y = h - 3 - (v / max) * (h - 6); i ? c.lineTo(x, y) : c.moveTo(x, y); });
  c.stroke(); c.lineTo(w - 2, h); c.lineTo(2, h); c.closePath(); c.globalAlpha = .13; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
}
function setPill(id, text, cls) { const p = $(id); p.textContent = text; p.className = 'pill ' + (cls || ''); }
const COLORS = { '': '#6fd58a', warn: '#e8b455', crit: '#ff6f6f' };

function warnings(s) {
  const out = [], p = s.perf;
  if (!p) return out;
  if (p.frameMs > thr.frameWarnMs) out.push(['crit', `Frame time is ${fmtMs(p.frameMs)} ms (limit ${thr.frameWarnMs} ms, about ${Math.round(1000 / p.frameMs)} fps).`]);
  if (p.totalMs > thr.totalWarnMs) out.push(['warn', `All mods together cost ${fmtMs(p.totalMs)} ms per frame (limit ${thr.totalWarnMs} ms).`]);
  for (const m of p.mods) {
    const l = level(m.avgMs);
    if (l) out.push([l, `${m.name} averages ${fmtMs(m.avgMs)} ms per frame (${l === 'crit' ? 'critical' : 'warning'} level ${l === 'crit' ? thr.critMs : thr.warnMs} ms).`]);
    if (m.hooks > thr.hookWarn) out.push(['warn', `${m.name} installs ${m.hooks} hooks (limit ${thr.hookWarn}).`]);
    if (m.drawCalls > thr.drawWarn) out.push(['warn', `${m.name} makes ${m.drawCalls} draw calls per frame (limit ${thr.drawWarn}).`]);
    if (m.errors > 0) out.push(['crit', `${m.name} reported ${m.errors} error(s). See the log in Dev tools.`]);
  }
  return out.sort((a, b) => (a[0] === 'crit' ? 0 : 1) - (b[0] === 'crit' ? 0 : 1));
}

function render(s) {
  last = s;
  $('#demoBanner').hidden = !s.demo;
  setPill('#pGame', s.gameRunning ? 'Game: running' : 'Game: not running', s.gameRunning ? 'ok' : 'bad');
  setPill('#pBridge', s.bridge ? 'Bridge: on' : 'Bridge: off', s.bridge ? 'ok' : 'bad');
  setPill('#pLive', s.demo ? 'DEMO data' : s.fresh ? 'Profiler data: updating' : s.perf ? 'Profiler data: stale' : 'Profiler data: none', s.demo ? 'warn' : s.fresh ? 'ok' : 'bad');
  $('#status').textContent = s.demo ? 'DEMO' : s.fresh ? 'Live' : 'Waiting'; $('#status').className = 'pill' + (s.fresh && !s.demo ? ' live' : s.demo ? ' dirty' : '');
  $('#age').textContent = !s.demo && s.ageMs != null ? `last update ${(s.ageMs / 1000).toFixed(1)} s ago` : '';
  const notes = [];
  if (!s.demo) {
    if (s.error) notes.push(s.error);
    if (!s.loaderInstalled) notes.push('The ' + s.build + '-bit mod loader is not installed. Use Mods > loader setup, or Play with Live Editing.');
    else if (!s.modInstalled) notes.push('The profiler mod (perfprobe.lua) is not in the ' + s.build + '-bit mods folder yet, so no numbers can arrive. Tick “Demo data” to see how the page looks.');
    else if (!s.bridge) notes.push('The profiler only writes while the test bridge is on. Close the game, open Dev tools > Lua console, switch the bridge on (Bridge=1 in forge.ini), and start the game again.');
    else if (!s.gameRunning) notes.push('Start the game. The numbers appear about once a second. Tick “Demo data” to see an example.');
    else if (!s.fresh) notes.push('Waiting for perf.json. The game writes it while it runs with the mods loaded (check the log in Dev tools).');
  }
  $('#notes').replaceChildren(...notes.map(n => el('div', { className: 'note', textContent: n })));

  const p = s.perf, hist = s.history || [];
  if (!p) { for (const id of ['frame', 'total', 'worst', 'hooks']) { $('#' + id).textContent = '-'; $('#' + id).className = 'big'; } for (const id of ['frameSub', 'totalSub', 'worstSub', 'hooksSub']) $('#' + id).textContent = ''; }
  else {
    $('#frame').textContent = fmtMs(p.frameMs) + ' ms'; $('#frame').className = 'big' + (p.frameMs > thr.frameWarnMs ? ' crit' : '');
    $('#frameSub').textContent = `${Math.round(p.fps)} fps` + (p.uptime ? `, game up ${Math.round(p.uptime)} s` : '');
    $('#total').textContent = fmtMs(p.totalMs) + ' ms'; $('#total').className = 'big' + (p.totalMs > thr.totalWarnMs ? ' warn' : '');
    $('#totalSub').textContent = p.frameMs > 0 ? `${(p.totalMs / p.frameMs * 100).toFixed(1)}% of the frame, ${p.mods.length} mods` : `${p.mods.length} mods`;
    const w = p.mods.reduce((a, m) => (!a || m.avgMs > a.avgMs ? m : a), null);
    $('#worst').textContent = w ? w.name : '-'; $('#worst').className = 'big' + (w && level(w.avgMs) ? ' ' + level(w.avgMs) : '');
    $('#worstSub').textContent = w ? `${fmtMs(w.avgMs)} ms average, ${fmtMs(w.maxMs)} ms worst` : '';
    $('#hooks').textContent = p.mods.reduce((a, m) => a + m.hooks, 0) + ' / ' + p.mods.reduce((a, m) => a + m.drawCalls, 0);
    $('#hooksSub').textContent = 'hooks installed / draw calls per frame';
  }
  const n = Math.min(hist.length, thr.historyLen), h = hist.slice(-n);
  spark($('#frameC'), h.map(x => x.frameMs), '#62b0ff', thr.frameWarnMs);
  spark($('#totalC'), h.map(x => x.totalMs), '#e8b455', thr.totalWarnMs);

  const ws = warnings(s);
  $('#warns').replaceChildren(...ws.slice(0, 12).map(([l, t]) => el('div', { className: l, textContent: t })), ...(ws.length > 12 ? [el('div', { textContent: `…and ${ws.length - 12} more` })] : []));

  const q = $('#find').value.trim().toLowerCase(), only = $('#onlyWarn').checked;
  let mods = p ? p.mods.slice() : [];
  const warned = m => level(m.avgMs) || m.errors > 0 || m.hooks > thr.hookWarn || m.drawCalls > thr.drawWarn;
  mods = mods.filter(m => (!q || m.name.toLowerCase().includes(q)) && (!only || warned(m)));
  mods.sort((a, b) => (sortKey === 'name' ? a.name.localeCompare(b.name) * -sortDir : (a[sortKey] - b[sortKey]) * sortDir) || a.name.localeCompare(b.name));
  const scale = Math.max(thr.critMs * 1.25, ...mods.map(m => m.avgMs), 0.01);
  const rows = mods.map(m => {
    const l = level(m.avgMs), cv = el('canvas', { width: 160, height: 36 });
    spark(cv, h.map(x => x.m[m.name] ?? 0), COLORS[l], thr.warnMs);
    const bar = el('div', { className: 'meter ' + l, title: `warning ${thr.warnMs} ms, critical ${thr.critMs} ms` }, el('i', { style: `width:${Math.min(100, m.avgMs / scale * 100).toFixed(1)}%` }));
    return el('div', { className: 'mr ' + l, role: 'row' }, el('span', { className: 'nm c-name', textContent: m.name, title: m.name + (m.errors ? ` (${m.errors} errors)` : '') }), bar,
      el('span', { className: 'n', textContent: fmtMs(m.avgMs) }), el('span', { className: 'n c-max', textContent: fmtMs(m.maxMs) }),
      el('span', { className: 'n c-hooks', textContent: String(m.hooks) }), el('span', { className: 'n c-draw', textContent: String(m.drawCalls) }), el('span', { className: 'c-spark' }, cv));
  });
  $('#rows').replaceChildren(...(rows.length ? rows : [p ? emptyBox({ icon: 'search', title: 'No mod matches', text: 'Clear the filter to see every mod again.', compact: true, actions: [{ label: 'Clear filter', onClick: () => { $('#find').value = ''; $('#onlyWarn').checked = false; store.set('onlyWarn', false); last && render(last); } }] }, 'No mod matches the filter.') : emptyBox({ icon: 'gem', title: 'No profiler numbers yet', text: 'Start the game with the mod loader and the profiler on, or look at generated example numbers.', compact: true, actions: [{ label: 'Show demo data', primary: true, onClick: () => $('#demo').click() }] }, 'No profiler numbers yet.')]));
}

async function poll() {
  clearTimeout(timer);
  if (!paused) {
    try { render(await api(`/api/perf?build=${$('#build').value}&n=${thr.historyLen}` + ($('#demo').checked ? '&demo=1' : ''))); }
    catch (e) { $('#status').textContent = 'Error'; $('#notes').replaceChildren(el('div', { className: 'note', textContent: 'Cannot reach the tool server: ' + e.message })); }
  }
  timer = setTimeout(poll, thr.refreshMs);
}

function download(name, text, type) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
$('#expJson').onclick = () => {
  if (!last || !last.perf) return toast('There are no numbers to export yet.', true);
  download(`forge-profile-${last.build}-${stamp()}.json`, JSON.stringify({ exported: new Date().toISOString(), demo: last.demo, build: last.build, thresholds: thr, perf: last.perf, history: last.history }, null, 1), 'application/json');
  toast('Exported' + (last.demo ? ' (DEMO data)' : '') + '.');
};
$('#expCsv').onclick = () => {
  if (!last || !last.perf) return toast('There are no numbers to export yet.', true);
  const q = v => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  const lines = ['mod,avg_ms,max_ms,hooks,calls,draw_calls,errors' + (last.demo ? ',DEMO' : '')].concat(last.perf.mods.map(m => [m.name, m.avgMs, m.maxMs, m.hooks, m.calls, m.drawCalls, m.errors].map(q).join(',') + (last.demo ? ',DEMO' : '')));
  download(`forge-profile-${last.build}-${stamp()}.csv`, lines.join('\r\n') + '\r\n', 'text/csv');
  toast('Exported' + (last.demo ? ' (DEMO data)' : '') + '.');
};
$('#reset').onclick = () => { thr = { ...defaults }; store.set('thr', thr); buildSettings(); $('#setNote').textContent = 'Defaults restored.'; if (last) render(last); };
$('#pause').onclick = () => { paused = !paused; $('#pause').textContent = paused ? 'Resume' : 'Pause'; if (!paused) poll(); };
$('#build').onchange = () => { store.set('build', $('#build').value); poll(); };
$('#demo').onchange = () => { store.set('demo', $('#demo').checked); poll(); };
$('#find').oninput = () => last && render(last);
$('#onlyWarn').onchange = () => { store.set('onlyWarn', $('#onlyWarn').checked); last && render(last); };
document.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => {
  sortDir = sortKey === b.dataset.sort ? -sortDir : -1; sortKey = b.dataset.sort;
  store.set('sort', sortKey); store.set('sortDir', sortDir); last && render(last);
});

(async () => {
  try { const d = await api('/api/perf/defaults'); defaults = d.defaults; limits = d.limits; }
  catch (e) { return toast('Cannot reach the tool server: ' + e.message, true); }
  loadThr(); buildSettings();
  $('#build').value = store.get('build', '32'); $('#demo').checked = store.get('demo', false); $('#onlyWarn').checked = store.get('onlyWarn', false);
  poll();
})();
whenForge(f => {
  f.registerCommand({ id: 'perf-pause', title: 'Profiler: pause or resume', group: 'Profiler', run: () => $('#pause').click() });
  f.registerCommand({ id: 'perf-demo', title: 'Profiler: toggle demo data', group: 'Profiler', run: () => $('#demo').click() });
  f.registerCommand({ id: 'perf-json', title: 'Profiler: export JSON', group: 'Profiler', run: () => $('#expJson').click() });
  f.registerCommand({ id: 'perf-csv', title: 'Profiler: export CSV', group: 'Profiler', run: () => $('#expCsv').click() });
  f.registerShortcut({ keys: ['/'], label: 'Filter mods', group: 'Profiler' });
});
document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#find').focus(); } });
