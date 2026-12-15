'use strict';
// Experience and stat points per level, decoded from DunDefHero.GetExpRequiredForNextLevel
// and GetStatPointsFromLevelUps (DunDefHero.uc:2396-2420, 1578-1634).
(function () {
  const LEVEL_CAP = 100;
  const f = Math.fround;
  // script float literals (2.5, 2.1, 2.2) are float32
  const term = (k, base, exp) => Math.trunc(f(f(k) * f(Math.pow(f(base), f(exp)))));
  // total experience needed to go beyond `level` (the brief's req(L))
  function expForNext(level) {
    if (level <= 0) return 0;
    if (level < 70) return term(80, level, 2.5);
    if (level < 79) return term(80, level, 2.5) + term(800000, level - 69, 2.1);
    return expForNext(78) + term(900000, level - 75, 2.2);
  }
  // Experience for a hero who has just reached `level`. The margin keeps clear of the
  // native pow() rounding (about +-250 above level 78) without reaching the next level.
  function expForLevel(level) {
    if (level <= 1) return 0;
    const lo = expForNext(level - 1), hi = expForNext(level);
    return lo + Math.min(1000, Math.floor((hi - lo) / 2));
  }
  // [min, max] experience that is consistent with `level`
  function expRange(level) {
    if (level <= 1) return [0, expForNext(1) - 1];
    return [expForNext(level - 1), level >= LEVEL_CAP ? expForNext(LEVEL_CAP) : expForNext(level) - 1];
  }
  // stat points gained when leaving level l
  const pointsAt = l => l < 1 ? 1 : l < 5 ? 2 : l < 15 ? 3 : l < 30 ? 4 : l < 70 ? 5 : l < 75 ? 8 : l < 78 ? 12 : l < 84 ? 20 : l < 94 ? 25 : 40;
  // points a hero of `level` may have spent (CheckPointAllocations respecs above this)
  function budget(level) {
    let s = 0;
    for (let l = 0; l < level; l++) s += pointsAt(l);
    return s;
  }
  const api = { LEVEL_CAP, expForNext, expForLevel, expRange, budget };
  if (typeof module === 'object') module.exports = api;
  else window.XP = api;
})();
