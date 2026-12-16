'use strict';
// Dev tools page: logs and crashes, Lua console, mod scaffold, bug-report bundle, settings.
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const fmtTime = ms => ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

let build = localStorage.getItem('forgeBuild') === '64' ? '64' : '32';
let state = null;           // /api/devtools/state
let tab = localStorage.getItem('dtTab') || 'logs';
const loaded = {};          // tabs built once

function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, !!bad);
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3000);
}
async function api(url, body) {
  url += (url.includes('?') ? '&' : '?') + 'build=' + build;
  if (body && body.build === undefined) body = { ...body, build };
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
async function download(url, filename) {
  const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'build=' + build);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  const a = el('a', { href: URL.createObjectURL(await res.blob()), download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
// modal question; resolves true when confirmed. `check` = optional label of a box that must be ticked.
function ask(title, lines, yes, { check, danger } = {}) {
  const d = $('#ask');
  return new Promise(resolve => {
    const done = v => { d.close(); resolve(v); };
    const box = check ? el('input', { type: 'checkbox' }) : null;
    const ok = el('button', { className: 'primary', textContent: yes, onclick: () => done(true), disabled: !!check });
    if (box) box.onchange = () => { ok.disabled = !box.checked; };
    d.replaceChildren(...[el('h3', { textContent: title }), ...lines.map(l => el('p', { textContent: l })),
      box ? el('label', { className: 'toggle', style: 'margin:8px 0' }, box, check) : null,
      el('div', { className: 'presets', style: 'justify-content:flex-end' }, el('button', { textContent: 'Cancel', onclick: () => done(false) }), ok)].filter(Boolean));
    if (danger) d.style.borderColor = 'var(--red)'; else d.style.borderColor = '';
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

// ---------------------------------------------------------------- generic field (scaffold form and settings)
// spec: {key,label,type:text|number|bool|select|color|textarea|int|enum, options, min,max,step,max(len),pattern,help,rows,required}
function normSpec(s) {
  if (s.type === 'int') return { ...s, type: 'number', step: 1 };
  if (s.type === 'enum') return { ...s, type: 'select', options: s.options.map(o => [o, o]) };
  return s;
}
function validate(s, v) {
  if (s.type === 'number') {
    if (v === '' || v === null || Number.isNaN(Number(v))) return 'Enter a number.';
    if (s.min !== undefined && Number(v) < s.min || s.max !== undefined && Number(v) > s.max) return `Use a value from ${s.min} to ${s.max}.`;
    if (s.step === 1 && !Number.isInteger(Number(v))) return 'Use a whole number.';
  } else if (s.type === 'text' || s.type === 'textarea') {
    if ((s.required || s.key === 'name') && !String(v).trim()) return 'Required.';
    const len = s.maxLen || (s.type === 'text' || s.type === 'textarea' ? s.max : undefined);
    if (len && String(v).length > len) return `At most ${len} characters.`;
    if (s.pattern && !new RegExp(s.pattern).test(String(v).trim())) return 'Not in the expected form. ' + (s.help || '');
  }
  return '';
}
function field(raw, value, def, onChange, { reset = true } = {}) {
  const s = normSpec(raw);
  let input;
  if (s.type === 'bool') input = el('input', { type: 'checkbox', checked: !!value });
  else if (s.type === 'select') {
    input = el('select', {}, ...s.options.map(([v, l]) => el('option', { value: v, textContent: l })));
    input.value = value;
  } else if (s.type === 'textarea') input = el('textarea', { rows: s.rows || 4, value, spellcheck: false });
  else if (s.type === 'color') input = el('input', { type: 'color', value });
  else if (s.type === 'number') input = el('input', { type: 'number', value, min: s.min, max: s.max, step: s.step || 'any' });
  else input = el('input', { type: 'text', value, spellcheck: false, autocomplete: 'off' });
  const id = 'f-' + Math.random().toString(36).slice(2, 8);
  input.id = id;
  const err = el('div', { className: 'err', hidden: true }), help = el('div', { className: 'help', textContent: s.help || '' });
  const rst = el('button', { className: 'rst', textContent: '↺', title: 'Reset to default', type: 'button' });
  const row = el('div', { className: 'dt-field' }, el('label', { htmlFor: id, textContent: s.label }), el('div', { className: 'ctl' }, input, help, err), reset ? rst : el('span'));
  const get = () => s.type === 'bool' ? input.checked : s.type === 'number' ? (input.value === '' ? '' : Number(input.value)) : input.value;
  const set = v => { if (s.type === 'bool') input.checked = !!v; else input.value = v; };
  const update = () => {
    const v = get(), m = validate(s, v);
    err.hidden = !m; err.textContent = m; row.classList.toggle('bad', !!m);
    row.classList.toggle('changed', JSON.stringify(v) !== JSON.stringify(def));
    return !m;
  };
  input.addEventListener(s.type === 'bool' || s.type === 'select' || s.type === 'color' ? 'change' : 'input', () => { if (update()) onChange(get()); else onChange(undefined); });
  rst.onclick = () => { set(def); update(); onChange(get()); };
  update();
  return { row, get, set, update, valid: () => !validate(s, get()), spec: s };
}

// ---------------------------------------------------------------- header / tabs
function setBuildButtons() { document.querySelectorAll('#buildSwitch button').forEach(b => b.classList.toggle('on', b.dataset.build === build)); }
document.querySelectorAll('#buildSwitch button').forEach(b => b.onclick = () => {
  if (build === b.dataset.build) return;
  build = b.dataset.build; localStorage.setItem('forgeBuild', build); setBuildButtons();
  for (const k of Object.keys(loaded)) if (k !== 'settings') delete loaded[k]; // scaffold is redrawn too: its heading names the build (the form is remembered per template)
  refreshState().then(() => show(tab, true));
});
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => show(b.dataset.tab));
async function refreshState() {
  try {
    state = await api('/api/devtools/state');
    const p = $('#status');
    p.textContent = state.running ? 'Game running' : 'Game not running'; p.className = 'pill' + (state.running ? ' live' : '');
    $('#folder').textContent = state.folder;
  } catch (e) { $('#status').textContent = 'Tool error'; toast(e.message, true); }
}
function show(name, force) {
  tab = name; localStorage.setItem('dtTab', name);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.dt-panel').forEach(p => p.classList.toggle('on', p.id === 'p-' + name));
  if (!loaded[name] || force || name === 'console' || name === 'bundle') { loaded[name] = true; ({ logs: initLogs, console: initConsole, scaffold: initScaffold, bundle: initBundle, settings: initSettings })[name](); }
  stopLogTimer(); if (name === 'logs') startLogTimer();
}

// ---------------------------------------------------------------- logs and crashes
let logMode = 'log', logTimer = null, logBusy = false;
const cfgLog = () => state.settings.log;
function stopLogTimer() { clearInterval(logTimer); logTimer = null; }
function startLogTimer() {
  stopLogTimer();
  if (logMode === 'log' && $('#logAuto').checked) logTimer = setInterval(() => { if (!document.hidden) loadLog(true); }, Math.max(1, cfgLog().refreshSec) * 1000);
}
function initLogs() {
  const c = cfgLog();
  $('#logLevel').replaceChildren(...['debug', 'info', 'warn', 'error'].map(l => el('option', { value: l, textContent: l === 'debug' ? 'debug (everything)' : l === 'info' ? 'info and above' : l === 'warn' ? 'warnings and errors' : 'errors only' })));
  $('#logLevel').value = c.minLevel; $('#logAuto').checked = c.autoRefresh;
  $('#logLevel').onchange = () => loadLog(); $('#logMod').onchange = () => loadLog();
  $('#logSearch').oninput = debounce(() => loadLog(), 250);
  $('#logRefresh').onclick = () => loadLog();
  $('#logAuto').onchange = async () => { startLogTimer(); await saveSetting('log', { autoRefresh: $('#logAuto').checked }); };
  $('#logMode').querySelectorAll('button').forEach(b => b.onclick = () => {
    logMode = b.dataset.m;
    $('#logMode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    $('#logTools').style.display = $('#logView').style.display = logMode === 'log' ? '' : 'none';
    $('#crashView').style.display = logMode === 'crash' ? 'grid' : 'none';
    $('#logInfo').textContent = '';
    if (logMode === 'crash') loadCrashes(); else loadLog();
    startLogTimer();
  });
  $('#logView').replaceChildren(el('pre', { id: 'logPre', className: 'dt-log' }));
  loadLog(); startLogTimer();
}
async function loadLog(quiet) {
  if (logBusy) return; logBusy = true;
  try {
    const mod = $('#logMod').value;
    const r = await api(`/api/devtools/log?level=${$('#logLevel').value}&mod=${encodeURIComponent(mod)}&q=${encodeURIComponent($('#logSearch').value)}`);
    const sel = $('#logMod'), keep = sel.value;
    sel.replaceChildren(el('option', { value: '', textContent: '(all)' }), ...r.mods.map(m => el('option', { value: m, textContent: m })));
    sel.value = r.mods.includes(keep) ? keep : '';
    const pre = $('#logPre'), c = cfgLog();
    const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    pre.className = 'dt-log' + (c.wrap ? ' wrap' : '');
    pre.replaceChildren(...r.rows.map(e => el('div', { className: e.level + (e.cont ? ' cont' : '') },
      e.time ? el('span', { className: 't', textContent: e.time }) : null,
      e.mod ? el('span', { className: 'm', textContent: e.mod }) : null,
      e.text, e.repeat > 1 ? el('span', { className: 'rep', textContent: '×' + e.repeat }) : null)));
    if (!r.exists) pre.replaceChildren(window.Forge && Forge.empty ? Forge.empty({ icon: 'scroll', title: 'No forge.log yet', text: 'It appears in ' + state.folder + ' after the game starts once with the loader installed.', actions: [{ label: 'Open Mods', href: 'mods.html' }] }) : el('div', { className: 'debug', textContent: 'No forge.log yet.' }));
    else if (!r.rows.length) pre.replaceChildren(el('div', { className: 'debug', textContent: r.total ? 'Nothing matches the filters (' + r.total + ' lines in the file).' : 'The log is empty.' }));
    if (c.follow && (atEnd || !quiet)) pre.scrollTop = pre.scrollHeight;
    $('#logCounts').replaceChildren(el('span', { className: 'dt-chip error', textContent: r.counts.error + ' errors' }), el('span', { className: 'dt-chip warn', textContent: r.counts.warn + ' warnings' }));
    $('#logInfo').textContent = `${r.matched} of ${r.total} lines${r.cutAtStart ? ' (older lines not read)' : ''} · ${fmtSize(r.size)} · updated ${fmtTime(r.modified)}`;
  } catch (e) { if (!quiet) toast(e.message, true); } finally { logBusy = false; }
}
let crashSel = null;
async function loadCrashes() {
  const box = $('#crashList');
  try {
    const r = await api('/api/devtools/crashes');
    if (!r.crashes.length) { box.replaceChildren(el('div', { className: 'dt-note', textContent: 'No crash reports in ' + state.folder + '. That is good news.' })); return; }
    box.replaceChildren(...r.crashes.map(c => el('div', { className: 'dt-item' + (c.name === crashSel ? ' sel' : ''), onclick: () => openCrash(c.name) },
      el('div', { className: 't', textContent: c.summary }), el('small', { textContent: `${c.time || fmtTime(c.modified)} · ${c.exception || ''}` }), el('small', { textContent: c.name + ' · ' + fmtSize(c.size) }))));
  } catch (e) { toast(e.message, true); }
}
async function openCrash(name) {
  crashSel = name; loadCrashes();
  const box = $('#crashDetail');
  try {
    const r = await api('/api/devtools/crash?name=' + encodeURIComponent(name)), p = r.parsed;
    const kv = (k, v) => v ? [el('dt', { textContent: k }), el('dd', { textContent: v })] : [];
    box.replaceChildren(...[
      el('div', { className: 'dt-card ' + (p.cause === 'mod' ? 'bad' : 'warn') },
        el('h3', { textContent: p.summary }),
        el('dl', { className: 'dt-kv' }, ...kv('Time', p.time), ...kv('Build', p.build), ...kv('What happened', p.what), ...kv('Exception', p.exception), ...kv('Address', p.address), ...kv('Detail', p.access),
          ...(p.blamed ? [...kv('Mod blamed', p.blamed.mod), ...kv('Running', p.blamed.what), ...kv('Last game call', p.blamed.lastCall), ...kv('Defined in', p.blamed.definedIn)] : [])),
        p.advice ? el('p', { className: 'dt-note', textContent: p.advice }) : null),
      el('div', { className: 'dt-btn-row' },
        p.blamed ? el('button', { textContent: 'Show this mod in the log', onclick: () => { $('#logMode button[data-m=log]').click(); $('#logMod').value = p.blamed.mod; $('#logSearch').value = ''; loadLog(); } }) : null,
        el('button', { textContent: 'Export…', title: 'Download the report with your user name and folders removed', onclick: () => download('/api/devtools/crash/export?name=' + encodeURIComponent(name), name).catch(e => toast(e.message, true)) }),
        el('button', { textContent: 'Delete…', title: 'Moves the file to ForgeMods\\crash-removed', onclick: () => deleteCrash(name) })),
      p.lastFunctions.length ? el('div', { className: 'dt-card' }, el('h3', { textContent: 'Last game functions that ran (newest first)' }), el('ol', { className: 'dt-ol' }, ...p.lastFunctions.slice(0, 15).map(f => el('li', { textContent: f })))) : null,
      p.gameError ? el('div', { className: 'dt-card' }, el('h3', { textContent: "The game's own error text" }), el('pre', { className: 'dt-pre', textContent: p.gameError })) : null,
      el('details', {}, el('summary', { textContent: 'Full report' }), el('pre', { className: 'dt-pre', textContent: r.text }))].filter(Boolean));
  } catch (e) { toast(e.message, true); }
}
async function deleteCrash(name) {
  if (!await ask('Delete this crash report?', [name, 'It is moved to ForgeMods\\crash-removed, not erased. The game must be closed.'], 'Delete', { danger: true })) return;
  try { await api('/api/devtools/crash/delete', { name }); toast('Crash report moved to crash-removed'); crashSel = null; $('#crashDetail').replaceChildren(el('div', { className: 'empty', textContent: 'Pick a crash report' })); loadCrashes(); } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------- Lua console
const EXAMPLES = {
  lua: [['Hero health', 'local pc = forge.all("DunDefPlayerController")[1]\nlocal pawn = pc and pc:get("Pawn")\nreturn pawn and pawn:get("Health"), pawn and pawn:get("HealthMax")'],
    ['Current map', 'local wi = forge.all("WorldInfo")[1]\nreturn forge.call(wi, "GetMapName")'], ['Count live players', 'return #forge.all("DunDefPlayer")'], ['Print and return', 'print("hello from the bridge")\nreturn forge.time()']],
  command: [['Show frame rate', 'stat fps'], ['Reload mods', 'forge reload'], ['List maps', 'maps']],
};
let consoleKind = 'lua';
async function initConsole() {
  const body = $('#consoleBody');
  let c;
  try { c = await api('/api/devtools/console'); } catch (e) { body.replaceChildren(el('div', { className: 'dt-card bad', textContent: e.message })); return; }
  const on = c.enabled, br = c.bridge;
  const dis = !on || !br.enabled || !c.gameRunning;
  const statusLine = [
    el('div', { className: 'dt-row' }, el('span', { className: 'led ' + (on ? 'ok' : '') }), el('b', { textContent: 'Console: ' + (on ? 'ON' : 'off') }),
      el('button', { className: 'dt-big-toggle' + (on ? ' on' : ''), textContent: on ? 'Switch off' : 'Switch on…', onclick: () => toggleConsole(!on) }),
      c.offAt ? el('span', { className: 'dt-note', textContent: 'switches itself off at ' + fmtTime(c.offAt) }) : null),
    el('div', { className: 'dt-row', style: 'margin-top:8px' }, el('span', { className: 'led ' + (br.enabled ? 'ok' : '') }), el('b', { textContent: 'Bridge (forge.ini Bridge=' + (br.enabled ? '1' : '0') + ')' }),
      el('button', { textContent: br.enabled ? 'Disable bridge…' : 'Enable bridge…', disabled: !br.iniExists && !br.forgeFolder, onclick: () => toggleBridge(!br.enabled) }),
      el('span', { className: 'led ' + (c.gameRunning ? 'ok' : 'warn'), style: 'margin-left:14px' }), el('span', { textContent: c.gameRunning ? 'Game running' : 'Game not running' }),
      el('span', { className: 'led ' + (br.loaderInstalled ? 'ok' : 'bad'), style: 'margin-left:14px' }), el('span', { textContent: br.loaderInstalled ? 'Loader installed' : 'Loader not installed' })),
  ];
  const out = el('pre', { className: 'dt-pre out', textContent: 'The result appears here.' }), meta = el('div', { className: 'dt-note' });
  const code = el('textarea', { className: 'dt-code', spellcheck: false, placeholder: consoleKind === 'lua' ? 'return 1 + 1' : 'a console command, for example: maps' });
  code.value = localStorage.getItem('dtConsoleCode') || '';
  const runBtn = el('button', { className: 'primary', textContent: 'Run (Ctrl+Enter)', disabled: dis });
  const run = async () => {
    if (!code.value.trim()) return;
    runBtn.disabled = true; out.className = 'dt-pre out'; out.textContent = 'Waiting for the game…'; meta.textContent = '';
    try {
      const r = await api('/api/devtools/console/run', { kind: consoleKind, code: code.value });
      out.className = 'dt-pre out' + (r.error ? ' err' : '');
      out.textContent = r.done ? (r.output || '(no output)') : r.hint;
      meta.textContent = `${r.ms} ms${r.done ? '' : ' · not completed'}`;
      refreshHistory();
    } catch (e) { out.className = 'dt-pre out err'; out.textContent = e.message; } finally { runBtn.disabled = false; }
  };
  runBtn.onclick = run;
  code.onkeydown = e => { if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); if (!runBtn.disabled) run(); } };
  code.oninput = () => localStorage.setItem('dtConsoleCode', code.value);
  const kindSeg = el('span', { className: 'seg' }, ...[['lua', 'Lua snippet'], ['command', 'Console command']].map(([k, l]) => el('button', { textContent: l, className: k === consoleKind ? 'on' : '', onclick: () => { consoleKind = k; initConsole(); } })));
  const exSel = el('select', { onchange: e => { const ex = EXAMPLES[consoleKind][e.target.value]; if (ex) { code.value = ex[1]; code.oninput(); } e.target.value = ''; } },
    el('option', { value: '', textContent: 'Examples…' }), ...EXAMPLES[consoleKind].map((x, i) => el('option', { value: i, textContent: x[0] })));
  const snipName = el('input', { type: 'text', placeholder: 'Snippet name', maxLength: 60, style: 'width:170px' });
  const snips = el('div'), hist = el('div');
  const drawSnips = list => snips.replaceChildren(...(list.length ? list.map(s => el('div', { className: 'dt-hist', title: s.code, onclick: () => { localStorage.setItem('dtConsoleCode', s.code); consoleKind = s.kind; initConsole(); } },
    el('code', { textContent: s.name + ' — ' + s.code.split('\n')[0] }), el('button', { textContent: '✕', title: 'Delete snippet', onclick: async ev => { ev.stopPropagation(); drawSnips((await api('/api/devtools/console/snippet/delete', { name: s.name })).snippets); } }))) : [el('div', { className: 'dt-note', textContent: 'No saved snippets yet.' })]));
  const drawHist = list => hist.replaceChildren(...(list.length ? list.map(h => el('div', { className: 'dt-hist', title: h.code, onclick: () => { code.value = h.code; code.oninput(); } },
    el('span', { className: h.ok ? 'ok' : 'no', textContent: h.ok ? '✓' : '✗' }), el('code', { textContent: (h.kind === 'command' ? '> ' : '') + h.code.split('\n')[0] }), el('small', { className: 'dt-note', textContent: fmtTime(h.t) }))) : [el('div', { className: 'dt-note', textContent: 'Nothing run yet.' })]));
  async function refreshHistory() { drawHist((await api('/api/devtools/console')).history); }
  drawSnips(c.snippets); drawHist(c.history);
  body.replaceChildren(
    el('div', { className: 'dt-card warn' }, el('h3', { textContent: 'Lua console (test bridge)' }),
      el('p', { textContent: 'Sends a Lua snippet or a console command to the running game through the loader\'s test bridge (a file in ForgeMods\\bridge). The code runs inside the game with the same sandbox as mods, on the game thread. It is off until you switch it on, never stays on after the tool restarts, and only works from this computer.' }),
      el('p', { className: 'dt-note', textContent: 'The bridge needs Bridge=1 in forge.ini, and the game only runs bridge scripts while its window is in the foreground.' }), ...statusLine),
    el('div', { className: 'dt-card' + (dis ? '' : ''), style: dis ? 'opacity:.6' : '' },
      el('div', { className: 'dt-row', style: 'margin-bottom:8px' }, kindSeg, exSel, runBtn, el('span', { className: 'dt-note', textContent: dis ? (!on ? 'Switch the console on to run.' : !br.enabled ? 'Enable the bridge first.' : 'Start the game first.') : '' })),
      code, out, meta),
    el('div', { className: 'dt-card' }, el('h3', { textContent: 'Saved snippets' }),
      el('div', { className: 'dt-row', style: 'margin-bottom:6px' }, snipName, el('button', { textContent: 'Save current text', onclick: async () => {
        try { drawSnips((await api('/api/devtools/console/snippet', { name: snipName.value, kind: consoleKind, code: code.value })).snippets); toast('Snippet saved'); } catch (e) { toast(e.message, true); } } })), snips),
    el('div', { className: 'dt-card' }, el('h3', { textContent: 'History' }), hist,
      el('div', { className: 'dt-btn-row' }, el('button', { textContent: 'Clear history', onclick: async () => { drawHist((await api('/api/devtools/console/history/clear', {})).history); } }))));
}
async function toggleConsole(enable) {
  if (enable && !await ask('Switch the Lua console on?', ['Scripts you send run inside the game: they can change anything a mod can, including hero data that is saved, or crash the game. Only run code you understand.', 'Nothing is run as a program on your computer, and the console switches itself off again (see Settings).'], 'Switch on', { check: 'I understand and want to switch it on', danger: true })) return;
  try { await api('/api/devtools/console/enable', { enabled: enable, acknowledged: enable }); toast(enable ? 'Console switched on' : 'Console switched off'); initConsole(); } catch (e) { toast(e.message, true); }
}
async function toggleBridge(enable) {
  if (!await ask(enable ? 'Enable the bridge?' : 'Disable the bridge?', [`This changes Bridge=${enable ? 1 : 0} in forge.ini. A copy of forge.ini is saved first (data\\backup-forge-ini).`, 'The game must be closed. The loader reads forge.ini when the game starts.'], enable ? 'Enable' : 'Disable')) return;
  try { const r = await api('/api/devtools/console/bridge', { enabled: enable }); toast('Bridge ' + (enable ? 'enabled' : 'disabled') + (r.backup ? ' (backup ' + r.backup + ')' : '')); await refreshState(); initConsole(); } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------- scaffold
let templates = [], tplSel = null;
async function initScaffold() {
  try { templates = (await api('/api/devtools/templates')).templates; } catch (e) { toast(e.message, true); return; }
  tplSel = tplSel || localStorage.getItem('dtTpl') || templates[0].id;
  drawTplList(); openTemplate(tplSel);
}
function drawTplList() {
  $('#tplList').replaceChildren(el('div', { className: 'dt-grp', textContent: 'Choose a template' }), ...templates.map(t =>
    el('div', { className: 'dt-item' + (t.id === tplSel ? ' sel' : ''), onclick: () => { tplSel = t.id; localStorage.setItem('dtTpl', t.id); drawTplList(); openTemplate(t.id); } },
      el('div', { className: 't', textContent: t.title }), el('small', { textContent: t.blurb }))));
}
function openTemplate(id) {
  const t = templates.find(x => x.id === id), body = $('#tplBody');
  const key = 'dtScaffold:' + id;
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(key) || '{}'); } catch { /* ignore */ }
  const opts = {}, fields = {};
  const preview = el('pre', { className: 'dt-pre', style: 'max-height:520px', textContent: '' }), problems = el('ul', { className: 'dt-ol', style: 'color:var(--red)' });
  const createBtn = el('button', { className: 'primary', textContent: 'Create mod file…' }), copyBtn = el('button', { textContent: 'Copy code' });
  let ok = true;
  const refresh = debounce(async () => {
    problems.replaceChildren();
    const clientOk = Object.values(fields).every(f => f.row.hidden || f.valid());
    if (!clientOk) { ok = false; createBtn.disabled = true; preview.textContent = 'Fix the highlighted options to see the code.'; return; }
    try {
      const r = await api('/api/devtools/scaffold/preview', { template: id, options: opts });
      preview.textContent = r.source; ok = true; createBtn.disabled = false;
    } catch (e) { ok = false; createBtn.disabled = true; preview.textContent = 'The options need a change:'; (e.data && e.data.issues || [e.message]).forEach(m => problems.append(el('li', { textContent: m }))); }
  }, 250);
  const visible = f => !f.showIf || (f.showIf.values ? f.showIf.values.includes(opts[f.showIf.key]) : !f.showIf.notValues.includes(opts[f.showIf.key]));
  const syncVisibility = () => t.fields.forEach(f => { fields[f.key].row.hidden = !visible(f); });
  const rows = t.fields.map(f => {
    opts[f.key] = saved[f.key] !== undefined && typeof saved[f.key] === typeof f.default ? saved[f.key] : f.default;
    const fld = field(f, opts[f.key], f.default, v => {
      if (v !== undefined) opts[f.key] = v;
      const keep = {}; for (const k of Object.keys(opts)) keep[k] = opts[k]; localStorage.setItem(key, JSON.stringify(keep));
      syncVisibility(); refresh();
    });
    fields[f.key] = fld; return fld.row;
  });
  syncVisibility();
  createBtn.onclick = async () => {
    const send = overwrite => api('/api/devtools/scaffold/create', { template: id, options: opts, overwrite });
    try {
      let r;
      try { r = await send(false); }
      catch (e) {
        if (e.data && e.data.overridable === 'overwrite') {
          if (!await ask('Replace the existing mod?', [`${opts.name}.lua already exists in the ${build}-bit mods folder.`, 'The old file is moved to mods-removed, not deleted.'], 'Replace')) return;
          r = await send(true);
        } else throw e;
      }
      toast(`Created ${opts.name}.lua (${fmtSize(r.size)})`);
      createBtn.textContent = 'Created ✓ — create again…';
    } catch (e) { toast(e.message, true); }
  };
  copyBtn.onclick = () => navigator.clipboard.writeText(preview.textContent).then(() => toast('Copied'), () => toast('Copy failed', true));
  const resetAll = el('button', { textContent: 'Reset all options', onclick: () => { Object.values(fields).forEach(f => f.row.querySelector('.rst').click()); } });
  body.replaceChildren(
    el('div', { className: 'dt-card' }, el('h3', { textContent: t.title }), el('p', { textContent: t.blurb }),
      el('p', { className: 'dt-note', textContent: `Generated into the ${build}-bit mods folder. The game must be closed to write it. Options are remembered per template.` })),
    el('div', { className: 'dt-card' }, ...rows, el('div', { className: 'dt-btn-row' }, createBtn, copyBtn, resetAll)),
    el('div', { className: 'dt-card' }, el('h3', { textContent: 'Generated code (live preview)' }), problems, preview));
  refresh();
}

// ---------------------------------------------------------------- bug report
let bundle = null, bundleSel = null;
async function initBundle() {
  const side = $('#bundleList');
  side.replaceChildren(el('div', { className: 'dt-note', textContent: 'Collecting…' }));
  try { bundle = await api('/api/devtools/bundle/preview', {}); } catch (e) { side.replaceChildren(el('div', { className: 'dt-card bad', textContent: e.message })); return; }
  const checks = new Map();
  const groups = [...new Set(bundle.items.map(i => i.group))];
  const total = el('div', { className: 'dt-note' });
  const updateTotal = () => { const sel = bundle.items.filter(i => checks.get(i.id).checked); total.textContent = `${sel.length} of ${bundle.items.length} items, about ${fmtSize(sel.reduce((s, i) => s + i.bytes, 0))} before compression`; createBtn.disabled = !sel.length; };
  const createBtn = el('button', { className: 'primary', textContent: 'Create bug report…' });
  const rows = [];
  for (const g of groups) {
    rows.push(el('div', { className: 'dt-grp', textContent: g }));
    for (const it of bundle.items.filter(i => i.group === g)) {
      const cb = el('input', { type: 'checkbox', checked: it.checked && it.bytes > 1 }); checks.set(it.id, cb); cb.onchange = updateTotal;
      rows.push(el('label', { className: 'dt-chk', id: 'chk-' + it.id.replace(/\W/g, '_'), onclick: e => { if (e.target !== cb) { e.preventDefault(); show(it); } } }, cb,
        el('span', { className: 'n', textContent: it.label }), el('small', { textContent: fmtSize(it.bytes) + (it.scrubbed ? ` · ${it.scrubbed} scrubbed` : '') })));
    }
  }
  function show(it) {
    bundleSel = it.id;
    $('#bundleBody').querySelector('.pv').replaceChildren(
      el('h3', { textContent: it.file, style: 'color:var(--gold);margin-bottom:4px' }),
      el('div', { className: 'dt-note', textContent: `${fmtSize(it.bytes)}; ${it.scrubbed} personal detail(s) replaced (user name, computer name, folders, e-mail).${it.hint ? ' ' + it.hint : ''}` }),
      el('pre', { className: 'dt-pre', style: 'max-height:60vh', textContent: it.preview + (it.truncated ? '\n… (preview cut; the whole file is included)' : '') }));
  }
  side.replaceChildren(el('div', { className: 'dt-note', textContent: 'Tick what to include. Click a line to preview it exactly as it will be written.' }), ...rows, total);
  createBtn.onclick = async () => {
    const ids = bundle.items.filter(i => checks.get(i.id).checked).map(i => i.id);
    if (!await ask('Create the bug report?', [`${ids.length} items, with your user name, computer name and folders replaced. The zip is saved in ${state.reportsFolder}; nothing is sent anywhere.`], 'Create')) return;
    try { const r = await api('/api/devtools/bundle/create', { ids }); toast(`Created ${r.name} (${fmtSize(r.size)}, ${r.redactions} replacements)`); loadReports(); } catch (e) { toast(e.message, true); }
  };
  $('#bundleBody').replaceChildren(
    el('div', { className: 'dt-card' }, el('h3', { textContent: 'Bug-report bundle' }),
      el('p', { textContent: 'Packs the end of forge.log, crash reports, forge.ini, the mod list with versions, the loader build and system info into one zip you can attach to a bug report. Personal data is scrubbed before anything is written.' }),
      el('div', { className: 'dt-btn-row' }, createBtn, el('button', { textContent: 'Refresh preview', onclick: () => initBundle() }), el('button', { textContent: 'Log lines and scrub words are in Settings', className: 'ghost', onclick: () => document.querySelector('#tabs [data-tab=settings]').click() }))),
    el('div', { className: 'dt-card pv' }, el('div', { className: 'dt-note', textContent: 'Click a line on the left to preview it.' })),
    el('div', { className: 'dt-card' }, el('h3', { textContent: 'Created reports' }), el('div', { id: 'reportList' })));
  updateTotal(); loadReports();
}
async function loadReports() {
  const box = $('#reportList'); if (!box) return;
  const r = await api('/api/devtools/bundle/reports');
  box.replaceChildren(el('div', { className: 'dt-note', textContent: r.folder }), ...(r.reports.length ? r.reports.map(x => el('div', { className: 'dt-row', style: 'padding:3px 0' },
    el('span', { style: 'flex:1', textContent: `${x.name} · ${fmtSize(x.size)} · ${fmtTime(x.modified)}` }),
    el('button', { textContent: 'Download', onclick: () => download('/api/devtools/bundle/file?name=' + encodeURIComponent(x.name), x.name).catch(e => toast(e.message, true)) }),
    el('button', { textContent: 'Delete…', onclick: async () => { if (await ask('Delete this report?', [x.name, 'This removes the zip from data\\bug-reports. It cannot be undone.'], 'Delete', { danger: true })) { await api('/api/devtools/bundle/delete', { name: x.name }); loadReports(); } } }))) : [el('div', { className: 'dt-note', textContent: 'None yet.' })]));
}

// ---------------------------------------------------------------- settings
const SECTION_TITLES = { log: 'Log viewer', console: 'Lua console', scaffold: 'Mod scaffold', bundle: 'Bug-report bundle' };
async function saveSetting(section, values) {
  try { state.settings = (await api('/api/devtools/settings', { section, values })).settings; } catch (e) { toast(e.message, true); }
}
function initSettings() {
  const body = $('#settingsBody'), cards = [];
  for (const [sec, specs] of Object.entries(state.schema)) {
    const rows = [];
    for (const [k, s] of Object.entries(specs)) {
      const spec = { ...s, key: k };
      const fld = field(spec, state.settings[sec][k], s.default, async v => {
        if (v === undefined) return;
        await saveSetting(sec, { [k]: v }); toast('Saved'); fld.update();
        if (sec === 'log' && loaded.logs) startLogTimer();
      });
      rows.push(fld.row);
    }
    cards.push(el('div', { className: 'dt-card' }, el('h3', { textContent: SECTION_TITLES[sec] }), ...rows,
      el('div', { className: 'dt-btn-row' }, el('button', { textContent: 'Reset this section to defaults', onclick: async () => {
        if (!await ask('Reset ' + SECTION_TITLES[sec] + ' settings?', ['All options in this section go back to their defaults.'], 'Reset')) return;
        state.settings = (await api('/api/devtools/settings/reset', { section: sec })).settings; initSettings(); toast('Reset');
      } }))));
  }
  body.replaceChildren(el('div', { className: 'dt-note', style: 'margin-bottom:10px', textContent: 'Changes are saved as you make them (data\\devtools.json). The ↺ button next to a changed option puts it back to its default.' }), ...cards,
    el('div', { className: 'dt-btn-row' }, el('button', { textContent: 'Reset everything to defaults…', onclick: async () => {
      if (!await ask('Reset all Dev tools settings?', ['Saved snippets and history are kept.'], 'Reset all', { danger: true })) return;
      state.settings = (await api('/api/devtools/settings/reset', {})).settings; initSettings(); toast('All settings reset');
    } })));
}

// ---------------------------------------------------------------- start
(async () => {
  setBuildButtons();
  await refreshState();
  if (!state) return;
  if (!['logs', 'console', 'scaffold', 'bundle', 'settings'].includes(tab)) tab = 'logs';
  show(tab, true);
  setInterval(refreshState, 15000);
})();
