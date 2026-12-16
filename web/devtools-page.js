'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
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
      el('div', { className: 'presets', style: 'justify-content:flex-end' }, el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => done(false) }), ok)].filter(Boolean));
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
  const rst = el('button', { className: 'rst', textContent: '↺', title: T('devtools.rt.reset_default', 'Reset to default'), type: 'button' });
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
    p.textContent = state.running ? T('devtools.rt.game_running', 'Game running') : T('ui.game_not_running', 'Game not running'); p.className = 'pill' + (state.running ? ' live' : '');
    $('#folder').textContent = state.folder;
  } catch (e) { $('#status').textContent = T('devtools.rt.tool_error', 'Tool error'); toast(e.message, true); }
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
  $('#logLevel').replaceChildren(...['debug', 'info', 'warn', 'error'].map(l => el('option', { value: l, textContent: l === 'debug' ? T('devtools.rt.lv_debug', 'debug (everything)') : l === 'info' ? T('devtools.rt.lv_info', 'info and above') : l === 'warn' ? T('devtools.rt.lv_warn', 'warnings and errors') : T('devtools.rt.lv_error', 'errors only') })));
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
    sel.replaceChildren(el('option', { value: '', textContent: T('devtools.rt.all', '(all)') }), ...r.mods.map(m => el('option', { value: m, textContent: m })));
    sel.value = r.mods.includes(keep) ? keep : '';
    const pre = $('#logPre'), c = cfgLog();
    const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    pre.className = 'dt-log' + (c.wrap ? ' wrap' : '');
    pre.replaceChildren(...r.rows.map(e => el('div', { className: e.level + (e.cont ? ' cont' : '') },
      e.time ? el('span', { className: 't', textContent: e.time }) : null,
      e.mod ? el('span', { className: 'm', textContent: e.mod }) : null,
      e.text, e.repeat > 1 ? el('span', { className: 'rep', textContent: '×' + e.repeat }) : null)));
    if (!r.exists) pre.replaceChildren(window.Forge && Forge.empty ? Forge.empty({ icon: 'scroll', title: T('devtools.rt.no_log_title', 'No forge.log yet'), text: T('devtools.rt.no_log_text', 'It appears in {folder} after the game starts once with the loader installed.', { folder: state.folder }), actions: [{ label: T('settings.rt.open_mods', 'Open Mods'), href: 'mods.html' }] }) : el('div', { className: 'debug', textContent: T('devtools.rt.no_log_dot', 'No forge.log yet.') }));
    else if (!r.rows.length) pre.replaceChildren(el('div', { className: 'debug', textContent: r.total ? T('devtools.rt.no_match', 'Nothing matches the filters ({n} lines in the file).', { n: r.total }) : T('devtools.rt.log_empty', 'The log is empty.') }));
    if (c.follow && (atEnd || !quiet)) pre.scrollTop = pre.scrollHeight;
    $('#logCounts').replaceChildren(el('span', { className: 'dt-chip error', textContent: T('devtools.rt.n_errors', '{n, plural, one {# error} other {# errors}}', { n: r.counts.error }) }), el('span', { className: 'dt-chip warn', textContent: T('devtools.rt.n_warnings', '{n, plural, one {# warning} other {# warnings}}', { n: r.counts.warn }) }));
    $('#logInfo').textContent = T('devtools.rt.log_info', '{matched} of {total} lines', { matched: r.matched, total: r.total }) + (r.cutAtStart ? ' ' + T('devtools.rt.older_unread', '(older lines not read)') : '') + ' · ' + fmtSize(r.size) + ' · ' + T('devtools.rt.updated', 'updated {time}', { time: fmtTime(r.modified) });
  } catch (e) { if (!quiet) toast(e.message, true); } finally { logBusy = false; }
}
let crashSel = null;
async function loadCrashes() {
  const box = $('#crashList');
  try {
    const r = await api('/api/devtools/crashes');
    if (!r.crashes.length) { box.replaceChildren(el('div', { className: 'dt-note', textContent: T('devtools.rt.no_crashes', 'No crash reports in {folder}. That is good news.', { folder: state.folder }) })); return; }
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
        p.blamed ? el('button', { textContent: T('devtools.rt.show_mod_log', 'Show this mod in the log'), onclick: () => { $('#logMode button[data-m=log]').click(); $('#logMod').value = p.blamed.mod; $('#logSearch').value = ''; loadLog(); } }) : null,
        el('button', { textContent: T('devtools.rt.export', 'Export…'), title: T('devtools.rt.export_tip', 'Download the report with your user name and folders removed'), onclick: () => download('/api/devtools/crash/export?name=' + encodeURIComponent(name), name).catch(e => toast(e.message, true)) }),
        el('button', { textContent: T('mods.rt.delete_dots', 'Delete…'), title: T('devtools.rt.delete_tip', 'Moves the file to ForgeMods\\crash-removed'), onclick: () => deleteCrash(name) })),
      p.lastFunctions.length ? el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.last_functions', 'Last game functions that ran (newest first)') }), el('ol', { className: 'dt-ol' }, ...p.lastFunctions.slice(0, 15).map(f => el('li', { textContent: f })))) : null,
      p.gameError ? el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.game_error', "The game's own error text") }), el('pre', { className: 'dt-pre', textContent: p.gameError })) : null,
      el('details', {}, el('summary', { textContent: T('devtools.rt.full_report', 'Full report') }), el('pre', { className: 'dt-pre', textContent: r.text }))].filter(Boolean));
  } catch (e) { toast(e.message, true); }
}
async function deleteCrash(name) {
  if (!await ask(T('devtools.rt.del_crash_title', 'Delete this crash report?'), [name, T('devtools.rt.del_crash_msg', 'It is moved to ForgeMods\\crash-removed, not erased. The game must be closed.')], T('ui.delete', 'Delete'), { danger: true })) return;
  try { await api('/api/devtools/crash/delete', { name }); toast(T('devtools.rt.crash_moved', 'Crash report moved to crash-removed')); crashSel = null; $('#crashDetail').replaceChildren(el('div', { className: 'empty', textContent: T('devtools.rt.pick_crash', 'Pick a crash report') })); loadCrashes(); } catch (e) { toast(e.message, true); }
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
    el('div', { className: 'dt-row' }, el('span', { className: 'led ' + (on ? 'ok' : '') }), el('b', { textContent: on ? T('devtools.rt.console_on', 'Console: ON') : T('devtools.rt.console_off', 'Console: off') }),
      el('button', { className: 'dt-big-toggle' + (on ? ' on' : ''), textContent: on ? T('mods.rt.switch_off', 'Switch off') : T('devtools.rt.switch_on_dots', 'Switch on…'), onclick: () => toggleConsole(!on) }),
      c.offAt ? el('span', { className: 'dt-note', textContent: T('devtools.rt.auto_off', 'switches itself off at {time}', { time: fmtTime(c.offAt) }) }) : null),
    el('div', { className: 'dt-row', style: 'margin-top:8px' }, el('span', { className: 'led ' + (br.enabled ? 'ok' : '') }), el('b', { textContent: T('devtools.rt.bridge_ini', 'Bridge (forge.ini Bridge={n})', { n: br.enabled ? '1' : '0' }) }),
      el('button', { textContent: br.enabled ? T('devtools.rt.disable_bridge', 'Disable bridge…') : T('devtools.rt.enable_bridge', 'Enable bridge…'), disabled: !br.iniExists && !br.forgeFolder, onclick: () => toggleBridge(!br.enabled) }),
      el('span', { className: 'led ' + (c.gameRunning ? 'ok' : 'warn'), style: 'margin-left:14px' }), el('span', { textContent: c.gameRunning ? T('devtools.rt.game_running', 'Game running') : T('ui.game_not_running', 'Game not running') }),
      el('span', { className: 'led ' + (br.loaderInstalled ? 'ok' : 'bad'), style: 'margin-left:14px' }), el('span', { textContent: br.loaderInstalled ? T('devtools.rt.loader_installed', 'Loader installed') : T('devtools.rt.loader_missing', 'Loader not installed') })),
  ];
  const out = el('pre', { className: 'dt-pre out', textContent: T('devtools.rt.result_here', 'The result appears here.') }), meta = el('div', { className: 'dt-note' });
  const code = el('textarea', { className: 'dt-code', spellcheck: false, placeholder: consoleKind === 'lua' ? 'return 1 + 1' : T('devtools.rt.cmd_ph', 'a console command, for example: maps') });
  code.value = localStorage.getItem('dtConsoleCode') || '';
  const runBtn = el('button', { className: 'primary', textContent: T('devtools.rt.run', 'Run (Ctrl+Enter)'), disabled: dis });
  const run = async () => {
    if (!code.value.trim()) return;
    runBtn.disabled = true; out.className = 'dt-pre out'; out.textContent = T('devtools.rt.waiting_game', 'Waiting for the game…'); meta.textContent = '';
    try {
      const r = await api('/api/devtools/console/run', { kind: consoleKind, code: code.value });
      out.className = 'dt-pre out' + (r.error ? ' err' : '');
      out.textContent = r.done ? (r.output || T('devtools.rt.no_output', '(no output)')) : r.hint;
      meta.textContent = r.ms + ' ms' + (r.done ? '' : ' · ' + T('devtools.rt.not_completed', 'not completed'));
      refreshHistory();
    } catch (e) { out.className = 'dt-pre out err'; out.textContent = e.message; } finally { runBtn.disabled = false; }
  };
  runBtn.onclick = run;
  code.onkeydown = e => { if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); if (!runBtn.disabled) run(); } };
  code.oninput = () => localStorage.setItem('dtConsoleCode', code.value);
  const kindSeg = el('span', { className: 'seg' }, ...[['lua', T('devtools.rt.lua_snippet', 'Lua snippet')], ['command', T('devtools.rt.console_command', 'Console command')]].map(([k, l]) => el('button', { textContent: l, className: k === consoleKind ? 'on' : '', onclick: () => { consoleKind = k; initConsole(); } })));
  const exSel = el('select', { onchange: e => { const ex = EXAMPLES[consoleKind][e.target.value]; if (ex) { code.value = ex[1]; code.oninput(); } e.target.value = ''; } },
    el('option', { value: '', textContent: T('devtools.rt.examples', 'Examples…') }), ...EXAMPLES[consoleKind].map((x, i) => el('option', { value: i, textContent: x[0] })));
  const snipName = el('input', { type: 'text', placeholder: T('devtools.rt.snippet_name', 'Snippet name'), maxLength: 60, style: 'width:170px' });
  const snips = el('div'), hist = el('div');
  const drawSnips = list => snips.replaceChildren(...(list.length ? list.map(s => el('div', { className: 'dt-hist', title: s.code, onclick: () => { localStorage.setItem('dtConsoleCode', s.code); consoleKind = s.kind; initConsole(); } },
    el('code', { textContent: s.name + ' — ' + s.code.split('\n')[0] }), el('button', { textContent: '✕', title: T('devtools.rt.delete_snippet', 'Delete snippet'), onclick: async ev => { ev.stopPropagation(); drawSnips((await api('/api/devtools/console/snippet/delete', { name: s.name })).snippets); } }))) : [el('div', { className: 'dt-note', textContent: T('devtools.rt.no_snippets', 'No saved snippets yet.') })]));
  const drawHist = list => hist.replaceChildren(...(list.length ? list.map(h => el('div', { className: 'dt-hist', title: h.code, onclick: () => { code.value = h.code; code.oninput(); } },
    el('span', { className: h.ok ? 'ok' : 'no', textContent: h.ok ? '✓' : '✗' }), el('code', { textContent: (h.kind === 'command' ? '> ' : '') + h.code.split('\n')[0] }), el('small', { className: 'dt-note', textContent: fmtTime(h.t) }))) : [el('div', { className: 'dt-note', textContent: T('devtools.rt.nothing_run', 'Nothing run yet.') })]));
  async function refreshHistory() { drawHist((await api('/api/devtools/console')).history); }
  drawSnips(c.snippets); drawHist(c.history);
  body.replaceChildren(
    el('div', { className: 'dt-card warn' }, el('h3', { textContent: T('devtools.rt.console_title', 'Lua console (test bridge)') }),
      el('p', { textContent: T('devtools.rt.console_msg', "Sends a Lua snippet or a console command to the running game through the loader's test bridge (a file in ForgeMods\\bridge). The code runs inside the game with the same sandbox as mods, on the game thread. It is off until you switch it on, never stays on after the tool restarts, and only works from this computer.") }),
      el('p', { className: 'dt-note', textContent: T('devtools.rt.bridge_needs', 'The bridge needs Bridge=1 in forge.ini, and the game only runs bridge scripts while its window is in the foreground.') }), ...statusLine),
    el('div', { className: 'dt-card' + (dis ? '' : ''), style: dis ? 'opacity:.6' : '' },
      el('div', { className: 'dt-row', style: 'margin-bottom:8px' }, kindSeg, exSel, runBtn, el('span', { className: 'dt-note', textContent: dis ? (!on ? T('devtools.rt.switch_console_first', 'Switch the console on to run.') : !br.enabled ? T('devtools.rt.enable_bridge_first', 'Enable the bridge first.') : T('devtools.rt.start_game_first', 'Start the game first.')) : '' })),
      code, out, meta),
    el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.saved_snippets', 'Saved snippets') }),
      el('div', { className: 'dt-row', style: 'margin-bottom:6px' }, snipName, el('button', { textContent: T('devtools.rt.save_current', 'Save current text'), onclick: async () => {
        try { drawSnips((await api('/api/devtools/console/snippet', { name: snipName.value, kind: consoleKind, code: code.value })).snippets); toast(T('devtools.rt.snippet_saved', 'Snippet saved')); } catch (e) { toast(e.message, true); } } })), snips),
    el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.history', 'History') }), hist,
      el('div', { className: 'dt-btn-row' }, el('button', { textContent: T('devtools.rt.clear_history', 'Clear history'), onclick: async () => { drawHist((await api('/api/devtools/console/history/clear', {})).history); } }))));
}
async function toggleConsole(enable) {
  if (enable && !await ask(T('devtools.rt.on_title', 'Switch the Lua console on?'), [T('devtools.rt.on_msg1', 'Scripts you send run inside the game: they can change anything a mod can, including hero data that is saved, or crash the game. Only run code you understand.'), T('devtools.rt.on_msg2', 'Nothing is run as a program on your computer, and the console switches itself off again (see Settings).')], T('devtools.rt.switch_on', 'Switch on'), { check: T('devtools.rt.on_check', 'I understand and want to switch it on'), danger: true })) return;
  try { await api('/api/devtools/console/enable', { enabled: enable, acknowledged: enable }); toast(enable ? T('devtools.rt.console_switched_on', 'Console switched on') : T('devtools.rt.console_switched_off', 'Console switched off')); initConsole(); } catch (e) { toast(e.message, true); }
}
async function toggleBridge(enable) {
  if (!await ask(enable ? T('devtools.rt.enable_q', 'Enable the bridge?') : T('devtools.rt.disable_q', 'Disable the bridge?'), [T('devtools.rt.bridge_change', 'This changes Bridge={n} in forge.ini. A copy of forge.ini is saved first (data\\backup-forge-ini).', { n: enable ? 1 : 0 }), T('devtools.rt.bridge_closed', 'The game must be closed. The loader reads forge.ini when the game starts.')], enable ? T('devtools.rt.enable', 'Enable') : T('devtools.rt.disable', 'Disable'))) return;
  try { const r = await api('/api/devtools/console/bridge', { enabled: enable }); toast((enable ? T('devtools.rt.bridge_enabled', 'Bridge enabled') : T('devtools.rt.bridge_disabled', 'Bridge disabled')) + (r.backup ? ' ' + T('devtools.rt.backup_name', '(backup {name})', { name: r.backup }) : '')); await refreshState(); initConsole(); } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------- scaffold
let templates = [], tplSel = null;
async function initScaffold() {
  try { templates = (await api('/api/devtools/templates')).templates; } catch (e) { toast(e.message, true); return; }
  tplSel = tplSel || localStorage.getItem('dtTpl') || templates[0].id;
  drawTplList(); openTemplate(tplSel);
}
function drawTplList() {
  $('#tplList').replaceChildren(el('div', { className: 'dt-grp', textContent: T('devtools.rt.choose_template', 'Choose a template') }), ...templates.map(t =>
    el('div', { className: 'dt-item' + (t.id === tplSel ? ' sel' : ''), onclick: () => { tplSel = t.id; localStorage.setItem('dtTpl', t.id); drawTplList(); openTemplate(t.id); } },
      el('div', { className: 't', textContent: t.title }), el('small', { textContent: t.blurb }))));
}
function openTemplate(id) {
  const t = templates.find(x => x.id === id), body = $('#tplBody');
  const key = 'dtScaffold:' + id;
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(key) || '{}'); } catch { /* ignore */ }
  const opts = {}, fields = {};
  const preview = el('pre', { className: 'dt-pre', style: 'max-height:520px', textContent: '' }), problems = el('ul', { className: 'dt-ol', style: 'color:var(--red)' });
  const createBtn = el('button', { className: 'primary', textContent: T('devtools.rt.create_mod', 'Create mod file…') }), copyBtn = el('button', { textContent: T('devtools.rt.copy_code', 'Copy code') });
  let ok = true;
  const refresh = debounce(async () => {
    problems.replaceChildren();
    const clientOk = Object.values(fields).every(f => f.row.hidden || f.valid());
    if (!clientOk) { ok = false; createBtn.disabled = true; preview.textContent = T('devtools.rt.fix_options', 'Fix the highlighted options to see the code.'); return; }
    try {
      const r = await api('/api/devtools/scaffold/preview', { template: id, options: opts });
      preview.textContent = r.source; ok = true; createBtn.disabled = false;
    } catch (e) { ok = false; createBtn.disabled = true; preview.textContent = T('devtools.rt.options_change', 'The options need a change:'); (e.data && e.data.issues || [e.message]).forEach(m => problems.append(el('li', { textContent: m }))); }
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
          if (!await ask(T('devtools.rt.replace_title', 'Replace the existing mod?'), [T('devtools.rt.exists', '{name}.lua already exists in the {build}-bit mods folder.', { name: opts.name, build }), T('devtools.rt.old_moved', 'The old file is moved to mods-removed, not deleted.')], T('mods.rt.replace', 'Replace'))) return;
          r = await send(true);
        } else throw e;
      }
      toast(T('devtools.rt.created', 'Created {name}.lua ({size})', { name: opts.name, size: fmtSize(r.size) }));
      createBtn.textContent = T('devtools.rt.created_again', 'Created ✓ — create again…');
    } catch (e) { toast(e.message, true); }
  };
  copyBtn.onclick = () => navigator.clipboard.writeText(preview.textContent).then(() => toast(T('ui.copiedshort', 'Copied')), () => toast(T('devtools.rt.copy_failed', 'Copy failed'), true));
  const resetAll = el('button', { textContent: T('devtools.rt.reset_all_options', 'Reset all options'), onclick: () => { Object.values(fields).forEach(f => f.row.querySelector('.rst').click()); } });
  body.replaceChildren(
    el('div', { className: 'dt-card' }, el('h3', { textContent: t.title }), el('p', { textContent: t.blurb }),
      el('p', { className: 'dt-note', textContent: T('devtools.rt.generated_into', 'Generated into the {build}-bit mods folder. The game must be closed to write it. Options are remembered per template.', { build }) })),
    el('div', { className: 'dt-card' }, ...rows, el('div', { className: 'dt-btn-row' }, createBtn, copyBtn, resetAll)),
    el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.generated_code', 'Generated code (live preview)') }), problems, preview));
  refresh();
}

