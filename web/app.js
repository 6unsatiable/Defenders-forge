'use strict';
const $ = s => document.querySelector(s);
const T = (k, d, v) => Forge.t(k, d, v);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
};

const STATS = ['', 'Hero Health', 'Hero Speed', 'Hero Damage', 'Casting Rate', 'Ability 1', 'Ability 2', 'Defense Health', 'Defense Attack Rate', 'Defense Damage', 'Defense Area'];
const CATS = [['all', 'All'], ['weapon', 'Weapons'], ['hero', 'Heroes'], ['armor', 'Armor'], ['pet', 'Pets'], ['accessory', 'Accessories'], ['modded', 'Modded']];
const LABELS = {
  UserEquipmentName: 'Custom name', EquipmentName: 'Base name', EquipmentDescription: 'Description',
  MaxEquipmentLevel: 'Max upgrade level', MinimumSellWorth: 'Minimum sell value', weaponType: 'Usable by',
  BaseDamage: 'Base damage', WeaponDrawScaleMultiplier: 'Size', WeaponDrawScaleGlobalMultiplier: 'Size (global)',
};
const label = n => LABELS[n] || n.replace(/^b(?=[A-Z])/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
const pretty = v => String(v).replace(/^(EQT|EWT_WEAPON|LU)_/, '').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());

// Fields offered in the curated groups even when the item does not set them yet.
const GROUPS = {
  equipment: [
    ['Identity', ['UserEquipmentName', 'EquipmentName', 'EquipmentDescription', 'weaponType', 'EquipmentType', 'MaxEquipmentLevel', 'MinimumSellWorth']],
    ['Hero stats', 'stats'],
    ['Weapon bonuses', ['WeaponDamageBonus', 'WeaponAltDamageBonus', 'WeaponAdditionalDamageType', 'WeaponAdditionalDamageAmount', 'WeaponNumberOfProjectilesBonus', 'WeaponSpeedOfProjectilesBonus', 'WeaponShotsPerSecondBonus', 'WeaponClipAmmoBonus', 'WeaponReloadSpeedBonus', 'WeaponKnockbackBonus', 'WeaponChargeSpeedBonus', 'WeaponBlockingBonus']],
    ['Pet behaviour', ['ProjectileTemplate', 'ProjectileShootInterval', 'ProjectileDamageMultiplier', 'AbsoluteDamageMultiplier', 'TargetRange', 'MeleeRange', 'MeleeHitRadius', 'MeleeDamageMomentum', 'TheFamiliarMesh']],
    ['Colors', 'colors'],
    ['Appearance', ['WeaponDrawScaleMultiplier', 'WeaponDrawScaleGlobalMultiplier', 'IconScaleMultiplier', 'EquipmentIconMat']],
  ],
  weapon: [
    ['Damage & firing', ['BaseDamage', 'WeaponDamageMultiplier', 'ProjectileTemplate', 'FireIntervalMultiplier', 'FireInterval', 'BaseShotsPerSecond', 'BaseTotalAmmo', 'BaseReloadSpeed', 'ReloadSpeedMultiplier', 'ProjectileSpawnOffset']],
  ],
  hero: [
    ['Identity', ['HeroClassDisplayName', 'HeroClassDescription', 'HeroDefaultWeaponTemplate', 'ClassNameColor', 'PlayerTemplate']],
    ['Colors & glow', 'herocolors'],
    ['Health & damage growth', ['HeroHealthLinearFactor', 'HeroHealthExponentialFactor', 'StatMultFull_HeroDamage', 'StatExpFull_HeroDamage', 'StatExpInitial_HeroDamage', 'bIsMeleeHero']],
  ],
  pawn: [
    ['Body & movement', ['Health', 'PlayerGroundSpeed', 'JumpZ', 'AirControl', 'DrawScale', 'NightmareModePlayerHealthMultiplier', 'SelectHeroMeshScale']],
    ['Mana & effects', ['ManaTokenAttractionRadius', 'ManaTokenAttractionForce', 'TimeOfTotalRepair', 'RespawnEffect', 'LevelUpCompleteEmitterTemplate']],
  ],
  ability: [],
  material: [['Glow & shader values', 'material']],
  projectile: [
    ['Projectile', ['ProjectileDamage', 'DamageRadius', 'Speed', 'MaxSpeed', 'MomentumTransfer', 'MyDamageType', 'LifeSpan', 'DrawScale']],
  ],
};
const PETS = new Set(['Pet behaviour']);

let items = [], current = null, view = null, tab = 0, cat = 'all', edited = new Set(), installed = false;
let colorPick = [0, 0], filterText = '';
const viewer = new Viewer($('#gl'));
const openState = {};

