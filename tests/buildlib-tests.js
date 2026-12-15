'use strict';
/*
 * Tests for the hero build library (server/ext/buildlib.js). Offline: no game, no server process.
 * The real DunDefHeroes.dun is only READ (copied into <work dir>); every write goes to the copy, and the
 * test proves at the end that the real file did not change.
 *
 *   node tests/buildlib-tests.js <work dir outside the game> [--game <real game dir>] [--keep]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--game'].includes(args[i - 1])) || '');
const REAL = path.resolve(opt('--game') || path.join(ROOT, '..'));
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/buildlib-tests.js <work dir> [--game dir] [--keep]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(REAL.toLowerCase() + path.sep) || WORK.toLowerCase() === REAL.toLowerCase()) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

const S = require('../server/save');
const create = require('../server/ext/buildlib');

const results = [];
let section = '';
function check(name, ok, detail) {
  results.push({ section, name, ok: !!ok });
  if (!ok) console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''}`);
  return !!ok;
}
const begin = s => { section = s; console.log(`\n== ${s}`); };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };
const hash = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');

// ---- fixture: a fake game tree with a copy of the real save
const realSave = path.join(REAL, 'Binaries', 'Win32', 'DunDefHeroes.dun');
if (!fs.existsSync(realSave)) { console.error('No real save at ' + realSave); process.exit(2); }
const realBefore = hash(realSave);
fs.rmSync(WORK, { recursive: true, force: true });
const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data');
const mine = path.join(GAME, 'Binaries', 'Win32', 'DunDefHeroes.dun');
fs.mkdirSync(path.dirname(mine), { recursive: true });
fs.mkdirSync(DATA, { recursive: true });
fs.copyFileSync(realSave, mine);
const pristine = fs.readFileSync(mine);

// a catalog that knows the templates of this save, plus a few more
const EQ = {
  portalGun_HeroEquipment: 'EQT_WEAPON', Familiar: 'EQT_FAMILIAR', Broadsword: 'EQT_WEAPON', Helmet: 'EQT_HEAD', Boots: 'EQT_BOOTS', Chest: 'EQT_BODY', Gloves: 'EQT_HANDS',
};
const known = new Set();
const catalog = p => {
  p = String(p);
  if (/HeroTemplate/i.test(p)) return /Guardian|Squire|Apprentice/.test(p) ? { kind: 'hero', costumes: 4 } : null;
  for (const [k, type] of Object.entries(EQ)) if (p.includes(k) && /^[\w-]+(\.[\w-]+)+$/.test(p)) return { kind: 'equipment', type, colorSets: 100, stackable: false, lrOffset: 0 };
  return null;
};
let running = false;
const saves = new S.SaveFile(GAME, path.join(DATA, 'save-backups'), catalog);
const mod = create({ game: GAME, data: DATA, root: ROOT, gameRunning: () => running, saves });
const C = mod.core;
const reset = () => { fs.writeFileSync(mine, pristine); fs.rmSync(path.join(DATA, 'save-backups'), { recursive: true, force: true }); running = false; };
const raw = () => S.unpack(fs.readFileSync(mine)).raw;
const parsed = () => S.parse(raw());
const T = {
  helmet: 'DunDefEquipment.EquipmentGeneric.HelmetArmorBase_Leather', boots: 'DunDefEquipment.EquipmentGeneric.BootsArmorBase_Leather',
  sword: 'DunDefEquipment.EquipmentSquire.BroadswordStyle2', pet: 'DunDefEquipment_Familiars.Equipment_Familiar_Tiger2',
};
const helmet = (o = {}) => ({ EquipmentTemplate: T.helmet, Level: 5, MaxEquipmentLevel: 30, StatModifiers: [0, 40, 12, 0, 0, 0, 0, 0, 0, 0, 0], ...o });
const heroBuild = (o = {}, items = []) => ({ format: 'DefendersForgeBuild', version: 1, kind: 'hero', name: 'Test hero', items,
  hero: { HeroTemplate: 'Guardian.hero.Archetypes.HeroTemplateGuardian', HeroName: 'Imported', HeroLevel: 50, HeroExperience: XPfor(50), HeroDamageModifier: 80, HeroHealthModifier: 80, ManaPower: 50, ...o } });
function XPfor(l) { return require('../web/xp.js').expForLevel(l); }

// ---------------------------------------------------------------------------------------------------------------
begin('codes');
{
  const b = { format: 'DefendersForgeBuild', version: 1, kind: 'item', name: 'Sword', items: [{ EquipmentTemplate: T.sword, Level: 3, MaxEquipmentLevel: 10 }] };
  const code = C.encode(b);
  check('prefix', code.startsWith('DDF1:'));
  check('url safe characters only', /^DDF1:[0-9a-f]{8}[A-Za-z0-9_-]+$/.test(code), code);
  check('roundtrip', JSON.stringify(C.decode(code).build) === JSON.stringify(C.normalizeBuild(b).build));
  check('whitespace and line breaks are ignored', C.decode(code.replace(/(.{20})/g, '$1\n  ')).build.name === 'Sword');
  const flip = code.slice(0, -3) + (code.at(-3) === 'A' ? 'B' : 'A') + code.slice(-2);
  check('damaged code is caught by the checksum', throws(() => C.decode(flip), /damaged|unpacked/));
  check('cut short code is refused', throws(() => C.decode(code.slice(0, 14)), /cut short|stray|damaged|unpacked/));
  check('wrong prefix refused', throws(() => C.decode('DDF2:' + code.slice(5)), /not a build code/));
  check('garbage refused', throws(() => C.decode('hello world'), /not a build code/));
  check('empty refused', throws(() => C.decode(''), /not a build code/));
  // zip bomb: valid checksum, huge inflated size
  const z = require('zlib').deflateRawSync(Buffer.alloc(4 * 1024 * 1024, 32));
  check('oversize payload refused', throws(() => C.decode('DDF1:' + C.crc32(z) + z.toString('base64url')), /unpacked/));
  const z2 = require('zlib').deflateRawSync(Buffer.from('{"format":"Nope"}'));
  check('valid checksum but wrong format refused', throws(() => C.decode('DDF1:' + C.crc32(z2) + z2.toString('base64url')), /not a Defender/));
  check('short code', code.length < 400, code.length);
}

begin('build validation');
{
  const n = o => () => C.normalizeBuild(o);
  const good = heroBuild({}, [helmet()]);
  check('good build passes', !throws(n(good)));
  check('not json refused', throws(() => C.normalizeBuild('{nope'), /valid JSON/));
  check('array refused', throws(n([]), /not a build/));
  check('wrong format refused', throws(n({ ...good, format: 'x' }), /not a Defender/));
  check('future version refused', throws(n({ ...good, version: 2 }), /version 2/));
  check('bad kind refused', throws(n({ ...good, kind: 'tower' }), /kind/));
  check('hero build without hero refused', throws(n({ ...good, hero: undefined }), /hero section/));
  check('item without template refused', throws(n({ ...good, items: [{ Level: 1 }] }), /EquipmentTemplate/));
  check('template with path tricks refused', throws(n({ ...good, items: [{ EquipmentTemplate: '..\\..\\x' }] }), /EquipmentTemplate/));
  check('too many items refused', throws(n({ ...good, items: Array(41).fill(helmet()) }), /at most/));
  const r = C.normalizeBuild({ ...good, items: [{ ...helmet(), EquipmentID1: 5, Foo: 1, EquipmentTimeStamp: 'x' }], hero: { ...good.hero, GUID1: 9, Bar: 1 } });
  check('ids, timestamps and unknown fields are dropped', !('EquipmentID1' in r.build.items[0]) && !('Foo' in r.build.items[0]) && !('GUID1' in r.build.hero) && r.warnings.length === 5, r);
}

// ---------------------------------------------------------------------------------------------------------------
begin('export from the save');
{
  reset();
  const o = C.overview();
  check('lists the hero', o.heroes.length === 1 && o.heroes[0].name === 'Aliz' && o.heroes[0].level === 10, o.heroes[0]);
  check('box listed with items', o.box.length === 5 && o.box[0].template.includes('portalGun'), o.box.length);
  check('hero has no gear in this save', o.heroes[0].gear.length === 0);
  check('known flag from the catalog', o.box[1].known === true && o.box[0].known === true);
  const hb = C.heroBuild(0);
  check('hero build shape', hb.format === 'DefendersForgeBuild' && hb.version === 1 && hb.kind === 'hero' && hb.hero.HeroName === 'Aliz' && hb.items.length === 0);
  check('no ids in hero build', !('GUID1' in hb.hero) && !('EquipmentCount' in hb.hero) && !('IsInitialized' in hb.hero));
  const ib = C.itemBuild(1);
  const txt = JSON.stringify(ib) + JSON.stringify(hb);
  check('no personal paths or steam ids', !/[A-Za-z]:\\|\/Users\/|76561197960270388/i.test(txt));
  check('stats in actual (not +127) form', ib.items[0].StatModifiers.join() === parsed().items[1].values.StatModifiers.map(x => x - 127).join(), ib.items[0].StatModifiers);
  check('zero fields omitted for brevity', !('StoredMana' in ib.items[0]) && ib.items[0].EquipmentTemplate.includes('Heavy'));
  check('item code under 700 chars', C.encode(ib).length < 700, C.encode(ib).length);
  check('bad hero id refused', throws(() => C.heroBuild(5), /No such hero/));
  check('bad item id refused', throws(() => C.itemBuild(99), /No such item/));
}

// ---------------------------------------------------------------------------------------------------------------
begin('import items into the item box');
{
  reset();
  const ver = C.overview().version;
  const src = C.itemBuild(1);
  src.items[0].StatModifiers = [0, 30, -7, 0, 0, 0, 0, 0, 0, 0, 0];
  src.items[0].DamageReductionPercentage = [10, 0, 0, -3];
  const dry = C.importBuild({ json: src, mode: 'items', dryRun: true });
  check('dry run reports an addition', dry.dryRun && dry.changes.length === 1 && dry.changes[0].action === 'add' && dry.canWrite, dry);
  check('dry run writes nothing', Buffer.compare(fs.readFileSync(mine), pristine) === 0 && saves.list().length === 0);
  const r = C.importBuild({ json: src, mode: 'items', dryRun: false, version: ver });
  check('written', r.written === true && r.backup, r);
  const d = parsed();
  const box = d.groups.find(g => g.kind === 'box');
  check('box has one more item', box.items.length === 6 && d.items.length === 15);
  const added = box.items.at(-1).values;
  check('stored with +127 encoding', added.StatModifiers[1] === 157 && added.StatModifiers[2] === 120 && added.DamageReductionPercentage.join() === '137,127,127,124', added.StatModifiers);
  const old = d.items.map(i => `${i.values.EquipmentID1}:${i.values.EquipmentID2}`);
  check('fresh unique ids', new Set(old).size === old.length && added.EquipmentID1 > 0 && added.EquipmentID2 > 0);
  check('shop lists untouched', d.groups.filter(g => g.kind === 'shop').map(g => g.items.length).join() === '3,3,3');
  check('hero untouched', d.heroes[0].values.HeroName === 'Aliz' && d.heroes[0].values.HeroLevel === 10);
  check('save still has no problems', S.check(raw(), catalog).filter(i => i.level === 'BLOCK').length === 0);
  check('a backup was made and holds the old save', saves.list().length === 1 && fs.readdirSync(path.join(DATA, 'save-backups', saves.list()[0])).length >= 2);
  // roundtrip: export what was added
  const back = C.itemBuild(d.items.indexOf(box.items.at(-1)));
  check('export of the import gives the same item', JSON.stringify(back.items[0]) === JSON.stringify(src.items[0]) || (back.items[0].StatModifiers.join() === src.items[0].StatModifiers.join() && back.items[0].EquipmentTemplate === src.items[0].EquipmentTemplate), back.items[0]);
  saves.undo();
  check('undo through the editor restores the original', Buffer.compare(fs.readFileSync(mine), pristine) === 0);
}
{
  reset();
  const unk = { format: 'DefendersForgeBuild', version: 1, kind: 'item', name: 'x', items: [{ EquipmentTemplate: 'Fake.Pack.NotAnItem', Level: 1, MaxEquipmentLevel: 5 }] };
  const dry = C.importBuild({ json: unk, mode: 'items' });
  check('unknown item flagged in dry run, cannot write', !dry.canWrite && dry.blocking.some(b => /unknown item/.test(b.message)), dry.blocking);
  check('unknown item refused on write', throws(() => C.importBuild({ json: unk, mode: 'items', version: dry.version, dryRun: false, override: true }), /unknown item/));
  check('save unchanged after refusal', Buffer.compare(fs.readFileSync(mine), pristine) === 0 && saves.list().length === 0);
  const wild = { ...unk, items: [{ EquipmentTemplate: T.sword, Level: 900, MaxEquipmentLevel: 5000, StatModifiers: [99999, -99999, 0, 0, 0, 0, 0, 0, 0, 0, 0], NameIndex_QualityDescriptor: 77, WeaponDrawScaleMultiplier: -4, WeaponKnockbackBonus: 400 }] };
  const d = C.importBuild({ json: wild, mode: 'items' });
  const adj = d.adjustments.map(a => a.field);
  check('out of range values are clamped and listed', ['MaxEquipmentLevel', 'NameIndex_QualityDescriptor', 'WeaponDrawScaleMultiplier', 'WeaponKnockbackBonus', 'StatModifiers[0]', 'StatModifiers[1]'].every(f => adj.includes(f)) && d.canWrite, adj);
  const r = C.importBuild({ json: wild, mode: 'items', dryRun: false, version: C.overview().version });
  const v = parsed().groups.find(g => g.kind === 'box').items.at(-1).values;
  check('clamped values stored', v.MaxEquipmentLevel === 1000 && v.Level === 900 && v.NameIndex_QualityDescriptor === 19 && v.WeaponDrawScaleMultiplier === 1 && v.StatModifiers[0] - 127 === 11500 && v.StatModifiers[1] - 127 === -11500 && v.WeaponKnockbackBonus === 255, v);
  check('result passes the editor check', S.check(raw(), catalog).filter(i => i.level === 'BLOCK').length === 0 && r.written);
  const bad = { ...unk, items: [{ EquipmentTemplate: T.sword, StatModifiers: 'x', Level: 'high' }] };
  check('wrong types are errors', !C.importBuild({ json: bad, mode: 'items' }).canWrite);
  check('only picks listed items', C.importBuild({ json: { ...unk, items: [{ EquipmentTemplate: T.sword }, { EquipmentTemplate: T.boots }] }, mode: 'items', only: [1] }).changes.length === 1);
  check('hero build can give its gear as items', C.importBuild({ json: heroBuild({}, [helmet(), { EquipmentTemplate: T.boots }]), mode: 'items' }).changes.length === 2);
}

// ---------------------------------------------------------------------------------------------------------------
begin('import into a hero slot');
{
  reset();
  const ver = C.overview().version;
  const b = heroBuild({ HeroLevel: 60, HeroExperience: XPfor(60), HeroHealthModifier: 100, HeroDamageModifier: 100, HeroCastingModifier: 20, C1: [0.2, 5, 0.1, 1], HeroName: 'Tank' },
    [helmet({ UserEquipmentName: 'Best Helm' }), { EquipmentTemplate: T.boots, Level: 2, MaxEquipmentLevel: 20, StatModifiers: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, { EquipmentTemplate: T.sword, Level: 1, MaxEquipmentLevel: 10, WeaponDamageBonus: 777 }]);
  const guids = ['GUID1', 'GUID2', 'GUID3', 'GUID4'].map(k => parsed().heroes[0].values[k]);
  const dry = C.importBuild({ json: b, mode: 'hero', slot: 0 });
  check('dry run lists field changes and gear', dry.changes.some(c => c.field === 'HeroLevel' && c.from === 10 && c.to === 60) && dry.changes.filter(c => c.where === 'worn' && c.action === 'add').length === 3 && dry.canWrite, dry.blocking);
  check('dry run leaves the save alone', Buffer.compare(fs.readFileSync(mine), pristine) === 0);
  const r = C.importBuild({ json: b, mode: 'hero', slot: 0, dryRun: false, version: ver });
  check('written with a backup', r.written && r.backup && saves.list().length === 1, r);
  const d = parsed();
  const h = d.heroes[0].values;
  check('hero values replaced', h.HeroName === 'Tank' && h.HeroLevel === 60 && h.HeroHealthModifier === 100 && h.HeroDamageModifier === 100 && raw().readInt32LE(d.heroes[0].end) === 3, h);
  check('hero identity (GUIDs) kept', ['GUID1', 'GUID2', 'GUID3', 'GUID4'].every((k, i) => h[k] === guids[i]));
  const eq = d.groups.find(g => g.kind === 'equipped');
  check('three worn items read back in order', eq && eq.hero === 0 && eq.items.map(i => i.values.EquipmentTemplate.split('.').pop()).join() === 'HelmetArmorBase_Leather,BootsArmorBase_Leather,BroadswordStyle2', eq?.items.length);
  check('item values kept', eq.items[0].values.UserEquipmentName === 'Best Helm' && eq.items[0].values.StatModifiers[1] === 167 && eq.items[2].values.WeaponDamageBonus === 777);
  check('other lists unchanged', d.groups.filter(g => g.kind !== 'equipped').map(g => g.kind + g.items.length).join() === 'box5,shop3,shop3,shop3');
  check('color above 2 clamped to 2', h.C1[1] === 2 && h.C1.every(x => x >= 0 && x <= 2));
  check('no new blocking problems', S.check(raw(), catalog).filter(i => i.level === 'BLOCK').length === 0, S.check(raw(), catalog));
  const ex = C.heroBuild(0);
  check('export of the imported hero shows its gear', ex.items.length === 3 && ex.hero.HeroName === 'Tank');
  check('worn items have unique ids vs box', new Set(d.items.map(i => `${i.values.EquipmentID1}:${i.values.EquipmentID2}`)).size === d.items.length);

  // replace again with fewer items, and with none: gear is replaced, not accumulated
  const ver2 = C.overview().version;
  C.importBuild({ json: heroBuild({}, [helmet()]), mode: 'hero', slot: 0, dryRun: false, version: ver2 });
  check('second import replaces the gear', parsed().groups.find(g => g.kind === 'equipped').items.length === 1 && parsed().items.length === 15);
  C.importBuild({ json: heroBuild({ HeroName: 'Naked' }, []), mode: 'hero', slot: 0, dryRun: false, version: C.overview().version });
  check('import with no gear removes the gear', !parsed().groups.some(g => g.kind === 'equipped') && parsed().heroes[0].values.HeroName === 'Naked' && parsed().items.length === 14);
  // keepGear leaves worn items alone
  C.importBuild({ json: heroBuild({}, [helmet()]), mode: 'hero', slot: 0, dryRun: false, version: C.overview().version });
  C.importBuild({ json: heroBuild({ HeroName: 'Same Gear' }, []), mode: 'hero', slot: 0, keepGear: true, dryRun: false, version: C.overview().version });
  check('keepGear keeps the worn helmet', parsed().groups.find(g => g.kind === 'equipped')?.items.length === 1 && parsed().heroes[0].values.HeroName === 'Same Gear');
  C.importBuild({ json: heroBuild({ HeroName: 'Other' }, []), mode: 'hero', slot: 0, keepName: true, keepGear: true, dryRun: false, version: C.overview().version });
  check('keepName keeps the slot name', parsed().heroes[0].values.HeroName === 'Same Gear');
}
{
  reset();
  const dryOf = (hero, items = [], extra = {}) => C.importBuild({ json: heroBuild(hero, items), mode: 'hero', slot: 0, ...extra });
  const lv = dryOf({ HeroLevel: 250, HeroExperience: 5 });
  check('level above the cap is clamped to 100 with the matching experience', lv.adjustments.some(a => a.field === 'HeroLevel') && lv.adjustments.some(a => a.field === 'HeroExperience') && lv.canWrite);
  C.importBuild({ json: heroBuild({ HeroLevel: 250, HeroExperience: 5 }), mode: 'hero', slot: 0, dryRun: false, version: C.overview().version });
  check('stored level 100', parsed().heroes[0].values.HeroLevel === 100);
  reset();
  const over = dryOf({ HeroLevel: 20, HeroExperience: XPfor(20), HeroHealthModifier: 9999 });
  check('too many stat points: blocked, overridable', !over.canWrite && over.overridable && over.blocking.some(b => b.rule === 'H4'), over.blocking);
  check('refused on write without override', throws(() => dryOf({ HeroLevel: 20, HeroExperience: XPfor(20), HeroHealthModifier: 9999 }, [], { dryRun: false, version: C.overview().version }), /respec|Not written/));
  check('save unchanged', Buffer.compare(fs.readFileSync(mine), pristine) === 0);
  const ok = dryOf({ HeroLevel: 20, HeroExperience: XPfor(20), HeroHealthModifier: 9999 }, [], { dryRun: false, version: C.overview().version, override: true });
  check('override writes it', ok.written && parsed().heroes[0].values.HeroHealthModifier === 9999);
  reset();
  check('unknown hero class cannot be written', !dryOf({ HeroTemplate: 'Nope.hero.Archetypes.HeroTemplateNope' }).canWrite);
  check('non-hero class refused', !dryOf({ HeroTemplate: 'Some.Thing' }).canWrite);
  check('negative stats clamped', dryOf({ HeroHealthModifier: -50 }).adjustments.some(a => a.field === 'HeroHealthModifier'));
  check('mana clamped', dryOf({ ManaPower: 999999 }).adjustments.some(a => a.field === 'ManaPower'));
  check('costume out of range clamped', dryOf({ CurrentCostumeIndex: 9 }).adjustments.some(a => a.field === 'CurrentCostumeIndex'));
  check('name cut at 32', dryOf({ HeroName: 'x'.repeat(50) }).adjustments.some(a => a.field === 'HeroName'));
  check('bad slot refused', throws(() => C.importBuild({ json: heroBuild(), mode: 'hero', slot: 3 }), /slot/));
  check('missing slot refused', throws(() => C.importBuild({ json: heroBuild(), mode: 'hero' }), /slot/));
  check('item build into a hero slot refused', throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'hero', slot: 0 }), /single item/));
  const two = dryOf({}, [helmet(), helmet({ Level: 2 })]);
  check('two helmets: blocked by the editor rule, overridable', !two.canWrite && two.blocking.some(b => b.rule === 'I16') && two.overridable, two.blocking);
  check('three weapons blocked', !dryOf({}, [{ EquipmentTemplate: T.sword }, { EquipmentTemplate: T.sword }, { EquipmentTemplate: T.sword }]).canWrite);
  check('two weapons fine', dryOf({}, [{ EquipmentTemplate: T.sword }, { EquipmentTemplate: T.sword }]).canWrite);
  check('level requirement warning', dryOf({ HeroLevel: 1, HeroExperience: 0, HeroHealthModifier: 0, HeroDamageModifier: 0 }, [{ EquipmentTemplate: T.helmet, ManualLR: 60 }]).warnings.some(w => /level/i.test(w)));
  check('stats add up past the limit are blocked', !dryOf({ HeroLevel: 100, HeroExperience: XPfor(100), HeroHealthModifier: 0, HeroDamageModifier: 0 }, [helmet({ StatModifiers: [0, 11500, 0, 0, 0, 0, 0, 0, 0, 0, 0] }), { EquipmentTemplate: T.boots, StatModifiers: [0, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0] }]).canWrite);
}

// ---------------------------------------------------------------------------------------------------------------
begin('add a new hero slot (layout measured on a save written by the game: hero count, record, own worn-item count, items)');
{
  reset();
  const ver = C.overview().version;
  const b = heroBuild({ HeroName: 'Second', HeroLevel: 20, HeroExperience: XPfor(20), HeroHealthModifier: 0, HeroDamageModifier: 0 }, [helmet({ UserEquipmentName: 'New Helm' }), { EquipmentTemplate: T.boots }]);
  const dry = C.importBuild({ json: b, mode: 'hero', slot: 'new' });
  check('dry run says a new hero is added', dry.canWrite && dry.changes.some(c => c.action === 'new hero slot') && dry.changes.filter(c => c.where === 'worn').length === 2, { w: dry.canWrite, b: dry.blocking, n: dry.changes.length });
  check('dry run leaves the save alone', Buffer.compare(fs.readFileSync(mine), pristine) === 0);
  const r = C.importBuild({ json: b, mode: 'hero', slot: 'new', dryRun: false, version: ver });
  check('written with a backup', r.written && saves.list().length === 1, r);
  const d = parsed(), rw = raw();
  check('two heroes, the hero count word is 2', d.heroes.length === 2 && rw.readInt32LE(d.heroes[0].start - 4) === 2);
  check('old hero untouched', d.heroes[0].values.HeroName === S.parse(S.unpack(pristine).raw).heroes[0].values.HeroName);
  check('new hero values', d.heroes[1].values.HeroName === 'Second' && d.heroes[1].values.HeroLevel === 20 && d.heroes[1].values.IsInitialized === 1);
  const g = d.groups.find(x => x.kind === 'equipped' && x.hero === 1);
  check('new hero wears its two items; its count word sits right after the record', g && g.items.length === 2 && rw.readInt32LE(d.heroes[1].end) === 2 && g.countAt === d.heroes[1].end);
  check('first hero has no gear list, the box and shops are intact', !d.groups.some(x => x.kind === 'equipped' && x.hero === 0) && d.groups.filter(x => x.kind !== 'equipped').map(x => x.kind + x.items.length).join() === 'box5,shop3,shop3,shop3');
  const ids = [0, 1].map(i => ['GUID1', 'GUID2', 'GUID3', 'GUID4'].map(k => d.heroes[i].values[k]).join());
  check('new hero has its own ids in 0..63999', ids[0] !== ids[1] && ['GUID1', 'GUID2', 'GUID3', 'GUID4'].every(k => d.heroes[1].values[k] >= 0 && d.heroes[1].values[k] < 64000));
  const pr = S.unpack(pristine).raw;
  check('section length word grew by exactly the added bytes', rw.readInt32LE(4) - pr.readInt32LE(4) === rw.length - pr.length && rw.length > pr.length);
  check('no new problems', S.check(rw, catalog).filter(i => i.level === 'BLOCK').length === 0, S.check(rw, catalog));
  const ex = C.heroBuild(1);
  check('export of the new hero shows its gear', ex.items.length === 2 && ex.hero.HeroName === 'Second');
  // replace the second hero (the one with gear) by a build with one item, then export hero 0 into slot 1 (a round trip)
  C.importBuild({ json: heroBuild({ HeroName: 'Third' }, [helmet()]), mode: 'hero', slot: 1, dryRun: false, version: C.overview().version });
  check('replacing the last hero keeps two heroes and one worn item', parsed().heroes.length === 2 && parsed().groups.find(x => x.kind === 'equipped' && x.hero === 1)?.items.length === 1 && parsed().heroes[1].values.HeroName === 'Third');
  const first = C.heroBuild(0, { name: 'copy' });
  C.importBuild({ json: first, mode: 'hero', slot: 'new', dryRun: false, version: C.overview().version });
  check('three heroes after a second add; gear lists stay with their heroes', parsed().heroes.length === 3 && parsed().groups.filter(x => x.kind === 'equipped').map(x => x.hero + ':' + x.items.length).join() === '1:1' && raw().readInt32LE(parsed().heroes[0].start - 4) === 3);
  check('adding refuses when the game runs', (() => { running = true; try { return throws(() => C.importBuild({ json: first, mode: 'hero', slot: 'new', dryRun: false, version: C.overview().version }), /Close Dungeon Defenders/); } finally { running = false; } })());
}

// ---------------------------------------------------------------------------------------------------------------
begin('write guards');
{
  reset();
  const ver = C.overview().version;
  running = true;
  check('dry run still works while the game runs', C.importBuild({ json: C.itemBuild(1), mode: 'items' }).canWrite);
  check('import refused while the game runs (core)', throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'items', dryRun: false }), /Close Dungeon Defenders/));
  check('import refused while the game runs (route)', throws(() => mod.post('/api/buildlib/import', { json: C.itemBuild(1), mode: 'items', dryRun: false }), /Close Dungeon Defenders/));
  check('fix refused while the game runs (route)', throws(() => mod.post('/api/buildlib/fix', { dryRun: false }), /Close Dungeon Defenders/));
  check('save unchanged, no backup', Buffer.compare(fs.readFileSync(mine), pristine) === 0 && saves.list().length === 0);
  check('library still editable while the game runs', !throws(() => mod.post('/api/buildlib/save', { hero: 0, name: 'while running' })));
  running = false;
  check('stale version refused', throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'items', dryRun: false, version: 'old' }), /changed since/));
  check('import without version refused', throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'items', dryRun: false }), /needs the "version"/));
  check('import with empty/non-text version refused', throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'items', dryRun: false, version: '' }), /needs the "version"/) && throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'items', dryRun: false, version: 5 }), /needs the "version"/));
  check('import route without version refused', throws(() => mod.post('/api/buildlib/import', { json: C.itemBuild(1), mode: 'items', dryRun: false }), /needs the "version"/));
  check('fix without version refused (core and route)', throws(() => C.fix({ dryRun: false }), /needs the "version"/) && throws(() => mod.post('/api/buildlib/fix', { dryRun: false }), /needs the "version"/));
  check('previews need no version', !throws(() => C.importBuild({ json: C.itemBuild(1), mode: 'items' })) && !throws(() => C.fix({ dryRun: true })));
  const ok = C.importBuild({ json: C.itemBuild(1), mode: 'items', dryRun: false, version: ver });
  check('current version accepted', ok.written);
  check('all three copies of the save are in the backup', fs.readdirSync(path.join(DATA, 'save-backups', saves.list()[0])).filter(n => /^\d$/.test(n)).length === saves.copies(mine).length);
}

// ---------------------------------------------------------------------------------------------------------------
begin('library');
{
  reset();
  fs.rmSync(path.join(DATA, 'builds'), { recursive: true, force: true });
  check('empty library', C.libList().length === 0);
  const a = C.libSave({ hero: 0, name: 'My Guardian', tags: 'tank, Boss ,tank', notes: 'for nightmare' });
  check('saved with normalized tags', a.name === 'My Guardian' && a.tags.join() === 'tank,boss' && a.kind === 'hero' && /^my-guardian-[0-9a-f]{6}$/.test(a.id), a);
  check('file in data/builds', fs.existsSync(path.join(DATA, 'builds', a.id + '.json')));
  const stored = JSON.parse(fs.readFileSync(path.join(DATA, 'builds', a.id + '.json'), 'utf8'));
  check('no personal paths in the stored file', !/[A-Za-z]:\\|76561/.test(JSON.stringify(stored)));
  const b = C.libSave({ item: 1, name: 'Heavy pet' });
  const c = C.libSave({ code: C.encode(C.itemBuild(2)), name: 'From code' });
  const d = C.libSave({ json: heroBuild({}, [helmet()]), name: 'Pasted' });
  check('list has four, newest first', C.libList().length === 4 && C.libList().map(x => x.id).includes(d.id));
  check('rename', C.libEdit({ id: a.id, name: 'Renamed' }).name === 'Renamed' && C.lib(a.id).build.name === 'Renamed');
  check('empty rename refused', throws(() => C.libEdit({ id: a.id, name: '  ' }), /name/));
  check('tags and notes edit', C.libEdit({ id: a.id, tags: ['x', 'y'], notes: 'n' }).tags.join() === 'x,y' && C.lib(a.id).notes === 'n');
  const dup = C.libDuplicate({ id: a.id });
  check('duplicate gets its own id, same content', dup.id !== a.id && dup.name === 'Renamed copy' && JSON.stringify(C.lib(dup.id).build.hero) === JSON.stringify(C.lib(a.id).build.hero));
  check('imports from the library', C.importBuild({ lib: d.id, mode: 'hero', slot: 0 }).canWrite);
  C.libDelete({ id: dup.id });
  check('delete moves aside, not destroyed', !C.libList().some(x => x.id === dup.id) && fs.readdirSync(path.join(DATA, 'builds', 'deleted')).some(n => n.startsWith(dup.id)));
  check('deleting twice refused', throws(() => C.libDelete({ id: dup.id }), /not in the library/));
  for (const bad of ['../x', '..\\x', 'a/b', 'A', '', 'x', 'a'.repeat(80), 'con.', null])
    check(`bad id ${JSON.stringify(bad)} refused`, throws(() => C.lib(bad), /Bad library id/));
  fs.writeFileSync(path.join(DATA, 'builds', 'broken-123456.json'), '{nope');
  check('damaged library file is skipped in the list', C.libList().length === 4 || C.libList().length === 3 + 1);
  check('damaged file refused on open', throws(() => C.lib('broken-123456'), /damaged/));
  check('route: state lists the library', mod.get('/api/buildlib/state', new URLSearchParams()).library.length >= 4);
  check('route: unrelated paths pass', mod.get('/api/other', new URLSearchParams()) === undefined && mod.post('/api/other', {}) === undefined);
  const ex = mod.get('/api/buildlib/export', new URLSearchParams('lib=' + a.id));
  check('route: export gives build and code', ex.build.kind === 'hero' && ex.code.startsWith('DDF1:') && C.decode(ex.code).build.name === 'Renamed');
}

// ---------------------------------------------------------------------------------------------------------------
begin('compare');
{
  reset();
  const x = C.libSave({ json: heroBuild({ HeroLevel: 50, HeroDamageModifier: 100 }, [helmet(), { EquipmentTemplate: T.sword, WeaponDamageBonus: 5 }]), name: 'A' });
  const y = C.libSave({ json: heroBuild({ HeroLevel: 60, HeroExperience: XPfor(60), HeroDamageModifier: 100 }, [helmet({ Level: 9 }), { EquipmentTemplate: T.boots }]), name: 'B' });
  const r = C.compare('lib:' + x.id, 'lib:' + y.id);
  check('hero field difference found', r.hero.find(f => f.field === 'HeroLevel').a === 50 && r.hero.find(f => f.field === 'HeroLevel').b === 60 && !r.hero.find(f => f.field === 'HeroLevel').same);
  check('equal hero fields marked same', r.hero.find(f => f.field === 'HeroDamageModifier').same);
  const helm = r.items.find(i => /HEAD/.test(i.key));
  check('same slot compared field by field', helm && helm.fields.length === 1 && helm.fields[0].field === 'Level' && helm.fields[0].b === 9, r.items);
  check('item only on one side', r.items.some(i => i.a && !i.b) && r.items.some(i => !i.a && i.b));
  check('difference count', r.differences >= 5, r.differences);
  const same = C.compare('lib:' + x.id, 'lib:' + x.id);
  check('identical builds have zero differences', same.differences === 0);
  check('live hero versus library', mod.get('/api/buildlib/compare', new URLSearchParams(`a=hero:0&b=lib:${x.id}`)).differences > 0);
  check('item versus item', C.compare('item:1', 'item:2').items.length === 1);
  check('bad refs refused', throws(() => C.compare('', 'x'), /two builds/) && throws(() => C.compare('lib:nope-123456', 'item:1'), /not in the library/));
}

// ---------------------------------------------------------------------------------------------------------------
begin('health check and fixes');
{
  reset();
  const h0 = C.health();
  check('clean real save has no blocking or fixable problems', h0.issues.filter(i => i.level !== 'WARN').length === 0, h0.issues);
  // damage a copy: hero colour 5.0 (kicks the game to the menu), level 500, duplicate item id, bad floats
  const d = parsed();
  const R = Buffer.from(raw());
  const hero = d.heroes[0], eq = d.items[0], eq2 = d.items[1];
  R.writeFloatLE(5, hero.spans.C1[0]);
  R.writeInt32LE(500, hero.spans.HeroLevel[0]);
  R.writeInt32LE(eq.values.EquipmentID1, eq2.spans.EquipmentID1[0]);
  R.writeInt32LE(eq.values.EquipmentID2, eq2.spans.EquipmentID2[0]);
  R.writeFloatLE(0, eq.spans.WeaponDrawScaleMultiplier[0]);
  R.writeInt32LE(127 + 90000, eq.spans.StatModifiers[0] + 8);
  const damaged = S.pack(R, S.unpack(fs.readFileSync(mine)).unknown);
  fs.writeFileSync(mine, damaged);
  const h = C.health();
  const rules = new Set(h.issues.map(i => i.rule));
  check('colour above 2 found (H1)', rules.has('H1'));
  check('level out of range found (H2)', rules.has('H2'));
  check('duplicate item id found (I9)', rules.has('I9'));
  check('bad number found', rules.has("I14"), [...rules]);
  check('stat beyond limit found', rules.has('B1'));
  check('fixable count includes them', h.fixable >= 4, h.fixable);
  const dry = C.fix({ dryRun: true });
  check('fix dry run changes nothing and reports', dry.dryRun && dry.changed && dry.notes.length >= 1 && Buffer.compare(fs.readFileSync(mine), damaged) === 0, dry);
  check('dry run says what remains', Array.isArray(dry.remaining) && dry.after < dry.before, [dry.before, dry.after]);
  const ver = C.health().version;
  check('stale version refused', throws(() => C.fix({ dryRun: false, version: 'x' }), /changed since/));
  const f = C.fix({ dryRun: false, version: ver });
  check('fix written with backup', f.written && f.backup && saves.list().length === 1, f);
  const after = C.health();
  check('no fixable problems left', after.issues.filter(i => i.fixable).length === 0, after.issues.map(i => i.rule + ':' + i.message));
  const p = parsed();
  check('colour clamped and level fixed', p.heroes[0].values.C1.slice(0, 3).every(x => x >= 0 && x <= 2) && p.heroes[0].values.HeroLevel === 100);
  check('ids now unique', new Set(p.items.map(i => `${Math.fround(i.values.EquipmentID1)}:${Math.fround(i.values.EquipmentID2)}`)).size === p.items.length);
  check('item count and shape unchanged', p.items.length === 14 && p.groups.map(g => g.items.length).join() === '5,3,3,3');
  check('fixing a clean save is a no-op', (() => { const r = C.fix({ dryRun: false, version: C.overview().version }); return r.written === false && r.changed === false; })());
  saves.undo();
  check('undo restores the damaged file', Buffer.compare(fs.readFileSync(mine), damaged) === 0);
  running = true;
  check('fix refused while the game runs', throws(() => C.health() && mod.post('/api/buildlib/fix', { dryRun: false }), /Close Dungeon Defenders/));
  running = false;
}

// ---------------------------------------------------------------------------------------------------------------
begin('real save untouched');
{
  check('real DunDefHeroes.dun is byte-identical to before', hash(realSave) === realBefore);
}

const bad = results.filter(r => !r.ok).length;
console.log(`\n${results.length - bad} passed, ${bad} failed`);
if (!args.includes('--keep')) fs.rmSync(WORK, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
