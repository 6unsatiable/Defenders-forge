'use strict';
// Game text files (.INT and friends): reading names that override the ones stored in the package, and
// writing edited names / descriptions back (with a backup and a hash so only our own change is undone).
const fs = require('fs');
const path = require('path');
const safe = require('./safe');

/**
 * @param {{dir: string, backupDir: string, hashFile: string, getEdits: () => Object<string, Object>}} o
 *   dir: the game's Localization/<lang> folder; backupDir: where originals go; hashFile: what we last wrote, per file.
 */
module.exports = function createLocalization({ dir: LOC, backupDir: LOCBACKUP, hashFile: LOCHASH, getEdits }) {
const locCache = new Map();
function locFile(objPath) {
  const top = objPath.split('.')[0].toLowerCase();
  if (!locCache.size && fs.existsSync(LOC)) for (const f of fs.readdirSync(LOC)) locCache.set(f.replace(/\.[^.]+$/, '').toLowerCase(), f);
  return locCache.get(top);
}
function readText(f) {
  const b = fs.readFileSync(f);
  return b[0] === 0xff && b[1] === 0xfe ? { text: b.toString('utf16le', 2), wide: true } : { text: b.toString('latin1'), wide: false };
}
const locSource = name => fs.existsSync(path.join(LOCBACKUP, name)) ? path.join(LOCBACKUP, name) : path.join(LOC, name);
function locSection(text, objPath) {
  const parts = objPath.split('.');
  const wanted = [parts.slice(1).join('.'), parts.at(-1)].map(s => s.toLowerCase());
  const re = /^\[([^\s\]]+)[ \t]+[^\]]*\][ \t]*\r?$/gm;
  let m;
  while ((m = re.exec(text))) if (wanted.includes(m[1].toLowerCase())) {
    const start = m.index + m[0].length;
    const next = text.slice(start).search(/^\[/m);
    return [start, next < 0 ? text.length : start + next];
  }
  return null;
}
const textCache = new Map();
function localized(objPath) {
  const f = locFile(objPath);
  if (!f) return {};
  if (!textCache.has(f)) textCache.set(f, readText(locSource(f)).text);
  const text = textCache.get(f), range = locSection(text, objPath), out = {};
  if (range) for (const line of text.slice(...range).split(/\r?\n/)) {
    const m = /^(\w+)="?(.*?)"?\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}


function applyLocalization() {
  const byFile = new Map();
  for (const [objPath, list] of Object.entries(getEdits())) {
    const f = locFile(objPath);
    if (!f) continue;
    for (const e of Object.values(list)) if (e.path.length === 1 && typeof e.value === 'string' && /Name|Description/.test(e.path[0][0])) {
      if (!byFile.has(f)) byFile.set(f, []);
      byFile.get(f).push([objPath, e.path[0][0], e.value]);
    }
  }
  restoreLocalization();
  const hashes = {};
  for (const [f, changes] of byFile) {
    const live = path.join(LOC, f);
    let { text, wide } = readText(live);
    let touched = false;
    for (const [objPath, key, value] of changes) {
      const range = locSection(text, objPath);
      if (!range) continue;
      const section = text.slice(...range);
      const line = new RegExp(`^${key}=.*?(?=\\r?$)`, 'm');
      if (!line.test(section)) continue;
      const clean = value.replace(/"/g, "'").replace(/\r?\n/g, '\\n');
      text = text.slice(0, range[0]) + section.replace(line, () => `${key}="${clean}"`) + text.slice(range[1]);
      touched = true;
    }
    if (!touched) continue;
    wide ||= /[^\x00-\xff]/.test(text);
    const out = wide ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : Buffer.from(text, 'latin1');
    fs.mkdirSync(LOCBACKUP, { recursive: true });
    safe.copy(live, path.join(LOCBACKUP, f));
    hashes[f] = safe.hash(out);
    safe.write(LOCHASH, JSON.stringify(hashes));
    safe.write(live, out);
  }
}
function restoreLocalization() {
  if (!fs.existsSync(LOCBACKUP)) return;
  const hashes = safe.readJson(LOCHASH, {});
  for (const f of fs.readdirSync(LOCBACKUP)) {
    if (f.endsWith('.tmp') || f.endsWith('.stale')) continue;
    const backup = path.join(LOCBACKUP, f), live = path.join(LOC, f);
    // only undo our own file; if the game replaced it since, keep the newer one
    if (fs.existsSync(live) && safe.hash(fs.readFileSync(live)) === hashes[f]) {
      safe.copy(backup, live);
      fs.unlinkSync(backup);
    } else fs.renameSync(backup, backup + '.stale');
  }
}

return { locFile, readText, locSource, locSection, localized, apply: applyLocalization, restore: restoreLocalization };
};