// Toasts, dialogs and empty states come from the shared design system (ui.js, loaded by nav.js); plain fallbacks keep the page usable without it.
function toast(msg, bad) {
  if (window.Forge && Forge.toast) return Forge.toast(msg, bad === true ? 'bad' : bad ? bad : 'ok');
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
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function liveReport(r, quiet) {
  if (!r) return;
  if (r.error) return toast(T('items.rt.live_error', 'Live: {msg}', { msg: r.error }), true);
  if (r.skipped.length) {
    const first = r.skipped[0];
    return toast(T('items.rt.live_partial', 'Live: {sent} sent, {skipped} could not be ({property}: {reason})', { sent: r.done.length, skipped: r.skipped.length, property: first.property, reason: first.reason }), true);
  }
  if (r.done.length && !quiet) toast(T('items.rt.live_sent', 'Live: {n, plural, one {# change} other {# changes}} sent to the game', { n: r.done.length }));
}
function setStatus(s) {
  $('#liveBtn').textContent = s.live ? T('items.rt.live_on', 'Live: on') : T('items.rt.live_off', 'Live: off');
  $('#liveBtn').classList.toggle('on', !!s.live);
  liveReport(s.liveResult, true);
  edited = new Set(s.edited); installed = s.installed;
  const p = $('#status');
  const parts = [edited.size && `${edited.size} object${edited.size > 1 ? 's' : ''} modded`, s.rulesPending && `${s.rulesPending} old ini value${s.rulesPending > 1 ? 's' : ''} to put back`].filter(Boolean);
  p.textContent = parts.length ? parts.join(' + ') + (installed ? ' · installed' : ' · not applied yet') : installed ? 'Mods installed' : 'Original game';
  p.className = 'pill ' + (installed ? 'live' : parts.length ? 'dirty' : '');
}

// ---------- library ----------
function renderList() {
  const q = $('#search').value.trim().toLowerCase();
  const shown = items.filter(i => (cat === 'all' || (cat === 'modded' ? edited.has(i.path) : i.category === cat)) &&
    (!q || (i.name + ' ' + i.path).toLowerCase().includes(q)));
  $('#list').replaceChildren(...(shown.length ? [] : [emptyState({ icon: 'search', compact: true, title: cat === 'modded' && !q ? T('items.rt.no_edits', 'No edits yet') : T('items.rt.no_match', 'No items match'), text: cat === 'modded' && !q ? T('items.rt.no_edits_text', 'Items you change show up here.') : T('items.rt.no_match_text', 'Try a different word, or show all categories.'), actions: [{ label: T('items.rt.clear_filters', 'Clear search and filters'), onClick: () => { $('#search').value = ''; cat = 'all'; renderList(); $('#search').focus(); } }] })]), ...shown.map(i => {
    const row = el('div', { className: 'row' + (current === i.ref ? ' sel' : ''), onclick: () => select(i.ref) },
      el('img', { loading: 'lazy', src: i.hasIcon ? '/api/icon?ref=' + i.ref : 'data:,', alt: '' }),
      el('div', { className: 't' }, el('div', { textContent: i.name }), el('small', { textContent: i.path.split('.').pop(), title: i.path })),
      edited.has(i.path) && el('span', { className: 'dot', title: 'Modded' }));
    row.dataset.ref = i.ref;
    return row;
  }));
  $('#cats').replaceChildren(...CATS.map(([id, name]) => el('button', {
    className: 'chip' + (cat === id ? ' on' : ''),
    textContent: name + (id === 'all' || id === 'modded' ? '' : ' ' + items.filter(i => i.category === id).length),
    onclick: () => { cat = id; $('#list').scrollTop = 0; renderList(); },
  })));
}

async function select(ref) {
  current = ref; tab = 0; colorPick = [0, 0]; costumeIndex = 0;
  document.querySelectorAll('.row').forEach(r => r.classList.toggle('sel', +r.dataset.ref === ref));
  try {
    const v = await api('/api/item?ref=' + ref);
    if (current !== ref) return;
    view = v;
    viewer.reset();
    renderInspector(); renderCard();
    await loadMesh(true);
  } catch (e) { toast(e.message, true); }
}

let meshKey = '';
async function loadMesh(force) {
  const m = meshOf();
  const key = m ? m.ref + ':' + m.materials.join() : '';
  updateViewer();
  if (key === meshKey && !force) return;
  meshKey = key;
  if (!m) { viewer.load(null); $('#viewMsg').textContent = T('items.rt.no_model', 'This item has no 3D model — see its icon below'); return; }
  $('#viewMsg').textContent = T('items.rt.loading_model', 'Loading model…');
  try {
    const mesh = await api(`/api/mesh?ref=${m.ref}&mats=${m.materials.join()}`);
    if (key !== meshKey) return;
    await viewer.load(mesh);
    $('#viewMsg').textContent = viewer.gl ? '' : '3D preview needs WebGL2';
  } catch (e) { viewer.load(null); $('#viewMsg').textContent = e.message; }
}

const prop = (obj, name, index = 0) => obj.props.find(p => p.name === name && p.index === index);
const val = (name, index = 0, fallback = 0) => prop(view.main, name, index)?.value ?? fallback;

// Linear -> display
const toSrgb = c => Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2);
const toHex = c => '#' + c.slice(0, 3).map(x => Math.round(toSrgb(x) * 255).toString(16).padStart(2, '0')).join('');
// like toSrgb, but keeps values above 1 so glow shows
const show = c => Math.pow(Math.max(0, c), 1 / 2.2);
const fromHex = h => [1, 3, 5].map(i => +Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2).toFixed(5));

const isHero = () => view?.item.category === 'hero';
let costumeIndex = 0;
const costume = () => view.costumes?.[Math.min(costumeIndex, view.costumes.length - 1)];
const meshOf = () => isHero() ? costume()?.mesh : view.mesh;
function currentColors() {
  return ['PrimaryColorSets', 'SecondaryColorSets'].map((n, i) => {
    const list = prop(view.main, n)?.value || [];
    return list[Math.min(colorPick[i], list.length - 1)] || [1, 1, 1, 1];
  });
}
// Size relative to the unmodified item, so edits are visible.
const baseScale = new Map();
function updateViewer() {
  viewer.hero = isHero();
  let size, colors;
  if (viewer.hero) {
    const pawn = view.linked.find(l => l.label === 'Player')?.view;
    size = (pawn && prop(pawn, 'DrawScale')?.value) || 1;
    colors = costume()?.colors || [];
    if (!baseScale.has(current)) baseScale.set(current, 1);
  } else {
    colors = currentColors();
    size = val('WeaponDrawScaleMultiplier', 0, 1) * val('WeaponDrawScaleGlobalMultiplier', 0, 1) * (view.mesh?.scale || 1);
  }
  const [a, b, c] = [0, 1, 2].map(i => (colors[i] || [1, 1, 1]).slice(0, 3).map(show));
  viewer.primary = a; viewer.secondary = b; viewer.third = c;
  // soft halo around over-bright colours
  const hot = [a, b, c].slice(0, viewer.hero ? 3 : 2).reduce((m, x) => Math.max(...x) > Math.max(...m) ? x : m);
  const power = viewer.opts.tint ? Math.max(0, Math.max(...hot) - 1) : 0;
  $('#gl').style.filter = power ? `drop-shadow(0 0 ${Math.min(34, 8 + power * 9)}px rgb(${hot.map(x => Math.round(255 * Math.max(0, x) / Math.max(...hot)))}))` : '';
  if (!baseScale.has(current)) baseScale.set(current, size || 1);
  viewer.scale = Math.max(0.05, Math.min(5, size / baseScale.get(current)));
  drawIcon();
}

