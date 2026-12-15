'use strict';
// node tests/balance-tests.js <empty work dir outside the game> [--port 8798]
// Offline tests for server/ext/balance.js: power model, outlier statistics, tweak plans, settings, apply/undo through an injected edit API,
// template reading through a fake package, and (when the game is installed) the real item data plus the real /api/edit round trip on a spare local port.
const fs = require('fs'), path = require('path');
const work = path.resolve(process.argv[2] || ''); if (!process.argv[2]) { console.error('give a work dir'); process.exit(2); }
if (/Dungeon Defenders/i.test(work) && !/scratchpad|Temp/i.test(work)) { console.error('use a work dir outside the game'); process.exit(2); }
const portArg = process.argv.indexOf('--port'), PORT = portArg > 0 ? +process.argv[portArg + 1] : 8798;
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
// nothing here may reach the network
require('https').get = () => { throw new Error('network used in a test'); };

const mk = require('../server/ext/balance.js');
const { score, median, spread, groupStats, makePlan, checkChange, cleanSetting, readItems, SETTING_FIELDS, DEFAULTS } = mk.internals;
let pass = 0, failn = 0;
const ok = (c, m) => { if (c) pass++; else { failn++; console.log('FAIL', m); } };
const near = (a, b, m, eps = 1e-6) => ok(Math.abs(a - b) <= eps, `${m}: ${a} vs ${b}`);
const throws = (f, re, m) => { try { f(); failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };
const rejects = async (p, re, m) => { try { await p; failn++; console.log('FAIL (no error)', m); } catch (e) { if (re.test(e.message)) pass++; else { failn++; console.log('FAIL wrong error', m, e.message); } } };

const S = { ...DEFAULTS };
const item = (o = {}) => ({ ref: 1, path: 'P.A', name: 'A', cls: 'HeroEquipment', category: 'weapon', group: 'weapon: squire', maxLevel: 10, damage: 100, dmgMult: 1, alt: 0, elem: 0, sell: 0, stats: Array(11).fill(0), qMult: 1, rnd: { damage: 0, alt: 0, elem: 0, stats: Array(11).fill(0) }, edited: false, ...o });
const stats = a => { const s = Array(11).fill(0); a.forEach(([i, v]) => { s[i] = v; }); return s; };

(async () => {
  // ---- settings ----
  {
    ok(SETTING_FIELDS.every(f => f.key in DEFAULTS && f.label && f.help && f.group), 'every setting has key, label, help, group and a default');
    ok(SETTING_FIELDS.every(f => { try { cleanSetting(f, f.def); return true; } catch { return false; } }), 'every default passes its own validation');
    const f = k => SETTING_FIELDS.find(x => x.key === k);
    throws(() => cleanSetting(f('wDamage'), -1), /between/, 'below the minimum');
    throws(() => cleanSetting(f('wDamage'), 'abc'), /not a number/, 'text instead of a number');
    throws(() => cleanSetting(f('fixedLevel'), 3.5), /whole/, 'fraction for an integer setting');
    throws(() => cleanSetting(f('levelMode'), 'nope'), /choose one of/, 'unknown option');
    throws(() => cleanSetting(f('hideZero'), 'yes'), /on or off/, 'bool only');
    ok(cleanSetting(f('wDamage'), '2.5') === 2.5, 'numeric string accepted');
  }

  // ---- power model ----
  {
    const a = item({ damage: 100, stats: stats([[3, 20], [6, 10]]) });
    near(score(a, S).total, 100 + 20 + 10 * 0.6, 'damage + weighted stats at max level');
    near(score(a, S, { level: 5 }).total, (100 + 26) * 0.5, 'half level = half power with exponent 1');
    near(score(a, { ...S, levelExponent: 2 }, { level: 5 }).total, (100 + 26) * 0.25, 'exponent 2 bends the curve');
    near(score(a, S, { level: 99 }).level, 10, 'level above max is capped');
    near(score(a, S, { level: 0 }).level, 1, 'level below 1 is raised');
    let prev = -1, mono = true;
    for (let L = 1; L <= 10; L++) { const t = score(a, S, { level: L }).total; if (t < prev) mono = false; prev = t; }
    ok(mono, 'score never falls as level rises');
    const m = item({ damage: 100, dmgMult: 2 });
    near(score(m, S).total, 200, 'multiplier scales damage');
    near(score(m, { ...S, multExponent: 0 }).total, 100, 'multiplier strength 0 ignores it');
    const neg = item({ damage: 50, stats: stats([[2, -20]]) });
    near(score(neg, S).total, 30, 'negative stat subtracts');
    near(score(neg, { ...S, negativeFactor: 0 }).total, 50, 'negative penalty 0 ignores it');
    near(score(item({ damage: 0, stats: stats([[10, 500]]) }), S).total, 0, 'slot 10 weighs nothing by default');
    const r = item({ damage: 100, rnd: { damage: 40, alt: 0, elem: 0, stats: Array(11).fill(0) }, qMult: 1.25 });
    near(score(r, S, { quality: 1 }).total, 150, 'quality 1 adds the full random range times the quality multiplier');
    near(score(r, S, { quality: 0.5 }).total, 125, 'quality 0.5 adds half');
    near(score(r, S, { quality: 7 }).quality, 1, 'quality is clamped to 1');
    const rs = item({ damage: 0, stats: stats([[0, 10]]), rnd: { damage: 0, alt: 0, elem: 0, stats: stats([[0, 8], [1, 8]]) } });
    near(score(rs, S, { quality: 1 }).total, 18, 'only slots the item uses can roll a bonus');
    ok(score(a, S).parts.every(p => p.value !== 0), 'parts list omits zeros');
    near(score(a, S).parts.reduce((x, p) => x + p.value, 0), score(a, S).total, 'parts add up to the total');
    ok(score(item({ maxLevel: 0 }), S).total >= 0, 'a template with no max level does not break');
  }

  // ---- statistics ----
  {
    ok(median([3, 1, 2]) === 2 && median([1, 2, 3, 4]) === 2.5 && median([]) === 0, 'median');
    ok(spread([5, 5, 5], 5) > 0, 'identical values never give a zero spread');
    const rows = [10, 11, 9, 10, 12, 10, 11, 100].map((t, i) => ({ key: 'k' + i, group: 'g', total: t }));
    const g = groupStats(rows, S);
    ok(g.groups[0].count === 8 && g.groups[0].median === 10.5, 'group median');
    ok(g.z.get('k7') > S.outlierZ, 'the outlier is far above');
    ok(Math.abs(g.z.get('k0')) < S.outlierZ, 'a normal member is inside the threshold');
    const g2 = groupStats([{ key: 'x', group: 'a', total: 0 }, { key: 'y', group: 'a', total: 20 }, { key: 'z', group: 'a', total: 22 }], S);
    ok(g2.groups[0].counted === 2, 'zero-power items are not counted when hidden');
    ok(g2.groups[0].judged === false, 'small groups are not judged');
    const g3 = groupStats(rows.map(r => ({ ...r, group: r.key === 'k7' ? 'other' : 'g' })), S);
    ok(g3.groups.length === 2, 'groups separate');
  }

  // ---- change validation ----
  {
    ok(checkChange({ field: 'WeaponDamageBonus', value: 12.6 }).value === 13, 'integers are rounded');
    ok(checkChange({ field: 'StatModifiers', index: 3, value: '-40' }).value === -40, 'numeric strings accepted');
    ok(checkChange({ field: 'WeaponDamageMultiplier', value: 1.25 }).value === 1.25, 'floats stay floats');
    throws(() => checkChange({ field: 'EquipmentName', value: 1 }), /cannot be changed/, 'unknown field refused');
    throws(() => checkChange({ field: 'StatModifiers', index: 11, value: 1 }), /Bad index/, 'index too big');
    throws(() => checkChange({ field: 'StatModifiers', index: -1, value: 1 }), /Bad index/, 'negative index');
    throws(() => checkChange({ field: 'StatModifiers', index: 1.5, value: 1 }), /Bad index/, 'fractional index');
    throws(() => checkChange({ field: 'WeaponDamageBonus', index: 4, value: 1 }), /Bad index/, 'index on a scalar field');
    throws(() => checkChange({ field: 'StatModifiers', index: 0, value: 99999 }), /outside/, 'stat beyond the game limit');
    throws(() => checkChange({ field: 'WeaponDamageBonus', value: -5 }), /outside/, 'negative damage');
    throws(() => checkChange({ field: 'WeaponDamageBonus', value: NaN }), /not a number/, 'NaN');
    throws(() => checkChange({ field: 'WeaponDamageBonus', value: 'x' }), /not a number/, 'text');
    throws(() => checkChange(null), /Bad change/, 'null');
    throws(() => checkChange({ field: '__proto__', value: 1 }), /cannot be changed/, 'prototype names refused');
  }

  // ---- tweak plans ----
  {
    const peers = [80, 90, 100, 100, 110, 120].map((d, i) => item({ path: 'P.' + i, name: 'n' + i, damage: d }));
    const weak = item({ path: 'P.weak', name: 'weak', damage: 60 }), strong = item({ path: 'P.strong', name: 'strong', damage: 500 });
    const all = [...peers, weak, strong];
    const { groups } = groupStats(all.map(i => ({ key: i.path, group: i.group, total: score(i, S).total })), S);
    const gm = new Map(groups.map(g => [g.group, g]));
    const target = gm.get('weapon: squire').median;
    const rows = makePlan([weak], gm, S, { mode: 'median', fields: ['damage'] });
    ok(rows[0].changes.length === 1 && rows[0].changes[0].value > 60, 'weak item is raised');
    ok(Math.abs(rows[0].after - target) < Math.abs(rows[0].before - target), 'it ends closer to the median');
    const big = makePlan([strong], gm, S, { mode: 'median', fields: ['damage'] });
    ok(big[0].changes[0].value === 250, 'a step is limited to 50 % by default (500 -> 250)');
    const wide = makePlan([strong], gm, { ...S, maxChangePct: 100 }, { mode: 'median', fields: ['damage'] });
    ok(wide[0].changes[0].value < 250, 'a larger limit allows a bigger step');
    const pct = makePlan([peers[2]], gm, S, { mode: 'percent', value: 10, fields: ['damage'] });
    near(pct[0].after, 110, 'percent mode hits +10 %');
    const tgt = makePlan([peers[2]], gm, S, { mode: 'target', value: 130, fields: ['damage'] });
    ok(tgt[0].changes[0].value === 130, 'target mode reaches the score');
    const st = item({ path: 'P.s', damage: 100, stats: stats([[3, 20], [6, 10]]) });
    const both = makePlan([st], gm, S, { mode: 'percent', value: 20, fields: ['damage', 'stats'] });
    ok(both[0].changes.length === 3 && both[0].changes.every(c => c.value > c.from), 'damage and positive stats are scaled together');
    near(both[0].after, score(st, S).total * 1.2, 'combined scaling reaches +20 %', 0.6);
    const el = item({ path: 'P.e', damage: 0, elem: 500, alt: 40 });
    const elp = makePlan([el], gm, S, { mode: 'percent', value: -20, fields: ['elem'] });
    ok(elp[0].changes.length === 1 && elp[0].changes[0].field === 'WeaponAdditionalDamageAmount' && elp[0].changes[0].value === 392, 'elemental damage can be scaled on its own');
    const alp = makePlan([el], gm, S, { mode: 'percent', value: 10, fields: ['alt', 'elem'] });
    ok(alp[0].changes.map(c => c.field).sort().join() === 'WeaponAdditionalDamageAmount,WeaponAltDamageBonus', 'alternate and elemental damage scale together');
    const zeroW = makePlan([el], gm, { ...S, wElem: 0 }, { mode: 'percent', value: 10, fields: ['elem'] });
    ok(zeroW[0].skipped, 'a field the model gives no weight is not scaled');
    const noneToScale = makePlan([item({ path: 'P.z', damage: 0 })], gm, S, { mode: 'percent', value: 10, fields: ['damage'] });
    ok(noneToScale[0].skipped && !noneToScale[0].changes.length, 'nothing to scale is reported, not guessed');
    const negKept = makePlan([item({ path: 'P.n', damage: 100, stats: stats([[2, -30]]) })], gm, S, { mode: 'percent', value: 20, fields: ['damage', 'stats'] });
    ok(negKept[0].changes.every(c => c.field !== 'StatModifiers'), 'negative stats are never scaled');
    const one = makePlan([peers[0], peers[1]], gm, S, { mode: 'field', field: 'WeaponDamageBonus', op: 'set', value: 95 });
    ok(one.every(r => r.changes[0].value === 95), 'field mode sets a value');
    const sc = makePlan([peers[1]], gm, S, { mode: 'field', field: 'WeaponDamageBonus', op: 'scale', value: -50 });
    ok(sc[0].changes[0].value === 45, 'field mode scales by percent');
    const same = makePlan([peers[1]], gm, S, { mode: 'field', field: 'WeaponDamageBonus', op: 'set', value: 90 });
    ok(same[0].skipped === 'Already at that value.', 'no change is reported as such');
    const slot = makePlan([peers[1]], gm, S, { mode: 'field', field: 'StatModifiers', index: 2, op: 'set', value: 30 });
    ok(slot[0].changes[0].field === 'StatModifiers' && slot[0].changes[0].index === 2, 'field mode on a stat slot');
    throws(() => makePlan([weak], gm, S, { mode: 'field', field: 'Evil', value: 1 }), /cannot be changed/, 'field mode validates the field');
    throws(() => makePlan([weak], gm, S, { mode: 'field', field: 'StatModifiers', index: 2, value: 99999 }), /outside|Bad/, 'field mode validates the range');
    throws(() => makePlan([weak], gm, S, { mode: 'magic' }), /Choose how to tune/, 'unknown mode');
    throws(() => makePlan([weak], gm, S, { mode: 'median', fields: ['hp'] }), /fields may be/, 'unknown field group');
    throws(() => makePlan([weak], gm, S, { mode: 'percent', value: 'x', fields: ['damage'] }), /Enter a percent/, 'percent needs a number');
    throws(() => makePlan([weak], gm, S, { mode: 'target', value: -4, fields: ['damage'] }), /0 or more/, 'negative target');
  }

  // ---- reading templates through a fake package ----
  {
    const int = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
    const flt = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; };
    const names = ['EQT_WEAPON', 'EWT_WEAPON_SQUIRE', 'EQT_ARMOR_CHEST'];
    const enumRaw = n => { const b = Buffer.alloc(8); b.writeInt32LE(names.indexOf(n)); return b; };
    const prop = (name, type, raw, index = 0, sub) => ({ name, type, raw, index, sub });
    const objs = [ // ref 1 = archetype, 2 inherits it, 3 armor, 4 default object (ignored), 5 not equipment
      { path: 'T.Arch', cls: 'HeroEquipment', arch: 0, props: [prop('WeaponDamageBonus', 'IntProperty', int(40)), prop('MaxEquipmentLevel', 'IntProperty', int(12)), prop('weaponType', 'ByteProperty', enumRaw('EWT_WEAPON_SQUIRE')), prop('EquipmentWeaponTemplate', 'ObjectProperty', int(5)), prop('StatModifiers', 'IntProperty', int(7), 2)] },
      { path: 'T.Child', cls: 'HeroEquipment', arch: 1, props: [prop('WeaponDamageBonus', 'IntProperty', int(55)), prop('WeaponDamageMultiplier', 'FloatProperty', flt(1.5)), prop('UserEquipmentName', 'StrProperty', Buffer.concat([int(6), Buffer.from('Child\0')]))] },
      { path: 'T.Armor', cls: 'HeroEquipment', arch: 0, props: [prop('EquipmentType', 'ByteProperty', enumRaw('EQT_ARMOR_CHEST')), prop('StatModifiers', 'IntProperty', int(30), 0)] },
      { path: 'T.Default__HeroEquipment', cls: 'HeroEquipment', arch: 0, props: [] },
      { path: 'T.Other', cls: 'Texture2D', arch: 0, props: [] },
    ];
    const pkg = { exports: objs.map(o => ({ name: o.path.split('.').pop(), arch: o.arch })), className: r => objs[r - 1].cls, path: r => (r > 0 ? objs[r - 1].path : ''), name: r => objs[r - 1].path.split('.').pop(),
      parseExport: r => ({ props: objs[r - 1].props }), fname: i => names[i] };
    const items = readItems(pkg, {});
    ok(items.length === 3, 'default objects and other classes are skipped (' + items.length + ')');
    const child = items.find(i => i.path === 'T.Child');
    ok(child.damage === 55 && child.maxLevel === 12 && child.stats[2] === 7 && child.dmgMult === 1.5, 'values resolve through the archetype chain');
    ok(child.category === 'weapon' && child.group === 'weapon: squire', 'category and group come from the template');
    ok(child.name === 'Child', 'name read from the template');
    ok(items.find(i => i.path === 'T.Armor').group === 'armor: armor_chest', 'armor groups by slot');
    const edited = readItems(pkg, { 'T.Arch': { 'WeaponDamageBonus#0': { path: [['WeaponDamageBonus', 0]], value: 99 } }, 'T.Armor': { 'StatModifiers#0': { path: [['StatModifiers', 0]], value: 31 } } });
    ok(edited.find(i => i.path === 'T.Armor').stats[0] === 31 && edited.find(i => i.path === 'T.Armor').edited, 'pending edits are applied and flagged');
    ok(edited.find(i => i.path === 'T.Arch').damage === 99, 'edit on an archetype shows');
    ok(edited.find(i => i.path === 'T.Child').damage === 55, 'a child keeps its own value over an archetype edit');
    const edited2 = readItems(pkg, { 'T.Arch': { 'StatModifiers#2': { path: [['StatModifiers', 2]], value: 70 } } });
    ok(edited2.find(i => i.path === 'T.Child').stats[2] === 70, 'a child inherits an edited archetype value');
  }

  // ---- the extension with injected items and edit API ----
  {
    const data = path.join(work, 'data'); fs.mkdirSync(data, { recursive: true });
    let running = false, live = false; const calls = []; let failOn = null;
    const items = [];
    for (let i = 0; i < 8; i++) items.push(item({ ref: 100 + i, path: 'W.' + i, name: 'Sword ' + i, damage: 90 + i * 2 }));
    items.push(item({ ref: 200, path: 'W.weak', name: 'Weak', damage: 5 }), item({ ref: 201, path: 'W.huge', name: 'Huge', damage: 900 }),
      item({ ref: 202, path: 'W.none', name: 'Shell', damage: 0 }), item({ ref: 300, path: 'A.0', name: 'Vest', category: 'armor', group: 'armor: chest', stats: stats([[0, 30]]) }));
    const edits = {};
    const api = async (method, p, body) => {
      calls.push([method, p, body]);
      if (p === '/api/items') return { live };
      if (p === '/api/export') return { edits };
      if (p === '/api/edit') {
        if (failOn && body.changes.some(c => c.object === failOn)) throw new Error('refused by the edit API');
        for (const c of body.changes) (edits[c.object] ||= {})[c.path[0].join('#')] = { path: c.path, value: c.value };
        return { ok: true };
      }
      if (p === '/api/revert') { if (edits[body.objects[0]]) delete edits[body.objects[0]][body.key]; return { ok: true }; }
      throw new Error('unexpected call ' + p);
    };
    const ext = mk({ data, root: work, pkg: null, port: 1, gameRunning: () => running, balanceItems: () => items, balanceApi: api });
    const get = (p, q = {}) => ext.get(p, new URLSearchParams(q)), post = (p, b) => ext.post(p, b);

    const list = await get('/api/balance');
    ok(list.items.length === 11 && !list.items.some(i => i.path === 'W.none'), 'items without power data are hidden by default');
    ok(list.items.find(i => i.path === 'W.huge').flag === 'high', 'huge item flagged too strong');
    ok(list.items.find(i => i.path === 'W.weak').flag === 'low', 'weak item flagged too weak');
    ok(list.items.find(i => i.path === 'W.3').flag === '', 'normal item not flagged');
    ok(list.items.find(i => i.path === 'A.0').flag === '', 'a group of one is never judged');
    ok(list.flagged === 2 && list.total === 12, 'counts');
    const lvl = await get('/api/balance', { level: '5' });
    ok(lvl.items.find(i => i.path === 'W.3').score === 48, 'level override halves the score');
    await post('/api/balance/settings', { values: { hideZero: false } });
    ok((await get('/api/balance')).items.some(i => i.path === 'W.none' && i.flag === 'nodata'), 'shell shows as no data when not hidden');
    await post('/api/balance/settings', { values: { groupBy: 'category' } });
    ok((await get('/api/balance')).groups.length === 2, 'group by category');
    const st = await post('/api/balance/settings', { reset: true });
    ok(st.values.hideZero === true && st.values.groupBy === 'type', 'reset all restores defaults');

    // settings persistence and validation
    await post('/api/balance/settings', { values: { outlierZ: 4, wStat3: 2 } });
    const again = mk({ data, root: work, pkg: null, port: 1, gameRunning: () => false, balanceItems: () => items, balanceApi: api });
    ok((await again.get('/api/balance/settings', new URLSearchParams())).values.outlierZ === 4, 'settings survive a restart');
    ok(Object.keys(JSON.parse(fs.readFileSync(path.join(data, 'balance-settings.json'), 'utf8'))).sort().join() === 'outlierZ,wStat3', 'only non-default values are stored');
    await post('/api/balance/settings', { reset: 'outlierZ' });
    ok((await get('/api/balance/settings')).values.outlierZ === 2.5 && (await get('/api/balance/settings')).values.wStat3 === 2, 'reset of one setting');
    await rejects(post('/api/balance/settings', { values: { outlierZ: 0 } }), /between/, 'out of range setting refused');
    await rejects(post('/api/balance/settings', { values: { evil: 1 } }), /Unknown setting/, 'unknown setting refused');
    ok((await get('/api/balance/settings')).values.outlierZ === 2.5, 'a refused change changes nothing');
    fs.writeFileSync(path.join(data, 'balance-settings.json'), '{"outlierZ": 999, "wDamage": 3}');
    const bad = (await get('/api/balance/settings')).values;
    ok(bad.outlierZ === 2.5 && bad.wDamage === 3, 'an invalid saved value falls back to its default, valid ones stay');
    await post('/api/balance/settings', { reset: true });

    // curves and compare
    const c = await get('/api/balance/curve', { paths: 'W.3|W.huge', qualities: '0,1' });
    ok(c.curves.length === 2 && c.curves[0].lines.length === 2 && c.curves[0].lines[0].points.length === 10, 'curve has a point per level');
    ok(c.curves[0].lines[0].points[9] === 96 && c.curves[0].groupMedian.length === 10, 'curve values and group median line');
    await rejects(get('/api/balance/curve', { paths: 'Nope' }), /No such item/, 'unknown item');
    await rejects(get('/api/balance/curve', {}), /at least one/, 'no item');
    await rejects(get('/api/balance/curve', { paths: Array.from({ length: 9 }, (_, i) => 'W.' + i).join('|') }), /At most/, 'too many curves');
    const cmp = await get('/api/balance/compare', { paths: 'W.3|A.0' });
    ok(cmp.items.length === 2 && cmp.items[0].fields.WeaponDamageBonus === 96 && cmp.items[1].stats[0] === 30 && cmp.statNames.length === 11, 'compare rows');
    ok(cmp.items[0].group_stats.count === 11, 'compare shows the group template');

    // plan + apply
    const plan = await post('/api/balance/plan', { paths: ['W.weak', 'W.huge'], mode: 'median', fields: ['damage'] });
    ok(plan.changed === 2 && plan.rows[0].changes[0].value === 8 && plan.rows[1].changes[0].value === 450, 'plan limited to 50 % steps');
    ok(calls.every(x => x[1] === '/api/items' || x[1] === '/api/export' || false) || !calls.some(x => x[1] === '/api/edit'), 'planning writes nothing');
    await rejects(post('/api/balance/plan', { paths: [], mode: 'median' }), /Choose at least one/, 'plan needs items');
    await rejects(post('/api/balance/plan', { paths: ['Nope'], mode: 'median' }), /No such item/, 'plan needs real items');

    calls.length = 0;
    const res = await post('/api/balance/apply', { changes: [{ object: 'W.weak', field: 'WeaponDamageBonus', index: 0, value: 8 }, { object: 'W.weak', field: 'StatModifiers', index: 3, value: 5 }, { object: 'W.huge', field: 'WeaponDamageBonus', value: 450 }] });
    ok(res.applied === 2 && res.values === 3 && res.undoAvailable, 'apply result');
    const edit = calls.filter(x => x[1] === '/api/edit');
    ok(edit.length === 2 && edit[0][2].item === 200 && edit[0][2].changes.length === 2, 'one edit call per item with the item ref');
    ok(JSON.stringify(edit[0][2].changes[1]) === JSON.stringify({ object: 'W.weak', path: [['StatModifiers', 3]], value: 5 }), 'the property path has the form the edit API expects');
    ok(edits['W.weak']['WeaponDamageBonus#0'].value === 8, 'edit stored');
    ok(fs.existsSync(path.join(data, 'balance-undo.json')), 'undo record written');
    ok((await get('/api/balance/status')).undo.values === 3, 'status shows the undo');
    await post('/api/balance/undo', {});
    ok(!edits['W.weak']['WeaponDamageBonus#0'] && !edits['W.huge']['WeaponDamageBonus#0'], 'undo removes edits that did not exist before');
    ok(!fs.existsSync(path.join(data, 'balance-undo.json')), 'undo record is consumed');
    await rejects(post('/api/balance/undo', {}), /nothing to undo/, 'undo twice');

    // undo restores earlier edit values
    edits['W.weak'] = { 'WeaponDamageBonus#0': { path: [['WeaponDamageBonus', 0]], value: 7 } };
    await post('/api/balance/apply', { changes: [{ object: 'W.weak', field: 'WeaponDamageBonus', value: 20 }] });
    ok(edits['W.weak']['WeaponDamageBonus#0'].value === 20, 'overwrote the earlier edit');
    await post('/api/balance/undo', {});
    ok(edits['W.weak']['WeaponDamageBonus#0'].value === 7, 'undo puts the earlier edit back');

    // refusals
    await rejects(post('/api/balance/apply', { changes: [] }), /Nothing to change/, 'empty apply');
    await rejects(post('/api/balance/apply', { changes: [{ object: 'Evil.Path', field: 'WeaponDamageBonus', value: 1 }] }), /No such item/, 'apply to an unknown object');
    await rejects(post('/api/balance/apply', { changes: [{ object: 'W.weak', field: 'EquipmentName', value: 1 }] }), /cannot be changed/, 'apply of a field outside the whitelist');
    await rejects(post('/api/balance/apply', { changes: [{ object: 'W.weak', field: 'StatModifiers', index: 2, value: 1e9 }] }), /outside/, 'apply of an out-of-range value');
    await rejects(post('/api/balance/apply', { changes: Array.from({ length: 2001 }, () => ({ object: 'W.weak', field: 'WeaponDamageBonus', value: 1 })) }), /Too many/, 'apply size limit');
    const before = JSON.stringify(edits);
    running = true; live = false;
    await rejects(post('/api/balance/apply', { changes: [{ object: 'W.weak', field: 'WeaponDamageBonus', value: 9 }] }), /running/, 'refused while the game runs and Live is off');
    ok(JSON.stringify(edits) === before, 'a refused apply changes nothing');
    live = true;
    const lv = await post('/api/balance/apply', { changes: [{ object: 'W.weak', field: 'WeaponDamageBonus', value: 9 }] });
    ok(lv.live === true, 'allowed while the game runs when Live is on');
    live = false;
    await rejects(post('/api/balance/undo', {}), /running/, 'undo refused while the game runs and Live is off');
    running = false;
    await post('/api/balance/undo', {});

    // a failing item rolls the earlier ones back
    failOn = 'W.huge';
    const norm = () => JSON.stringify(Object.fromEntries(Object.entries(edits).filter(([, v]) => Object.keys(v).length)));
    const snap = norm();
    await rejects(post('/api/balance/apply', { changes: [{ object: 'W.3', field: 'WeaponDamageBonus', value: 70 }, { object: 'W.huge', field: 'WeaponDamageBonus', value: 450 }] }), /Stopped at Huge/, 'half-applied plan reports the failure');
    ok(norm() === snap, 'earlier items of a failed plan are put back');
    ok(!fs.existsSync(path.join(data, 'balance-undo.json')), 'no undo record for a failed plan');
    failOn = null;
  }

  // ---- real data and the real edit API (only when the game is installed) ----
  {
    const game = process.env.DD_GAME || path.resolve(__dirname, '..', '..');
    const upk = path.join(game, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk');
    if (!fs.existsSync(upk) || process.env.BALANCE_NO_REAL === '1') console.log('(real game data not found or disabled; skipping the real-data checks)');
    else {
      const { spawn } = require('child_process'), http = require('http');
      const data = path.join(work, 'real-data'); fs.mkdirSync(data, { recursive: true });
      const child = spawn(process.execPath, ['--max-old-space-size=4096', path.join(__dirname, '..', 'server', 'server.js')], { env: { ...process.env, DD_GAME: game, DD_DATA: data, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' }, stdio: 'ignore' });
      const call = (method, p, body) => new Promise((resolve, reject) => {
        const d = body ? Buffer.from(JSON.stringify(body)) : null;
        const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: d ? { 'Content-Type': 'application/json', 'Content-Length': d.length } : {} }, res => {
          let s = ''; res.on('data', x => { s += x; }); res.on('end', () => { try { const j = JSON.parse(s); if (res.statusCode >= 400) reject(new Error(j.error)); else resolve(j); } catch { resolve(s); } });
        });
        r.on('error', reject); if (d) r.write(d); r.end();
      });
      try {
        let up = false;
        for (let i = 0; i < 120 && !up; i++) { await new Promise(r => setTimeout(r, 1000)); try { await call('GET', '/api/mods'); up = true; } catch { /* not yet */ } }
        ok(up, 'the real editor started on port ' + PORT);
        if (up) {
          const L = await call('GET', '/api/balance');
          ok(L.total > 800 && L.items.length > 300, `real items read (${L.total} templates, ${L.items.length} with power data)`);
          ok(L.groups.some(g => /^weapon: /.test(g.group)) && L.groups.some(g => g.group === 'pet'), 'weapon classes and pets form groups');
          const serverItems = (await call('GET', '/api/items')).items.filter(i => i.category !== 'hero');
          ok(serverItems.length === L.total, `same template count as the editor's own list (${serverItems.length})`);
          const target = L.items.find(i => i.category === 'weapon' && i.damage > 20);
          const view0 = (await call('GET', '/api/item?ref=' + target.ref)).main.props.find(p => p.name === 'WeaponDamageBonus');
          const res = await call('POST', '/api/balance/apply', { changes: [{ object: target.path, field: 'WeaponDamageBonus', value: target.damage + 7 }, { object: target.path, field: 'StatModifiers', index: 5, value: 12 }] });
          ok(res.applied === 1 && res.values === 2, 'apply through the real /api/edit');
          const view = (await call('GET', '/api/item?ref=' + target.ref)).main.props;
          ok(view.find(p => p.name === 'WeaponDamageBonus').value === target.damage + 7, 'the editor shows the new damage bonus (was ' + (view0 && view0.value) + ')');
          ok(view.find(p => p.name === 'StatModifiers' && p.index === 5).value === 12, 'a stat slot that did not exist was added');
          const L2 = await call('GET', '/api/balance');
          const t2 = L2.items.find(i => i.path === target.path);
          ok(t2.edited && t2.damage === target.damage + 7 && t2.score > target.score, 'the balance list sees the edit');
          await call('POST', '/api/balance/undo', {});
          const L3 = await call('GET', '/api/balance');
          ok(!L3.items.find(i => i.path === target.path).edited && L3.items.find(i => i.path === target.path).damage === target.damage, 'undo removes the edit through the real /api/revert');
          const pl = await call('POST', '/api/balance/plan', { paths: L.items.filter(i => i.flag === 'low').slice(0, 3).map(i => i.path), mode: 'median', fields: ['damage', 'stats'] });
          ok(pl.rows.length > 0, 'a plan for real outliers builds');
        }
      } catch (e) { failn++; console.log('FAIL real-data section:', e.message); }
      finally { child.kill(); }
    }
  }

  console.log(`${pass} passed, ${failn} failed`);
  process.exit(failn ? 1 : 0);
})().catch(e => { console.log('FAIL (crash)', e.stack); process.exit(1); });
