'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const STAT_NAMES = { HeroHealthModifier: 'Hero Health', HeroSpeedModifier: 'Hero Speed', HeroDamageModifier: 'Hero Damage', HeroCastingModifier: 'Casting Rate',
  HeroAbilityOneModifier: 'Ability 1', HeroAbilityTwoModifier: 'Ability 2', HeroDefenseHealthModifier: 'Defense Health', HeroDefenseAttackRateModifier: 'Defense Attack Rate',
  HeroDefenseDamageModifier: 'Defense Damage', HeroDefenseAreaOfEffectModifier: 'Defense Area' };
const nice = n => STAT_NAMES[n] || n.replace(/([a-z])([A-Z])/g, '$1 $2');
const show = v => v === undefined ? '—' : Array.isArray(v) ? '[' + v.map(x => typeof x === 'number' ? +x.toFixed(3) : JSON.stringify(x)).join(', ') + ']' : typeof v === 'number' ? String(+v.toFixed(4)) : String(v);

let st = null;                       // /api/buildlib/state
let tab = 'overview', sel = null;    // sel: {type:'hero'|'item'|'lib', id}
let imp = { text: '', mode: 'hero', slot: 0, lib: null, keepName: false, keepGear: false, override: false, report: null, key: '' };
let cmp = { a: '', b: '', result: null };
let hl = { data: null, fix: null };