// ---------- icon + tooltip ----------
const images = new Map();
function image(ref) {
  if (!images.has(ref)) images.set(ref, (async () => {
    const res = await fetch('/api/texture?ref=' + ref);
    return res.ok ? createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' }) : null;
  })());
  return images.get(ref);
}
let iconToken;
async function drawIcon() {
  const canvas = $('#iconCanvas');
  if (!canvas || !view) return;
  const token = iconToken = Symbol();
  const base = view.icon.find(t => t.param === 'EquipmentIcon') || view.icon[0];
  const layer = view.icon.find(t => t.param === 'EquipmentIconColorLayers');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const [a, b] = base ? await Promise.all([image(base.ref), layer ? image(layer.ref) : null]) : [];
  if (token !== iconToken) return;
  ctx.clearRect(0, 0, 128, 128);
  if (!a) return;
  ctx.drawImage(a, 0, 0, 128, 128);
  if (!b || !viewer.opts.tint) return;
  const px = ctx.getImageData(0, 0, 128, 128);
  const off = new OffscreenCanvas(128, 128).getContext('2d', { willReadFrequently: true });
  off.drawImage(b, 0, 0, 128, 128);
  const m = off.getImageData(0, 0, 128, 128).data;
  const colors = [viewer.primary, viewer.secondary];
  for (let i = 0; i < px.data.length; i += 4) for (let c = 0; c < 2; c++) {
    const w = m[i + c];
    if (w) for (let k = 0; k < 3; k++) px.data[i + k] = Math.min(255, px.data[i + k] + 1.6 * w * colors[c][k]);
  }
  ctx.putImageData(px, 0, 0);
}

let lastStats = new Map();
function renderHeroCard() {
  const pawn = view.linked.find(l => l.label === 'Player')?.view;
  const canvas = $('#iconCanvas') || el('canvas', { id: 'iconCanvas', width: 128, height: 128 });
  const stats = pawn ? [['Base health', 'Health'], ['Move speed', 'PlayerGroundSpeed'], ['Jump', 'JumpZ'], ['Size', 'DrawScale']]
    .map(([n, k]) => [n, prop(pawn, k)?.value]).filter(s => s[1] !== undefined) : [];
  $('#card').hidden = false;
  $('#card').replaceChildren(canvas, el('div', { className: 'tip' },
    el('h2', { textContent: val('HeroClassDisplayName', 0, view.item.name) }),
    el('div', { className: 'sub', textContent: 'Hero class · ' + view.main.path }),
    el('div', { className: 'desc', textContent: val('HeroClassDescription', 0, '') }),
    el('div', { className: 'stats' }, ...stats.map(([n, v]) => el('span', { className: 'stat', textContent: n }, el('b', { textContent: v }))))));
  drawIcon();
}
function renderCard() {
  if (isHero()) return renderHeroCard();
  const m = view.main;
  const name = val('UserEquipmentName', 0, '').trim() || val('EquipmentName', 0, '') || view.item.name;
  const type = val('EquipmentType', 0, 'EQT_WEAPON');
  const who = val('weaponType', 0, '');
  const stats = [];
  const add = (n, v, signed = true) => { if (v) stats.push([n, signed && v > 0 ? '+' + v : String(v), v < 0]); };
  const weapon = view.linked.find(l => l.label === 'Weapon');
  if (weapon) add('Base damage', prop(weapon.view, 'BaseDamage')?.value, false);
  add('Damage', val('WeaponDamageBonus'));
  add('Alt damage', val('WeaponAltDamageBonus'));
  add('Elemental', val('WeaponAdditionalDamageAmount'));
  add('Projectiles', val('WeaponNumberOfProjectilesBonus'));
  add('Shot speed', val('WeaponSpeedOfProjectilesBonus'));
  add('Fire rate', val('WeaponShotsPerSecondBonus'));
  STATS.forEach((n, i) => { if (i) add(n, val('StatModifiers', i)); });
  add('Max level', val('MaxEquipmentLevel'), false);
  const seen = lastStats.ref === current ? lastStats : null;
  const canvas = $('#iconCanvas') || el('canvas', { id: 'iconCanvas', width: 128, height: 128 });
  const card = $('#card');
  card.hidden = false;
  card.replaceChildren(canvas, el('div', { className: 'tip' },
    el('h2', { textContent: name }),
    el('div', { className: 'sub', textContent: [pretty(type), type === 'EQT_WEAPON' && who ? pretty(who) : '', m.path].filter(Boolean).join(' · ') }),
    el('div', { className: 'desc', textContent: val('EquipmentDescription', 0, '') }),
    el('div', { className: 'stats' }, ...stats.map(([n, v, neg]) => el('span', { className: 'stat' + (seen && seen.get(n) !== v ? ' flash' : ''), textContent: n }, el('b', { textContent: v, className: neg ? 'neg' : '' }))))));
  lastStats = new Map(stats.map(s => [s[0], s[1]]));
  lastStats.ref = current;
  drawIcon();
}

