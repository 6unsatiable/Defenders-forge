'use strict';
const T = (k, d, v) => Forge.t(k, d, v);
/* Wave editor page. All text from files or the server goes in through textContent / value (no HTML strings are built). */
const $ = s => document.querySelector(s);
const C = window.WaveCore;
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
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', bad ? 8000 : 3500);
}

// Styled dialogs from the shared design system (ui.js), native ones only as a fallback if it has not loaded.
const ask = (message, o) => { if (!(window.Forge && Forge.loaded)) return Promise.resolve(confirm(message)); const body = document.createElement('div'); body.style.whiteSpace = 'pre-line'; body.textContent = message; return Forge.confirm(Object.assign({ body }, o)); };
async function api(url, body) {
  const res = await fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { data: out });
  return out;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem('wavedit.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wavedit.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem('wavedit.' + k); } catch { /* ignore */ } },
};

// ---------- state ----------
let S = null;                       // server state (/api/wavedit/state)
let M = null;                       // /api/missions (stock list, custom, modes, maps)
let script = C.defaultScript();     // the script being edited (raw: normalised only for checks and saving)
let mis = null;                     // mission options for this script
let R = C.normalize(script);        // result of checking `script`
let sel = { wave: 0, group: -1 };
let tab = store.get('tab', 'wave');
let loadedName = null;              // library name this script was loaded from / saved as
let dirty = false;
let misCheck = null;                // last mission validation { errors, warnings }
let cfgDraft = null;
let dragging = null;
const undoStack = [], redoStack = [];
const DEFAULT_VIEW = { compact: false, minimap: true, series: { health: true, damage: true, count: true, speed: false }, bars: true, threat: true };
let view = Object.assign({}, DEFAULT_VIEW, store.get('view', {}));
view.series = Object.assign({}, DEFAULT_VIEW.series, view.series);

const enemyInfo = id => C.ENEMIES.find(e => e.id === id) || { id, label: id, color: '#888', threat: 1 };
const curveColor = { health: '#ff6f6f', damage: '#e8b455', count: '#6fd58a', speed: '#62b0ff' };
const fmt = (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString();
const clone = o => JSON.parse(JSON.stringify(o));
const writable = () => S && !S.gameRunning;

// ---------- undo, draft ----------
const snap = () => JSON.stringify({ script, mis });
let lastPush = 0;
function pushUndo() { const now = Date.now(); if (now - lastPush < 700 && undoStack.length) { lastPush = now; redoStack.length = 0; return; } lastPush = now; undoStack.push(snap()); if (undoStack.length > 80) undoStack.shift(); redoStack.length = 0; updateUndo(); }
function restoreSnap(s) { const o = JSON.parse(s); script = o.script; mis = o.mis; sel.wave = Math.min(sel.wave, script.waves.length - 1); sel.group = -1; recompute(); renderAll(); }
function undo() { if (!undoStack.length) return; redoStack.push(snap()); restoreSnap(undoStack.pop()); dirty = true; updateUndo(); saveDraft(); }
function redo() { if (!redoStack.length) return; undoStack.push(snap()); restoreSnap(redoStack.pop()); dirty = true; updateUndo(); saveDraft(); }
function updateUndo() { $('#undo').disabled = !undoStack.length; $('#redo').disabled = !redoStack.length; }
let draftTimer = 0;
function saveDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(() => store.set('draft', { script, mis, loadedName, dirty }), 300); }

// One edit: snapshot, mutate, refresh the parts that depend on the script (not the inspector, so typing keeps its focus).
function change(fn, { structural = false } = {}) {
  pushUndo(); fn(); dirty = true; recompute();
  if (structural) renderAll(); else renderLive();
  saveDraft();
}
function recompute() {
  R = C.normalize(script);
  if (sel.wave >= script.waves.length) sel.wave = script.waves.length - 1;
  if (sel.wave < 0) sel.wave = 0;
}

// ---------- missions ----------
const stockByFile = f => (M ? M.stock.filter(e => (e.LevelFileName || '').toLowerCase() === (f || '').toLowerCase()) : []);
function defaultMission(file) {
  const base = (stockByFile(file)[0] || (M && M.stock[0]) || {});
  return pullBase({ base: base.EntryIdentifierTag || '', mode: '', hero: 0, xp: 1, players: 4, unlocked: true, special: false }, base);
}
function pullBase(m, base) {
  base = base || (M && M.stock.find(e => e.EntryIdentifierTag === m.base)) || {};
  m.mode = base.GameInfoClassOverride || '';
  m.hero = base.RecommendedHeroLevel || 0;
  m.xp = base.ExperienceMultiplier || 1;
  m.players = base.DunDefMaxPlayers || 4;
  m.special = !!base.IsSpecialMission;
  return m;
}
function missionPayload() {
  const set = {
    EntryIdentifierTag: script.map.tag, LevelFriendlyName: script.title, LevelDescription: script.description,
    LevelFileName: script.map.file, MaxWaveOverride: script.waves.length, StartWaveOverride: -1,
    GameInfoClassOverride: mis.mode, RecommendedHeroLevel: mis.hero, ExperienceMultiplier: mis.xp,
    DunDefMaxPlayers: mis.players, AlwaysUnlocked: mis.unlocked, IsSpecialMission: mis.special,
  };
  return { base: mis.base, set };
}
const customRec = tag => M && M.custom.find(c => c.set.EntryIdentifierTag === tag);
function adoptMission(tag) {
  const rec = customRec(tag);
  if (!rec) return;
  const s = rec.set;
  mis = { base: rec.base, mode: s.GameInfoClassOverride ?? '', hero: s.RecommendedHeroLevel ?? 0, xp: s.ExperienceMultiplier ?? 1, players: s.DunDefMaxPlayers ?? 4, unlocked: s.AlwaysUnlocked !== false, special: !!s.IsSpecialMission };
}
let misTimer = 0;
function checkMission() {
  clearTimeout(misTimer);
  misTimer = setTimeout(async () => {
    if (!script.map.tag || !script.map.file) { misCheck = null; fillReport(); fillMisBox(); return; }
    try {
      const p = missionPayload();
      misCheck = await api('/api/missions/validate', { ...p, ignoreTag: customRec(script.map.tag) ? script.map.tag : undefined });
    } catch (e) { misCheck = { errors: [e.message], warnings: [] }; }
    fillReport(); fillMisBox();
  }, 450);
}
async function saveMission() {
  if (!writable()) throw new Error(T('wavedit.rt.close_dungeon_defenders_first', 'Close Dungeon Defenders first.'));
  const p = missionPayload();
  if (!script.map.tag) throw new Error(T('wavedit.rt.choose_a_mission_tag', 'Choose a mission tag first (Map tab).'));
  if (!script.map.file) throw new Error(T('wavedit.rt.choose_a_map_first', 'Choose a map first (Map tab).'));
  const exists = !!customRec(script.map.tag);
  const r = await api(exists ? '/api/missions/update' : '/api/missions/add', exists ? { ...p, tag: script.map.tag } : p);
  M = await api('/api/missions');
  setStatus();
  return r;
}

// ---------- scripts ----------
async function saveScript(overwrite) {
  if (!writable()) throw new Error(T('wavedit.rt.close_dungeon_defenders_first', 'Close Dungeon Defenders first.'));
  if (R.errors.length) { setTab('check'); throw new Error(R.errors[0]); }
  const same = loadedName === script.name;
  try {
    const r = await api('/api/wavedit/save', { script, overwrite: overwrite === true || same });
    loadedName = script.name; dirty = false; saveDraft();
    await refreshState();
    const where = [...(r.done || []).map(d => T('wavedit.rt.n_bit', '{build}-bit', { build: d.build })), ...(r.skipped || []).map(d => T('wavedit.rt.bit_skipped', '{build}-bit skipped ({why})', { build: d.build, why: d.why }))];
    toast(where.length ? T('wavedit.rt.saved_game_copy', 'Saved {name} · game copy: {where}', { name: script.name, where: where.join(', ') }) : T('wavedit.rt.saved_library_only', 'Saved {name} · library only', { name: script.name }));
    return r;
  } catch (e) {
    if (e.data && e.data.exists) {
      const a = await confirmBox(T('wavedit.rt.a_script_called_name', 'A script called "{name}" already exists. Replace it? The old version is kept as a backup.', { name: script.name }), T('mods.rt.replace', 'Replace'));
      if (a.ok) return saveScript(true);
      return null;
    }
    throw e;
  }
}
async function openScript(name) {
  if (dirty && !(await confirmBox(T('wavedit.rt.you_have_unsaved_changes', 'You have unsaved changes. Open another script and discard them?'), T('wavedit.rt.discard_changes', 'Discard changes'))).ok) return;
  const r = await api('/api/wavedit/script?name=' + encodeURIComponent(name));
  loadScript(C.normalize(r.script), name);
  toast(R.errors.length ? T('wavedit.rt.opened_problems', 'Opened {name} (it has problems, see Check)', { name }) : T('wavedit.rt.opened_name', 'Opened {name}', { name }), R.errors.length > 0);
}
function loadScript(norm, name) {
  undoStack.length = 0; redoStack.length = 0;
  script = norm.script; loadedName = name || null; dirty = !name; sel = { wave: 0, group: -1 };
  mis = defaultMission(script.map.file);
  if (script.map.tag) adoptMission(script.map.tag);
  recompute(); renderAll(); updateUndo(); saveDraft(); checkMission();
}
async function newScript() {
  if (dirty && !(await confirmBox(T('wavedit.rt.discard_the_changes_you', 'Discard the changes you have not saved?'), T('wavedit.rt.discard_changes', 'Discard changes'))).ok) return;
  const s = C.defaultScript();
  loadScript({ script: s }, null);
  dirty = false; saveDraft();
}

