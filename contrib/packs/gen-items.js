'use strict';
// Generates contrib/packs/items.json: 30 balanced custom items. Run: node contrib/packs/gen-items.js
// Each spec says how the item's power budget (budget.json x level) is split between WeaponDamageBonus and StatModifiers slots;
// the numbers are computed with the balancer's own score() so they land inside the budget band.
const fs = require('fs'), path = require('path');
const bal = require('../../server/ext/balance.js').internals;
const B = JSON.parse(fs.readFileSync(path.join(__dirname, 'budget.json'), 'utf8'));
const W = { ...bal.DEFAULTS };
const E = 'DunDefEquipment.', F = 'DunDefEquipment_Familiars.Equipment_Familiar_';
const SQ = n => E + 'EquipmentSquire.BroadswordStyle' + n, MG = n => E + 'EquipmentMage.MagicStaffStyle' + n, HU = n => E + 'EquipmentHuntress.CrossbowStyle' + n, MK = n => E + 'EquipmentMonk.MonkSpearStyle' + n;
const AR = (piece, mat) => E + 'EquipmentGeneric.' + piece + 'ArmorBase_' + mat;
const GARG = { mask: 'DunDef_CDT_Update3.GargoyleMask.AccessoryEquipment_GargoyleMask', horns: 'DunDef_CDT_Update3.GargoyleHorns.AccessoryEquipment_GargoyleHorns', bracers: 'DunDef_CDT_Update3.GargoyleBracers.AccessoryEquipment_GargoyleBracers' };
// split: { d: damage share, s<slot>: stat share }
const SPEC = [
  // ---- common
  ['rustwatch_blade', 'Rustwatch Blade', 'common', 'weapon', SQ(1), 12, { d: .85, s0: .15 }, 'A sentry sword, still sharp where it counts.'],
  ['fieldhand_mallet', 'Fieldhand Mallet', 'common', 'weapon', SQ(10), 10, { d: .8, s2: .2 }, 'Built for fence posts. Works on goblins.'],
  ['ashwood_rod', 'Ashwood Rod', 'common', 'weapon', MG(1), 12, { d: .7, s3: .3 }, 'Smells of woodsmoke.'],
  ['wayfarer_crossbow', "Wayfarer's Crossbow", 'common', 'weapon', HU(1), 11, { d: .85, s1: .15 }, 'Light, quiet and always cocked.'],
  ['pilgrim_staff', "Pilgrim's Staff", 'common', 'weapon', MK(1), 12, { d: .8, s0: .2 }, 'Walked a thousand miles.'],
  ['patchwork_boots', 'Patchwork Boots', 'common', 'armor', AR('Boots', 'Chain'), 10, { s1: .5, s0: .5 }, 'More patch than boot.'],
  // ---- uncommon
  ['gloamsteel_katana', 'Gloamsteel Katana', 'uncommon', 'weapon', SQ(4), 18, { d: .8, s2: .2 }, 'Forged in the hour between day and night.'],
  ['cobalt_warstaff', 'Cobalt Warstaff', 'uncommon', 'weapon', MG(5), 18, { d: .65, s3: .2, s4: .15 }, 'Hums when mana runs high.'],
  ['thornwhistle_repeater', 'Thornwhistle Repeater', 'uncommon', 'weapon', HU(4), 18, { d: .8, s3: .2 }, 'It whistles before it bites.'],
  ['ironbark_spear', 'Ironbark Spear', 'uncommon', 'weapon', MK(5), 18, { d: .7, s0: .3 }, 'Grown, not forged.'],
  ['wardweaver_gauntlets', 'Wardweaver Gauntlets', 'uncommon', 'armor', AR('Gauntlet', 'Chain'), 16, { s8: .5, s6: .5 }, 'Rune-stitched knuckles that steady a builder.'],
  ['hollowbark_mantle', 'Hollowbark Mantle', 'uncommon', 'armor', AR('Torso', 'Chain'), 18, { s0: .7, s6: .3 }, 'Light as a leaf, tough as a trunk.'],
  ['ember_sprite', 'Ember Sprite', 'uncommon', 'pet', F + 'Imp', 16, { s6: .6, s9: .4 }, 'Warms towers, scorches nothing.'],
  ['cinder_hawk', 'Cinder Hawk', 'uncommon', 'pet', F + 'Hawk', 18, { d: .8, s0: .2 }, 'Hunts by firelight.'],
  // ---- rare
  ['duskfang_cleaver', 'Duskfang Cleaver', 'rare', 'weapon', SQ(3), 24, { d: .75, s2: .15, s0: .1 }, 'Two fangs of black glass along the spine.'],
  ['stormcaller_staff', 'Stormcaller Staff', 'rare', 'weapon', MG(9), 24, { d: .6, s3: .2, s4: .1, s5: .1 }, 'Every thunderclap tastes of iron.'],
  ['windrazor_bow', 'Windrazor Bow', 'rare', 'weapon', HU(7), 24, { d: .7, s1: .15, s3: .15 }, 'Cuts the air before the arrow does.'],
  ['moonlit_halberd', 'Moonlit Halberd', 'rare', 'weapon', MK(9), 24, { d: .65, s0: .2, s2: .15 }, 'Pale as a silver coin.'],
  ['bastion_helm', 'Bastion Helm', 'rare', 'armor', AR('Helmet', 'Plate'), 24, { s0: .5, s6: .3, s9: .2 }, 'Gazes calmly back at the horde.'],
  ['tidewalker_greaves', 'Tidewalker Greaves', 'rare', 'armor', AR('Boots', 'Plate'), 22, { s1: .4, s0: .4, s7: .2 }, 'Never slip on wet stone.'],
  ['quiet_watch_visage', 'Visage of the Quiet Watch', 'rare', 'accessory', GARG.mask, 22, { s0: .4, s4: .3, s5: .3 }, 'It never blinks, never sleeps.'],
  ['pearl_serpent', 'Pearl Serpent', 'rare', 'pet', F + 'Serpent', 24, { d: .75, s8: .25 }, 'Coiled round a stolen pearl.'],
  // ---- epic
  ['emberguard_cuirass', 'Emberguard Cuirass', 'epic', 'armor', AR('Torso', 'Plate'), 30, { s0: .6, s6: .25, s9: .15 }, 'Still warm from the forge.'],
  ['emberguard_gauntlets', 'Emberguard Gauntlets', 'epic', 'armor', AR('Gauntlet', 'Plate'), 30, { s2: .4, s8: .4, s5: .2 }, 'Grip of a smith, temper of a flame.'],
  ['skyreaver_griffon', 'Skyreaver Griffon', 'epic', 'pet', F + 'Griffon', 30, { d: .8, s0: .1, s8: .1 }, 'Dives faster than it can be seen.'],
  ['hollow_king_horns', 'Horns of the Hollow King', 'epic', 'accessory', GARG.horns, 28, { s2: .35, s0: .35, s4: .3 }, 'A crown of the forgotten.'],
  ['wardens_brace', "Warden's Brace", 'epic', 'accessory', GARG.bracers, 28, { s5: .4, s4: .3, s8: .3 }, 'Binds spells and oaths alike.'],
  // ---- legendary
  ['dawnbreaker', 'Dawnbreaker', 'legendary', 'weapon', SQ(4), 36, { d: .8, s2: .1, s0: .1 }, 'The sun does not wait for the brave. It follows them.'],
  ['archon_lexicon_staff', "Archon's Lexicon", 'legendary', 'weapon', MG(1), 36, { d: .6, s3: .15, s4: .125, s5: .125 }, 'Every page is a different storm.'],
  ['ancestral_drake', 'Ancestral Drake', 'legendary', 'pet', F + 'Dragon', 38, { d: .7, s0: .1, s6: .1, s8: .1 }, 'Remembers the first crystal.'],
];
const round = (x, step) => Math.round(x / step) * step;
const FILL = [0.93, 0.96, 0.99, 0.94, 0.97];
const items = SPEC.map(([key, name, rarity, kind, base, level, split, lore], n) => {
  const budget = B.perLevel[rarity] * level, target = budget * FILL[n % FILL.length];
  const fields = { UserEquipmentName: name, Level: level, MaxEquipmentLevel: level };
  const stats = {};
  for (const [k, share] of Object.entries(split)) {
    if (k === 'd') fields.WeaponDamageBonus = Math.max(1, Math.round(target * share / W.wDamage));
    else { const slot = +k.slice(1); stats[slot] = Math.max(1, Math.round(target * share / W['wStat' + slot])); }
  }
  if (Object.keys(stats).length) fields.StatModifiers = stats;
  fields.PrimaryColorOverride = B.colors[rarity];
  const it = { key, name, rarity, kind, base, lore, fields };
  const sc = bal.score(toBal(it), W).total;
  fields.MinimumSellWorth = Math.max(1, round(sc * 8, 10));
  fields.MaximumSellWorth = Math.round(fields.MinimumSellWorth * 1.25);
  return it;
});
function toBal(it) { // the balancer's item shape
  const f = it.fields, st = Array(11).fill(0);
  for (const [i, v] of Object.entries(f.StatModifiers || {})) st[+i] = v;
  return { maxLevel: f.MaxEquipmentLevel, damage: f.WeaponDamageBonus || 0, dmgMult: f.WeaponDamageMultiplier || 1, alt: f.WeaponAltDamageBonus || 0, elem: f.WeaponAdditionalDamageAmount || 0, stats: st, rnd: null, qMult: 1 };
}
if (require.main === module) {
  const out = { format: 1, pack: 'forgepack', version: '1.0', items };
  fs.writeFileSync(path.join(__dirname, 'items.json'), JSON.stringify(out, null, 1) + '\n');
  const by = {}; for (const i of items) (by[i.rarity] = by[i.rarity] || []).push(i);
  for (const r of Object.keys(by)) console.log(r, by[r].length, by[r].map(i => Math.round(bal.score(toBal(i), W).total / (B.perLevel[r] * i.fields.MaxEquipmentLevel) * 100) + '%').join(' '));
  console.log('wrote', items.length, 'items');
}
module.exports = { toBal };
