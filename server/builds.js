'use strict';
// The two game builds. 32-bit (Binaries/Win32) and 64-bit (Binaries/Win64) each have their own loader
// (dinput8.dll) and their own ForgeMods folder, so each gets its own mods manager and package manager.
// This module picks the right one from the `build` parameter ('32' default, or '64') of every /api/mods and
// /api/packs request, and adds the "copy to the other build" actions.
//
// "Is the game running": DunDefGame.exe has the same name in both builds and the tasklist check cannot tell
// them apart, so a running game of either build counts as running for both. (It is only shown and only used
// to refuse save writes; mods can be edited while the game runs, the loader reloads them.)
const fs = require('fs');
const path = require('path');
const createMods = require('./mods');
const createPacks = require('./modpack');

const fail = (m, extra) => Object.assign(new Error(m), extra);
const BUILDS = ['32', '64'];
const other = b => (b === '32' ? '64' : '32');
const label = b => b + '-bit';

/** Accepts '32' | '64' (or nothing = '32'). @param {*} v @returns {'32'|'64'} @throws {Error} Unknown build */
function normBuild(v) {
  if (v === undefined || v === null || v === '') return '32';
  const s = String(v);
  if (!BUILDS.includes(s)) throw fail('Unknown build; use 32 or 64.');
  return s;
}

/**
 * One mods / packs manager per build (32 and 64-bit), picked by ?build= or body.build, plus copy and sync between the builds.
 * @param {string} GAME game folder @param {() => boolean} gameRunning
 * @returns {{mods: {get: Function, post: Function}, packs: {get: Function, post: Function}, modsFor: (b: string) => object, packsFor: (b: string) => object, copyOne: Function, syncAll: Function, normBuild: Function, summary: Function, other: Function}}
 */
module.exports = function createBuilds(GAME, gameRunning) {
  const mgr = {}, pk = {};
  const modsFor = b => (mgr[b] ||= createMods(GAME, gameRunning, b));
  const packsFor = b => (pk[b] ||= createPacks(modsFor(b)));
  const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };

  const summary = b => {
    const m = modsFor(b);
    let count = 0;
    try { count = fs.readdirSync(m.paths.MODS).filter(n => /\.lua$/i.test(n)).length; } catch { /* no folder yet */ }
    return { build: b, loaderInstalled: exists(m.paths.LOADER), forgeFolder: exists(m.paths.FORGE), mods: count };
  };

  // Copies one mod from one build to the other with the install conventions of mods.js: written atomically,
  // and a different file already there is moved to mods-removed first (never overwritten in place).
  function copyOne(from, to, name, { overwrite = false, dryRun = false } = {}) {
    const src = modsFor(from).bytes(name); // validates the name
    const dstMods = modsFor(to);
    let have = null;
    try { have = dstMods.bytes(name); } catch (e) { if (!/No such mod/.test(e.message)) throw e; }
    if (have && have.bytes.equals(src.bytes)) return { name, action: 'same' };
    if (have && !overwrite) throw fail(`${name} already exists in the ${label(to)} build and is different.`, { overridable: 'overwrite' });
    const plan = { name, action: have ? 'update' : 'copy', targetNewer: !!have && have.modified > src.modified + 1 };
    if (dryRun) return plan;
    const r = dstMods.install({ name, bytes: src.bytes, overwrite: !!have, acceptRisk: true });
    return { ...plan, size: r.size, replaced: r.replaced };
  }

  // Copies what is missing or newer; never deletes. forge.ini switches are not touched.
  function syncAll(from, to, { dryRun = false } = {}) {
    const out = { from, to, copied: [], updated: [], same: [], skippedNewer: [], failed: [], dryRun };
    for (const m of modsFor(from).list().mods) {
      if (!m.manageable) { out.failed.push({ name: m.name, error: 'Odd file name' }); continue; }
      try {
        const src = modsFor(from).bytes(m.name);
        let have = null;
        try { have = modsFor(to).bytes(m.name); } catch (e) { if (!/No such mod/.test(e.message)) throw e; }
        if (have && have.bytes.equals(src.bytes)) { out.same.push(m.name); continue; }
        if (have && have.modified > src.modified + 1) { out.skippedNewer.push(m.name); continue; }
        const r = copyOne(from, to, m.name, { overwrite: true, dryRun });
        (r.action === 'update' ? out.updated : out.copied).push(m.name);
      } catch (e) { out.failed.push({ name: m.name, error: e.message }); }
    }
    return out;
  }

  const buildOf = b => normBuild(b && typeof b === 'object' ? b.build : undefined);

  const mods = {
    get(p, q) {
      const b = normBuild(q.get('build'));
      const r = modsFor(b).get(p, q);
      if (r && p === '/api/mods') return { ...r, build: b, builds: BUILDS.map(summary) };
      return r;
    },
    post(p, body) {
      const b = buildOf(body);
      body = body && typeof body === 'object' ? body : {};
      if (p === '/api/mods/copy') {
        if (typeof body.name !== 'string') throw fail('Give the mod a name.');
        return { build: b, to: other(b), ...copyOne(b, other(b), body.name, { overwrite: body.overwrite === true }) };
      }
      if (p === '/api/mods/sync') return syncAll(b, other(b), { dryRun: body.dryRun === true });
      return modsFor(b).post(p, body);
    },
  };
  const packs = {
    get(p, q) { return packsFor(normBuild(q.get('build'))).get(p); },
    post(p, body) { return packsFor(buildOf(body)).post(p, body); },
  };
  return { mods, packs, modsFor, packsFor, copyOne, syncAll, normBuild, summary, other };
};
module.exports.normBuild = normBuild;
module.exports.dirOf = b => path.join('Binaries', b === '64' ? 'Win64' : 'Win32');