// ---------- dialogs ----------
function confirmBox(text, okLabel, check) {
  return new Promise(resolve => {
    const d = el('dialog', { className: 'we-dlg' });
    const cb = check ? el('input', { type: 'checkbox' }) : null;
    d.append(el('p', { textContent: text }), check ? el('label', { style: 'display:flex;gap:6px;margin-top:8px' }, cb, check) : null,
      el('div', { className: 'we-btnrow' },
        el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => d.close('no') }),
        el('button', { className: 'primary', textContent: okLabel || 'OK', onclick: () => d.close('yes') })));
    d.addEventListener('close', () => { resolve({ ok: d.returnValue === 'yes', checked: cb ? cb.checked : false }); d.remove(); });
    document.body.append(d); d.showModal();
  });
}
function importBox() {
  const d = el('dialog', { className: 'we-dlg', style: 'width:min(560px,92vw);max-width:none' });
  const ta = el('textarea', { style: 'width:100%;height:240px;font:12px Consolas,monospace', placeholder: T('wavedit.rt.paste_a_wave_script', 'Paste a wave script (JSON) here'), spellcheck: false });
  const msg = el('div', { className: 'we-note' });
  const file = el('input', { type: 'file', accept: '.json,application/json', onchange: async () => { const f = file.files[0]; if (f) { if (f.size > 1 << 20) { msg.textContent = T('wavedit.rt.that_file_is_larger', 'That file is larger than 1 MB.'); return; } ta.value = await f.text(); } } });
  d.append(el('h3', { textContent: T('wavedit.rt.import_a_wave_script', 'Import a wave script'), style: 'margin-bottom:8px' }), file, ta, msg, el('div', { className: 'we-btnrow' },
    el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => d.close() }),
    el('button', { className: 'primary', textContent: T('items.import', 'Import'), onclick: async () => {
      try {
        const r = await api('/api/wavedit/import', { text: ta.value });
        d.close();
        if (dirty && !(await confirmBox(T('wavedit.rt.replace_the_script_you', 'Replace the script you are editing? Your unsaved changes will be lost.'), T('mods.rt.replace', 'Replace'))).ok) return;
        loadScript(r, null);
        toast(r.errors.length ? T('wavedit.rt.imported_problems', 'Imported: {n, plural, one {# problem} other {# problems}}, see Check', { n: r.errors.length }) : T('wavedit.rt.imported', 'Imported'), r.errors.length > 0);
      } catch (e) { msg.textContent = e.message; msg.style.color = 'var(--red)'; }
    } })));
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
}
function autoFillBox() {
  const o = Object.assign({}, C.GEN_DEFAULTS, store.get('gen', {}), { enemies: (store.get('gen', {}).enemies || C.GEN_DEFAULTS.enemies).slice() });
  const d = el('dialog', { className: 'we-dlg', style: 'width:min(460px,94vw)' });
  const num = (label, key, min, max, help, int) => {
    const i = el('input', { type: 'number', value: o[key], min, max, step: int ? 1 : 0.1 });
    i.oninput = () => { const v = Number(i.value); if (Number.isFinite(v)) o[key] = v; };
    return el('div', { className: 'we-f' }, el('label', { textContent: label }), i, el('div', { className: 'h', textContent: help }));
  };
  const boxes = el('div', { className: 'we-btnrow' }, ...C.ENEMIES.filter(e => e.id !== 'Ogre').map(e => {
    const c = el('input', { type: 'checkbox', checked: o.enemies.includes(e.id), onchange: () => { o.enemies = C.ENEMIES.map(x => x.id).filter(id => id === e.id ? c.checked : o.enemies.includes(id)); } });
    return el('label', { style: 'display:flex;gap:4px;align-items:center' }, c, el('i', { style: 'width:9px;height:9px;border-radius:50%;background:' + e.color }), e.label);
  }));
  const boss = el('select', { onchange: () => { o.bossEnemy = boss.value; } }, ...C.ENEMIES.map(e => el('option', { value: e.id, textContent: e.label, selected: e.id === o.bossEnemy })));
  d.append(el('h3', { textContent: T('wavedit.rt.auto_fill_waves', 'Auto-fill waves'), style: 'margin-bottom:6px' }),
    el('p', { className: 'we-note', textContent: T('wavedit.rt.replaces_every_wave_enemies', 'Replaces every wave. Enemies are used in the order of their strength: weaker first, a new type joins every few waves.') }),
    num(T('wavedit.rt.number_of_waves', 'Number of waves'), 'waves', 1, 200, T('wavedit.rt.range_1_200', '1 to 200'), true), el('div', { className: 'we-note', textContent: T('wavedit.rt.enemy_types', 'Enemy types') }), boxes,
    num(T('wavedit.rt.enemies_in_wave_1', 'Enemies in wave 1'), 'firstCount', 1, 100, T('wavedit.rt.count_of_the_first', 'Count of the first enemy type'), true),
    num(T('wavedit.rt.growth_per_wave', 'Growth per wave (%)'), 'growth', 0, 500, T('wavedit.rt.how_much_each_type', 'How much each type grows every wave'), false),
    num(T('wavedit.rt.new_type_every_n', 'New type every N waves'), 'introEvery', 1, 50, '', true),
    num(T('wavedit.rt.boss_every_n_waves', 'Boss every N waves'), 'bossEvery', 0, 200, T('wavedit.rt.0_no_bosses', '0 = no bosses'), true),
    el('div', { className: 'we-f' }, el('label', { textContent: T('wavedit.rt.boss_enemy', 'Boss enemy') }), boss),
    el('div', { className: 'we-btnrow' },
      el('button', { textContent: T('settings.rt.reset', 'Reset'), onclick: () => { store.del('gen'); d.close(); autoFillBox(); } }),
      el('button', { textContent: T('ui.cancel', 'Cancel'), onclick: () => d.close() }),
      el('button', { className: 'primary', textContent: T('wavedit.rt.create_waves', 'Create waves'), onclick: () => {
        if (!o.enemies.length) { toast(T('wavedit.rt.tick_at_least_one', 'Tick at least one enemy type'), true); return; }
        store.set('gen', o);
        change(() => { script.waves = C.generate(o); sel = { wave: 0, group: -1 }; }, { structural: true });
        d.close();
      } })));
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
}

// ---------- form helpers ----------
// Number input that only commits valid values and shows the reason next to the field.
function numField(label, obj, key, o = {}) {
  const lim = o.lim || [-1e9, 1e9];
  const input = el('input', { type: 'number', value: obj[key] ?? '', min: lim[0], max: lim[1], step: o.step ?? (o.int ? 1 : 0.1), id: 'f_' + Math.random().toString(36).slice(2, 8) });
  const err = el('div', { className: 'er' });
  const row = el('div', { className: 'we-f' }, el('label', { htmlFor: input.id, textContent: label, title: o.help || '' }), input, o.help ? el('div', { className: 'h', textContent: o.help }) : null, err);
  const mark = () => row.classList.toggle('changed', o.def !== undefined && obj[key] !== o.def);
  input.oninput = () => {
    const v = Number(input.value);
    let m = '';
    if (input.value.trim() === '' || !Number.isFinite(v)) m = T('wavedit.rt.enter_a_number', 'Enter a number');
    else if (o.int && !Number.isInteger(v)) m = T('wavedit.rt.whole_number_needed', 'Whole number needed');
    else if (v < lim[0] || v > lim[1]) m = T('wavedit.rt.between_v1_and_v2', 'Between {v1} and {v2}', { v1: lim[0], v2: lim[1] });
    row.classList.toggle('bad', !!m); err.textContent = m;
    if (m) return;
    change(() => { obj[key] = v; o.after && o.after(v); }); mark();
  };
  mark();
  return row;
}
function textField(label, obj, key, o = {}) {
  const input = el(o.multiline ? 'textarea' : 'input', { value: obj[key] ?? '', maxLength: o.max || 200, id: 'f_' + Math.random().toString(36).slice(2, 8), spellcheck: false });
  if (!o.multiline) input.type = 'text';
  const err = el('div', { className: 'er' });
  const row = el('div', { className: 'we-f' }, el('label', { htmlFor: input.id, textContent: label }), input, o.help ? el('div', { className: 'h', textContent: o.help }) : null, err);
  input.oninput = () => {
    const m = o.check ? o.check(input.value) : '';
    row.classList.toggle('bad', !!m); err.textContent = m || '';
    if (o.fix) input.value = o.fix(input.value);
    change(() => { obj[key] = input.value; o.after && o.after(input.value); });
  };
  const m0 = o.check ? o.check(input.value) : ''; if (m0) { row.classList.add('bad'); err.textContent = m0; }
  return row;
}
function checkField(label, obj, key, o = {}) {
  const input = el('input', { type: 'checkbox', checked: !!obj[key], id: 'f_' + Math.random().toString(36).slice(2, 8) });
  input.onchange = () => { change(() => { obj[key] = input.checked; o.after && o.after(input.checked); }); };
  return el('div', { className: 'we-f' }, el('label', { htmlFor: input.id, textContent: label }), input, o.help ? el('div', { className: 'h', textContent: o.help }) : null);
}
function selectField(label, obj, key, options, o = {}) {
  const input = el('select', { id: 'f_' + Math.random().toString(36).slice(2, 8) }, ...options.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === obj[key] })));
  input.onchange = () => { change(() => { obj[key] = input.value; o.after && o.after(input.value); }, { structural: !!o.structural }); };
  return el('div', { className: 'we-f' }, el('label', { htmlFor: input.id, textContent: label }), input, o.help ? el('div', { className: 'h', textContent: o.help }) : null);
}
const section = (title, ...kids) => el('div', {}, el('h3', { textContent: title }), ...kids);

