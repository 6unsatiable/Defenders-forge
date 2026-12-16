'use strict';
// Live dashboard page. Polls /api/dashboard twice a second; the controls post one whitelisted command each to /api/dashboard/command.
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
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
const fmt = n => (n === undefined || n === null || Number.isNaN(n)) ? '-' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : Math.abs(n) >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n * 10) / 10);

let build = '32', last = null, busy = false;
const hist = { dps: [], fps: [] };
let lists = null;

function fillLists(l) {
  if (lists) return;
  lists = l;
  const opts = (sel, arr) => $(sel).replaceChildren(...arr.map(x => el('option', { value: x, textContent: x })));
  opts('#spEnemy', l.enemies); opts('#gRar', l.rarities); opts('#gKind', l.kinds); opts('#bossEv', l.bossEvents);
  $('#gRar').value = 'rare';
}

function spark(canvas, values, color) {
  const c = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  if (values.length < 2) return;
  const max = Math.max(1, ...values) * 1.1;
  c.strokeStyle = color; c.lineWidth = 2; c.beginPath();
  values.forEach((v, i) => { const x = i / (values.length - 1) * (w - 4) + 2, y = h - 3 - (v / max) * (h - 8); i ? c.lineTo(x, y) : c.moveTo(x, y); });
  c.stroke();
  c.lineTo(w - 2, h); c.lineTo(2, h); c.closePath(); c.globalAlpha = .12; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
}
const pct = (a, b) => b > 0 ? Math.max(0, Math.min(100, a / b * 100)) : 0;
function setPill(id, text, cls) { const p = $(id); p.textContent = text; p.className = 'pill ' + (cls || ''); }

function render(s) {
  fillLists(s.lists);
  setPill('#pGame', s.gameRunning ? 'Game: running' : 'Game: not running', s.gameRunning ? 'ok' : 'bad');
  setPill('#pBridge', s.bridge ? 'Bridge: on' : 'Bridge: off', s.bridge ? 'ok' : 'bad');
  setPill('#pLive', s.fresh ? 'Live data: updating' : s.live ? 'Live data: stale' : 'Live data: none', s.fresh ? 'ok' : 'bad');
  $('#status').textContent = s.fresh ? 'Live' : 'Waiting';
  $('#status').className = 'pill' + (s.fresh ? ' live' : '');
  $('#age').textContent = s.ageMs != null ? `last update ${(s.ageMs / 1000).toFixed(1)} s ago` : '';
  const notes = [];
  if (!s.loaderInstalled) notes.push('The ' + s.build + '-bit mod loader is not installed. Use Mods > loader setup, or Play with Live Editing.');
  else if (!s.modInstalled) notes.push('The dashboard mod (dashboard.lua) is not in the ' + s.build + '-bit mods folder. Copy it from Mods > Sync or install the package.');
  else if (!s.bridge) notes.push('The test bridge is off. Close the game, open Dev tools > Lua console, switch the bridge on (it sets Bridge=1 in forge.ini), start the game again. Switch it off again when you are done.');
  else if (!s.gameRunning) notes.push('Start the game (Play with Live Editing). The dashboard fills in by itself; the game window must be in the foreground, it only answers while it is.');
  else if (!s.fresh) notes.push('Waiting for numbers. The game only answers while its window is in front. Bridge scripts also need the mods to be loaded (check the log in Dev tools).');
  $('#notes').replaceChildren(...notes.map(n => el('div', { className: 'note', textContent: n })));
  const d = s.live;
  if (!d) return;
  const hero = d.hero || {};
  $('#wave').textContent = d.wave ? `${d.wave}${d.finalWave && !d.infinite ? ' / ' + d.finalWave : ''}` : '-';
  $('#waveBar').style.width = pct(d.wave - (d.combat ? 0 : 1), d.finalWave) + '%';
  $('#waveSub').textContent = (d.combat ? 'Combat phase' : 'Build phase') + (d.map ? ' · ' + d.map : '') + (d.infinite ? ' · survival' : '');
  $('#hp').textContent = d.inLevel ? `${fmt(hero.hp)} / ${fmt(hero.hpMax)}` : '-';
  const hpp = pct(hero.hp, hero.hpMax);
  $('#hpBar').style.width = hpp + '%';
  $('#hpG').className = 'gauge hp' + (hpp < 60 && hpp >= 30 ? ' mid' : '');
  $('#hero').textContent = hero.name ? `${hero.name}, level ${hero.level}, ${fmt(hero.xp)} xp` : '';
  $('#mana').textContent = d.inLevel ? `${fmt(hero.mana)} / ${fmt(hero.manaMax)}` : '-';
  $('#manaBar').style.width = pct(hero.mana, hero.manaMax) + '%';
  $('#manaSub').textContent = hero.speed ? `Run speed ${fmt(hero.speed)}` : '';
  $('#enemies').textContent = fmt(d.enemies);
  $('#enemySub').textContent = `health x${(d.enemyHealthMult ?? 1).toFixed(2)} · damage x${(d.enemyDamageMult ?? 1).toFixed(2)}`;
  $('#kills').textContent = fmt(d.kills || d.killsSeen);
  $('#killSub').textContent = `${d.killsPerMin} per minute · score ${fmt(d.score)}`;
  $('#dps').textContent = fmt(d.dps);
  $('#fps').textContent = fmt(d.fps);
  $('#bank').textContent = fmt(d.bank);
  $('#bankSub').textContent = `${d.box} item(s) in the item box`;
  if (s.fresh) {
    for (const [k, v] of [['dps', d.dps], ['fps', d.fps]]) { hist[k].push(v || 0); if (hist[k].length > 90) hist[k].shift(); }
  }
  spark($('#dpsC'), hist.dps, '#e8b455'); spark($('#fpsC'), hist.fps, '#6fd58a');
  $('#mods').replaceChildren(...(d.modifiers && d.modifiers.length ? d.modifiers.map(m => el('span', { textContent: m })) : [el('em', { textContent: 'none' })]));
  // sync the switches with the game unless the user is changing them
  for (const [id, v] of [['god', d.god], ['chaos', d.chaos], ['boss', d.boss]]) { const c = $('#' + id); if (document.activeElement !== c && !c.dataset.busy) c.checked = !!v; }
}

