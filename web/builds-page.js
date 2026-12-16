'use strict';
const $ = s => document.querySelector(s);
const T = (k, d, v) => Forge.t(k, d, v);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const STAT_NAMES = { HeroHealthModifier: T('builds.rt.stat_health', 'Hero Health'), HeroSpeedModifier: T('builds.rt.stat_speed', 'Hero Speed'), HeroDamageModifier: T('builds.rt.stat_damage', 'Hero Damage'), HeroCastingModifier: T('builds.rt.stat_casting', 'Casting Rate'),
  HeroAbilityOneModifier: T('builds.rt.stat_ab1', 'Ability 1'), HeroAbilityTwoModifier: T('builds.rt.stat_ab2', 'Ability 2'), HeroDefenseHealthModifier: T('builds.rt.stat_dhealth', 'Defense Health'), HeroDefenseAttackRateModifier: T('builds.rt.stat_drate', 'Defense Attack Rate'),
  HeroDefenseDamageModifier: T('builds.rt.stat_ddamage', 'Defense Damage'), HeroDefenseAreaOfEffectModifier: T('builds.rt.stat_darea', 'Defense Area') };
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
  if (window.Forge && Forge.confirm) return Forge.confirm({ title: title || T('ui.sure', 'Are you sure?'), message, confirmLabel: label || T('ui.continue', 'Continue'), danger: !!danger });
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
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast(T('builds.rt.code_copied', 'Code copied.')); }
  catch { const ta = el('textarea', { value: text }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(T('builds.rt.code_copied', 'Code copied.')); }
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
  $('#file').textContent = s ? s.file : (st.saveError || T('builds.rt.no_save_file', 'No save file'));
  const p = $('#status');
  p.textContent = st.running ? T('builds.rt.game_running', 'Game running: save writes are off') : s ? T('builds.rt.status', '{h, plural, one {# hero} other {# heroes}}, {b, plural, one {# saved build} other {# saved builds}}', { h: s.heroes.length, b: st.library.length }) : T('builds.rt.no_save_yet', 'No save yet');
  p.className = 'pill' + (st.running ? ' dirty' : '');
  $('#undo').disabled = !s?.backups || st.running;
  if (!sel || (sel.type === 'lib' && !st.library.some(l => l.id === sel.id)) || (sel.type === 'hero' && !s?.heroes[sel.id])) sel = s?.heroes.length ? { type: 'hero', id: 0 } : null;
  renderList(); render();
}

