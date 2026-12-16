'use strict';
// Defender's Forge: local editor server. Entry point: configuration, start-up, routing and shutdown.
// Heavy parts are split out: httpkit.js (headers, static files, errors), catalog.js (item catalogue and views),
// localization.js, editstore.js, routes-items.js. The game package (about 570 MB unpacked) is loaded on first use.
// Layout and request flow: docs/architecture-server.md.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec, execSync } = require('child_process');
const T_START = Date.now();
const { Package, decompress } = require('./upk');
const { Assets } = require('./assets');
const { Rules } = require('./rules');
const safe = require('./safe');
const { SaveFile } = require('./save');
const { Engine } = require('./live');
const { HttpError, SECURITY_HEADERS, readJson, staticFiles, requestLogger } = require('./httpkit');
const createLocalization = require('./localization');
const createCatalog = require('./catalog');
const { createEditStore } = require('./editstore');
const createItemRoutes = require('./routes-items');

const ROOT = path.resolve(__dirname, '..');
const GAME = process.env.DD_GAME || path.resolve(ROOT, '..');
const COOKED = path.join(GAME, 'UDKGame', 'CookedPCConsole');
const LANG = process.env.DD_LANG || 'INT';
const LOC = path.join(GAME, 'UDKGame', 'Localization', LANG);
const TARGET = path.join(COOKED, `Startup_${LANG}.upk`);
const DATA = process.env.DD_DATA || path.join(ROOT, 'data');
const BACKUP = path.join(DATA, 'backup', `Startup_${LANG}.upk`);
const LOCBACKUP = path.join(DATA, 'backup', 'Localization');
const EDITS = path.join(DATA, 'edits.json');
const PORT = +process.env.PORT || 8777;
const FLAGS = new Set(process.argv.slice(2));
const LOG_REQUESTS = FLAGS.has('--log-requests') || process.env.DD_LOG_REQUESTS === '1';
const TIMING = FLAGS.has('--timing') || process.env.DD_TIMING === '1';
const PRELOAD = FLAGS.has('--preload') || process.env.DD_PRELOAD === '1';
const timing = (what, since) => { if (TIMING) console.log(`[timing] ${what}: ${Date.now() - since} ms`); };

fs.mkdirSync(path.join(DATA, 'backup'), { recursive: true });

// Shipped packages are compressed; the ones we write are not. That tells them apart
// reliably, so a modded file can never be mistaken for the original and backed up.
function isCompressed(file) {
  const b = Buffer.alloc(256), fd = fs.openSync(file, 'r');
  fs.readSync(fd, b, 0, 256, 0);
  fs.closeSync(fd);
  const flags = 16 + b.readInt32LE(12);
  return !!(b.readUInt32LE(flags) & 0x02000000);
}
const installedOurs = () => fs.existsSync(BACKUP) && fs.existsSync(TARGET) && !isCompressed(TARGET);
const source = () => installedOurs() ? BACKUP : TARGET;

const loaded = fs.statSync(source()); // the original our data comes from (checked again before Apply)
const rules = new Rules(path.join(GAME, 'UDKGame', 'Config', 'UDKDundef.ini'), path.join(DATA, 'rules.json'));