// ---------------------------------------------------------------- bug report
let bundle = null, bundleSel = null;
async function initBundle() {
  const side = $('#bundleList');
  side.replaceChildren(el('div', { className: 'dt-note', textContent: T('devtools.rt.collecting', 'Collecting…') }));
  try { bundle = await api('/api/devtools/bundle/preview', {}); } catch (e) { side.replaceChildren(el('div', { className: 'dt-card bad', textContent: e.message })); return; }
  const checks = new Map();
  const groups = [...new Set(bundle.items.map(i => i.group))];
  const total = el('div', { className: 'dt-note' });
  const updateTotal = () => { const sel = bundle.items.filter(i => checks.get(i.id).checked); total.textContent = T('devtools.rt.items_total', '{n} of {total} items, about {size} before compression', { n: sel.length, total: bundle.items.length, size: fmtSize(sel.reduce((s, i) => s + i.bytes, 0)) }); createBtn.disabled = !sel.length; };
  const createBtn = el('button', { className: 'primary', textContent: T('devtools.rt.create_report', 'Create bug report…') });
  const rows = [];
  for (const g of groups) {
    rows.push(el('div', { className: 'dt-grp', textContent: g }));
    for (const it of bundle.items.filter(i => i.group === g)) {
      const cb = el('input', { type: 'checkbox', checked: it.checked && it.bytes > 1 }); checks.set(it.id, cb); cb.onchange = updateTotal;
      rows.push(el('label', { className: 'dt-chk', id: 'chk-' + it.id.replace(/\W/g, '_'), onclick: e => { if (e.target !== cb) { e.preventDefault(); show(it); } } }, cb,
        el('span', { className: 'n', textContent: it.label }), el('small', { textContent: fmtSize(it.bytes) + (it.scrubbed ? ' · ' + T('devtools.rt.n_scrubbed', '{n} scrubbed', { n: it.scrubbed }) : '') })));
    }
  }
  function show(it) {
    bundleSel = it.id;
    $('#bundleBody').querySelector('.pv').replaceChildren(
      el('h3', { textContent: it.file, style: 'color:var(--gold);margin-bottom:4px' }),
      el('div', { className: 'dt-note', textContent: T('devtools.rt.scrub_note', '{size}; {n} personal detail(s) replaced (user name, computer name, folders, e-mail).', { size: fmtSize(it.bytes), n: it.scrubbed }) + (it.hint ? ' ' + it.hint : '') }),
      el('pre', { className: 'dt-pre', style: 'max-height:60vh', textContent: it.preview + (it.truncated ? '\n… (preview cut; the whole file is included)' : '') }));
  }
  side.replaceChildren(el('div', { className: 'dt-note', textContent: T('devtools.rt.tick_include', 'Tick what to include. Click a line to preview it exactly as it will be written.') }), ...rows, total);
  createBtn.onclick = async () => {
    const ids = bundle.items.filter(i => checks.get(i.id).checked).map(i => i.id);
    if (!await ask(T('devtools.rt.create_q', 'Create the bug report?'), [T('devtools.rt.create_msg', '{n} items, with your user name, computer name and folders replaced. The zip is saved in {folder}; nothing is sent anywhere.', { n: ids.length, folder: state.reportsFolder })], T('devtools.rt.create', 'Create'))) return;
    try { const r = await api('/api/devtools/bundle/create', { ids }); toast(T('devtools.rt.report_created', 'Created {name} ({size}, {n} replacements)', { name: r.name, size: fmtSize(r.size), n: r.redactions })); loadReports(); } catch (e) { toast(e.message, true); }
  };
  $('#bundleBody').replaceChildren(
    el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.bundle_title', 'Bug-report bundle') }),
      el('p', { textContent: T('devtools.rt.bundle_msg', 'Packs the end of forge.log, crash reports, forge.ini, the mod list with versions, the loader build and system info into one zip you can attach to a bug report. Personal data is scrubbed before anything is written.') }),
      el('div', { className: 'dt-btn-row' }, createBtn, el('button', { textContent: T('devtools.rt.refresh_preview', 'Refresh preview'), onclick: () => initBundle() }), el('button', { textContent: T('devtools.rt.in_settings', 'Log lines and scrub words are in Settings'), className: 'ghost', onclick: () => document.querySelector('#tabs [data-tab=settings]').click() }))),
    el('div', { className: 'dt-card pv' }, el('div', { className: 'dt-note', textContent: T('devtools.rt.click_preview', 'Click a line on the left to preview it.') })),
    el('div', { className: 'dt-card' }, el('h3', { textContent: T('devtools.rt.created_reports', 'Created reports') }), el('div', { id: 'reportList' })));
  updateTotal(); loadReports();
}
async function loadReports() {
  const box = $('#reportList'); if (!box) return;
  const r = await api('/api/devtools/bundle/reports');
  box.replaceChildren(el('div', { className: 'dt-note', textContent: r.folder }), ...(r.reports.length ? r.reports.map(x => el('div', { className: 'dt-row', style: 'padding:3px 0' },
    el('span', { style: 'flex:1', textContent: `${x.name} · ${fmtSize(x.size)} · ${fmtTime(x.modified)}` }),
    el('button', { textContent: T('devtools.rt.download', 'Download'), onclick: () => download('/api/devtools/bundle/file?name=' + encodeURIComponent(x.name), x.name).catch(e => toast(e.message, true)) }),
    el('button', { textContent: T('mods.rt.delete_dots', 'Delete…'), onclick: async () => { if (await ask(T('devtools.rt.del_report_title', 'Delete this report?'), [x.name, T('devtools.rt.del_report_msg', 'This removes the zip from data\\bug-reports. It cannot be undone.')], T('ui.delete', 'Delete'), { danger: true })) { await api('/api/devtools/bundle/delete', { name: x.name }); loadReports(); } } }))) : [el('div', { className: 'dt-note', textContent: T('devtools.rt.none_yet', 'None yet.') })]));
}