// ---------- editing ----------
// Edits are queued so they reach the server in order.
let queue = Promise.resolve();
const pending = new Map(); // edits still waiting out their typing delay
const flush = () => [...pending.values()].forEach(p => { clearTimeout(p.timer); p.send(); });
const cancel = () => { pending.forEach(p => clearTimeout(p.timer)); pending.clear(); };
function change(obj, path, value, { rerender = false, delay = 0 } = {}) {
  const key = obj.path + JSON.stringify(path);
  clearTimeout(pending.get(key)?.timer);
  const ref = current;
  const send = () => {
    pending.delete(key);
    queue = queue.then(async () => {
      try {
        const r = await api('/api/edit', { item: ref, changes: [{ object: obj.path, path, value }] });
        refresh(r, ref, rerender);
      } catch (e) { toast(e.message, true); if (current === ref) renderInspector(); }
    });
  };
  pending.set(key, { send, timer: setTimeout(send, delay) });
}
// Run fn once every typed change has reached the server, so it sees current values.
function settled(fn) {
  const ref = current;
  flush();
  queue = queue.then(() => { if (current === ref) fn(); });
}
function refresh(r, ref, rerender) {
  const had = edited.size;
  setStatus(r);
  if (had !== edited.size) renderList();
  if (current !== ref || !r.view) return;
  view = r.view;
  renderCard(); loadMesh();
  const thumb = document.querySelector(`.row[data-ref="${ref}"] img`);
  if (thumb) thumb.src = `/api/icon?ref=${ref}&v=${Date.now()}`;
  if (rerender) renderInspector(); else markModified();
}
function markModified() {
  const objs = tabList().map(l => l.view);
  document.querySelectorAll('.field[data-key], .colorline[data-key]').forEach(f => {
    const o = objs[tab];
    if (o && o.modified.includes(f.dataset.key)) { f.classList.add('modified'); f.classList.remove('inherited'); }
  });
}
function changeMany(obj, changes) {
  const ref = current;
  queue = queue.then(async () => refresh(await api('/api/edit', { item: ref, changes: changes.map(c => ({ object: obj.path, ...c })) }), ref, true))
    .catch(e => toast(e.message, true));
}

// ---------- colours, glow ----------
const scaled = (c, k) => [c[0] * k, c[1] * k, c[2] * k, c[3]];
const vivid = (c, k) => {
  const max = Math.max(c[0], c[1], c[2]);
  return max < 0.02 ? [0, k, k, c[3]] : scaled(c, k / max);
};
const PRESETS = [
  ['Glow', c => vivid(c, 4), 'Same hue, four times brighter than white'],
  ['Super glow', c => vivid(c, 25), 'Very strong bloom'],
  ['Retro neon', c => vivid(c, 784), 'The value old color mods used for blinding neon'],
  ['White hot', c => [15, 15, 15, c[3]], ''],
  ['Black', c => [0, 0, 0, c[3]], ''],
  ['Pitch black', c => [-1e6, -1e6, -1e6, c[3]], 'Huge negative values, like the classic void characters'],
  ['Hot pink', c => [12, 0, 6, c[3]], ''],
  ['Toxic', c => [0.5, 14, 0, c[3]], ''],
  ['Ice', c => [0, 5, 14, c[3]], ''],
];
const presetBar = apply => el('div', { className: 'presets' }, ...PRESETS.map(([name, fn, help]) => el('button', { textContent: name, title: help, onclick: () => apply(fn) })));
// Hero colors end up on heroes, and the game quits to the main menu when a hero color channel
// is above 2 or below 0 (DunDefPlayer.SetMyCustomColors). Item colors are not affected.
const HERO_MAX = 2;
const heroSafe = fn => c => { const n = fn(c); return [...n.slice(0, 3).map(x => Math.max(0, Math.min(HERO_MAX, x))), n[3]]; };

// One colour with picker and brightness; brightness above 1 is what makes things glow.
function colorLine(obj, text, value, path, preview, limit) {
  const max = Math.max(...value.slice(0, 3));
  const picker = el('input', { type: 'color', title: 'Pick a colour',  value: toHex(max > 1 ? scaled(value, 1 / max) : value) });
  const start = limit ? Math.min(limit, max > 1 ? max : 1) : max > 1 || max < 0 ? max : 1;
  const power = el('input', { type: 'number', step: limit ? 0.1 : 0.5, min: limit ? 0 : undefined, max: limit, value: +start.toFixed(2), title: limit ? `Brightness, 0 to ${limit}. Above 1 glows.` : 'Brightness. Above 1 glows.' });
  const apply = () => {
    let k = power.value === '' ? 1 : +power.value;
    if (limit && (k > limit || k < 0)) { k = Math.max(0, Math.min(limit, k)); power.value = k; }
    const next = k < 0 ? [k, k, k, value[3]] : [...fromHex(picker.value).map(x => x * k), value[3]];
    preview?.(next);
    change(obj, path, next, { delay: 150 });
  };
  picker.oninput = () => { if (+power.value < 0) power.value = 1; apply(); };
  power.oninput = apply;
  const key = keyOf(path);
  const line = el('div', { className: 'colorline' + (obj.modified.includes(key) ? ' modified' : '') },
    el('label', { textContent: text, title: text }), picker, power,
    el('button', { className: 'undo', textContent: '↺', onclick: () => revert(obj, key) }));
  line.dataset.key = key;
  return line;
}

// Every colour field in a hero's costumes and creation presets.
function heroColorSlots(obj) {
  const out = [];
  for (const listName of ['HeroCostumes', 'colorTemplates']) {
    (prop(obj, listName)?.items || []).forEach((entry, i) => entry.forEach(p => {
      if (/^c[123]$/i.test(p.name) && p.kind === 'color') out.push({ listName, i, name: p.name, value: p.value, path: [[listName, 0], i, [p.name, p.index]] });
    }));
  }
  return out;
}

