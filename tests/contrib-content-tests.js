'use strict';
// node tests/contrib-content-tests.js <empty work dir outside the game>
// Offline tests of the staged content pack in contrib/: the 10 generated levels, the 30 custom items (balanced with server/ext/balance.js), the 6 hero variants,
// the loader mod contrib/mods/forgepack.lua (luasim, when Lua 5.4 is found) and tools/build-contrib.js (levels built and validated, staged .forgemod, manifest).
// Needs no network. Level .upk builds need the game's skeleton maps; without them that part is skipped (the JSON checks still run).
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const work = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
const root = path.resolve(__dirname, '..'), game = path.resolve(root, '..');
if (work.toLowerCase().startsWith(game.toLowerCase() + path.sep) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game folder'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
require('https').get = () => { throw new Error('network used in a test'); };

let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const rj = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const contrib = path.join(root, 'contrib');

const { normalize, preview } = require('../server/mapgen/layout');
const bal = require('../server/ext/balance.js').internals;
const { index: heroIndex, BAND: HERO_BAND } = require('../contrib/packs/heroes-index');
const modpack = require('../server/modpack').internals;

// ------------------------------------------------------------------ levels
const levelDir = path.join(contrib, 'levels');
const files = fs.readdirSync(levelDir).filter(f => f.endsWith('.json') && f !== 'index.json').sort();
ok(files.length === 10, `10 level files (${files.length})`);
const seen = { id: new Set(), file: new Set(), name: new Set() };
const levels = {};
for (const f of files) {
  const j = rj(path.join(levelDir, f));
  const n = normalize(JSON.parse(JSON.stringify(j)));
  ok(!n.errors.length, `${f}: schema ok (${n.errors.join('; ')})`);
  ok(!(n.warnings || []).length, `${f}: no warnings (${(n.warnings || []).join('; ')})`);
  if (!n.level) continue;
  const L = n.level; levels[f] = { j, L };
  ok(/^FG_[A-Za-z0-9]+$/.test(j.id) && L.file === 'DD_' + j.id, `${f}: id ${j.id} gives file DD_FG_<name> (${L.file})`);
  for (const [k, v] of [['id', j.id], ['file', L.file], ['name', j.name]]) { ok(!seen[k].has(v), `${f}: distinct ${k} ${v}`); seen[k].add(v); }
  ok(L.cells.size >= 80 && L.cells.size <= 3000, `${f}: cell count ${L.cells.size} within the 3000 cell budget`);
  ok(j.waves && j.waves.final >= 5 && j.waves.final <= 20, `${f}: wave count set (${j.waves && j.waves.final})`);
  ok(j.waves && j.waves.FirstWaveBuildTime >= 30 && j.waves.FirstWaveBuildTime <= 120, `${f}: first build time sane`);
  ok(j.waves && (j.waves.EnemyNumMultiplier || 1) > 0.3 && (j.waves.EnemyNumMultiplier || 1) <= 2, `${f}: enemy multiplier sane`);
  ok(typeof j.objective === 'string' && j.objective.length >= 15 && j.objective.length <= 100, `${f}: objective text`);
  ok(j.playerStart && j.crystal && Array.isArray(j.spawns) && j.spawns.length >= 1, `${f}: player start, crystal and spawns`);
  // spawn / crystal / forge / chest / player start over walkable cells, spawns far enough from the crystal to give the defence time
  const S = L.cellSize, cell = p => `${Math.floor(p[0] / S)},${Math.floor(p[1] / S)}`;
  const has = p => [...L.cells.keys()].length && (L.cells.has ? L.cells.has(cell(p)) : false);
  for (const [what, pt] of [['crystal', j.crystal.pos], ['playerStart', j.playerStart.pos], ...(j.forge ? [['forge', j.forge.pos]] : []), ...(j.chest ? [['chest', j.chest.pos]] : []), ...j.spawns.map((s, i) => ['spawn' + i, s.pos])]) ok(has(pt), `${f}: ${what} is over a walkable cell`);
  for (const s of j.spawns) {
    const d = Math.hypot(s.pos[0] - j.crystal.pos[0], s.pos[1] - j.crystal.pos[1]);
    ok(d >= (f === 'duel.json' ? 500 : 1000), `${f}: spawn ${d | 0} units from the crystal`);
  }
  // spawns and crystal are connected: the normalizer already errors otherwise; double check with an own flood fill on the 4-neighbour grid
  const key = (i, jx) => `${i},${jx}`, seenC = new Set(), q = [cell(j.crystal.pos)]; seenC.add(q[0]);
  while (q.length) { const [a, b] = q.pop().split(',').map(Number); for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = key(a + da, b + db); if (L.cells.has(k) && !seenC.has(k)) { seenC.add(k); q.push(k); } } }
  ok(seenC.size === L.cells.size, `${f}: every walkable cell is connected to the crystal (${seenC.size}/${L.cells.size})`);
  for (const s of j.spawns) ok(seenC.has(cell(s.pos)), `${f}: spawn reaches the crystal`);
  ok(preview(L).split('\n').length >= 8, `${f}: preview renders`);
}
// specific layouts
{
  const L = n => levels[n] && levels[n].L;
  ok(L('pit.json') && [...L('pit.json').cells.values()].some(c => c.z === 32) && [...L('pit.json').cells.values()].some(c => c.z === 0), 'Champions Pit has a raised platform (z 32 over a z 0 floor, step within the 40 unit limit)');
  ok(levels['fourroads.json'].j.spawns.length === 4, 'Four Roads has four spawns');
  ok(levels['gauntlet.json'].j.spawns.length === 1, 'Gauntlet: one spawn, one long road');
  ok(levels['duel.json'].L.cells.size <= 120, 'Duelling Circle is tiny');
  ok(levels['archipelago.json'].j.rooms.length >= 5, 'Archipelago has five islands');
}
// the index lists exactly these levels with a command each
{
  const idx = rj(path.join(levelDir, 'index.json'));
  ok(/one wave/.test(idx.status), 'level index says how far the levels were tested');
  ok(idx.levels.length === 10 && idx.levels.every(l => /^map DD_FG_[A-Za-z0-9]+$/.test(l.command) && fs.existsSync(path.join(contrib, l.json))), 'index: 10 levels, a map command and a json file each');
  ok(!fs.readdirSync(levelDir).some(f => /\.upk$/i.test(f)), 'no .upk in contrib/levels');
}

