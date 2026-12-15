'use strict';
/*
 * Wave editor and mission builder (extension module, page: web/wavedit.html).
 *
 *  - Wave scripts: JSON files (format "forge-waves", see "Wave scripts" in MODDING.md and web/wavedit-core.js). The editor keeps its
 *    library in data/wavedit/scripts/<name>.json and can copy a script to <game>/Binaries/Win32|Win64/ForgeMods/waves/<name>.json,
 *    the place the in-game runner reads. An existing deployed file is backed up (data/wavedit/backups/<build>/) before it is replaced.
 *  - Missions: the page uses the normal /api/missions/* routes (server/missions.js) to add or update the mission.
 *  - Other languages: server.js patches only Startup_<DD_LANG>.upk. This extension patches the other Startup_*.upk files with the same
 *    custom missions (server/missions.js languages()) when you press Apply (setting "syncLanguages") and puts them back on Restore.
 *
 *   GET  /api/wavedit/state                 config, settings spec, builds, library, enemies, limits, languages
 *   GET  /api/wavedit/script?name=          one library script
 *   POST /api/wavedit/validate  {script}    canonical script + errors + warnings + per-wave stats (no writes)
 *   POST /api/wavedit/import    {text}      parse pasted JSON (no writes)
 *   POST /api/wavedit/save      {script, overwrite?, deploy?, builds?}
 *   POST /api/wavedit/delete    {name, removeDeployed?}   (a copy goes to data/wavedit/backups/library)
 *   POST /api/wavedit/deploy    {name, builds?}   POST /api/wavedit/undeploy {name, builds?}
 *   POST /api/wavedit/config    {config}          POST /api/wavedit/config/reset
 *   GET  /api/wavedit/langs                       POST /api/wavedit/langs/apply|restore {languages?}   POST /api/wavedit/langs/verify
 * Every route that writes refuses while Dungeon Defenders is running.
 */
const fs = require('fs');
const path = require('path');
const safe = require('../safe');
const core = require('../../web/wavedit-core.js');
const missionsLib = require('../missions');

const MAX_BYTES = 1 << 20;
const BUILDS = ['32', '64'];
const fail = (m, extra) => Object.assign(new Error(m), extra);

// One entry per option: the page builds the Settings form from this, so labels, help, ranges and defaults live in one place.
const CONFIG_SPEC = [
  { key: 'deployOnSave', type: 'bool', def: true, label: 'Copy to the game when saving', help: 'On: "Save" also writes the script into the ForgeMods\\waves folder of the builds below. Off: it only goes into the editor library until you press Deploy.' },
  { key: 'deployBuilds', type: 'builds', def: ['32', '64'], label: 'Game builds to deploy to', help: 'Builds whose ForgeMods folder gets the script. A build without a ForgeMods folder is skipped.' },
  { key: 'keepBackups', type: 'int', def: 10, min: 1, max: 100, label: 'Backups to keep per script', help: 'An old version is copied to data\\wavedit\\backups before it is replaced. Older copies beyond this number are deleted.' },
  { key: 'syncLanguages', type: 'bool', def: true, label: 'Patch other languages on Apply', help: 'When you press "Apply to game", also write the custom missions into the other Startup_<LANG>.upk files so every game language shows them. Restore always puts every language back.' },
  { key: 'languages', type: 'langs', def: [], label: 'Languages to patch', help: 'None ticked means all other languages that are installed.' },
];
const configDefaults = () => Object.fromEntries(CONFIG_SPEC.map(s => [s.key, JSON.parse(JSON.stringify(s.def))]));

