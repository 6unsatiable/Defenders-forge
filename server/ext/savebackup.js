'use strict';
/*
 * Save auto-backup and restore (extension module, page: web/backups.html).
 *
 * The in-game Lua mods run in a sandbox without file access, so this lives in the tool instead:
 *  - while the tool is running it watches for the game starting (DunDefGame.exe appears) and copies the hero save of each enabled
 *    build into data\autobackups\<32|64>\<timestamp>-<label>\ (DunDefHeroes.dun, .dun.bak and SteamData\DunDefHeroes.dun when present),
 *    then keeps only the newest N automatic backups (setting "keep", 1 to 200);
 *  - "Back up now" makes a manual backup (never pruned automatically);
 *  - "Restore" copies a backup over the current files. It is REFUSED while the game is running (the game rewrites the file on exit),
 *    and it first makes a "pre-restore" backup of what is there now, so a restore can itself be undone. Files are written through a temp file + rename.
 *
 *   GET  /api/savebackup/state?build=32|64   config, backups, game state
 *   POST /api/savebackup/config  {enabled?, keep?, builds?:["32","64"]}
 *   POST /api/savebackup/now     {build, label?}
 *   POST /api/savebackup/restore {build, id}
 *   POST /api/savebackup/delete  {build, id}      (only the backup folder under data\autobackups)
 * CLI (for a script before launching the game):  node server/ext/savebackup.js --backup [32|64|both]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DUN = 'DunDefHeroes.dun';
const fail = (m, extra) => Object.assign(new Error(m), extra);
const ID_RE = /^\d{8}-\d{6}(-\d+)?-[a-z-]{1,20}$/;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

module.exports = function create(ctx) {
  const root = path.join(ctx.data, 'autobackups');
  const cfgFile = path.join(ctx.data, 'savebackup.json');
  const normBuild = b => (String(b) === '64' ? '64' : '32');
  const winDir = b => path.join(ctx.game, 'Binaries', b === '64' ? 'Win64' : 'Win32');
  const files = b => [DUN, DUN + '.bak', path.join('SteamData', DUN)].map(rel => ({ rel, abs: path.join(winDir(b), rel) }));
  const dirOf = b => path.join(root, b);

  function readCfg() {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch { /* defaults */ }
    const keep = Number.isFinite(+c.keep) ? Math.max(1, Math.min(200, Math.round(+c.keep))) : 10;
    const builds = Array.isArray(c.builds) ? c.builds.map(normBuild).filter((x, i, a) => a.indexOf(x) === i) : ['32', '64'];
    return { enabled: c.enabled !== false, keep, builds };
  }
  function writeCfg(c) {
    fs.mkdirSync(ctx.data, { recursive: true });
    const tmp = cfgFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(c, null, 2));
    fs.renameSync(tmp, cfgFile);
  }
  const stamp = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

  function list(b) {
    let names = [];
    try { names = fs.readdirSync(dirOf(b)).filter(n => ID_RE.test(n)); } catch { return []; }
    const out = [];
    for (const id of names) {
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(path.join(dirOf(b), id, 'meta.json'), 'utf8')); } catch { continue; }
      out.push({ id, time: meta.time, label: meta.label, files: meta.files, bytes: (meta.files || []).reduce((s, f) => s + f.bytes, 0), auto: meta.label === 'game-start' || meta.label === 'auto' });
    }
    return out.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : a.id < b.id ? 1 : -1));
  }
  function backup(b, label) {
    b = normBuild(b);
    label = /^[a-z-]{1,20}$/.test(label || '') ? label : 'manual';
    const src = files(b).filter(f => fs.existsSync(f.abs));
    if (!src.find(f => f.rel === DUN)) return { build: b, skipped: 'no ' + DUN + ' in ' + winDir(b) };
    const main = fs.readFileSync(path.join(winDir(b), DUN));
    const newest = list(b)[0];
    if (newest && label !== 'manual' && label !== 'pre-restore' && newest.files.find(f => f.rel === DUN && f.sha === sha(main))) return { build: b, skipped: 'the save has not changed since the last backup (' + newest.id + ')', id: newest.id };
    const now = new Date();
    let id = `${stamp(now)}-${label}`, n = 1;
    while (fs.existsSync(path.join(dirOf(b), id))) id = `${stamp(now)}-${++n}-${label}`;
    const dir = path.join(dirOf(b), id);
    const meta = { time: now.toISOString(), label, build: b, files: [] };
    for (const f of src) {
      const data = fs.readFileSync(f.abs);
      const dst = path.join(dir, f.rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, data);
      meta.files.push({ rel: f.rel.replace(/\\/g, '/'), bytes: data.length, sha: sha(data) });
    }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    prune(b);
    return { build: b, id, files: meta.files.length };
  }
  function prune(b) {
    const keep = readCfg().keep;
    const autos = list(b).filter(x => x.auto);
    for (const x of autos.slice(keep)) { try { fs.rmSync(path.join(dirOf(b), x.id), { recursive: true, force: true }); } catch { /* ignore */ } }
  }
  function restore(b, id) {
    b = normBuild(b);
    if (ctx.gameRunning()) throw fail('The game is running. Close it first: it rewrites the save when it exits, which would undo the restore.');
    if (!ID_RE.test(String(id))) throw fail('Bad backup id');
    const dir = path.join(dirOf(b), id);
    let meta;
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { throw fail('No such backup'); }
    // verify every file against the stored hash before touching anything
    const items = [];
    for (const f of meta.files) {
      const rel = f.rel.split('/').join(path.sep);
      if (![DUN, DUN + '.bak', path.join('SteamData', DUN)].includes(rel)) throw fail('Backup lists an unexpected file: ' + f.rel);
      const data = fs.readFileSync(path.join(dir, rel));
      if (sha(data) !== f.sha) throw fail('Backup file is damaged (checksum differs): ' + f.rel);
      items.push({ rel, data });
    }
    if (!items.find(i => i.rel === DUN)) throw fail('Backup has no ' + DUN);
    const safety = backup(b, 'pre-restore');
    for (const it of items) {
      const dst = path.join(winDir(b), it.rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const tmp = dst + '.forge-tmp';
      fs.writeFileSync(tmp, it.data);
      fs.renameSync(tmp, dst);
    }
    return { restored: id, files: items.length, safety: safety.id || null };
  }
  function remove(b, id) {
    b = normBuild(b);
    if (!ID_RE.test(String(id))) throw fail('Bad backup id');
    const dir = path.join(dirOf(b), id);
    if (!fs.existsSync(path.join(dir, 'meta.json'))) throw fail('No such backup');
    fs.rmSync(dir, { recursive: true, force: true });
    return { deleted: id };
  }
  function state(b) {
    b = normBuild(b);
    return { build: b, config: readCfg(), gameRunning: !!ctx.gameRunning(), saveExists: fs.existsSync(path.join(winDir(b), DUN)), folder: dirOf(b), backups: list(b), watcher: !ctx.noTimers, lastAuto };
  }

  // ---- the watcher: the game appearing = a game start
  let wasRunning = null, lastAuto = null;
  function tick() {
    let r; try { r = !!ctx.gameRunning(); } catch { return; }
    if (wasRunning === false && r) {
      const c = readCfg();
      if (c.enabled) {
        const res = [];
        for (const b of c.builds) { try { res.push(backup(b, 'game-start')); } catch (e) { res.push({ build: b, error: e.message }); } }
        lastAuto = { time: new Date().toISOString(), results: res };
      }
    }
    wasRunning = r;
  }
  if (!ctx.noTimers) {
    try { wasRunning = !!ctx.gameRunning(); } catch { wasRunning = null; }   // already running at tool start: cannot know when it started
    const t = setInterval(tick, 3000); if (t.unref) t.unref();
  }

  return {
    get(p, q) { if (p === '/api/savebackup/state') return state(q.get('build')); },
    post(p, body) {
      body = body || {};
      if (p === '/api/savebackup/config') {
        const c = readCfg();
        if (body.enabled !== undefined) c.enabled = !!body.enabled;
        if (body.keep !== undefined) { const k = +body.keep; if (!Number.isFinite(k) || k < 1 || k > 200) throw fail('keep must be 1 to 200'); c.keep = Math.round(k); }
        if (body.builds !== undefined) { if (!Array.isArray(body.builds)) throw fail('builds must be a list'); c.builds = body.builds.map(normBuild).filter((x, i, a) => a.indexOf(x) === i); }
        writeCfg(c);
        for (const b of ['32', '64']) prune(b);
        return state(body.build);
      }
      if (p === '/api/savebackup/now') return backup(body.build, 'manual');
      if (p === '/api/savebackup/restore') return restore(body.build, body.id);
      if (p === '/api/savebackup/delete') return remove(body.build, body.id);
    },
    internals: { backup, restore, list, tick, readCfg },
  };
};

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] !== '--backup') { console.error('usage: node server/ext/savebackup.js --backup [32|64|both]'); process.exit(2); }
  const root = path.resolve(__dirname, '..', '..');
  const game = process.env.DD_GAME || path.resolve(root, '..');
  const data = process.env.DD_DATA || path.join(root, 'data');
  const mod = module.exports({ game, data, gameRunning: () => false, noTimers: true });
  for (const b of a[1] === 'both' || !a[1] ? ['32', '64'] : [a[1]]) console.log(JSON.stringify(mod.internals.backup(b, 'auto')));
}