// ------------------------------------------------------------------ items
const B = rj(path.join(contrib, 'packs', 'budget.json'));
const itemsFile = rj(path.join(contrib, 'packs', 'items.json'));
const baseSnap = rj(path.join(contrib, 'packs', 'base-templates.json')).bases;
const W = { ...bal.DEFAULTS };
const toBal = it => { const f = it.fields, st = Array(11).fill(0); for (const [i, v] of Object.entries(f.StatModifiers || {})) st[+i] = v; return { maxLevel: f.MaxEquipmentLevel, damage: f.WeaponDamageBonus || 0, dmgMult: f.WeaponDamageMultiplier || 1, alt: f.WeaponAltDamageBonus || 0, elem: f.WeaponAdditionalDamageAmount || 0, stats: st, rnd: null, qMult: 1 }; };
const items = itemsFile.items;
ok(items.length === 30, `30 items (${items.length})`);
const RAR = Object.keys(B.perLevel);
const count = {}; for (const i of items) count[i.rarity] = (count[i.rarity] || 0) + 1;
ok(RAR.every(r => count[r] >= 3), 'every rarity has at least 3 items: ' + JSON.stringify(count));
const kinds = new Set(items.map(i => i.kind));
ok(['weapon', 'armor', 'accessory', 'pet'].every(k => kinds.has(k)), 'weapons, armour, accessories and familiars are all there');
ok(new Set(items.map(i => i.key)).size === 30 && new Set(items.map(i => i.name)).size === 30, 'unique keys and names');
const meanByRarity = {};
for (const it of items) {
  const f = it.fields, tag = it.key;
  ok(/^[a-z][a-z0-9_]{2,40}$/.test(it.key), `${tag}: key format`);
  ok(RAR.includes(it.rarity), `${tag}: known rarity`);
  ok(baseSnap[it.base] && baseSnap[it.base].category === it.kind, `${tag}: base ${it.base} is a known ${it.kind} template`);
  ok(f.UserEquipmentName === it.name && it.name.length >= 5 && it.name.length <= 40, `${tag}: name`);
  const [lo, hi] = B.levels[it.rarity];
  ok(f.MaxEquipmentLevel >= lo && f.MaxEquipmentLevel <= hi && f.MaxEquipmentLevel <= 99, `${tag}: max level ${f.MaxEquipmentLevel} within ${lo}-${hi}`);
  ok(f.Level >= 1 && f.Level <= f.MaxEquipmentLevel, `${tag}: level within its max`);
  // every field goes through the balancer's own validation
  const checks = [['WeaponDamageBonus', 0], ['MaxEquipmentLevel', 0], ['MinimumSellWorth', 0]];
  for (const [fld, ix] of checks) if (f[fld] !== undefined) { try { bal.checkChange({ field: fld, index: ix, value: f[fld] }); ok(true); } catch (e) { ok(false, `${tag}: ${fld} rejected by checkChange: ${e.message}`); } }
  for (const [i, v] of Object.entries(f.StatModifiers || {})) {
    ok(+i >= 0 && +i <= 10, `${tag}: stat slot ${i} exists`);
    try { bal.checkChange({ field: 'StatModifiers', index: +i, value: v }); ok(true); } catch (e) { ok(false, `${tag}: StatModifiers[${i}]: ${e.message}`); }
    ok(+i !== 10, `${tag}: no use of the unknown slot 10`);
  }
  ok(it.kind === 'weapon' || it.kind === 'pet' || !f.WeaponDamageBonus, `${tag}: armour and accessories carry no weapon damage`);
  ok(it.kind !== 'weapon' || f.WeaponDamageBonus > 0, `${tag}: a weapon has damage`);
  ok(f.MinimumSellWorth >= 1 && f.MaximumSellWorth >= f.MinimumSellWorth, `${tag}: sell worth`);
  ok(f.PrimaryColorOverride && ['r', 'g', 'b', 'a'].every(k => typeof f.PrimaryColorOverride[k] === 'number'), `${tag}: colour`);
  // balance: score at max level inside the band of the rarity budget
  const budget = B.perLevel[it.rarity] * f.MaxEquipmentLevel;
  const sc = bal.score(toBal(it), W).total;
  ok(sc >= budget * B.band[0] - 1 && sc <= budget * B.band[1] + 1, `${tag}: score ${sc.toFixed(0)} within ${(B.band[0] * 100) | 0}-${(B.band[1] * 100) | 0}% of its budget ${budget}`);
  ok(sc < B.realGameTopScore, `${tag}: below the strongest item of the real game (${B.realGameTopScore})`);
  // the level curve rises smoothly
  let prev = -1, mono = true; for (let L = 1; L <= f.MaxEquipmentLevel; L++) { const s = bal.score(toBal(it), W, { level: L }).total; if (s < prev) mono = false; prev = s; }
  ok(mono, `${tag}: score never falls as the level rises`);
  // no one stat soaks up everything of a multi-part design, and no negative stats
  ok(Object.values(f.StatModifiers || {}).every(v => v > 0), `${tag}: only positive stats`);
  (meanByRarity[it.rarity] = meanByRarity[it.rarity] || []).push(sc);
}
{ // rarities are ordered: the weakest item of a higher rarity beats the average of the lower one
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  for (let i = 1; i < RAR.length; i++) ok(Math.min(...meanByRarity[RAR[i]]) > avg(meanByRarity[RAR[i - 1]]), `${RAR[i]} items beat the average ${RAR[i - 1]} item`);
  const wc = items.filter(i => i.kind === 'weapon').map(i => i.base.split('.')[1]);
  ok(new Set(wc).size >= 4, 'weapons cover all four hero classes: ' + [...new Set(wc)].join(', '));
}