function heroColorRows(obj) {
  const slots = heroColorSlots(obj);
  const costumes = view.costumes || [];
  const select = el('select', { className: 'wide', onchange: e => { costumeIndex = +e.target.value; loadMesh(); updateViewer(); renderInspector(); } },
    ...costumes.map((c, i) => el('option', { value: i, textContent: 'Costume: ' + c.name })));
  select.value = costumeIndex;
  const names = { c1: 'Primary', c2: 'Secondary A', c3: 'Secondary B' };
  const mine = slots.filter(s => s.listName === 'HeroCostumes' && s.i === costumeIndex).map(s =>
    colorLine(obj, names[s.name.toLowerCase()], s.value, s.path, next => { costume().colors[+s.name.slice(1) - 1] = next; updateViewer(); }, HERO_MAX));
  const presets = (prop(obj, 'colorTemplates')?.items || []).map((entry, i) => section(
    'Color preset: ' + (entry.find(p => p.name === 'colorName')?.value || i + 1),
    slots.filter(s => s.listName === 'colorTemplates' && s.i === i).map(s => colorLine(obj, names[s.name.toLowerCase()], s.value, s.path, null, HERO_MAX)), false));
  return [
    el('div', { className: 'note', textContent: 'One click recolors every costume and color preset of this class. Hero colors stay between 0 and 2: the game sends a hero back to the menu outside that range.' }),
    presetBar(fn => settled(() => changeMany(view.main, heroColorSlots(view.main).map(s => ({ path: s.path, value: heroSafe(fn)(s.value) }))))),
    select, ...mine,
    el('div', { className: 'note', textContent: 'Heroes already in your save keep their colors. Make a new hero or re-pick a preset.' }),
    ...presets,
  ];
}

function materialRows(obj) {
  const rows = [];
  for (const [listName, kind] of [['VectorParameterValues', 'color'], ['ScalarParameterValues', 'float']]) {
    (prop(obj, listName)?.items || []).forEach((entry, i) => {
      const name = entry.find(p => p.name === 'ParameterName')?.value;
      const v = entry.find(p => p.name === 'ParameterValue');
      if (!v || v.kind !== kind) return;
      const path = [[listName, 0], i, [v.name, v.index]];
      rows.push(kind === 'color' ? colorLine(obj, name, v.value, path) : field(obj, v, path, name));
    });
  }
  return rows.length ? [el('div', { className: 'note', textContent: 'Shader settings. Try Emissive, Brightness or Vibrancy for glow. The 3D view does not simulate these.' }), ...rows]
    : [el('div', { className: 'note', textContent: 'This material has no adjustable values.' })];
}

function revert(obj, key) {
  flush(); // other typed changes still go through; this one is undone after them
  const ref = current;
  queue = queue.then(async () => refresh(await api('/api/revert', { objects: [obj.path], key, item: ref }), ref, true)).catch(e => toast(e.message, true));
}

const keyOf = path => path.map(s => Array.isArray(s) ? s.join('#') : s).join('/');

function control(obj, p, path) {
  const send = (v, o) => change(obj, path, v, o);
  const box = el('div', { className: 'control' });
  if (p.kind === 'int' || p.kind === 'float') {
    const input = el('input', { type: 'number', value: p.value, step: p.kind === 'int' ? 1 : 'any' });
    input.oninput = () => input.value !== '' && send(+input.value, { delay: 120 });
    box.append(input);
  } else if (p.kind === 'byte') {
    const input = el('input', { type: 'number', min: 0, max: 255, value: p.value });
    input.oninput = () => input.value !== '' && send(+input.value, { delay: 120 });
    box.append(input);
  } else if (p.kind === 'bool') {
    box.append(el('input', { type: 'checkbox', checked: p.value, onchange: e => send(e.target.checked) }));
  } else if (p.kind === 'string') {
    const input = el(p.name.includes('Description') ? 'textarea' : 'input', { value: p.value });
    if (input.tagName === 'INPUT') input.type = 'text';
    input.oninput = () => send(input.value, { delay: 250 });
    box.append(input);
  } else if (p.kind === 'enum') {
    const s = el('select', { onchange: e => send(e.target.value) }, ...[...new Set([p.value, ...(p.options || [])])].map(o => el('option', { value: o, textContent: pretty(o) })));
    s.value = p.value;
    box.append(s);
  } else if (p.kind === 'name') {
    box.append(el('input', { type: 'text', value: p.value, title: p.name || 'Name', ariaLabel: p.name || 'Name', onchange: e => send(e.target.value) }));
  } else if (p.kind === 'object') {
    const cls = p.cls || guessClass(p.name);
    const input = el('input', { type: 'text', value: p.value, title: p.value || 'None', placeholder: cls ? 'Search ' + cls + '…' : 'Object path' });
    input.setAttribute('list', 'objects');
    const search = async () => {
      if (!cls) return;
      const q = input.value === p.value ? '' : input.value;
      const found = await api(`/api/search?cls=${encodeURIComponent(cls)}&q=${encodeURIComponent(q)}`);
      $('#objects').replaceChildren(...found.map(f => el('option', { value: f })));
    };
    input.onfocus = () => { input.select(); search(); };
    input.oninput = search;
    input.onchange = () => send(input.value.trim(), { rerender: true });
    box.append(input);
  } else if (p.kind === 'color') {
    const c = el('input', { type: 'color', value: toHex(p.value) });
    c.oninput = () => send([...fromHex(c.value), p.value[3]], { delay: 120 });
    box.append(c);
  } else if (p.kind === 'rgba8') {
    const c = el('input', { type: 'color', value: '#' + p.value.slice(0, 3).map(x => x.toString(16).padStart(2, '0')).join('') });
    c.oninput = () => send([...[1, 3, 5].map(i => parseInt(c.value.slice(i, i + 2), 16)), p.value[3]], { delay: 120 });
    box.append(c);
  } else if (p.kind === 'vector' || p.kind === 'rotator') {
    const v = [...p.value];
    box.append(...v.map((x, i) => el('input', { type: 'number', step: 'any', value: x, title: 'XYZ'[i], oninput: e => { v[i] = +e.target.value; send(v, { delay: 150 }); } })));
  } else if (p.kind === 'array' && (p.of === 'float' || p.of === 'int')) {
    const input = el('input', { type: 'text', value: p.value.join(', '), title: 'Comma separated' });
    input.onchange = () => send(input.value.split(',').map(Number), { rerender: true });
    box.append(input);
  } else {
    box.append(el('span', { className: 'note', textContent: p.kind === 'array' ? p.value.length + ' entries' : p.value || '—' }));
  }
  return box;
}
const guessClass = n => /ProjectileTemplate/.test(n) ? 'DunDefProjectile' : /DamageType/.test(n) ? 'Class' : /FamiliarMesh|SkeletalMesh/.test(n) ? 'SkeletalMesh' : /StaticMesh/.test(n) ? 'StaticMesh' : /IconMat/.test(n) ? 'MaterialInstanceConstant' : /WeaponTemplate/.test(n) ? 'DunDefWeapon' : '';

