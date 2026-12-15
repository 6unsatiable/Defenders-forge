'use strict';
// Mod index + tool update check (extension). Everything online is opt-in and OFF by default.
//   GET  /api/modindex                  local packages, docs, cached remote index, static site status, settings
//   GET  /api/modindex/settings         values, defaults, field descriptions (the page builds its form from this)
//   GET  /api/modindex/update           current version, last check, downloaded files
//   POST /api/modindex/settings         {values:{...}} or {reset:true} or {reset:'key'}
//   POST /api/modindex/generate         builds docs/site-index (GitHub Pages ready) through scripts/build-index.js
//   POST /api/modindex/refresh-remote   downloads a small index.json (only when switched on and an https address is set)
//   POST /api/modindex/update/check     asks the configured GitHub releases address for the newest release (only when switched on)
//   POST /api/modindex/update/download  {name} one asset of the last check, saved to data/updates, sha256 verified; NEVER installed or run
//   POST /api/modindex/update/verify    {name, sha256?} re-checks a downloaded file against a hash
//   POST /api/modindex/update/forget    {name} removes a downloaded file
// Network happens only on those explicit POSTs and only when the matching switch is on. Nothing is installed automatically, ever.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const safe = require('../safe');
// scripts/build-index.js may be absent from a packaged build; everything else here still works then
let build = null; try { build = require('../../scripts/build-index'); } catch { /* reported by the page */ }
const cmpVer = require('../modpack').internals.cmpVer;