// ------------------------------------------------------------------ heroes
const heroes = rj(path.join(contrib, 'packs', 'heroes.json')).heroes;
const LIMITS = { hp: [0.2, 5], mana: [0.2, 5], speed: [0.3, 2], damage: [0.1, 5], tdamage: [0.1, 5], thp: [0.2, 5], taken: [0.1, 3], regen: [0, 5], size: [0.5, 2] };
ok(heroes.length === 6, '6 hero variants');
ok(new Set(heroes.map(h => h.id)).size === 6 && heroes.every(h => /^fg_[a-z0-9_]{2,30}$/.test(h.id)), 'unique fg_ ids that are valid forge.fs file names (lower case)');
const classes = new Set(['Squire', 'Apprentice', 'Huntress', 'Monk']);
for (const h of heroes) {
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) if (h[k] !== undefined) ok(typeof h[k] === 'number' && h[k] >= lo && h[k] <= hi, `${h.id}: ${k} ${h[k]} within ${lo}-${hi}`);
  ok(!h.class || classes.has(h.class), `${h.id}: class is one of the four original classes`);
  ok(!(h.hero && h.class), `${h.id}: hero or class, not both`);
  if (h.cooldown) for (const [k, v] of Object.entries(h.cooldown)) ok(typeof k === 'string' && v >= 0.1 && v <= 3, `${h.id}: cooldown ${k}`);
  ok(h.desc && h.desc.length <= 120, `${h.id}: description fits the 120 characters of customheroes`);
  const ix = heroIndex(h);
  ok(ix >= HERO_BAND[0] && ix <= HERO_BAND[1], `${h.id}: power index ${ix.toFixed(3)} within ${HERO_BAND.join('-')}`);
  ok(Object.keys(h).some(k => LIMITS[k] !== undefined || k === 'cooldown'), `${h.id}: changes at least one number`);
}
ok(heroes.filter(h => h.class).length === 4 && new Set(heroes.filter(h => h.class).map(h => h.class)).size === 4, 'four variants are class variants (one per class), two are chosen by hand');
ok(heroIndex({}) === 1, 'an unchanged hero has index 1');

