'use strict';
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
const T = (k, d, v) => Forge.t(k, d, v);
const STATS = ['', T('builds.rt.stat_health', 'Hero Health'), T('builds.rt.stat_speed', 'Hero Speed'), T('builds.rt.stat_damage', 'Hero Damage'), T('builds.rt.stat_casting', 'Casting Rate'), T('builds.rt.stat_ab1', 'Ability 1'), T('builds.rt.stat_ab2', 'Ability 2'), T('builds.rt.stat_dhealth', 'Defense Health'), T('builds.rt.stat_drate', 'Defense Attack Rate'), T('builds.rt.stat_ddamage', 'Defense Damage'), T('builds.rt.stat_darea', 'Defense Area')];
const RESIST = [T('save.rt.resist1', 'Resistance 1'), T('save.rt.resist2', 'Resistance 2'), T('save.rt.resist3', 'Resistance 3'), T('save.rt.resist4', 'Resistance 4')];
const LABELS = {
  HeroName: T('builds.rt.name', 'Name'), HeroLevel: T('save.rt.level', 'Level'), HeroExperience: T('save.rt.experience', 'Experience'), ManaPower: T('builds.rt.mana', 'Mana'), C1: T('save.rt.c1', 'Primary color'), c2: T('save.rt.c2', 'Secondary color A'), C3: T('save.rt.c3', 'Secondary color B'),
  UserEquipmentName: T('save.rt.custom_name', 'Custom name'), WeaponDrawScaleMultiplier: T('save.rt.size', 'Size'), MaxEquipmentLevel: T('save.rt.max_upgrade', 'Max upgrade level'), Level: T('save.rt.upgrade_level', 'Upgrade level'),
  PrimaryColorOverride: T('save.rt.c1_override', 'Primary color override'), SecondaryColorOverride: T('save.rt.c2_override', 'Secondary color override'),
};
const label = n => LABELS[n] || n.replace(/^(Hero|Weapon)/, '').replace(/Modifier$|Bonus$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
const WHERE = { equipped: T('save.rt.equipped', 'Equipped'), box: T('builds.rt.item_box', 'Item box'), shop: T('save.rt.shop', 'Shop') };
const MODS = ['HeroHealthModifier', 'HeroSpeedModifier', 'HeroDamageModifier', 'HeroCastingModifier', 'HeroAbilityOneModifier', 'HeroAbilityTwoModifier',
  'HeroDefenseHealthModifier', 'HeroDefenseAttackRateModifier', 'HeroDefenseDamageModifier', 'HeroDefenseAreaOfEffectModifier'];
const LEVELS = { BLOCK: T('save.rt.lv_block', 'Blocks writing'), FIX: T('save.rt.lv_fix', 'Repaired on write'), WARN: T('save.rt.lv_warn', 'Warning') };

let save = null, templates = new Map(), selected = null;
let changes = new Map(), gifts = [];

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
const info = path => templates.get(path) || { name: path.split('.').pop(), ref: 0 };
const pending = () => changes.size + gifts.length;

function status() {
  const n = pending();
  $('#status').textContent = n ? T('save.rt.n_unsaved', '{n, plural, one {# unsaved change} other {# unsaved changes}}', { n }) : save?.found ? T('save.rt.saved_at', 'Saved {time}', { time: new Date(save.modified).toLocaleTimeString() }) : T('builds.rt.no_save_yet', 'No save yet');
  $('#status').className = 'pill' + (n ? ' dirty' : '');
  $('#save').disabled = !n;
  $('#giveBtn').disabled = !save?.found;
  $('#undo').disabled = !save?.backups;
}

function row(key, name, sub, icon, level) {
  return el('div', { className: 'row' + (selected === key ? ' sel' : ''), onclick: () => { selected = key; render(); if (window.matchMedia && matchMedia('(max-width: 760px)').matches) document.querySelector('#editor').scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
    el('img', { src: icon ? '/api/icon?ref=' + icon : 'data:,', alt: '', loading: 'lazy' }),
    el('div', { className: 't' }, el('div', { textContent: name }), el('small', { textContent: sub })),
    level ? el('span', { className: 'badge ' + level.toLowerCase(), textContent: level, title: LEVELS[level] }) : null);
}

function renderList() {
  if (!save) return $('#list').replaceChildren(...(window.Forge && Forge.skeleton ? [Forge.skeleton.list(5)] : [el('div', { className: 'note', textContent: T('save.rt.loading', 'Loading your save…') })]));
  if (!save.found) return $('#list').replaceChildren(el('div', { className: 'note', textContent: T('save.rt.no_save_found', 'No hero save found yet.') }), el('div', { className: 'note', textContent: T('save.rt.start_game_save', 'Start the game and let it save once (finish a map or quit to the menu), then press Reload.') }));
  const nodes = [];
  const issues = save.issues || [];
  if (issues.length) {
    const n = l => issues.filter(i => i.level === l).length;
    nodes.push(el('div', { className: 'issues' },
      el('b', { textContent: T('save.rt.checked', "Checked against the game's rules") }),
      el('div', { textContent: [n('BLOCK') && T('save.rt.n_block', '{n} to fix by hand', { n: n('BLOCK') }), n('FIX') && T('save.rt.n_fix', '{n} repaired automatically on write', { n: n('FIX') }), n('WARN') && T('save.rt.n_warn', '{n, plural, one {# warning} other {# warnings}}', { n: n('WARN') })].filter(Boolean).join(' · ') }),
      n('FIX') ? el('button', { textContent: T('save.rt.repair_now', 'Repair now'), disabled: pending() > 0, title: pending() ? T('save.rt.write_first', 'Write or drop your changes first') : T('save.rt.repair_tip', 'Write the save with every automatic repair and nothing else'), onclick: e => run(e.target, () => writeSave({ repair: true })) }) : null));
  }
  nodes.push(el('div', { className: 'note', textContent: T('save.rt.close_before', 'Close the game before writing. If it later shows a corrupt-save message, quit it and press Undo last save.') }));
  nodes.push(el('div', { className: 'group', textContent: T('save.rt.heroes', 'Heroes') }));
  const flag = (target, id) => (save.issues || []).filter(i => i.target === target && i.id === id).reduce((w, i) => w === 'BLOCK' || i.level === 'BLOCK' ? 'BLOCK' : w === 'FIX' || i.level === 'FIX' ? 'FIX' : 'WARN', null);
  for (const h of save.heroes) nodes.push(row('h' + h.id, h.values.HeroName, `${info(h.template).name} · ` + T('save.rt.lvl', 'level {n}', { n: h.values.HeroLevel }), info(h.template).ref, flag('hero', h.id)));
  if (gifts.length) {
    nodes.push(el('div', { className: 'group', textContent: T('save.rt.new_unsaved', 'New (not saved yet)') }));
    gifts.forEach((g, i) => nodes.push(row('g' + i, info(g.template).name, T('save.rt.will_go_box', 'Will go to your item box'), info(g.template).ref)));
  }
  for (const where of ['equipped', 'box', 'shop']) {
    const list = save.items.filter(i => i.where === where);
    if (!list.length) continue;
    nodes.push(el('div', { className: 'group', textContent: WHERE[where] }));
    for (const i of list) nodes.push(row('i' + i.id, i.values.UserEquipmentName.trim() || info(i.template).name,
      T('save.rt.level_of', 'Level {level}/{max}', { level: i.values.Level, max: i.values.MaxEquipmentLevel }), info(i.template).ref, flag('item', i.id)));
  }
  $('#list').replaceChildren(...nodes);
}

// ---------- editor ----------
const toSrgb = c => Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2);
const toHex = c => '#' + c.slice(0, 3).map(x => Math.round(toSrgb(x) * 255).toString(16).padStart(2, '0')).join('');
const fromHex = h => [1, 3, 5].map(i => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));

// limit: highest brightness allowed (hero colors: 2, the game quits to the menu above that)
function field(text, value, set, { limit, maxLength, min, max: hi } = {}) {
  const control = el('div', { className: 'control' });
  if (Array.isArray(value)) {
    let current = value;
    const max = Math.max(...value.slice(0, 3));
    const picker = el('input', { type: 'color', value: toHex(max > 1 ? value.map(x => x / max) : value) });
    const shown = limit ? Math.min(limit, Math.max(0, max > 1 ? max : 1)) : max > 1 || max < 0 ? max : 1;
    const power = el('input', { type: 'number', step: limit ? 0.1 : 0.5, min: limit ? 0 : undefined, max: limit, value: +shown.toFixed(2), title: limit ? T('save.rt.brightness_limit', 'Brightness, 0 to {max}. Above 1 glows.', { max: limit }) : T('save.rt.brightness', 'Brightness. Above 1 glows.') });
    const apply = () => {
      let k = +power.value;
      if (limit) { k = Math.max(0, Math.min(limit, k)); if (+power.value !== k) power.value = k; }
      current = k < 0 ? [k, k, k, current[3]] : [...fromHex(picker.value).map(x => x * k), limit ? 1 : current[3]];
      set(current);
    };
    picker.oninput = () => { if (+power.value <= 0) power.value = 1; apply(); };
    power.oninput = () => power.value !== '' && apply();
    control.append(picker, power);
  } else {
    const isText = typeof value === 'string';
    control.append(el('input', { type: isText ? 'text' : 'number', step: 'any', value, maxLength: maxLength || 200, min, max: hi,
      oninput: e => (isText || e.target.value !== '') && set(isText ? e.target.value : +e.target.value) }));
  }
  return el('div', { className: 'field' }, el('label', { textContent: text }), control, el('span'));
}

function issueList(target, id) {
  const list = (save.issues || []).filter(i => i.target === target && i.id === id);
  return list.length ? el('div', { className: 'issues' }, ...list.map(i => el('div', { className: 'issue ' + i.level.toLowerCase() },
    el('span', { className: 'badge ' + i.level.toLowerCase(), textContent: i.level, title: LEVELS[i.level] }), el('span', { textContent: ` ${i.message} (${i.rule})` })))) : null;
}

function group(title, nodes) {
  return el('details', { open: true }, el('summary', { textContent: title }), el('div', { className: 'body' }, ...nodes));
}

function render() {
  renderList(); status();
  const box = $('#editor');
  if (!selected || !save?.found) return box.replaceChildren(!save ? emptyState({ icon: 'scroll', title: T('save.rt.loading', 'Loading your save…'), compact: true }) : !save.found ? emptyState({ icon: 'shield', title: T('builds.rt.no_hero_title', 'No hero save yet'), text: T('save.rt.empty_text', 'Play until the game saves once (finish a map or quit to the menu), then press Reload. Nothing here changes your save until you press Write to save.'), actions: [{ label: T('builds.reload', 'Reload'), primary: true, onClick: () => $('#reload').click() }] }) : emptyState({ icon: 'gem', title: T('save.rt.pick_title', 'Pick a hero or an item'), text: T('save.rt.pick_text', 'Choose one on the left to edit its stats, or use Give me an item to add something new to your item box.'), actions: [{ label: T('save.rt.give_me', 'Give me an item'), primary: true, onClick: () => $('#giveBtn').click() }] }));
  const kind = selected[0], id = +selected.slice(1);
  const entry = kind === 'h' ? save.heroes[id] : kind === 'i' ? save.items[id] : gifts[id];
  if (!entry) { selected = null; return render(); }
  const template = info(entry.template);

  // the current value, including anything not yet written
  const read = (name, index) => {
    if (kind === 'g') {
      const s = entry.set.find(s => s.field === name && s.index === index);
      return s ? s.value : /Name|Description/.test(name) ? '' : /Override/.test(name) ? [0, 0, 0, 1] : /DrawScale/.test(name) ? 1 : name === 'Level' ? 1 : name === 'MaxEquipmentLevel' ? entry.maxLevel : 0;
    }
    const c = changes.get([kind, id, name, index].join('|'));
    return c ? c.value : index === undefined ? entry.values[name] : entry.values[name][index];
  };
  const write = (name, index, value) => {
    if (kind === 'g') {
      if (name === 'MaxEquipmentLevel') entry.maxLevel = value;
      entry.set = entry.set.filter(s => !(s.field === name && s.index === index)).concat({ field: name, index, value });
    } else changes.set([kind, id, name, index].join('|'), { target: kind === 'h' ? 'hero' : 'item', id, field: name, index, value });
    // setting a level fills in the matching experience
    if (kind === 'h' && name === 'HeroLevel' && value >= 1 && value <= XP.LEVEL_CAP) setExperience(XP.expForLevel(Math.round(value)));
    status();
  };
  const setExperience = xp => {
    write('HeroExperience', undefined, xp);
    const input = $('#xp input');
    if (input) input.value = xp;
  };
  const f = (name, index, text, o) => field(text || label(name), read(name, index), v => { write(name, index, v); if (o?.after) o.after(); }, o);

  const nodes = [el('div', { className: 'title' },
    el('img', { src: '/api/icon?ref=' + template.ref, alt: '' }),
    el('div', {}, el('h2', { textContent: kind === 'h' ? entry.values.HeroName : template.name }), el('div', { className: 'note', textContent: entry.template })))];
  if (kind === 'h') nodes.push(issueList('hero', id));
  if (kind === 'i') nodes.push(issueList('item', id));
  if (kind === 'h') {
    const xpField = f('HeroExperience');
    xpField.id = 'xp';
    const level = read('HeroLevel');
    const wrong = read('HeroExperience') < (level <= 1 ? 0 : XP.expForNext(level - 1));
    const points = el('div', { className: 'note' });
    const showPoints = () => {
      const lvl = Math.round(read('HeroLevel')), spent = MODS.reduce((n, m) => n + (+read(m) || 0), 0), budget = XP.budget(lvl);
      points.textContent = T('save.rt.points_spent', '{spent} of {budget} points spent at level {level}', { spent, budget, level: lvl }) + (spent > budget ? ' — ' + T('save.rt.too_many', "{n} too many: the game would reset this hero's points.", { n: spent - budget }) : spent < budget ? ' ' + T('save.rt.left', '({n} left)', { n: budget - spent }) : '');
      points.className = 'note' + (spent > budget ? ' bad' : '');
    };
    showPoints();
    // spends exactly the level's points: extra points come off the largest stats, spare ones go to Health
    const fit = () => {
      const lvl = Math.round(read('HeroLevel')), budget = XP.budget(lvl);
      const v = MODS.map(m => Math.max(0, Math.round(+read(m) || 0)));
      let over = v.reduce((a, b) => a + b, 0) - budget;
      while (over > 0) { const i = v.indexOf(Math.max(...v)); const take = Math.min(over, v[i]); v[i] -= take; over -= take; }
      if (over < 0) v[0] -= over;
      MODS.forEach((m, i) => { if (v[i] !== read(m)) write(m, undefined, v[i]); });
      render();
    };
    nodes.push(group(T('save.rt.g_hero', 'Hero'), [f('HeroName', undefined, undefined, { maxLength: 32 }), f('HeroLevel', undefined, undefined, { min: 1, max: XP.LEVEL_CAP, after: showPoints }), xpField, f('ManaPower', undefined, undefined, { min: 0 }),
      el('div', { className: 'note', textContent: T('save.rt.level_note', 'Changing the level (1 to {max}) fills in the experience for you.', { max: XP.LEVEL_CAP }) }),
      wrong && el('button', { textContent: T('save.rt.xp_low', 'Experience is too low for level {level}. Fix it', { level }), onclick: () => { setExperience(XP.expForLevel(level)); render(); } })]));
    nodes.push(group(T('builds.rt.stat_points', 'Stat points'), [points, ...MODS.map(n => f(n, undefined, undefined, { min: 0, after: showPoints })),
      el('button', { textContent: T('save.rt.spend_exact', 'Spend exactly the points of this level'), onclick: fit })]));
    nodes.push(group(T('save.rt.g_colors', 'Colors (0 to 2; above 1 glows)'), [...['C1', 'c2', 'C3'].map(n => f(n, undefined, undefined, { limit: 2 })),
      el('div', { className: 'note', textContent: T('save.rt.color_note', 'The game sends a hero back to the main menu if a color channel is above 2 or below 0, so colors stay in that range.') })]));
  } else {
    const itemRows = ['UserEquipmentName', 'Level', 'MaxEquipmentLevel', 'WeaponDrawScaleMultiplier'].map(n => f(n));
    if (kind === 'g') itemRows.push(field(T('save.rt.level_req', 'Level requirement'), entry.levelRequirement, v => { entry.levelRequirement = v; status(); }, { min: 1, max: 90 }));
    nodes.push(group('Item', itemRows));
    nodes.push(group(T('save.rt.g_hero_stats', 'Hero stats'), STATS.slice(1).map((n, i) => f('StatModifiers', i + 1, n))));
    nodes.push(group(T('save.rt.g_bonuses', 'Weapon and pet bonuses'), ['WeaponDamageBonus', 'WeaponAltDamageBonus', 'WeaponAdditionalDamageAmount', 'WeaponNumberOfProjectilesBonus', 'WeaponSpeedOfProjectilesBonus',
      'WeaponShotsPerSecondBonus', 'WeaponClipAmmoBonus', 'WeaponReloadSpeedBonus', 'WeaponKnockbackBonus', 'WeaponChargeSpeedBonus', 'WeaponBlockingBonus'].map(n => f(n))));
    nodes.push(group(T('save.rt.g_resist', 'Resistances'), RESIST.map((n, i) => f('DamageReductionPercentage', i, n))));
    nodes.push(group(T('save.rt.g_colors_exp', 'Colors (experimental)'), ['PrimaryColorOverride', 'SecondaryColorOverride'].map(n => f(n))));
    if (kind === 'g') nodes.push(el('button', { textContent: T('save.rt.remove_from_list', 'Remove from list'), onclick: () => { gifts.splice(id, 1); selected = null; render(); } }));
  }
  box.replaceChildren(...nodes.filter(Boolean)); // issueList() is null when there are no issues
}

// ---------- give ----------
function renderGive() {
  const q = $('#giveSearch').value.trim().toLowerCase();
  const found = [...templates.values()].filter(t => t.category !== 'hero' && (!q || (t.name + ' ' + t.path + ' ' + t.category).toLowerCase().includes(q))).slice(0, 60);
  $('#giveList').replaceChildren(...found.map(t => {
    const r = row('', t.name, `${t.category} · ${t.path.split('.').pop()}`, t.ref);
    r.onclick = () => {
      gifts.push({ template: t.path, maxLevel: 100, levelRequirement: 1, set: [] });
      selected = 'g' + (gifts.length - 1);
      $('#give').close(); render();
    };
    return r;
  }));
}
$('#giveBtn').onclick = () => { $('#giveSearch').value = ''; renderGive(); $('#give').showModal(); };
$('#giveSearch').oninput = renderGive;
$('#giveClose').onclick = () => $('#give').close();

async function load() {
  const fresh = await api('/api/save');
  changes = new Map(); gifts = []; selected = null;
  save = fresh;
  if (save.found) $('#file').textContent = save.file;
  render();
}
async function run(button, fn) {
  button.disabled = true;
  document.querySelector('main').inert = true; // no typing while the save is in flight
  try { await fn(); } catch (e) { toast(e.message, true); }
  document.querySelector('main').inert = false;
  button.disabled = false; status();
}
$('#reload').onclick = e => run(e.target, async () => { if (!pending() || await ask(T('save.rt.drop_msg', 'Your unsaved changes on this page will be lost.'), T('save.rt.drop_title', 'Drop your unsaved changes?'), T('save.rt.drop_label', 'Drop changes'), true)) await load(); });
// Writes; problems the user may accept are confirmed first, automatic repairs are reported.
async function writeSave(extra = {}) {
  const body = { version: save.version, changes: [...changes.values()], give: gifts, ...extra };
  let r;
  try { r = await api('/api/save', body); } catch (e) {
    if (!e.data?.overridable || !(await ask(e.message + '\n\n' + T('save.rt.write_anyway_msg', 'The save is backed up first, and "Undo last save" puts it back.'), T('save.rt.write_anyway_title', 'Write anyway?'), T('save.rt.write_anyway', 'Write anyway')))) throw e;
    r = await api('/api/save', { ...body, override: true });
  }
  await load();
  const fixes = (r.report || []).filter(i => i.level === 'FIX' && (i.touched || i.isNew || extra.repair || i.rule === 'H1'));
  toast(fixes.length ? T('save.rt.written_repaired', 'Written. Repaired: {list}', { list: fixes.map(i => i.message).join(' ') }) : T('save.rt.written', 'Written to your save. Start the game to check it.'), !!fixes.length);
}
$('#save').onclick = e => run(e.target, () => writeSave());
$('#undo').onclick = e => run(e.target, async () => {
  if (!(await ask(T('save.rt.undo_msg', 'Put your save back to how it was before the last write? Progress made since then is lost.'), T('save.rt.undo_title', 'Undo the last save?'), T('save.rt.undo_label', 'Undo last save'), true))) return;
  await api('/api/save/undo', {});
  await load();
  toast(T('save.rt.restored', 'Previous save restored.'));
});
// ---------- 32-bit / 64-bit sync ----------
let syncState = null;
const when = ms => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function sideCard(b, s, newer) {
  const kids = [el('h4', { textContent: b + '-bit' + (newer === b ? '  (newer)' : '') })];
  if (!s.present) kids.push(el('small', { textContent: s.broken ? T('save.rt.unreadable', 'Could not be read: {error}', { error: s.error }) : T('builds.rt.no_hero_title', 'No hero save yet') }));
  else {
    for (const h of s.heroes) kids.push(el('div', { className: 'hero' }, el('span', { textContent: `${h.name} · ${h.class}` }), el('span', { textContent: T('save.rt.lvl_xp', 'level {level} · {xp} xp', { level: h.level, xp: h.xp.toLocaleString() }) })));
    kids.push(el('small', { textContent: T('save.rt.items_line', 'Items: {a} worn, {b} in the box, {c} in the shop', { a: s.items.equipped, b: s.items.box, c: s.items.shop }) }));
    kids.push(el('small', { textContent: T('save.rt.saved_when', 'Saved {when}', { when: when(s.modified) }) + ' · ' + (s.size / 1024).toFixed(1) + ' KB · ' + s.hash, title: s.file }));
    const odd = s.copies.filter(c => !c.same);
    if (odd.length) kids.push(el('small', { className: 'note bad', textContent: T('save.rt.other_copies', 'Other copies differ: {list} (they are rewritten by a sync)', { list: odd.map(c => c.file.split('/').slice(-2).join('/')).join(', ') }) }));
  }
  return el('div', { className: 'side' }, ...kids);
}
function renderSync() {
  const st = syncState, d = $('#sync');
  const busy = st.running || pending() > 0;
  const verdict = !st.both ? T('save.rt.only_one', 'Only one build has a hero save.') : st.identical ? T('save.rt.identical', 'The two saves hold exactly the same heroes and items.') :
    st.newer === 'tie' ? T('save.rt.tie', 'The two saves differ and were written at the same time.') : T('save.rt.newer', 'The two saves differ. The {build}-bit one was saved last.', { build: st.newer });
  const nodes = [el('h3', { textContent: T('save.rt.sync_title', 'Sync 32-bit and 64-bit saves') }),
    el('div', { className: 'note', textContent: T('save.rt.sync_note', 'Each build keeps its own hero save. The format is the same, so they can be made equal. Every sync backs up both builds first, writes all copies (.dun, .dun.bak, SteamData), reads them back and compares. "Undo last sync" puts the files back.') }),
    el('div', { className: 'sides' }, sideCard('32', st.sides['32'], st.newer), sideCard('64', st.sides['64'], st.newer)),
    el('div', { className: 'verdict ' + (st.identical ? 'same' : 'differ'), textContent: verdict })];
  if (st.running) nodes.push(el('div', { className: 'note bad', textContent: T('save.rt.sync_running', 'Dungeon Defenders is running (either build). Close it first; a running game would overwrite the synced saves.') }));
  if (pending() > 0) nodes.push(el('div', { className: 'note bad', textContent: T('save.rt.sync_unsaved', 'You have unsaved changes on this page. Write or drop them first.') }));
  if (st.both && !st.identical) {
    if (st.merge?.possible) {
      const taken = st.merge.heroes.filter(h => h.was).map(h => T('save.rt.taken', '{name} from the {build}-bit save (level {level}, {xp} xp)', { name: h.name, build: h.takenFrom, level: h.level, xp: h.xp.toLocaleString() }));
      nodes.push(el('div', { className: 'note', textContent: T('save.rt.merge_note', 'Merge: {heroes}; {items}. Matching is by hero name and class, items by item id. Items you sold on one side can come back. The shop shelves and the rest of the file come from the {base}-bit save.', { heroes: taken.length ? T('save.rt.merge_takes', 'takes {list}', { list: taken.join(', ') }) : T('save.rt.merge_keeps', 'keeps every hero as it is'), items: st.merge.itemsAdded ? T('save.rt.merge_adds', '{n, plural, one {adds # item the other build had} other {adds # items the other build had}}', { n: st.merge.itemsAdded }) : T('save.rt.merge_none', 'no items to add'), base: st.merge.base }) }));
    } else nodes.push(el('div', { className: 'note bad', textContent: (st.merge?.reason || T('save.rt.merge_impossible', 'Merge is not possible.')) + ' ' + T('save.rt.use_copy', 'Use one of the copy buttons.') }));
    for (const [dir, list] of Object.entries(st.loss || {})) if (list.length) nodes.push(el('div', { className: 'note', textContent: T('save.rt.would_lose', 'Copying {from}-bit over {to}-bit would lose: {list}', { from: dir.slice(0, 2), to: dir.slice(-2), list: list.join(' ') }) }));
  }
  const go = (label, body, cls, extra) => el('button', { className: cls || '', textContent: label, disabled: busy || !st.both && !(body.direction !== 'auto' && st.sides[body.direction.slice(0, 2)].present), title: extra || '',
    onclick: e => syncRun(e.target, body) });
  nodes.push(el('div', { className: 'actions' },
    go(T('save.rt.merge', 'Merge (keep the best of both)'), { direction: 'auto', mode: 'merge' }, 'primary', T('save.rt.merge_tip', 'Per hero the more advanced one, item boxes united')),
    go(T('save.rt.make_match', 'Make both match the newer one'), { direction: 'auto', mode: 'newest' }, '', T('save.rt.make_match_tip', 'Copies the newer save over the older one')),
    go(T('save.rt.copy_32_64', 'Copy 32-bit to 64-bit'), { direction: '32to64', mode: 'newest' }),
    go(T('save.rt.copy_64_32', 'Copy 64-bit to 32-bit'), { direction: '64to32', mode: 'newest' }),
    el('button', { textContent: T('save.rt.undo_sync', 'Undo last sync'), disabled: st.running || !st.canUndo, title: st.lastSync ? T('save.rt.last', 'Last: {what} ({mode})', { what: st.lastSync.at ? when(st.lastSync.at) : st.lastSync.name, mode: st.lastSync.mode || '' }) : T('save.rt.nothing_undo', 'Nothing to undo'), onclick: e => syncUndo(e.target) })));
  nodes.push(el('label', { className: 'toggle', style: 'display:inline-flex', title: T('save.rt.auto_tip', 'Adds a check to "Play with Live Editing.bat" and "Play 64-bit with Mods.bat": before the game starts they merge the two saves (needs Node.js). Off by default.') },
    el('input', { type: 'checkbox', checked: st.autoSync, onchange: e => run(e.target, async () => { const r = await api('/api/sync/auto', { on: e.target.checked }); syncState.autoSync = r.autoSync; toast(r.autoSync ? T('save.rt.auto_on', 'Automatic sync before starting the game: on') : T('save.rt.auto_off', 'Automatic sync before starting the game: off')); }) }),
    ' Sync automatically when I start the game with the .bat files'));
  nodes.push(el('div', { className: 'presets' }, el('button', { textContent: T('ui.close', 'Close'), onclick: () => d.close() })));
  d.replaceChildren(...nodes);
}
function syncHint(s) { const differs = s.both && !s.identical; $('#syncBtn').textContent = differs ? T('save.rt.sync_btn_differs', 'Sync 32/64-bit (differs)') : T('save.rt.sync_btn', 'Sync 32/64-bit'); $('#syncBtn').style.color = differs ? 'var(--gold)' : ''; }
async function syncRefresh() { syncState = await api('/api/sync'); syncHint(syncState); renderSync(); }
async function syncRun(btn, body) {
  btn.disabled = true;
  try {
    let r;
    try { r = await api('/api/sync', body); }
    catch (e) {
      if (e.data?.overridable !== 'loss' || !(await ask(e.message + '\n\n' + (e.data.issues || []).join('\n') + '\n\n' + T('save.rt.loss_msg', 'Both builds are backed up first, and "Undo last sync" puts them back.'), T('workshop.rt.continue_anyway', 'Continue anyway'), T('ui.continue', 'Continue')))) throw e;
      r = await api('/api/sync', { ...body, acceptLoss: true });
    }
    toast(r.action === 'none' ? r.reason : T('save.rt.synced', 'Synced ({how}), {n, plural, one {# file} other {# files}} written and checked. Backup: {backup}', { how: r.action === 'merge' ? T('save.rt.merged', 'merged') : T('save.rt.copied_over', 'copied {from}-bit over {to}-bit', { from: r.from, to: r.from === '32' ? '64' : '32' }), n: r.files.length, backup: r.backup || '-' }));
    await load();
  } catch (e) { toast(e.message, true); }
  await syncRefresh().catch(() => {});
}
async function syncUndo(btn) {
  btn.disabled = true;
  try {
    try { await api('/api/sync/undo', {}); }
    catch (e) {
      if (e.data?.overridable !== 'changed' || !(await ask(e.message + '\n\n' + (e.data.issues || []).join('\n') + '\n\n' + T('save.rt.progress_lost', 'That progress will be lost.'), T('save.rt.undo_anyway_title', 'Undo anyway?'), T('save.rt.undo_anyway', 'Undo anyway'), true))) throw e;
      await api('/api/sync/undo', { force: true });
    }
    toast(T('save.rt.sync_undone', 'Last sync undone; the saves are back as they were.'));
    await load();
  } catch (e) { toast(e.message, true); }
  await syncRefresh().catch(() => {});
}
$('#syncBtn').onclick = async () => { try { await syncRefresh(); $('#sync').showModal(); } catch (e) { toast(e.message, true); } };
// a hint on the button when the two builds differ
api('/api/sync').then(syncHint).catch(() => {});
window.onbeforeunload = e => { if (pending()) e.preventDefault(); };
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!$('#save').disabled) $('#save').click(); } });
whenUI(() => { if (window.Forge && Forge.registerShortcut) Forge.registerShortcut({ keys: ['Ctrl', 'S'], label: T('save.rt.sc_write', 'Write changes to the save'), group: T('ui.g.page', 'This page') }); if (!pending()) render(); });

(async () => {
  try {
    const data = await api('/api/items');
    templates = new Map(data.items.map(i => [i.path, i]));
    await load();
  } catch (e) { toast(e.message, true); }
})();