// ---------- palette and timeline ----------
function renderPalette() {
  $('#wePalette').replaceChildren(...C.ENEMIES.map(e => {
    const chip = el('span', { className: 'we-enemy', draggable: true, tabIndex: 0, title: T('wavedit.rt.label_note_drag_onto', '{label}: {note}. Drag onto a wave, or press Enter to add to the selected wave.', { label: e.label, note: e.note }), role: 'button' },
      el('i', { style: `background:${e.color}` }), e.label);
    chip.ondragstart = ev => { dragging = { k: 'enemy', id: e.id }; ev.dataTransfer.effectAllowed = 'copy'; ev.dataTransfer.setData('text/plain', 'enemy:' + e.id); };
    chip.ondragend = () => { dragging = null; clearOver(); };
    const add = () => addGroup(sel.wave, e.id);
    chip.onclick = add; chip.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); add(); } };
    return chip;
  }).concat([(() => {
    const chip = el('span', { className: 'we-enemy', tabIndex: 0, role: 'button', title: T('wavedit.rt.custom_enemy_help', 'An enemy made by the customenemies mod (ce list in the game console): enter its name. Stored as custom:NAME; a name the game does not know is skipped when the script runs.') },
      el('i', { style: 'background:#b0b0b0' }), T('wavedit.rt.custom_enemy', '+ Custom enemy'));
    const add = async () => {
      const name = ((window.Forge && Forge.loaded) ? await Forge.prompt({ title: T('wavedit.rt.add_a_custom_enemy', 'Add a custom enemy'), label: T('wavedit.rt.enemy_name', 'Enemy name'), message: T('wavedit.rt.the_name_of_an', 'The name of an enemy made by the customenemies mod, for example brute or warlord.'), placeholder: T('wavedit.rt.brute', 'brute'), maxLength: 32, confirmLabel: T('wavedit.rt.add_enemy', 'Add enemy'), validate: v => (!v.trim() || C.CUSTOM_RE.test('custom:' + v.trim())) ? (v.trim() ? '' : T('wavedit.rt.please_enter_a_name', 'Please enter a name.')) : T('wavedit.rt.use_letters_digits_and', 'Use letters, digits, - and _ only (up to 32).') }) : prompt(T('wavedit.rt.name_of_the_custom', 'Name of the custom enemy (letters, digits, - and _), for example brute or warlord')) || '').trim();
      if (!name) return;
      if (!C.CUSTOM_RE.test('custom:' + name)) { toast(T('wavedit.rt.use_letters_digits_and_2', 'Use letters, digits, - and _ only (up to 32)'), true); return; }
      addGroup(sel.wave, 'custom:' + name);
    };
    chip.onclick = add; chip.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); add(); } };
    return chip;
  })()]));
}
function addGroup(w, id) {
  if (script.waves[w].groups.length >= C.LIMITS.groups) { toast(T('wavedit.rt.at_most_groups_groups', 'At most {groups} groups in one wave', { groups: C.LIMITS.groups }), true); return; }
  change(() => {
    const prev = script.waves[w].groups[script.waves[w].groups.length - 1];
    const g = C.defaultGroup(id);
    if (prev) g.delay = Math.min(C.LIMITS.delay[1], Math.round((prev.delay + (prev.count - 1) * prev.interval + 2) * 10) / 10);
    if (id === 'Ogre') { g.count = 1; g.boss = true; g.interval = 0; }
    script.waves[w].groups.push(g); sel = { wave: w, group: script.waves[w].groups.length - 1 };
  }, { structural: true });
  setTab('wave');
}
const clearOver = () => document.querySelectorAll('.we-wave.over').forEach(n => n.classList.remove('over'));
function dropOnWave(ev, w) {
  ev.preventDefault(); clearOver();
  const d = dragging; dragging = null;
  if (!d) return;
  if (d.k === 'enemy') return addGroup(w, d.id);
  if (d.k === 'group') {
    if (d.w === w && !ev.ctrlKey) return;
    if (script.waves[w].groups.length >= C.LIMITS.groups) { toast(T('wavedit.rt.at_most_groups_groups', 'At most {groups} groups in one wave', { groups: C.LIMITS.groups }), true); return; }
    change(() => {
      const g = script.waves[d.w].groups[d.g];
      if (!ev.ctrlKey) script.waves[d.w].groups.splice(d.g, 1);
      script.waves[w].groups.push(clone(g)); sel = { wave: w, group: script.waves[w].groups.length - 1 };
    }, { structural: true });
  } else if (d.k === 'wave' && d.w !== w) {
    change(() => { const [m] = script.waves.splice(d.w, 1); script.waves.splice(w, 0, m); sel = { wave: w, group: -1 }; }, { structural: true });
  }
}
function renderTimeline() {
  const box = $('#weTimeline');
  const keepScroll = box.scrollLeft;
  const bad = new Set();
  R.errors.forEach(e => { const m = /^Wave (\d+)/.exec(e); if (m) bad.add(+m[1] - 1); });
  const cards = script.waves.map((w, i) => {
    const st = R.stats.waves[i];
    const card = el('div', { className: 'we-wave' + (i === sel.wave ? ' sel' : '') + (bad.has(i) ? ' bad' : '') });
    const head = el('div', { className: 'we-wh', draggable: true, title: T('wavedit.rt.drag_to_reorder_this', 'Drag to reorder this wave. Click to select.') },
      el('b', { textContent: T('wavedit.rt.wave_n', 'Wave {n}', { n: i + 1 }) }), w.label ? el('small', { textContent: w.label, style: 'color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60px' }) : null,
      w.bossWave ? el('span', { className: 'boss', textContent: T('wavedit.rt.boss_badge', 'BOSS'), title: T('wavedit.rt.boss_wave', 'Boss wave') }) : null,
      el('span', { textContent: st ? T('wavedit.rt.n_enemies', '{n, plural, one {# enemy} other {# enemies}}', { n: st.enemies }) : '' }));
    head.onclick = () => { sel = { wave: i, group: -1 }; renderLive(); renderTab(); };
    head.ondragstart = ev => { dragging = { k: 'wave', w: i }; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', 'wave:' + i); };
    head.ondragend = () => { dragging = null; clearOver(); };
    const groups = el('div', { className: 'we-groups' }, ...w.groups.map((g, j) => {
      const info = enemyInfo(g.enemy);
      const chip = el('div', { className: 'we-chip' + (i === sel.wave && j === sel.group ? ' sel' : ''), draggable: true, tabIndex: 0,
        title: T('wavedit.rt.drag_to_another_wave', 'Drag to another wave to move it (hold Ctrl to copy). Delete removes it.') },
      el('i', { style: `background:${info.color}` }), info.label, g.boss ? el('span', { className: 'bosstag', textContent: 'BOSS' }) : null, el('em', { textContent: '×' + g.count }));
      const pick = () => { sel = { wave: i, group: j }; setTab('wave'); renderLive(); };
      chip.onclick = ev => { ev.stopPropagation(); pick(); };
      chip.onkeydown = ev => { if (ev.key === 'Enter') pick(); else if (ev.key === 'Delete') removeGroup(i, j); };
      chip.ondragstart = ev => { ev.stopPropagation(); dragging = { k: 'group', w: i, g: j }; ev.dataTransfer.effectAllowed = 'copyMove'; ev.dataTransfer.setData('text/plain', `group:${i}:${j}`); };
      chip.ondragend = () => { dragging = null; clearOver(); };
      return chip;
    }), w.groups.length ? null : el('div', { className: 'we-hint', textContent: T('wavedit.rt.drop_an_enemy_here', 'Drop an enemy here') }));
    card.ondragover = ev => { if (dragging) { ev.preventDefault(); ev.dataTransfer.dropEffect = dragging.k === 'group' && ev.ctrlKey ? 'copy' : dragging.k === 'enemy' ? 'copy' : 'move'; card.classList.add('over'); } };
    card.ondragleave = ev => { if (!card.contains(ev.relatedTarget)) card.classList.remove('over'); };
    card.ondrop = ev => dropOnWave(ev, i);
    const foot = el('div', { className: 'we-wf' },
      el('button', { textContent: '◀', title: T('wavedit.rt.move_wave_earlier', 'Move wave earlier'), disabled: i === 0, onclick: () => moveWave(i, -1) }),
      el('button', { textContent: '▶', title: T('wavedit.rt.move_wave_later', 'Move wave later'), disabled: i === script.waves.length - 1, onclick: () => moveWave(i, 1) }),
      el('button', { textContent: '⧉', title: T('wavedit.rt.duplicate_wave', 'Duplicate wave'), onclick: () => dupWave(i) }),
      el('button', { textContent: '✕', title: T('wavedit.rt.delete_wave', 'Delete wave'), disabled: script.waves.length <= 1, onclick: () => delWave(i) }));
    card.append(head, groups, foot);
    return card;
  });
  const add = el('button', { className: 'we-add', textContent: '+', title: T('wavedit.rt.add_a_wave', 'Add a wave'), onclick: () => addWave() });
  box.replaceChildren(...cards, add);
  box.scrollLeft = keepScroll;
  $('#tlNote').textContent = T('wavedit.rt.length_wave_s_v1', '{length, plural, one {# wave} other {# waves}} · {v1, plural, one {# enemy} other {# enemies}} in total', { length: script.waves.length, v1: R.stats.totalEnemies ?? 0 });
  $('#addWave').disabled = script.waves.length >= C.LIMITS.waves[1];
}
function addWave() {
  if (script.waves.length >= C.LIMITS.waves[1]) return toast(T('wavedit.rt.at_most_v1_waves', 'At most {v1} waves', { v1: C.LIMITS.waves[1] }), true);
  change(() => { script.waves.push(C.defaultWave()); sel = { wave: script.waves.length - 1, group: -1 }; }, { structural: true });
}
function moveWave(i, d) { change(() => { const [w] = script.waves.splice(i, 1); script.waves.splice(i + d, 0, w); sel = { wave: i + d, group: -1 }; }, { structural: true }); }
function dupWave(i) {
  if (script.waves.length >= C.LIMITS.waves[1]) return toast(T('wavedit.rt.at_most_v1_waves', 'At most {v1} waves', { v1: C.LIMITS.waves[1] }), true);
  change(() => { const w = clone(script.waves[i]); delete w.mult; script.waves.splice(i + 1, 0, w); sel = { wave: i + 1, group: -1 }; }, { structural: true });
}
function delWave(i) { change(() => { script.waves.splice(i, 1); sel = { wave: Math.min(i, script.waves.length - 1), group: -1 }; }, { structural: true }); }
function removeGroup(w, g) { change(() => { script.waves[w].groups.splice(g, 1); sel = { wave: w, group: -1 }; }, { structural: true }); }

// ---------- charts ----------
const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function setup(canvas, h) {
  const dpr = window.devicePixelRatio || 1, w = Math.max(200, canvas.clientWidth || canvas.parentElement.clientWidth - 24);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.height = h + 'px';
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h); g.font = '11px "Segoe UI",sans-serif';
  return { g, w, h };
}
function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
const plot = { l: 40, r: 44, t: 8, b: 20 };
function axes(g, w, h, n, ymax, left, rightMax, rightFmt) {
  g.strokeStyle = cssv('--line'); g.fillStyle = cssv('--dim'); g.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = plot.t + (h - plot.t - plot.b) * (1 - i / 4);
    g.beginPath(); g.moveTo(plot.l, y); g.lineTo(w - plot.r, y); g.stroke();
    g.textAlign = 'right'; g.fillText(left(ymax * i / 4), plot.l - 4, y + 3);
    if (rightMax) { g.textAlign = 'left'; g.fillText(rightFmt(rightMax * i / 4), w - plot.r + 4, y + 3); }
  }
  const step = Math.max(1, Math.ceil(n / Math.floor((w - plot.l - plot.r) / 26)));
  g.textAlign = 'center';
  for (let i = 0; i < n; i += step) g.fillText(i + 1, plot.l + (w - plot.l - plot.r) * (i + 0.5) / n, h - 6);
}
function drawEnemies() {
  const cv = $('#chartEnemies'), { g, w, h } = setup(cv, 190);
  const n = R.stats.waves.length, ws = R.stats.waves;
  cv._geom = { n, w, kind: 'enemies' };
  if (!n) return;
  const maxE = niceMax(Math.max(...ws.map(s => s.enemies), 1)), maxT = niceMax(Math.max(...ws.map(s => s.threat), 1));
  axes(g, w, h, n, maxE, v => Math.round(v), view.threat ? maxT : 0, v => Math.round(v));
  const pw = w - plot.l - plot.r, ph = h - plot.t - plot.b, bw = pw / n;
  if (view.bars) ws.forEach((s, i) => {
    let y = plot.t + ph;
    for (const e of C.ENEMIES) {
      const c = s.byEnemy[e.id]; if (!c) continue;
      const hh = ph * c / maxE; y -= hh;
      g.fillStyle = e.color; g.fillRect(plot.l + bw * i + bw * 0.12, y, bw * 0.76, Math.max(1, hh - 0.5));
    }
    if (i === sel.wave) { g.strokeStyle = cssv('--gold'); g.lineWidth = 2; g.strokeRect(plot.l + bw * i + 1, plot.t, bw - 2, ph); }
  });
  if (view.threat) {
    g.strokeStyle = cssv('--gold'); g.lineWidth = 2; g.beginPath();
    ws.forEach((s, i) => { const x = plot.l + bw * (i + 0.5), y = plot.t + ph * (1 - s.threat / maxT); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
  }
  const used = C.ENEMIES.filter(e => ws.some(s => s.byEnemy[e.id]));
  $('#legendEnemies').replaceChildren(
    el('label', {}, el('input', { type: 'checkbox', checked: view.bars, onchange: ev => { view.bars = ev.target.checked; store.set('view', view); drawEnemies(); } }), T('wavedit.rt.enemy_bars', 'Enemy bars')),
    el('label', { title: T('wavedit.rt.a_rough_strength_estimate', 'A rough strength estimate (enemy strength x count x health). It is not a number from the game.') }, el('input', { type: 'checkbox', checked: view.threat, onchange: ev => { view.threat = ev.target.checked; store.set('view', view); drawEnemies(); } }), el('i', { style: `background:${cssv('--gold')}` }), T('wavedit.rt.threat_right_axis_estimate', 'Threat (right axis, estimate)')),
    ...used.map(e => el('span', {}, el('i', { style: 'background:' + e.color + ';height:9px;width:9px;border-radius:50%;margin-right:4px' }), e.label)));
}
function drawCurves() {
  const cv = $('#chartCurves'), { g, w, h } = setup(cv, 170);
  const n = R.script.waves.length;
  cv._geom = { n, w, kind: 'curves' };
  const keys = Object.keys(C.CURVES), shown = keys.filter(k => view.series[k]);
  const vals = shown.flatMap(k => R.script.waves.map(x => x.mult[k]));
  const hi = vals.length ? Math.max(...vals, 1) * 1.08 : 2, lo = vals.length ? Math.min(...vals, 1) * 0.92 : 0;
  const span = hi - lo || 1;
  axes(g, w, h, n, 1, () => '', 0, () => '');
  g.clearRect(0, 0, plot.l - 1, h - plot.b);
  g.fillStyle = cssv('--dim'); g.textAlign = 'right';
  for (let i = 0; i <= 4; i++) g.fillText(fmt(lo + span * i / 4, 2), plot.l - 4, plot.t + (h - plot.t - plot.b) * (1 - i / 4) + 3);
  const pw = w - plot.l - plot.r, ph = h - plot.t - plot.b;
  const y1 = plot.t + ph * (1 - (1 - lo) / span);
  g.setLineDash([4, 4]); g.strokeStyle = cssv('--dim'); g.beginPath(); g.moveTo(plot.l, y1); g.lineTo(w - plot.r, y1); g.stroke(); g.setLineDash([]);
  for (const k of shown) {
    g.strokeStyle = curveColor[k]; g.fillStyle = curveColor[k]; g.lineWidth = 2; g.beginPath();
    R.script.waves.forEach((x, i) => { const px = plot.l + pw * (i + 0.5) / n, py = plot.t + ph * (1 - (x.mult[k] - lo) / span); i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.stroke();
    if (n <= 40) R.script.waves.forEach((x, i) => { g.beginPath(); g.arc(plot.l + pw * (i + 0.5) / n, plot.t + ph * (1 - (x.mult[k] - lo) / span), 2.5, 0, 7); g.fill(); });
  }
  $('#legendCurves').replaceChildren(...keys.map(k => el('label', { title: C.CURVES[k].help }, el('input', { type: 'checkbox', checked: !!view.series[k], onchange: ev => { view.series[k] = ev.target.checked; store.set('view', view); drawCurves(); } }),
    el('i', { style: `background:${curveColor[k]}` }), C.CURVES[k].label)), el('span', { textContent: T('wavedit.rt.dashed_line_x1_no', 'Dashed line = x1 (no change)') }));
}
function wireChartHover() {
  for (const id of ['chartEnemies', 'chartCurves']) {
    const cv = $('#' + id), tip = $('#weTip');
    const waveAt = ev => {
      const r = cv.getBoundingClientRect(), gm = cv._geom; if (!gm || !gm.n) return -1;
      const x = ev.clientX - r.left - plot.l, pw = gm.w - plot.l - plot.r;
      const i = Math.floor(x / (pw / gm.n)); return i >= 0 && i < gm.n ? i : -1;
    };
    cv.onmousemove = ev => {
      const i = waveAt(ev); if (i < 0) { tip.style.display = 'none'; return; }
      const s = R.stats.waves[i], w = R.script.waves[i];
      tip.textContent = T('wavedit.rt.wave_v1_boss', 'Wave {n}{boss}\n', { n: i + 1, boss: w.bossWave ? T('wavedit.rt.boss_suffix', ' (boss)') : '' }) + (s ? T('wavedit.rt.enemies_enemies_threat_v1', '{enemies, plural, one {# enemy} other {# enemies}} · threat {threat} · spawns over ~{seconds}s\n', { enemies: s.enemies, threat: fmt(s.threat, 1), seconds: s.seconds }) : '') +
        T('wavedit.rt.health_x_health_damage', 'health x{health} · damage x{damage} · count x{count} · speed x{speed}', { health: w.mult.health, damage: w.mult.damage, count: w.mult.count, speed: w.mult.speed });
      tip.style.display = 'block'; tip.style.left = Math.min(ev.clientX + 14, innerWidth - 300) + 'px'; tip.style.top = ev.clientY + 14 + 'px';
    };
    cv.onmouseleave = () => { tip.style.display = 'none'; };
    cv.onclick = ev => { const i = waveAt(ev); if (i >= 0) { sel = { wave: i, group: -1 }; renderLive(); renderTab(); } };
  }
}

// ---------- minimap (schematic) ----------
function hashStr(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function drawMinimap(canvas, file) {
  const W = 300, H = 190, dpr = window.devicePixelRatio || 1;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  let seed = hashStr((file || 'none').toLowerCase());
  const rnd = () => { seed = Math.imul(seed ^ (seed >>> 15), 2246822507) >>> 0; seed = Math.imul(seed ^ (seed >>> 13), 3266489909) >>> 0; return ((seed ^ (seed >>> 16)) >>> 0) / 4294967296; };
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#162019'); bg.addColorStop(1, '#10151d');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#ffffff0d'; g.lineWidth = 1;
  for (let x = 0; x < W; x += 20) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let y = 0; y < H; y += 20) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  const core = { x: W * (0.45 + rnd() * 0.1), y: H * (0.42 + rnd() * 0.16) };
  const lanes = 2 + Math.floor(rnd() * 3);
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (let i = 0; i < lanes; i++) {
    const a = rnd() * Math.PI * 2, sx = W / 2 + Math.cos(a) * W * 0.46, sy = H / 2 + Math.sin(a) * H * 0.46;
    const mx = (sx + core.x) / 2 + (rnd() - 0.5) * 90, my = (sy + core.y) / 2 + (rnd() - 0.5) * 70;
    g.strokeStyle = '#6a5a3a'; g.lineWidth = 9; g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(mx, my, core.x, core.y); g.stroke();
    g.strokeStyle = '#8a7650'; g.lineWidth = 3; g.setLineDash([2, 7]); g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(mx, my, core.x, core.y); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#ff6f6f'; g.beginPath(); g.arc(sx, sy, 6, 0, 7); g.fill();
    for (let t = 0; t < 3; t++) { const u = 0.3 + t * 0.2, qx = (1 - u) * (1 - u) * sx + 2 * u * (1 - u) * mx + u * u * core.x, qy = (1 - u) * (1 - u) * sy + 2 * u * (1 - u) * my + u * u * core.y;
      g.fillStyle = '#62b0ff'; g.fillRect(qx + 8, qy - 4, 6, 6); }
  }
  g.fillStyle = '#e8b455'; g.save(); g.translate(core.x, core.y); g.rotate(Math.PI / 4); g.fillRect(-7, -7, 14, 14); g.restore();
  g.fillStyle = '#ffffff99'; g.font = '10px "Segoe UI",sans-serif'; g.fillText('spawn', 6, H - 8); g.fillStyle = '#e8b455'; g.fillText('core', 40, H - 8);
}

// ---------- inspector tabs ----------
const TABS = [['wave', T('dashboard.wave', 'Wave')], ['scaling', T('wavedit.rt.scaling', 'Scaling')], ['map', T('wavedit.rt.map_mission', 'Map & mission')], ['check', T('wavedit.rt.tab_check', 'Check')], ['langs', T('wavedit.rt.languages', 'Languages')], ['settings', T('nav.settings.t', 'Settings')]];
function setTab(t) { tab = t; store.set('tab', t); renderTabs(); renderTab(); }
function renderTabs() {
  $('#weTabs').replaceChildren(...TABS.map(([id, name]) => {
    const issues = id === 'check' ? R.errors.length : 0;
    return el('button', { className: tab === id ? 'on' : '', role: 'tab', id: 'weTabBtn-' + id, ariaSelected: String(tab === id), tabIndex: tab === id ? 0 : -1, textContent: name + (issues ? ` (${issues})` : ''), onclick: () => setTab(id),
      onkeydown: ev => {   // WAI-ARIA tabs: arrows, Home, End
        const i = TABS.findIndex(t => t[0] === id), n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[ev.key];
        if (n === undefined) return; ev.preventDefault(); setTab(TABS[(n + TABS.length) % TABS.length][0]); $('#weTabBtn-' + tab).focus();
      } });
  }));
  $('#weTab').setAttribute('aria-labelledby', 'weTabBtn-' + tab);
}
function renderTab() {
  const box = $('#weTab'), top = box.scrollTop;
  const f = { wave: tabWave, scaling: tabScaling, map: tabMap, check: tabCheck, langs: tabLangs, settings: tabSettings }[tab] || tabWave;
  box.replaceChildren(...f().filter(Boolean));
  box.scrollTop = top;
}
function tabWave() {
  const w = script.waves[sel.wave]; if (!w) return [];
  const L = C.LIMITS, out = [];
  out.push(section(T('wavedit.rt.wave_v1', 'Wave {v1}', { v1: sel.wave + 1 }),
    textField(T('wavedit.rt.label', 'Label'), w, 'label', { max: L.label, help: T('wavedit.rt.optional_name_shown_in', 'Optional name shown in the editor and by the runner.'), after: () => renderLive() }),
    checkField(T('wavedit.rt.boss_wave', 'Boss wave'), w, 'bossWave', { help: T('wavedit.rt.flags_the_wave_so', 'Flags the wave so the runner can show a boss banner. Mark the boss group below too.'), after: () => renderLive() }),
    numField(T('wavedit.rt.first_spawn_delay_s', 'First spawn delay (s)'), w, 'spawnDelay', { lim: L.spawnDelay, def: 0, help: T('wavedit.rt.seconds_after_the_wave', 'Seconds after the wave starts before the first group begins.') })));
  const hasBuild = w.buildSeconds !== null;
  const bt = el('input', { type: 'checkbox', checked: hasBuild, id: 'bt' });
  const btRow = el('div', { className: 'we-f' }, el('label', { htmlFor: 'bt', textContent: T('wavedit.rt.own_build_time', 'Own build time') }), bt, el('div', { className: 'h', textContent: T('wavedit.rt.off_the_level_s', 'Off: the level\'s normal build phase.') }));
  bt.onchange = () => { change(() => { w.buildSeconds = bt.checked ? 30 : null; }, { structural: true }); };
  out.push(btRow);
  if (hasBuild) out.push(numField(T('wavedit.rt.build_time_s', 'Build time (s)'), w, 'buildSeconds', { lim: L.buildSeconds, help: T('wavedit.rt.seconds_of_build_phase', 'Seconds of build phase before this wave.') }));
  out.push(el('h3', { textContent: T('wavedit.rt.enemy_groups', 'Enemy groups') }));
  if (!w.groups.length) out.push(el('p', { className: 'we-note', textContent: T('wavedit.rt.no_groups_yet_drag', 'No groups yet. Drag an enemy onto the wave, or click one in the list above the timeline.') }));
  w.groups.forEach((g, j) => out.push(el('div', { className: 'we-chip' + (j === sel.group ? ' sel' : ''), style: 'cursor:pointer;margin:2px 0', tabIndex: 0, onclick: () => { sel.group = j; renderLive(); renderTab(); }, onkeydown: ev => { if (ev.key === 'Enter') { sel.group = j; renderLive(); renderTab(); } } },
    el('i', { style: `background:${enemyInfo(g.enemy).color}` }), `${enemyInfo(g.enemy).label}`, el('em', { textContent: T('wavedit.rt.group_chip', '×{count}  after {delay}s', { count: g.count, delay: g.delay }) }))));
  const g = w.groups[sel.group];
  if (g) {
    out.push(section(T('wavedit.rt.group_v1', 'Group {v1}', { v1: sel.group + 1 }),
      selectField(T('wavedit.rt.enemy', 'Enemy'), g, 'enemy', C.ENEMIES.map(e => [e.id, e.label]), { structural: true }),
      numField(T('wavedit.rt.count', 'Count'), g, 'count', { lim: L.count, int: true, def: 10, help: T('wavedit.rt.before_the_count_curve', 'Before the Count curve is applied.') }),
      numField(T('wavedit.rt.start_after_s', 'Start after (s)'), g, 'delay', { lim: L.delay, def: 0, help: T('wavedit.rt.seconds_after_the_first', 'Seconds after the first spawn delay.') }),
      numField(T('wavedit.rt.seconds_between_spawns', 'Seconds between spawns'), g, 'interval', { lim: L.interval, def: 0.8, help: T('wavedit.rt.0_all_at_once', '0 = all at once.') }),
      checkField(T('wavedit.rt.boss', 'Boss'), g, 'boss', { help: T('wavedit.rt.marks_the_group_as', 'Marks the group as a boss for the runner and counts it as stronger in the chart.'), after: () => renderLive() }),
      numField(T('wavedit.rt.health_factor', 'Health factor'), g, 'health', { lim: L.health, def: 1, help: T('wavedit.rt.on_top_of_the', 'On top of the Health curve.') }),
      numField(T('wavedit.rt.size_factor', 'Size factor'), g, 'scale', { lim: L.scale, def: 1, help: T('wavedit.rt.1_normal_size', '1 = normal size.') }),
      el('div', { className: 'we-btnrow', style: 'margin-top:6px' },
        el('button', { textContent: T('wavedit.rt.remove_group', 'Remove group'), onclick: () => removeGroup(sel.wave, sel.group) }),
        el('button', { textContent: T('builds.rt.duplicate', 'Duplicate'), onclick: () => change(() => { w.groups.splice(sel.group + 1, 0, clone(g)); sel.group++; }, { structural: true }) }),
        el('button', { textContent: T('wavedit.rt.copy_to_all_waves', 'Copy to all waves'), title: T('wavedit.rt.add_this_group_to', 'Add this group to every other wave'), onclick: () => change(() => { script.waves.forEach((x, i) => { if (i !== sel.wave && x.groups.length < L.groups) x.groups.push(clone(g)); }); }, { structural: true }) }))));
  }
  return out;
}
const curvePresets = {
  flat: () => C.defaultCurve(),
  gentle: () => Object.assign(C.defaultCurve(), { type: 'linear', start: 1, end: 2 }),
  steep: () => Object.assign(C.defaultCurve(), { type: 'exponential', start: 1, end: 6 }),
  stairs: () => Object.assign(C.defaultCurve(), { type: 'step', start: 1, every: 5, inc: 0.25 }),
};
function tabScaling() {
  const out = [el('p', { className: 'we-note', textContent: T('wavedit.rt.each_curve_gives_a', 'Each curve gives a multiplier per wave. The chart in the middle updates as you type. Values are saved into every wave of the script.') })];
  for (const k of Object.keys(C.CURVES)) {
    const c = script.scaling[k], spec = C.CURVES[k], lim = [spec.min, spec.max];
    const body = el('div');
    const rebuild = () => body.replaceChildren(...curveFields(k, c, lim, rebuild));
    rebuild();
    const presets = el('div', { className: 'we-btnrow', style: 'margin:4px 0' }, ...[['flat', T('wavedit.rt.flat', 'Flat')], ['gentle', T('wavedit.rt.gentle', 'Gentle')], ['steep', T('wavedit.rt.steep', 'Steep')], ['stairs', T('wavedit.rt.stairs', 'Stairs')]].map(([id, t]) =>
      el('button', { textContent: t, title: T('wavedit.rt.use_preset', 'Use the {name} preset', { name: t.toLowerCase() }), onclick: () => { change(() => { script.scaling[k] = curvePresets[id](); }, { structural: true }); } })));
    out.push(el('div', { className: 'we-sec', style: 'margin:8px 0' }, el('h3', { textContent: spec.label }), el('div', { className: 'we-note', textContent: spec.help }), presets, body));
  }
  return out;
}
function curveFields(k, c, lim, rebuild) {
  const out = [selectField(T('wavedit.rt.shape', 'Shape'), c, 'type', Object.entries(C.CURVE_TYPES), { structural: true })];
  if (c.type !== 'flat') out.push(numField(c.type === 'step' ? T('wavedit.rt.start_value', 'Start value') : T('wavedit.rt.start_wave_1', 'Start (wave 1)'), c, 'start', { lim, def: 1 }));
  if (c.type === 'linear' || c.type === 'exponential') out.push(numField(T('wavedit.rt.end_last_wave', 'End (last wave)'), c, 'end', { lim, def: 1 }));
  if (c.type === 'step') out.push(numField(T('wavedit.rt.add_every_n_waves', 'Add every N waves'), c, 'every', { lim: [1, 200], int: true, def: 5 }), numField(T('wavedit.rt.amount_added', 'Amount added'), c, 'inc', { lim: [-1000, 1000], def: 0.25, step: 0.05, help: T('wavedit.rt.can_be_negative', 'Can be negative.') }));
  if (c.type === 'custom') {
    c.points.forEach((p, i) => out.push(numField(T('wavedit.rt.point_wave', 'Point {n} wave', { n: i + 1 }), p, 'wave', { lim: [1, C.LIMITS.waves[1]], int: true }), numField(T('wavedit.rt.point_value', 'Point {n} value', { n: i + 1 }), p, 'value', { lim }),
      el('button', { textContent: T('wavedit.rt.remove_point', 'Remove point {n}', { n: i + 1 }), onclick: () => { change(() => { c.points.splice(i, 1); }, { structural: true }); } })));
    out.push(el('button', { textContent: T('wavedit.rt.add_point', 'Add point'), onclick: () => change(() => { const last = c.points[c.points.length - 1]; c.points.push({ wave: Math.min(C.LIMITS.waves[1], (last ? last.wave : 0) + 5), value: last ? last.value : 1 }); }, { structural: true }) }));
  }
  return out;
}
function tabMap() {
  const out = [];
  const files = M ? [...new Set([...M.stockFiles, ...M.otherMaps.map(n => n + '.udk')])].sort((a, b) => a.localeCompare(b)) : [];
  const mapSel = el('select', { id: 'mapSel' }, el('option', { value: '', textContent: '(none)' }), ...files.map(f => el('option', { value: f, textContent: f.replace(/\.udk$/i, ''), selected: f === script.map.file })));
  mapSel.onchange = () => change(() => { script.map.file = mapSel.value; const p = stockByFile(mapSel.value)[0]; mis = defaultMission(mapSel.value); if (p) mis.base = p.EntryIdentifierTag; checkMission(); }, { structural: true });
  const cv = el('canvas', { id: 'weMini', width: 300, height: 190 });
  out.push(section(T('wavedit.rt.map', 'Map'), el('div', { className: 'we-f' }, el('label', { htmlFor: 'mapSel', textContent: T('wavedit.rt.base_map', 'Base map') }), mapSel, el('div', { className: 'h', textContent: T('wavedit.rt.maps_from_the_stock', 'Maps from the stock missions, plus other maps found in this game.') })),
    view.minimap ? el('div', {}, cv, el('div', { className: 'we-note', textContent: T('wavedit.rt.schematic_only_drawn_from', 'Schematic only: drawn from the map file name, not the real level.') })) : null));
  if (view.minimap) setTimeout(() => drawMinimap(cv, script.map.file), 0);
  if (!M) { out.push(el('p', { className: 'we-note', textContent: T('wavedit.rt.the_mission_list_could', 'The mission list could not be loaded.') })); return out; }
  const bases = stockByFile(script.map.file);
  const baseOpts = (bases.length ? bases : M.stock).map(e => [e.EntryIdentifierTag, `${e.LevelFriendlyName || e.EntryIdentifierTag} (${e.EntryIdentifierTag})`]);
  const rec = customRec(script.map.tag);
  out.push(section(T('wavedit.rt.mission', 'Mission'),
    el('p', { className: 'we-note', textContent: rec ? T('wavedit.rt.this_mission_exists_saving', 'This mission exists. Saving updates it.') : T('wavedit.rt.saving_adds_a_new', 'Saving adds a new custom mission to the Missions list. Press "Apply to game" afterwards.') }),
    el('div', { className: 'we-f' }, el('label', { textContent: T('wavedit.rt.copy_settings_from', 'Copy settings from') }),
      el('select', { onchange: ev => { change(() => { mis.base = ev.target.value; pullBase(mis); checkMission(); }, { structural: true }); } }, ...baseOpts.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === mis.base }))),
      el('div', { className: 'h', textContent: T('wavedit.rt.the_stock_mission_this', 'The stock mission this one is cloned from. Its map, rewards and unlock rules carry over.') })),
    textField(T('wavedit.rt.tag', 'Tag'), script.map, 'tag', { max: 8, help: T('wavedit.rt.3_8_characters_a', '3-8 characters, A-Z and 0-9, starting with a letter. Must be unique.'), fix: v => v.toUpperCase(), check: v => v && !C.TAG_RE.test(v.toUpperCase()) ? T('wavedit.rt.use_3_8_characters', 'Use 3-8 characters A-Z or 0-9, starting with a letter') : '', after: () => { checkMission(); } }),
    el('div', { className: 'we-btnrow' }, el('button', { textContent: T('wavedit.rt.suggest_a_tag', 'Suggest a tag'), onclick: () => change(() => { script.map.tag = suggestTag(); checkMission(); }, { structural: true }) })),
    el('div', { className: 'we-note', textContent: T('wavedit.rt.the_mission_name_and', 'The mission name and description are the script title and description (Check tab, or edit below).') }),
    textField(T('wavedit.rt.name_title', 'Name / title'), script, 'title', { max: C.LIMITS.title, after: () => { checkMission(); } }),
    textField(T('mods.rt.f_desc', 'Description'), script, 'description', { max: C.LIMITS.description, multiline: true, after: () => { checkMission(); } }),
    el('div', { className: 'we-f' }, el('label', { textContent: T('missions.game_mode', 'Game mode') }),
      el('select', { onchange: ev => { change(() => { mis.mode = ev.target.value; checkMission(); }); } }, el('option', { value: '', textContent: T('wavedit.rt.normal_campaign', 'Normal campaign'), selected: !mis.mode }), ...M.modes.map(m => el('option', { value: m, textContent: m.replace(/^.*\./, ''), selected: m === mis.mode }))),
      el('div', { className: 'h', textContent: T('wavedit.rt.only_classes_that_stock', 'Only classes that stock missions already use.') })),
    numField(T('wavedit.rt.recommended_hero_level', 'Recommended hero level'), mis, 'hero', { lim: [0, 500], int: true, def: 0, after: checkMission }),
    numField(T('wavedit.rt.xp_multiplier', 'XP multiplier'), mis, 'xp', { lim: [0, 1000], def: 1, after: checkMission }),
    numField(T('play.max_players', 'Max players'), mis, 'players', { lim: [1, 16], int: true, def: 4, after: checkMission }),
    checkField(T('wavedit.rt.always_unlocked', 'Always unlocked'), mis, 'unlocked', { help: T('wavedit.rt.off_the_mission_stays', 'Off: the mission stays locked.'), after: checkMission }),
    checkField(T('wavedit.rt.special_challenge_mission', 'Special (challenge) mission'), mis, 'special', { after: checkMission }),
    el('div', { id: 'misBox' }, ...misBoxItems()),
    el('div', { className: 'we-note', textContent: T('wavedit.rt.last_wave_is_set', 'Last wave is set to the number of waves ({length}). More options are on the Missions page.', { length: script.waves.length }) }),
    el('div', { className: 'we-btnrow', style: 'margin-top:8px' },
      el('button', { className: 'primary', textContent: rec ? T('wavedit.rt.update_mission', 'Update mission') : T('missions.rt.add_mission', 'Add mission'), disabled: !writable(), onclick: () => run(async () => { await saveMission(); toast(T('wavedit.rt.mission_tag_saved_press', 'Mission {tag} saved. Press "Apply to game" to write it into the game.', { tag: script.map.tag })); renderTab(); }) }),
      rec ? el('button', { textContent: T('wavedit.rt.remove_mission', 'Remove mission'), disabled: !writable(), onclick: () => run(async () => {
        const a = await confirmBox(T('wavedit.rt.remove_the_custom_mission', 'Remove the custom mission {tag}? The wave script stays.', { tag: script.map.tag }), T('builds.rt.remove', 'Remove'));
        if (!a.ok) return;
        await api('/api/missions/delete', { tag: script.map.tag }); M = await api('/api/missions'); setStatus(); renderTab(); toast(T('wavedit.rt.mission_removed', 'Mission removed'));
      }) }) : null)));
  return out;
}
function suggestTag() {
  const used = new Set([...M.stock.map(e => e.EntryIdentifierTag), ...M.custom.map(c => c.set.EntryIdentifierTag)]);
  let base = (script.title || script.name).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z]/.test(base)) base = 'X' + base;
  base = ('XM' + base.replace(/^X/, '')).slice(0, 6);
  for (let i = 0; i < 100; i++) { const t = (base + (i ? i : '')).slice(0, 8); if (C.TAG_RE.test(t) && !used.has(t)) return t; }
  return 'XMWAVE1';
}
function tabCheck() {
  const out = [];
  out.push(section(T('wavedit.rt.script_file', 'Script file'),
    textField(T('wavedit.rt.file_name', 'File name'), script, 'name', { max: 40, help: T('wavedit.rt.file_name_help', 'Saved as ForgeMods\\waves\\NAME.json. Lower case a-z, 0-9, _ or -.'), check: v => C.NAME_RE.test(v) ? '' : T('wavedit.rt.lower_case_letters_digits', 'Lower case letters, digits, _ or - (1-40), starting with a letter or digit'), after: () => { renderLive(); } }),
    textField(T('wavedit.rt.title', 'Title'), script, 'title', { max: C.LIMITS.title, check: v => v.trim() ? '' : T('wavedit.rt.a_title_is_required', 'A title is required'), after: () => { renderLive(); checkMission(); } })));
  const rep = el('div', { id: 'weReport' }); rep.append(...buildReport().filter(Boolean)); out.push(rep);
  out.push(el('h3', { textContent: T('mods.rt.export', 'Export') }), el('div', { className: 'we-btnrow' },
    el('button', { textContent: T('wavedit.rt.copy_json', 'Copy JSON'), onclick: async () => { try { await navigator.clipboard.writeText(JSON.stringify(R.script, null, 1)); toast(T('ui.copiedshort', 'Copied')); } catch { toast(T('wavedit.rt.the_browser_would_not', 'The browser would not copy. Use Download instead.'), true); } } }),
    el('button', { textContent: T('wavedit.rt.download_file', 'Download file'), onclick: () => {
      const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(R.script, null, 1) + '\n'], { type: 'application/json' })), download: (C.NAME_RE.test(script.name) ? script.name : 'waves') + '.json' });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } })));
  return out;
}
function buildReport() {
  const out = [];
  const list = (cls, items) => items.length ? el('div', { className: 'we-box ' + (cls === 'e' ? 'err' : 'wrn') }, ...items.map(t => el('div', { className: cls, textContent: (cls === 'e' ? '✕ ' : '! ') + t }))) : null;
  out.push(el('h3', { textContent: T('wavedit.rt.script_check', 'Script check') }),
    R.errors.length || R.warnings.length ? null : el('div', { className: 'we-box ok', textContent: T('wavedit.rt.the_script_is_valid', 'The script is valid.') }),
    list('e', R.errors), list('w', R.warnings));
  if (script.map.tag) {
    out.push(el('h3', { textContent: T('wavedit.rt.mission_check', 'Mission check ({tag})', { tag: script.map.tag }) }));
    out.push(...misBoxItems());
  }
  out.push(el('h3', { textContent: T('wavedit.rt.per_wave', 'Per wave') }));
  const t = el('table', { className: 'we-table' }, el('thead', {}, el('tr', {}, ...[T('dashboard.wave', 'Wave'), T('dashboard.enemies', 'Enemies'), T('wavedit.rt.threat', 'Threat'), T('wavedit.rt.spawn_s', 'Spawn s'), T('wavedit.rt.hp_x', 'HP x'), T('wavedit.rt.dmg_x', 'Dmg x')].map(h => el('th', { textContent: h })))),
    el('tbody', {}, ...R.stats.waves.map((s, i) => el('tr', {}, ...[s.wave, s.enemies, fmt(s.threat, 1), s.seconds, R.script.waves[i].mult.health, R.script.waves[i].mult.damage].map(v => el('td', { textContent: v }))))));
  out.push(t, el('p', { className: 'we-note', textContent: T('wavedit.rt.threat_is_a_rough', 'Threat is a rough estimate for comparing waves, not a game value. Spawn s is only the time spent spawning.') }));
  return out;
}
function fillReport() { const r = $('#weReport'); if (r && tab === 'check') r.replaceChildren(...buildReport().filter(Boolean)); }
function fillMisBox() { const r = $('#misBox'); if (r && tab === 'map') r.replaceChildren(...misBoxItems()); }
function misBoxItems() {
  if (!script.map.tag) return [el('p', { className: 'we-note', textContent: T('wavedit.rt.enter_a_tag_to', 'Enter a tag to check the mission.') })];
  if (!script.map.file) return [el('p', { className: 'we-note', textContent: T('wavedit.rt.choose_a_map_to', 'Choose a map to check the mission.') })];
  if (!misCheck) return [el('p', { className: 'we-note', textContent: T('wavedit.rt.checking', 'Checking…') })];
  const o = [];
  misCheck.errors.forEach(e => o.push(el('div', { className: 'we-box err' }, el('div', { className: 'e', textContent: '✕ ' + e }))));
  misCheck.warnings.forEach(e => o.push(el('div', { className: 'we-box wrn' }, el('div', { className: 'w', textContent: '! ' + e }))));
  if (!o.length) o.push(el('div', { className: 'we-box ok', textContent: T('wavedit.rt.the_mission_is_valid', 'The mission is valid.') }));
  return o;
}
function tabLangs() {
  const out = [el('p', { className: 'we-note', textContent: T('wavedit.rt.the_game_language_is', 'The game language is {mainLang} (set by DD_LANG). "Apply to game" patches that package; the other installed languages below get the same custom missions from their own originals. Item edits are not copied to other languages.', { mainLang: S ? S.mainLang : '?' }) })];
  if (!S) return out;
  const pick = store.get('langPick', null);
  const checked = l => (pick ? pick.includes(l.lang) : true);
  const rows = S.languages.map(l => {
    const cb = el('input', { type: 'checkbox', checked: !l.main && checked(l), disabled: l.main, id: 'lg_' + l.lang });
    cb.onchange = () => { const cur = S.languages.filter(x => !x.main && document.getElementById('lg_' + x.lang).checked).map(x => x.lang); store.set('langPick', cur); };
    return el('div', { className: 'we-f' }, el('label', { htmlFor: cb.id, textContent: `${l.lang}  ·  ${l.file}` }),
      el('span', {}, cb, ' ', l.main ? el('span', { className: 'we-badge', textContent: T('wavedit.rt.main_apply_button', 'main (Apply button)') }) : null, el('span', { className: 'we-badge' + (l.modified ? ' on' : ''), textContent: l.modified ? T('wavedit.rt.patched', 'patched') : T('wavedit.rt.original', 'original') }),
        l.pending ? el('span', { className: 'we-badge', style: 'color:var(--gold);border-color:#6a5126', textContent: T('missions.rt.not_applied', 'not applied yet') }) : null));
  });
  out.push(section(T('wavedit.rt.installed_languages', 'Installed languages'), ...rows));
  const chosen = () => S.languages.filter(l => !l.main && document.getElementById('lg_' + l.lang).checked).map(l => l.lang);
  const act = (path, label) => run(async () => {
    const r = await api(path, { languages: chosen() });
    toast(label + ': ' + r.result.map(x => `${x.lang} ${x.action}`).join(', '));
    await refreshState();
  });
  out.push(el('div', { className: 'we-btnrow' },
    el('button', { className: 'primary', textContent: T('wavedit.rt.apply_to_selected_languages', 'Apply to selected languages'), disabled: !writable(), title: T('wavedit.rt.patch_the_selected_languages', 'Patch the selected languages now (the main language is applied with the Apply to game button)'), onclick: () => act('/api/wavedit/langs/apply', T('wavedit.rt.applied', 'Applied')) }),
    el('button', { textContent: T('wavedit.rt.restore_selected', 'Restore selected'), disabled: !writable(), onclick: () => act('/api/wavedit/langs/restore', T('wavedit.rt.restored', 'Restored')) }),
    el('button', { textContent: T('wavedit.rt.verify_all', 'Verify all'), title: T('wavedit.rt.read_every_package_back', 'Read every package back and list the custom missions found (slow)'), onclick: () => run(async () => {
      toast(T('wavedit.rt.reading_packages_this_takes', 'Reading packages, this takes a while…'));
      const r = await api('/api/wavedit/langs/verify', {});
      const box = $('#langVerify'); box.replaceChildren(...r.languages.map(v => el('div', { className: v.ok ? '' : 'e', textContent: v.error ? `${v.lang}: ${v.error}` : T('wavedit.rt.lang_verify', '{lang}: {entries, plural, one {# mission} other {# missions}}, {custom} custom{missing}{ok}', { lang: v.lang, entries: v.entries, custom: v.custom, missing: v.missing.length ? T('wavedit.rt.missing_list', ', missing {list}', { list: v.missing.join(', ') }) : '', ok: v.ok ? ' ✓' : ' ✕' }) })));
      box.className = 'we-box ' + (r.languages.every(v => v.ok) ? 'ok' : 'err');
    }) })));
  out.push(el('div', { id: 'langVerify' }));
  if (S.lastSync) out.push(el('div', { className: 'we-box ' + (S.lastSync.ok ? 'ok' : 'err') },
    el('div', { textContent: T('wavedit.rt.last_run', 'Last run: {time}', { time: new Date(S.lastSync.time).toLocaleTimeString() }) + (S.lastSync.ok ? ' ' + (S.lastSync.result || []).map(x => `${x.lang} ${x.action}`).join(', ') : ' ' + T('wavedit.rt.failed_err', 'failed: {err}', { err: S.lastSync.error })) })));
  out.push(el('p', { className: 'we-note', textContent: T('wavedit.rt.whether_apply_to_game', 'Whether "Apply to game" also patches other languages is a setting (Settings tab).') }));
  return out;
}
function tabSettings() {
  if (!S) return [];
  cfgDraft = cfgDraft || clone(S.config);
  const out = [el('p', { className: 'we-note', textContent: T('wavedit.rt.saved_on_the_tool', 'Saved on the tool, not in the browser. Changed values are highlighted.') })];
  const errs = el('div', { className: 'we-box err', style: 'display:none' });
  for (const s of S.configSpec) {
    const changed = JSON.stringify(cfgDraft[s.key]) !== JSON.stringify(S.defaults[s.key]);
    let row;
    if (s.type === 'bool') row = checkField(s.label, cfgDraft, s.key, { help: s.help });
    else if (s.type === 'int') row = numField(s.label, cfgDraft, s.key, { lim: [s.min, s.max], int: true, def: s.def, help: s.help });
    else {
      const opts = s.type === 'builds' ? S.builds.map(b => [b.id, (b.forgeMods ? T('wavedit.rt.n_bit', '{build}-bit', { build: b.id }) : T('wavedit.rt.n_bit_no_folder', '{build}-bit (no ForgeMods folder)', { build: b.id }))]) : S.languages.filter(l => !l.main).map(l => [l.lang, l.lang]);
      row = el('div', { className: 'we-f' }, el('label', { textContent: s.label }), el('span', {}, ...opts.map(([v, t]) => el('label', { style: 'margin-right:10px;display:inline-flex;gap:4px' },
        el('input', { type: 'checkbox', checked: cfgDraft[s.key].includes(v), onchange: ev => { const set = new Set(cfgDraft[s.key]); ev.target.checked ? set.add(v) : set.delete(v); cfgDraft[s.key] = [...set].sort(); } }), t))),
      el('div', { className: 'h', textContent: s.help }));
    }
    if (changed) row.classList.add('changed');
    out.push(row);
  }
  out.push(errs, el('div', { className: 'we-btnrow', style: 'margin:8px 0' },
    el('button', { className: 'primary', textContent: T('history.rt.save_settings', 'Save settings'), disabled: !writable(), onclick: () => run(async () => {
      try { const r = await api('/api/wavedit/config', { config: cfgDraft }); S.config = r.config; cfgDraft = null; toast(T('wavedit.rt.settings_saved', 'Settings saved')); renderTab(); }
      catch (e) { errs.style.display = 'block'; errs.textContent = e.message; throw e; }
    }) }),
    el('button', { textContent: T('history.rt.reset_defaults', 'Reset to defaults'), disabled: !writable(), onclick: () => run(async () => { const r = await api('/api/wavedit/config/reset', {}); S.config = r.config; cfgDraft = null; toast(T('wavedit.rt.defaults_restored', 'Defaults restored')); renderTab(); }) })));
  const v = (label, key, help) => checkField(label, view, key, { help, after: () => { store.set('view', view); applyView(); renderAll(); } });
  out.push(section(T('wavedit.rt.view_this_browser', 'View (this browser)'), v(T('wavedit.rt.compact_timeline', 'Compact timeline'), 'compact', T('wavedit.rt.narrower_wave_cards', 'Narrower wave cards.')), v(T('wavedit.rt.show_map_preview', 'Show map preview'), 'minimap', T('wavedit.rt.the_schematic_map_on', 'The schematic map on the Map tab.')),
    el('div', { className: 'we-btnrow' }, el('button', { textContent: T('assets.reset_view', 'Reset view'), onclick: () => { view = clone(DEFAULT_VIEW); store.set('view', view); applyView(); renderAll(); toast(T('wavedit.rt.view_reset', 'View reset')); } }))));
  out.push(section(T('wavedit.saved_scripts', 'Saved scripts'),
    el('p', { className: 'we-note', textContent: S.builds.map(b => `${b.id}-bit: ${b.dir}`).join('   ') })));
  return out;
}