function field(obj, p, path, text) {
  const key = keyOf(path);
  const modified = obj.modified.includes(key);
  const f = el('div', { className: 'field' + (modified ? ' modified' : p.inherited || p.unset ? ' inherited' : '') + (p.name.includes('Description') ? ' wide' : '') },
    el('label', { textContent: text || label(p.name), title: p.name + (p.unset ? ' (not set on this item)' : p.inherited ? ' (inherited)' : '') }),
    control(obj, p, path),
    el('button', { className: 'undo', textContent: '↺', title: 'Undo this change', onclick: () => revert(obj, key) }));
  f.dataset.key = key;
  const nm = text || label(p.name); // every control gets its row label as an accessible name
  f.querySelectorAll('input, textarea, select').forEach(c => c.setAttribute('aria-label', nm));
  return f;
}

// A row for a property the object does not set itself.
function placeholder(spec, index = 0) {
  const t = spec.type;
  const kind = t === 'IntProperty' ? 'int' : t === 'FloatProperty' ? 'float' : t === 'BoolProperty' ? 'bool' : t === 'StrProperty' ? 'string'
    : t === 'NameProperty' ? 'name' : t === 'ByteProperty' ? (spec.sub === 'None' ? 'byte' : 'enum') : t === 'StructProperty'
      ? ({ LinearColor: 'color', Vector: 'vector', Rotator: 'rotator', Color: 'rgba8' })[spec.sub] : 'object';
  const value = { int: 0, float: 0, bool: false, string: '', name: 'None', byte: 0, enum: '', color: [1, 1, 1, 1], vector: [0, 0, 0], rotator: [0, 0, 0], rgba8: [255, 255, 255, 255], object: '' }[kind];
  const p = { name: spec.name, index, kind, value, unset: true };
  if (kind === 'enum') {
    const options = spec.sub === 'EEquipmentType' ? ['EQT_WEAPON', 'EQT_ARMOR_TORSO', 'EQT_ARMOR_PANTS', 'EQT_ARMOR_BOOTS', 'EQT_ARMOR_GLOVES', 'EQT_FAMILIAR'] : spec.sub === 'EWeaponType' ? ['EWT_WEAPON_ANYONE', 'EWT_WEAPON_APPRENTICE', 'EWT_WEAPON_SQUIRE', 'EWT_WEAPON_INITIATE', 'EWT_WEAPON_RECRUIT'] : [];
    p.value = options[0] || ''; p.options = options;
    if (spec.options) { p.options = spec.options; p.value = spec.options[0] || ''; }
  }
  return p;
}

function section(title, nodes, open) {
  const d = el('details', { open: openState[title] ?? open }, el('summary', { textContent: title }), el('div', { className: 'body' }, ...nodes));
  d.ontoggle = () => { if (!filterText) openState[title] = d.open; };
  return d;
}

function statRows(obj) {
  return STATS.slice(1).map((name, k) => {
    const i = k + 1, p = prop(obj, 'StatModifiers', i) || { name: 'StatModifiers', index: i, kind: 'int', value: 0, unset: true };
    const path = [['StatModifiers', i]];
    const f = field(obj, p, path, name);
    const number = f.querySelector('input');
    const slider = el('input', { type: 'range', min: -50, max: Math.max(500, p.value), value: p.value });
    slider.oninput = () => { number.value = slider.value; change(obj, path, +slider.value, { delay: 60 }); };
    number.addEventListener('input', () => slider.value = number.value);
    slider.setAttribute('aria-label', name + ' (slider)');
    f.querySelector('.control').prepend(slider);
    return f;
  });
}