module.exports = function create(ctx) {
  const base = path.join(ctx.data, 'wavedit');
  const libDir = path.join(base, 'scripts');
  const backDir = path.join(base, 'backups');
  const cfgFile = path.join(base, 'config.json');
  const winDir = b => path.join(ctx.game, 'Binaries', b === '64' ? 'Win64' : 'Win32');
  const forgeDir = b => path.join(winDir(b), 'ForgeMods');
  const wavesDir = b => path.join(forgeDir(b), 'waves');
  const cooked = path.join(ctx.game, 'UDKGame', 'CookedPCConsole');
  const mainLang = process.env.DD_LANG || 'INT';
  const langs = () => missionsLib.languages({ cooked, data: ctx.data, main: mainLang, gameRunning: ctx.gameRunning });
  let lastSync = null;

  const refuseIfRunning = () => { if (ctx.gameRunning()) throw fail('Close Dungeon Defenders first.'); };
  const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/; // Windows device names: a file with one of these names cannot be created
  const checkName = n => { if (typeof n !== 'string' || !core.NAME_RE.test(n)) throw fail('Bad script name'); if (RESERVED.test(n)) throw fail('That name is reserved by Windows; pick another'); return n; };
  const langPick = l => { if (l === undefined) return undefined; if (!Array.isArray(l) || !l.every(x => typeof x === 'string' && /^[A-Z]{3}$/.test(x))) throw fail('Languages must be three-letter codes such as DEU'); return l; };
  const buildsArg = l => { if (l === undefined) return undefined; if (!Array.isArray(l) || !l.every(x => BUILDS.includes(String(x)))) throw fail('Builds must be a list of 32 and/or 64'); return pickBuilds(l); };
  const inside = (dir, file) => { const r = path.resolve(file); if (!r.startsWith(path.resolve(dir) + path.sep)) throw fail('Bad path'); return r; };
  const pickBuilds = list => {
    const out = (Array.isArray(list) ? list : []).map(String).filter(b => BUILDS.includes(b));
    return [...new Set(out)];
  };

  // ---- config ----
  function cleanConfig(raw, strict) {
    const out = configDefaults(), errors = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { config: out, errors: strict ? ['Bad settings'] : [] };
    for (const s of CONFIG_SPEC) {
      const v = raw[s.key];
      if (v === undefined) continue;
      if (s.type === 'bool') { if (typeof v === 'boolean') out[s.key] = v; else errors.push(`${s.label}: must be on or off`); }
      else if (s.type === 'int') {
        if (Number.isInteger(v) && v >= s.min && v <= s.max) out[s.key] = v; else errors.push(`${s.label}: whole number from ${s.min} to ${s.max}`);
      } else if (s.type === 'builds') {
        if (Array.isArray(v) && v.every(b => BUILDS.includes(String(b)))) out[s.key] = pickBuilds(v); else errors.push(`${s.label}: only 32 and 64 are allowed`);
      } else if (s.type === 'langs') {
        if (Array.isArray(v) && v.every(l => typeof l === 'string' && /^[A-Z]{3}$/.test(l))) out[s.key] = [...new Set(v)].sort(); else errors.push(`${s.label}: three-letter language codes`);
      }
    }
    return { config: out, errors };
  }
  function readConfig() {
    let raw = {};
    if (fs.existsSync(cfgFile)) {
      try { raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); }
      catch { try { fs.renameSync(cfgFile, cfgFile + '.damaged-' + Date.now()); } catch { /* keep going with defaults */ } } // moved aside once, not copied on every read
    }
    return cleanConfig(raw, false).config;
  }
  function writeConfig(c) { fs.mkdirSync(base, { recursive: true }); safe.write(cfgFile, JSON.stringify(c, null, 1)); }

  // ---- library ----
  const scriptFile = n => inside(libDir, path.join(libDir, checkName(n) + '.json'));
  function readScript(n) {
    const f = scriptFile(n);
    if (!fs.existsSync(f)) throw fail('No such script');
    const st = fs.statSync(f);
    if (st.size > MAX_BYTES) throw fail('Script file is too large');
    let raw; try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw fail('Script file is damaged: ' + e.message); }
    return raw;
  }
  function backup(file, where, name) {
    if (!fs.existsSync(file)) return;
    const dir = path.join(backDir, where);
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    let dst = path.join(dir, `${name}-${stamp}.json`), n = 1;
    while (fs.existsSync(dst)) dst = path.join(dir, `${name}-${stamp}-${n++}.json`);
    safe.copy(file, dst);
    const keep = readConfig().keepBackups;
    const mine = fs.readdirSync(dir).filter(f => f.startsWith(name + '-') && f.endsWith('.json') && /^\d{14}(-\d+)?\.json$/.test(f.slice(name.length + 1))).sort();
    for (const old of mine.slice(0, Math.max(0, mine.length - keep))) try { fs.unlinkSync(path.join(dir, old)); } catch { /* best effort */ }
  }
  const body = script => JSON.stringify(script, null, 1) + '\n';
  function deployed(name) {
    const out = {};
    for (const b of BUILDS) out[b] = fs.existsSync(path.join(wavesDir(b), name + '.json'));
    return out;
  }
  function list() {
    let names = [];
    try { names = fs.readdirSync(libDir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(n => core.NAME_RE.test(n)).sort(); } catch { /* none yet */ }
    return names.map(name => {
      const f = path.join(libDir, name + '.json');
      let raw = {}; try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return { name, damaged: true, deployed: deployed(name) }; }
      return { name, title: String(raw.title || name).slice(0, 80), waves: Array.isArray(raw.waves) ? raw.waves.length : 0, map: raw.map && raw.map.file || '', tag: raw.map && raw.map.tag || '',
        mtime: fs.statSync(f).mtimeMs, deployed: deployed(name) };
    });
  }
  function deploy(name, builds) {
    const script = core.normalize(readScript(name));
    if (script.errors.length) throw fail('The script has errors: ' + script.errors[0], { issues: script.errors });
    const done = [], skipped = [];
    for (const b of builds) {
      if (!fs.existsSync(forgeDir(b))) { skipped.push({ build: b, why: 'no ForgeMods folder' }); continue; }
      const dst = inside(wavesDir(b), path.join(wavesDir(b), name + '.json'));
      fs.mkdirSync(wavesDir(b), { recursive: true });
      const txt = body(script.script);
      if (fs.existsSync(dst) && fs.readFileSync(dst, 'utf8') === txt) { done.push({ build: b, unchanged: true }); continue; }
      backup(dst, b, name);
      safe.write(dst, txt);
      done.push({ build: b });
    }
    return { done, skipped };
  }

  function state() {
    return {
      gameRunning: ctx.gameRunning(), config: readConfig(), configSpec: CONFIG_SPEC, defaults: configDefaults(),
      builds: BUILDS.map(b => ({ id: b, forgeMods: fs.existsSync(forgeDir(b)), dir: wavesDir(b) })),
      library: list(), enemies: core.ENEMIES, curves: core.CURVES, curveTypes: core.CURVE_TYPES, limits: core.LIMITS,
      mainLang, languages: langs().status(), lastSync,
    };
  }

  // ---- other languages: run alongside the main Apply / Restore (server.js does the main language) ----
  function syncOnInstall() {
    const cfg = readConfig();
    if (!cfg.syncLanguages || ctx.gameRunning()) return;
    try { lastSync = { ok: true, time: Date.now(), result: langs().apply(cfg.languages.length ? cfg.languages : undefined) }; }
    catch (e) { lastSync = { ok: false, time: Date.now(), error: e.message, issues: e.issues }; console.error('other languages: ' + e.message); }
  }
  function syncOnRestore() {
    if (ctx.gameRunning()) return;
    try { lastSync = { ok: true, time: Date.now(), result: langs().restore() }; }
    catch (e) { lastSync = { ok: false, time: Date.now(), error: e.message }; console.error('other languages: ' + e.message); }
  }

  return {
    get(p, q) {
      if (p === '/api/wavedit/state') return state();
      if (p === '/api/wavedit/script') return { script: readScript(q.get('name')), deployed: deployed(q.get('name')) };
      if (p === '/api/wavedit/langs') return { mainLang, languages: langs().status(), lastSync };
    },
    post(p, b) {
      b = b || {};
      if (p === '/api/install') { syncOnInstall(); return undefined; }
      if (p === '/api/restore') { syncOnRestore(); return undefined; }
      if (!p.startsWith('/api/wavedit/')) return undefined;
      if (p === '/api/wavedit/validate') { const r = core.normalize(b.script); return { script: r.script, errors: r.errors, warnings: r.warnings, stats: r.stats }; }
      if (p === '/api/wavedit/import') {
        if (typeof b.text !== 'string' || b.text.length > MAX_BYTES) throw fail('Nothing to import, or it is too large');
        let raw; try { raw = JSON.parse(b.text.replace(/^\uFEFF/, '')); } catch (e) { throw fail('Not valid JSON: ' + e.message); }
        const r = core.normalize(raw);
        return { script: r.script, errors: r.errors, warnings: r.warnings, stats: r.stats };
      }
      if (p === '/api/wavedit/langs/verify') return { languages: langs().verify() };
      refuseIfRunning();
      if (p === '/api/wavedit/save') {
        const r = core.normalize(b.script);
        if (r.errors.length) throw fail(r.errors[0] + (r.errors.length > 1 ? ` (+${r.errors.length - 1} more)` : ''), { issues: r.errors });
        checkName(r.script.name);
        if (b.deploy !== undefined && typeof b.deploy !== 'boolean') throw fail('deploy must be true or false');
        const builds = buildsArg(b.builds);
        const f = scriptFile(r.script.name);
        const exists = fs.existsSync(f);
        if (exists && b.overwrite !== true) throw fail(`A script called ${r.script.name} already exists`, { exists: true });
        fs.mkdirSync(libDir, { recursive: true });
        if (exists) backup(f, 'library', r.script.name);
        safe.write(f, body(r.script));
        const cfg = readConfig();
        const wantDeploy = b.deploy === undefined ? cfg.deployOnSave : b.deploy === true;
        const out = { saved: r.script.name, warnings: r.warnings, stats: r.stats };
        if (wantDeploy) Object.assign(out, deploy(r.script.name, builds || cfg.deployBuilds));
        return out;
      }
      if (p === '/api/wavedit/delete') {
        const f = scriptFile(b.name);
        if (!fs.existsSync(f)) throw fail('No such script');
        backup(f, 'library', b.name);
        fs.unlinkSync(f);
        const removed = [];
        if (b.removeDeployed === true) for (const bl of BUILDS) {
          const d = path.join(wavesDir(bl), b.name + '.json');
          if (fs.existsSync(d)) { backup(d, bl, b.name); fs.unlinkSync(d); removed.push(bl); }
        }
        return { deleted: b.name, removed };
      }
      if (p === '/api/wavedit/deploy') return deploy(checkName(b.name), buildsArg(b.builds) || readConfig().deployBuilds);
      if (p === '/api/wavedit/undeploy') {
        checkName(b.name);
        const removed = [];
        for (const bl of (buildsArg(b.builds) || BUILDS)) {
          const d = inside(wavesDir(bl), path.join(wavesDir(bl), b.name + '.json'));
          if (fs.existsSync(d)) { backup(d, bl, b.name); fs.unlinkSync(d); removed.push(bl); }
        }
        return { removed };
      }
      if (p === '/api/wavedit/config') {
        const { config, errors } = cleanConfig(b.config, true);
        if (errors.length) throw fail(errors[0], { issues: errors });
        writeConfig(config);
        return { config };
      }
      if (p === '/api/wavedit/config/reset') { const c = configDefaults(); writeConfig(c); return { config: c }; }
      if (p === '/api/wavedit/langs/apply' || p === '/api/wavedit/langs/restore') {
        const pick = langPick(b.languages);
        const apply = p.endsWith('apply');
        const result = apply ? langs().apply(pick) : langs().restore(pick);
        lastSync = { ok: true, time: Date.now(), result };
        return { result, languages: langs().status() };
      }
      return undefined;
    },
  };
};
module.exports.CONFIG_SPEC = CONFIG_SPEC;