// ---------- library ----------
function renderLibrary() {
  const q = $('#libSearch').value.trim().toLowerCase();
  const list = (S ? S.library : []).filter(s => !q || s.name.includes(q) || (s.title || '').toLowerCase().includes(q));
  $('#weLibList').replaceChildren(...(list.length ? list.map(s => el('div', { className: 'row' + (s.name === loadedName ? ' sel' : ''), tabIndex: 0, onclick: () => run(() => openScript(s.name)), onkeydown: ev => { if (ev.key === 'Enter') run(() => openScript(s.name)); } },
    el('div', { className: 't' }, el('div', { textContent: s.title || s.name }),
      el('small', { textContent: s.damaged ? T('wavedit.rt.damaged_file', 'damaged file') : s.name + ' · ' + T('wavedit.rt.n_waves', '{n, plural, one {# wave} other {# waves}}', { n: s.waves }) + (s.map ? ' · ' + s.map.replace(/\.udk$/i, '') : '') }),
      el('small', {}, el('span', { className: 'we-badge' + (s.deployed['32'] ? ' on' : ''), textContent: T('wavedit.rt.n_bit', '{build}-bit', { build: 32 }) + (s.deployed['32'] ? '' : ' –') }), el('span', { className: 'we-badge' + (s.deployed['64'] ? ' on' : ''), textContent: T('wavedit.rt.n_bit', '{build}-bit', { build: 64 }) + (s.deployed['64'] ? '' : ' –') }))),
    el('button', { className: 'ghost', textContent: '✕', title: T('wavedit.rt.delete_this_script', 'Delete this script'), onclick: ev => { ev.stopPropagation(); run(() => deleteScript(s)); } })))
    : [S && S.library.length ? el('div', { className: 'empty', textContent: T('wavedit.rt.no_script_matches_the', 'No script matches the search.') }) : (window.Forge && Forge.loaded ? Forge.empty({ icon: 'scroll', title: T('wavedit.rt.no_saved_scripts_yet', 'No saved scripts yet'), text: T('wavedit.rt.build_waves_on_the', 'Build waves on the right, then Save script. Scripts you save show up here.'), compact: true, actions: [{ label: T('wavedit.rt.start_a_new_script', 'Start a new script'), onClick: () => $('#newScript').click() }] }) : el('div', { className: 'empty', textContent: T('wavedit.rt.no_saved_scripts_yet', 'No saved scripts yet') }))]));
  $('#libNote').textContent = loadedName ? T('wavedit.rt.editing_loadedname_changes', 'Editing: {loadedName}{changes}', { loadedName, changes: dirty ? T('wavedit.rt.unsaved_suffix', ' (unsaved changes)') : '' }) : (dirty ? T('wavedit.rt.new_script_not_saved', 'New script (not saved)') : '');
}
async function deleteScript(s) {
  if (!writable()) throw new Error(T('wavedit.rt.close_dungeon_defenders_first', 'Close Dungeon Defenders first.'));
  const dep = s.deployed['32'] || s.deployed['64'];
  const a = await confirmBox(T('wavedit.rt.delete_the_script_name', 'Delete the script "{name}" from the library? A backup copy is kept.', { name: s.name }), T('settings.delete', 'Delete'), dep ? T('wavedit.rt.also_remove_it_from', 'Also remove it from the game folder') : null);
  if (!a.ok) return;
  await api('/api/wavedit/delete', { name: s.name, removeDeployed: a.checked });
  if (loadedName === s.name) loadedName = null;
  await refreshState(); toast(T('wavedit.rt.deleted', 'Deleted {name}', { name: s.name }));
}