function colorRows(obj) {
  const lists = ['PrimaryColorSets', 'SecondaryColorSets'].filter(n => prop(obj, n)?.value.length);
  const quick = lists.length ? presetBar(fn => settled(() => changeMany(view.main, lists.map(n => ({ path: [[n, 0]], value: prop(view.main, n).value.map(fn) }))))) : null;
  return [quick, ...['PrimaryColorSets', 'SecondaryColorSets'].map((name, slot) => {
    const list = prop(obj, name)?.value;
    const title = slot ? 'Secondary' : 'Primary';
    if (!list?.length) return el('div', { className: 'note', textContent: title + ': this item has no color list.' });
    const sel = Math.min(colorPick[slot], list.length - 1);
    const picker = el('input', { type: 'color', title: 'Pick a colour',  value: toHex(list[sel]) });
    const intensity = el('input', { type: 'number', step: 0.1, min: 0.1, value: +Math.max(1, ...list[sel].slice(0, 3)).toFixed(2), title: 'Glow: values above 1 are brighter than white' });
    intensity.style.width = '62px';
    const apply = all => {
      const k = Math.max(0.1, +intensity.value || 1);
      const c = [...fromHex(picker.value).map(x => x * k), list[sel][3]];
      const next = list.map((old, i) => all || i === sel ? c : old);
      list.splice(0, list.length, ...next);
      swatches.children[sel].style.background = toHex(c);
      updateViewer();
      change(obj, [[name, 0]], next, { delay: 150, rerender: all });
    };
    picker.oninput = () => apply(false);
    intensity.onchange = () => apply(false);
    const swatches = el('div', { className: 'swatches' }, ...list.map((c, i) => {
      const s = el('button', { className: 'swatch' + (i === sel ? ' on' : ''), title: 'Color roll ' + (i + 1), onclick: () => { colorPick[slot] = i; updateViewer(); renderInspector(); } });
      s.style.background = toHex(c);
      return s;
    }));
    const key = name + '#0';
    return el('div', {},
      el('div', { className: 'field wide' + (obj.modified.includes(key) ? ' modified' : '') },
        el('label', { textContent: `${title} — the game picks one of these at random` }),
        el('div', { className: 'control' }, swatches),
        el('button', { className: 'undo', textContent: '↺', onclick: () => revert(obj, key) })),
      el('div', { className: 'control' }, picker, intensity, el('button', { textContent: 'Use for every roll', onclick: () => apply(true) })));
  })].filter(Boolean);
}

function genericRows(obj, props, prefix, match) {
  const out = [];
  for (const p of props) {
    const path = [...prefix, [p.name, p.index]];
    const text = label(p.name) + (p.index || p.name === 'StatModifiers' ? ` [${p.index}]` : '');
    if (p.kind === 'struct') {
      const kids = genericRows(obj, p.children, path, match && !match(text));
      if (kids.length) out.push(section(text, kids, !!filterText));
    } else if (p.kind === 'structs') {
      const kids = p.items.flatMap((item, i) => {
        const rows = genericRows(obj, item, [...path, i], match);
        return rows.length ? [el('div', { className: 'note', textContent: 'Entry ' + (i + 1) }), ...rows] : [];
      });
      if (kids.length) out.push(section(text, kids, !!filterText));
    } else if (!match || match(text + ' ' + p.name)) out.push(field(obj, p, path, text));
  }
  return out;
}

// Heroes have a material per costume; only show the ones the selected costume uses.
function tabList() {
  let linked = view.linked;
  if (isHero()) {
    const mine = costume()?.materialPaths || [];
    linked = linked.filter(l => !l.label.startsWith('Material') || mine.includes(l.view.path))
      .map(l => l.label.startsWith('Material') ? { ...l, label: mine.length > 1 ? 'Material ' + (mine.indexOf(l.view.path) + 1) : 'Material' } : l);
  }
  return [{ label: isHero() ? 'Class' : 'Item', view: view.main }, ...linked];
}

function renderForm() {
  const objs = tabList();
  const obj = (objs[tab] || objs[0]).view;
  const family = tab === 0 ? (isHero() ? 'hero' : 'equipment') : objs[tab].label.split(' ')[0].toLowerCase().replace('player', 'pawn');
  const form = $('#form');
  const scroll = form.scrollTop;
  const match = filterText ? t => t.toLowerCase().includes(filterText) : null;
  const nodes = [];
  const specs = new Map(obj.addable.map(s => [s.name, s]));
  const isPet = view.item.category === 'pet';
  if (!filterText) for (const [title, names] of GROUPS[family] || []) {
    if (PETS.has(title) && !isPet) continue;
    let rows;
    if (names === 'stats') rows = statRows(obj);
    else if (names === 'herocolors') rows = heroColorRows(obj);
    else if (names === 'material') rows = materialRows(obj);
    else if (names === 'colors') rows = colorRows(obj);
    else rows = names.flatMap(n => {
      let p = prop(obj, n);
      if (!p && specs.has(n)) p = placeholder(specs.get(n));
      return p && !['struct', 'structs', 'raw'].includes(p.kind) ? [field(obj, p, [[n, p.index]])] : [];
    });
    if (rows.length) nodes.push(section(title, rows, title !== 'Appearance'));
    if (title === 'Appearance' && family === 'equipment') {
      const size = k => changeMany(obj, [{ path: [['WeaponDrawScaleMultiplier', 0]], value: k }]);
      nodes.at(-1).querySelector('.body').prepend(el('div', { className: 'presets' },
        ...[['Tiny', 0.25], ['Normal', 1], ['Big', 2.5], ['Giant', 6], ['Absurd', 50]].map(([n, k]) => el('button', { textContent: n, onclick: () => size(k) }))));
    }
  }
  const all = genericRows(obj, obj.props, [], match);
  const addInput = el('input', { placeholder: 'Add another property…' });
  addInput.setAttribute('list', 'addable');
  const missing = obj.addable.filter(s => !prop(obj, s.name));
  const add = () => {
    const spec = missing.find(s => s.name === addInput.value);
    if (!spec) return toast(T('items.rt.pick_property', 'Pick a property from the suggestions'), true);
    const p = placeholder(spec);
    openState['All properties'] = true;
    change(obj, [[spec.name, 0]], p.value, { rerender: true });
  };
  nodes.push(section('All properties', [
    el('div', { className: 'note', textContent: 'Everything the game stores on this object, including drop randomizers. Grey names are inherited.' }),
    ...all,
    el('div', { className: 'add' }, addInput, el('button', { textContent: 'Add', onclick: add })),
    el('datalist', { id: 'addable' }, ...missing.map(s => el('option', { value: s.name }))),
  ], !!filterText));
  form.replaceChildren(...nodes);
  form.scrollTop = scroll;
}

