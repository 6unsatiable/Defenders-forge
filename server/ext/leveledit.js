'use strict';
/*
 * Level editor (extension module, page: web/leveledit.html, docs/level-editor.md).
 *
 * A visual editor for generated maps (server/mapgen, docs/maps-schema.md). The page edits the level JSON; this module checks it with the
 * generator's own rules, builds the .upk (tools/mapgen-cli.js in a child process, output ONLY in data/maps-out, never in the game folder),
 * and installs / removes a built map in UDKGame\CookedPCConsole with the steps proven in research/newmaps/04 and 05:
 *   - the file must be in place BEFORE the game starts (a file added while it runs is not found), so install and remove refuse while it runs;
 *   - a file that already exists there and was not installed by this tool is never replaced (stock maps are safe);
 *   - a replaced file of ours is backed up first (data/leveledit/backups, newest 3 kept); a manifest (data/leveledit/installed.json) records
 *     every installed file with its checksum, and Remove only deletes what the manifest lists.
 * Runtime level scripts (ForgeMods\levels\<name>.json, "forge-level", MODDING.md) are stored, validated and copied to the game like wave scripts.
 *
 *   GET  /api/leveledit/state                 gameRunning, samples, library, builds, installed, skeletons, runtime scripts, limits
 *   GET  /api/leveledit/level?name=           one library level          GET /api/leveledit/sample?name=
 *   GET  /api/leveledit/meshes?skeleton=      props a level can place (kit pieces carried by the skeleton) + aliases + custom assets
 *   GET  /api/leveledit/runtime?name=
 *   POST /api/leveledit/check   {level}       authoritative generator checks (layout.normalize) + editor analysis, no writes
 *   POST /api/leveledit/import  {text}        parse pasted JSON, no writes
 *   POST /api/leveledit/save    {name, level, overwrite?}     POST /api/leveledit/delete {name}
 *   POST /api/leveledit/build   {level, stage?}               POST /api/leveledit/builds/delete {file}
 *   POST /api/leveledit/install {file}        POST /api/leveledit/uninstall {file, force?}
 *   POST /api/leveledit/runtime/validate {script} | save {script, overwrite?, deploy?} | delete {name, removeDeployed?} | deploy {name, builds?} | undeploy {name, builds?}
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const safe = require('../safe');
const core = require('../../web/leveledit-core.js');
const { normalize } = require('../mapgen/layout');

const MAX_BYTES = 2 << 20;
const BUILDS = ['32', '64'];
const MAGIC = Buffer.from([0xC1, 0x83, 0x2A, 0x9E]);   // UE3 package tag (little endian 0x9E2A83C1)
const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;
const STEM_RE = /^[A-Za-z0-9_]{1,60}$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const KEEP_BACKUPS = 3;
const fail = (m, extra) => Object.assign(new Error(m), extra);
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');

module.exports = function create(ctx) {
  const base = path.join(ctx.data, 'leveledit');
  const libDir = path.join(base, 'levels'), rtDir = path.join(base, 'runtime'), backDir = path.join(base, 'backups'), tmpDir = path.join(base, 'tmp');
  const manifestFile = path.join(base, 'installed.json');
  const outDir = path.join(ctx.data, 'maps-out');
  const cooked = path.join(ctx.game, 'UDKGame', 'CookedPCConsole');
  const winDir = b => path.join(ctx.game, 'Binaries', b === '64' ? 'Win64' : 'Win32');
  const forgeDir = b => path.join(winDir(b), 'ForgeMods');
  const levelsDir = b => path.join(forgeDir(b), 'levels');
  const skeletonDir = () => process.env.DD_SKELETON_DIR || cooked;
  const samplesDir = path.join(__dirname, '..', 'mapgen', 'samples');
  const toolRoot = path.join(__dirname, '..', '..');
  let building = false;
  const meshCache = new Map();

  const refuseIfRunning = what => { if (ctx.gameRunning()) throw fail(`Close Dungeon Defenders first (${what} must happen while the game is not running; a map file is only found when it exists at game start).`); };
  const checkName = n => { if (typeof n !== 'string' || !NAME_RE.test(n)) throw fail('Bad name (1-40 letters, digits, _ or -)'); if (RESERVED.test(n)) throw fail('That name is reserved by Windows'); return n; };
  const checkStem = n => { if (typeof n !== 'string' || !STEM_RE.test(n) || RESERVED.test(n)) throw fail('Bad map file name (letters, digits, _; up to 60)'); return n; };
  const within = (dir, f) => { const r = path.resolve(f); if (!r.startsWith(path.resolve(dir) + path.sep)) throw fail('Bad path'); return r; };
  const readJsonFile = (f, what) => {
    if (!fs.existsSync(f)) throw fail('No such ' + what);
    if (fs.statSync(f).size > MAX_BYTES) throw fail(what + ' file is too large');
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw fail(what + ' file is damaged: ' + e.message); }
  };
  const mapsFiles = () => (fs.existsSync(outDir) ? fs.readdirSync(outDir) : []);

  // ---------------------------------------------------------------- checks
  function checkLevel(level) {
    if (!level || typeof level !== 'object' || Array.isArray(level)) return { ok: false, errors: ['A level must be a JSON object'], warnings: [], generator: { errors: [], warnings: [] }, analysis: null };
    let g;
    try { g = normalize(JSON.parse(JSON.stringify(level))); } catch (e) { g = { errors: ['invalid level: ' + e.message], warnings: [] }; }
    const a = core.analyze(level);
    const uniq = l => { const seen = new Set(); return l.filter(m => { const k = m.replace(/\s+/g, ''); if (seen.has(k)) return false; seen.add(k); return true; }); };   // the two rule sets word some messages slightly differently
    const errors = uniq([...(g.errors || []), ...a.errors]), warnings = uniq([...(g.warnings || []), ...a.warnings]);
    const nav = a.info.paths.map(p => ({ spawn: p.spawn, ok: p.ok, units: p.length || 0 }));
    const lv = g.level;
    return {
      ok: !errors.length, errors, warnings, issues: a.issues,
      generator: { errors: g.errors || [], warnings: g.warnings || [], cells: lv ? lv.cells.size : 0, file: lv ? lv.file : null, spawnPoints: lv ? lv.spawnPts.length : 0 },
      stats: { cells: a.info.cells, spawns: a.info.spawns, islands: a.info.islands.length, bounds: a.info.bounds, budget: Math.round(a.info.budget * 100) / 100, nav },
      mapCommand: core.mapCommand(level), file: core.fileStem(level),
    };
  }

  // ---------------------------------------------------------------- library
  const libFile = n => within(libDir, path.join(libDir, checkName(n) + '.json'));
  function libList() {
    if (!fs.existsSync(libDir)) return [];
    return fs.readdirSync(libDir).filter(f => f.endsWith('.json')).sort().map(f => {
      const name = f.slice(0, -5), file = path.join(libDir, f), st = fs.statSync(file);
      let raw; try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { name, damaged: true }; }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { name, damaged: true };   // valid JSON that is not a level
      return { name, title: String(raw.name || name).slice(0, 60), cells: null, spawns: Array.isArray(raw.spawns) ? raw.spawns.length : 0, mtime: st.mtimeMs, final: raw.waves && typeof raw.waves === 'object' && raw.waves.final || null };
    });
  }
  function samples() {
    if (!fs.existsSync(samplesDir)) return [];
    return fs.readdirSync(samplesDir).filter(f => f.endsWith('.json')).sort().map(f => ({ name: f.slice(0, -5), level: JSON.parse(fs.readFileSync(path.join(samplesDir, f), 'utf8')) }));
  }

  // ---------------------------------------------------------------- builds
  function buildList() {
    return mapsFiles().filter(f => f.endsWith('.report.json')).sort().map(f => {
      const stem = f.slice(0, -'.report.json'.length), upk = path.join(outDir, stem + '.upk');
      let rep = {}, lvl = null;
      try { rep = JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8')) || {}; } catch { /* shown as damaged */ }
      if (typeof rep !== 'object' || Array.isArray(rep)) rep = {};
      try { lvl = JSON.parse(fs.readFileSync(path.join(outDir, stem + '.level.json'), 'utf8')); } catch { /* optional */ }
      const st = fs.existsSync(upk) ? fs.statSync(upk) : null;
      const v = rep.validation || null;
      return { file: stem, exists: !!st, bytes: st ? st.size : 0, mtime: st ? st.mtimeMs : 0, stage: rep.stage,
        validatorOk: v ? !!v.ok : null, validatorWarnings: v && v.warnings ? v.warnings.length : 0, nav: rep.nav || null, name: lvl && lvl.name || null,
        mapCommand: lvl ? core.mapCommand({ ...lvl, file: stem }) : `map ${stem} 0 as=CAMPFF` };
    });
  }
  function runBuild(level, stage) {
    return new Promise((resolve, reject) => {
      const stem = core.fileStem(level);
      fs.mkdirSync(tmpDir, { recursive: true }); fs.mkdirSync(outDir, { recursive: true });
      const lf = path.join(tmpDir, stem + '.json');
      safe.write(lf, JSON.stringify(level, null, 1));
      const args = [path.join(toolRoot, 'tools', 'mapgen-cli.js'), 'build', lf, '--out', outDir, '--skeleton-dir', skeletonDir()];
      if (stage !== undefined) args.push('--stage', String(stage));
      const env = { ...process.env, DD_GAME_DIR: ctx.game, DD_ASSETS_DIR: path.join(ctx.data, 'assets-projects') };   // projects of the Assets page (docs/custom-assets.md)
      const child = spawn(process.execPath, args, { env, windowsHide: true });
      let out = '', err = '', timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, 180000);
      child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
      child.on('error', e => { clearTimeout(timer); reject(fail('Could not start the generator: ' + e.message)); });
      child.on('close', code => {
        clearTimeout(timer);
        try { fs.unlinkSync(lf); } catch { /* ignore */ }
        if (timedOut) return reject(fail('The generator took longer than 3 minutes and was stopped'));
        const lines = (out + err).split(/\r?\n/).filter(l => l && !/^install \(test only/.test(l));   // the CLI's manual-install hint does not apply here
        if (code !== 0) return reject(fail(lines.filter(l => /error/i.test(l)).slice(0, 6).join('\n') || lines.slice(-6).join('\n') || `The generator failed (exit ${code})`, { log: lines }));
        safe.write(path.join(outDir, stem + '.level.json'), JSON.stringify(level, null, 1));
        resolve({ file: stem, log: lines });
      });
    });
  }

  // ---------------------------------------------------------------- install / uninstall
  const readManifest = () => { const m = safe.readJson(manifestFile, {}); const o = {}; if (m && typeof m === 'object' && !Array.isArray(m)) for (const k of Object.keys(m)) if (m[k] && typeof m[k] === 'object') o[k] = m[k]; return o; };
  const writeManifest = m => { fs.mkdirSync(base, { recursive: true }); safe.write(manifestFile, JSON.stringify(m, null, 1)); };
  function installedList() {
    const m = readManifest();
    return Object.keys(m).sort().map(stem => {
      const f = path.join(cooked, stem + '.upk'), here = fs.existsSync(f);
      return { file: stem, installedAt: m[stem].installedAt, present: here, modified: here ? md5(f) !== m[stem].md5 : false, name: m[stem].name || null, mapCommand: m[stem].mapCommand || `map ${stem} 0 as=CAMPFF` };
    });
  }
  function install(file) {
    refuseIfRunning('installing a map');
    const stem = checkStem(file);
    if (!fs.existsSync(cooked)) throw fail('The game folder has no UDKGame\\CookedPCConsole (is the tool inside the game folder?)');
    const src = within(outDir, path.join(outDir, stem + '.upk'));
    if (!fs.existsSync(src)) throw fail('Build the map first (no ' + stem + '.upk in data\\maps-out)');
    const head = Buffer.alloc(4), fd = fs.openSync(src, 'r'); try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
    if (!head.equals(MAGIC)) throw fail('The built file is not a Dungeon Defenders package');
    let rep = null; try { rep = JSON.parse(fs.readFileSync(path.join(outDir, stem + '.report.json'), 'utf8')); } catch { /* handled below */ }
    if (!rep || !rep.validation || rep.validation.ok !== true) throw fail('The build has no passing validator result; rebuild it first');
    if (rep.stage !== 4) throw fail('Only full builds (stage 4) can be installed; this one is a bisect stage build');
    const dst = within(cooked, path.join(cooked, stem + '.upk'));
    const m = readManifest();
    let backedUp = null;
    if (fs.existsSync(dst)) {
      if (!m[stem]) throw fail(`UDKGame\\CookedPCConsole\\${stem}.upk already exists and was not installed by this tool (a stock or foreign map). Nothing was changed; give your level another id or file name.`);
      fs.mkdirSync(backDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      backedUp = path.join(backDir, `${stem}-${stamp}.upk`);
      safe.copy(dst, backedUp);
      const mine = fs.readdirSync(backDir).filter(f => f.startsWith(stem + '-') && /^\d{14}\.upk$/.test(f.slice(stem.length + 1))).sort();
      for (const old of mine.slice(0, Math.max(0, mine.length - KEEP_BACKUPS))) try { fs.unlinkSync(path.join(backDir, old)); } catch { /* best effort */ }
    }
    safe.copy(src, dst);
    const sum = md5(dst);
    let lvl = null; try { lvl = JSON.parse(fs.readFileSync(path.join(outDir, stem + '.level.json'), 'utf8')); } catch { /* optional */ }
    const cmd = lvl ? core.mapCommand({ ...lvl, file: stem }) : `map ${stem} 0 as=CAMPFF`;
    m[stem] = { md5: sum, installedAt: new Date().toISOString(), name: lvl && lvl.name || null, mapCommand: cmd, bytes: fs.statSync(dst).size };
    writeManifest(m);
    return { installed: stem, path: dst, bytes: m[stem].bytes, backedUp, mapCommand: cmd,
      note: 'Start the game now (it only finds the file at start-up), open the console and type: ' + cmd };
  }
  function uninstall(file, force) {
    refuseIfRunning('removing a map');
    const stem = checkStem(file), m = readManifest();
    if (!m[stem]) throw fail(`${stem} was not installed by this tool; nothing removed`);
    const dst = within(cooked, path.join(cooked, stem + '.upk'));
    let removed = false, kept = null;
    if (fs.existsSync(dst)) {
      if (md5(dst) !== m[stem].md5 && !force) throw fail(`${stem}.upk was changed after the tool installed it; remove anyway with force`, { modified: true });
      if (md5(dst) !== m[stem].md5) { fs.mkdirSync(backDir, { recursive: true }); kept = path.join(backDir, `${stem}-removed-${Date.now()}.upk`); safe.copy(dst, kept); }
      fs.unlinkSync(dst); removed = true;
    }
    delete m[stem]; writeManifest(m);
    return { removed: stem, fileDeleted: removed, kept };
  }

  // ---------------------------------------------------------------- meshes (props)
  function meshes(skeleton) {
    const sk = skeleton && /^[A-Za-z0-9_]{1,60}$/.test(skeleton) ? skeleton : 'DD_Entryway_03';
    if (!meshCache.has(sk)) {
      const carried = { pieces: [], error: null };
      try {
        const mapgen = require('../mapgen/mapgen'), { Pkg } = require('../mapgen/pkgmodel');
        const { buf } = mapgen.loadSkeletonBuffer(sk, { skeletonDir: skeletonDir() });
        const pkg = new Pkg(buf);
        const kit = require('../../research/newmaps/kit.json');
        carried.pieces = kit.pieces.filter(p => pkg.findPath(p.path) > 0).map(p => ({ path: p.path, category: p.category, theme: p.theme, size: p.fullSize, collision: p.collision }));
      } catch (e) { carried.error = e.message; }
      if (carried.error) return finishMeshes(sk, carried);   // not cached: the skeleton may appear later
      meshCache.set(sk, carried);
    }
    return finishMeshes(sk, meshCache.get(sk));
  }
  function finishMeshes(sk, carried) {
    const out = { skeleton: sk, aliases: [{ path: 'cube', label: 'Collision cube (256 uu, scales)', size: [256, 256, 256], category: 'block', collision: 'convex' }], pieces: carried.pieces, custom: [], error: carried.error };
    // optional: meshes made by the Assets page (data/assets-index.json { meshes: [{ path, label, size? }] }) once it exists; read on every call
    try {
      const idx = JSON.parse(fs.readFileSync(path.join(ctx.data, 'assets-index.json'), 'utf8'));
      if (idx && Array.isArray(idx.meshes)) out.custom = idx.meshes.filter(m => m && typeof m.path === 'string' && /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){1,4}$/.test(m.path)).slice(0, 500).map(m => ({ path: m.path, label: String(m.label || m.path).slice(0, 80), size: Array.isArray(m.size) ? m.size : null, category: 'custom' }));
    } catch { /* no assets index */ }
    return out;
  }
  function skeletons() {
    const dirs = [process.env.DD_SKELETON_DIR, cooked].filter(Boolean);
    return core.SKELETONS.map(name => ({ name, available: dirs.some(d => ['.unpacked.upk', '.dec.upk', '.upk'].some(s => fs.existsSync(path.join(d, name + s)))) }));
  }

  // ---------------------------------------------------------------- runtime scripts
  const rtFile = n => within(rtDir, path.join(rtDir, checkName(n) + '.json'));
  const pickBuilds = l => [...new Set((Array.isArray(l) ? l : []).map(String).filter(b => BUILDS.includes(b)))];
  function rtDeployed(name) { const o = {}; for (const b of BUILDS) o[b] = fs.existsSync(path.join(levelsDir(b), name + '.json')); return o; }
  function rtList() {
    if (!fs.existsSync(rtDir)) return [];
    return fs.readdirSync(rtDir).filter(f => f.endsWith('.json')).sort().map(f => {
      const name = f.slice(0, -5);
      let raw; try { raw = JSON.parse(fs.readFileSync(path.join(rtDir, f), 'utf8')); } catch { return { name, damaged: true, deployed: rtDeployed(name) }; }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { name, damaged: true, deployed: rtDeployed(name) };
      return { name, title: String(raw.title || name).slice(0, 80), map: raw.map && typeof raw.map === 'object' && (raw.map.file || raw.map.tag) || '', spawn: Array.isArray(raw.spawn) ? raw.spawn.length : 0, remove: Array.isArray(raw.remove) ? raw.remove.length : 0, deployed: rtDeployed(name) };
    });
  }
  function rtBackup(file, name) {
    if (!fs.existsSync(file)) return;
    const dir = path.join(backDir, 'runtime'); fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    let dst = path.join(dir, `${name}-${stamp}.json`), n = 1;
    while (fs.existsSync(dst)) dst = path.join(dir, `${name}-${stamp}-${n++}.json`);
    safe.copy(file, dst);
  }
  const rtBody = s => JSON.stringify(s, null, 1) + '\n';
  function rtDeploy(name, script, builds) {
    const done = [], skipped = [];
    for (const b of builds) {
      if (!fs.existsSync(forgeDir(b))) { skipped.push(b); continue; }
      const dir = levelsDir(b); fs.mkdirSync(dir, { recursive: true });
      const dst = path.join(dir, name + '.json');
      if (fs.existsSync(dst) && fs.readFileSync(dst, 'utf8') !== rtBody(script)) rtBackup(dst, name);
      safe.write(dst, rtBody(script)); done.push(b);
    }
    return { done, skipped };
  }

  return {
    async get(p, q) {
      if (!p.startsWith('/api/leveledit/')) return undefined;
      if (p === '/api/leveledit/state') {
        return { gameRunning: ctx.gameRunning(), samples: samples(), library: libList(), builds: buildList(), installed: installedList(), skeletons: skeletons(),
          runtime: rtList(), cookedExists: fs.existsSync(cooked), mapsOut: outDir, waveVars: core.WAVE_VARS, materials: core.MATERIALS, lighting: core.LIGHTING,
          limits: { maxCells: core.MAX_CELLS, budgetCells: core.BUDGET_CELLS, footprint: core.MAX_FOOTPRINT }, builders: BUILDS.filter(b => fs.existsSync(forgeDir(b))) };
      }
      if (p === '/api/leveledit/level') return { level: readJsonFile(libFile(q.get('name')), 'level') };
      if (p === '/api/leveledit/sample') { const s = samples().find(x => x.name === q.get('name')); if (!s) throw fail('No such sample'); return { level: s.level }; }
      if (p === '/api/leveledit/meshes') return meshes(q.get('skeleton'));
      if (p === '/api/leveledit/runtime') return { script: readJsonFile(rtFile(q.get('name')), 'script'), deployed: rtDeployed(q.get('name')) };
      throw fail('Unknown level editor route');
    },
    async post(p, b) {
      if (!p.startsWith('/api/leveledit/')) return undefined;
      b = b || {};
      if (p === '/api/leveledit/check') return checkLevel(b.level);
      if (p === '/api/leveledit/import') {
        if (typeof b.text !== 'string' || b.text.length > MAX_BYTES) throw fail('Paste the level JSON text (up to 2 MB)');
        let level; try { level = JSON.parse(b.text); } catch (e) { throw fail('Not valid JSON: ' + e.message); }
        return { level, check: checkLevel(level) };
      }
      if (p === '/api/leveledit/save') {
        const f = libFile(b.name);
        if (!b.level || typeof b.level !== 'object' || Array.isArray(b.level)) throw fail('No level to save');
        if (fs.existsSync(f) && b.overwrite !== true) throw fail('A level with that name exists', { exists: true });
        const text = JSON.stringify(b.level, null, 1) + '\n';
        if (text.length > MAX_BYTES) throw fail('Level is too large');
        fs.mkdirSync(libDir, { recursive: true });
        if (fs.existsSync(f)) { const dir = path.join(backDir, 'levels'); fs.mkdirSync(dir, { recursive: true }); safe.copy(f, path.join(dir, `${b.name}-${Date.now()}.json`)); }
        safe.write(f, text);
        return { saved: b.name, library: libList() };
      }
      if (p === '/api/leveledit/delete') {
        const f = libFile(b.name);
        if (!fs.existsSync(f)) throw fail('No such level');
        const dir = path.join(backDir, 'levels'); fs.mkdirSync(dir, { recursive: true });
        safe.copy(f, path.join(dir, `${b.name}-deleted-${Date.now()}.json`)); fs.unlinkSync(f);
        return { deleted: b.name, library: libList() };
      }
      if (p === '/api/leveledit/build') {
        const c = checkLevel(b.level);
        if (!c.ok) throw fail('Fix the problems first:\n' + c.errors.slice(0, 8).join('\n'), { errors: c.errors });
        if (b.stage !== undefined && !(Number.isInteger(b.stage) && b.stage >= 0 && b.stage <= 4)) throw fail('stage must be 0-4');
        if (building) throw fail('A build is already running');
        building = true;
        const t0 = Date.now();
        try {
          const r = await runBuild(b.level, b.stage);
          const list = buildList(), mine = list.find(x => x.file === r.file);
          return { built: r.file, seconds: Math.round((Date.now() - t0) / 100) / 10, log: r.log, build: mine, builds: list, mapCommand: mine ? mine.mapCommand : c.mapCommand, outDir };
        } finally { building = false; }
      }
      if (p === '/api/leveledit/builds/delete') {
        const stem = checkStem(b.file); let n = 0;
        for (const f of mapsFiles()) if (f === stem + '.upk' || f === stem + '.report.json' || f === stem + '.level.json') { fs.unlinkSync(path.join(outDir, f)); n++; }
        return { deleted: stem, files: n, builds: buildList() };
      }
      if (p === '/api/leveledit/install') return Object.assign(install(b.file), { installed_list: installedList() });
      if (p === '/api/leveledit/uninstall') return Object.assign(uninstall(b.file, b.force === true), { installed_list: installedList() });
      if (p === '/api/leveledit/runtime/validate') { const r = core.normalizeRuntime(b.script); return { script: r.script, errors: r.errors, warnings: r.warnings, stats: r.stats }; }
      if (p === '/api/leveledit/runtime/save') {
        const r = core.normalizeRuntime(b.script);
        if (r.errors.length) throw fail('Fix the problems first:\n' + r.errors.slice(0, 8).join('\n'), { errors: r.errors });
        const f = rtFile(r.script.name);
        if (fs.existsSync(f) && b.overwrite !== true) throw fail('A script with that name exists', { exists: true });
        if (b.deploy) refuseIfRunning('copying a level script to the game');
        fs.mkdirSync(rtDir, { recursive: true }); rtBackup(f, r.script.name); safe.write(f, rtBody(r.script));
        const dep = b.deploy ? rtDeploy(r.script.name, r.script, pickBuilds(b.builds || ['32', '64'])) : null;
        return { saved: r.script.name, warnings: r.warnings, deployed: dep, runtime: rtList() };
      }
      if (p === '/api/leveledit/runtime/delete') {
        const f = rtFile(b.name);
        if (b.removeDeployed) refuseIfRunning('removing a level script from the game');
        if (!fs.existsSync(f)) throw fail('No such script');
        rtBackup(f, b.name); fs.unlinkSync(f);
        const removed = [];
        if (b.removeDeployed) for (const x of BUILDS) { const d = path.join(levelsDir(x), b.name + '.json'); if (fs.existsSync(d)) { rtBackup(d, b.name); fs.unlinkSync(d); removed.push(x); } }
        return { deleted: b.name, removed, runtime: rtList() };
      }
      if (p === '/api/leveledit/runtime/deploy') {
        refuseIfRunning('copying a level script to the game');
        const r = core.normalizeRuntime(readJsonFile(rtFile(b.name), 'script'));
        if (r.errors.length) throw fail('The saved script has problems: ' + r.errors.slice(0, 4).join('; '));
        return { deployed: rtDeploy(b.name, r.script, pickBuilds(b.builds || ['32', '64'])), runtime: rtList() };
      }
      if (p === '/api/leveledit/runtime/undeploy') {
        refuseIfRunning('removing a level script from the game');
        checkName(b.name); const removed = [];
        for (const x of pickBuilds(b.builds || ['32', '64'])) { const d = path.join(levelsDir(x), b.name + '.json'); if (fs.existsSync(d)) { rtBackup(d, b.name); fs.unlinkSync(d); removed.push(x); } }
        return { removed, runtime: rtList() };
      }
      throw fail('Unknown level editor route');
    },
  };
};
