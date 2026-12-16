'use strict';
// Play page: join by invite code or address, host helper, lobby list, settings. All text from the server or from a lobby is set with
// textContent (never innerHTML). Every action that leaves this PC is an explicit button press.
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const whenForge = fn => { const F = (window.Forge = window.Forge || {}); if (!F.loaded && !F._q) { F._q = []; F.ready = f => { F._q.push(f); }; } F.ready(fn); }; // runs once the shared UI script (ui.js) is ready
function toast(msg, bad) {
  if (window.Forge && Forge.loaded) return Forge.toast(msg, bad ? 'bad' : 'ok');
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3000);
}

// Styled dialogs from the shared design system (ui.js), native ones only as a fallback if it has not loaded.
const ask = (message, o) => { if (!(window.Forge && Forge.loaded)) return Promise.resolve(confirm(message)); const body = document.createElement('div'); body.style.whiteSpace = 'pre-line'; body.textContent = message; return Forge.confirm(Object.assign({ body }, o)); };
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
const attempt = async (fn) => { try { return await fn(); } catch (e) { toast(e.message, true); return null; } };
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(Forge.t('play.rt.copied', '{what} copied.', { what: what || Forge.t('play.rt.text', 'Text') })); }
  catch {
    const t = el('textarea', { value: text }); document.body.append(t); t.select();
    try { document.execCommand('copy'); toast(Forge.t('play.rt.copied', '{what} copied.', { what: what || Forge.t('play.rt.text', 'Text') })); } catch { toast(Forge.t('ui.copyfail', 'Could not copy. Select the text and press Ctrl+C.'), true); }
    t.remove();
  }
}
const keyOf = (h, p) => h + '|' + p;
const fmtBytes = n => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const addr = (h, p) => (h.includes(':') ? `[${h}]` : h) + ':' + p;

let S = null, T = null, build = '32', current = null, lobbyRows = [], pings = {}, tab = 'join';

// ------------------------------------------------------------------ state
async function load(keepForm) {
  S = await api('/api/play?build=' + build);
  try { T = await api('/api/play/tunnel'); } catch { /* extension missing */ }
  render(keepForm);
  if (T) renderTunnel(keepForm);
}
function setPill(id, text, cls) { const p = $(id); p.textContent = text; p.className = 'pill ' + (cls || ''); }
function verdictText(v) { return { ok: 'Compatible', warn: 'Might work', bad: 'Not compatible', unknown: 'Mods not checked' }[v] || v; }

function render(keepForm) {
  setPill('#pGame', S.game.running ? Forge.t('dashboard.rt.game_running', 'Game: running') : Forge.t('dashboard.rt.game_not_running', 'Game: not running'), S.game.running ? 'ok' : 'bad');
  setPill('#pBridge', S.game.bridge ? Forge.t('dashboard.rt.bridge_on', 'Bridge: on') : Forge.t('dashboard.rt.bridge_off', 'Bridge: off'), S.game.bridge ? 'ok' : 'bad');
  const mp = S.mp;
  setPill('#pMode', !mp.present ? Forge.t('play.rt.mode_nodata', 'In-game state: no data') : mp.error ? Forge.t('play.rt.mode_unreadable', 'In-game state: unreadable') : !mp.fresh ? Forge.t('play.rt.mode_stale', 'In-game state: stale') : Forge.t('play.rt.mode_ingame', 'In-game: {mode}', { mode: mp.mode }), mp.present && mp.fresh && mp.mode !== 'none' ? 'ok' : '');
  $('#defPort').textContent = S.settings.defaultPort;
  $('#privacy').textContent = S.settings.lobbyUrls.length ? 'Lobby servers configured: ' + S.settings.lobbyUrls.join(', ') + '. Your address is sent only when you press a Publish button' + (S.settings.autoPublish ? ' (auto-publish is ON)' : '') + '.' : 'Nothing is sent anywhere unless you add a lobby server in Settings.';
  if (T && T.settings.enabled) $('#privacy').textContent += ' Easy connect is ON: while a session is open your public address goes to the STUN servers in Settings and to your friend.';
  renderLists();
  renderHost(keepForm);
  renderSettings(keepForm);
  if (tab === 'lobbies') renderLobbies();
}

// ------------------------------------------------------------------ tabs
function showTab(t) {
  tab = t;
  for (const b of document.querySelectorAll('#tabs button')) { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
  for (const s of ['join', 'host', 'lobbies', 'settings']) $('#tab-' + s).classList.toggle('hide', s !== t);
  if (t === 'lobbies') refreshLobbies();
  if (t !== 'settings' && S) renderSettings(false);
}
$('#tabs').addEventListener('keydown', e => {   // WAI-ARIA tabs: arrows, Home, End
  const bs = [...document.querySelectorAll('#tabs button')], i = bs.indexOf(document.activeElement); if (i < 0) return;
  const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: bs.length - 1 }[e.key]; if (n === undefined) return;
  e.preventDefault(); const b = bs[(n + bs.length) % bs.length]; showTab(b.dataset.tab); b.focus();
});
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) showTab(b.dataset.tab); });
$('#build').addEventListener('change', async e => { build = e.target.value; current = null; $('#joinResult').classList.add('hide'); await attempt(() => load(false)); if (tab === 'lobbies') refreshLobbies(); });

