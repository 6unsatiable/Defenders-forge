'use strict';
/*
 * Keeps the hero save of the 32-bit game (Binaries/Win32) and the 64-bit game (Binaries/Win64) the same.
 *
 * Each build has its own DunDefHeroes.dun, DunDefHeroes.dun.bak and SteamData/DunDefHeroes.dun. The format is
 * the same in both (checked on real files: same version 49, same 32 byte preamble, same hero and item layout;
 * only the optional data after the item lists differs in size). So a sync is either
 *   newest: the file of one build is copied byte for byte over the other build's copies, or
 *   merge:  per hero (matched by name and class) the more advanced hero (level, then experience) wins and the
 *           item boxes are united by item id; the result is written to BOTH builds.
 *
 * Every run: refuses while the game runs, backs up every file of both builds first
 * (data/save-backups/sync-<time>/), writes atomically, reads everything back and compares, and rolls back by itself
 * if any check fails. "Undo last sync" restores from that backup.
 */
const fs = require('fs');
const path = require('path');
const safe = require('./safe');
const { unpack, pack, parse, check } = require('./save');

const SIDES = { '32': 'Win32', '64': 'Win64' };
const BUILDS = ['32', '64'];
const other = b => (b === '32' ? '64' : '32');
const MAX_BOX = 1000;          // not in the file format; a sanity cap so a merge cannot build an absurd box
const TIE_MS = 2000;           // two saves written within this are "the same time"
const DUN = 'DunDefHeroes.dun';
const SYNC_DIR = /^sync-\d{8}-\d{6}(-\d+)?$/;

const refuse = (message, extra) => Object.assign(new Error(message), { refusal: true }, extra);
const mergeFail = message => refuse('Merge is not possible: ' + message, { merge: true });

