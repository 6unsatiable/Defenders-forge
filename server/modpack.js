'use strict';
// Mod packages: a ".forgemod" file is a zip with mod.json and mods/<name>.lua files.
//   mod.json: { format:1, id, name, version, author, description, mods:[names], depends:[ids], conflicts:[ids], loader:1 }
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAX_MODS = 200; // the starter package holds every bundled mod (61 in 0.8.0); tools up to 0.7.1 stop at 60
const LIMITS = { entries: MAX_MODS + 1, file: 200 * 1024, total: 2 * 1024 * 1024, package: 3 * 1024 * 1024 };
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const NAME_RE = /^[A-Za-z0-9_-]{1,100}$/;
const VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const LOADER_FORMAT = 1;
const fail = (m, extra) => Object.assign(new Error(m), extra);

// ---- zip ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function zipWrite(files) { // files: [{name, data:Buffer}]
  const parts = [], central = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), raw = f.data, def = zlib.deflateRawSync(raw);
    const useDef = def.length < raw.length, body = useDef ? def : raw, crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(useDef ? 8 : 0, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(useDef ? 8 : 0, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

function zipRead(buf) { // returns [{name, data}]; throws on anything odd
  if (buf.length > LIMITS.package) throw fail('That package is too big.');
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw fail('That is not a mod package (not a zip file).');
  const count = buf.readUInt16LE(e + 10), cdOff = buf.readUInt32LE(e + 16);
  if (count > LIMITS.entries) throw fail('The package has too many files.');
  const out = []; let p = cdOff, total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw fail('The package is damaged.');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue;
    if (flags & 1) throw fail('Encrypted packages are not supported.');
    if (usize > LIMITS.file) throw fail(`${name} is too large.`);
    total += usize; if (total > LIMITS.total) throw fail('The package unpacks to too much data.');
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) throw fail('The package is damaged.');
    const start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    if (start + csize > buf.length) throw fail('The package is damaged.');
    const body = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) data = zlib.inflateRawSync(body, { maxOutputLength: LIMITS.file });
    else throw fail('Unsupported compression in the package.');
    if (data.length !== usize || crc32(data) !== crc) throw fail(`${name} is damaged (checksum mismatch).`);
    out.push({ name, data });
  }
  return out;
}

// ---- source analysis ----
function hookTargets(src) { const r = new Set(); const re = /forge\.(?:hook|after)\s*\(\s*["']([^"']+)["']/g; let m; while ((m = re.exec(src))) r.add(m[1]); return [...r]; }
function commandNames(src) { const r = new Set(); const re = /forge\.command\s*\(\s*["']([^"']+)["']/g; let m; while ((m = re.exec(src))) r.add(m[1].toLowerCase()); return [...r]; }
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 4; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; } return 0; };

/**
 * .forgemod packages (zip with a manifest): read, check compatibility, install into the build's mods manager, export.
 * @param {ReturnType<typeof import('./mods')>} mods the manager of the build these packages install into
 */