// ------------------------------------------------------------------ join
async function check(input) {
  input = (input || '').trim();
  if (!input) return toast(Forge.t('play.rt.paste_first', 'Paste an invite code or type an address first.'), true);
  const isCode = /DDJ1-/i.test(input);
  const r = await attempt(() => api('/api/play/decode', isCode ? { code: input, build } : { address: input, build }));
  if (!r) return;
  show(r);
}
function show(r) {
  current = r;
  const i = r.invite;
  $('#joinResult').classList.remove('hide');
  $('#jrAddr').textContent = r.address;
  $('#jrMeta').textContent = [i.name && 'host ' + i.name, i.map, i.mode, i.difficulty, i.password ? 'password' : ''].filter(Boolean).join(' · ');
  const v = r.compat.verdict;
  const vb = $('#jrVerdict'); vb.textContent = verdictText(v); vb.className = 'verdict ' + v;
  $('#jrBuild').textContent = r.compat.buildMatch === true ? 'Same game build' : r.compat.buildMatch === false ? 'Different game build' : '';
  $('#jrWhy').replaceChildren(...r.compat.reasons.map(t => el('li', { textContent: t })));
  const d = $('#jrDiff'); d.replaceChildren();
  const table = (title, head, rows) => {
    if (!rows.length) return;
    d.append(el('h3', { textContent: title }), el('div', { className: 'scroll' }, el('table', { className: 't' }, el('thead', {}, el('tr', {}, ...head.map(h => el('th', { textContent: h })))), el('tbody', {}, ...rows.map(r2 => el('tr', {}, ...r2.map(c => el('td', { textContent: c }))))))));
  };
  table('Missing (the host has them, you do not)', ['Mod', 'Version'], r.compat.missing.map(m => [m.name, m.version || '-']));
  table('Different from the host\'s copy', ['Mod', 'Host version', 'Host hash', 'Your version', 'Your hash'], r.compat.different.map(m => [m.name, m.theirs.version || '-', m.theirs.hash, m.yours.version || '-', m.yours.hash]));
  table('Extra (you have them, the host does not list them)', ['Mod', 'Version'], r.compat.extra.map(m => [m.name, m.version || '-']));
  $('#jrInstall').classList.toggle('hide', !r.compat.missing.length);
  $('#jrStar').classList.toggle('on', r.favourite);
  $('#jrStar').textContent = r.favourite ? '★ Favourite' : '☆ Favourite';
  $('#jrOut').replaceChildren();
  $('#jrPing').textContent = Forge.t('play.rt.ping', 'Ping');
  const tun = i.tunnel;
  $('#jrEasy').classList.toggle('hide', !tun);
  if (tun) {
    const on = !!(T && T.settings.enabled);
    $('#jrEasyGo').disabled = !on;
    $('#jrEasyText').textContent = tun.listing ? 'This game published its tunnel key on your lobby, so you can connect without port forwarding.' : 'This invite works without port forwarding: the tool connects you through a tunnel in the background.';
    $('#jrEasyHint').textContent = !on ? 'Easy connect is off. Switch it on in Settings first (it explains what it sends).' : tun.l ? 'Set-up goes through the lobby named in the invite (you are asked first).' : tun.listing ? '' : 'No lobby in this invite: you will get a short reply code to send back to the host.';
  }
}
$('#joinCheck').addEventListener('click', () => check($('#joinIn').value));
$('#joinIn').addEventListener('keydown', e => { if (e.key === 'Enter') check($('#joinIn').value); });
$('#joinIn').addEventListener('paste', () => setTimeout(() => { if (/DDJ1-/i.test($('#joinIn').value)) check($('#joinIn').value); }, 30));

function showJoinOutcome(host, j, sel) {
  const out = $(sel || '#jrOut'); out.replaceChildren();
  if (j.done && j.ok) { out.append(el('div', { className: 'note info', textContent: 'Sent to the game: ' + j.result + '. If a connection screen does not appear, check the game window and the host\'s firewall / port forwarding.' })); return; }
  const box = el('div', { className: 'note' });
  box.append(el('div', { textContent: (j.message || ('The game answered: ' + j.result)) }));
  if (j.steps) {
    box.append(el('ol', { className: 'steps' }, ...j.steps.map(s => el('li', { textContent: s }))));
    box.append(el('div', { className: 'row' }, el('code', { className: 'cmd', textContent: j.command }), el('button', { className: 'sm', textContent: 'Copy', onclick: () => copy(j.command, 'Console command') })));
  }
  out.append(box);
}
async function joinNow(host, port, name) {
  const j = await attempt(() => api('/api/play/join', { host, port, build, name }));
  if (!j) return null;
  toast(j.done && j.ok ? Forge.t('play.rt.join_sent', 'Join command sent to the game.') : Forge.t('play.rt.join_fail', 'Could not send it to the game; see the steps.'), !(j.done && j.ok));
  const s = await api('/api/play?build=' + build).catch(() => null); if (s) { S = s; renderLists(); }
  return j;
}
$('#jrJoin').addEventListener('click', async () => { if (!current) return; const i = current.invite; if (current.compat.verdict === 'bad' && !await ask('This server\'s mods do not match yours. You will probably be disconnected or desync.', { title: Forge.t('play.rt.join_anyway', 'Join anyway?'), confirmLabel: Forge.t('play.rt.join_anyway_label', 'Join anyway'), danger: true })) return; const j = await joinNow(i.host, i.port, i.name); if (j) showJoinOutcome(i.host, j); });
$('#jrCopy').addEventListener('click', () => current && copy(current.command, 'Console command'));
$('#jrPing').addEventListener('click', async () => { if (!current) return; const b = $('#jrPing'); b.disabled = true; const r = await attempt(() => api('/api/play/ping', { host: current.invite.host, port: current.invite.port })); b.disabled = false; if (r) { b.textContent = 'Ping: ' + (r.tcp.result === 'timeout' ? 'no answer' : r.tcp.ms + ' ms'); toast(r.summary); } });
$('#jrStar').addEventListener('click', async () => {
  if (!current) return; const i = current.invite;
  const r = await attempt(() => api('/api/play/favourite', { action: current.favourite ? 'remove' : 'add', host: i.host, port: i.port, name: i.name }));
  if (r) { current.favourite = !current.favourite; S.favourites = r.favourites; show(current); renderLists(); }
});
$('#jrInstall').addEventListener('click', () => installMissing());

// install missing mods from workshop packages that are on this PC
async function installMissing() {
  if (!current) return;
  const missing = current.compat.missing.map(m => m.name.toLowerCase());
  const ws = await attempt(() => api('/api/workshop'));
  if (!ws) return;
  const picks = new Map();
  for (const name of missing) {
    const card = ws.packages.find(p => p.installable && p.contents.mods.map(x => String(x).toLowerCase().replace(/\.lua$/, '')).includes(name));
    if (card) picks.set(card.id, card);
  }
  if (!picks.size) return toast(Forge.t('play.rt.no_pkg', 'No package in the Workshop folders contains those mods. Ask the host for the .forgemod file and drop it on the Workshop page.'), true);
  const names = [...picks.values()].map(c => c.name + ' ' + c.version).join(', ');
  if (!await ask(Forge.t('play.rt.install_msg', 'Mods are copied into ForgeMods; the Mods page can switch them off again.'), { title: Forge.t('play.rt.install_title', 'Install {names}?', { names }), confirmLabel: Forge.t('workshop.rt.install', 'Install') })) return;
  for (const c of picks.values()) {
    const r = await attempt(() => api('/api/workshop/install', { id: c.id, build }));
    if (!r) return;
  }
  toast(Forge.t('play.rt.installed_recheck', 'Installed. Reloading the check…'));
  await load(true);
  const again = await attempt(() => api('/api/play/decode', current.invite.fromInvite ? { code: $('#joinIn').value, build } : { address: $('#joinIn').value, build }));
  if (again) show(again);
  if (current && current.compat.missing.length) toast(Forge.t('play.rt.still_missing', 'Some mods are still missing: the packages did not contain all of them.'), true);
}

