'use strict';
/*
 * Build sync (extension module): makes the hero builds saved on the tool's Builds page usable inside the game.
 *
 * The in-game Lua mods cannot read files (sandbox), only their own stored data, so this module converts the build library
 * (<data>/builds/*.json, entries {id,name,tags,notes,build:{format:"DefendersForgeBuild",...}} written by buildlib.js; a bare build file is accepted too) into one Lua data file the `loot` mod
 * reads with forge.recall: <game>/Binaries/Win32|Win64/ForgeMods/data/loot-builds.lua. A readable copy of every build
 * is also placed in ForgeMods/builds/<name>.json. In game:  build list   build <name> [items|stats|all]
 *
 *   GET  /api/buildsync/state?build=32|64        what the library holds and what the game folder has
 *   POST /api/buildsync/send {build:"32"|"64"|"both"}
 *
 * Only the game folder's ForgeMods\data and ForgeMods\builds are written (never the save, never the game's own files).
 * Writes are atomic (temp file, then rename) and allowed while the game runs; the mod re-reads the file on every use.
 */
const fs = require('fs');
const path = require('path');

const FORMAT = 'DefendersForgeBuild';
const MAX_BUILDS = 60, MAX_ITEMS = 40, MAX_BYTES = 240 * 1024;
const NAME_RE = /^[A-Za-z0-9_-]{1,60}$/;
const KEY_RE = /^[A-Za-z0-9_]{1,60}$/;
const TEMPLATE_RE = /^[\w-]+(\.[\w-]+)+$/;
const fail = (m, extra) => Object.assign(new Error(m), extra);

// ---- Lua text (the same subset forge.store writes): numbers, text, booleans, tables ---------------------------
function luaString(s) {
  let out = '"';
  for (const b of Buffer.from(String(s), 'utf8')) {
    if (b === 34 || b === 92) out += '\\' + String.fromCharCode(b);
    else if (b < 32 || b > 126) out += '\\' + String(b).padStart(3, '0');
    else out += String.fromCharCode(b);
  }
  return out + '"';
}
function luaValue(v, depth = 0) {
  if (depth > 4) return 'nil';
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : String(+v.toPrecision(9))) : '0';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return luaString(v);
  if (Array.isArray(v)) return '{' + v.map(x => luaValue(x, depth + 1)).join(',') + '}';
  if (v && typeof v === 'object') return '{' + Object.entries(v).filter(([k]) => KEY_RE.test(k)).map(([k, x]) => `[${luaString(k)}]=${luaValue(x, depth + 1)}`).join(',') + '}';
  return 'nil';
}

// ---- reading the library ---------------------------------------------------------------------------------------
function cleanValue(v, depth = 0) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.slice(0, 200);
  if (Array.isArray(v) && depth < 2) return v.slice(0, 40).map(x => cleanValue(x, depth + 1)).filter(x => x !== undefined);
  return undefined;
}
function cleanRecord(rec) {
  const out = {};
  for (const [k, v] of Object.entries(rec || {})) {
    if (!KEY_RE.test(k)) continue;
    const c = cleanValue(v);
    if (c !== undefined) out[k] = c;
  }
  return out;
}
function loadLibrary(dir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => /\.json$/i.test(n)).sort(); } catch { return out; }
  for (const n of names) {
    const slug = n.replace(/\.json$/i, '');
    if (!NAME_RE.test(slug) || out.length >= MAX_BUILDS) continue;
    let b, wrapper = null;
    try { b = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { continue; }
    if (b && b.build && b.build.format === FORMAT) { wrapper = b; b = b.build; }   // the library stores each build inside {id, name, tags, notes, build}
    if (!b || b.format !== FORMAT || !Array.isArray(b.items)) continue;
    const items = b.items.slice(0, MAX_ITEMS).filter(i => i && typeof i === 'object' && TEMPLATE_RE.test(String(i.EquipmentTemplate || ''))).map(cleanRecord);
    const entry = { name: String((wrapper && wrapper.name) || b.name || slug).slice(0, 60), kind: b.kind === 'item' ? 'item' : 'hero', items };
    if (b.kind === 'hero' && b.hero && typeof b.hero === 'object') entry.hero = cleanRecord(b.hero);
    out.push({ slug, entry });
  }
  return out;
}
function luaFile(lib) {
  let text = 'return {';
  for (const { slug, entry } of lib) text += `[${luaString(slug)}]=${luaValue(entry)},`;
  text += '}';
  if (Buffer.byteLength(text) > MAX_BYTES) throw fail(`The builds are too large for the game (${Math.round(Buffer.byteLength(text) / 1024)} KB, limit ${MAX_BYTES / 1024} KB). Delete some builds.`);
  return text;
}

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

module.exports = function create(ctx) {
  const libDir = path.join(ctx.data, 'builds');
  const forgeDir = b => ctx.builds.modsFor(ctx.builds.normBuild(b)).paths.FORGE;
  const dataFile = b => path.join(forgeDir(b), 'data', 'loot-builds.lua');

  function state(b) {
    const lib = loadLibrary(libDir);
    let file = null;
    try { const st = fs.statSync(dataFile(b)); file = { bytes: st.size, modified: st.mtimeMs }; } catch { /* not sent yet */ }
    return {
      build: ctx.builds.normBuild(b), library: libDir,
      builds: lib.map(x => ({ slug: x.slug, name: x.entry.name, kind: x.entry.kind, items: x.entry.items.length, hasHero: !!x.entry.hero })),
      gameFile: file, gameFolder: fs.existsSync(forgeDir(b)),
    };
  }
  function send(which) {
    const list = which === 'both' ? ['32', '64'] : [ctx.builds.normBuild(which)];
    const lib = loadLibrary(libDir);
    const text = luaFile(lib);
    const done = [];
    for (const b of list) {
      const dir = forgeDir(b);
      if (!fs.existsSync(dir)) { done.push({ build: b, skipped: 'no ForgeMods folder (the loader is not installed for this build)' }); continue; }
      atomicWrite(dataFile(b), text);
      const out = path.join(dir, 'builds');
      fs.mkdirSync(out, { recursive: true });
      for (const { slug } of lib) atomicWrite(path.join(out, slug + '.json'), fs.readFileSync(path.join(libDir, slug + '.json')));
      done.push({ build: b, builds: lib.length, bytes: Buffer.byteLength(text) });
    }
    return { sent: done };
  }
  return {
    get(p, q) { if (p === '/api/buildsync/state') return state(q.get('build')); },
    post(p, body) { if (p === '/api/buildsync/send') return send(body && body.build ? String(body.build) : '32'); },
  };
};
module.exports.internals = { luaValue, luaString, loadLibrary, luaFile };
