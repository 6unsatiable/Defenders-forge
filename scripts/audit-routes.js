'use strict';
/*
 * Route audit for the Mod Tool's HTTP API, plus the scratch-server harness the security tests share.
 *
 *   node scripts/audit-routes.js                       static scan only (no server): every /api route found in the source
 *   node scripts/audit-routes.js --runtime <work dir>  also start a scratch server on a fake game tree (work dir OUTSIDE the game
 *                                                      folder), probe every route with GET and POST and print the real method table
 *   options: --port N (default 8806)  --json  --markdown
 *
 * Classes:  read       answers GET only
 *           write      accepts POST (changes the tool's own data or settings)
 *           dangerous  accepts POST and can change the game folder, run code, start a download or talk to the network
 * The runtime probe never sends a hostile payload; it only learns which routes exist and for which method. The scratch server
 * runs with an outbound-network guard (see makeGuard) so nothing leaves the machine and every attempt is logged.
 *
 * Library use (tests/fuzz-tests.js, tests/security-tests.js):  const { staticRoutes, startScratch, snapshot } = require('../scripts/audit-routes');
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const REAL_GAME = path.resolve(ROOT, '..');

// ------------------------------------------------------------------ static scan
const SOURCES = () => [
  'server/server.js', 'server/builds.js', 'server/mods.js', 'server/modpack.js', 'server/missions.js', 'server/savesync.js',
  ...fs.readdirSync(path.join(ROOT, 'server', 'ext')).filter(f => f.endsWith('.js')).sort().map(f => 'server/ext/' + f),
];

// Routes whose handler is a prefix router ("if (!p.startsWith('/api/x/')) return; const r = p.slice(...); if (r === 'name')"): the
// sub-names are found as  r === 'name'  /  sub === 'name'  /  case 'name'  inside files that have exactly one such prefix.
function staticRoutes() {
  const found = new Map(); // route -> Set(files)
  const add = (r, f) => { if (!found.has(r)) found.set(r, new Set()); found.get(r).add(f); };
  for (const rel of SOURCES()) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const m of text.matchAll(/['"`](\/api\/[A-Za-z0-9_\/.-]*[A-Za-z0-9_.-])['"`]/g)) add(m[1], rel);
    const prefixes = [...new Set([...text.matchAll(/startsWith\('(\/api\/[a-z0-9_-]+\/)'\)/g)].map(m => m[1]))];
    if (prefixes.length === 1) {
      for (const m of text.matchAll(/\b(?:r|sub|rest|route)\s*===\s*'([a-z0-9_\/-]+)'|case '([a-z0-9_\/-]+)':/g)) {
        const name = m[1] || m[2];
        if (name && !name.startsWith('/') && !name.startsWith('api/')) add(prefixes[0] + name, rel);
      }
    }
  }
  // helpers that look like routes but are not served (documentation strings, internal callers of other routes)
  return [...found.keys()].sort().map(r => ({ route: r, files: [...found.get(r)] }));
}

const DANGEROUS = /(^|\/)(install|uninstall|restore|deploy|undeploy|download|upload|apply|write|command|console|tunnel|publish|send|live|sync|save|disable-all|langs|import|build|fix|undo|host|join|safe|update|remove-file|delete|revert|reset)(\/|$)|\/api\/(install|restore|live)$/;
const NETWORK = /tunnel|lobbies|ping|publish|refresh-remote|update\/(check|download)|download|\/play\/(host|join|invite)|\/workshop\/(install|import)/;
function classify(route, methods) {
  if (!methods.includes('POST')) return 'read';
  return DANGEROUS.test(route) ? 'dangerous' : 'write';
}

// ------------------------------------------------------------------ outbound guard (preloaded into the scratch server)
const GUARD_SOURCE = `'use strict';
// Written by scripts/audit-routes.js. Loaded with  node --require  into a scratch server: blocks and logs every non-loopback
// connection, DNS lookup, UDP send and every child process that is not node itself or tasklist.
const fs = require('fs'), path = require('path');
const LOG = process.env.FORGE_GUARD_LOG;
const note = (kind, what) => { try { fs.appendFileSync(LOG, kind + ' ' + String(what).replace(/\\s+/g, ' ').slice(0, 200) + '\\n'); } catch {} };
const loop = h => !h || /^(localhost|127(\\.\\d+){3}|::1|\\[::1\\]|0\\.0\\.0\\.0|::|::ffff:127(\\.\\d+){3})$/i.test(String(h));
const dns = require('dns'), net = require('net'), dgram = require('dgram'), cp = require('child_process');
const lookup = dns.lookup;
dns.lookup = function (h, o, cb) {
  if (typeof o === 'function') { cb = o; o = {}; }
  if (loop(h)) return lookup.call(dns, h, o, cb);
  note('dns', h);
  process.nextTick(() => cb(Object.assign(new Error('blocked by test guard: ' + h), { code: 'ENOTFOUND' })));
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  let o = a[0];
  if (Array.isArray(o)) o = o[0];
  let host, port;
  if (o && typeof o === 'object') { host = o.host; port = o.port; if (o.path) return connect.apply(this, a); }
  else { port = o; host = typeof a[1] === 'string' ? a[1] : undefined; }
  if (!loop(host)) { note('connect', host + ':' + port); process.nextTick(() => this.destroy(Object.assign(new Error('blocked by test guard'), { code: 'ECONNREFUSED' }))); return this; }
  return connect.apply(this, a);
};
const send = dgram.Socket.prototype.send;
dgram.Socket.prototype.send = function (...a) {
  const host = a.find(x => typeof x === 'string' && !/^\\d+$/.test(x) && a.indexOf(x) > 1);
  if (host && !loop(host)) { note('udp', host); const cb = a.find(x => typeof x === 'function'); if (cb) process.nextTick(() => cb(new Error('blocked by test guard'))); return; }
  return send.apply(this, a);
};
const allowed = c => { const s = String(c); return s === process.execPath || /^tasklist(\\.exe)?$/i.test(s) || /\\btasklist(\\.exe)?\\b/i.test(s) && !/[;&|]/.test(s.replace(/tasklist \\/fo csv \\/nh/i, '')); };
for (const fn of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  const orig = cp[fn];
  cp[fn] = function (cmd, ...r) {
    if (fn === 'fork' || allowed(cmd)) return orig.call(cp, cmd, ...r);
    note('spawn', fn + ' ' + cmd);
    if (fn.endsWith('Sync')) throw new Error('blocked by test guard');
    const child = new (require('events'))(); child.stdout = child.stderr = new (require('events'))(); child.stdin = { write() {}, end() {}, on() {} }; child.kill = () => {}; child.pid = 0;
    process.nextTick(() => child.emit('error', new Error('blocked by test guard')));
    return child;
  };
}
`;

// ------------------------------------------------------------------ scratch tree + server
const MOD_LUA = 'forge.settings.declare("godmode", { enabled = { type = "bool", default = true, label = "God mode" } }, { label = "God mode" })\nforge.log("hello")\n';
function buildTree(work) {
  const game = path.join(work, 'game'), data = path.join(work, 'data');
  fs.rmSync(work, { recursive: true, force: true });
  for (const b of ['Win32', 'Win64']) {
    const forge = path.join(game, 'Binaries', b, 'ForgeMods');
    fs.mkdirSync(path.join(forge, 'mods'), { recursive: true });
    fs.writeFileSync(path.join(forge, 'forge.ini'), '[Forge]\r\nBridge=0\r\nStructs=1\r\n');
    fs.writeFileSync(path.join(forge, 'mods', 'godmode.lua'), MOD_LUA);
    fs.writeFileSync(path.join(forge, 'mods', 'other.lua'), 'forge.log("other")\n');
    fs.writeFileSync(path.join(game, 'Binaries', b, 'sentinel.txt'), 'outside ' + b);
  }
  fs.mkdirSync(data, { recursive: true });
  for (const rel of ['UDKGame/CookedPCConsole/Startup_INT.upk', 'UDKGame/Config/UDKDundef.ini']) {
    const dst = path.join(game, rel); fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(REAL_GAME, rel), dst); // read-only copy of the real files; the real tree is never written
  }
  fs.writeFileSync(path.join(game, 'UDKGame', 'Config', 'sentinel.ini'), 'outside config');
  // canaries OUTSIDE game and data: nothing the server does may touch them
  const canary = path.join(work, 'canary');
  fs.mkdirSync(canary, { recursive: true });
  fs.writeFileSync(path.join(canary, 'secret.txt'), 'do not touch');
  fs.writeFileSync(path.join(work, 'sibling.txt'), 'do not touch');
  return { game, data, canary };
}

// Hash of every file under dir: { relative path: sha1 }. Optionally skips directories by relative prefix.
function snapshot(dir, skip = []) {
  const out = {};
  const crypto = require('crypto');
  (function walk(d) {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const f = path.join(d, e.name), rel = path.relative(dir, f).replace(/\\/g, '/');
      if (skip.some(s => rel === s || rel.startsWith(s + '/'))) continue;
      if (e.isDirectory()) { out[rel + '/'] = 'dir'; walk(f); }
      else { try { out[rel] = crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex'); } catch { out[rel] = 'unreadable'; } }
    }
  })(dir);
  return out;
}
function diff(a, b) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) out.push((a[k] === undefined ? '+ ' : b[k] === undefined ? '- ' : '~ ') + k);
  return out.sort();
}

// The server runs from a COPY of the tool (server, web, packages, docs text, VERSION) inside the work dir: routes such as
// /api/workshop/index/generate write next to the tool's own files, and the real project must never be touched or change under a test.
function copyTool(work) {
  const dst = path.join(work, 'tool');
  const keep = rel => !/^docs[\\/](site|screenshots|site-index)/.test(rel) && !/\.(png|jpg|gif|exe|dll|zip)$/i.test(rel);
  for (const d of ['server', 'web', 'packages', 'docs', 'scripts']) {
    fs.cpSync(path.join(ROOT, d), path.join(dst, d), { recursive: true, filter: s => keep(path.relative(ROOT, s)) });
  }
  fs.copyFileSync(path.join(ROOT, 'VERSION'), path.join(dst, 'VERSION'));
  return dst;
}

function startScratch({ work, port = 8806, env = {}, fakeRunning = false, timeout = 120000 }) {
  const tree = buildTree(work);
  const tool = copyTool(work);
  const guard = path.join(work, 'guard.js'), guardLog = path.join(work, 'guard.log');
  fs.writeFileSync(guard, GUARD_SOURCE); fs.writeFileSync(guardLog, '');
  const e = {
    ...process.env, DD_GAME: tree.game, DD_DATA: tree.data, PORT: String(port), FORGE_GUARD_LOG: guardLog,
    NODE_OPTIONS: ((process.env.NODE_OPTIONS || '') + ' --require ' + JSON.stringify(guard.replace(/\\/g, '/'))).trim(), ...env,
  };
  if (fakeRunning) { e.DD_FAKE_RUNNING = '1'; delete e.DD_IGNORE_RUNNING_GAME; } else { e.DD_IGNORE_RUNNING_GAME = '1'; delete e.DD_FAKE_RUNNING; }
  const s = { ...tree, tool, port, work, guardLog, out: '', child: null };
  s.guardEvents = () => fs.readFileSync(guardLog, 'utf8').split(/\r?\n/).filter(Boolean);
  s.ready = new Promise((resolve, reject) => {
    s.child = spawn(process.execPath, ['--max-old-space-size=4096', path.join(tool, 'server', 'server.js')], { env: e, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const on = d => { s.out += d; if (s.out.length > 2e6) s.out = s.out.slice(-1e6); if (/Mod tool ready/.test(s.out)) resolve(); };
    s.child.stdout.on('data', on); s.child.stderr.on('data', on);
    s.child.on('exit', c => { s.exited = c; reject(new Error('server exited ' + c + '\n' + s.out.slice(-2000))); });
    setTimeout(() => reject(new Error('server start timeout\n' + s.out.slice(-2000))), timeout);
  });
  s.ready.catch(() => {});
  // low-level request: raw control of method, path, headers and body (string or Buffer)
  s.raw = (method, p, { headers = {}, body, host = 'localhost:' + port, timeout: ms = 15000 } = {}) => new Promise(resolve => {
    const http = require('http');
    const h = { ...(host === null ? {} : { host }), ...headers };
    const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    if (payload) h['content-length'] = payload.length;
    const t0 = Date.now();
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: h, setHost: false }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks), type = String(res.headers['content-type'] || '');
        let data = buf;
        if (/json/.test(type)) { try { data = JSON.parse(buf.toString('utf8')); } catch { data = buf.toString('utf8'); } } else if (/text|javascript|svg/.test(type)) data = buf.toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, data, ms: Date.now() - t0, bytes: buf.length });
      });
    });
    r.setTimeout(ms, () => { r.destroy(); resolve({ status: 0, timeout: true, ms: Date.now() - t0 }); });
    r.on('error', err => resolve({ status: 0, error: err.code || err.message, ms: Date.now() - t0 }));
    if (payload) r.write(payload);
    r.end();
  });
  s.get = (p, o) => s.raw('GET', p, o);
  s.post = (p, body, o = {}) => s.raw('POST', p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) }, body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  s.alive = () => s.child.exitCode === null && s.exited === undefined;
  s.stop = () => new Promise(resolve => {
    if (!s.child || s.child.exitCode !== null) return resolve();
    s.child.removeAllListeners('exit'); s.child.once('exit', resolve); s.child.kill();
    setTimeout(resolve, 5000);
  });
  return s;
}

// ------------------------------------------------------------------ runtime probe
// "no such route" as the servers answer it: the core 404, or an extension's own 400 for an unknown sub-route
const isMissing = r => !!r.data && typeof r.data === 'object' && ((r.status === 404 && r.data.error === 'not found') || (r.status === 400 && /^Unknown (\w+ )*route/i.test(r.data.error || '')));
async function probe(s, routes) {
  const rows = [];
  for (const { route, files } of routes) {
    const g = await s.get(route + (route.includes('?') ? '&' : '?') + 'build=32');
    const p = await s.post(route, {});
    const methods = [];
    if (!isMissing(g) && g.status !== 0 && !(g.status === 404 && typeof g.data === 'string')) methods.push('GET');
    if (!isMissing(p) && p.status !== 0 && p.status !== 405) methods.push('POST');
    rows.push({ route, files, methods, get: g.status, post: p.status, class: methods.length ? classify(route, methods) : 'not served', network: NETWORK.test(route) });
  }
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const routes = staticRoutes();
  let rows = routes.map(r => ({ route: r.route, files: r.files, methods: [], class: '?' }));
  if (args.includes('--runtime')) {
    const work = path.resolve(opt('--runtime') || '');
    if (!opt('--runtime') || work.toLowerCase().startsWith(REAL_GAME.toLowerCase() + path.sep)) { console.error('usage: --runtime <work dir outside the game folder>'); process.exit(2); }
    const s = startScratch({ work, port: +(opt('--port') || 8806) });
    try { await s.ready; rows = await probe(s, routes); }
    finally { await s.stop(); }
  }
  if (args.includes('--json')) return console.log(JSON.stringify(rows, null, 1));
  if (args.includes('--markdown')) {
    console.log('| Route | Methods | Class | Source |\n|---|---|---|---|');
    for (const r of rows) console.log(`| \`${r.route}\` | ${r.methods.join(', ') || '-'} | ${r.class}${r.network ? ' (network)' : ''} | ${r.files.map(f => f.replace('server/', '')).join(', ')} |`);
    return;
  }
  const counts = {};
  for (const r of rows) counts[r.class] = (counts[r.class] || 0) + 1;
  for (const r of rows) console.log(`${r.class.padEnd(11)} ${(r.methods.join('+') || '-').padEnd(9)} ${r.route}${r.network ? '   [network]' : ''}   (${r.files.map(f => path.basename(f)).join(', ')})`);
  console.log(`\n${rows.length} candidate routes: ` + Object.entries(counts).map(([k, v]) => v + ' ' + k).join(', '));
}

module.exports = { staticRoutes, startScratch, buildTree, snapshot, diff, probe, classify, isMissing, GUARD_SOURCE, ROOT, REAL_GAME };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
