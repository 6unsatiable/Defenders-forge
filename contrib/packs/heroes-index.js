'use strict';
// Power index of a hero variant (1.0 = an unmodified hero). A documented yardstick, like the item balancer, not the game's formula:
// effective health (hp / damage taken), damage, speed, mana, defense output, regeneration and ability cooldown all count with a weight.
// Size is cosmetic/hitbox: weighted by a small penalty when bigger.
const EXP = { ehp: 0.35, damage: 0.4, speed: 0.2, mana: 0.1, defense: 0.25, cooldown: 0.12, size: 0.05 };
function index(h) {
  const g = (k, d) => (typeof h[k] === 'number' ? h[k] : d);
  const cd = h.cooldown && typeof h.cooldown['*'] === 'number' ? h.cooldown['*'] : 1;
  const ehp = g('hp', 1) / g('taken', 1);
  const defense = Math.sqrt(g('tdamage', 1) * g('thp', 1));
  return Math.pow(ehp, EXP.ehp) * Math.pow(g('damage', 1), EXP.damage) * Math.pow(g('speed', 1), EXP.speed) * Math.pow(g('mana', 1), EXP.mana) *
    Math.pow(defense, EXP.defense) * Math.pow(1 / cd, EXP.cooldown) * Math.pow(1 / g('size', 1), EXP.size) * (1 + g('regen', 0) * 0.04);
}
module.exports = { index, EXP, BAND: [0.95, 1.12] };
