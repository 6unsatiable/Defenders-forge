'use strict';
// Crash-safe file helpers: write beside the target, then rename over it.
const fs = require('fs');
const crypto = require('crypto');

function write(file, data) {
  fs.writeFileSync(file + '.tmp', data, { flush: true });
  fs.renameSync(file + '.tmp', file);
}
function copy(from, to) {
  fs.copyFileSync(from, to + '.tmp');
  fs.renameSync(to + '.tmp', to);
}
// A damaged file is kept aside and reported rather than silently treated as empty.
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
const hash = data => crypto.createHash('sha1').update(data).digest('hex');

module.exports = { write, copy, readJson, hash };
