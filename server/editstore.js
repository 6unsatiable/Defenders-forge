'use strict';
// The pending item edits ({ objectPath: { propKey: {path, value, spec} } }), their validation and persistence (data/edits.json).
const safe = require('./safe');

/** @typedef {{path: Array, value: *, spec?: object}} Edit */

const validPath = p => Array.isArray(p) && p.length > 0 && p.every(s => Array.isArray(s)
  ? typeof s[0] === 'string' && Number.isInteger(s[1]) && s[1] >= 0 && s[1] < 4096
  : Number.isInteger(s) && s >= 0 && s < 100000);

const keyOf = steps => steps.map(s => Array.isArray(s) ? s.join('#') : s).join('/');

/**
 * @param {{file: string, game: () => {pkg: import('./upk').Package, cat: object}}} o
 *   game() gives the unpacked package and catalogue (loaded on first use).
 */
function createEditStore({ file, game }) {
  const store = {
    /** @type {Object<string, Object<string, Edit>>} replaced as a whole by import / revert-all, so always read it through the store */
    edits: safe.readJson(file, {}),
    save() { safe.write(file, JSON.stringify(store.edits, null, 1)); },
    allChanges: () => Object.entries(store.edits).flatMap(([object, list]) => Object.values(list).map(e => ({ object, path: e.path, value: e.value }))),
    pendingObjects: () => Object.keys(store.edits).filter(k => Object.keys(store.edits[k]).length),
    validPath, keyOf,
    // One stored edit, checked and in canonical form.
    makeEdit(object, steps, value) {
      if (!validPath(steps)) throw new Error('Bad property path');
      const { pkg, cat } = game();
      const ref = pkg.findPath(object);
      if (ref <= 0) throw new Error('Unknown object ' + object);
      const spec = steps.length === 1 ? cat.schema[cat.familyOf(pkg.className(ref))]?.get(steps[0][0]) : undefined;
      return { ref, key: keyOf(steps), edit: { path: steps, value: capHeroColor(pkg, ref, steps, value), spec } };
    },
  };
  return store;
}

// Hero colors above 2 or below 0 make the game quit to the menu on spawn (DunDefPlayer.SetMyCustomColors),
// and costume and preset colors end up as hero colors. Keep them in 0..2.
function capHeroColor(pkg, ref, steps, value) {
  if (pkg.className(ref) !== 'DunDefHero' || steps.length !== 3 || !/^(HeroCostumes|colorTemplates)$/.test(steps[0][0]) ||
    !Array.isArray(steps[2]) || !/^c[123]$/i.test(steps[2][0]) || !Array.isArray(value)) return value;
  return value.map((x, i) => i < 3 && typeof x === 'number' ? Math.max(0, Math.min(2, x)) : x);
}

module.exports = { createEditStore, validPath, keyOf };
