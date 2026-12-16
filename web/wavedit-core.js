'use strict';
/*
 * Wave script model shared by the browser page (wavedit-page.js) and the server extension (server/ext/wavedit.js).
 * Pure functions, no DOM, no file access. Format: see "Wave scripts" in MODDING.md.
 *
 *   normalize(raw)  -> { script, errors, warnings, stats }   canonical copy (unknown keys dropped), curves resolved per wave
 *   curveValue(curve, wave, total)                            one value of a scaling curve
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WaveCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  // Message text goes through the page's translator when there is one; the server and the tests get the English text with the variables filled in.
  const T = (k, d, v) => (typeof window !== 'undefined' && window.Forge && window.Forge.t ? window.Forge.t(k, d, v) : String(d).replace(/\{(\w+)\}/g, (m, n) => (v && n in v ? v[n] : m)));
  const FORMAT = 'forge-waves', VERSION = 1;

  // Stock enemy templates (DunDefArchetypes.Enemy<Name>). "threat" is a rough relative strength used only for the chart
  // in the editor; it is not a number read from the game.
  const ENEMIES = [
    { id: 'Goblin', label: 'Goblin', threat: 1, color: '#6fd58a', note: T('wavedit.rt.weak_fast_comes_in', 'Weak, fast, comes in numbers') },
    { id: 'Kobold', label: 'Kobold', threat: 1.2, color: '#d2a24c', note: T('wavedit.rt.light_infantry', 'Light infantry') },
    { id: 'Skeleton', label: 'Skeleton', threat: 1.5, color: '#cfd3dc', note: T('wavedit.rt.undead_infantry', 'Undead infantry') },
    { id: 'Orc', label: 'Orc', threat: 2, color: '#8fbf4a', note: T('wavedit.rt.standard_fighter', 'Standard fighter') },
    { id: 'DarkElf', label: 'Dark Elf', threat: 2.5, color: '#b779e8', note: T('wavedit.rt.ranged', 'Ranged') },
    { id: 'DarkElfMage', label: 'Dark Elf Mage', threat: 3, color: '#7a8cff', note: T('wavedit.rt.casts_at_range', 'Casts at range') },
    { id: 'DarkElfWarrior', label: 'Dark Elf Warrior', threat: 3.5, color: '#e0698a', note: T('wavedit.rt.heavy_melee', 'Heavy melee') },
    { id: 'Wyvern', label: 'Wyvern', threat: 4, color: '#62b0ff', note: T('wavedit.rt.flying_towers_that_cannot', 'Flying; towers that cannot hit air ignore it') },
    { id: 'Ogre', label: 'Ogre', threat: 8, color: '#ff8a4a', note: T('wavedit.rt.boss_class', 'Boss-class') },
  ];
  const ENEMY_IDS = new Set(ENEMIES.map(e => e.id));
  // "custom:<name>": an enemy defined in the game by customenemies.lua (built-in variant or ForgeMods\bosses\<name>.lua). The tool cannot see those
  // definitions, so only the form of the name is checked; the in-game runner skips a group whose name is not defined.
  const CUSTOM_RE = /^custom:[A-Za-z0-9_-]{1,32}$/;
  const isEnemy = id => typeof id === 'string' && (ENEMY_IDS.has(id) || CUSTOM_RE.test(id));

  // Scaling curves. Every curve gives a multiplier for each wave.
  const CURVES = {
    health: { label: T('dashboard.enemy_health', 'Enemy health'), min: 0.01, max: 1000, help: T('wavedit.rt.multiplies_the_health_of', 'Multiplies the health of every enemy in the wave.') },
    damage: { label: T('dashboard.enemy_damage', 'Enemy damage'), min: 0.01, max: 1000, help: T('wavedit.rt.multiplies_the_damage_enemies', 'Multiplies the damage enemies deal.') },
    count: { label: T('wavedit.rt.enemy_count', 'Enemy count'), min: 0.1, max: 20, help: T('wavedit.rt.multiplies_every_group_count', 'Multiplies every group count (rounded, at least 1).') },
    speed: { label: T('wavedit.rt.enemy_speed', 'Enemy speed'), min: 0.25, max: 4, help: T('wavedit.rt.multiplies_enemy_movement_speed', 'Multiplies enemy movement speed.') },
  };
  const CURVE_TYPES = {
    flat: T('wavedit.rt.flat_same_every_wave', 'Flat (same every wave)'),
    linear: T('wavedit.rt.linear_start_to_end', 'Linear (start to end)'),
    exponential: T('wavedit.rt.exponential_start_to_end', 'Exponential (start to end)'),
    step: T('wavedit.rt.steps_add_every_n', 'Steps (add every N waves)'),
    custom: T('wavedit.rt.custom_points', 'Custom points'),
  };
  const LIMITS = {
    waves: [1, 200], groups: 24, count: [1, 500], delay: [0, 600], interval: [0, 60], health: [0.01, 1000], scale: [0.1, 10],
    buildSeconds: [0, 3600], spawnDelay: [0, 600], title: 80, description: 400, label: 40, points: 40, perWaveWarn: 300,
  };
  const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
  const TAG_RE = /^[A-Z][A-Z0-9]{2,7}$/;
  const MAP_RE = /^[A-Za-z0-9_.\-]+\.udk$/i;

  const defaultCurve = () => ({ type: 'flat', start: 1, end: 1, every: 5, inc: 0.25, points: [] });
  const defaultCurves = () => ({ health: defaultCurve(), damage: defaultCurve(), count: defaultCurve(), speed: defaultCurve() });
  const defaultGroup = (enemy = 'Goblin') => ({ enemy, count: 10, delay: 0, interval: 0.8, boss: false, health: 1, scale: 1 });
  const defaultWave = () => ({ label: '', bossWave: false, buildSeconds: null, spawnDelay: 0, groups: [] });
  const defaultScript = () => ({
    format: FORMAT, version: VERSION, name: 'my_waves', title: 'My waves', description: '',
    map: { tag: '', file: '' }, scaling: defaultCurves(), waves: [Object.assign(defaultWave(), { groups: [defaultGroup()] })],
  });

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round = (v, d = 4) => { const k = 10 ** d; return Math.round(v * k) / k; };

  // wave: 1-based, total: number of waves. Returns the raw (unclamped to curve limits) value.
  function curveValue(c, wave, total) {
    const t = total > 1 ? (wave - 1) / (total - 1) : 0;
    switch (c.type) {
      case 'linear': return c.start + (c.end - c.start) * t;
      case 'exponential': return c.start > 0 && c.end > 0 ? c.start * Math.pow(c.end / c.start, t) : c.start;
      case 'step': return c.start + Math.floor((wave - 1) / Math.max(1, c.every)) * c.inc;
      case 'custom': {
        const pts = c.points;
        if (!pts.length) return c.start;
        if (wave <= pts[0].wave) return pts[0].value;
        const last = pts[pts.length - 1];
        if (wave >= last.wave) return last.value;
        for (let i = 1; i < pts.length; i++) if (wave <= pts[i].wave) {
          const a = pts[i - 1], b = pts[i];
          return b.wave === a.wave ? b.value : a.value + (b.value - a.value) * (wave - a.wave) / (b.wave - a.wave);
        }
        return last.value;
      }
      default: return c.start;
    }
  }
  const curveAt = (key, c, wave, total) => round(clamp(curveValue(c, wave, total), CURVES[key].min, CURVES[key].max));

  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const asNum = v => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v);
  const plain = v => typeof v === 'object' && v !== null && !Array.isArray(v);
  const text = (v, max, what, errors, { multiline = false } = {}) => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') { errors.push(T('wavedit.rt.what_must_be_text', '{what}: must be text', { what })); return ''; }
    v = v.replace(/\r\n?/g, '\n');
    if (/[\x00-\x09\x0b-\x1f\x7f]/.test(v)) { errors.push(T('wavedit.rt.what_contains_control_characters', '{what}: contains control characters', { what })); return ''; }
    if (!multiline && v.includes('\n')) { errors.push(T('wavedit.rt.what_must_be_one', '{what}: must be one line', { what })); return ''; }
    if (v.length > max) { errors.push(T('wavedit.rt.what_longer_than_max', '{what}: longer than {max} characters', { what, max })); return v.slice(0, max); }
    return v;
  };
  const num = (v, [lo, hi], what, errors, { int = false, dflt } = {}) => {
    if (v === undefined || v === null || v === '') return dflt;
    v = asNum(v);
    if (!isNum(v)) { errors.push(T('wavedit.rt.what_not_a_number', '{what}: not a number', { what })); return dflt; }
    if (int && !Number.isInteger(v)) { errors.push(T('wavedit.rt.what_must_be_a', '{what}: must be a whole number', { what })); return dflt; }
    if (v < lo || v > hi) { errors.push(T('wavedit.rt.what_must_be_between', '{what}: must be between {lo} and {hi}', { what, lo, hi })); return dflt; }
    return v;
  };

  function normCurve(key, raw, errors) {
    const c = defaultCurve(), what = CURVES[key].label;
    if (raw === undefined || raw === null) return c;
    if (!plain(raw)) { errors.push(T('wavedit.rt.what_bad_curve', '{what}: bad curve', { what })); return c; }
    c.type = Object.prototype.hasOwnProperty.call(CURVE_TYPES, raw.type) ? raw.type : (errors.push(T('wavedit.rt.what_unknown_curve_type', '{what}: unknown curve type', { what })), 'flat');
    const lim = [CURVES[key].min, CURVES[key].max];
    c.start = num(raw.start, lim, `${what} start`, errors, { dflt: 1 });
    c.end = num(raw.end, lim, `${what} end`, errors, { dflt: c.start });
    c.every = num(raw.every, [1, 200], `${what} step length`, errors, { int: true, dflt: 5 });
    c.inc = num(raw.inc, [-1000, 1000], `${what} step size`, errors, { dflt: 0.25 });
    if (c.type === 'exponential' && !(c.start > 0 && c.end > 0)) errors.push(T('wavedit.rt.what_exponential_needs_start', '{what}: exponential needs start and end above 0', { what }));
    const pts = Array.isArray(raw.points) ? raw.points : [];
    if (pts.length > LIMITS.points) errors.push(T('wavedit.rt.what_at_most_points', '{what}: at most {points} points', { what, points: LIMITS.points }));
    for (const p of pts.slice(0, LIMITS.points)) {
      if (!plain(p)) { errors.push(T('wavedit.rt.what_bad_point', '{what}: bad point', { what })); continue; }
      const w = num(p.wave, [1, LIMITS.waves[1]], `${what} point wave`, errors, { int: true });
      const v = num(p.value, lim, `${what} point value`, errors);
      if (w !== undefined && v !== undefined) c.points.push({ wave: w, value: v });
    }
    c.points.sort((a, b) => a.wave - b.wave);
    if (c.type === 'custom' && !c.points.length) errors.push(T('wavedit.rt.what_custom_curve_needs', '{what}: custom curve needs at least one point', { what }));
    return c;
  }

  function normGroup(raw, where, errors, warnings) {
    if (!plain(raw)) { errors.push(T('wavedit.rt.where_bad_group', '{where}: bad group', { where })); return null; }
    if (!isEnemy(raw.enemy)) { errors.push(T('wavedit.rt.where_unknown_enemy_v1', '{where}: unknown enemy {v1}', { where, v1: JSON.stringify(String(raw.enemy)).slice(0, 40) })); return null; }
    const g = defaultGroup(raw.enemy);
    g.count = num(raw.count, LIMITS.count, `${where} count`, errors, { int: true, dflt: g.count });
    g.delay = num(raw.delay, LIMITS.delay, `${where} delay`, errors, { dflt: 0 });
    g.interval = num(raw.interval, LIMITS.interval, `${where} spawn interval`, errors, { dflt: 0.8 });
    if (raw.boss !== undefined && typeof raw.boss !== 'boolean') errors.push(T('wavedit.rt.where_boss_must_be', '{where}: boss must be true or false', { where }));
    g.boss = raw.boss === true;
    g.health = num(raw.health, LIMITS.health, `${where} health factor`, errors, { dflt: 1 });
    g.scale = num(raw.scale, LIMITS.scale, `${where} size factor`, errors, { dflt: 1 });
    g.delay = round(g.delay, 2); g.interval = round(g.interval, 2); g.health = round(g.health); g.scale = round(g.scale);
    return g;
  }

  // Duration estimate of one wave in seconds (spawning only, ignores walking and fighting time).
  function spawnSeconds(w, countMult) {
    let end = w.spawnDelay;
    for (const g of w.groups) {
      const n = Math.max(1, Math.round(g.count * countMult));
      end = Math.max(end, w.spawnDelay + g.delay + (n - 1) * g.interval);
    }
    return round(end, 1);
  }

  function normalize(raw) {
    const errors = [], warnings = [];
    const s = defaultScript();
    if (!plain(raw)) return { script: s, errors: [T('wavedit.rt.not_a_wave_script', 'Not a wave script')], warnings, stats: { waves: [] } };
    if (raw.format !== undefined && raw.format !== FORMAT) errors.push(T('wavedit.rt.unknown_format_v1', 'Unknown format {v1}', { v1: JSON.stringify(String(raw.format)).slice(0, 30) }));
    if (raw.version !== undefined && raw.version !== VERSION) errors.push(T('wavedit.rt.unsupported_version_version', 'Unsupported version {version}', { version: JSON.stringify(raw.version) }));
    if (typeof raw.name !== 'string' || !NAME_RE.test(raw.name)) errors.push(T('wavedit.rt.file_name_must_be', 'File name must be 1-40 characters: lower case a-z, 0-9, _ or -, starting with a letter or digit'));
    else s.name = raw.name;
    s.title = text(raw.title, LIMITS.title, T('wavedit.rt.title', 'Title'), errors);
    if (!s.title.trim()) errors.push(T('wavedit.rt.a_title_is_required', 'A title is required'));
    s.description = text(raw.description, LIMITS.description, T('mods.rt.f_desc', 'Description'), errors, { multiline: true });
    // map
    const map = plain(raw.map) ? raw.map : {};
    s.map.tag = typeof map.tag === 'string' ? map.tag : '';
    s.map.file = typeof map.file === 'string' ? map.file : '';
    if (s.map.tag && !TAG_RE.test(s.map.tag)) errors.push(T('wavedit.rt.mission_tag_must_be', 'Mission tag must be 3-8 characters, A-Z or 0-9, starting with a letter'));
    if (s.map.file && !MAP_RE.test(s.map.file)) errors.push(T('wavedit.rt.map_file_must_look', 'Map file must look like DD_Lev_02.udk'));
    if (!s.map.tag && !s.map.file) warnings.push(T('wavedit.rt.no_map_or_mission', 'No map or mission chosen: the runner will apply the script to whatever level is loaded'));
    // curves
    const sc = plain(raw.scaling) ? raw.scaling : {};
    for (const k of Object.keys(CURVES)) s.scaling[k] = normCurve(k, sc[k], errors);
    // waves
    const rw = Array.isArray(raw.waves) ? raw.waves : null;
    if (!rw) errors.push(T('wavedit.rt.missing_waves', 'Missing waves'));
    else if (rw.length < LIMITS.waves[0] || rw.length > LIMITS.waves[1]) errors.push(T('wavedit.rt.a_script_needs_v1', 'A script needs {v1} to {v2} waves', { v1: LIMITS.waves[0], v2: LIMITS.waves[1] }));
    s.waves = [];
    const total = rw ? Math.min(rw.length, LIMITS.waves[1]) : 0;
    const wstats = [];
    (rw || []).slice(0, LIMITS.waves[1]).forEach((r, i) => {
      const where = T('wavedit.rt.wave_v1', 'Wave {v1}', { v1: i + 1 });
      if (!plain(r)) { errors.push(T('wavedit.rt.where_bad_wave', '{where}: bad wave', { where })); return; }
      const w = defaultWave();
      w.label = text(r.label, LIMITS.label, `${where} label`, errors);
      if (r.bossWave !== undefined && typeof r.bossWave !== 'boolean') errors.push(T('wavedit.rt.where_boss_wave_must', '{where}: boss wave must be true or false', { where }));
      w.bossWave = r.bossWave === true;
      w.buildSeconds = r.buildSeconds === null || r.buildSeconds === undefined || r.buildSeconds === '' ? null : num(r.buildSeconds, LIMITS.buildSeconds, `${where} build time`, errors, { dflt: null });
      w.spawnDelay = round(num(r.spawnDelay, LIMITS.spawnDelay, T('wavedit.rt.where_first_spawn_delay', '{where} first spawn delay', { where }), errors, { dflt: 0 }), 2);
      const gs = Array.isArray(r.groups) ? r.groups : [];
      if (!Array.isArray(r.groups)) errors.push(T('wavedit.rt.where_missing_groups', '{where}: missing groups', { where }));
      if (gs.length > LIMITS.groups) errors.push(T('wavedit.rt.where_at_most_groups', '{where}: at most {groups} groups', { where, groups: LIMITS.groups }));
      gs.slice(0, LIMITS.groups).forEach((g, j) => { const n = normGroup(g, `${where} group ${j + 1}`, errors, warnings); if (n) w.groups.push(n); });
      if (!w.groups.length) warnings.push(T('wavedit.rt.where_has_no_enemies', '{where} has no enemies', { where }));
      const mult = {};
      for (const k of Object.keys(CURVES)) mult[k] = curveAt(k, s.scaling[k], i + 1, total);
      w.mult = mult;
      let enemies = 0, threat = 0; const byEnemy = {};
      for (const g of w.groups) {
        const n = Math.max(1, Math.round(g.count * mult.count));
        enemies += n; byEnemy[g.enemy] = (byEnemy[g.enemy] || 0) + n;
        const base = (ENEMIES.find(e => e.id === g.enemy) || { threat: 3 }).threat;
        threat += n * base * mult.health * g.health * (g.boss ? 5 : 1);
      }
      if (enemies > LIMITS.perWaveWarn) warnings.push(T('wavedit.rt.where_has_enemies_enemies', '{where} has {enemies} enemies: it may slow the game down', { where, enemies }));
      if (w.bossWave && !w.groups.some(g => g.boss)) warnings.push(T('wavedit.rt.where_is_flagged_as', '{where} is flagged as a boss wave but no group is a boss', { where }));
      wstats.push({ wave: i + 1, enemies, threat: round(threat, 1), seconds: spawnSeconds(w, mult.count), byEnemy });
      s.waves.push(w);
    });
    // Resolved multipliers sit in each wave so the in-game runner does not need the curve code.
    return { script: s, errors, warnings, stats: { waves: wstats, totalEnemies: wstats.reduce((a, b) => a + b.enemies, 0) } };
  }

  // Builds a plain wave list from a few options (the "Auto-fill" tool). Weak enemies first; a new type joins every introEvery waves.
  const GEN_DEFAULTS = { waves: 10, enemies: ['Goblin', 'Orc', 'DarkElfWarrior'], firstCount: 8, growth: 25, introEvery: 3, bossEvery: 5, bossEnemy: 'Ogre', interval: 0.8 };
  function generate(o) {
    o = Object.assign({}, GEN_DEFAULTS, o || {});
    const n = clamp(Math.round(o.waves), LIMITS.waves[0], LIMITS.waves[1]);
    const list = o.enemies.filter(e => ENEMY_IDS.has(e));
    const every = Math.max(1, Math.round(o.introEvery));
    const waves = [];
    for (let i = 1; i <= n; i++) {
      const w = defaultWave();
      const active = Math.min(list.length, 1 + Math.floor((i - 1) / every));
      for (let j = 0; j < active; j++) {
        const age = i - j * every;
        const count = Math.round(o.firstCount * (1 + o.growth / 100 * (age - 1)) / (1 + j * 0.5));
        w.groups.push(Object.assign(defaultGroup(list[j]), { count: clamp(count, 1, LIMITS.count[1]), delay: j * 3, interval: o.interval }));
      }
      if (o.bossEvery > 0 && i % Math.round(o.bossEvery) === 0 && ENEMY_IDS.has(o.bossEnemy)) {
        w.bossWave = true;
        w.groups.push(Object.assign(defaultGroup(o.bossEnemy), { count: 1, boss: true, delay: 5, interval: 0 }));
      }
      waves.push(w);
    }
    return waves;
  }

  return { CUSTOM_RE, isEnemy, GEN_DEFAULTS, generate, FORMAT, VERSION, ENEMIES, CURVES, CURVE_TYPES, LIMITS, NAME_RE, TAG_RE, MAP_RE, defaultCurve, defaultCurves, defaultGroup, defaultWave, defaultScript, curveValue, curveAt, normalize, spawnSeconds };
}));