const fail = (m, extra) => Object.assign(new Error(m), extra);
const MAX_JSON = 512 * 1024, MAX_RELEASE = 1024 * 1024, MAX_SUMS = 64 * 1024, MAX_DOWNLOAD = 400 * 1024 * 1024;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,59}$/, VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const ASSET_RE = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[A-Za-z0-9][A-Za-z0-9_. -]{0,118}[A-Za-z0-9_-]$|^[A-Za-z0-9]$/i; // no Windows device names, no trailing dot or space
const HEX64 = /^[a-f0-9]{64}$/i;
const httpsUrl = u => typeof u === 'string' && /^https:\/\/[^\s"'<>]{1,400}$/i.test(u);

const FIELDS = [
  { key: 'fetchEnabled', group: 'Online mod index', label: 'Allow downloading a remote index', type: 'bool', def: false, help: 'Off by default. When on, the "Refresh remote index" button may download one small index.json (names, versions, hashes; never package files) from the address below.' },
  { key: 'indexUrl', group: 'Online mod index', label: 'Remote index address', type: 'url', def: '', help: 'An https:// address of an index.json in the workshop index format (schema 1). Empty means none.' },
  { key: 'updateEnabled', group: 'Tool updates', label: 'Allow checking for tool updates', type: 'bool', def: false, help: 'Off by default. When on, the "Check now" button asks the releases address below for the newest release. Nothing is ever installed automatically.' },
  { key: 'releasesUrl', group: 'Tool updates', label: 'GitHub releases API address', type: 'url', def: '', help: 'For example https://api.github.com/repos/OWNER/REPO/releases/latest (or .../releases for a list). Empty means none.' },
  { key: 'includePrerelease', group: 'Tool updates', label: 'Count pre-releases', type: 'bool', def: false, help: 'Only matters when the address lists all releases. "latest" addresses never return pre-releases.' },
  { key: 'keepDownloads', group: 'Tool updates', label: 'Downloads to keep', type: 'int', min: 1, max: 20, def: 3, help: 'When more verified downloads than this are stored in data\\updates, the oldest are removed after a new download.' },
  { key: 'siteTitle', group: 'Static index site', label: 'Site title', type: 'text', max: 80, def: "Defender's Forge package index", help: 'Shown at the top of the generated pages.' },
  { key: 'baseUrl', group: 'Static index site', label: 'Public address of the site (optional)', type: 'url', def: '', help: 'Where the site will be published, e.g. https://you.github.io/repo/site-index/. When set, packages.json lists absolute download links.' },
  { key: 'includeFiles', group: 'Static index site', label: 'Copy package files into the site', type: 'bool', def: true, help: 'Lets visitors download the .forgemod files from the site. Off lists metadata only.' },
  { key: 'includeDocs', group: 'Static index site', label: 'Link the documentation', type: 'bool', def: true, help: 'Adds a documentation list to the front page.' },
];
const DEFAULTS = Object.fromEntries(FIELDS.map(f => [f.key, f.def]));
function cleanSetting(f, v) {
  if (f.type === 'bool') { if (typeof v !== 'boolean') throw fail(`${f.label}: must be on or off.`); return v; }
  if (f.type === 'url') { v = typeof v === 'string' ? v.trim() : v; if (v !== '' && !httpsUrl(v)) throw fail(`${f.label}: must start with https:// and contain no spaces.`); return v; }
  if (f.type === 'text') { if (typeof v !== 'string' || !v.trim() || v.length > f.max || /[\x00-\x1f\x7f]/.test(v)) throw fail(`${f.label}: 1 to ${f.max} characters.`); return v.trim(); }
  if (typeof v === 'string' && v.trim() !== '') v = Number(v);
  if (typeof v !== 'number' || !Number.isInteger(v) || v < f.min || v > f.max) throw fail(`${f.label}: a whole number from ${f.min} to ${f.max}.`);
  return v;
}

// ---------------------------------------------------------------- pure helpers (tested directly)
const versionOf = tag => { const m = /^v?(\d{1,4}(?:\.\d{1,4}){0,3})/i.exec(String(tag || '').trim()); return m ? m[1] : ''; };
function parseRelease(j, includePre) {
  let r = j;
  if (Array.isArray(j)) r = j.find(x => x && typeof x === 'object' && !x.draft && (includePre || !x.prerelease));
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw fail('The server did not return a release.');
  const version = versionOf(r.tag_name || r.name);
  if (!version) throw fail('The release has no version number in its tag (expected something like v0.4.0).');
  const assets = (Array.isArray(r.assets) ? r.assets : []).filter(a => a && ASSET_RE.test(a.name || '') && httpsUrl(a.browser_download_url))
    .slice(0, 60).map(a => ({ name: a.name, size: Number.isFinite(a.size) ? a.size : 0, url: a.browser_download_url, digest: typeof a.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(a.digest) ? a.digest.slice(7).toLowerCase() : '' }));
  return { version, tag: String(r.tag_name || '').slice(0, 60), name: String(r.name || '').slice(0, 120), url: httpsUrl(r.html_url) ? r.html_url : '', published: String(r.published_at || '').slice(0, 30),
    prerelease: !!r.prerelease, notes: String(r.body || '').slice(0, 2000), assets };
}
// "<hash>  <file>" lines (sha256sum format) or a bare hash
function hashFromSums(text, name) {
  const lines = String(text).split(/\r?\n/);
  for (const l of lines) { const m = /^\s*([a-f0-9]{64})\s+\*?(.+?)\s*$/i.exec(l); if (m && m[2] === name) return m[1].toLowerCase(); }
  const bare = lines.map(l => l.trim()).filter(Boolean);
  if (bare.length === 1 && HEX64.test(bare[0])) return bare[0].toLowerCase();
  return '';
}
// where the published hash for an asset comes from, most trusted first: the API digest, a checksum file in the release, a line in the notes
function expectedSource(rel, asset) {
  if (asset.digest) return { kind: 'digest', hash: asset.digest };
  const sums = rel.assets.find(a => a.name.toLowerCase() === (asset.name + '.sha256').toLowerCase()) || rel.assets.find(a => /^(sha256sums?|checksums?)(\.txt)?$/i.test(a.name));
  if (sums) return { kind: 'file', asset: sums };
  const m = new RegExp('([a-f0-9]{64})[^\\n]{0,4}' + asset.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').exec(rel.notes) || new RegExp(asset.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\n]{0,40}?([a-f0-9]{64})', 'i').exec(rel.notes);
  if (m) return { kind: 'notes', hash: m[1].toLowerCase() };
  return { kind: 'none' };
}
const sha256File = f => new Promise((resolve, reject) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', c => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject); });

// default network code. Only reached after the user switched the feature on and pressed a button.
function httpsGet(url, { max, redirects = 5, toFile } = {}) {
  return new Promise((resolve, reject) => {
    const req = require('https').get(url, { timeout: 20000, headers: { 'User-Agent': 'defenders-forge-tool', Accept: 'application/vnd.github+json, application/octet-stream, */*' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(fail('Too many redirects.'));
        const next = new URL(res.headers.location, url).toString();
        if (!httpsUrl(next)) return reject(fail('The server redirected to a non-https address; refused.'));
        return resolve(httpsGet(next, { max, redirects: redirects - 1, toFile }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(fail('The server answered ' + res.statusCode + (res.statusCode === 403 || res.statusCode === 429 ? ' (rate limit?)' : '') + '.')); }
      let size = 0;
      const tooBig = () => { req.destroy(); reject(fail('The download is larger than the limit (' + Math.round(max / 1048576) + ' MB).')); };
      if (+res.headers['content-length'] > max) return tooBig();
      if (toFile) {
        const h = crypto.createHash('sha256'), out = fs.createWriteStream(toFile);
        res.on('data', c => { size += c.length; if (size > max) { out.destroy(); return tooBig(); } h.update(c); });
        res.pipe(out);
        out.on('finish', () => resolve({ sha256: h.digest('hex'), size }));
        out.on('error', reject);
      } else {
        let s = ''; res.setEncoding('utf8');
        res.on('data', c => { s += c; if (s.length > max) tooBig(); });
        res.on('end', () => resolve(s));
      }
    });
    req.on('timeout', () => { req.destroy(); reject(fail('The server did not answer in time.')); });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- the extension
module.exports = function createModIndex(ctx) {
  const ROOT = ctx.root, DATA = ctx.data;
  const DIR = path.join(DATA, 'modindex'), SETTINGS = path.join(DIR, 'settings.json'), REMOTE = path.join(DIR, 'remote-index.json'), STATE = path.join(DIR, 'update-state.json');
  const UPDATES = path.join(DATA, 'updates'), SITE = path.join(ROOT, 'docs', 'site-index');
  const getText = ctx.modindexFetch || ((url, max) => httpsGet(url, { max }));
  const download = ctx.modindexDownload || ((url, dest, max) => httpsGet(url, { max, toFile: dest }));
  const needClosed = () => { if (ctx.gameRunning && ctx.gameRunning()) throw fail('Close Dungeon Defenders first.'); };
  const currentVersion = () => { try { return fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim(); } catch { return ''; } };

  const readSettings = () => {
    const j = safe.readJson(SETTINGS, {}), out = { ...DEFAULTS };
    for (const f of FIELDS) if (j && typeof j === 'object' && f.key in j) { try { out[f.key] = cleanSetting(f, j[f.key]); } catch { /* invalid saved value: default */ } }
    return out;
  };
  function writeSettings(b) {
    if (b.reset === true) { try { fs.unlinkSync(SETTINGS); } catch { /* nothing saved */ } return readSettings(); }
    const cur = readSettings();
    if (typeof b.reset === 'string') { const f = FIELDS.find(x => x.key === b.reset); if (!f) throw fail('Unknown setting.'); cur[f.key] = f.def; }
    for (const [k, v] of Object.entries(b.values && typeof b.values === 'object' ? b.values : {})) { const f = FIELDS.find(x => x.key === k); if (!f) throw fail('Unknown setting: ' + k.slice(0, 40)); cur[k] = cleanSetting(f, v); }
    fs.mkdirSync(DIR, { recursive: true });
    safe.write(SETTINGS, JSON.stringify(Object.fromEntries(Object.entries(cur).filter(([k, v]) => v !== DEFAULTS[k])), null, 1));
    return cur;
  }
  const settingsReply = () => ({ values: readSettings(), defaults: DEFAULTS, fields: FIELDS });

  // ---- index ----
  const cleanEntry = e => {
    if (!e || typeof e !== 'object' || !ID_RE.test(e.id || '')) return null;
    const s = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
    return { id: e.id, name: s(e.name, 80) || e.id, version: VER_RE.test(e.version || '') ? e.version : '', author: s(e.author, 80), description: s(e.description, 300),
      tags: Array.isArray(e.tags) ? e.tags.filter(t => typeof t === 'string' && /^[\w -]{1,30}$/.test(t)).slice(0, 12) : [], mods: Array.isArray(e.mods) ? e.mods.filter(x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(x)).slice(0, 40) : [],
      sha256: HEX64.test(e.sha256 || '') ? e.sha256.toLowerCase() : '', url: httpsUrl(e.url) ? e.url : '', homepage: httpsUrl(e.homepage) ? e.homepage : '' };
  };
  function siteStatus() {
    const j = safe.readJson(path.join(SITE, '.generated.json'), null);
    return { path: SITE, exists: !!(j && fs.existsSync(path.join(SITE, 'index.html'))), generated: j && j.generated || '', files: j && Array.isArray(j.files) ? j.files.length : 0 };
  }
  const extraDirs = () => [path.join(DATA, 'workshop')];
  function overview() {
    const { packages, problems } = build ? build.collect(ROOT, extraDirs()) : { packages: [], problems: [{ file: 'scripts/build-index.js', error: 'This build of the tool does not include the index builder.' }] };
    const remote = safe.readJson(REMOTE, null);
    return {
      version: currentVersion(), settings: readSettings(),
      packages: packages.map(p => ({ id: p.id, name: p.name, version: p.version, author: p.author, description: p.description, tags: p.tags, builds: p.builds, size: p.size, sha256: p.sha256, file: p.file, depends: p.depends,
        mods: p.mods.map(m => ({ name: m.name, lines: m.lines, commands: m.commands, hooks: m.hooks.length, description: m.description })) })),
      problems, docs: build ? build.collectDocs(ROOT)
        .map(d => ({ name: d.name, title: d.title })) : [],
      remote: remote && Array.isArray(remote.entries) ? { fetchedAt: remote.fetchedAt || '', url: remote.url || '', entries: remote.entries } : null, site: siteStatus(),
    };
  }
  function generate() {
    needClosed();
    if (!build) throw fail('This build of the tool does not include scripts/build-index.js.');
    const s = readSettings();
    return { ...build.build({ root: ROOT, out: SITE, title: s.siteTitle, baseUrl: s.baseUrl, includeFiles: s.includeFiles, includeDocs: s.includeDocs, extra: extraDirs() }), site: siteStatus() };
  }
  async function refreshRemote() {
    needClosed();
    const s = readSettings();
    if (!s.fetchEnabled) throw fail('Fetching is switched off. Turn on "Allow downloading a remote index" in the Online settings first.');
    if (!s.indexUrl) throw fail('Enter the address of the remote index first.');
    const text = await getText(s.indexUrl, MAX_JSON);
    let j; try { j = JSON.parse(text); } catch { throw fail('The remote index is not valid JSON.'); }
    const arr = Array.isArray(j) ? j : Array.isArray(j && j.packages) ? j.packages : null;
    if (!arr) throw fail('The remote index has no "packages" list.');
    const entries = arr.slice(0, 500).map(cleanEntry).filter(Boolean);
    fs.mkdirSync(DIR, { recursive: true });
    const rec = { fetchedAt: new Date().toISOString(), url: s.indexUrl, entries };
    safe.write(REMOTE, JSON.stringify(rec, null, 1));
    return { fetchedAt: rec.fetchedAt, count: entries.length, skipped: arr.length - entries.length };
  }

  // ---- tool updates ----
  const readState = () => { const j = safe.readJson(STATE, {}); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; };
  const writeState = j => { fs.mkdirSync(DIR, { recursive: true }); safe.write(STATE, JSON.stringify(j, null, 1)); };
  function downloads() {
    const st = readState().downloads || {};
    let names = []; try { names = fs.readdirSync(UPDATES); } catch { /* none yet */ }
    return names.filter(n => ASSET_RE.test(n) && !n.endsWith('.part')).map(n => {
      let size = 0; try { size = fs.statSync(path.join(UPDATES, n)).size; } catch { /* vanished */ }
      return { name: n, size, ...(st[n] || { status: 'unknown' }) };
    });
  }
  function updateInfo() {
    const st = readState(), cur = currentVersion();
    return { version: cur, settings: readSettings(), last: st.last || null, downloads: downloads(), folder: UPDATES,
      hint: (() => { try { const m = /url\s*=\s*https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\s*$/m.exec(fs.readFileSync(path.join(ROOT, '.git', 'config'), 'utf8')); return m ? `https://api.github.com/repos/${m[1]}/releases/latest` : ''; } catch { return ''; } })() };
  }
  async function checkUpdate() {
    const s = readSettings();
    if (!s.updateEnabled) throw fail('Update checks are switched off. Turn on "Allow checking for tool updates" in the Online settings first.');
    if (!s.releasesUrl) throw fail('Enter the releases address first.');
    const text = await getText(s.releasesUrl, MAX_RELEASE);
    let j; try { j = JSON.parse(text); } catch { throw fail('The server did not return JSON.'); }
    const rel = parseRelease(j, s.includePrerelease), cur = currentVersion();
    const newer = VER_RE.test(cur) ? cmpVer(rel.version, cur) > 0 : null;
    const st = readState();
    st.last = { checkedAt: new Date().toISOString(), url: s.releasesUrl, current: cur, newer, release: rel };
    writeState(st);
    return st.last;
  }
  async function downloadAsset(b) {
    needClosed();
    const s = readSettings();
    if (!s.updateEnabled) throw fail('Update checks are switched off.');
    const last = readState().last;
    if (!last) throw fail('Check for updates first.');
    const asset = last.release.assets.find(a => a.name === b.name);
    if (!asset) throw fail('That file is not part of the release that was checked.');
    if (asset.size > MAX_DOWNLOAD) throw fail('That file is larger than the ' + MAX_DOWNLOAD / 1048576 + ' MB limit.');
    const exp = expectedSource(last.release, asset);
    let expected = exp.hash || '', how = exp.kind;
    if (exp.kind === 'file') {
      try { expected = hashFromSums(await getText(exp.asset.url, MAX_SUMS), asset.name); } catch (e) { expected = ''; }
      if (!expected) how = 'none';
    }
    fs.mkdirSync(UPDATES, { recursive: true });
    const dest = path.join(UPDATES, asset.name), tmp = dest + '.part';
    let got;
    try { got = await download(asset.url, tmp, MAX_DOWNLOAD); }
    catch (e) { try { fs.unlinkSync(tmp); } catch { /* none */ } throw e; }
    if (expected && got.sha256 !== expected) { try { fs.unlinkSync(tmp); } catch { /* none */ } throw fail(`The downloaded file does NOT match the published sha256 (${how}). It was deleted. Expected ${expected}, got ${got.sha256}.`); }
    fs.renameSync(tmp, dest);
    const st = readState(); st.downloads = st.downloads || {};
    st.downloads[asset.name] = { sha256: got.sha256, expected, source: how, status: expected ? 'verified' : 'unverified', at: new Date().toISOString(), version: last.release.version };
    prune(st, s.keepDownloads, asset.name);
    writeState(st);
    return { name: asset.name, path: dest, size: got.size, sha256: got.sha256, status: st.downloads[asset.name].status, source: how, message: expected ? 'Verified against the published sha256. It is not installed; extract or run it yourself when ready.' : 'No published sha256 was found, so this file is NOT verified. Do not install it unless you can confirm its hash another way.' };
  }
  function prune(st, keep, current) {
    const list = Object.entries(st.downloads).filter(([n, d]) => d.status === 'verified' && n !== current).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at)));
    for (const [n] of list.slice(Math.max(0, keep - 1))) { try { fs.unlinkSync(path.join(UPDATES, n)); } catch { /* already gone */ } delete st.downloads[n]; }
  }
  const downloadedPath = name => { if (!ASSET_RE.test(String(name || ''))) throw fail('Bad file name.'); const f = path.join(UPDATES, name); if (!fs.existsSync(f)) throw fail('That file is not in the updates folder.'); return f; };
  async function verify(b) {
    const f = downloadedPath(b.name), hash = await sha256File(f);
    const st = readState(); st.downloads = st.downloads || {};
    const rec = st.downloads[b.name] || {};
    let expected = rec.expected || '';
    if (b.sha256 !== undefined && b.sha256 !== '') { if (!HEX64.test(String(b.sha256).trim())) throw fail('A sha256 is 64 hexadecimal characters.'); expected = String(b.sha256).trim().toLowerCase(); rec.source = 'typed'; }
    rec.sha256 = hash; rec.expected = expected; rec.status = !expected ? 'unverified' : hash === expected ? 'verified' : 'mismatch'; rec.at = new Date().toISOString();
    st.downloads[b.name] = rec; writeState(st);
    return { name: b.name, sha256: hash, expected, status: rec.status, match: expected ? hash === expected : null };
  }
  function forget(b) {
    needClosed();
    const f = downloadedPath(b.name); fs.unlinkSync(f);
    const st = readState(); if (st.downloads) delete st.downloads[b.name]; writeState(st);
    return { removed: b.name };
  }

  return {
    get(p) {
      if (p === '/api/modindex') return overview();
      if (p === '/api/modindex/settings') return settingsReply();
      if (p === '/api/modindex/update') return updateInfo();
    },
    async post(p, body) {
      const b = body && typeof body === 'object' ? body : {};
      switch (p) {
        case '/api/modindex/settings': writeSettings(b); return settingsReply();
        case '/api/modindex/generate': return generate();
        case '/api/modindex/refresh-remote': return refreshRemote();
        case '/api/modindex/update/check': return checkUpdate();
        case '/api/modindex/update/download': return downloadAsset(b);
        case '/api/modindex/update/verify': return verify(b);
        case '/api/modindex/update/forget': return forget(b);
      }
    },
  };
};
module.exports.internals = { parseRelease, hashFromSums, expectedSource, versionOf, cleanSetting, FIELDS, DEFAULTS, httpsGet };