// ---- left list
function itemRow(it, onclick, on) {
  return el('div', { className: 'row' + (on ? ' sel' : ''), onclick }, el('div', { className: 't' }, el('div', { textContent: it.name }),
    el('small', { textContent: (it.type ? it.type.replace('EQT_', '').toLowerCase() + ' · ' : '') + T('builds.rt.level_of', 'level {level}/{max}', { level: it.level, max: it.maxLevel }) + (it.known === false ? ' · ' + T('builds.rt.unknown_game', 'unknown to the game') : '') })));
}
function renderList() {
  const s = st.save, nodes = [];
  const isSel = (t, id) => sel && sel.type === t && sel.id === id;
  nodes.push(el('div', { className: 'group', textContent: T('builds.rt.heroes_in_save', 'Heroes in your save') }));
  if (!s) nodes.push(el('div', { className: 'note', textContent: st.saveError || T('builds.rt.no_hero_save', 'No hero save found yet. Play until the game saves once, then press Reload.') }));
  for (const h of s?.heroes || []) {
    nodes.push(el('div', { className: 'row' + (isSel('hero', h.id) ? ' sel' : ''), onclick: () => pick('hero', h.id) },
      el('div', { className: 't' }, el('div', { textContent: h.name }), el('small', { textContent: T('builds.rt.hero_line', 'Level {level} {tpl} · {n} worn', { level: h.level, tpl: h.template.split('.').pop().replace('HeroTemplate', ''), n: h.gear.length }) }))));
  }
  if (s?.box.length) {
    nodes.push(el('div', { className: 'group', textContent: T('builds.rt.item_box', 'Item box') }));
    for (const it of s.box) nodes.push(itemRow(it, () => pick('item', it.id), isSel('item', it.id)));
  }
  const q = $('#filter').value.trim().toLowerCase();
  const libs = st.library.filter(l => !q || l.name.toLowerCase().includes(q) || l.tags.some(t => t.includes(q)));
  nodes.push(el('div', { className: 'group', textContent: q ? T('builds.rt.library_of', 'Library ({n} of {total})', { n: libs.length, total: st.library.length }) : T('builds.rt.library', 'Library ({n})', { n: libs.length }) }));
  if (!libs.length) nodes.push(el('div', { className: 'note', textContent: st.library.length ? T('builds.rt.nothing_matches', 'Nothing matches.') : T('builds.rt.library_empty', 'Empty. Pick a hero or item and press "Save to library", or paste a code on the Import tab.') }));
  for (const l of libs) {
    nodes.push(el('div', { className: 'row' + (isSel('lib', l.id) ? ' sel' : ''), onclick: () => pick('lib', l.id) },
      el('div', { className: 't' }, el('div', { textContent: l.name }),
        el('small', { textContent: (l.kind === 'hero' ? T('builds.rt.lib_hero', 'Hero') + (l.level ? ' ' + T('builds.rt.lv', 'lv {n}', { n: l.level }) : '') + ' · ' + T('builds.rt.n_items', '{n, plural, one {# item} other {# items}}', { n: l.items }) : T('builds.rt.lib_item', 'Item')) + ' ' }), el('span', {}, l.tags.map(t => el('span', { className: 'tag', textContent: t }))))));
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
    el('h3', { textContent: T('builds.rt.name_level', '{name} · level {level}', { name: h.name, level: h.level }) }),
    el('div', { className: 'note', textContent: h.template }),
    el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.stat_points', 'Stat points') }),
      el('div', { className: 'kv' }, Object.entries(h.stats).map(([k, v]) => el('div', {}, el('span', { textContent: nice(k) }), el('b', { textContent: v }))),
        el('div', {}, el('span', { textContent: T('builds.rt.mana', 'Mana') }), el('b', { textContent: h.mana })), el('div', {}, el('span', { textContent: T('builds.rt.costume', 'Costume') }), el('b', { textContent: h.costume + 1 })))),
    el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.worn_gear', 'Worn gear and pets ({n})', { n: h.gear.length }) }),
      h.gear.length ? el('div', { className: 'gear' }, h.gear.map(g => el('div', {}, el('span', { textContent: g.name }),
        el('small', { className: g.known === false ? 'bad' : '', textContent: (g.type ? g.type.replace('EQT_', '').toLowerCase() + ' · ' : '') + g.level + '/' + g.maxLevel + (g.known === false ? ' · ' + T('builds.rt.unknown_item', 'unknown item') : '') }))))
        : el('div', { className: 'note', textContent: T('builds.rt.nothing_worn', 'Nothing worn in the save.') })),
  ];
}
function overview() {
  if (!sel) return [!st?.save ? emptyState({ icon: 'shield', title: T('builds.rt.no_hero_title', 'No hero save yet'), text: T('builds.rt.no_hero_text', 'Play until the game saves once (finish a map or quit to the menu), then press Reload. Saved builds in your library and the Import tab still work for sharing codes.'), actions: [{ label: T('builds.reload', 'Reload'), primary: true, onClick: () => $('#reload').click() }] }) : emptyState({ icon: 'gem', title: T('builds.rt.pick_title', 'Pick a hero, an item or a saved build'), text: T('builds.rt.pick_text', 'Choose one on the left to see its gear, copy a share code or save it to your library.') })];
  const out = [];
  let ref = null, name = '';
  if (sel.type === 'hero') { const h = st.save.heroes[sel.id]; out.push(...heroCard(h)); ref = `hero=${sel.id}`; name = h.name; }
  else if (sel.type === 'item') {
    const it = st.save.box.find(i => i.id === sel.id);
    if (!it) return [el('div', { className: 'empty', textContent: T('builds.rt.item_gone', 'That item is gone. Reload.') })];
    out.push(el('h3', { textContent: it.name }), el('div', { className: 'note', textContent: it.template }),
      el('div', { className: 'card' }, T('builds.rt.item_line', 'Level {level} of {max}, quality {q}.', { level: it.level, max: it.maxLevel, q: it.quality })));
    ref = `item=${sel.id}`; name = it.name;
  } else return libOverview(sel.id);
  out.push(exportButtons(ref, name));
  out.push(saveToLib(ref.startsWith('hero') ? { hero: sel.id } : { item: sel.id }, name));
  return out;
}
function exportButtons(ref, name) {
  return el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.share', 'Share') }),
    el('div', { className: 'note', textContent: T('builds.rt.share_note', 'A build holds the stats and gear but no ids, paths or Steam data. The code is a short text you can paste anywhere.') }),
    el('div', { className: 'btns' },
      btn(T('builds.rt.copy_code', 'Copy share code'), () => run(async () => { const r = await api('/api/buildlib/export?' + ref); await copy(r.code); }), 'primary'),
      btn(T('builds.rt.download_json', 'Download JSON'), () => run(async () => { const r = await api('/api/buildlib/export?' + ref); download(name, JSON.stringify(r.build, null, 1)); })),
      btn(T('builds.rt.show_code', 'Show code'), () => run(async () => { const r = await api('/api/buildlib/export?' + ref); box.value = r.code; box.hidden = false; box.select(); }))),
    (box = el('textarea', { className: 'code', readOnly: true, hidden: true, ariaLabel: T('builds.rt.share_code', 'Share code') })));
}
let box;
function saveToLib(src, name) {
  const n = el('input', { type: 'text', value: name, maxLength: 60 }), tg = el('input', { type: 'text', placeholder: T('builds.rt.tags_ph', 'tank, boss, nightmare') }), no = el('textarea', { placeholder: T('builds.rt.notes_ph', 'Notes (optional)') });
  return el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.library_h', 'Library') }),
    el('div', { className: 'form' }, el('label', { textContent: T('builds.rt.name', 'Name') }), n, el('label', { textContent: T('builds.rt.tags', 'Tags') }), tg, el('label', { textContent: T('builds.rt.notes', 'Notes') }), no),
    el('div', { className: 'btns' }, btn(T('builds.rt.save_to_library', 'Save to library'), () => run(async () => {
      const r = await api('/api/buildlib/save', { ...src, name: n.value, tags: tg.value, notes: no.value });
      toast(T('builds.rt.saved_lib', 'Saved to the library.')); await load(); pick('lib', r.id);
    }), 'primary')));
}
function libOverview(id) {
  const meta = st.library.find(l => l.id === id);
  const wrap = el('div', {}, el('div', { className: 'note', textContent: T('builds.rt.loading', 'Loading…') }));
  api('/api/buildlib/lib?id=' + encodeURIComponent(id)).then(e => {
    const b = e.build;
    const n = el('input', { type: 'text', value: e.name, maxLength: 60 }), tg = el('input', { type: 'text', value: e.tags.join(', ') }), no = el('textarea', { value: e.notes || '' });
    const list = [el('h3', { textContent: e.name }),
      el('div', { className: 'note', textContent: T('builds.rt.saved_on', '{kind} · saved {when}', { kind: b.kind === 'hero' ? T('builds.rt.hero_build', 'Hero build') : T('builds.rt.lib_item', 'Item'), when: new Date(e.created).toLocaleString() }) })];
    if (b.hero) list.push(el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.lib_hero', 'Hero') }), el('div', { className: 'kv' },
      ['HeroName', 'HeroLevel', 'HeroTemplate'].map(k => el('div', {}, el('span', { textContent: nice(k) }), el('b', { textContent: String(b.hero[k]).split('.').pop() }))),
      Object.keys(STAT_NAMES).filter(k => b.hero[k]).map(k => el('div', {}, el('span', { textContent: nice(k) }), el('b', { textContent: b.hero[k] }))))));
    list.push(el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.items_n', 'Items ({n})', { n: b.items.length }) }), el('div', { className: 'gear' }, b.items.map(i =>
      el('div', {}, el('span', { textContent: (i.UserEquipmentName || '').trim() || i.EquipmentTemplate.split('.').pop() }), el('small', { textContent: `${i.Level || 1}/${i.MaxEquipmentLevel || 1}` }))))));
    list.push(el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.details', 'Details') }),
      el('div', { className: 'form' }, el('label', { textContent: T('builds.rt.name', 'Name') }), n, el('label', { textContent: T('builds.rt.tags', 'Tags') }), tg, el('label', { textContent: T('builds.rt.notes', 'Notes') }), no),
      el('div', { className: 'btns' },
        btn(T('ui.save_changes', 'Save changes'), () => run(async () => { await api('/api/buildlib/edit', { id, name: n.value, tags: tg.value, notes: no.value }); toast(T('builds.rt.saved', 'Saved.')); await load(); }), 'primary'),
        btn(T('builds.rt.duplicate', 'Duplicate'), () => run(async () => { const r = await api('/api/buildlib/duplicate', { id }); toast(T('builds.rt.duplicated', 'Duplicated.')); await load(); pick('lib', r.id); })),
        btn(T('ui.delete', 'Delete'), async () => { if (await ask(T('builds.rt.remove_msg', 'Remove "{name}" from the library? It is moved to builds/deleted, not erased.', { name: e.name }), T('builds.rt.remove_title', 'Remove this build?'), T('builds.rt.remove', 'Remove'), true)) run(async () => { await api('/api/buildlib/delete', { id }); toast(T('builds.rt.removed', 'Removed.')); sel = null; await load(); }); }))));
    list.push(exportButtons('lib=' + encodeURIComponent(id), e.name));
    list.push(el('div', { className: 'btns' },
      btn(b.kind === 'hero' ? T('builds.rt.apply_slot', 'Apply to a hero slot…') : T('builds.rt.add_box', 'Add to item box…'), () => { imp.lib = id; imp.text = ''; imp.mode = b.kind === 'hero' ? 'hero' : 'items'; imp.report = null; tab = 'import'; render(); }, 'primary'),
      btn(T('builds.rt.compare_with', 'Compare with…'), () => { cmp.a = 'lib:' + id; cmp.result = null; tab = 'compare'; render(); })));
    wrap.replaceChildren(...list);
  }).catch(err => wrap.replaceChildren(el('div', { className: 'note bad', textContent: err.message })));
  return [wrap];
}