// ---------- shell ----------
function setStatus() {
  const m = M ? M.missions : null, s = $('#status');
  const parts = [];
  if (S && S.gameRunning) parts.push(T('wavedit.rt.game_running_saving_is', 'Game running: saving is off'));
  if (m) parts.push(T('wavedit.rt.n_custom_missions', '{n, plural, one {# custom mission} other {# custom missions}}', { n: m.count }) + (m.pending ? T('wavedit.rt.not_applied_yet', ' · not applied yet') : m.count ? T('wavedit.rt.applied_suffix', ' · applied') : ''));
  s.textContent = parts.join(' · ') || T('wavedit.rt.ready', 'Ready');
  s.className = 'pill' + (S && S.gameRunning ? ' dirty' : m && m.pending ? ' dirty' : '');
  $('#sub').textContent = M ? T('wavedit.rt.length_stock_missions_language', '{n, plural, one {# stock mission} other {# stock missions}} · language {language}', { n: M.stock.length, language: M.language }) : T('wavedit.rt.build_waves_and_missions', 'Build waves and missions');
  for (const id of ['#saveScript', '#saveBoth', '#install']) $(id).disabled = !writable();
}
function applyView() { document.body.classList.toggle('compact', !!view.compact); }
function renderLive() { // everything that depends on the script, except the inspector
  renderTimeline(); drawEnemies(); drawCurves(); renderTabs(); renderLibrary();
  fillReport();
}
function renderAll() { renderPalette(); renderLive(); renderTab(); setStatus(); }
async function run(fn) { try { return await fn(); } catch (e) { toast(e.message, true); if (e.data && e.data.issues && e.data.issues.length > 1) console.warn(e.data.issues); } }
async function refreshState() { S = await api('/api/wavedit/state'); setStatus(); renderLibrary(); if (tab === 'langs') renderTab(); }

