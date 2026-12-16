'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
// Replay viewer page. Reads /api/replays, /api/replay, /api/replay/stats, /api/replay/summary. Filters and choices are saved in localStorage.
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k !== null && k !== undefined && k !== false)); return e; };
const whenForge = fn => { const F = (window.Forge = window.Forge || {}); if (!F.loaded && !F._q) { F._q = []; F.ready = f => { F._q.push(f); }; } F.ready(fn); }; // runs once the shared UI script (ui.js) is ready
function toast(msg, bad) { if (window.Forge && Forge.loaded) return Forge.toast(msg, bad ? 'bad' : 'ok'); const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 6000 : 2500); }

// Styled dialogs from the shared design system (ui.js), native ones only as a fallback if it has not loaded.
const ask = (message, o) => { if (!(window.Forge && Forge.loaded)) return Promise.resolve(confirm(message)); const body = document.createElement('div'); body.style.whiteSpace = 'pre-line'; body.textContent = message; return Forge.confirm(Object.assign({ body }, o)); };
const emptyBox = (o, fallback) => (window.Forge && Forge.loaded ? Forge.empty(o) : el('div', { className: 'empty', textContent: fallback }));
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  if (res.ok && /text\/plain/.test(res.headers.get('content-type') || '')) return res.text();
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || res.statusText);
  return out;
}
const store = { get(k, d) { try { const v = localStorage.getItem('forge.replay.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('forge.replay.' + k, JSON.stringify(v)); } catch { /* ignore */ } } };
const COLORS = { wave_start: '#62b0ff', wave_end: '#3d7fc2', kill: '#6fd58a', death: '#ff6f6f', drop: '#e8b455', mod: '#b58cff', error: '#ff9a4d' };
const LABELS = { wave_start: T('replay.rt.wave_start', 'Wave start'), wave_end: T('replay.rt.wave_end', 'Wave end'), kill: T('replay.rt.kill', 'Kill'), death: T('replay.rt.death', 'Death'), drop: T('replay.rt.item_drop', 'Item drop'), mod: T('replay.rt.mod_event', 'Mod event'), error: T('ui.error', 'Error') };
const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const dateText = s => s ? new Date(s * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : T('replay.rt.unknown_date', 'unknown date');
const base = () => `build=${$('#build').value}` + ($('#demo').checked ? '&demo=1' : '');

let rep = null, listInfo = null, types = Object.keys(COLORS), filt = { types: new Set(store.get('types', types)), player: '', q: '', from: 0, to: null }, playhead = 0, statTimer = 0, statSeq = 0, summaryText = '', canDelete = false;

function chips() {
  $('#chips').replaceChildren(...types.map(t => {
    const c = el('span', { className: 'chip' + (filt.types.has(t) ? ' on' : ''), tabIndex: 0, role: 'checkbox', title: T('replay.rt.show_or_hide', 'Show or hide {type} events', { type: LABELS[t].toLowerCase() }) }, el('i'), LABELS[t]);
    c.style.setProperty('--c', COLORS[t]); c.setAttribute('aria-checked', filt.types.has(t));
    const flip = () => { filt.types.has(t) ? filt.types.delete(t) : filt.types.add(t); store.set('types', [...filt.types]); changed(); chips(); };
    c.onclick = flip; c.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } };
    return c;
  }));
}
const toQuery = () => {
  const q = new URLSearchParams();
  if (filt.types.size < types.length) q.set('types', filt.types.size ? [...filt.types].join(',') : 'none');
  if (filt.player) q.set('player', filt.player); if (filt.q) q.set('q', filt.q);
  if (filt.from > 0) q.set('from', filt.from); if (filt.to !== null) q.set('to', filt.to);
  return q.toString();
};
function matches(e) {
  return e.t >= filt.from && (filt.to === null || e.t <= filt.to) && filt.types.has(e.type) && (!filt.player || e.player === filt.player) &&
    (!filt.q || [e.player, e.enemy, e.item, e.mod, e.msg, e.cause, e.type].some(s => s && s.toLowerCase().includes(filt.q)));
}
function validateRange() {
  const f = $('#from').value, t = $('#to').value; let ok = true;
  $('#eFrom').textContent = ''; $('#eTo').textContent = '';
  $('#from').parentElement.classList.remove('bad'); $('#to').parentElement.classList.remove('bad');
  if (f !== '' && !(Number(f) >= 0)) { $('#eFrom').textContent = T('replay.rt.use_0_or_more', 'Use 0 or more.'); $('#from').parentElement.classList.add('bad'); ok = false; }
  if (t !== '' && !(Number(t) >= 0)) { $('#eTo').textContent = T('replay.rt.use_0_or_more', 'Use 0 or more.'); $('#to').parentElement.classList.add('bad'); ok = false; }
  if (ok && f !== '' && t !== '' && Number(t) < Number(f)) { $('#eTo').textContent = T('replay.rt.must_not_be_before', 'Must not be before “From”.'); $('#to').parentElement.classList.add('bad'); ok = false; }
  return ok;
}
function syncRange() { $('#from').value = filt.from > 0 ? Math.round(filt.from) : ''; $('#to').value = filt.to !== null ? Math.round(filt.to) : ''; }

function drawTimeline() {
  const c = $('#tl'), g = c.getContext('2d'), W = c.width, H = c.height, d = Math.max(1, rep.duration), x = t => 8 + t / d * (W - 16);
  g.clearRect(0, 0, W, H);
  const lanes = types.filter(t => t !== 'wave_end'), lh = (H - 30) / lanes.length;
  const ws = rep.events.filter(e => e.type === 'wave_start'), we = rep.events.filter(e => e.type === 'wave_end');
  ws.forEach((s, i) => {   // wave bands
    const end = (we.find(e => e.wave === s.wave && e.t >= s.t) || ws[i + 1] || { t: d }).t;
    g.fillStyle = i % 2 ? '#141a2a' : '#101524'; g.fillRect(x(s.t), 0, Math.max(1, x(end) - x(s.t)), H - 18);
    g.fillStyle = '#5b6074'; g.font = '20px Segoe UI'; g.fillText('W' + s.wave, x(s.t) + 4, 20);
  });
  lanes.forEach((t, i) => { g.fillStyle = '#1d2030'; g.fillRect(8, 26 + i * lh + lh - 1, W - 16, 1); g.fillStyle = '#6b7088'; g.font = '16px Segoe UI'; g.fillText(LABELS[t], 12, 26 + i * lh + 15); });
  for (const e of rep.events) {
    const lane = lanes.indexOf(e.type === 'wave_end' ? 'wave_start' : e.type);
    g.globalAlpha = matches(e) ? 1 : 0.12; g.fillStyle = COLORS[e.type];
    g.fillRect(x(e.t) - 1, 26 + lane * lh + 4, 3, lh - 8);
  }
  g.globalAlpha = 1;
  if (filt.from > 0 || filt.to !== null) {   // selected window
    const a = x(filt.from), b = x(filt.to === null ? d : Math.min(d, filt.to));
    g.fillStyle = '#e8b45520'; g.fillRect(a, 0, b - a, H - 18); g.strokeStyle = '#e8b455'; g.lineWidth = 2; g.strokeRect(a, 1, b - a, H - 20);
  }
  g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x(playhead), 0); g.lineTo(x(playhead), H - 18); g.stroke();
  g.fillStyle = '#8d91a3'; g.font = '16px Segoe UI';
  for (let i = 0; i <= 8; i++) g.fillText(clock(d * i / 8), Math.min(W - 44, x(d * i / 8) - 10), H - 2);
}
function playheadInfo() {
  const ev = rep.events.filter(e => e.t <= playhead), cnt = t => ev.filter(e => e.type === t).length, w = ev.filter(e => e.type === 'wave_start').pop();
  $('#at').textContent = T('replay.rt.at_playhead_wave_kill', 'At {playhead}: {wave}, {kill, plural, one {# kill} other {# kills}}, {death, plural, one {# death} other {# deaths}}, {drop, plural, one {# drop} other {# drops}}, {error, plural, one {# error} other {# errors}} so far.', { playhead: clock(playhead), wave: w ? T('replay.rt.wave_n', 'wave {n}', { n: w.wave }) : T('replay.rt.before_first_wave', 'before the first wave'), kill: cnt('kill'), death: cnt('death'), drop: cnt('drop'), error: cnt('error') });
}
function renderEvents() {
  const all = rep.events.filter(matches), shown = all.slice(0, 600), near = shown.reduce((a, e, i) => (e.t <= playhead ? i : a), -1);
  $('#events').replaceChildren(...(shown.length ? shown.map((e, i) => {
    const text = [e.wave !== undefined ? 'w' + e.wave : '', e.player, e.enemy, e.item && `${e.item}${e.rarity ? ' (' + e.rarity + ')' : ''}`, e.damage !== undefined && e.type === 'kill' ? T('replay.rt.dmg', '{n} dmg', { n: e.damage }) : '', e.cause && T('replay.rt.by_cause', 'by {cause}', { cause: e.cause }), e.mod && '[' + e.mod + ']', e.msg, e.enemies !== undefined && T('replay.rt.n_enemies', '{n, plural, one {# enemy} other {# enemies}}', { n: e.enemies })].filter(Boolean).join(' ');
    const row = el('div', { className: i === near ? 'at' : '', tabIndex: 0, role: 'button', title: T('replay.rt.move_the_playhead_here', 'Move the playhead here') }, el('span', { className: 'tm', textContent: clock(e.t) }), el('span', { className: 'ty' + (e.type === 'error' ? ' err' : ''), textContent: LABELS[e.type] || e.type, style: 'color:' + COLORS[e.type] }), el('span', { textContent: text }));
    row.onclick = () => { playhead = e.t; $('#scrub').value = e.t; refresh(false); };
    row.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); row.onclick(); } };
    return row;
  }) : [emptyBox({ icon: 'search', title: T('replay.rt.no_events_match', 'No events match'), text: T('replay.rt.widen_the_time_window', 'Widen the time window or switch more event types back on.'), compact: true, actions: [{ label: T('replay.reset_filters', 'Reset filters'), onClick: () => $('#clear').click() }] }, T('replay.rt.no_events_match_the', 'No events match the filters.'))]));
  $('#evNote').textContent = T('replay.rt.n_of_total_events', '{n} of {total} events match', { n: all.length, total: rep.events.length }) + (all.length > shown.length ? T('replay.rt.showing_the_first_length', '; showing the first {n}. Narrow the filters to see the rest.', { n: shown.length }) : '.');
}
function table(title, head, rows) {
  const t = el('table', {}, el('tr', {}, ...head.map((h, i) => el('th', { className: i ? 'n' : '', textContent: h }))), ...rows.map(r => el('tr', {}, ...r.map((c, i) => el('td', { className: i ? 'n' : '', textContent: String(c) })))));
  return el('div', { className: 'card' }, el('h3', { textContent: title }), rows.length ? t : el('div', { className: 'tag', textContent: T('replay.rt.nothing_in_this_selection', 'Nothing in this selection.') }));
}
async function loadStats() {
  const seq = ++statSeq;
  try {
    const s = await api(`/api/replay/stats?${base()}&id=${encodeURIComponent(rep.id)}&${toQuery()}`);
    if (seq !== statSeq) return;
    $('#stats').replaceChildren(
      el('div', { className: 'card' }, el('h3', { textContent: T('styleguide.overview', 'Overview') }), el('div', { className: 'tag', textContent: T('replay.rt.matched_of_total_events', '{matched} of {total} events, {windowSeconds} long, {killsPerMinute} kills per minute', { matched: s.matched, total: s.total, windowSeconds: clock(s.windowSeconds), killsPerMinute: s.killsPerMinute }) }),
        el('div', { textContent: types.map(t => `${LABELS[t]}: ${s.byType[t] || 0}`).join('  ·  '), style: 'margin-top:6px;color:var(--dim);font-size:12px' })),
      table(T('replay.rt.per_player', 'Per player'), [T('replay.player', 'Player'), T('dashboard.kills', 'Kills'), T('replay.rt.deaths', 'Deaths'), T('replay.rt.drops', 'Drops'), T('styleguide.damage', 'Damage'), T('replay.rt.best_hit', 'Best hit')], s.players.map(p => [p.name, p.kills, p.deaths, p.drops, p.damage, p.best])),
      table(T('replay.rt.per_enemy_type', 'Per enemy type'), [T('replay.rt.enemy', 'Enemy'), T('replay.rt.killed', 'Killed'), T('styleguide.damage', 'Damage')], s.enemies.map(e => [e.name, e.kills, e.damage])),
      table(T('replay.rt.per_wave', 'Per wave'), [T('dashboard.wave', 'Wave'), T('replay.rt.start', 'Start'), T('replay.rt.end', 'End'), T('dashboard.kills', 'Kills'), T('replay.rt.deaths', 'Deaths'), T('replay.rt.drops', 'Drops')], s.waves.map(w => [w.wave, w.start === null ? '-' : clock(w.start), w.end === null ? '-' : clock(w.end), w.kills, w.deaths, w.drops])),
      table(T('nav.group.mods', 'Mods'), [T('replay.rt.mod', 'Mod'), T('replay.events', 'Events'), T('replay.rt.errors', 'Errors')], s.mods.map(m => [m.name, m.events, m.errors])));
  } catch (e) { $('#stats').replaceChildren(el('div', { className: 'note', textContent: e.message })); }
}
function refresh(stats = true) { if (!rep) return; drawTimeline(); playheadInfo(); renderEvents(); if (stats) { clearTimeout(statTimer); statTimer = setTimeout(loadStats, 120); } }
function changed() { syncRange(); refresh(); }