// ---------------------------------------------------------------- settings
const SECTION_TITLES = { log: T('devtools.rt.sec_log', 'Log viewer'), console: T('devtools.rt.sec_console', 'Lua console'), scaffold: T('devtools.rt.sec_scaffold', 'Mod scaffold'), bundle: T('devtools.rt.bundle_title', 'Bug-report bundle') };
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
        await saveSetting(sec, { [k]: v }); toast(T('workshop.rt.saved', 'Saved')); fld.update();
        if (sec === 'log' && loaded.logs) startLogTimer();
      });
      rows.push(fld.row);
    }
    cards.push(el('div', { className: 'dt-card' }, el('h3', { textContent: SECTION_TITLES[sec] }), ...rows,
      el('div', { className: 'dt-btn-row' }, el('button', { textContent: T('devtools.rt.reset_section', 'Reset this section to defaults'), onclick: async () => {
        if (!await ask(T('devtools.rt.reset_section_q', 'Reset {name} settings?', { name: SECTION_TITLES[sec] }), [T('devtools.rt.reset_section_msg', 'All options in this section go back to their defaults.')], T('settings.rt.reset', 'Reset'))) return;
        state.settings = (await api('/api/devtools/settings/reset', { section: sec })).settings; initSettings(); toast(T('settings.rt.reset', 'Reset'));
      } }))));
  }
  body.replaceChildren(el('div', { className: 'dt-note', style: 'margin-bottom:10px', textContent: T('devtools.rt.autosave_note', 'Changes are saved as you make them (data\\devtools.json). The ↺ button next to a changed option puts it back to its default.') }), ...cards,
    el('div', { className: 'dt-btn-row' }, el('button', { textContent: T('devtools.rt.reset_everything', 'Reset everything to defaults…'), onclick: async () => {
      if (!await ask(T('devtools.rt.reset_all_q', 'Reset all Dev tools settings?'), [T('devtools.rt.reset_all_msg', 'Saved snippets and history are kept.')], T('settings.rt.reset_all', 'Reset all'), { danger: true })) return;
      state.settings = (await api('/api/devtools/settings/reset', {})).settings; initSettings(); toast(T('devtools.rt.all_reset', 'All settings reset'));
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