async function init() {
  applyView();
  try { [S, M] = await Promise.all([api('/api/wavedit/state'), api('/api/missions')]); }
  catch (e) { toast(T('wavedit.rt.could_not_reach_the', 'Could not reach the tool: {msg}', { msg: e.message }), true); return; }
  const d = store.get('draft', null);
  if (d && d.script) {
    const n = C.normalize(d.script);
    script = n.script; mis = d.mis || defaultMission(script.map.file); loadedName = d.loadedName || null; dirty = !!d.dirty;
    if (dirty) toast(T('wavedit.rt.restored_your_unsaved_draft', 'Restored your unsaved draft'));
  } else mis = defaultMission(script.map.file);
  recompute(); renderAll(); wireChartHover(); updateUndo(); checkMission();
  $('#libSearch').oninput = renderLibrary;
  $('#newScript').onclick = () => run(newScript);
  $('#importBtn').onclick = importBox;
  $('#addWave').onclick = addWave;
  $('#autoFill').onclick = autoFillBox;
  $('#undo').onclick = undo; $('#redo').onclick = redo;
  $('#saveScript').onclick = () => run(() => saveScript());
  $('#saveBoth').onclick = () => run(async () => {
    await saveMission();
    await saveScript();
    toast(T('wavedit.rt.mission_tag_and_script', 'Mission {tag} and script {name} saved. Press "Apply to game" to write the mission into the game.', { tag: script.map.tag, name: script.name }));
  });
  $('#install').onclick = () => run(async () => {
    await api('/api/install', {});
    M = await api('/api/missions'); await refreshState(); toast(T('wavedit.rt.applied_to_the_game', 'Applied to the game files') + (S.lastSync ? (S.lastSync.ok ? ' ' + T('wavedit.rt.other_languages', '(other languages: {list})', { list: (S.lastSync.result || []).map(x => x.lang + ' ' + x.action).join(', ') }) : ' ' + T('wavedit.rt.other_languages_failed', '(other languages failed: {err})', { err: S.lastSync.error })) : ''), !!(S.lastSync && !S.lastSync.ok));
  });
  document.addEventListener('keydown', ev => {
    if (!(ev.ctrlKey || ev.metaKey) || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (ev.key === 'z') { ev.preventDefault(); undo(); } else if (ev.key === 'y') { ev.preventDefault(); redo(); }
    else if (ev.key === 's') { ev.preventDefault(); run(() => saveScript()); }
  });
  whenForge(f => {
    for (const [keys, label] of [[['Ctrl', 'S'], T('wavedit.rt.save_the_script', 'Save the script')], [['Ctrl', 'Z'], T('settings.rt.undo', 'Undo')], [['Ctrl', 'Y'], T('leveledit.redo', 'Redo')], [['Enter'], T('wavedit.rt.add_the_focused_enemy', 'Add the focused enemy to the selected wave')], [['Delete'], T('wavedit.rt.remove_the_focused_group', 'Remove the focused group')]]) f.registerShortcut({ keys, label, group: T('nav.wavedit.t', 'Wave editor') });
    f.registerCommand({ id: 'we-save', title: T('wavedit.rt.wave_editor_save_script', 'Wave editor: save script'), group: T('nav.wavedit.t', 'Wave editor'), keywords: 'store library', run: () => $('#saveScript').click() });
    f.registerCommand({ id: 'we-wave', title: T('wavedit.rt.wave_editor_add_a', 'Wave editor: add a wave'), group: T('nav.wavedit.t', 'Wave editor'), run: () => $('#addWave').click() });
    f.registerCommand({ id: 'we-new', title: T('wavedit.rt.wave_editor_new_script', 'Wave editor: new script'), group: T('nav.wavedit.t', 'Wave editor'), run: () => $('#newScript').click() });
    renderLibrary();
  });
  window.addEventListener('beforeunload', ev => { if (dirty) { ev.preventDefault(); ev.returnValue = ''; } });
  window.addEventListener('resize', () => { clearTimeout(init.rt); init.rt = setTimeout(() => { drawEnemies(); drawCurves(); }, 120); });
  setInterval(() => { if (!document.hidden && !document.querySelector('dialog[open]')) refreshState().catch(() => {}); }, 8000);
}
init();