// history and favourites
function serverRow(e, kind) {
  const k = keyOf(e.host, e.port);
  const note = el('small', { textContent: [e.name, e.note, e.result].filter(Boolean).join(' · ') });
  return el('div', { className: 'item' },
    el('div', { className: 'grow' }, el('b', { textContent: addr(e.host, e.port) }), note),
    el('button', { className: 'sm', textContent: Forge.t('play.rt.check', 'Check'), onclick: () => { $('#joinIn').value = addr(e.host, e.port); check($('#joinIn').value); } }),
    el('button', { className: 'sm primary', textContent: Forge.t('play.rt.join', 'Join'), onclick: async () => { const j = await joinNow(e.host, e.port, e.name); if (j) { $('#joinIn').value = addr(e.host, e.port); await check($('#joinIn').value); showJoinOutcome(e.host, j); } } }),
    kind === 'fav'
      ? [el('button', { className: 'sm', textContent: 'Note', onclick: async () => { const n = (window.Forge && Forge.loaded) ? await Forge.prompt({ title: 'Note for ' + addr(e.host, e.port), label: 'Note', value: e.note || '', required: false, maxLength: 120, confirmLabel: 'Save note' }) : prompt('Note for ' + addr(e.host, e.port), e.note || ''); if (n === null) return; const r = await attempt(() => api('/api/play/favourite', { action: 'note', host: e.host, port: e.port, note: n })); if (r) { S.favourites = r.favourites; renderLists(); } } }),
        el('button', { className: 'sm ghost', textContent: Forge.t('builds.rt.remove', 'Remove'), onclick: async () => { const r = await attempt(() => api('/api/play/favourite', { action: 'remove', host: e.host, port: e.port })); if (r) { S.favourites = r.favourites; renderLists(); } } })]
      : [el('button', { className: 'sm star' + (S.favourites.some(f => keyOf(f.host, f.port) === k) ? ' on' : ''), textContent: '★', title: 'Favourite', onclick: async () => { const fav = S.favourites.some(f => keyOf(f.host, f.port) === k); const r = await attempt(() => api('/api/play/favourite', { action: fav ? 'remove' : 'add', host: e.host, port: e.port, name: e.name })); if (r) { S.favourites = r.favourites; renderLists(); } } }),
        el('button', { className: 'sm ghost', textContent: Forge.t('play.rt.forget', 'Forget'), onclick: async () => { const r = await attempt(() => api('/api/play/history', { action: 'remove', host: e.host, port: e.port })); if (r) { S.history = r.history; renderLists(); } } })]);
}
const nothing = (o, fallback) => (window.Forge && Forge.loaded ? Forge.empty(Object.assign({ compact: true }, o)) : el('div', { className: 'none', textContent: fallback }));
function renderLists() {
  $('#histClear').hidden = !S.history.length;
  $('#histList').replaceChildren(...(S.history.length ? S.history.map(e => serverRow(e, 'hist')) : [nothing(S.settings.historySize ? { icon: 'plug', title: 'No servers yet', text: 'Servers you check or join show up here so you can rejoin in one click.' } : { icon: 'info', title: 'History is switched off', text: 'Turn it on under Settings if you want recent servers listed.' }, S.settings.historySize ? 'No servers yet.' : 'History is switched off in Settings.')]));
  $('#favList').replaceChildren(...(S.favourites.length ? S.favourites.map(e => serverRow(e, 'fav')) : [nothing({ icon: 'gem', title: 'No favourites yet', text: 'Press the star next to a server to keep it here, with a note.' }, 'Star a server to keep it here, with a note.')]));
}
$('#histClear').addEventListener('click', async () => { if (!await ask(Forge.t('play.rt.clear_msg', 'Your favourites are kept.'), { title: Forge.t('play.rt.clear_title', 'Clear the list of recent servers?'), confirmLabel: Forge.t('play.rt.clear_list', 'Clear list'), danger: true })) return; const r = await attempt(() => api('/api/play/history', { action: 'clear' })); if (r) { S.history = r.history; renderLists(); } });