function renderInspector() {
  const objs = tabList();
  tab = Math.min(tab, objs.length - 1);
  if (!$('#form') || renderInspector.ref !== current) {
    renderInspector.ref = current;
    filterText = '';
    $('#inspector').replaceChildren(
      el('div', { className: 'tabs' }),
      el('div', { className: 'tools' },
        el('input', { type: 'search', placeholder: 'Filter properties…', oninput: e => { filterText = e.target.value.toLowerCase(); renderForm(); } }),
        el('button', { textContent: 'Reset item', onclick: resetItem })),
      el('div', { id: 'form' }));
  }
  $('.tabs').replaceChildren(...objs.map((o, i) => el('button', {
    className: i === tab ? 'on' : '', textContent: o.label + (o.view.modified.length ? ' •' : ''), title: o.view.path,
    onclick: () => { tab = i; renderInspector(); $('#form').scrollTop = 0; },
  })));
  renderForm();
}

function resetItem() {
  flush();
  const ref = current;
  const objects = [view.main, ...view.linked.map(l => l.view)].map(o => o.path);
  queue = queue.then(async () => refresh(await api('/api/revert', { objects, item: ref }), ref, true)).catch(e => toast(e.message, true));
}

// ---------- toolbar ----------
async function action(button, fn) {
  button.disabled = true;
  try { flush(); await queue; await fn(); } catch (e) { toast(e.message, true); }
  button.disabled = false;
}
$('#install').onclick = e => action(e.target, async () => {
  const writing = toast(T('items.rt.writing', 'Writing the game files…'), 'info');
  try { setStatus(await api('/api/install', {})); } finally { if (writing && writing.close) writing.close(); }
  toast(T('items.rt.applied', 'Applied. Start the game to see your changes.'));
});
$('#restore').onclick = e => action(e.target, async () => {
  if (!(await ask(T('items.rt.restore_msg', 'The shipped game files are put back. Your edits stay saved in the tool, so you can apply them again.'), T('missions.rt.restore_title', 'Restore the original game?'), T('missions.rt.restore_label', 'Restore original'), true))) return;
  setStatus(await api('/api/restore', {}));
  toast(T('items.rt.restored', 'Original game files restored. Your edits are still saved here.'));
});
$('#revertAll').onclick = e => action(e.target, async () => {
  cancel();
  if (edited.size && !(await ask(T('items.rt.discard_msg', 'Every edit you made is dropped. The game files change only when you press Apply to game or Restore original game.'), T('items.rt.discard_title', 'Discard every edit?'), T('items.rt.discard_label', 'Discard edits'), true))) return;
  setStatus(await api('/api/revert', { all: true }));
  renderList(); if (current) select(current);
});
$('#exportBtn').onclick = e => action(e.target, async () => {
  const blob = new Blob([JSON.stringify(await api('/api/export'), null, 1)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'dd-mod.json' });
  a.click(); URL.revokeObjectURL(a.href);
});
async function showRules() {
  const list = await api('/api/rules');
  $('#rules').replaceChildren(
    el('h3', { textContent: 'Game rules' }),
    el('div', { className: 'note', textContent: 'The multipliers this tool used to offer (jump, damage, loot, enemies, defenses, players, friendly fire) have no effect: the game does not read them from its ini file, so they were removed.' }),
    ...(list.length ? [el('div', { className: 'note', textContent: 'An earlier version wrote these into your ini. Apply to game or Restore original game puts the original values back:' })] : []),
    ...list.map(r => el('div', { className: 'field' }, el('label', { textContent: r.label, title: r.help }),
      el('div', { className: 'control' }, el('span', { textContent: `now ${r.current}, original ${r.original}` })), el('span'))),
    el('div', { className: 'presets' }, el('button', { textContent: 'Close', onclick: () => $('#rules').close() })));
  if (!$('#rules').open) $('#rules').showModal();
}
$('#rulesBtn').onclick = () => showRules().catch(e => toast(e.message, true));
$('#liveBtn').onclick = e => action(e.target, async () => {
  const on = !e.target.classList.contains('on');
  if (on) toast(T('items.rt.looking', 'Looking for the running game…'));
  const s = await api('/api/live', { on });
  setStatus(s);
  if (s.live && !s.liveResult.skipped.length) toast(T('items.rt.live_on_toast', 'Live editing is on. Changes go straight into the game.'));
});
$('#importBtn').onclick = () => $('#importFile').click();
$('#importFile').onchange = e => action($('#importBtn'), async () => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || (edited.size && !(await ask(T('items.rt.import_msg', 'The mod file replaces the edits you have now. Export first if you want to keep them.'), T('items.rt.import_title', 'Replace your current edits?'), T('items.rt.import_label', 'Replace edits'), true)))) return;
  setStatus(await api('/api/import', JSON.parse(await file.text())));
  renderList(); if (current) select(current);
  toast(T('items.rt.mod_loaded', 'Mod loaded'));
});
for (const id of ['spin', 'tint', 'wire']) $('#' + id).onclick = e => {
  viewer.opts[id] = !viewer.opts[id];
  e.target.classList.toggle('on', viewer.opts[id]);
  if (id === 'tint' && view) updateViewer();
};
$('#recentre').onclick = () => viewer.reset();
$('#search').oninput = () => { $('#list').scrollTop = 0; renderList(); };

(async () => {
  try {
    const data = await api('/api/items');
    items = data.items; setStatus(data); renderList();
    const first = items.find(i => i.name.includes('Giraffe')) || items[0];
    if (first) select(first.ref);
  } catch (e) { toast(e.message, true); }
})();
document.addEventListener('keydown', e => { if (e.key === '/' && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#search').focus(); $('#search').select(); } });
whenUI(() => { if (window.Forge && Forge.registerShortcut) Forge.registerShortcut({ keys: ['/'], label: 'Search items', group: 'This page' }); });