module.exports = function createPacks(mods) {
  const REG = path.join(mods.paths.FORGE, 'packages.json');
  const readReg = () => { try { const j = JSON.parse(fs.readFileSync(REG, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? Object.assign(Object.create(null), j) : Object.create(null); } catch { return Object.create(null); } }; // no prototype: a package id such as "constructor" must not find Object.prototype members
  const writeReg = (j) => { fs.mkdirSync(mods.paths.FORGE, { recursive: true }); const t = REG + '.tmp'; fs.writeFileSync(t, JSON.stringify(j, null, 1)); fs.renameSync(t, REG); };
  const installedSource = (name) => { try { return mods.source(name).source; } catch { return null; } };

  function checkManifest(m) {
    if (!m || typeof m !== 'object') throw fail('mod.json is not valid.');
    if (m.format !== 1) throw fail('This package needs a newer mod tool (format ' + m.format + ').');
    if (!ID_RE.test(m.id || '')) throw fail('Package id must be lowercase letters, digits, - and _.');
    if (!VER_RE.test(m.version || '')) throw fail('Version must look like 1.0 or 1.2.3.');
    if (typeof m.name !== 'string' || !m.name || m.name.length > 80) throw fail('The package needs a name.');
    if (!Array.isArray(m.mods) || !m.mods.length || m.mods.length > MAX_MODS || !m.mods.every(n => NAME_RE.test(n))) throw fail('The package must list its mods by safe names.');
    if (m.loader != null && (!Number.isInteger(m.loader) || m.loader > LOADER_FORMAT)) throw fail('This package needs a newer loader (format ' + m.loader + ').');
    for (const k of ['depends', 'conflicts']) if (m[k] != null && (!Array.isArray(m[k]) || !m[k].every(x => ID_RE.test(x)))) throw fail(k + ' must be a list of package ids.');
    return m;
  }

  const api = {
    // build a package from installed mods
    export(b) {
      const names = Array.isArray(b.mods) ? b.mods : [];
      if (!names.length) throw fail('Choose at least one mod.');
      const meta = { format: 1, id: String(b.id || '').toLowerCase(), name: String(b.name || ''), version: String(b.version || '1.0'),
        author: String(b.author || '').slice(0, 80), description: String(b.description || '').slice(0, 300), loader: LOADER_FORMAT,
        mods: names, depends: b.depends || [], conflicts: b.conflicts || [] };
      checkManifest(meta);
      const files = [{ name: 'mod.json', data: Buffer.from(JSON.stringify(meta, null, 1), 'utf8') }];
      for (const n of names) {
        const s = mods.source(n);
        files.push({ name: 'mods/' + n + '.lua', data: Buffer.from(s.source, 'utf8') });
      }
      const zip = zipWrite(files);
      return { filename: meta.id + '-' + meta.version + '.forgemod', size: zip.length, data: zip.toString('base64') };
    },

    // look inside a package and report what installing it would do (changes nothing)
    inspect(b) {
      const { manifest, sources } = api._open(b);
      const reg = readReg(), listed = mods.list().mods, have = new Map(listed.map(m => [m.name, m]));
      const prev = reg[manifest.id];
      const report = { manifest, installedVersion: prev ? prev.version : null,
        relation: !prev ? 'new' : cmpVer(manifest.version, prev.version) > 0 ? 'update' : cmpVer(manifest.version, prev.version) < 0 ? 'downgrade' : 'same',
        mods: [], missingDepends: (manifest.depends || []).filter(d => !reg[d]), conflictsWith: (manifest.conflicts || []).filter(c => reg[c]), risky: [] };
      const ours = new Set(manifest.mods);
      for (const n of manifest.mods) {
        const src = sources[n], mine = { name: n, size: Buffer.byteLength(src), exists: have.has(n), hooks: hookTargets(src), commands: commandNames(src), risky: require('./mods').internals.risky(src), overlaps: [] };
        for (const o of listed) {
          if (ours.has(o.name)) continue; // replaced by this package
          const osrc = installedSource(o.name); if (osrc == null) continue;
          const sharedHooks = hookTargets(osrc).filter(h => mine.hooks.includes(h));
          const sharedCmds = commandNames(osrc).filter(c => mine.commands.includes(c));
          if (sharedHooks.length || sharedCmds.length) mine.overlaps.push({ mod: o.name, hooks: sharedHooks, commands: sharedCmds });
        }
        if (mine.risky.length) report.risky.push(...mine.risky.map(x => n + ': ' + x));
        report.mods.push(mine);
      }
      return report;
    },

    install(b) {
      const { manifest, sources } = api._open(b);
      const rep = api.inspect(b);
      if (rep.missingDepends.length) throw fail('Missing required packages: ' + rep.missingDepends.join(', '), { missingDepends: rep.missingDepends });
      if (rep.conflictsWith.length && b.acceptConflicts !== true) throw fail('Conflicts with installed packages: ' + rep.conflictsWith.join(', '), { overridable: 'conflicts' });
      if (rep.relation === 'downgrade' && b.acceptDowngrade !== true) throw fail(`That is older (${manifest.version}) than the installed ${rep.installedVersion}.`, { overridable: 'downgrade' });
      if (rep.risky.length && b.acceptRisk !== true) throw fail('This package uses things that can be dangerous.', { issues: rep.risky, overridable: 'risk' });
      const clash = rep.mods.filter(m => m.exists && !(readReg()[manifest.id] || { mods: [] }).mods.includes(m.name));
      if (clash.length && b.overwrite !== true) throw fail('These mods already exist and are not from this package: ' + clash.map(m => m.name).join(', '), { overridable: 'overwrite' });
      const done = [];
      for (const n of manifest.mods) {
        const r = mods.install({ name: n, source: sources[n], overwrite: true, acceptRisk: b.acceptRisk === true });
        done.push(r.name);
      }
      const reg = readReg();
      reg[manifest.id] = { name: manifest.name, version: manifest.version, author: manifest.author || '', mods: manifest.mods, depends: manifest.depends || [] };
      writeReg(reg);
      return { id: manifest.id, version: manifest.version, installed: done, relation: rep.relation };
    },

    list() { return { packages: Object.entries(readReg()).map(([id, v]) => ({ id, ...v })) }; },

    uninstall(b) {
      const reg = readReg(), p = reg[String(b.id)];
      if (!p) throw fail('No such package.');
      const users = Object.entries(reg).filter(([id, v]) => id !== b.id && (v.depends || []).includes(b.id)).map(([id]) => id);
      if (users.length && b.force !== true) throw fail('Other packages need this one: ' + users.join(', '), { overridable: 'force' });
      const removed = [];
      for (const n of p.mods) { try { mods.remove({ name: n }); removed.push(n); } catch (e) { /* already gone */ } }
      delete reg[b.id]; writeReg(reg);
      return { id: b.id, removed };
    },

    _open(b) {
      if (!b || typeof b.data !== 'string') throw fail('No package received.');
      const buf = Buffer.from(b.data, 'base64');
      const entries = zipRead(buf), by = new Map();
      for (const e of entries) {
        if (e.name !== 'mod.json' && !/^mods\/[A-Za-z0-9_-]{1,100}\.lua$/.test(e.name)) throw fail('The package contains a file that is not allowed: ' + e.name);
        by.set(e.name, e.data);
      }
      if (!by.has('mod.json')) throw fail('The package has no mod.json.');
      let manifest; try { manifest = JSON.parse(by.get('mod.json').toString('utf8')); } catch { throw fail('mod.json is not valid JSON.'); }
      checkManifest(manifest);
      const sources = {};
      for (const n of manifest.mods) {
        const d = by.get('mods/' + n + '.lua'); if (!d) throw fail(`The package lists ${n} but does not contain it.`);
        if (d.includes(0)) throw fail(n + ' is not a text file.');
        sources[n] = d.toString('utf8');
      }
      for (const k of by.keys()) if (k !== 'mod.json' && !manifest.mods.includes(k.slice(5, -4))) throw fail('The package contains an unlisted file: ' + k);
      return { manifest, sources };
    },
  };
  api.get = (p) => { if (p === '/api/packs') return api.list(); };
  api.post = (p, b) => { const m = { '/api/packs/export': 'export', '/api/packs/inspect': 'inspect', '/api/packs/install': 'install', '/api/packs/uninstall': 'uninstall' }[p]; if (m) return api[m](b && typeof b === 'object' ? b : {}); };
  return api;
};
module.exports.internals = { MAX_MODS, zipWrite, zipRead, crc32, hookTargets, commandNames, cmpVer };