async function openReplay(id) {
  try {
    const r = await api(`/api/replay?${base()}&id=${encodeURIComponent(id)}`);
    rep = r.replay; types = r.types; store.set('last', id);
    $('#none').hidden = true; $('#view').hidden = false; $('#demoBanner').hidden = !rep.demo;
    $('#title').textContent = rep.map || rep.id; $('#meta').textContent = `${rep.id} · ${dateText(rep.started)} · ${clock(rep.duration)} · ${rep.difficulty || T('replay.rt.difficulty_unknown', 'difficulty ?')}`;
    $('#player').replaceChildren(el('option', { value: '', textContent: T('replay.rt.all_players', 'All players') }), ...rep.players.map(p => el('option', { value: p.name, textContent: p.name + (p.hero ? ' (' + p.hero + ')' : '') })));
    filt.player = ''; filt.q = ''; filt.from = 0; filt.to = null; $('#q').value = ''; playhead = 0;
    $('#scrub').max = Math.max(1, rep.duration); $('#scrub').value = 0;
    $('#del').disabled = !canDelete || rep.demo; summaryText = ''; $('#sum').value = '';
    chips(); changed();
    document.querySelectorAll('.rc').forEach(b => b.classList.toggle('sel', b.dataset.id === id));
  } catch (e) { toast(e.message, true); }
}
async function loadList(keep) {
  try {
    const l = await api(`/api/replays?${base()}`); listInfo = l; canDelete = !l.demo && !l.gameRunning;
    $('#pInfo').textContent = l.demo ? T('replay.rt.demo_replays', 'DEMO replays') : T('replay.rt.n_replays', '{n, plural, one {# replay} other {# replays}}', { n: l.replays.length }) + (l.skipped ? T('replay.rt.n_unreadable', ', {n} unreadable', { n: l.skipped }) : ''); $('#pInfo').className = 'pill ' + (l.demo ? 'warn' : l.replays.length ? 'ok' : '');
    $('#status').textContent = l.demo ? T('replay.rt.demo', 'DEMO') : T('replay.rt.ready', 'Ready'); $('#status').className = 'pill' + (l.demo ? ' dirty' : '');
    const notes = [];
    if (!l.demo && !l.replays.length) notes.push(!l.folderExists ? (l.modInstalled ? T('replay.rt.no_folder', 'There is no replays folder yet. Replays are written by the replay mod (replay.lua) while you play.') : T('replay.rt.no_folder_no_mod', 'There is no replays folder yet. Replays are written by the replay mod (replay.lua) while you play, and that mod is not in the {build}-bit mods folder yet. Tick “Demo data” to see how this page looks.', { build: l.build })) : T('replay.rt.the_replays_folder_is', 'The replays folder is empty. Play a run with the replay mod on, or tick “Demo data”.'));
    if (l.skipped) notes.push(T('replay.rt.skipped_files', '{n, plural, one {# file} other {# files}} in the replays folder could not be read (too large or not valid).', { n: l.skipped }));
    $('#notes').replaceChildren(...notes.map(n => el('div', { className: 'note', textContent: n })));
    $('#rlist').replaceChildren(...l.replays.map(r => {
      const b = el('button', { className: 'rc', type: 'button' }, el('b', { textContent: r.map || r.id }, r.demo ? el('span', { className: 'tagd', textContent: T('replay.rt.demo', 'DEMO') }) : null),
        el('small', { textContent: dateText(r.started) + ' · ' + clock(r.duration) }), el('small', { textContent: T('replay.rt.waves_waves_kills_kills', '{waves, plural, one {# wave} other {# waves}} · {kills, plural, one {# kill} other {# kills}} · {deaths, plural, one {# death} other {# deaths}}', { waves: r.waves, kills: r.kills, deaths: r.deaths }) + (r.errors ? ' · ' + T('replay.rt.n_errors', '{n, plural, one {# error} other {# errors}}', { n: r.errors }) : '') }), el('small', { textContent: r.players.join(', ') }));
      b.dataset.id = r.id; b.onclick = () => openReplay(r.id); return b;
    }));
    const want = keep && rep && l.replays.some(r => r.id === rep.id) ? rep.id : (l.replays.some(r => r.id === store.get('last', '')) ? store.get('last', '') : null);
    if (want) openReplay(want); else { rep = null; $('#view').hidden = true; $('#none').hidden = false; $('#demoBanner').hidden = !l.demo; $('#none').replaceChildren(l.replays.length ? emptyBox({ icon: 'scroll', title: T('replay.rt.pick_a_replay', 'Pick a replay'), text: T('replay.rt.choose_a_run_on', 'Choose a run on the left to see its timeline, players and events.') }, T('replay.pick_a_replay_on', 'Pick a replay on the left.')) : emptyBox({ icon: 'scroll', title: T('replay.rt.no_replays_yet', 'No replays yet'), text: T('replay.rt.replays_are_recorded_by', 'Replays are recorded by the replay mod while you play. You can look at generated examples to see how this page works.'), actions: [{ label: T('replay.rt.show_demo_data', 'Show demo data'), primary: true, onClick: () => $('#demo').click() }] }, T('replay.rt.no_replays_to_show', 'No replays to show.'))); }
  } catch (e) { toast(e.message, true); $('#status').textContent = T('ui.error', 'Error'); }
}