// ---- game data: unpacked and catalogued on first use ----
let gameData = null;
/** @returns {{pkg: import('./upk').Package, assets: import('./assets').Assets, cat: ReturnType<typeof createCatalog>}} */
function game() {
  if (gameData) return gameData;
  console.log('Unpacking game data...');
  const t0 = Date.now();
  const pkg = new Package(decompress(fs.readFileSync(source())));
  timing('unpack', t0);
  const assets = new Assets(pkg, COOKED);
  const t1 = Date.now();
  const cat = createCatalog({ pkg, assets, localization, getEdits: () => store.edits });
  timing('catalogue', t1);
  gameData = { pkg, assets, cat };
  console.log(`Loaded ${cat.items.length} items in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return gameData;
}
// Stands in for the package in modules that only touch it when a request needs it.
const lazyPkg = new Proxy({}, {
  get(_, k) { const real = game().pkg, v = real[k]; return typeof v === 'function' ? v.bind(real) : v; },
  set(_, k, v) { game().pkg[k] = v; return true; },
  has(_, k) { return k in game().pkg; },
});

const localization = createLocalization({ dir: LOC, backupDir: LOCBACKUP, hashFile: path.join(DATA, 'localization.json'), getEdits: () => store.edits });
const store = createEditStore({ file: EDITS, game });
const saves = new SaveFile(GAME, path.join(DATA, 'save-backups'), objPath => game().cat.catalog(objPath));

// ---- live editing of the running game ----
const engine = new Engine();
const live = { on: false, queue: Promise.resolve() };
// one at a time, so writes land in the order they were made
function push(changes) {
  const run = live.queue.then(() => engine.apply(changes));
  live.queue = run.catch(() => {});
  return run.catch(e => ({ done: [], skipped: [], error: e.message }));
}
// anything we wrote that is no longer an edit goes back, whether or not Live is on now
const orphans = () => engine.orphans((object, steps) => !!store.edits[object]?.[store.keyOf(steps)]);

// ---- install / restore ----
function gameRunning() {
  // tests run against a copied game tree while the real game may be open
  if (process.env.DD_GAME && process.env.DD_FAKE_RUNNING === '1') return true; // tests of the refusal path (same as gamerunning.js)
  if (process.env.DD_GAME && process.env.DD_IGNORE_RUNNING_GAME === '1') return false;
  try {
    const out = process.platform === 'win32' ? execSync('tasklist /fo csv /nh', { encoding: 'utf8' }) : execSync('ps -A -o comm=,args=', { encoding: 'utf8', maxBuffer: 1 << 24 });
    return /DunDefGame|DungeonDefenders/i.test(out);
  } catch { return false; }
}

function buildPackage() {
  const { pkg, cat } = game();
  const original = pkg.d;
  const appended = [];
  let end = original.length;
  const header = [];
  for (const objPath of new Set([...Object.keys(store.edits), ...(missions.active() ? [missions.HERO_MANAGER] : [])])) {
    const ref = pkg.findPath(objPath);
    const customHere = objPath === missions.HERO_MANAGER && missions.active();
    if (ref <= 0 || (!Object.keys(store.edits[objPath] || {}).length && !customHere)) continue;
    const e = pkg.exports[ref - 1], x = cat.edited(ref);
    if (customHere) missions.patch(x.props);
    const props = pkg.writeProps(x.props);
    const blob = Buffer.concat([x.head, props, x.tail]);
    // Same size or smaller stays in place; bigger objects move to the end of the file.
    const offset = blob.length <= e.size ? e.offset : end;
    if (offset === end) { appended.push(blob); end += blob.length; }
    header.push({ e, blob, offset });
  }
  const out = Buffer.concat([original, ...appended]);
  for (const { e, blob, offset } of header) {
    if (offset === e.offset) blob.copy(out, offset);
    out.writeInt32LE(blob.length, e.sizePos);
    out.writeInt32LE(offset, e.sizePos + 4);
  }
  return out;
}

function install() {
  if (gameRunning()) throw new Error('Close Dungeon Defenders first, then apply again.');
  if (!installedOurs()) {
    const now = fs.statSync(TARGET);
    if (now.size !== loaded.size || Math.abs(now.mtimeMs - loaded.mtimeMs) > 2000)
      throw new Error('The game files changed since the tool started. Restart the mod tool, then apply.');
    safe.copy(TARGET, BACKUP);
  }
  if (missions.active() || Object.values(store.edits).some(list => Object.keys(list).length)) safe.write(TARGET, buildPackage());
  else if (installedOurs()) safe.copy(BACKUP, TARGET);
  missions.markApplied(true);
  localization.apply();
  rules.install();
}

function restore() {
  if (gameRunning()) throw new Error('Close Dungeon Defenders first.');
  if (installedOurs()) safe.copy(BACKUP, TARGET);
  localization.restore();
  rules.restore();
  missions.markApplied(false);
}

const builds = require('./builds')(GAME, gameRunning); // 32-bit and 64-bit mods managers, picked by ?build= / body.build
const mods = builds.mods, packs = builds.packs;
const sync = require('./savesync')({ game: GAME, backups: path.join(DATA, 'save-backups'), flag: path.join(DATA, 'auto-sync.on'), gameRunning, catalog: saves.catalog });
const missions = require('./missions')({ pkg: lazyPkg, data: DATA, cooked: COOKED });

const status = () => ({
  live: live.on,
  rulesChanged: rules.changed(),
  rulesPending: rules.pending(),
  edited: store.pendingObjects(),
  installed: !!installedOurs(),
  missions: missions.summary(),
  language: LANG,
});

const itemRoutes = createItemRoutes({ game, store, rules, live, push, orphans, status });

// Extension modules: every server/ext/*.js exports (ctx) => ({ get(p,q), post(p,body) }); return undefined to pass.
const exts = [];
{
  const t = Date.now();
  try {
    const dir = path.join(__dirname, 'ext');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) {
      const t1 = Date.now();
      try { exts.push(require(path.join(dir, f))({ game: GAME, data: DATA, root: ROOT, gameRunning, builds, mods, packs, saves, pkg: lazyPkg, port: PORT })); }
      catch (e) { console.error('extension ' + f + ' failed to load: ' + e.message); }
      if (TIMING) timing('  ext ' + f, t1);
    }
  } catch (e) { console.error('extensions: ' + e.message); }
  timing('extensions', t);
}

// ---- http ----
const webFiles = staticFiles(path.join(ROOT, 'web'));
const logRequest = requestLogger(LOG_REQUESTS);
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  logRequest(req, res, Date.now());
  const send = (code, data, type = 'application/json', cache) => {
    const body = Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data);
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': cache || 'no-store', 'Content-Length': Buffer.byteLength(body) });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  try {
    // only answer pages served by us (blocks DNS rebinding and cross-site requests)
    if (!HOSTS.includes(req.headers.host)) throw new HttpError(403, 'forbidden');
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD, POST'); throw new HttpError(405, 'method not allowed'); }
    if (req.method === 'POST' && (!/^application\/json/.test(req.headers['content-type'] || '') ||
      (req.headers.origin && !HOSTS.includes(req.headers.origin.replace('http://', ''))))) throw new HttpError(403, 'forbidden');

    const url = new URL(req.url, 'http://x');
    const p = url.pathname, q = url.searchParams;
    const isGet = req.method === 'GET' || req.method === 'HEAD';
    if (isGet) {
      for (const x of exts) { const r = await x.get?.(p, q, req); if (r !== undefined && r !== null) return r && r.__raw ? send(200, r.body, r.type) : send(200, r); }
      if (itemRoutes.get(p, q, send)) return;
      if (p === '/api/save') return send(200, saves.load());
      if (p === '/api/rules') return send(200, rules.list());
      if (p.startsWith('/api/mods')) { const r = mods.get(p, q); if (r) return send(200, r); }
      if (p === '/api/packs') return send(200, packs.get(p, q));
      if (p.startsWith('/api/sync')) { const r = sync.get(p, q); if (r) return send(200, r); }
      if (p === '/api/missions') return send(200, { ...missions.list(), ...status(), language: LANG });
    } else {
      const b = await readJson(req);
      if (await itemRoutes.post(p, b, send)) return;
      if (p === '/api/save' || p === '/api/save/undo') {
        if (gameRunning()) throw new Error('Close Dungeon Defenders first. It would overwrite your changes.');
        if (p === '/api/save') return send(200, { ok: true, report: saves.write(b.version, b) });
        saves.undo();
        return send(200, { ok: true });
      }
      if (p.startsWith('/api/sync')) { const r = sync.post(p, b); if (r) return send(200, r); }
      if (p.startsWith('/api/mods/')) { const r = mods.post(p, b); if (r) return send(200, r); }
      if (p.startsWith('/api/packs/')) { const r = packs.post(p, b); if (r) return send(200, r); }
      if (p.startsWith('/api/missions/')) { const r = missions.post(p, b); if (r) return send(200, { ...r, ...status() }); }
      for (const x of exts) { const r = await x.post?.(p, b); if (r !== undefined && r !== null) return send(200, r); }
      if (p === '/api/install') { install(); return send(200, status()); }
      if (p === '/api/restore') { restore(); return send(200, status()); }
      return send(404, { error: 'not found' });
    }

    // web pages and assets (flat folder; only the file name counts)
    let name;
    try { name = p === '/' ? 'index.html' : path.basename(decodeURIComponent(p)); } catch { throw new HttpError(400, 'bad path'); }
    if (/^\/lang\/[A-Za-z]{2,3}(-[A-Za-z]{2,4})?\.json$/.test(p)) name = p.slice(1); // the one subfolder: translations
    const file = p.startsWith('/api/') ? null : webFiles.find(name);
    if (file) return webFiles.serve(req, res, file);
    if (!p.startsWith('/api/') && /text\/html/.test(req.headers.accept || '')) {
      const nf = webFiles.find('404.html');
      if (nf) return webFiles.serve(req, res, nf, 404);
    }
    send(404, { error: 'not found' });
  } catch (e) {
    // Anything that is not an HttpError is a rejected request (bad input, refusal): 400. A TypeError / RangeError is usually bad input
    // reaching the parser (a made-up object number), so its stack is logged but the client still gets 400.
    const code = e.status >= 400 && e.status < 600 ? e.status : 400;
    if (!(e instanceof HttpError)) console.error(e instanceof TypeError || e instanceof RangeError ? e : e.message);
    if (res.headersSent) return res.destroy();
    if (code === 413) res.setHeader('Connection', 'close'); // do not read the rest of an oversized body
    send(code, { error: e.message, issues: e.issues, overridable: e.overridable, ...e.extra });
  }
});

// ---- start and stop ----
let stopping = false;
/** Stops accepting requests, lets a running live write finish, closes connections and exits. */
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\n${signal}: shutting down...`);
  setTimeout(() => process.exit(0), 3000).unref();
  server.close(() => live.queue.finally(() => process.exit(0)));
  server.closeIdleConnections?.();
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => shutdown(s));

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is the mod tool already running? (Set PORT to use another.)` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  timing('startup to listening', T_START);
  console.log(`\n  Mod tool ready:  http://localhost:${PORT}\n  Keep this window open while you use it.\n`);
  if (process.argv.includes('--open')) exec(`start "" http://localhost:${PORT}`);
  if (PRELOAD) setImmediate(() => { try { game(); } catch (e) { console.error('preload failed: ' + e.message); } });
});
