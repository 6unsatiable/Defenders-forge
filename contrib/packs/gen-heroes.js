'use strict';
// Generates contrib/packs/heroes.json: 6 hero variants in the format of ForgeMods\heroes\<name>.lua (see customheroes.lua).
const fs = require('fs'), path = require('path');
const { index } = require('./heroes-index');
const H = [
  { id: 'fg_bulwark', name: 'Bulwark', class: 'Squire', hp: 1.35, taken: 0.85, damage: 0.85, speed: 0.92, size: 1.1, thp: 1.1, regen: 0.3, desc: 'Squire variant: tough, slow, steady regeneration.' },
  { id: 'fg_stormcaller', name: 'Stormcaller', class: 'Apprentice', hp: 0.8, mana: 1.5, damage: 1.15, cooldown: { '*': 0.8 }, desc: 'Apprentice variant: big mana pool and fast ability cycling, fragile.' },
  { id: 'fg_skirmisher', name: 'Skirmisher', class: 'Huntress', hp: 0.85, speed: 1.2, damage: 1.05, size: 0.92, cooldown: { '*': 0.9 }, desc: 'Huntress variant: quick and small, hits a little harder.' },
  { id: 'fg_windwalker', name: 'Windwalker', class: 'Monk', hp: 0.95, speed: 1.15, taken: 0.95, regen: 0.4, cooldown: { '*': 0.85 }, desc: 'Monk variant: fast, recovers health, short cooldowns.' },
  { id: 'fg_siegewright', name: 'Siegewright', hp: 0.9, damage: 0.8, speed: 0.95, tdamage: 1.5, thp: 1.4, desc: 'Builder variant (choose with: ch use fg_siegewright): weak in melee, towers are much stronger.' },
  { id: 'fg_titan', name: 'Titan Heir', hp: 1.5, damage: 1.1, speed: 0.8, size: 1.3, cooldown: { '*': 1.15 }, mana: 0.9, desc: 'Giant variant (choose with: ch use fg_titan): huge, strong, slow, slow abilities.' },
];
if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, 'heroes.json'), JSON.stringify({ format: 1, pack: 'forgepack', version: '1.0', heroes: H }, null, 1) + '\n');
  for (const h of H) console.log(h.id, index(h).toFixed(3));
}
module.exports = { H };