const markIdle = () => { for (const b of document.querySelectorAll('.big')) b.classList.toggle('idle', b.textContent.trim() === '-'); };
markIdle();
async function poll() {
  if (busy) return;
  busy = true;
  try { last = await api('/api/dashboard?build=' + build); render(last); markIdle(); }
  catch (e) { setPill('#pLive', 'Tool: ' + e.message, 'bad'); }
  finally { busy = false; }
}

function log(text, bad) {
  const box = $('#log');
  box.prepend(el('div', { className: bad ? 'bad' : '', textContent: new Date().toLocaleTimeString() + '  ' + text }));
  while (box.children.length > 40) box.lastChild.remove();
}
async function send(cmd, value, label) {
  if (!$('#allow').checked) return toast('Tick "Allow controls" first.', true);
  try {
    const r = await api('/api/dashboard/command', { build, cmd, value });
    if (!r.done) { log(`${label || cmd}: ${r.hint}`, true); toast(r.hint, true); }
    else { log(`${label || cmd}: ${r.result.split('\n').pop()}`, !r.ok); if (!r.ok) toast(r.result, true); }
  } catch (e) { log(`${label || cmd}: ${e.message}`, true); toast(e.message, true); }
  poll();
}

$('#build').onchange = e => { build = e.target.value; hist.dps.length = hist.fps.length = 0; loadBuilds(); poll(); };
$('#allow').onchange = e => $('#ctlWrap').classList.toggle('locked', !e.target.checked);
document.querySelectorAll('button[data-cmd]').forEach(b => b.onclick = () => send(b.dataset.cmd, undefined, b.textContent));
for (const id of ['god', 'chaos', 'boss']) {
  $('#' + id).onchange = async e => { const c = e.target; c.dataset.busy = '1'; await send(id, c.checked, id); delete c.dataset.busy; };
}
$('#manaSet').onclick = () => send('mana_set', +$('#manaN').value, 'Set max mana');
$('#spawn').onclick = () => send('spawn', { enemy: $('#spEnemy').value, count: +$('#spCount').value }, 'Spawn');
$('#bossNow').onclick = () => send('boss_now', $('#bossEv').value, 'Boss event');
$('#give').onclick = () => send('give', { rarity: $('#gRar').value, kind: $('#gKind').value, count: +$('#gCount').value }, 'Give');
for (const [id, cmd] of [['speed', 'speed'], ['eh', 'enemy_health'], ['ed', 'enemy_damage']]) {
  const r = $('#' + id), v = $('#' + id + 'V');
  r.oninput = () => v.textContent = 'x' + r.value;
  r.onchange = () => send(cmd, +r.value, cmd);   // sent when the slider is released
}

async function loadBuilds() {
  try {
    const s = await api('/api/buildsync/state?build=' + build);
    const box = $('#builds');
    box.replaceChildren(...(s.builds.length ? s.builds.map(b => el('div', {}, el('b', { textContent: b.name }), el('span', { className: 'tag', textContent: `${b.items} item(s)${b.hasHero ? ', hero stats' : ''}` }),
      el('button', { textContent: 'Apply', title: 'Adds the items to your item box and sets the hero stats', onclick: () => send('build_apply', b.slug, 'build ' + b.name) }))) : [el('em', { className: 'tag', textContent: 'No saved builds yet (Builds page).' })]));
    $('#buildNote').textContent = s.gameFile ? `sent ${new Date(s.gameFile.modified).toLocaleTimeString()}` : 'not sent yet';
  } catch (e) { $('#builds').textContent = e.message; }
}
$('#sendBuilds').onclick = async () => {
  try { const r = await api('/api/buildsync/send', { build }); toast('Sent ' + (r.sent[0].builds ?? 0) + ' build(s) to the ' + build + '-bit game folder.'); loadBuilds(); }
  catch (e) { toast(e.message, true); }
};

loadBuilds();
poll();
setInterval(poll, 500);
whenForge(f => {
  f.registerCommand({ id: 'db-allow', title: 'Dashboard: allow or lock the controls', group: 'Dashboard', run: () => $('#allow').click() });
});
