'use strict';
// Core item-editor API: catalogue reads (/api/items, /api/item, /api/mesh, /api/texture, /api/icon, /api/search, /api/export)
// and the edit routes (/api/edit, /api/rules, /api/live, /api/revert, /api/import).

/**
 * @param {object} o
 * @param {() => {pkg: object, assets: object, cat: object}} o.game  unpacked package + catalogue (lazy)
 * @param {object} o.store     edit store (editstore.js)
 * @param {object} o.rules     rules manager
 * @param {object} o.live      { on: boolean } live-editing switch
 * @param {Function} o.push    (changes) => Promise<result> sends changes to the running game
 * @param {Function} o.orphans () => changes that must be undone in the running game
 * @param {Function} o.status  () => status object merged into replies
 */
module.exports = function createItemRoutes({ game, store, rules, live, push, orphans, status }) {
  const plain = o => o && typeof o === 'object' && !Array.isArray(o);

  /** GET routes. Returns undefined when the path is not ours. @returns {boolean|undefined} true when answered */
  function get(p, q, send) {
    if (!/^\/api\/(items|item|mesh|texture|icon|search|export)$/.test(p)) return undefined;
    // the export is only the pending edits: it must not load the 570 MB package (the balance tool and the Export button use it)
    if (p === '/api/export') return send(200, { edits: store.edits, rules: rules.values }), true;
    const { pkg, assets, cat } = game();
    if (p === '/api/items') return send(200, { items: cat.items, ...status() }), true;
    if (p === '/api/item') {
      const ref = +q.get('ref');
      return cat.catalogued(ref) ? send(200, cat.itemView(ref)) : send(404, { error: 'No such item' }), true;
    }
    if (p === '/api/mesh') {
      const mats = (q.get('mats') || '').split(',').filter(Boolean).map(Number);
      const m = assets.mesh(+q.get('ref'), mats);
      return m ? send(200, m) : send(404, { error: 'Mesh could not be read' }), true;
    }
    if (p === '/api/texture' || p === '/api/icon') {
      const ref = +q.get('ref');
      let img = null;
      if (p === '/api/icon') {
        const hero = cat.items.find(i => i.ref === ref && i.category === 'hero');
        if (hero) {
          const map = assets.props(ref);
          const tiny = assets.value(map, 'TinyIcon')?.ref;
          if (tiny > 0) img = assets.texture(tiny, 128);
          for (const name of ['ColorableMiniMapIconMat', 'HeroIconMaterial']) {
            const mat = assets.value(map, name)?.ref;
            if (!img && mat > 0) img = assets.icon(mat, [[1, 1, 1], [1, 1, 1]]);
          }
        } else if (cat.catalogued(ref)) {
          const map = assets.props(ref);
          for (const prop of cat.edited(ref).props) map.set(prop.name + '#' + prop.index, prop);
          const mat = assets.value(map, 'EquipmentIconMat')?.ref;
          const colors = ['PrimaryColorSets', 'SecondaryColorSets'].map(n => assets.value(map, n)?.value?.[0] || [1, 1, 1]);
          if (mat > 0) img = assets.icon(mat, colors.map(c => c.slice(0, 3).map(x => Math.pow(Math.max(0, Math.min(1, x)), 1 / 2.2))));
        }
      } else if (ref > 0 && pkg.className(ref) === 'Texture2D') img = assets.texture(ref);
      return img ? send(200, img, 'image/png', p === '/api/icon' ? undefined : 'max-age=3600') : send(404, { error: 'no texture' }), true;
    }
    if (p === '/api/search') return send(200, cat.searchObjects(q.get('cls') || '', q.get('q') || '')), true;
    return undefined;
  }

  /** POST routes. @returns {Promise<boolean|undefined>} true when answered */
  async function post(p, b, send) {
    if (p === '/api/edit') {
      // {changes:[{object, path, value}], item}
      const { cat } = game();
      if (!cat.catalogued(b.item)) throw new Error('No such item');
      if (!Array.isArray(b.changes) || !b.changes.length) throw new Error('Nothing to change');
      const before = JSON.stringify(store.edits);
      try {
        for (const c of b.changes) {
          if (!c || typeof c !== 'object') throw new Error('Bad change');
          const { ref, key, edit } = store.makeEdit(c.object, c.path, c.value);
          (store.edits[c.object] ||= {})[key] = edit;
          cat.edited(ref); // validates
        }
      } catch (e) { store.edits = JSON.parse(before); throw e; }
      store.save();
      const result = live.on ? await push(b.changes) : null;
      return send(200, { view: cat.itemView(b.item), liveResult: result, ...status() }), true;
    }
    if (p === '/api/rules') { rules.set(b.id, b.value); return send(200, { rules: rules.list(), ...status() }), true; }
    if (p === '/api/live') {
      live.on = !!b.on;
      if (!live.on) return send(200, status()), true;
      const result = await push([...orphans(), ...store.allChanges()]); // connects, and sends what is already edited
      if (result.error) live.on = false;
      return send(200, { liveResult: result, ...status() }), true;
    }
    if (p === '/api/revert') {
      if (!b.all && (!Array.isArray(b.objects) || !b.objects.every(o => typeof o === 'string'))) throw new Error('Nothing to revert');
      if (b.all) { store.edits = {}; rules.clear(); }
      else for (const o of b.objects) {
        if (b.key) delete store.edits[o]?.[b.key]; else delete store.edits[o];
        if (store.edits[o] && !Object.keys(store.edits[o]).length) delete store.edits[o];
      }
      store.save();
      const undo = orphans();
      const result = undo.length ? await push(undo) : null;
      return send(200, { view: b.item ? game().cat.itemView(b.item) : null, liveResult: result, ...status() }), true;
    }
    if (p === '/api/import') {
      if (!plain(b.edits) || (b.rules !== undefined && !plain(b.rules))) throw new Error('That is not a mod file.');
      for (const [id, v] of Object.entries(b.rules || {})) rules.check(id, v);
      const { pkg, cat } = game();
      const before = store.edits;
      store.edits = {};
      try {
        // rebuilt from paths and values only: keys and property types come from the game, not the file
        for (const [o, list] of Object.entries(b.edits)) {
          if (!plain(list)) throw new Error('Bad entry for ' + o + ' in mod file');
          for (const e of Object.values(list)) {
            if (!plain(e) || !store.validPath(e.path)) throw new Error('Bad property path in mod file');
            const { key, edit } = store.makeEdit(o, e.path, e.value);
            (store.edits[o] ||= {})[key] = edit;
          }
          if (store.edits[o]) cat.edited(pkg.findPath(o));
        }
      } catch (e) { store.edits = before; throw e; }
      rules.load(b.rules || {});
      store.save();
      const changes = [...orphans(), ...(live.on ? store.allChanges() : [])];
      const result = changes.length ? await push(changes) : null;
      return send(200, { liveResult: result, ...status() }), true;
    }
    return undefined;
  }
  return { get, post };
};