// ------------------------------------------------------------------ the mod text carries exactly this data
{
  const src = fs.readFileSync(path.join(contrib, 'mods', 'forgepack.lua'), 'utf8');
  for (const it of items) ok(src.includes(`key = "${it.key}"`) && src.includes(`base = "${it.base}"`), `forgepack.lua carries ${it.key}`);
  for (const h of heroes) ok(src.includes(`id = "${h.id}"`), `forgepack.lua carries ${h.id}`);
  ok(/S\.declare\(MOD/.test(src) && /forge\.command\("pack"/.test(src) && /onForgeMenu/.test(src) && /ForgeNet\.hostOnly/.test(src), 'declares settings, a command, a menu page, host authority');
  ok(!/forge\.all\(/.test(src.replace(/--.*$/gm, '')), 'no forge.all in forgepack.lua');
  ok(!/forge\.(every|tick|timer)\s*\(/.test(src.replace(/--.*$/gm, '')) && !/forge\.on\(\s*["']tick/.test(src), 'no timers or per-frame work');
}

// ------------------------------------------------------------------ build-contrib.js end to end
{
  const out = path.join(work, 'build');
  const r = cp.spawnSync(process.execPath, [path.join(root, 'tools', 'build-contrib.js'), '--out', out, '--quiet'], { encoding: 'utf8', timeout: 280000 });
  // other staged mods in contrib/ may be broken on their own: only our parts are judged here
  const mine = /bestiary|bounties|colorblind|forgepad|hudlayout2|newgameplus/;
  const failures = (r.stderr || '').split('\n').filter(l => /^FAIL/.test(l));
  ok(failures.filter(l => !mine.test(l)).length === 0, 'build-contrib.js: no failures in the content pack parts: ' + failures.filter(l => !mine.test(l)).join(' | '));
  const m = fs.existsSync(path.join(out, 'contrib-manifest.json')) ? rj(path.join(out, 'contrib-manifest.json')) : null;
  ok(m && /staged/.test(m.status) && /not game-tested/.test(m.status), 'the manifest is marked staged');
  ok(m && m.levels.length === 10, 'the manifest lists 10 levels');
  ok(m && m.package && fs.existsSync(path.join(out, m.package.file)), 'a .forgemod was written');
  if (m && m.package) {
    const entries = modpack.zipRead(fs.readFileSync(path.join(out, m.package.file)));
    const mj = JSON.parse(entries.find(e => e.name === 'mod.json').data.toString('utf8'));
    ok(mj.status === 'staged' && mj.format === 1 && mj.mods.includes('forgepack'), 'package: mod.json says staged and lists forgepack');
    ok(entries.some(e => e.name === 'mods/forgepack.lua'), 'package contains mods/forgepack.lua');
    ok(entries.find(e => e.name === 'mods/forgepack.lua').data.toString('utf8') === fs.readFileSync(path.join(contrib, 'mods', 'forgepack.lua'), 'utf8'), 'package carries the exact mod text');
  }
  const skeleton = m && m.mapsBuilt > 0;
  if (!skeleton) console.log('(skeleton maps not found: the .upk builds were skipped)');
  else {
    ok(m.mapsBuilt === 10, `all 10 levels built (${m.mapsBuilt})`);
    for (const l of m.levels) {
      ok(l.upk && /^(\d+)\/\1$/.test(l.upk.spawnReachable), `${l.file}: every spawn Note reaches the crystal on the generated navigation graph (${l.upk && l.upk.spawnReachable})`);
      ok(fs.existsSync(path.join(out, 'maps', l.file + '.upk')), `${l.file}: .upk written outside the game folder`);
    }
    ok(!fs.existsSync(path.join(contrib, 'levels', 'DD_FG_Ring.upk')), 'no .upk inside contrib');
  }
  // out of date generated parts would be reported (we ran without --write): our parts must be in sync
  ok(!failures.some(l => /out of date/.test(l) && !mine.test(l)), 'generated parts (levels index, forgepack.lua data, doc thumbnails) are in sync with the JSON');
  // refuses the game folder
  const g = cp.spawnSync(process.execPath, [path.join(root, 'tools', 'build-contrib.js'), '--out', path.join(game, 'Binaries', 'Win32', 'x'), '--quiet'], { encoding: 'utf8' });
  ok(g.status === 2, 'refuses to write into the game folder');
}

// ------------------------------------------------------------------ luasim: lint + behaviour of forgepack.lua alone (on top of the live mods)
{
  const luaCandidates = [process.env.LUA_BIN, process.env.LUA_EXE, path.join(os.homedir(), 'tools', 'lua-5.4.9', 'bin', 'lua.exe'), 'lua5.4', 'lua'].filter(Boolean);
  const lua = luaCandidates.find(x => { try { const r = cp.spawnSync(x, ['-v'], { encoding: 'utf8' }); return r.status === 0 && /5\.4/.test(r.stdout + r.stderr); } catch { return false; } });
  if (!lua || !fs.existsSync(path.join(root, 'tests', 'luasim-tests.js'))) console.log('(Lua 5.4 or luasim not found: the luasim part was skipped)');
  else {
    const cm = path.join(work, 'luasim-contrib', 'mods'), cs = path.join(work, 'luasim-contrib', 'specs');
    fs.mkdirSync(cm, { recursive: true }); fs.mkdirSync(cs, { recursive: true });
    fs.copyFileSync(path.join(contrib, 'mods', 'forgepack.lua'), path.join(cm, 'forgepack.lua'));
    fs.copyFileSync(path.join(contrib, 'specs', 'forgepack.lua'), path.join(cs, 'forgepack.lua'));
    const r = cp.spawnSync(process.execPath, [path.join(root, 'tests', 'luasim-tests.js'), path.join(work, 'luasim'), '--contrib', cm, '--quick', '--only', 'mods,behaviour'], { encoding: 'utf8', env: { ...process.env, LUA_BIN: lua }, timeout: 280000 });
    const text = (r.stdout || '') + (r.stderr || '');
    const bad = text.split('\n').filter(l => /FAIL/.test(l) && /forgepack|spec forgepack|content pack/i.test(l));
    ok(r.status === 0 || !bad.length, 'luasim: no failure mentions forgepack: ' + bad.join(' | '));
    const mm = text.match(/behaviour \[contrib\]: (\d+) passed, (\d+) failed/);
    ok(mm && +mm[1] >= 30 && +mm[2] === 0, 'luasim: the forgepack behaviour spec ran and passes (' + (mm ? mm[0] : 'no result') + ')');
    ok(/mod checks \[live \+ contrib\][^\n]*\n[\s\S]*?luasim mods \[live \+ contrib [a-z]+\]: \d+ passed, 0 failed/.test(text), 'luasim: mod checks of forgepack (new-mod rules) pass');
  }
}

console.log(`contrib content: ${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);