// ---- controls ----
$('#build').onchange = () => { store.set('build', $('#build').value); rep = null; loadList(false); };
$('#demo').onchange = () => { store.set('demo', $('#demo').checked); rep = null; loadList(false); };
$('#player').onchange = () => { filt.player = $('#player').value; changed(); };
$('#q').oninput = () => { filt.q = $('#q').value.trim().toLowerCase().slice(0, 60); refresh(); };
const rangeIn = () => { if (!validateRange()) return; const f = $('#from').value, t = $('#to').value; filt.from = f === '' ? 0 : Number(f); filt.to = t === '' ? null : Number(t); refresh(); };
$('#from').oninput = rangeIn; $('#to').oninput = rangeIn;
$('#clear').onclick = () => { filt = { types: new Set(Object.keys(COLORS)), player: '', q: '', from: 0, to: null }; store.set('types', [...filt.types]); $('#q').value = ''; $('#player').value = ''; validateRange(); chips(); changed(); $('#fnote').textContent = T('replay.rt.filters_reset', 'Filters reset.'); };
$('#scrub').oninput = () => { if (!rep) return; playhead = Number($('#scrub').value); drawTimeline(); playheadInfo(); renderEvents(); };
(function drag() {   // drag on the timeline to select a window; a click moves the playhead
  const c = $('#tl'); let a = null, moved = false;
  const at = ev => { const r = c.getBoundingClientRect(); return Math.max(0, Math.min(rep.duration, ((ev.clientX - r.left) / r.width * c.width - 8) / (c.width - 16) * Math.max(1, rep.duration))); };
  c.onpointerdown = ev => { if (!rep) return; a = at(ev); moved = false; c.setPointerCapture(ev.pointerId); };
  c.onpointermove = ev => { if (a === null || !rep) return; const b = at(ev); if (Math.abs(b - a) > rep.duration * 0.005) { moved = true; filt.from = Math.min(a, b); filt.to = Math.max(a, b); syncRange(); validateRange(); drawTimeline(); renderEvents(); } };
  c.onpointerup = ev => { if (a === null || !rep) return; if (!moved) { playhead = at(ev); $('#scrub').value = playhead; drawTimeline(); playheadInfo(); renderEvents(); } else refresh(); a = null; };
})();
$('#del').onclick = async () => {
  if (!rep || !await ask(T('replay.rt.the_replay_file_is', 'The replay file is removed and cannot be restored.'), { title: T('replay.rt.delete_the_replay_id', 'Delete the replay “{id}”?', { id: rep.id }), confirmLabel: T('replay.delete_replay', 'Delete replay'), danger: true })) return;
  try { await api('/api/replay/delete', { build: $('#build').value, id: rep.id }); toast(T('replay.rt.deleted', 'Deleted.')); rep = null; store.set('last', ''); loadList(false); } catch (e) { toast(e.message, true); }
};
const maxIn = () => { const v = $('#maxEv').value, ok = v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 500; $('#eMax').textContent = ok ? '' : T('replay.rt.use_a_whole_number', 'Use a whole number from 0 to 500.'); $('#maxEv').parentElement.classList.toggle('bad', !ok); if (ok) store.set('maxEv', Number(v)); return ok; };
$('#maxEv').oninput = maxIn; $('#inclKills').onchange = () => store.set('kills', $('#inclKills').checked);
$('#mkSum').onclick = async () => {
  if (!rep || !validateRange() || !maxIn()) return toast(T('replay.rt.fix_the_red_fields', 'Fix the red fields first.'), true);
  try { summaryText = await api(`/api/replay/summary?${base()}&id=${encodeURIComponent(rep.id)}&${toQuery()}&max=${$('#maxEv').value}&kills=${$('#inclKills').checked ? 1 : 0}`); $('#sum').value = summaryText; toast(T('replay.rt.summary_created', 'Summary created.')); }
  catch (e) { toast(e.message, true); }
};
$('#copySum').onclick = async () => {
  if (!summaryText) return toast(T('replay.rt.create_the_summary_first', 'Create the summary first.'), true);
  try { await navigator.clipboard.writeText(summaryText); toast(T('replay.rt.copied', 'Copied.')); } catch { $('#sum').select(); toast(T('replay.rt.press_ctrl_c_to', 'Press Ctrl+C to copy the selected text.')); }
};
$('#dlSum').onclick = () => {
  if (!summaryText) return toast(T('replay.rt.create_the_summary_first', 'Create the summary first.'), true);
  const a = el('a', { href: URL.createObjectURL(new Blob([summaryText], { type: 'text/markdown' })), download: `replay-${rep.id}-summary.md` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
window.addEventListener('resize', () => rep && drawTimeline());

$('#build').value = store.get('build', '32'); $('#demo').checked = store.get('demo', false); $('#maxEv').value = store.get('maxEv', 40); $('#inclKills').checked = store.get('kills', false);
loadList(false);
whenForge(f => {
  f.registerCommand({ id: 'rp-demo', title: T('replay.rt.replays_toggle_demo_data', 'Replays: toggle demo data'), group: T('nav.replay.t', 'Replays'), run: () => $('#demo').click() });
  f.registerCommand({ id: 'rp-clear', title: T('replay.rt.replays_reset_filters', 'Replays: reset filters'), group: T('nav.replay.t', 'Replays'), run: () => $('#clear').click() });
  f.registerShortcut({ keys: ['Enter'], label: T('replay.rt.jump_the_playhead_to', 'Jump the playhead to the focused event'), group: T('nav.replay.t', 'Replays') });
  if (listInfo && !rep) loadList(false);   // redraw the empty state with the shared styling
});
