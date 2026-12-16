'use strict';
// Mods manager: Lua mods for the Forge loader (Binaries/Win32/ForgeMods, or Win64 for the 64-bit game).
// One manager per build: createMods(GAME, gameRunning, '32' | '64'). Everything here is confined to that build's
// ForgeMods folder (plus a read-only look at the dinput8.dll beside the exe).
// The loader hot-reloads on file changes, so nothing here has to talk to the game.
const fs = require('fs');
const path = require('path');
const safe = require('./safe');

const MAX_SOURCE = 200 * 1024;      // install and save limit
const MAX_VIEW = 1024 * 1024;       // largest file the editor will open
const MAX_INI = 1024 * 1024;
const NAME_RE = /^[A-Za-z0-9_-]{1,100}$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i; // Windows device names
const FORGE_SETTINGS = { SkipLauncher: 1, SkipIntro: 1, Bridge: 0 }; // defaults the loader uses

function fail(message, extra) { return Object.assign(new Error(message), extra); }

// ---- forge.ini (GetPrivateProfileInt rules: case-insensitive, first key wins) ----

// Lines with their own line ending, so everything we do not touch stays byte for byte.
function splitLines(text) {
  const parts = text.split(/(\r\n|\n|\r)/), out = [];
  for (let i = 0; i < parts.length; i += 2) out.push({ t: parts[i], e: parts[i + 1] || '' });
  if (out.length && out[out.length - 1].t === '' && out[out.length - 1].e === '') out.pop();
  return out;
}
const joinLines = lines => lines.map(l => l.t + l.e).join('');
const header = t => { const m = /^\s*\[([^\]]*)\]/.exec(t); return m ? m[1].trim().toLowerCase() : null; };
const keyOf = t => { const m = /^\s*([^=;#\[\s][^=]*?)\s*=/.exec(t); return m ? m[1].toLowerCase() : null; };

function sectionRange(lines, section) {
  const want = section.toLowerCase();
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const h = header(lines[i].t);
    if (h === null) continue;
    if (start >= 0) return [start, i];
    if (h === want) start = i;
  }
  return start >= 0 ? [start, lines.length] : null;
}

function iniGet(text, section, key) {
  const lines = splitLines(text), r = sectionRange(lines, section);
  if (!r) return undefined;
  for (let i = r[0] + 1; i < r[1]; i++) if (keyOf(lines[i].t) === key.toLowerCase()) {
    const v = lines[i].t.slice(lines[i].t.indexOf('=') + 1).trim();
    return parseInt(v, 10) || 0;
  }
  return undefined;
}

function iniSet(text, section, key, value) {
  const lines = splitLines(text);
  const eol = (/\r\n|\n|\r/.exec(text) || ['\r\n'])[0];
  const r = sectionRange(lines, section);
  const k = key.toLowerCase();
  if (r) {
    let hit = false, lastKey = r[0];
    for (let i = r[0] + 1; i < r[1]; i++) {
      const kk = keyOf(lines[i].t);
      if (kk === null) continue;
      lastKey = i;
      if (kk === k) { lines[i].t = lines[i].t.replace(/^(\s*[^=]*=\s*).*$/, (_, a) => a + value); hit = true; }
    }
    if (!hit) {
      if (!lines[lastKey].e) lines[lastKey].e = eol;
      lines.splice(lastKey + 1, 0, { t: `${key}=${value}`, e: lines[lastKey].e || eol });
    }
  } else {
    if (lines.length && !lines[lines.length - 1].e) lines[lines.length - 1].e = eol;
    if (lines.length && lines[lines.length - 1].t.trim() !== '') lines.push({ t: '', e: eol });
    lines.push({ t: `[${section}]`, e: eol }, { t: `${key}=${value}`, e: eol });
  }
  return joinLines(lines);
}

// ---- Lua source helpers ----

// Comments and string literals removed, so a mention in a comment or a message does not count.
function stripLua(src) {
  return src.replace(/--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|\[(=*)\[[\s\S]*?\]\2\]|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, ' ');
}
const RISKY = [
  [/(?<![\w.:])io\s*[.:\[]/, 'io (reads or writes files)'],
  [/(?<![\w.:])os\s*\.\s*(execute|remove|rename|exit|getenv|tmpname|setlocale)\b/, 'os.execute and friends (runs programs, touches files)'],
  [/(?<![\w.:])(loadfile|dofile)\b/, 'loadfile / dofile (loads other code)'],
  [/(?<![\w.:])require\b/, 'require (loads other code)'],
  [/(?<![\w.:])package\b/, 'package'],
  [/(?<![\w.:])debug\s*[.:\[]/, 'debug library'],
  [/(?<![\w.:])(load|loadstring)\s*\(/, 'load( (runs code from text)'],
];
function risky(src) {
  const clean = stripLua(src);
  return RISKY.filter(([re]) => re.test(clean)).map(([, label]) => label);
}
function description(src) {
  for (const line of src.slice(0, 4096).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (!t.startsWith('--')) return '';
    const d = t.replace(/^--+(\[=*\[)?/, '').replace(/\]=*\]\s*$/, '').trim();
    if (d) return d;
  }
  return '';
}
// A mod needs forge.ini [Forge] Structs=1 when it calls the struct/list API (obj:array, obj:struct, st:array, st:struct, forge.callx)
// or declares it in a header comment: "-- Needs: Structs" (any case, anywhere in the file).
const needsStructs = src => /^[ \t]*--+[ \t]*needs:[^\r\n]*\bstructs?\b/im.test(src) || /\bforge\s*\.\s*callx\s*\(/.test(stripLua(src)) || /[:.]\s*(array|struct)\s*\(/.test(stripLua(src));
const countHooks = src => (stripLua(src).match(/\bforge\s*\.\s*(hook|after)\s*\(/g) || []).length;

// ---- the manager ----

const BUILDS = { '32': 'Win32', '64': 'Win64' };

/**
 * Mods manager for one build: lists, installs, enables, removes Lua mods and edits forge.ini, all confined to that build's ForgeMods folder.
 * Errors thrown carry a plain-language message (and sometimes fields such as 'risky'). The game must be closed for changes.
 * @param {string} GAME game folder @param {() => boolean} gameRunning @param {'32'|'64'} [build]
 */
module.exports = function createMods(GAME, gameRunning, build = '32') {
  build = String(build);
  if (!Object.hasOwn(BUILDS, build)) throw fail('Unknown build; use 32 or 64.');
  const WIN32 = path.join(GAME, 'Binaries', BUILDS[build]); // (variable name kept from the 32-bit only version)
  const FORGE = path.join(WIN32, 'ForgeMods');
  const MODS = path.join(FORGE, 'mods');
  const REMOVED = path.join(FORGE, 'mods-removed');
  const INI = path.join(FORGE, 'forge.ini');
  const LOG = path.join(FORGE, 'forge.log');
  const LOADER = path.join(WIN32, 'dinput8.dll');

  // every path we touch goes through here
  const inside = (dir, file) => { const r = path.relative(dir, path.resolve(file)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  function cleanName(raw) {
    if (typeof raw !== 'string') throw fail('Give the mod a name.');
    const name = raw.replace(/\.lua$/i, '');
    if (!NAME_RE.test(name) || RESERVED.test(name)) throw fail('A mod name may only use letters, digits, - and _ (up to 100), and not be a Windows device name.');
    return name;
  }
  function modFile(name) {
    const f = path.join(MODS, name + '.lua');
    if (!inside(MODS, f)) throw fail('Bad mod name.');
    return f;
  }
  const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };
  function plainFile(f) { // refuse links so a mod name can never lead out of the folder
    const st = fs.lstatSync(f);
    if (!st.isFile()) throw fail('Not a regular file.');
    return st;
  }
  // a game that has the file open can make the rename fail for a moment
  function write(file, data) {
    for (let i = 0; ; i++) {
      try { return safe.write(file, data); }
      catch (e) {
        if (i >= 4 || !/EPERM|EBUSY|EACCES/.test(e.code || '')) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
      }
    }
  }
  function stamp() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }
  function moveAway(file, name, tag = '') {
    fs.mkdirSync(REMOVED, { recursive: true });
    let to, n = 0;
    do { to = path.join(REMOVED, `${name}.${stamp()}${tag}${n ? '-' + n : ''}.lua`); n++; } while (exists(to));
    if (!inside(REMOVED, to)) throw fail('Bad mod name.');
    fs.renameSync(file, to);
    return path.basename(to);
  }

  const readIni = () => {
    if (!exists(INI)) return '';
    const st = fs.statSync(INI);
    if (st.size > MAX_INI) throw fail('forge.ini is unexpectedly large; not touching it.');
    const b = fs.readFileSync(INI);
    if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) throw fail('forge.ini is saved as UTF-16; edit it by hand (the tool only edits plain text files safely).');
    return b.toString('latin1'); // byte-preserving
  };
  const writeIni = text => { fs.mkdirSync(FORGE, { recursive: true }); write(INI, Buffer.from(text, 'latin1')); };

  // Installing a mod that uses the struct/list API switches [Forge] Structs=1 on (byte-preserving; never creates forge.ini, never turns it off).
  function ensureStructs(src) {
    if (!needsStructs(src)) return 'not needed';
    try {
      if (!exists(INI)) return 'no forge.ini yet: set Structs=1 under [Forge] after the game has started once';
      const ini = readIni();
      if (iniGet(ini, 'Forge', 'Structs') === 1) return 'already on';
      writeIni(iniSet(ini, 'Forge', 'Structs', 1));
      return 'switched on';
    } catch (e) { return 'could not edit forge.ini (' + e.message + '): set Structs=1 under [Forge] by hand'; }
  }

  // ---- log ----
  let logCache = { key: '', lines: [] };
  function logLines() {
    if (!exists(LOG)) return { lines: [], mtime: 0 };
    const st = fs.statSync(LOG), key = st.mtimeMs + ':' + st.size;
    if (logCache.key === key) return { lines: logCache.lines, mtime: st.mtimeMs };
    const want = Math.min(st.size, 8 * 1024 * 1024), buf = Buffer.alloc(want), fd = fs.openSync(LOG, 'r');
    try { fs.readSync(fd, buf, 0, want, st.size - want); } finally { fs.closeSync(fd); }
    let lines = buf.toString('utf8').split(/\r?\n/);
    if (want < st.size) lines.shift(); // first line is probably cut
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    logCache = { key, lines };
    return { lines, mtime: st.mtimeMs };
  }
  const LINE = /^\[(\d\d:\d\d:\d\d)\] (.*)$/;
  function parseLog() {
    const { lines, mtime } = logLines();
    const mods = new Map(), out = { mods, mtime, lastStart: null, summary: null };
    for (const raw of lines) {
      const m = LINE.exec(raw);
      if (!m) continue;
      const [, time, text] = m;
      let x;
      if (/^Forge loader started/.test(text)) out.lastStart = { time, text };
      else if ((x = /^Mods: (\d+) loaded, (\d+) hook\(s\), (\d+) command\(s\), (\d+) per-frame/.exec(text)))
        out.summary = { time, loaded: +x[1], hooks: +x[2], commands: +x[3], perFrame: +x[4] };
      else if ((x = /^Mod (.+?) (loaded|is switched off|failed to load: ([\s\S]*))$/.exec(text)))
        mods.set(x[1].toLowerCase(), { state: x[2] === 'loaded' ? 'loaded' : x[2] === 'is switched off' ? 'off' : 'failed', error: x[3] || '', time, problems: [] });
      else if ((x = /^Mod (.+?): (error in .*|\S+ hook switched off after \d+ errors)$/.exec(text))) {
        const s = mods.get(x[1].toLowerCase());
        if (s) { s.problems.push(`[${time}] ${x[2]}`); if (s.problems.length > 5) s.problems.shift(); }
      }
    }
    return out;
  }

  // ---- list ----
  const metaCache = new Map(); // file -> {key, description, hooks, risky}
  function listMods() {
    const log = parseLog();
    const ini = readIni();
    const mods = [];
    for (const ent of exists(MODS) ? fs.readdirSync(MODS, { withFileTypes: true }) : []) {
      if (!ent.isFile() || !/\.lua$/i.test(ent.name)) continue;
      const name = ent.name.slice(0, -4), file = path.join(MODS, ent.name), st = fs.statSync(file);
      const key = st.mtimeMs + ':' + st.size;
      let meta = metaCache.get(file);
      if (!meta || meta.key !== key) {
        let src = '';
        if (st.size <= MAX_VIEW) src = fs.readFileSync(file, 'utf8');
        meta = { key, description: description(src), hooks: countHooks(src), risky: risky(src) };
        metaCache.set(file, meta);
      }
      const setting = iniGet(ini, 'Mods', name);
      const enabled = setting === undefined ? true : setting !== 0;
      const seen = log.mods.get(name.toLowerCase());
      const state = seen ? seen.state : 'unseen';
      const stale = !!seen && ((!enabled && state === 'loaded') || (enabled && state === 'off') || st.mtimeMs > log.mtime + 2000);
      mods.push({
        name, size: st.size, modified: st.mtimeMs, description: meta.description, hooksInSource: meta.hooks, risky: meta.risky,
        manageable: NAME_RE.test(name) && !RESERVED.test(name), enabled,
        status: { state, error: seen?.error || '', time: seen?.time || '', problems: seen?.problems || [], stale },
      });
    }
    mods.sort((a, b) => a.name.localeCompare(b.name));
    return { mods, summary: log.summary };
  }

  let runCache = { t: 0, v: false };
  function running() {
    if (Date.now() - runCache.t > 3000) runCache = { t: Date.now(), v: !!gameRunning() };
    return runCache.v;
  }
  function gameInfo() {
    const log = parseLog(), ini = readIni(), settings = {};
    for (const [k, def] of Object.entries(FORGE_SETTINGS)) { const v = iniGet(ini, 'Forge', k); settings[k] = v === undefined ? def : v !== 0 ? 1 : 0; }
    return {
      build, running: running(), loaderInstalled: exists(LOADER), forgeFolder: exists(FORGE), iniExists: exists(INI),
      logExists: exists(LOG), logModified: log.mtime, lastStart: log.lastStart, settings,
    };
  }

  // ---- public API ----
  const api = {
    list() { return { ...listMods(), game: gameInfo(), folder: MODS }; },

    source(name) {
      name = cleanName(name);
      const f = modFile(name);
      if (!exists(f)) throw fail('No such mod.');
      const st = plainFile(f);
      if (st.size > MAX_VIEW) throw fail('That file is too large to edit here.');
      const source = fs.readFileSync(f, 'utf8');
      return { name, source, size: st.size, modified: st.mtimeMs, risky: risky(source) };
    },

    // the file's bytes, for copying to the other build
    bytes(name) {
      name = cleanName(name);
      const f = modFile(name);
      if (!exists(f)) throw fail('No such mod.');
      const st = plainFile(f);
      if (st.size > MAX_SOURCE) throw fail(`${name} is ${Math.ceil(st.size / 1024)} KB; the limit is ${MAX_SOURCE / 1024} KB, so it is not copied.`);
      return { name, bytes: fs.readFileSync(f), modified: st.mtimeMs };
    },

    log(q) {
      const n = Math.max(1, Math.min(1000, parseInt(q.get('lines'), 10) || 200));
      const filter = (q.get('q') || '').slice(0, 100).toLowerCase();
      let { lines, mtime } = logLines();
      if (filter) lines = lines.filter(l => l.toLowerCase().includes(filter));
      return { lines: lines.slice(-n), total: lines.length, modified: mtime };
    },

    toggle(b) {
      const name = cleanName(b.name);
      if (!exists(modFile(name))) throw fail('No such mod.');
      if (typeof b.enabled !== 'boolean') throw fail('enabled must be true or false.');
      writeIni(iniSet(readIni(), 'Mods', name, b.enabled ? 1 : 0));
      return { name, enabled: b.enabled };
    },

    setting(b) {
      if (!Object.hasOwn(FORGE_SETTINGS, b.key)) throw fail('Unknown setting.');
      if (b.value !== 0 && b.value !== 1) throw fail('Value must be 0 or 1.');
      writeIni(iniSet(readIni(), 'Forge', b.key, b.value));
      return { key: b.key, value: b.value };
    },

    install(b) {
      const name = cleanName(b.name);
      // b.bytes (a Buffer) is used when a file is copied from the other build, so it arrives byte for byte
      const raw = Buffer.isBuffer(b.bytes);
      if (!raw && typeof b.source !== 'string') throw fail('No file contents received.');
      if (raw ? b.bytes.includes(0) : b.source.includes('\0')) throw fail('That does not look like a text file (it contains NUL bytes).');
      const bytes = raw ? b.bytes : Buffer.from(b.source, 'utf8');
      if (!bytes.length) throw fail('The file is empty.');
      if (bytes.length > MAX_SOURCE) throw fail(`The file is ${Math.ceil(bytes.length / 1024)} KB; the limit is ${MAX_SOURCE / 1024} KB.`);
      const bad = risky(raw ? bytes.toString('utf8') : b.source);
      if (bad.length && b.acceptRisk !== true) throw fail('This mod uses things the loader blocks or that can be dangerous.', { issues: bad, overridable: 'risk' });
      const f = modFile(name);
      let replaced = null;
      if (exists(f)) {
        plainFile(f);
        if (b.overwrite !== true) throw fail(`A mod called ${name} already exists.`, { overridable: 'overwrite' });
        replaced = moveAway(f, name, '.replaced');
      }
      fs.mkdirSync(MODS, { recursive: true });
      write(f, bytes);
      const structs = ensureStructs(raw ? bytes.toString('utf8') : b.source);
      return { name, size: bytes.length, replaced, warnings: bad, structs };
    },

    save(b) {
      const name = cleanName(b.name);
      const f = modFile(name);
      if (!exists(f)) throw fail('No such mod. Install it first.');
      const st = plainFile(f);
      if (typeof b.source !== 'string') throw fail('No contents received.');
      if (b.source.includes('\0')) throw fail('The text contains NUL bytes.');
      const bytes = Buffer.from(b.source, 'utf8');
      if (bytes.length > MAX_SOURCE) throw fail(`The file would be ${Math.ceil(bytes.length / 1024)} KB; the limit is ${MAX_SOURCE / 1024} KB.`);
      if (typeof b.expect === 'number' && b.force !== true && Math.abs(b.expect - st.mtimeMs) > 1)
        throw fail('The file changed on disk since you opened it.', { overridable: 'changed' });
      write(f, bytes);
      return { name, size: bytes.length, modified: fs.statSync(f).mtimeMs, warnings: risky(b.source) };
    },

    remove(b) {
      const name = cleanName(b.name);
      const f = modFile(name);
      if (!exists(f)) throw fail('No such mod.');
      plainFile(f);
      return { name, movedTo: 'mods-removed/' + moveAway(f, name) };
    },
  };

  // routes: returns undefined when the path is not ours
  api.get = (p, q) => {
    if (p === '/api/mods') return api.list();
    if (p === '/api/mods/source') return api.source(q.get('name'));
    if (p === '/api/mods/log') return api.log(q);
  };
  api.post = (p, b) => {
    const m = { '/api/mods/toggle': 'toggle', '/api/mods/setting': 'setting', '/api/mods/install': 'install', '/api/mods/save': 'save', '/api/mods/delete': 'remove' }[p];
    if (m) return api[m](b && typeof b === 'object' ? b : {});
  };
  api.build = build;
  api.paths = { FORGE, MODS, REMOVED, INI, LOG, LOADER };
  return api;
};
module.exports.internals = { needsStructs, iniGet, iniSet, risky, description, stripLua, countHooks, splitLines };
