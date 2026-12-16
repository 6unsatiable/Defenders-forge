'use strict';
// Crash-safe file helpers: write beside the target, then rename over it.
const fs = require('fs');
const crypto = require('crypto');

/**
 * Crash-safe write: the data goes to <file>.tmp, is flushed, then renamed over the target, so a crash leaves the old file or the new one.
 * @param {string} file @param {string|Buffer} data
 */
function write(file, data) {
  fs.writeFileSync(file + '.tmp', data, { flush: true });
  fs.renameSync(file + '.tmp', file);
}
/** Crash-safe copy (same temp-file-then-rename pattern as write). @param {string} from @param {string} to */
function copy(from, to) {
  fs.copyFileSync(from, to + '.tmp');
  fs.renameSync(to + '.tmp', to);
}
/**
 * Reads a JSON file. A missing file gives the fallback; a damaged one is copied to <file>.damaged-<time> and also gives the fallback.
 * @template T @param {string} file @param {T} fallback @returns {T|*}
 */
function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    const keep = `${file}.damaged-${Date.now()}`;
    fs.copyFileSync(file, keep);
    console.warn(`WARNING: ${file} could not be read (${e.message}). A copy was kept at ${keep}`);
    return fallback;
  }
}
/** SHA-1 hex digest. @param {string|Buffer} data @returns {string} */
const hash = data => crypto.createHash('sha1').update(data).digest('hex');

module.exports = { write, copy, readJson, hash };