const heroKey = h => h.values.HeroName + '\u0000' + h.values.HeroTemplate;
const itemKey = (it, raw) => {
  const v = it.values;
  if (!v.EquipmentID1 && !v.EquipmentID2) return 'raw:' + raw.subarray(it.start, it.end).toString('hex');
  return Math.fround(v.EquipmentID1) + ':' + Math.fround(v.EquipmentID2); // the game compares ids as floats
};
const owned = d => d.items.filter(i => i.group.kind === 'box' || i.group.kind === 'equipped');
const advanced = (a, b) => a.values.HeroLevel > b.values.HeroLevel || (a.values.HeroLevel === b.values.HeroLevel && a.values.HeroExperience > b.values.HeroExperience);
// renaming a folder can fail for a moment while the indexer or a virus scanner looks at it
function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (e) {
      if (i >= 8 || !/EPERM|EBUSY|EACCES/.test(e.code || '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}
// a name that is not taken (same-second syncs reuse a time stamp)
const freeName = p => { let q = p; for (let n = 1; fs.existsSync(q); n++) q = p + '-' + n; return q; };
const stamp = () => {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

// ---------- the merge itself (pure: raw buffers in, raw buffer out) ----------

// base and other: { build, raw, unknown, data }  Returns the merged raw save, built from base's bytes with
// splices of other's bytes, so nothing is re-serialised and every unknown field survives untouched.
function planMerge(base, other) {
  const B = base.data, O = other.data;
  for (const [side, d] of [[base, B], [other, O]]) {
    const seen = new Set();
    for (const h of d.heroes) {
      if (seen.has(heroKey(h))) throw mergeFail(`the ${side.build}-bit save has two heroes called ${h.values.HeroName} of the same class, so they cannot be told apart.`);
      seen.add(heroKey(h));
    }
  }
  const baseIndex = new Map(B.heroes.map((h, i) => [heroKey(h), i]));
  const pairs = O.heroes.map((h, oi) => {
    const bi = baseIndex.get(heroKey(h));
    if (bi === undefined) throw mergeFail(`${h.values.HeroName} exists only in the ${other.build}-bit save and a hero cannot be added by merging.`);
    return { bi, oi };
  });
  const unit = (d, i) => {
    // a hero is its record, then its own int32 item count, then that many items (see parse() in save.js)
    const h = d.heroes[i], g = d.groups.find(x => x.kind === 'equipped' && x.hero === i);
    const side = d === B ? base : other;
    if (side.raw.readInt32LE(h.end) !== (g ? g.items.length : 0)) throw mergeFail(`the equipment list of ${h.values.HeroName} could not be read for certain.`);
    return { from: h.start, to: g ? g.items.at(-1).end : h.end + 4, items: g ? g.items : [] };
  };
  const rec = (side, it) => ({ key: itemKey(it, side.raw), bytes: side.raw.subarray(it.start, it.end) });

  const splices = [], heroes = [];
  const replaced = new Set();
  const incoming = [], displaced = [];
  for (const { bi, oi } of pairs) {
    const bh = B.heroes[bi], oh = O.heroes[oi];
    if (advanced(oh, bh)) {
      const bu = unit(B, bi), ou = unit(O, oi);
      splices.push({ from: bu.from, to: bu.to, data: other.raw.subarray(ou.from, ou.to) });
      incoming.push(...ou.items.map(i => rec(other, i)));
      displaced.push(...bu.items.map(i => rec(base, i)));
      replaced.add(bi);
      heroes.push({ name: bh.values.HeroName, takenFrom: other.build, level: oh.values.HeroLevel, xp: oh.values.HeroExperience, was: [bh.values.HeroLevel, bh.values.HeroExperience] });
    } else heroes.push({ name: bh.values.HeroName, takenFrom: base.build, level: bh.values.HeroLevel, xp: bh.values.HeroExperience });
  }
  // heroes only the base has stay as they are
  const keptEquipped = B.items.filter(i => i.group.kind === 'equipped' && !replaced.has(i.group.hero)).map(i => rec(base, i));
  const otherHeroKept = new Set(pairs.filter(p => !replaced.has(p.bi)).map(p => p.oi));
  const otherEquipped = O.items.filter(i => i.group.kind === 'equipped' && otherHeroKept.has(i.group.hero)).map(i => rec(other, i));
  const otherBox = O.items.filter(i => i.group.kind === 'box').map(i => rec(other, i));

  const box = B.groups.find(g => g.kind === 'box');
  const inKeys = new Set(incoming.map(r => r.key));
  const kept = box ? box.items.filter(i => !inKeys.has(itemKey(i, base.raw))).map(i => rec(base, i)) : [];
  const present = new Set([...kept, ...keptEquipped, ...incoming].map(r => r.key));
  const added = [];
  for (const c of [...displaced, ...otherBox, ...otherEquipped]) if (!present.has(c.key)) { present.add(c.key); added.push(c); }
  const dropped = box ? box.items.length - kept.length : 0;
  if (box && (kept.length !== box.items.length || added.length)) {
    if (box.countAt === null || box.countAt === undefined) throw mergeFail('the item box of the ' + base.build + '-bit save could not be located for certain.');
    if (kept.length + added.length > MAX_BOX) throw mergeFail(`the united item box would hold ${kept.length + added.length} items (the limit used here is ${MAX_BOX}).`);
    const count = Buffer.alloc(4); count.writeInt32LE(kept.length + added.length);
    splices.push({ from: box.countAt, to: box.items.at(-1).end, data: Buffer.concat([count, ...kept.map(r => r.bytes), ...added.map(r => r.bytes)]) });
  } else if (!box && added.length) throw mergeFail('the item box of the ' + base.build + '-bit save could not be located for certain.');

  splices.sort((a, b) => a.from - b.from);
  for (let i = 1; i < splices.length; i++) if (splices[i].from < splices[i - 1].to) throw mergeFail('the save layout is not what was expected (overlapping parts).');
  let raw = base.raw;
  if (splices.length) {
    // the second word is the length of the section (heroes and item lists) after the 32 byte preamble; data after it is not covered
    const section = base.raw.readInt32LE(4);
    if (section < 0 || 32 + section > base.raw.length || splices.some(s => s.from < 32 || s.to > 32 + section)) throw mergeFail('unexpected save layout.');
    const parts = []; let at = 0;
    for (const s of splices) { parts.push(base.raw.subarray(at, s.from), s.data); at = s.to; }
    parts.push(base.raw.subarray(at));
    raw = Buffer.from(Buffer.concat(parts));
    raw.writeInt32LE(section + raw.length - base.raw.length, 4);
  }
  return { raw, unknown: base.unknown, same: raw === base.raw, summary: { base: base.build, heroes, itemsAdded: added.length, duplicatesDropped: dropped, boxSize: kept.length + added.length } };
}

// Reads the merged save back and proves it: same heroes, the more advanced values, every owned item of both
// saves still there, readable item lists, and no problem the inputs did not already have.
function verifyMerge(res, base, oth, catalog) {
  const { raw } = unpack(pack(res.raw, res.unknown));
  if (!raw.equals(res.raw)) throw new Error('the merged save does not survive packing');
  const d = parse(raw);
  if (d.heroes.length !== base.data.heroes.length) throw new Error('the merged save has a different number of heroes');
  const have = new Map(d.heroes.map(h => [heroKey(h), h]));
  for (const side of [base, oth]) for (const h of side.data.heroes) {
    const m = have.get(heroKey(h));
    if (!m) throw new Error('a hero went missing in the merged save');
    if (advanced(h, m)) throw new Error(`${h.values.HeroName} lost progress in the merged save`);
  }
  const keys = new Set(owned(d).map(i => itemKey(i, raw)));
  for (const side of [base, oth]) for (const i of owned(side.data)) if (!keys.has(itemKey(i, side.raw))) throw new Error('an item went missing in the merged save');
  if (keys.size !== owned(d).length && new Set(owned(base.data).map(i => itemKey(i, base.raw))).size === owned(base.data).length) throw new Error('the merged save has a duplicated item');
  const box = d.groups.find(g => g.kind === 'box');
  if (box && raw.readInt32LE(box.countAt) !== box.items.length) throw new Error('the item box count does not match its items');
  const idOf = i => i.rule + '|' + i.message;
  const old = new Set([...check(base.raw, catalog), ...check(oth.raw, catalog)].map(idOf));
  const fresh = check(raw, catalog).filter(i => !old.has(idOf(i)));
  if (fresh.length) throw new Error('the merged save has problems the originals did not have: ' + fresh.map(i => `${i.message} (${i.rule})`).join(' '));
  return d;
}

// What would be lost on the destination if its save were replaced by the source's. Shop shelves are
// random and are not counted.
function lossOf(dst, src) {
  const out = [];
  const sk = new Map(src.data.heroes.map(h => [heroKey(h), h]));
  for (const h of dst.data.heroes) {
    const s = sk.get(heroKey(h));
    if (!s) out.push(`Hero ${h.values.HeroName} exists only in the ${dst.build}-bit save.`);
    else if (advanced(h, s)) out.push(`${h.values.HeroName} is further along in the ${dst.build}-bit save (level ${h.values.HeroLevel}, ${h.values.HeroExperience} xp) than in the ${src.build}-bit save (level ${s.values.HeroLevel}, ${s.values.HeroExperience} xp).`);
  }
  const have = new Set(owned(src.data).map(i => itemKey(i, src.raw)));
  const gone = owned(dst.data).filter(i => !have.has(itemKey(i, dst.raw)));
  if (gone.length) out.push(`${gone.length} item${gone.length > 1 ? 's' : ''} in the ${dst.build}-bit item box or equipment ${gone.length > 1 ? 'are' : 'is'} not in the ${src.build}-bit save (${gone.slice(0, 4).map(i => i.values.EquipmentTemplate.split('.').pop()).join(', ')}${gone.length > 4 ? ', ...' : ''}).`);
  return out;
}

// ---------- the manager ----------

/**
 * Keeps the 32 and 64-bit saves in step: plan a merge (never losing an item or hero), verify it, write with a backup, undo, optional auto-sync flag.
 * @param {{game: string, backups: string, flag: string, gameRunning?: () => boolean, catalog: Function, hooks?: object}} o
 */
module.exports = function createSync({ game, backups, flag, gameRunning = () => false, catalog, hooks = {} }) {
  const dirOf = b => path.join(game, 'Binaries', SIDES[b]);
  const mainOf = b => path.join(dirOf(b), DUN);
  const steamOf = b => path.join(dirOf(b), 'SteamData', DUN);
  const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };
  // every file of a build that holds the save (.bak and SteamData copy only when they are there / can be)
  const copiesOf = b => [mainOf(b), mainOf(b) + '.bak', steamOf(b)].filter(exists);
  const targetsOf = b => [mainOf(b), mainOf(b) + '.bak', ...(exists(path.dirname(steamOf(b))) ? [steamOf(b)] : [])];
  const rel = f => path.relative(game, f).replace(/\\/g, '/');

  // The game loads the first readable file of: DunDefHeroes.dun, DunDefHeroes.dun.bak, SteamData/DunDefHeroes.dun
  // (measured on the 64-bit game, see MODDING.md) and then rewrites all three. So that is the order used here.
  function read(build) {
    const main = mainOf(build), side = { build, file: main, present: false, error: '' };
    for (const file of [main, main + '.bak', steamOf(build)]) {
      if (!exists(file)) continue;
      try {
        const st = fs.statSync(file), bytes = fs.readFileSync(file);
        const { raw, unknown } = unpack(bytes);
        const data = parse(raw);
        return Object.assign(side, { file, present: true, error: '', broken: false, fallback: file !== main, modified: st.mtimeMs, bytes, hash: safe.hash(bytes), raw, unknown, rawHash: safe.hash(raw), data });
      } catch (e) { side.error = side.error || (rel(file) + ': ' + e.message); side.broken = true; }
    }
    return side;
  }
  function describe(s) {
    if (!s.present) return { build: s.build, present: false, error: s.error, broken: !!s.broken, file: rel(s.file) };
    const d = s.data, n = k => d.items.filter(i => i.group.kind === k).length;
    return {
      build: s.build, present: true, fallback: !!s.fallback, file: rel(s.file), modified: s.modified, size: s.bytes.length, hash: s.hash.slice(0, 10),
      heroes: d.heroes.map(h => ({ name: h.values.HeroName, class: h.values.HeroTemplate.split('.').pop().replace(/^HeroTemplate/, ''), level: h.values.HeroLevel, xp: h.values.HeroExperience })),
      items: { equipped: n('equipped'), box: n('box'), shop: n('shop') },
      copies: copiesOf(s.build).map(f => {
        let same = false;
        try { same = unpack(fs.readFileSync(f)).raw.equals(s.raw); } catch { /* unreadable copy */ }
        return { file: rel(f), modified: fs.statSync(f).mtimeMs, same };
      }),
    };
  }

  // ---- decisions ----
  function chooseMerge(s32, s64, direction) {
    const sides = { '32': s32, '64': s64 };
    const newer = s32.modified >= s64.modified ? '32' : '64';
    const order = direction === '32to64' ? ['32'] : direction === '64to32' ? ['64'] : [newer, other(newer)];
    let first = null;
    for (const b of order) {
      try { return planMerge(sides[b], sides[other(b)]); } catch (e) { if (!e.merge) throw e; first ||= e; }
    }
    throw first;
  }
  function pickSource(s32, s64, direction) {
    if (direction === '32to64' || direction === '64to32') {
      const from = direction.slice(0, 2), s = from === '32' ? s32 : s64;
      if (!s.present) throw refuse(`There is no readable ${from}-bit save to copy from.${s.error ? ' ' + s.error : ''}`);
      return from;
    }
    if (s32.present && !s64.present) return '32';
    if (s64.present && !s32.present) return '64';
    if (Math.abs(s32.modified - s64.modified) < TIE_MS) throw refuse('Both saves were written at the same time, so "newer" is not clear. Choose a direction.');
    return s32.modified > s64.modified ? '32' : '64';
  }

  function status() {
    const s32 = read('32'), s64 = read('64');
    const out = { running: !!gameRunning(), autoSync: exists(flag), sides: { '32': describe(s32), '64': describe(s64) }, canUndo: !!lastBackup() };
    out.lastSync = lastSyncInfo();
    out.both = s32.present && s64.present;
    out.identical = out.both && s32.rawHash === s64.rawHash;
    out.sameFile = out.both && s32.hash === s64.hash;
    out.newer = out.both ? (Math.abs(s32.modified - s64.modified) < TIE_MS ? 'tie' : s32.modified > s64.modified ? '32' : '64') : null;
    out.loss = {};
    if (out.both) {
      out.loss['64to32'] = lossOf(s32, s64);
      out.loss['32to64'] = lossOf(s64, s32);
      if (!out.identical) {
        try { const m = chooseMerge(s32, s64, 'auto'); out.merge = { possible: true, ...m.summary }; verifyMerge(m, m.summary.base === '32' ? s32 : s64, m.summary.base === '32' ? s64 : s32, catalog); }
        catch (e) { out.merge = { possible: false, reason: e.message }; }
      }
    }
    return out;
  }

  // ---- backups ----
  function listBackups() { return fs.existsSync(backups) ? fs.readdirSync(backups).filter(n => SYNC_DIR.test(n)).sort() : []; }
  function lastBackup() { return listBackups().at(-1) || null; }
  function lastSyncInfo() {
    const name = lastBackup();
    if (!name) return null;
    const m = safe.readJson(path.join(backups, name, 'manifest.json'), null);
    return m ? { name, at: m.at, direction: m.direction, mode: m.mode, files: m.written.length } : { name };
  }
  // The backup only gets its final name once it is complete.
  function backup(files, meta, suffix = '') {
    let dir = path.join(backups, `sync-${stamp()}${suffix}`);
    for (let n = 1; fs.existsSync(dir) || fs.existsSync(dir + '.partial'); n++) dir = path.join(backups, `sync-${stamp()}${suffix}-${n}`);
    fs.mkdirSync(dir + '.partial', { recursive: true });
    const list = files.map((f, i) => {
      const had = exists(f);
      if (had) fs.copyFileSync(f, path.join(dir + '.partial', String(i)));
      return { path: f, index: had ? i : null };
    });
    safe.write(path.join(dir + '.partial', 'manifest.json'), JSON.stringify({ version: 1, at: new Date().toISOString(), files: list, written: [], ...meta }, null, 1));
    renameRetry(dir + '.partial', dir);
    return dir;
  }
  function restoreFiles(dir, only) {
    const m = safe.readJson(path.join(dir, 'manifest.json'), null);
    if (!m || !Array.isArray(m.files)) throw new Error('That backup is incomplete; nothing was changed.');
    for (const f of m.files) {
      if (only && !only.includes(f.path)) continue;
      if (f.index === null) { if (exists(f.path)) fs.rmSync(f.path); } // the sync created it
      else writeWithRetry(f.path, fs.readFileSync(path.join(dir, String(f.index))));
    }
  }
  function updateManifest(dir, patch) {
    const p = path.join(dir, 'manifest.json');
    safe.write(p, JSON.stringify({ ...safe.readJson(p, {}), ...patch }, null, 1));
  }
  function writeWithRetry(file, data) {
    for (let i = 0; ; i++) {
      try { return safe.write(file, data); }
      catch (e) {
        if (i >= 4 || !/EPERM|EBUSY|EACCES/.test(e.code || '')) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
      }
    }
  }

  // ---- run ----
  // req: { direction: 'auto'|'32to64'|'64to32', mode: 'newest'|'merge', acceptLoss, dryRun }
  function run(req = {}) {
    const direction = req.direction || 'auto', mode = req.mode || 'newest';
    if (!['auto', '32to64', '64to32'].includes(direction)) throw refuse('direction must be auto, 32to64 or 64to32.');
    if (!['newest', 'merge'].includes(mode)) throw refuse('mode must be newest or merge.');
    if (!req.dryRun && gameRunning()) throw refuse('Close Dungeon Defenders first. A running game would overwrite the synced saves.');
    const s32 = read('32'), s64 = read('64');
    if (!s32.present && !s64.present) return { ok: true, action: 'none', reason: 'There is no hero save in either build yet.' };
    for (const s of [s32, s64]) if (s.broken && (mode === 'merge' || (direction !== 'auto' && direction.startsWith(s.build)))) throw refuse(`The ${s.build}-bit save could not be read (${s.error}), so nothing was changed.`);
    if (s32.present && s64.present && s32.rawHash === s64.rawHash) return { ok: true, action: 'none', reason: 'Both saves are already the same.' };

    // what will be written: expected bytes for each side
    let action, plan, from = null, loss = [], merged = null;
    const sides = { '32': s32, '64': s64 };
    if (mode === 'merge' && s32.present && s64.present) {
      merged = chooseMerge(s32, s64, direction);
      const b = merged.summary.base;
      verifyMerge(merged, sides[b], sides[other(b)], catalog);
      const bytes = merged.same ? sides[b].bytes : pack(merged.raw, merged.unknown);
      action = 'merge'; plan = { '32': bytes, '64': bytes };
    } else {
      from = pickSource(s32, s64, direction);
      const src = sides[from], to = other(from);
      if (!src.present) throw refuse(`The ${from}-bit save could not be read (${src.error}), so nothing was changed.`);
      if (!exists(dirOf(to))) throw refuse(`There is no ${to}-bit game folder (Binaries/${SIDES[to]}), so there is nowhere to copy to.`);
      if (sides[to].present) loss = lossOf(sides[to], src);
      if (loss.length && req.acceptLoss !== true) throw refuse(`Copying the ${from}-bit save over the ${to}-bit one would lose progress.`, { overridable: 'loss', issues: loss });
      action = 'copy'; plan = { [to]: src.bytes };
    }
    const changes = [];
    for (const [b, bytes] of Object.entries(plan)) for (const f of targetsOf(b)) {
      let same = false;
      try { same = fs.readFileSync(f).equals(bytes); } catch { /* missing */ }
      if (!same) changes.push({ file: f, bytes });
    }
    const info = { ok: true, action, mode, direction, from, summary: merged?.summary, loss, files: changes.map(c => rel(c.file)) };
    if (!changes.length) return { ...info, action: 'none', reason: 'Every file already holds the result.', files: [] };
    if (req.dryRun) return { ...info, dryRun: true };

    // back up both builds, then write
    const dir = backup([...new Set([...BUILDS.flatMap(b => [...copiesOf(b), ...targetsOf(b)])])], { direction, mode, action });
    const written = [];
    try {
      for (const c of changes) {
        hooks.beforeWrite?.(c.file, written.length);
        writeWithRetry(c.file, c.bytes); written.push(c.file);
      }
      updateManifest(dir, { written, after: Object.fromEntries(changes.map(c => [c.file, safe.hash(c.bytes)])) });
      // read everything back
      for (const c of changes) {
        const back = fs.readFileSync(c.file);
        if (!back.equals(c.bytes)) throw new Error(`${rel(c.file)} does not hold what was written`);
      }
      const want = (merged ? merged.raw : sides[from].raw);
      for (const b of Object.keys(plan)) {
        const got = unpack(fs.readFileSync(mainOf(b))).raw;
        if (!got.equals(want)) throw new Error(`the ${b}-bit save does not read back as the source`);
      }
      if (hooks.afterVerify) hooks.afterVerify();
    } catch (e) {
      try { restoreFiles(dir); } catch (r) { throw new Error(`Writing failed (${e.message}) and putting the saves back also failed (${r.message}). Your files from before are in ${dir}.`); }
      renameRetry(dir, freeName(dir + '-failed'));
      throw new Error(`Writing failed (${e.message}). The saves were put back as they were.`);
    }
    return { ...info, backup: path.basename(dir), written: written.map(rel), verified: true };
  }

  function undo(req = {}) {
    if (gameRunning()) throw refuse('Close Dungeon Defenders first.');
    const name = lastBackup();
    if (!name) throw refuse('There is no sync to undo.');
    const dir = path.join(backups, name);
    const m = safe.readJson(path.join(dir, 'manifest.json'), null);
    if (!m || !Array.isArray(m.written) || !m.written.length) throw refuse('That backup is incomplete; nothing was changed.');
    const changed = m.written.filter(f => { try { return safe.hash(fs.readFileSync(f)) !== m.after?.[f]; } catch { return true; } });
    if (changed.length && req.force !== true)
      throw refuse('A synced save was changed after the sync (probably by playing). Undoing would discard that.', { overridable: 'changed', issues: changed.map(rel) });
    backup(m.written.filter(exists), { action: 'before-undo' }, '-before-undo');
    restoreFiles(dir, m.written);
    renameRetry(dir, freeName(dir + '-restored'));
    return { ok: true, restored: m.written.map(rel), from: name };
  }

  function setAuto(on) {
    if (typeof on !== 'boolean') throw refuse('on must be true or false.');
    if (on) { fs.mkdirSync(path.dirname(flag), { recursive: true }); safe.write(flag, 'on\r\n'); }
    else if (exists(flag)) fs.rmSync(flag);
    return { autoSync: exists(flag) };
  }

  const api = { status, run, undo, setAuto, read, planMerge, lossOf };
  api.get = (p) => { if (p === '/api/sync') return status(); };
  api.post = (p, b) => {
    b = b && typeof b === 'object' ? b : {};
    if (p === '/api/sync') return run(b);
    if (p === '/api/sync/undo') return undo(b);
    if (p === '/api/sync/auto') return setAuto(b.on);
  };
  return api;
};
module.exports.internals = { planMerge, verifyMerge, lossOf, itemKey, heroKey, SYNC_DIR };