// ---- import
function reportView(r) {
  const out = [];
  const total = r.changes.length;
  out.push(el('div', { className: r.canWrite ? 'okbox' : 'errbox' }, el('b', { textContent: r.dryRun ? T('builds.rt.preview_nothing', 'Preview (nothing written yet)') : T('builds.rt.done', 'Done') }), ' ',
    r.canWrite || r.overridable ? T('builds.rt.report_line', '{kind} "{name}", {n, plural, one {# change} other {# changes}}.', { kind: r.build.kind === 'hero' ? T('builds.rt.hero_build', 'Hero build') : T('builds.rt.lib_item', 'Item'), name: r.build.name, n: total }) : T('builds.rt.cannot_write', 'This cannot be written.')));
  if (r.blocking.length) out.push(el('div', { className: 'errbox' }, el('b', { textContent: r.overridable ? T('builds.rt.may_undo', 'The game may undo this (you can choose to write it anyway):') : T('builds.rt.refused', 'Refused:') }), el('ul', {}, r.blocking.map(b => el('li', { textContent: b.message })))));
  if (r.adjustments.length) out.push(el('div', { className: 'warnbox' }, el('b', { textContent: T('builds.rt.adjusted', 'Values the game would not accept were changed:') }), el('ul', {}, r.adjustments.map(a => el('li', { textContent: `${a.where} · ${a.field}: ${a.message}` })))));
  if (r.warnings.length) out.push(el('div', { className: 'warnbox' }, el('b', { textContent: T('builds.rt.warnings', 'Warnings') }), el('ul', {}, r.warnings.map(w => el('li', { textContent: w })))));
  out.push(el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.what_changes', 'What changes') }), total ? el('div', { className: 'gear' }, r.changes.map(c =>
    el('div', {}, el('span', { className: 'chg-' + c.action, textContent: c.action === 'set' ? `${nice(c.field)}: ${show(c.from)} → ${show(c.to)}` : `${c.action === 'add' ? '+' : '−'} ${c.name} (${c.where})` }),
      el('small', { textContent: c.template ? c.template.split('.').pop() : '' })))) : el('div', { className: 'note', textContent: T('builds.rt.nothing_change', 'Nothing would change.') })));
  return out;
}
function importTab() {
  const s = st.save;
  if (!s) return [emptyState({ icon: 'scroll', title: T('builds.rt.no_import_title', 'No save to import into'), text: T('builds.rt.no_import_text', 'Import needs a hero save. Play until the game saves once, then press Reload.'), compact: true })];
  const lib = imp.lib ? st.library.find(l => l.id === imp.lib) : null;
  const text = el('textarea', { className: 'code', placeholder: T('builds.rt.paste_ph', 'Paste a share code (DDF1:…) or a build JSON here'), value: imp.text, oninput: () => { imp.text = text.value; imp.lib = null; imp.report = null; } });
  const mode = el('select', { onchange: () => { imp.mode = mode.value; imp.report = null; render(); } },
    el('option', { value: 'hero', textContent: T('builds.rt.mode_hero', 'Replace a hero (stats and worn gear)'), selected: imp.mode === 'hero' }), el('option', { value: 'items', textContent: T('builds.rt.mode_items', 'Add its items to the item box'), selected: imp.mode === 'items' }));
  const slot = el('select', { onchange: () => { imp.slot = slot.value === 'new' ? 'new' : +slot.value; imp.report = null; } }, [...s.heroes.map(h => el('option', { value: h.id, textContent: T('builds.rt.replace_hero', 'Replace {name} (level {level})', { name: h.name, level: h.level }), selected: h.id === imp.slot })), el('option', { value: 'new', textContent: T('builds.rt.add_new_hero', 'Add as a new hero'), selected: imp.slot === 'new' })]);
  const chk = (k, t) => el('label', {}, el('input', { type: 'checkbox', checked: imp[k], onchange: e => { imp[k] = e.target.checked; imp.report = null; render(); } }), t);
  const source = () => (imp.lib ? { lib: imp.lib } : /^\s*[{[]/.test(imp.text) ? { json: imp.text } : { code: imp.text });
  const args = dry => ({ ...source(), mode: imp.mode, slot: imp.slot, keepName: imp.keepName, keepGear: imp.keepGear, override: imp.override, dryRun: dry, version: st.save.version });
  const out = [el('h3', { textContent: T('builds.rt.import_h', 'Import a build') }),
    el('div', { className: 'note', textContent: T('builds.rt.import_note', 'Nothing is written until you press Write. A backup is made first and "Undo last save write" puts the old save back. A hero keeps its own id; the pasted gear gets fresh ids.') }),
    lib ? el('div', { className: 'card' }, T('builds.rt.source_lib', 'Source: library build') + ' ', el('b', { textContent: lib.name }), ' ', btn(T('builds.rt.use_pasted', 'use pasted text instead'), () => { imp.lib = null; render(); }, 'ghost')) : text,
    el('div', { className: 'form' }, el('label', { textContent: T('builds.rt.import_as', 'Import as') }), mode, imp.mode === 'hero' ? el('label', { textContent: T('builds.rt.hero_slot', 'Hero slot') }) : null, imp.mode === 'hero' ? slot : null),
    el('div', { className: 'opts' }, imp.mode === 'hero' ? [chk('keepName', T('builds.rt.keep_name', "Keep the slot's name")), chk('keepGear', T('builds.rt.keep_gear', "Keep the hero's worn gear"))] : null)];
  out.push(el('div', { className: 'btns' }, btn(T('builds.rt.preview', 'Preview'), () => run(async () => { imp.report = await api('/api/buildlib/import', args(true)); imp.override = false; render(); }), 'primary')));
  if (imp.report) {
    out.push(...reportView(imp.report));
    const r = imp.report;
    if (r.overridable) out.push(el('div', { className: 'opts' }, chk('override', T('builds.rt.override', 'Write it anyway, I understand the game may reset or ignore it'))));
    const ok = (r.canWrite || (r.overridable && imp.override)) && !writeOff();
    out.push(el('div', { className: 'btns' }, Object.assign(btn(st.running ? T('builds.rt.close_to_write', 'Close the game to write') : T('builds.rt.write', 'Write to save'), () => run(async () => {
      const done = await api('/api/buildlib/import', args(false));
      toast(T('builds.rt.written', 'Written. Backup {name}.', { name: done.backup })); imp.report = null; await load(); tab = 'import'; render();
    }), 'primary'), { disabled: !ok })));
  }
  return out;
}

// ---- compare
function compareTab() {
  const s = st.save;
  const opts = [];
  for (const h of s?.heroes || []) opts.push([`hero:${h.id}`, T('builds.rt.opt_save', 'Save: {name} (hero)', { name: h.name })]);
  for (const it of s?.box || []) opts.push([`item:${it.id}`, T('builds.rt.opt_box', 'Box: {name}', { name: it.name })]);
  for (const l of st.library) opts.push([`lib:${l.id}`, T('builds.rt.opt_lib', 'Library: {name}', { name: l.name })]);
  const pickOf = k => el('select', { onchange: e => { cmp[k] = e.target.value; cmp.result = null; } }, el('option', { value: '', textContent: T('builds.rt.choose', 'Choose…') }),
    opts.map(([v, t]) => el('option', { value: v, textContent: t, selected: cmp[k] === v })));
  const out = [el('h3', { textContent: T('builds.rt.compare_h', 'Compare two builds') }),
    el('div', { className: 'form' }, el('label', { textContent: T('builds.rt.left', 'Left') }), pickOf('a'), el('label', { textContent: T('builds.rt.right', 'Right') }), pickOf('b')),
    el('div', { className: 'btns' }, btn(T('builds.compare', 'Compare'), () => run(async () => {
      cmp.result = await api(`/api/buildlib/compare?a=${encodeURIComponent(cmp.a)}&b=${encodeURIComponent(cmp.b)}`); render();
    }), 'primary'), btn(T('builds.rt.swap', 'Swap'), () => { [cmp.a, cmp.b] = [cmp.b, cmp.a]; cmp.result = null; render(); }))];
  const r = cmp.result;
  if (r) {
    const rows = [];
    const onlyDiff = $('#onlyDiff')?.checked ?? true;
    const row = (cls, ...cells) => el('tr', { className: cls }, cells.map(c => el('td', { textContent: c })));
    if (r.hero.length) {
      rows.push(row('sec', T('builds.rt.lib_hero', 'Hero'), '', ''));
      for (const f of r.hero) if (!(onlyDiff && f.same)) rows.push(row(f.same ? 'same' : 'chg', nice(f.field), show(f.a), show(f.b)));
    }
    for (const i of r.items) {
      rows.push(row('sec', T('builds.rt.item_key', 'Item: {key}', { key: i.key }), i.a || T('builds.rt.none', '(none)'), i.b || T('builds.rt.none', '(none)')));
      if (i.a && i.b) { if (i.same) rows.push(row('same', T('builds.rt.identical', 'identical'), '', '')); for (const f of i.fields) rows.push(row('chg', nice(f.field), show(f.a), show(f.b))); }
    }
    out.push(el('div', { className: 'note', textContent: r.differences ? T('builds.rt.differences', '{n, plural, one {# difference} other {# differences}} between "{a}" and "{b}".', { n: r.differences, a: r.a.name, b: r.b.name }) : T('builds.rt.these_identical', 'These two are identical.') }),
      el('div', { className: 'opts' }, el('label', {}, el('input', { type: 'checkbox', id: 'onlyDiff', checked: onlyDiff, onchange: render }), T('builds.rt.only_diff', 'Show only differences'))),
      el('table', { className: 'diff' }, el('thead', {}, el('tr', {}, ['', r.a.name, r.b.name].map(t => el('th', { textContent: t })))), el('tbody', {}, rows)));
  }
  return out;
}

// ---- health
function healthTab() {
  const out = [el('h3', { textContent: T('builds.rt.health_h', 'Save health check') }),
    el('div', { className: 'note', textContent: T('builds.rt.health_note', "Finds what makes the game kick a hero to the menu or change items on load: colours above 2.0, levels and stats out of range, duplicate ids. Fixes write through the editor's backup.") }),
    el('div', { className: 'btns' }, btn(T('builds.rt.check_now', 'Check now'), () => run(async () => { hl.data = await api('/api/buildlib/health'); hl.fix = null; render(); }), 'primary'))];
  const h = hl.data;
  if (!h) { run(async () => { hl.data = await api('/api/buildlib/health'); render(); }); return out; }
  const c = Object.fromEntries(h.counts);
  out.push(el('div', { className: h.issues.some(i => i.level !== 'WARN') ? 'warnbox' : 'okbox', textContent: h.issues.length ? T('builds.rt.health_summary', '{block} blocking, {fix} fixable on write, {warn} warnings. {fixable} can be fixed with one click.', { block: c.BLOCK, fix: c.FIX, warn: c.WARN, fixable: h.fixable }) : T('builds.rt.no_problems', 'No problems found.') }));
  if (h.issues.length) out.push(el('div', { className: 'card' }, el('div', { className: 'gear' }, h.issues.map(i =>
    el('div', {}, el('span', { textContent: i.message }), el('small', { className: i.level === 'BLOCK' ? 'bad' : '', textContent: i.rule + ' · ' + i.level + (i.fixable ? ' · ' + T('builds.rt.fixable', 'fixable') : '') }))))));
  if (h.fixable) {
    out.push(el('div', { className: 'btns' },
      btn(T('builds.rt.preview_fixes', 'Preview fixes'), () => run(async () => { hl.fix = await api('/api/buildlib/fix', { dryRun: true, version: h.version }); render(); })),
      Object.assign(btn(st.running ? T('builds.rt.close_to_fix', 'Close the game to fix') : T('builds.rt.fix_all', 'Fix everything fixable'), () => run(async () => {
        const r = await api('/api/buildlib/fix', { dryRun: false, version: h.version });
        toast(r.written ? T('builds.rt.fixed', 'Fixed. Backup {name}.', { name: r.backup }) : T('builds.rt.nothing_fix', 'Nothing needed fixing.')); hl.data = null; hl.fix = null; await load(); tab = 'health'; render();
      }), 'primary'), { disabled: writeOff() })));
  }
  const f = hl.fix;
  if (f) out.push(el('div', { className: 'card' }, el('h4', { textContent: T('builds.rt.preview_nothing', 'Preview (nothing written yet)') }),
    el('div', { className: 'gear' }, [...f.fixes, ...f.notes].map(t => el('div', {}, el('span', { textContent: t })))),
    el('div', { className: 'note', textContent: T('builds.rt.problems_now', '{before} problems now, {after} afterwards.', { before: f.before, after: f.after }) }),
    f.newBlocks.length ? el('div', { className: 'errbox', textContent: T('builds.rt.would_cause', 'Would cause: {list}', { list: f.newBlocks.join(' ') }) }) : null));
  return out;
}

$('#reload').onclick = () => run(async () => { hl.data = null; await load(); toast(T('builds.rt.reloaded', 'Reloaded.')); });
$('#filter').oninput = renderList;
$('#undo').onclick = async () => { if (await ask(T('builds.rt.undo_msg', 'Put back the save as it was before the last write? Progress made since then is lost.'), T('builds.rt.undo_title', 'Undo the last save write?'), T('builds.rt.undo_label', 'Undo last write'), true)) run(async () => { await api('/api/save/undo', {}); toast(T('builds.rt.restored', 'Restored.')); hl.data = null; await load(); }); };
run(load);
document.addEventListener('keydown', e => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $('#filter').focus(); } });
whenUI(() => { if (window.Forge && Forge.registerShortcut) Forge.registerShortcut({ keys: ['/'], label: T('builds.rt.sc_filter', 'Filter the build library'), group: T('ui.g.page', 'This page') }); if (st && !sel) render(); });