// Toasts, dialogs and empty states come from the shared design system (ui.js, loaded by nav.js); plain fallbacks keep the page usable without it.
function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, bad ? 'bad' : 'ok');
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 7000 : 3500);
}
function ask(message, title, label, danger) {
  if (window.Forge && Forge.confirm) return Forge.confirm({ title: title || 'Are you sure?', message, confirmLabel: label || 'Continue', danger: !!danger });
  return Promise.resolve(confirm(message));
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
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { data });
  return data;
}
const run = async (fn) => { try { return await fn(); } catch (e) { toast(e.message, true); return null; } };
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied.`); }
  catch { const ta = el('textarea', { value: text }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(`${what} copied.`); }
}
function download(name, text) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name.replace(/[^\w.-]+/g, '_') + '.json' });
  document.body.append(a); a.click(); a.remove();
}
const btn = (text, onclick, cls = '', title = '') => el('button', { textContent: text, onclick, className: cls, title });
const writeOff = () => !!st?.running || !st?.save;

// ---- loading
async function load() {
  st = await api('/api/buildlib/state');
  const s = st.save;
  $('#file').textContent = s ? s.file : (st.saveError || 'No save file');
  const p = $('#status');
  p.textContent = st.running ? 'Game running: save writes are off' : s ? `${s.heroes.length} hero${s.heroes.length === 1 ? '' : 'es'}, ${st.library.length} saved build${st.library.length === 1 ? '' : 's'}` : 'No save yet';
  p.className = 'pill' + (st.running ? ' dirty' : '');
  $('#undo').disabled = !s?.backups || st.running;
  if (!sel || (sel.type === 'lib' && !st.library.some(l => l.id === sel.id)) || (sel.type === 'hero' && !s?.heroes[sel.id])) sel = s?.heroes.length ? { type: 'hero', id: 0 } : null;
  renderList(); render();
}

// ---- left list
function itemRow(it, onclick, on) {
  return el('div', { className: 'row' + (on ? ' sel' : ''), onclick }, el('div', { className: 't' }, el('div', { textContent: it.name }),
    el('small', { textContent: `${it.type ? it.type.replace('EQT_', '').toLowerCase() + ' · ' : ''}level ${it.level}/${it.maxLevel}${it.known === false ? ' · unknown to the game' : ''}` })));
}
function renderList() {
  const s = st.save, nodes = [];
  const isSel = (t, id) => sel && sel.type === t && sel.id === id;
  nodes.push(el('div', { className: 'group', textContent: 'Heroes in your save' }));
  if (!s) nodes.push(el('div', { className: 'note', textContent: st.saveError || 'No hero save found yet. Play until the game saves once, then press Reload.' }));
  for (const h of s?.heroes || []) {
    nodes.push(el('div', { className: 'row' + (isSel('hero', h.id) ? ' sel' : ''), onclick: () => pick('hero', h.id) },
      el('div', { className: 't' }, el('div', { textContent: h.name }), el('small', { textContent: `Level ${h.level} ${h.template.split('.').pop().replace('HeroTemplate', '')} · ${h.gear.length} worn` }))));
  }
  if (s?.box.length) {
    nodes.push(el('div', { className: 'group', textContent: 'Item box' }));
    for (const it of s.box) nodes.push(itemRow(it, () => pick('item', it.id), isSel('item', it.id)));
  }
  const q = $('#filter').value.trim().toLowerCase();
  const libs = st.library.filter(l => !q || l.name.toLowerCase().includes(q) || l.tags.some(t => t.includes(q)));
  nodes.push(el('div', { className: 'group', textContent: `Library (${libs.length}${q ? ' of ' + st.library.length : ''})` }));
  if (!libs.length) nodes.push(el('div', { className: 'note', textContent: st.library.length ? 'Nothing matches.' : 'Empty. Pick a hero or item and press "Save to library", or paste a code on the Import tab.' }));
  for (const l of libs) {
    nodes.push(el('div', { className: 'row' + (isSel('lib', l.id) ? ' sel' : ''), onclick: () => pick('lib', l.id) },
      el('div', { className: 't' }, el('div', { textContent: l.name }),
        el('small', { textContent: `${l.kind === 'hero' ? 'Hero' + (l.level ? ' lv ' + l.level : '') + ' · ' + l.items + ' items' : 'Item'} ` }), el('span', {}, l.tags.map(t => el('span', { className: 'tag', textContent: t }))))));
  }
  $('#list').replaceChildren(...nodes);
}
function pick(type, id) { sel = { type, id }; tab = 'overview'; imp.lib = type === 'lib' ? id : imp.lib; renderList(); render(); if (window.matchMedia && matchMedia('(max-width: 820px)').matches) document.querySelector('#editor').scrollIntoView({ behavior: 'smooth', block: 'start' }); }

// ---- tabs
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const p = $('#panel');
  if (tab === 'overview') p.replaceChildren(...overview());
  else if (tab === 'import') p.replaceChildren(...importTab());
  else if (tab === 'compare') p.replaceChildren(...compareTab());
  else p.replaceChildren(...healthTab());
}

// ---- overview
function heroCard(h) {
  return [
    el('h3', { textContent: `${h.name} · level ${h.level}` }),
    el('div', { className: 'note', textContent: h.template }),
    el('div', { className: 'card' }, el('h4', { textContent: 'Stat points' }),
      el('div', { className: 'kv' }, Object.entries(h.stats).map(([k, v]) => el('div', {}, el('span', { textContent: nice(k) }), el('b', { textContent: v }))),
        el('div', {}, el('span', { textContent: 'Mana' }), el('b', { textContent: h.mana })), el('div', {}, el('span', { textContent: 'Costume' }), el('b', { textContent: h.costume + 1 })))),
    el('div', { className: 'card' }, el('h4', { textContent: `Worn gear and pets (${h.gear.length})` }),
      h.gear.length ? el('div', { className: 'gear' }, h.gear.map(g => el('div', {}, el('span', { textContent: g.name }),
        el('small', { className: g.known === false ? 'bad' : '', textContent: `${g.type ? g.type.replace('EQT_', '').toLowerCase() + ' · ' : ''}${g.level}/${g.maxLevel}${g.known === false ? ' · unknown item' : ''}` }))))
        : el('div', { className: 'note', textContent: 'Nothing worn in the save.' })),
  ];
}
function overview() {
  if (!sel) return [!st?.save ? emptyState({ icon: 'shield', title: 'No hero save yet', text: 'Play until the game saves once (finish a map or quit to the menu), then press Reload. Saved builds in your library and the Import tab still work for sharing codes.', actions: [{ label: 'Reload', primary: true, onClick: () => $('#reload').click() }] }) : emptyState({ icon: 'gem', title: 'Pick a hero, an item or a saved build', text: 'Choose one on the left to see its gear, copy a share code or save it to your library.' })];
  const out = [];
  let ref = null, name = '';
  if (sel.type === 'hero') { const h = st.save.heroes[sel.id]; out.push(...heroCard(h)); ref = `hero=${sel.id}`; name = h.name; }
  else if (sel.type === 'item') {
    const it = st.save.box.find(i => i.id === sel.id);
    if (!it) return [el('div', { className: 'empty', textContent: 'That item is gone. Reload.' })];
    out.push(el('h3', { textContent: it.name }), el('div', { className: 'note', textContent: it.template }),
      el('div', { className: 'card' }, `Level ${it.level} of ${it.maxLevel}, quality ${it.quality}.`));
    ref = `item=${sel.id}`; name = it.name;
  } else return libOverview(sel.id);
  out.push(exportButtons(ref, name));
  out.push(saveToLib(ref.startsWith('hero') ? { hero: sel.id } : { item: sel.id }, name));
  return out;
}
function exportButtons(ref, name) {
  return el('div', { className: 'card' }, el('h4', { textContent: 'Share' }),
    el('div', { className: 'note', textContent: 'A build holds the stats and gear but no ids, paths or Steam data. The code is a short text you can paste anywhere.' }),
    el('div', { className: 'btns' },
      btn('Copy share code', () => run(async () => { const r = await api('/api/buildlib/export?' + ref); await copy(r.code, 'Code'); }), 'primary'),
      btn('Download JSON', () => run(async () => { const r = await api('/api/buildlib/export?' + ref); download(name, JSON.stringify(r.build, null, 1)); })),
      btn('Show code', () => run(async () => { const r = await api('/api/buildlib/export?' + ref); box.value = r.code; box.hidden = false; box.select(); }))),
    (box = el('textarea', { className: 'code', readOnly: true, hidden: true, ariaLabel: 'Share code' })));
}
let box;
function saveToLib(src, name) {
  const n = el('input', { type: 'text', value: name, maxLength: 60 }), tg = el('input', { type: 'text', placeholder: 'tank, boss, nightmare' }), no = el('textarea', { placeholder: 'Notes (optional)' });
  return el('div', { className: 'card' }, el('h4', { textContent: 'Library' }),
    el('div', { className: 'form' }, el('label', { textContent: 'Name' }), n, el('label', { textContent: 'Tags' }), tg, el('label', { textContent: 'Notes' }), no),
    el('div', { className: 'btns' }, btn('Save to library', () => run(async () => {
      const r = await api('/api/buildlib/save', { ...src, name: n.value, tags: tg.value, notes: no.value });
      toast('Saved to the library.'); await load(); pick('lib', r.id);
    }), 'primary')));
}
function libOverview(id) {
  const meta = st.library.find(l => l.id === id);
  const wrap = el('div', {}, el('div', { className: 'note', textContent: 'Loading…' }));
  api('/api/buildlib/lib?id=' + encodeURIComponent(id)).then(e => {
    const b = e.build;
    const n = el('input', { type: 'text', value: e.name, maxLength: 60 }), tg = el('input', { type: 'text', value: e.tags.join(', ') }), no = el('textarea', { value: e.notes || '' });
    const list = [el('h3', { textContent: e.name }),
      el('div', { className: 'note', textContent: `${b.kind === 'hero' ? 'Hero build' : 'Item'} · saved ${new Date(e.created).toLocaleString()}` })];
    if (b.hero) list.push(el('div', { className: 'card' }, el('h4', { textContent: 'Hero' }), el('div', { className: 'kv' },
      ['HeroName', 'HeroLevel', 'HeroTemplate'].map(k => el('div', {}, el('span', { textContent: nice(k) }), el('b', { textContent: String(b.hero[k]).split('.').pop() }))),
      Object.keys(STAT_NAMES).filter(k => b.hero[k]).map(k => el('div', {}, el('span', { textContent: nice(k) }), el('b', { textContent: b.hero[k] }))))));
    list.push(el('div', { className: 'card' }, el('h4', { textContent: `Items (${b.items.length})` }), el('div', { className: 'gear' }, b.items.map(i =>
      el('div', {}, el('span', { textContent: (i.UserEquipmentName || '').trim() || i.EquipmentTemplate.split('.').pop() }), el('small', { textContent: `${i.Level || 1}/${i.MaxEquipmentLevel || 1}` }))))));
    list.push(el('div', { className: 'card' }, el('h4', { textContent: 'Details' }),
      el('div', { className: 'form' }, el('label', { textContent: 'Name' }), n, el('label', { textContent: 'Tags' }), tg, el('label', { textContent: 'Notes' }), no),
      el('div', { className: 'btns' },
        btn('Save changes', () => run(async () => { await api('/api/buildlib/edit', { id, name: n.value, tags: tg.value, notes: no.value }); toast('Saved.'); await load(); }), 'primary'),
        btn('Duplicate', () => run(async () => { const r = await api('/api/buildlib/duplicate', { id }); toast('Duplicated.'); await load(); pick('lib', r.id); })),
        btn('Delete', async () => { if (await ask(`Remove "${e.name}" from the library? It is moved to builds/deleted, not erased.`, 'Remove this build?', 'Remove', true)) run(async () => { await api('/api/buildlib/delete', { id }); toast('Removed.'); sel = null; await load(); }); }))));
    list.push(exportButtons('lib=' + encodeURIComponent(id), e.name));
    list.push(el('div', { className: 'btns' },
      btn(b.kind === 'hero' ? 'Apply to a hero slot…' : 'Add to item box…', () => { imp.lib = id; imp.text = ''; imp.mode = b.kind === 'hero' ? 'hero' : 'items'; imp.report = null; tab = 'import'; render(); }, 'primary'),
      btn('Compare with…', () => { cmp.a = 'lib:' + id; cmp.result = null; tab = 'compare'; render(); })));
    wrap.replaceChildren(...list);
  }).catch(err => wrap.replaceChildren(el('div', { className: 'note bad', textContent: err.message })));
  return [wrap];
}

// ---- import
function reportView(r) {
  const out = [];
  const total = r.changes.length;
  out.push(el('div', { className: r.canWrite ? 'okbox' : 'errbox' }, el('b', { textContent: r.dryRun ? 'Preview (nothing written yet)' : 'Done' }), ' ',
    r.canWrite || r.overridable ? `${r.build.kind === 'hero' ? 'Hero build' : 'Item'} "${r.build.name}", ${total} change${total === 1 ? '' : 's'}.` : 'This cannot be written.'));
  if (r.blocking.length) out.push(el('div', { className: 'errbox' }, el('b', { textContent: r.overridable ? 'The game may undo this (you can choose to write it anyway):' : 'Refused:' }), el('ul', {}, r.blocking.map(b => el('li', { textContent: b.message })))));
  if (r.adjustments.length) out.push(el('div', { className: 'warnbox' }, el('b', { textContent: 'Values the game would not accept were changed:' }), el('ul', {}, r.adjustments.map(a => el('li', { textContent: `${a.where} · ${a.field}: ${a.message}` })))));
  if (r.warnings.length) out.push(el('div', { className: 'warnbox' }, el('b', { textContent: 'Warnings' }), el('ul', {}, r.warnings.map(w => el('li', { textContent: w })))));
  out.push(el('div', { className: 'card' }, el('h4', { textContent: 'What changes' }), total ? el('div', { className: 'gear' }, r.changes.map(c =>
    el('div', {}, el('span', { className: 'chg-' + c.action, textContent: c.action === 'set' ? `${nice(c.field)}: ${show(c.from)} → ${show(c.to)}` : `${c.action === 'add' ? '+' : '−'} ${c.name} (${c.where})` }),
      el('small', { textContent: c.template ? c.template.split('.').pop() : '' })))) : el('div', { className: 'note', textContent: 'Nothing would change.' })));
  return out;
}
function importTab() {
  const s = st.save;
  if (!s) return [emptyState({ icon: 'scroll', title: 'No save to import into', text: 'Import needs a hero save. Play until the game saves once, then press Reload.', compact: true })];
  const lib = imp.lib ? st.library.find(l => l.id === imp.lib) : null;
  const text = el('textarea', { className: 'code', placeholder: 'Paste a share code (DDF1:…) or a build JSON here', value: imp.text, oninput: () => { imp.text = text.value; imp.lib = null; imp.report = null; } });
  const mode = el('select', { onchange: () => { imp.mode = mode.value; imp.report = null; render(); } },
    el('option', { value: 'hero', textContent: 'Replace a hero (stats and worn gear)', selected: imp.mode === 'hero' }), el('option', { value: 'items', textContent: 'Add its items to the item box', selected: imp.mode === 'items' }));
  const slot = el('select', { onchange: () => { imp.slot = slot.value === 'new' ? 'new' : +slot.value; imp.report = null; } }, [...s.heroes.map(h => el('option', { value: h.id, textContent: `Replace ${h.name} (level ${h.level})`, selected: h.id === imp.slot })), el('option', { value: 'new', textContent: 'Add as a new hero', selected: imp.slot === 'new' })]);
  const chk = (k, t) => el('label', {}, el('input', { type: 'checkbox', checked: imp[k], onchange: e => { imp[k] = e.target.checked; imp.report = null; render(); } }), t);
  const source = () => (imp.lib ? { lib: imp.lib } : /^\s*[{[]/.test(imp.text) ? { json: imp.text } : { code: imp.text });
  const args = dry => ({ ...source(), mode: imp.mode, slot: imp.slot, keepName: imp.keepName, keepGear: imp.keepGear, override: imp.override, dryRun: dry, version: st.save.version });
  const out = [el('h3', { textContent: 'Import a build' }),
    el('div', { className: 'note', textContent: 'Nothing is written until you press Write. A backup is made first and "Undo last save write" puts the old save back. A hero keeps its own id; the pasted gear gets fresh ids.' }),
    lib ? el('div', { className: 'card' }, 'Source: library build ', el('b', { textContent: lib.name }), ' ', btn('use pasted text instead', () => { imp.lib = null; render(); }, 'ghost')) : text,
    el('div', { className: 'form' }, el('label', { textContent: 'Import as' }), mode, imp.mode === 'hero' ? el('label', { textContent: 'Hero slot' }) : null, imp.mode === 'hero' ? slot : null),
    el('div', { className: 'opts' }, imp.mode === 'hero' ? [chk('keepName', 'Keep the slot\'s name'), chk('keepGear', 'Keep the hero\'s worn gear')] : null)];
  out.push(el('div', { className: 'btns' }, btn('Preview', () => run(async () => { imp.report = await api('/api/buildlib/import', args(true)); imp.override = false; render(); }), 'primary')));
  if (imp.report) {
    out.push(...reportView(imp.report));
    const r = imp.report;
    if (r.overridable) out.push(el('div', { className: 'opts' }, chk('override', 'Write it anyway, I understand the game may reset or ignore it')));
    const ok = (r.canWrite || (r.overridable && imp.override)) && !writeOff();
    out.push(el('div', { className: 'btns' }, Object.assign(btn(st.running ? 'Close the game to write' : 'Write to save', () => run(async () => {
      const done = await api('/api/buildlib/import', args(false));
      toast('Written. Backup ' + done.backup + '.'); imp.report = null; await load(); tab = 'import'; render();
    }), 'primary'), { disabled: !ok })));
  }
  return out;
}

// ---- compare
function compareTab() {
  const s = st.save;
  const opts = [];
  for (const h of s?.heroes || []) opts.push([`hero:${h.id}`, `Save: ${h.name} (hero)`]);
  for (const it of s?.box || []) opts.push([`item:${it.id}`, `Box: ${it.name}`]);
  for (const l of st.library) opts.push([`lib:${l.id}`, `Library: ${l.name}`]);
  const pickOf = k => el('select', { onchange: e => { cmp[k] = e.target.value; cmp.result = null; } }, el('option', { value: '', textContent: 'Choose…' }),
    opts.map(([v, t]) => el('option', { value: v, textContent: t, selected: cmp[k] === v })));
  const out = [el('h3', { textContent: 'Compare two builds' }),
    el('div', { className: 'form' }, el('label', { textContent: 'Left' }), pickOf('a'), el('label', { textContent: 'Right' }), pickOf('b')),
    el('div', { className: 'btns' }, btn('Compare', () => run(async () => {
      cmp.result = await api(`/api/buildlib/compare?a=${encodeURIComponent(cmp.a)}&b=${encodeURIComponent(cmp.b)}`); render();
    }), 'primary'), btn('Swap', () => { [cmp.a, cmp.b] = [cmp.b, cmp.a]; cmp.result = null; render(); }))];
  const r = cmp.result;
  if (r) {
    const rows = [];
    const onlyDiff = $('#onlyDiff')?.checked ?? true;
    const row = (cls, ...cells) => el('tr', { className: cls }, cells.map(c => el('td', { textContent: c })));
    if (r.hero.length) {
      rows.push(row('sec', 'Hero', '', ''));
      for (const f of r.hero) if (!(onlyDiff && f.same)) rows.push(row(f.same ? 'same' : 'chg', nice(f.field), show(f.a), show(f.b)));
    }
    for (const i of r.items) {
      rows.push(row('sec', `Item: ${i.key}`, i.a || '(none)', i.b || '(none)'));
      if (i.a && i.b) { if (i.same) rows.push(row('same', 'identical', '', '')); for (const f of i.fields) rows.push(row('chg', nice(f.field), show(f.a), show(f.b))); }
    }
    out.push(el('div', { className: 'note', textContent: r.differences ? `${r.differences} difference${r.differences === 1 ? '' : 's'} between "${r.a.name}" and "${r.b.name}".` : 'These two are identical.' }),
      el('div', { className: 'opts' }, el('label', {}, el('input', { type: 'checkbox', id: 'onlyDiff', checked: onlyDiff, onchange: render }), 'Show only differences')),
      el('table', { className: 'diff' }, el('thead', {}, el('tr', {}, ['', r.a.name, r.b.name].map(t => el('th', { textContent: t })))), el('tbody', {}, rows)));
  }
  return out;
}

// ---- health
function healthTab() {
  const out = [el('h3', { textContent: 'Save health check' }),
    el('div', { className: 'note', textContent: 'Finds what makes the game kick a hero to the menu or change items on load: colours above 2.0, levels and stats out of range, duplicate ids. Fixes write through the editor\'s backup.' }),
    el('div', { className: 'btns' }, btn('Check now', () => run(async () => { hl.data = await api('/api/buildlib/health'); hl.fix = null; render(); }), 'primary'))];
  const h = hl.data;
  if (!h) { run(async () => { hl.data = await api('/api/buildlib/health'); render(); }); return out; }
  const c = Object.fromEntries(h.counts);
  out.push(el('div', { className: h.issues.some(i => i.level !== 'WARN') ? 'warnbox' : 'okbox', textContent: h.issues.length ? `${c.BLOCK} blocking, ${c.FIX} fixable on write, ${c.WARN} warnings. ${h.fixable} can be fixed with one click.` : 'No problems found.' }));
  if (h.issues.length) out.push(el('div', { className: 'card' }, el('div', { className: 'gear' }, h.issues.map(i =>
    el('div', {}, el('span', { textContent: i.message }), el('small', { className: i.level === 'BLOCK' ? 'bad' : '', textContent: `${i.rule} · ${i.level}${i.fixable ? ' · fixable' : ''}` }))))));
  if (h.fixable) {
    out.push(el('div', { className: 'btns' },
      btn('Preview fixes', () => run(async () => { hl.fix = await api('/api/buildlib/fix', { dryRun: true, version: h.version }); render(); })),
      Object.assign(btn(st.running ? 'Close the game to fix' : 'Fix everything fixable', () => run(async () => {
        const r = await api('/api/buildlib/fix', { dryRun: false, version: h.version });
        toast(r.written ? 'Fixed. Backup ' + r.backup + '.' : 'Nothing needed fixing.'); hl.data = null; hl.fix = null; await load(); tab = 'health'; render();
      }), 'primary'), { disabled: writeOff() })));
  }
  const f = hl.fix;
  if (f) out.push(el('div', { className: 'card' }, el('h4', { textContent: 'Preview (nothing written)' }),
    el('div', { className: 'gear' }, [...f.fixes, ...f.notes].map(t => el('div', {}, el('span', { textContent: t })))),
    el('div', { className: 'note', textContent: `${f.before} problems now, ${f.after} afterwards.` }),
    f.newBlocks.length ? el('div', { className: 'errbox', textContent: 'Would cause: ' + f.newBlocks.join(' ') }) : null));
  return out;
}

$('#reload').onclick = () => run(async () => { hl.data = null; await load(); toast('Reloaded.'); });
$('#filter').oninput = renderList;
$('#undo').onclick = async () => { if (await ask('Put back the save as it was before the last write? Progress made since then is lost.', 'Undo the last save write?', 'Undo last write', true)) run(async () => { await api('/api/save/undo', {}); toast('Restored.'); hl.data = null; await load(); }); };
run(load);
document.addEventListener('keydown', e => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $('#filter').focus(); } });
whenUI(() => { if (window.Forge && Forge.registerShortcut) Forge.registerShortcut({ keys: ['/'], label: 'Filter the build library', group: 'This page' }); if (st && !sel) render(); });