// ------------------------------------------------------------------ host
const hostFields = () => ({ name: $('#hName').value, publicHost: $('#hPublic').value.trim(), port: Number($('#hPort').value), map: $('#hMap').value.trim(), mode: $('#hMode').value, difficulty: $('#hDiff').value, maxPlayers: Number($('#hMax').value), password: $('#hPw').checked, includeMods: $('#hInc').checked });
let hostBound = false;
function renderHost(keepForm) {
  if (!keepForm || !hostBound) {
    const h = S.host;
    $('#hName').value = h.name; $('#hPublic').value = h.publicHost; $('#hPort').value = h.port; $('#hMap').value = h.map; $('#hMode').value = h.mode; $('#hDiff').value = h.difficulty; $('#hMax').value = h.maxPlayers; $('#hPw').checked = h.password; $('#hInc').checked = h.includeMods;
    hostBound = true;
  }
  const sel = $('#hLan');
  sel.replaceChildren(el('option', { value: '', textContent: S.lan.length ? '(pick one to copy it into the field)' : '(no network interface found)' }), ...S.lan.map(a => el('option', { value: a.address, textContent: a.address + '   ' + a.iface + (a.family === 6 ? ' (IPv6)' : '') })));
  $('#hAsk').disabled = !S.settings.lobbyUrls.length;
  const mp = S.mp;
  const box = $('#mpBox'); box.replaceChildren();
  if (!mp.present) box.append(el('div', { textContent: 'No data from the game yet. The in-game join helper (ForgeMods\\bridge\\mp.json) is not installed or the game has not written it. Everything on this page still works with the values typed here.' }));
  else if (mp.error) box.append(el('div', { textContent: mp.error }));
  else box.append(el('div', { textContent: `Mode: ${mp.mode}${mp.fresh ? '' : ' (stale, ' + mp.ageSec + ' s old)'} · map: ${mp.map || '-'} · players: ${mp.players.count ?? '-'}/${mp.players.max ?? '-'} · game mode: ${mp.gameMode || '-'} · difficulty: ${mp.difficulty || '-'}` }));
  $('#msHash').textContent = S.modset.hash.slice(0, 24) + '…';
  $('#msHash').title = S.modset.hash;
  $('#msInfo').textContent = `${S.modset.mods.length} mod${S.modset.mods.length === 1 ? '' : 's'} · game build id ${S.modset.build || 'unknown (DunDefGame.exe not found)'}` + (S.modset.problems.length ? ' · ' + S.modset.problems.join('; ') : '');
  $('#msMods').replaceChildren(...(S.modset.mods.length ? S.modset.mods.map(m => el('span', { textContent: m.name + (m.version ? ' ' + m.version : '') + ' · ' + m.hash.slice(0, 6), title: 'content hash ' + m.hash })) : [el('span', { className: 'dim', textContent: Forge.t('dashboard.rt.none', 'none') })]));
  $('#msIgn').replaceChildren(...(S.modset.ignored.length ? S.modset.ignored.map(n => el('span', { className: 'dim', textContent: n })) : [el('span', { className: 'dim', textContent: Forge.t('dashboard.rt.none', 'none') })]));
  $('#msWritten').textContent = S.modset.fileWritten ? 'modset.json is up to date.' : 'The ForgeMods folder does not exist for this build yet.';
  const urls = S.settings.lobbyUrls;
  $('#pubNote').textContent = urls.length
    ? 'Publishing sends your public address (if you typed one; otherwise the lobby sees the connection address), game name, map, mode, difficulty, player count, port, game build id and the mod names with versions and short hashes to: ' + urls.join(', ') + '. No mod files, no usernames. It stops when you press Remove, and listings expire 90 seconds after the last heartbeat.'
    : 'No lobby server is configured, so nothing can be published. Invite codes work without any server. To use a lobby, self-host tools/lobby-server.js and add its address in Settings.';
  const noUrl = !urls.length;
  for (const id of ['#pubStart', '#pubOnce', '#pubStop']) $(id).disabled = noUrl;
  $('#pubUrls').replaceChildren(...S.publish.lobbies.map(l => el('div', { className: 'item' }, el('div', { className: 'grow' }, el('b', { textContent: l.url }), el('small', { textContent: l.error ? 'Error: ' + l.error : l.ok ? 'Listed (id ' + l.id + ')' : 'Not listed' })))));
  $('#pubInfo').textContent = S.publish.active ? 'Heartbeat is running every ' + S.settings.heartbeatSec + ' s.' : S.settings.autoPublish ? 'Auto-publish is ON: the tool lists you only while the game reports that you host.' : 'Not publishing.';
  api('/api/play/commands?build=' + build).then(r => {
    $('#hostCmds').replaceChildren(...r.commands.map(c => el('div', { className: 'item', style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0' }, el('span', { className: 'tag', textContent: c.label }), el('code', { className: 'cmd', textContent: c.command }), el('button', { className: 'sm', textContent: 'Copy', onclick: () => copy(c.command, 'Console command') }), c.note ? el('div', { className: 'tag', style: 'flex-basis:100%', textContent: c.note }) : null)));
  }).catch(() => {});
}
$('#hLan').addEventListener('change', e => { if (e.target.value) $('#hPublic').value = e.target.value; });
async function saveHost() { const r = await attempt(() => api('/api/play/host', { fields: hostFields(), build })); if (r) { S.host = r.host; return true; } return false; }
$('#hSave').addEventListener('click', async () => { if (await saveHost()) { toast(Forge.t('builds.rt.saved', 'Saved.')); load(true); } });
$('#hInvite').addEventListener('click', async () => {
  if (!(await saveHost())) return;
  const f = hostFields();
  const r = await attempt(() => api('/api/play/invite', { host: f.publicHost, port: f.port, map: f.map, mode: f.mode, difficulty: f.difficulty, password: f.password, includeMods: f.includeMods, build }));
  if (!r) return;
  $('#hCode').value = r.code; $('#hCode').dataset.text = r.text;
  $('#hCopyCode').disabled = $('#hCopyText').disabled = false;
  $('#hCodeInfo').textContent = r.length + ' characters · ' + r.address;
  load(true);
});
$('#hCopyCode').addEventListener('click', () => copy($('#hCode').value, 'Invite code'));
$('#hCopyText').addEventListener('click', () => copy($('#hCode').dataset.text || $('#hCode').value, 'Share text'));
$('#msCopy').addEventListener('click', () => copy(S.modset.hash, 'Mod set hash'));
$('#msWrite').addEventListener('click', async () => { const r = await attempt(() => api('/api/play/modset/write', { build })); if (r) toast(Forge.t('play.rt.written', 'Written: {name}', { name: r.written })); });
$('#hAsk').addEventListener('click', async () => { const r = await attempt(() => api('/api/play/whoami', {})); if (r) { $('#hPublic').value = r.ip; toast('Your lobby server sees you as ' + r.ip + '. Check this is the address friends can reach.'); } });
async function publish(action) {
  if (action !== 'stop') {
    if (!(await saveHost())) return;
    if (!await ask('Your game details and your address will be sent to:\n\n' + S.settings.lobbyUrls.join('\n') + '\n\n' + (action === 'start' ? 'It will keep sending a heartbeat until you press Remove.' : 'Once.'), { title: 'Publish to the lobby?', confirmLabel: action === 'start' ? 'Publish and keep listed' : 'Publish once' })) return;
  }
  const r = await attempt(() => api('/api/play/publish', { action, build }));
  if (r) { S.publish = r; toast(action === 'stop' ? Forge.t('play.rt.listing_removed', 'Your listing was removed.') : r.lobbies.every(l => l.ok) ? Forge.t('play.rt.listed', 'Listed.') : Forge.t('play.rt.lobbies_refused', 'Some lobbies refused: see below.'), action !== 'stop' && !r.lobbies.every(l => l.ok)); load(true); }
}
$('#pubStart').addEventListener('click', () => publish('start'));
$('#pubOnce').addEventListener('click', () => publish('once'));
$('#pubStop').addEventListener('click', () => publish('stop'));

// ------------------------------------------------------------------ lobbies
async function refreshLobbies() {
  const b = $('#lbRefresh'); b.disabled = true;
  const r = await attempt(() => api('/api/play/lobbies?build=' + build));
  b.disabled = false;
  if (!r) return;
  lobbyRows = r.lobbies;
  const how = $('#lbHowto');
  how.classList.toggle('hide', r.configured);
  if (!r.configured) how.textContent = 'No lobby server is set up (nothing is contacted by default). Self-host one with:  node tools/lobby-server.js --port 8780  then add its address in Settings. Invite codes and direct addresses work without it.';
  $('#lbErr').replaceChildren(...r.errors.map(e => el('div', { className: 'note', textContent: e.url + ': ' + e.error })));
  renderLobbies();
}
const compatRank = { ok: 0, warn: 1, unknown: 2, bad: 3 };
function renderLobbies() {
  const q = $('#lbSearch').value.trim().toLowerCase(), onlyOk = $('#lbCompat').checked, hideFull = $('#lbFull').checked, hidePw = $('#lbPw').checked;
  let rows = lobbyRows.filter(l => (!q || [l.name, l.map, l.mode, l.difficulty, l.host, ...l.mods.map(m => m.name)].join(' ').toLowerCase().includes(q)) && (!onlyOk || l.compat.verdict === 'ok' || l.compat.verdict === 'unknown' || l.compat.verdict === 'warn') && (!hideFull || !l.max || l.players < l.max) && (!hidePw || !l.password));
  const sort = $('#lbSort').value;
  const ping = l => (pings[keyOf(l.host, l.port)] && pings[keyOf(l.host, l.port)].ms !== null ? pings[keyOf(l.host, l.port)].ms : 1e9);
  rows.sort((a, b) => sort === 'ping' ? ping(a) - ping(b) : sort === 'name' ? a.name.localeCompare(b.name) : sort === 'age' ? a.ageSec - b.ageSec : sort === 'compat' ? compatRank[a.compat.verdict] - compatRank[b.compat.verdict] || b.players - a.players : b.players - a.players);
  $('#lbCount').textContent = lobbyRows.length ? rows.length + ' of ' + lobbyRows.length + ' games' : '';
  const body = $('#lbTable tbody'); body.replaceChildren();
  if (!rows.length) body.append(el('tr', {}, el('td', { colSpan: 6, className: 'tag', textContent: lobbyRows.length ? 'Nothing matches the filters.' : 'No games listed.' })));
  for (const l of rows) {
    const k = keyOf(l.host, l.port), p = pings[k];
    const pingCell = el('td', { className: 'n' });
    if (p) { pingCell.append(el('span', { className: 'ping ' + (p.ms === null ? 'bad' : p.ms < 60 ? 'good' : p.ms < 150 ? 'mid' : 'bad'), textContent: p.ms === null ? 'no answer' : p.ms + ' ms', title: p.summary })); }
    pingCell.append(' ', el('button', { className: 'sm ghost', textContent: p ? '↻' : 'Ping', title: 'Measure the connection time to this game (TCP probe, only when you press it)', onclick: async ev => { ev.target.disabled = true; const r = await attempt(() => api('/api/play/ping', { host: l.host, port: l.port })); if (r) pings[k] = { ms: r.tcp.result === 'timeout' || r.tcp.result === 'error' ? null : r.tcp.ms, summary: r.summary }; renderLobbies(); } }));
    const modTip = l.mods.map(m => m.name + (m.version ? ' ' + m.version : '')).join(', ');
    body.append(el('tr', {},
      el('td', {}, el('b', { textContent: (l.password ? '🔒 ' : '') + l.name }), l.easy ? el('span', { className: 'badge', textContent: 'Easy connect', title: l.tunnelKey ? 'Joinable without port forwarding' : 'Joinable without port forwarding with the host\'s invite code' }) : null, el('div', { className: 'tag', textContent: addr(l.host, l.port) })),
      el('td', { textContent: [l.map, l.mode, l.difficulty].filter(Boolean).join(' · ') || '-' }),
      el('td', { className: 'n', textContent: l.players + (l.max ? '/' + l.max : '') }),
      el('td', {}, el('span', { className: 'verdict ' + l.compat.verdict, textContent: verdictText(l.compat.verdict), title: l.compat.reasons.join(' ') + (modTip ? '\nMods: ' + modTip : '') }), el('div', { className: 'tag', textContent: l.mods.length + ' mods' })),
      pingCell,
      el('td', {}, el('button', { className: 'sm', textContent: Forge.t('play.rt.details', 'Details'), onclick: () => { showTab('join'); $('#joinIn').value = addr(l.host, l.port); show({ invite: { host: l.host, port: l.port, name: l.name, map: l.map, mode: l.mode, difficulty: l.difficulty, password: l.password, fromInvite: false, mods: l.mods, tunnel: l.tunnelKey ? { k: l.tunnelKey, e: [], l: '', r: true, listing: true } : null }, address: addr(l.host, l.port), command: 'open ' + addr(l.host, l.port), compat: l.compat, favourite: S.favourites.some(f => keyOf(f.host, f.port) === k) }); } }),
        ' ', el('button', { className: 'sm primary', textContent: Forge.t('play.rt.join', 'Join'), onclick: async () => { if (l.compat.verdict === 'bad' && !await ask('Your mods do not match this game\'s. You may be disconnected or desync.', { title: Forge.t('play.rt.join_anyway', 'Join anyway?'), confirmLabel: Forge.t('play.rt.join_anyway_label', 'Join anyway'), danger: true })) return;
          if (l.tunnelKey && T && T.settings.enabled) { showTab('join'); $('#joinIn').value = addr(l.host, l.port); show({ invite: { host: l.host, port: l.port, name: l.name, map: l.map, mode: l.mode, difficulty: l.difficulty, password: l.password, fromInvite: false, mods: l.mods, tunnel: { k: l.tunnelKey, e: [], l: '', r: true, listing: true } }, address: addr(l.host, l.port), command: 'open ' + addr(l.host, l.port), compat: l.compat, favourite: false }); await easyJoin(current); return; } const j = await joinNow(l.host, l.port, l.name); if (j) { showTab('join'); $('#joinIn').value = addr(l.host, l.port); await check($('#joinIn').value); showJoinOutcome(l.host, j); } } }))));
  }
}
$('#lbRefresh').addEventListener('click', refreshLobbies);
for (const id of ['#lbSearch', '#lbSort', '#lbCompat', '#lbFull', '#lbPw']) $(id).addEventListener('input', renderLobbies);

// ------------------------------------------------------------------ settings
let setBound = false;
function renderSettings(keepForm) {
  const s = S.settings, info = S.settingInfo;
  if (!keepForm || !setBound) {
    $('#sUrls').value = s.lobbyUrls.join('\n'); $('#sKey').value = ''; $('#sKey').placeholder = S.roomKeySet ? '(a key is stored; type to replace)' : '(none)'; $('#sKeyClear').checked = false;
    $('#sName').value = s.displayName; $('#sAuto').checked = s.autoPublish; $('#sHb').value = s.heartbeatSec; $('#sPing').value = s.pingTimeoutMs; $('#sHist').value = s.historySize; $('#sPort').value = s.defaultPort; $('#sIgn').value = s.ignoreMods.join(', ');
    setBound = true;
  }
  for (const [id, key] of [['sUrlsH', 'lobbyUrls'], ['sNameH', 'displayName'], ['sAutoH', 'autoPublish'], ['sHbH', 'heartbeatSec'], ['sPingH', 'pingTimeoutMs'], ['sHistH', 'historySize'], ['sPortH', 'defaultPort'], ['sIgnH', 'ignoreMods']]) $('#' + id).textContent = info[key];
}
$('#sSave').addEventListener('click', async () => {
  const changes = {
    lobbyUrls: $('#sUrls').value.split(/\s+/).map(x => x.trim()).filter(Boolean), displayName: $('#sName').value, autoPublish: $('#sAuto').checked,
    heartbeatSec: Number($('#sHb').value), pingTimeoutMs: Number($('#sPing').value), historySize: Number($('#sHist').value), defaultPort: Number($('#sPort').value),
    ignoreMods: $('#sIgn').value.split(/[\s,]+/).map(x => x.trim()).filter(Boolean),
  };
  if ($('#sKeyClear').checked) changes.roomKey = ''; else if ($('#sKey').value) changes.roomKey = $('#sKey').value;
  if (changes.autoPublish && changes.lobbyUrls.length && !S.settings.autoPublish && !await ask('Your game details and address will be sent to:\n\n' + changes.lobbyUrls.join('\n') + '\n\nevery ' + changes.heartbeatSec + ' seconds while the game says you host.', { title: 'Turn on auto-publish?', confirmLabel: 'Turn on' })) return;
  const r = await attempt(() => api('/api/play/settings', { changes, build }));
  if (r) { S = r; setBound = false; render(false); toast(Forge.t('ui.settings_saved', 'Settings saved.')); }
});
$('#sReset').addEventListener('click', async () => {
  if (!await ask(Forge.t('play.rt.reset_msg', 'History and favourites are kept.'), { title: Forge.t('play.rt.reset_title', 'Reset every Play setting and the host form?'), confirmLabel: Forge.t('history.rt.reset_defaults', 'Reset to defaults'), danger: true })) return;
  const r = await attempt(() => api('/api/play/settings', { reset: true, build }));
  if (r) { S = r; setBound = false; hostBound = false; render(false); toast(Forge.t('play.rt.defaults_restored', 'Defaults restored.')); }
});

// ------------------------------------------------------------------ Easy connect (UDP tunnel, no port forwarding)
const stateText = { starting: 'Starting', detecting: 'Checking your router…', signalling: 'Contacting the lobby…', punching: 'Connecting…', reconnecting: 'Reconnecting…', connected: 'Connected', failed: 'Failed', stopped: 'Stopped', ready: 'Running', error: 'Error' };
const routeText = r => (r === 'direct' ? 'Direct' : r === 'relay' ? 'Relayed (higher latency)' : '-');
const natLabel = v => ({ likely: 'Direct connection likely', unlikely: 'Direct connection unlikely', unknown: 'Direct connection cannot be predicted', unavailable: 'Not known (no STUN answer)', maybe: 'Direct connection uncertain' }[v] || v || '-');
const natClass = v => (v === 'likely' ? 'good' : v === 'unlikely' || v === 'unavailable' ? 'bad' : 'mid');
const stat = (label, value, cls) => el('div', {}, el('small', { textContent: label }), el('b', { className: cls || '', textContent: value }));
const rttText = ms => (ms === null || ms === undefined ? '-' : ms < 1 ? '< 1 ms' : Math.round(ms) + ' ms');
const rttClass = ms => (ms === null || ms === undefined ? '' : ms < 60 ? 'good' : ms < 150 ? 'mid' : 'bad');
const tunnelSum = d => Object.values(d || {}).reduce((a, b) => a + b, 0);
let joinedFor = 0;

function renderTunnel(keepForm) {
  if (!T) return;
  const en = T.settings.enabled, h = T.status.host, j = T.status.join;
  const hostLive = !!(h && h.active), joinLive = !!(j && j.active);
  const pill = $('#pTunnel');
  pill.textContent = !en ? 'Easy connect: off' : hostLive ? 'Easy connect: hosting' + (h.peers.length ? ' (' + h.peers.length + ')' : '') : joinLive ? 'Easy connect: ' + (stateText[j.state] || j.state).toLowerCase() : 'Easy connect: ready';
  pill.className = 'pill' + (en && (hostLive || joinLive) ? ' on' : '');
  renderTunnelHost(en, h, hostLive);
  renderTunnelJoin(j);
  renderTunnelSettings(keepForm);
  if (current && !$('#joinResult').classList.contains('hide')) { const on = en; $('#jrEasyGo').disabled = !on || (joinLive && j.state !== 'failed'); }
}
function renderTunnelHost(en, h, live) {
  $('#thOff').classList.toggle('hide', en);
  $('#thStart').disabled = !en || live; $('#thStop').disabled = !live; $('#thInvite').disabled = !(live && h.state === 'ready'); $('#thTest').disabled = !en || live;
  const st = $('#thStats');
  if (!h || (!live && h.state === 'stopped' && !h.error)) { st.replaceChildren(); $('#thVerdict').textContent = ''; $('#thMsg').replaceChildren(); $('#thPeers tbody').replaceChildren(el('tr', {}, el('td', { colSpan: 6, className: 'tag', textContent: 'Nobody is connected.' }))); return; }
  const sig = h.signal, lobbyText = sig.ok ? 'Connected' : S && S.settings.lobbyUrls.length ? 'Not reachable' : 'None (manual codes)';
  st.replaceChildren(
    stat('State', stateText[h.state] || h.state, h.state === 'ready' ? 'good' : h.state === 'error' ? 'bad' : 'mid'),
    stat('Direct connection', natLabel(h.nat && h.nat.verdict), natClass(h.nat && h.nat.verdict)),
    stat('Lobby set-up', lobbyText, sig.ok ? 'good' : 'mid'),
    stat('Relay', sig.relayAdvertised ? (sig.relayReady ? 'Ready' : 'Offered') : 'Not available', sig.relayAdvertised ? 'good' : ''),
    stat('Friends', h.peers.length + ' / ' + h.maxPeers + (h.waiting ? ' (+' + h.waiting + ' connecting)' : '')),
    stat('Received / sent', fmtBytes(h.bytesIn) + ' / ' + fmtBytes(h.bytesOut)),
    stat('Game port', '127.0.0.1:' + h.gamePort),
    stat('Dropped packets', String(tunnelSum(h.dropped)), tunnelSum(h.dropped) ? 'mid' : ''));
  $('#thVerdict').textContent = (h.nat ? h.nat.text : '') + (sig.error && !sig.ok ? ' Lobby: ' + sig.error : '');
  $('#thMsg').replaceChildren(...(h.error ? [el('div', { className: 'note', textContent: h.error })] : []));
  const body = $('#thPeers tbody'); body.replaceChildren();
  if (!h.peers.length) body.append(el('tr', {}, el('td', { colSpan: 6, className: 'tag', textContent: live ? 'Nobody is connected yet. Send friends your invite code.' : 'Nobody is connected.' })));
  for (const p of h.peers) body.append(el('tr', {}, el('td', { textContent: p.id }), el('td', { textContent: routeText(p.via) }), el('td', { className: 'n ping ' + rttClass(p.rttMs), textContent: rttText(p.rttMs) }), el('td', { className: 'n', textContent: fmtBytes(p.bytesIn) }), el('td', { className: 'n', textContent: fmtBytes(p.bytesOut) }), el('td', { className: 'n', textContent: Math.round(p.idleMs / 1000) + ' s' })));
}
function renderTunnelJoin(j) {
  const card = $('#tunnelJoin');
  card.classList.toggle('hide', !j || (j.state === 'stopped'));
  if (!j || j.state === 'stopped') return;
  $('#tjStats').replaceChildren(
    stat('State', (stateText[j.state] || j.state) + (j.secondsLeft !== null && j.state === 'punching' && j.mode === 'lobby' ? ' (' + j.secondsLeft + ' s left)' : ''), j.state === 'connected' ? 'good' : j.state === 'failed' || j.state === 'error' ? 'bad' : 'mid'),
    stat('Route', routeText(j.route), j.route === 'direct' ? 'good' : j.route === 'relay' ? 'mid' : ''),
    stat('Latency', rttText(j.rttMs), rttClass(j.rttMs)),
    stat('Your router', natLabel(j.nat && j.nat.verdict), natClass(j.nat && j.nat.verdict)),
    stat('Received / sent', fmtBytes(j.bytesIn) + ' / ' + fmtBytes(j.bytesOut)),
    stat('Game connects to', '127.0.0.1:' + j.localPort),
    stat('Lobby set-up', j.signal.ok ? 'Connected' : 'None (manual codes)', j.signal.ok ? 'good' : 'mid'),
    stat('Relay', j.relayAvailable ? 'Available' : 'Not available'));
  $('#tjPred').textContent = (j.prediction ? j.prediction.text : '') + (j.portNote ? ' ' + j.portNote : '');
  $('#tjMsg').replaceChildren(...(j.error ? [el('div', { className: 'note', textContent: j.error })] : []));
  const manual = j.mode === 'manual' && j.reply && (j.state === 'punching' || j.state === 'reconnecting');
  $('#tjManual').classList.toggle('hide', !manual);
  if (manual && $('#tjReply').value !== j.reply) $('#tjReply').value = j.reply;
  $('#tjStop').textContent = j.state === 'failed' ? 'Close' : 'Disconnect';
  if (j.state === 'connected' && joinedFor !== j.startedAt) { joinedFor = j.startedAt; sendEasyJoin(j); }
}
async function sendEasyJoin(j) {
  const r = await attempt(() => api('/api/play/join', { host: '127.0.0.1', port: j.localPort, build, noHistory: true }));
  if (!r) return;
  toast(r.done && r.ok ? Forge.t('play.rt.connected_sent', 'Connected. Join command sent to the game.') : Forge.t('play.rt.connected_type', 'Connected. Type the console command shown below in the game.'), !(r.done && r.ok));
  showJoinOutcome('127.0.0.1', r, '#tjOut');
}
async function easyJoin(cur) {
  if (!cur || !cur.invite.tunnel) return;
  if (!T || !T.settings.enabled) { toast(Forge.t('play.rt.switch_easy_first', 'Switch Easy connect on in Settings first.'), true); showTab('settings'); return; }
  const t = cur.invite.tunnel;
  const known = S.settings.lobbyUrls.includes(t.l);
  let allowLobby = false;
  if (t.l && !known) allowLobby = await ask('This invite names a lobby server for setting up the connection:\n\n' + t.l + '\n\nIf you allow it, the tool sends it your public address and a short-lived random id (nothing else). If you decline, you connect without a lobby and get a reply code to send to the host.', { title: 'Use this lobby server?', confirmLabel: 'Use that lobby', cancelLabel: 'Connect without a lobby' });
  const body = { action: 'start', allowLobby, build };
  if (t.listing) body.key = t.k; else body.code = $('#joinIn').value;
  joinedFor = 0; $('#tjOut').replaceChildren();
  const r = await attempt(() => api('/api/play/tunnel/join', body));
  if (r) { T = r; renderTunnel(true); toast(Forge.t('play.rt.connecting_easy', 'Connecting through Easy connect…')); }
}
$('#jrEasyGo').addEventListener('click', () => easyJoin(current));
$('#tjStop').addEventListener('click', async () => { const r = await attempt(() => api('/api/play/tunnel/join', { action: 'stop' })); if (r) { T = r; renderTunnel(true); } });
$('#tjCopyReply').addEventListener('click', () => copy($('#tjReply').value, 'Reply code'));
$('#tjCopyAddr').addEventListener('click', () => T && T.status.join && copy('forgejoin 127.0.0.1:' + T.status.join.localPort, 'Console command'));

$('#thGoSettings').addEventListener('click', e => { e.preventDefault(); showTab('settings'); $('#tunnelSettings').scrollIntoView({ behavior: 'smooth' }); });
$('#thStart').addEventListener('click', async () => {
  const f = hostFields();
  $('#thStart').disabled = true;
  const r = await attempt(() => api('/api/play/tunnel/host', { action: 'start', gamePort: f.port }));
  if (r) { T = r; renderTunnel(true); toast(Forge.t('play.rt.easy_running', 'Easy connect is running. Copy the invite code for your friends.')); } else renderTunnel(true);
});
$('#thStop').addEventListener('click', async () => { const r = await attempt(() => api('/api/play/tunnel/host', { action: 'stop' })); if (r) { T = r; renderTunnel(true); toast(Forge.t('play.rt.easy_stopped', 'Easy connect stopped.')); } });
$('#thInvite').addEventListener('click', async () => {
  if (!(await saveHost())) return;
  const f = hostFields();
  const r = await attempt(() => api('/api/play/invite', { host: f.publicHost, port: f.port, map: f.map, mode: f.mode, difficulty: f.difficulty, password: f.password, includeMods: f.includeMods, build }));
  if (!r) return;
  $('#hCode').value = r.code; $('#hCode').dataset.text = r.text;
  $('#hCopyCode').disabled = $('#hCopyText').disabled = false;
  $('#hCodeInfo').textContent = r.length + ' characters · ' + r.address + (r.tunnel ? ' · includes Easy connect' : '');
  copy(r.code, 'Invite code');
});
$('#thAccept').addEventListener('click', async () => {
  const code = $('#thReply').value.trim();
  if (!code) return toast(Forge.t('play.rt.paste_reply', 'Paste the reply code your friend sent.'), true);
  const r = await attempt(() => api('/api/play/tunnel/reply', { code }));
  if (r) { T.status = r.status; $('#thReply').value = ''; renderTunnel(true); toast(Forge.t('play.rt.reply_accepted', 'Reply accepted. Connecting to your friend…')); }
});
async function runTest(out) {
  out.textContent = Forge.t('ui.checking', 'Checking') + '…';
  const r = await attempt(() => api('/api/play/tunnel/test', {}));
  if (!r) { out.textContent = ''; return; }
  out.textContent = natLabel(r.nat.verdict) + '. ' + r.nat.text;
  out.style.color = r.nat.verdict === 'likely' ? 'var(--green)' : r.nat.verdict === 'unlikely' || r.nat.verdict === 'unavailable' ? 'var(--red)' : 'var(--gold)';
}
$('#thTest').addEventListener('click', () => runTest($('#thVerdict')));
$('#tTest').addEventListener('click', () => runTest($('#tTestOut')));

let tunBound = false;
const tunFields = [['tEnabledH', 'enabled'], ['tStunH', 'stunServers'], ['tGameH', 'gamePort'], ['tLocalH', 'localPort'], ['tMaxH', 'maxPeers'], ['tRelayH', 'relayAllowed'], ['tKeepH', 'keepaliveMs'], ['tPunchH', 'punchTimeoutMs'], ['tPeerH', 'peerTimeoutMs'], ['tStunTH', 'stunTimeoutMs'], ['tPpsH', 'maxPps'], ['tLocalAddrH', 'shareLocalAddresses'], ['tPubKeyH', 'publishKey']];
function renderTunnelSettings(keepForm) {
  const s = T.settings;
  $('#tsDisc').textContent = T.disclosure;
  for (const [id, key] of tunFields) $('#' + id).textContent = T.info[key];
  if (keepForm && tunBound) return;
  $('#tEnabled').checked = s.enabled; $('#tStun').value = s.stunServers.join('\n'); $('#tGame').value = s.gamePort; $('#tLocal').value = s.localPort; $('#tMax').value = s.maxPeers; $('#tRelay').checked = s.relayAllowed;
  $('#tKeep').value = s.keepaliveMs; $('#tPunch').value = s.punchTimeoutMs; $('#tPeer').value = s.peerTimeoutMs; $('#tStunT').value = s.stunTimeoutMs; $('#tPps').value = s.maxPps; $('#tLocalAddr').checked = s.shareLocalAddresses; $('#tPubKey').checked = s.publishKey;
  tunBound = true;
}
$('#tSave').addEventListener('click', async () => {
  const changes = {
    enabled: $('#tEnabled').checked, stunServers: $('#tStun').value.split(/\s+/).map(x => x.trim()).filter(Boolean), gamePort: Number($('#tGame').value), localPort: Number($('#tLocal').value), maxPeers: Number($('#tMax').value), relayAllowed: $('#tRelay').checked,
    keepaliveMs: Number($('#tKeep').value), punchTimeoutMs: Number($('#tPunch').value), peerTimeoutMs: Number($('#tPeer').value), stunTimeoutMs: Number($('#tStunT').value), maxPps: Number($('#tPps').value), shareLocalAddresses: $('#tLocalAddr').checked, publishKey: $('#tPubKey').checked,
  };
  const turningOn = changes.enabled && !T.settings.enabled;
  if (turningOn && !await ask(T.disclosure, { title: Forge.t('play.rt.easy_on_title', 'Switch Easy connect on?'), confirmLabel: Forge.t('devtools.rt.switch_on', 'Switch on') })) return;
  if (changes.publishKey && !T.settings.publishKey && !await ask('Anyone who sees your lobby listing will be able to connect through the tunnel without your invite code.', { title: 'Turn this on?', confirmLabel: 'Turn on', danger: true })) return;
  const r = await attempt(() => api('/api/play/tunnel/settings', { changes, ack: turningOn }));
  if (r) { T = r; tunBound = false; renderTunnel(false); toast(Forge.t('play.rt.easy_saved', 'Easy connect settings saved.')); }
});
$('#tReset').addEventListener('click', async () => {
  if (!await ask(Forge.t('play.rt.easy_reset_msg', 'This also switches Easy connect off and stops running sessions.'), { title: Forge.t('play.rt.easy_reset_title', 'Reset every Easy connect setting?'), confirmLabel: Forge.t('history.rt.reset_defaults', 'Reset to defaults'), danger: true })) return;
  const r = await attempt(() => api('/api/play/tunnel/settings', { reset: true }));
  if (r) { T = r; tunBound = false; renderTunnel(false); toast(Forge.t('play.rt.defaults_restored', 'Defaults restored.')); }
});
// live status while a session is open
setInterval(async () => {
  if (document.hidden || !T) return;
  const h = T.status.host, j = T.status.join;
  if (!((h && h.active) || (j && j.active))) return;
  try { T = await api('/api/play/tunnel'); renderTunnel(true); } catch { /* server stopped */ }
}, 1000);

// ------------------------------------------------------------------ start
attempt(() => load(false)).then(() => {
  // refresh game / bridge / mp.json state every few seconds while the page is visible, without touching typed fields
  setInterval(async () => { if (document.hidden) return; try { S = await api('/api/play?build=' + build); setPill('#pGame', S.game.running ? Forge.t('dashboard.rt.game_running', 'Game: running') : Forge.t('dashboard.rt.game_not_running', 'Game: not running'), S.game.running ? 'ok' : 'bad'); setPill('#pBridge', S.game.bridge ? Forge.t('dashboard.rt.bridge_on', 'Bridge: on') : Forge.t('dashboard.rt.bridge_off', 'Bridge: off'), S.game.bridge ? 'ok' : 'bad'); const mp = S.mp; setPill('#pMode', !mp.present ? Forge.t('play.rt.mode_nodata', 'In-game state: no data') : mp.error ? Forge.t('play.rt.mode_unreadable', 'In-game state: unreadable') : !mp.fresh ? Forge.t('play.rt.mode_stale', 'In-game state: stale') : Forge.t('play.rt.mode_ingame', 'In-game: {mode}', { mode: mp.mode }), mp.present && mp.fresh && mp.mode !== 'none' ? 'ok' : ''); if (tab === 'host') renderHost(true); } catch { /* server stopped */ } }, 4000);
});
whenForge(f => {
  for (const [id, label] of [['join', 'Join'], ['host', 'Host'], ['lobbies', 'Lobbies'], ['settings', 'Settings']]) f.registerCommand({ id: 'play-' + id, title: 'Play: ' + label + ' tab', group: 'Play', run: () => { showTab(id); } });
  f.registerShortcut({ keys: ['Arrow keys'], label: 'Move between the tabs (tab bar focused)', group: 'Play' });
  renderLists && S && renderLists();
});
