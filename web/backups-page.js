'use strict';
const $ = s => document.querySelector(s);
function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3000); }
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || res.statusText);
  return out;
}
const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
let st = null;
function ask(text, okLabel) {
  return new Promise(res => {
    const d = $('#ask');
    d.replaceChildren();
    const p = document.createElement('p'); p.textContent = text;
    const row = document.createElement('div'); row.className = 'row2';
    const ok = document.createElement('button'); ok.textContent = okLabel; ok.onclick = () => { d.close(); res(true); };
    const no = document.createElement('button'); no.textContent = 'Cancel'; no.onclick = () => { d.close(); res(false); };
    row.append(ok, no); d.append(p, row); d.showModal();
  });
}
function render() {
  const s = st, c = s.config;
  $('#enabled').checked = c.enabled; $('#keep').value = c.keep;
  $('#b32').checked = c.builds.includes('32'); $('#b64').checked = c.builds.includes('64');
  $('#folder').textContent = s.folder;
  const pill = $('#status');
  pill.textContent = s.gameRunning ? 'Game: running (restore is locked)' : 'Game: not running'; pill.className = 'pill ' + (s.gameRunning ? 'bad' : 'ok');
  $('#info').textContent = s.saveExists ? '' : 'No DunDefHeroes.dun found for this build.';
  const tb = $('#rows'); tb.replaceChildren();
  if (!s.backups.length) { const tr = tb.insertRow(); const td = tr.insertCell(); td.colSpan = 5; td.textContent = 'No backups yet.'; td.className = 'note'; }
  for (const b of s.backups) {
    const tr = tb.insertRow();
    tr.insertCell().textContent = new Date(b.time).toLocaleString();
    const k = tr.insertCell(); const tag = document.createElement('span'); tag.className = 'tag ' + b.label; tag.textContent = b.label; k.append(tag);
    tr.insertCell().textContent = b.files.length;
    tr.insertCell().textContent = kb(b.bytes);
    const a = tr.insertCell(); a.className = 'act';
    const r = document.createElement('button'); r.textContent = 'Restore'; r.disabled = s.gameRunning;
    r.onclick = async () => { if (await ask('Replace the current ' + $('#build').value + '-bit save with the backup from ' + new Date(b.time).toLocaleString() + '? The current save is backed up first.', 'Restore')) act('/api/savebackup/restore', { build: $('#build').value, id: b.id }, 'Restored.'); };
    const d = document.createElement('button'); d.textContent = 'Delete';
    d.onclick = async () => { if (await ask('Delete this backup permanently?', 'Delete')) act('/api/savebackup/delete', { build: $('#build').value, id: b.id }, 'Deleted.'); };
    a.append(r, ' ', d);
  }
}
async function load() { try { st = await api('/api/savebackup/state?build=' + $('#build').value); render(); } catch (e) { toast(e.message, true); } }
async function act(url, body, ok) { try { const r = await api(url, body); toast(r.skipped || ok); } catch (e) { toast(e.message, true); } load(); }
$('#build').onchange = load;
$('#now').onclick = () => act('/api/savebackup/now', { build: $('#build').value }, 'Backup made.');
$('#saveCfg').onclick = () => act('/api/savebackup/config', { build: $('#build').value, enabled: $('#enabled').checked, keep: +$('#keep').value, builds: ['32', '64'].filter(b => $('#b' + b).checked) }, 'Settings saved.');
load(); setInterval(load, 5000);
