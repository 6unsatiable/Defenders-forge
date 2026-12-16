'use strict';
/*
 * Security tests of the Mod Tool's HTTP API and its file handling. Real server on a scratch game tree (work dir OUTSIDE the game
 * folder, spare ports), run from a COPY of the tool, behind an outbound-network guard. No network, no game.
 *
 *   node tests/security-tests.js <work dir outside the game> [--port 8808] [--quick]     (uses port and port+1)
 *
 * Covers (see docs/security.md): DNS rebinding (Host), CSRF (content type, Origin, methods), no CORS, response hardening headers,
 * request size limits and stalled clients, file-name validation (traversal, device names, streams, long and odd names) on the mod
 * routes, hostile .forgemod packages (zip tricks), refusal of game-folder writes while the game runs (DD_FAKE_RUNNING), no shell
 * execution (injection marker files, child-process allow list), the outbound guard itself, and static source rules.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const net = require('net');
const A = require('../scripts/audit-routes');

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--port'].includes(args[i - 1])) || '');
const PORT = +(opt('--port') || 8808);
const QUICK = args.includes('--quick');
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/security-tests.js <work dir outside the game> [--port n] [--quick]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(A.REAL_GAME.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''}`); }
  return !!ok;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errOf = r => (r && r.data && r.data.error) || '';

// ---------------------------------------------------------------- zip builder with forgeable fields (for hostile packages)
const CRCT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRCT[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files, { eocdCount, cdOffset, truncate } = {}) {
  const parts = [], central = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    const method = f.method === undefined ? 8 : f.method;
    const body = f.body || (method === 8 ? zlib.deflateRawSync(raw) : raw);
    const crc = f.crc === undefined ? crc32(raw) : f.crc, usize = f.usize === undefined ? raw.length : f.usize;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.flags || 0, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(f.flags || 0, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(usize, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(f.localOffset === undefined ? offset : f.localOffset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(eocdCount === undefined ? files.length : eocdCount, 8); end.writeUInt16LE(eocdCount === undefined ? files.length : eocdCount, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(cdOffset === undefined ? offset : cdOffset, 16);
  const all = Buffer.concat([...parts, cd, end]);
  return truncate ? all.subarray(0, all.length - truncate) : all;
}
const MANIFEST = (o = {}) => Buffer.from(JSON.stringify({ format: 1, id: 'sec-test', name: 'Security test', version: '1.0', author: 'test', mods: ['sec_mod'], loader: 1, ...o }));
const PKG = (o = {}, src = 'forge.log("hi")\n', extra = []) => zip([{ name: 'mod.json', data: MANIFEST(o) }, { name: 'mods/sec_mod.lua', data: src }, ...extra]);
const b64 = b => b.toString('base64');

async function main() {
  console.log('Work dir:', WORK);
  const s = A.startScratch({ work: path.join(WORK, 'normal'), port: PORT });
  const fr = A.startScratch({ work: path.join(WORK, 'running'), port: PORT + 1, fakeRunning: true });
  try { await Promise.all([s.ready, fr.ready]); } catch (e) { console.log('FAIL servers did not start: ' + e.message); process.exit(1); }
  const routes = A.staticRoutes().map(r => r.route);
  const FORGE = b => path.join(s.game, 'Binaries', 'Win' + b, 'ForgeMods');
  const gameTree = () => A.snapshot(s.game);
  const outsideCanary = () => A.snapshot(path.join(s.work, 'canary'));
  const pwn = path.join(s.canary, 'pwn.txt');

  begin('baseline');
  let r = await s.get('/api/items');
  check('scratch server answers', r.status === 200 && Array.isArray(r.data.items), r.status);
  check('route list found', routes.length > 150, routes.length);
  check('server runs from a copy of the tool (the real project is not touched)', s.tool.startsWith(WORK) && !s.tool.startsWith(A.ROOT), s.tool);

  // ================================================================ DNS rebinding
  begin('DNS rebinding: wrong Host is refused on every route');
  const badHosts = [`evil.example:${PORT}`, 'localhost', `localhost:${PORT}.evil.example`, `127.0.0.1.evil.example:${PORT}`, `localhost:${PORT + 7}`, `localhost:${PORT}@evil.example`, '', `[::1]:${PORT}`, `LOCALHOST.evil:${PORT}`];
  let leaked = [];
  for (const route of routes) {
    for (const host of QUICK ? badHosts.slice(0, 4) : badHosts) {
      const g = await s.get(route, { host }), p = await s.post(route, {}, { host });
      if (g.status !== 403) leaked.push('GET ' + route + ' Host:' + host + ' -> ' + g.status);
      if (p.status !== 403) leaked.push('POST ' + route + ' Host:' + host + ' -> ' + p.status);
    }
  }
  check(`${routes.length} routes x ${QUICK ? 4 : badHosts.length} hostile Host values x GET and POST all answer 403`, !leaked.length, leaked.slice(0, 5));
  r = await s.raw('GET', '/api/items', { host: null });
  check('no Host header at all is refused', r.status === 403 || r.status === 400, r.status);
  for (const p of ['/', '/index.html', '/nothing.png', '/api/nothing']) {
    r = await s.get(p, { host: 'evil.example:' + PORT });
    check('static / unknown path with a wrong Host: 403 ' + p, r.status === 403, r.status);
  }
  r = await s.get('/api/items', { host: `127.0.0.1:${PORT}` });
  check('Host 127.0.0.1:port works', r.status === 200, r.status);
  r = await s.get('/api/items', { host: `localhost:${PORT}` });
  check('Host localhost:port works', r.status === 200, r.status);
  // the rebinding check must hold for the response body as well: nothing about the game is in a refusal
  r = await s.get('/api/items', { host: 'evil.example:' + PORT });
  check('a refusal carries no data', JSON.stringify(r.data).length < 200, r.data);

  // ================================================================ CSRF
  begin('CSRF: content type, Origin and methods on every POST route');
  const wrongTypes = ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain;application/json', 'application/xml', 'text/html'];
  leaked = [];
  for (const route of routes) {
    for (const ct of QUICK ? wrongTypes.slice(0, 3) : wrongTypes) {
      const x = await s.raw('POST', route, { headers: { 'content-type': ct }, body: '{}' });
      if (x.status !== 403) leaked.push(route + ' ' + ct + ' -> ' + x.status);
    }
    const none = await s.raw('POST', route, { body: '{}' });
    if (none.status !== 403) leaked.push(route + ' no content type -> ' + none.status);
  }
  check('POST without a JSON content type is 403 everywhere ("simple" cross-site form posts cannot reach any route)', !leaked.length, leaked.slice(0, 5));
  const evilOrigins = ['https://evil.example', 'http://evil.example', 'null', `http://localhost:${PORT}.evil.example`, `http://localhost:${PORT}@evil.example`, `http://127.0.0.1:${PORT}.evil.example`, 'http://localhost', `https://localhost:${PORT}`, 'file://', 'http://http://localhost:' + PORT, `evil://localhost:${PORT}`];
  leaked = [];
  for (const route of ['/api/mods/toggle', '/api/mods/install', '/api/install', '/api/save', '/api/settings/set', '/api/play/tunnel/host', '/api/devtools/console/run', '/api/packs/install', '/api/edit', ...(QUICK ? [] : routes)]) {
    for (const origin of evilOrigins) {
      const x = await s.post(route, {}, { headers: { origin } });
      if (x.status !== 403) leaked.push(route + ' Origin:' + origin + ' -> ' + x.status);
    }
  }
  check('POST from a foreign Origin is 403 (a page on another site cannot drive the tool)', !leaked.length, leaked.slice(0, 5));
  for (const origin of [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]) {
    r = await s.post('/api/mods/toggle', {}, { headers: { origin } });
    check('same-origin POST is accepted (reaches the handler): ' + origin, r.status === 400 && /name/i.test(errOf(r)), r.data);
  }
  for (const m of ['PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'CONNECT']) {
    r = await s.raw(m, '/api/mods/delete', { headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: m === 'OPTIONS' || m === 'TRACE' ? undefined : '{"name":"godmode"}' });
    check(`${m} is not an accepted method (status ${r.status})`, [0, 400, 403, 404, 405].includes(r.status) && !fs.existsSync(path.join(FORGE('32'), 'mods-removed')), r.status);
  }
  r = await s.raw('OPTIONS', '/api/mods/delete', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
  check('CORS preflight is not granted', !r.headers || !Object.keys(r.headers).some(h => /^access-control-allow/i.test(h)), r.headers);
  check('the mod the preflight asked about still exists', fs.existsSync(path.join(FORGE('32'), 'mods', 'godmode.lua')));

  begin('no CORS headers and hardening headers on responses');
  let cors = [], hdr = [];
  const sample = [...routes.filter((_, i) => i % 3 === 0), '/', '/index.html', '/api/nothing', '/nothing.png'];
  for (const route of sample) {
    for (const x of [await s.get(route, { headers: { origin: 'https://evil.example' } }), await s.post(route, {}, { headers: { origin: 'https://evil.example' } })]) {
      if (x.headers && Object.keys(x.headers).some(h => /^access-control-/i.test(h))) cors.push(route);
    }
  }
  check('no Access-Control-* header on any sampled response', !cors.length, cors.slice(0, 5));
  for (const [label, x] of [['API json', await s.get('/api/items')], ['page', await s.get('/')], ['404', await s.get('/api/nothing')], ['403', await s.get('/api/items', { host: 'evil.example' })], ['400', await s.post('/api/mods/toggle', {})]]) {
    const h = x.headers || {};
    const need = { 'x-content-type-options': /nosniff/i, 'x-frame-options': /deny/i, 'referrer-policy': /no-referrer/i, 'content-security-policy': /frame-ancestors 'none'/ };
    for (const [k, re] of Object.entries(need)) if (!re.test(h[k] || '')) hdr.push(`${label}: ${k} = ${h[k]}`);
    if (label !== 'page' && !/no-store|no-cache/.test(h['cache-control'] || '')) hdr.push(`${label}: cache-control = ${h['cache-control']}`);
  }
  check('X-Content-Type-Options, X-Frame-Options, Referrer-Policy, CSP frame-ancestors, no-store on every kind of response', !hdr.length, hdr.slice(0, 6));
  r = await s.get('/');
  check('the CSP does not allow inline or remote scripts', /script-src 'self'(;|$)/.test(r.headers['content-security-policy'] || '') && !/script-src[^;]*unsafe-inline/.test(r.headers['content-security-policy'] || ''), r.headers['content-security-policy']);

  // ================================================================ static files and paths
  begin('static file paths cannot leave web/');
  const secret = fs.readFileSync(path.join(s.tool, 'server', 'server.js'), 'utf8').slice(0, 60);
  const paths = ['/..%2f..%2fserver%2fserver.js', '/%2e%2e/%2e%2e/server/server.js', '/..%5cserver%5cserver.js', '/%2e%2e%5cserver%5cserver.js', '/web/../server/server.js', '/../server/server.js', '/....//server/server.js',
    '/server.js', '/server/server.js', '/%00', '/index.html%00.js', '/..%252fserver%252fserver.js', '/index.html::$DATA', '/CON', '/nul', '/aux.html', '/com1', '/PRN', '/lpt1.txt', '/%c0%ae%c0%ae/server/server.js', '/\\..\\server\\server.js',
    '/data/edits.json', '/package.json', '/VERSION', '/.git/config', '/ui.css%00'];
  for (const p of paths) {
    const x = await s.get(p, { headers: { accept: '*/*' } });
    const body = typeof x.data === 'string' ? x.data : Buffer.isBuffer(x.data) ? x.data.toString('utf8') : JSON.stringify(x.data);
    check(`GET ${p} does not serve a file outside web/ (status ${x.status}${x.timeout ? ' TIMEOUT' : ''})`, !x.timeout && x.status !== 0 && !body.includes(secret) && !/DD_GAME|createServer/.test(body), body.slice(0, 80));
  }
  r = await s.get('/api/items');
  check('server alive after path probes', r.status === 200);

  // ================================================================ size limits and stalled clients
  begin('request size limits and stalled clients');
  const six = '{"name":"godmode","source":"' + 'x'.repeat(6 * 1024 * 1024) + '"}';
  const before = gameTree();
  r = await s.post('/api/mods/save', six, { timeout: 30000 });
  check('a 6 MB body is refused (413) or the connection is closed', r.status === 413 || r.status === 400 || r.status === 0, r.status);
  check('the oversized body wrote nothing', !A.diff(before, gameTree()).length, A.diff(before, gameTree()).slice(0, 5));
  const huge = '{"a":"' + 'y'.repeat(40 * 1024 * 1024) + '"}';
  r = await s.post('/api/rules', huge, { timeout: 60000 });
  check('a 40 MB body is refused without being buffered whole (status ' + r.status + ')', [0, 400, 413].includes(r.status), r.status);
  r = await s.get('/api/items');
  check('server alive after the oversized bodies', r.status === 200);
  r = await s.post('/api/mods/save', JSON.stringify({ name: 'godmode', source: 'x'.repeat(300 * 1024) }));
  check('a body inside the global limit but over the mod size limit is refused by the mod rule', r.status === 400 && /limit|KB/i.test(errOf(r)), r.data);
  const url = '/api/items?' + 'a=b&'.repeat(30000);
  r = await s.get(url);
  check('a 120 KB URL is refused cleanly (status ' + r.status + ')', [0, 400, 404, 414, 431].includes(r.status) && !r.timeout, r.status);
  // stalled clients: connections that announce a body and never send it must not block other requests
  const stalls = [];
  for (let i = 0; i < 60; i++) {
    const c = net.connect(PORT, '127.0.0.1');
    c.on('error', () => {});
    c.write(`POST /api/mods/save HTTP/1.1\r\nHost: localhost:${PORT}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"na`);
    stalls.push(c);
  }
  await sleep(300);
  const t0 = Date.now();
  r = await s.get('/api/items', { timeout: 8000 });
  check('60 stalled POSTs do not block other requests', r.status === 200 && Date.now() - t0 < 5000, { status: r.status, ms: Date.now() - t0 });
  const slow = net.connect(PORT, '127.0.0.1'); slow.on('error', () => {});
  slow.write(`GET /api/items HTTP/1.1\r\nHost: localhost:${PORT}\r\nX-A: b`); // headers never finished
  await sleep(200);
  r = await s.get('/api/items', { timeout: 8000 });
  check('an unfinished request header does not block other requests', r.status === 200, r.status);
  for (const c of [...stalls, slow]) c.destroy();

  // ================================================================ names
  begin('file names on the mod routes: traversal, device names, streams, odd names');
  const badNames = ['../x', '..\\x', '../../canary/pwn', '..\\..\\canary\\pwn', 'a/b', 'a\\b', '/abs', 'C:\\x', 'C:x', '..', '.', '...', 'CON', 'con', 'NUL', 'nul.lua', 'AUX', 'PRN', 'COM1', 'com9', 'LPT1', 'lpt9.lua',
    'sec_mod:evil', 'sec_mod::$DATA', 'sec_mod.', 'sec_mod ', ' sec_mod', 'sec mod', 'sec\tmod', 'sec_mod\u0000', 'sec\u0000_mod', 'sec_mod\r\n', 'sec_mod\n.lua', 'a'.repeat(101), '', ' ', 'x'.repeat(5000),
    '%2e%2e%2fx', '..%2f..%2fx', 'sec_mod/../x', '\u202esec_mod', 'sec_mod\u202e', '\uff53ec_mod', '\u{1F600}', '*', '?', '<x>', '|', '"x"', 'a;calc', 'a&calc', '$(calc)', '`calc`',
    null, 0, 123, true, [], ['sec_mod'], {}, { name: 'sec_mod' }];
  const before2 = gameTree(), canary0 = outsideCanary();
  let accepted = [], oddStatus = [];
  const calls = [['/api/mods/install', n => ({ name: n, source: 'forge.log("x")', build: '32' })], ['/api/mods/save', n => ({ name: n, source: 'forge.log("x")' })], ['/api/mods/delete', n => ({ name: n })],
    ['/api/mods/toggle', n => ({ name: n, enabled: false })], ['/api/mods/copy', n => ({ name: n, overwrite: true })]];
  for (const n of badNames) {
    for (const [route, mk] of calls) { const x = await s.post(route, mk(n)); if (x.status === 200) accepted.push(route + ' ' + JSON.stringify(n).slice(0, 40)); else if (x.status !== 400) oddStatus.push(route + ' ' + JSON.stringify(n).slice(0, 30) + ' ' + x.status); }
    if (typeof n === 'string') { const g = await s.get('/api/mods/source?name=' + encodeURIComponent(n)); if (g.status === 200) accepted.push('source ' + JSON.stringify(n).slice(0, 40)); }
  }
  check('no hostile name is accepted by install / save / delete / toggle / copy / source', !accepted.length, accepted.slice(0, 6));
  check('hostile names answer 400 (not a crash or a 5xx)', !oddStatus.length, oddStatus.slice(0, 6));
  check('nothing in the game folder changed', !A.diff(before2, gameTree()).length, A.diff(before2, gameTree()).slice(0, 8));
  check('nothing was written beside the game (canary)', !A.diff(canary0, outsideCanary()).length && !fs.existsSync(pwn));
  for (const bad of ['3', '../Win32', '32\u0000', '64 ', 'x', [], {}, 'Win32', '..']) {
    const x = await s.get('/api/mods?build=' + encodeURIComponent(typeof bad === 'string' ? bad : JSON.stringify(bad)));
    check('unknown build refused: ' + JSON.stringify(bad), x.status === 400, x.status);
  }
  // positive control: a proper name works and everything stays inside ForgeMods
  r = await s.post('/api/mods/install', { name: 'good_mod', source: '-- good\nforge.log("hi")\n' });
  check('control: a normal name installs', r.status === 200 && fs.existsSync(path.join(FORGE('32'), 'mods', 'good_mod.lua')), r.data);
  r = await s.post('/api/mods/install', { name: 'good_mod', source: 'x=1' });
  check('control: installing over an existing mod needs overwrite', r.status === 400 && r.data.overridable === 'overwrite', r.data);
  r = await s.post('/api/mods/delete', { name: 'good_mod' });
  check('control: delete moves the file to mods-removed (not erased)', r.status === 200 && fs.readdirSync(path.join(FORGE('32'), 'mods-removed')).some(f => f.startsWith('good_mod.')), r.data);
  r = await s.post('/api/mods/install', { name: 'bad_mod', source: 'os.execute("calc")\n' });
  check('a mod using os.execute needs an explicit acceptRisk', r.status === 400 && r.data.overridable === 'risk' && !fs.existsSync(path.join(FORGE('32'), 'mods', 'bad_mod.lua')), r.data);
  r = await s.post('/api/mods/install', { name: 'nul_mod', source: 'a\u0000b' });
  check('NUL bytes in a mod are refused', r.status === 400, r.data);
  r = await s.post('/api/mods/install', { name: 'big_mod', source: '-- ' + 'x'.repeat(210 * 1024) });
  check('a mod over 200 KB is refused', r.status === 400, r.data);
  // symlink / junction: a mod name must never lead out of the folder through a link
  try {
    fs.symlinkSync(path.join(s.canary, 'secret.txt'), path.join(FORGE('32'), 'mods', 'linked.lua'));
    const x = await s.get('/api/mods/source?name=linked'), y = await s.post('/api/mods/save', { name: 'linked', source: 'x=1' });
    check('a mod file that is a symlink is not read or written through', x.status === 400 && y.status === 400 && fs.readFileSync(path.join(s.canary, 'secret.txt'), 'utf8') === 'do not touch', { x: x.status, y: y.status });
    fs.unlinkSync(path.join(FORGE('32'), 'mods', 'linked.lua'));
  } catch (e) { console.log('  (symlink test skipped: ' + e.code + ')'); }

  // ================================================================ packages
  begin('hostile .forgemod packages');
  const treeP = gameTree();
  const cases = [
    ['path traversal entry', zip([{ name: 'mod.json', data: MANIFEST() }, { name: 'mods/sec_mod.lua', data: 'x=1' }, { name: 'mods/../../../../canary/pwn.lua', data: 'x=1' }])],
    ['traversal as manifest-listed mod', PKG({ mods: ['../../../canary/pwn'] })],
    ['backslash name', PKG({ mods: ['..\\..\\canary\\pwn'] })],
    ['absolute entry', zip([{ name: 'mod.json', data: MANIFEST() }, { name: 'C:/pwn.lua', data: 'x=1' }])],
    ['entry outside mods/', zip([{ name: 'mod.json', data: MANIFEST() }, { name: 'mods/sec_mod.lua', data: 'x=1' }, { name: 'dinput8.dll', data: 'MZ' }])],
    ['stream entry name', zip([{ name: 'mod.json', data: MANIFEST() }, { name: 'mods/sec_mod.lua:evil', data: 'x=1' }])],
    ['id with path', PKG({ id: '../evil' })], ['id uppercase', PKG({ id: 'Evil' })], ['id with space', PKG({ id: 'a b' })],
    ['version with command', PKG({ version: '1.0; calc' })], ['format 2', PKG({ format: 2 })], ['mods not a list', PKG({ mods: 'sec_mod' })], ['61 mods', PKG({ mods: Array.from({ length: 61 }, (_, i) => 'm' + i) })],
    ['depends hostile', PKG({ depends: ['../x'] })], ['name 10 KB', PKG({ name: 'n'.repeat(10000) })],
    ['not a zip', Buffer.from('this is not a zip file at all')], ['empty', Buffer.alloc(0)], ['truncated zip', PKG({}, 'x=1', []).subarray(0, 50)],
    ['truncated end record', zip([{ name: 'mod.json', data: MANIFEST() }], { truncate: 10 })],
    ['entry count lie (65535)', zip([{ name: 'mod.json', data: MANIFEST() }], { eocdCount: 65535 })],
    ['central directory offset lie', zip([{ name: 'mod.json', data: MANIFEST() }], { cdOffset: 0xfffffff0 })],
    ['local header offset lie', zip([{ name: 'mod.json', data: MANIFEST(), localOffset: 0x7fffffff }])],
    ['declared size lie (huge)', zip([{ name: 'mod.json', data: MANIFEST(), usize: 0x7fffffff }])],
    ['declared size small, real data large (inflate bomb)', zip([{ name: 'mod.json', data: MANIFEST() }, { name: 'mods/sec_mod.lua', data: Buffer.alloc(0), body: zlib.deflateRawSync(Buffer.alloc(30 * 1024 * 1024)), usize: 10, crc: 0 }])],
    ['bomb inside the size limit x 60', zip([{ name: 'mod.json', data: MANIFEST({ mods: Array.from({ length: 59 }, (_, i) => 'm' + i) }) }, ...Array.from({ length: 59 }, (_, i) => ({ name: `mods/m${i}.lua`, data: Buffer.alloc(190 * 1024, 32) }))])],
    ['wrong CRC', zip([{ name: 'mod.json', data: MANIFEST(), crc: 1234 }])],
    ['encrypted flag', zip([{ name: 'mod.json', data: MANIFEST(), flags: 1 }])], ['unknown compression 99', zip([{ name: 'mod.json', data: MANIFEST(), method: 99, body: Buffer.from('xx') }])],
    ['202 entries', zip([{ name: 'mod.json', data: MANIFEST() }, ...Array.from({ length: 201 }, (_, i) => ({ name: 'mods/e' + i + '.lua', data: 'x' }))])],
    ['NUL byte in the mod', PKG({}, 'x=1\u0000y=2')], ['mod listed but missing', zip([{ name: 'mod.json', data: MANIFEST() }])], ['unlisted mod file', PKG({}, 'x=1', [{ name: 'mods/extra.lua', data: 'x=1' }])],
    ['manifest is not JSON', zip([{ name: 'mod.json', data: '{not json' }])], ['manifest is an array', zip([{ name: 'mod.json', data: '[]' }])], ['manifest __proto__', zip([{ name: 'mod.json', data: '{"__proto__":{"id":"x"},"format":1}' }])],
    ['no manifest', zip([{ name: 'mods/sec_mod.lua', data: 'x=1' }])],
    ['over 3 MB', Buffer.alloc(3 * 1024 * 1024 + 10, 1)],
  ];
  let pbad = [];
  for (const [label, buf] of cases) {
    for (const route of ['/api/packs/inspect', '/api/packs/install']) {
      const x = await s.post(route, { data: b64(buf), acceptRisk: true, overwrite: true, build: '32' }, { timeout: 30000 });
      if (x.status !== 400) pbad.push(`${label} @ ${route}: ${x.status} ${errOf(x).slice(0, 60)}`);
    }
  }
  check(`${cases.length} hostile packages are all refused with 400 by inspect and install`, !pbad.length, pbad.slice(0, 6));
  for (const bad of [null, 0, [], {}, 'not base64!!!', '@@@@', 'AAAA'.repeat(100), { x: 1 }]) {
    const x = await s.post('/api/packs/inspect', { data: bad });
    check('package data of the wrong type / not base64 is refused: ' + JSON.stringify(bad).slice(0, 30), x.status === 400, x.status);
  }
  check('no hostile package wrote anything (game tree, canary)', !A.diff(treeP, gameTree()).length && !fs.existsSync(pwn), A.diff(treeP, gameTree()).slice(0, 6));
  r = await s.post('/api/packs/install', { data: b64(PKG({}, 'os.execute("calc")\n')) });
  check('a package whose mod uses os.execute needs acceptRisk', r.status === 400 && r.data.overridable === 'risk' && !fs.existsSync(path.join(FORGE('32'), 'mods', 'sec_mod.lua')), r.data);
  r = await s.post('/api/packs/install', { data: b64(PKG()) });
  check('control: a valid package installs only its listed mod', r.status === 200 && fs.existsSync(path.join(FORGE('32'), 'mods', 'sec_mod.lua')) && r.data.installed.join() === 'sec_mod', r.data);
  r = await s.post('/api/packs/install', { data: b64(PKG({ id: 'constructor' }, 'forge.log("c")\n')), overwrite: true });
  check('a package called "constructor" / other Object.prototype names behaves like any id (no 5xx, clean answer)', r.status === 200 || (r.status === 400 && !/Cannot read|undefined/.test(errOf(r))), r.data);
  r = await s.post('/api/packs/uninstall', { id: 'sec-test' });
  check('control: uninstall removes the package mods (moved aside)', r.status === 200, r.data);
  r = await s.post('/api/packs/uninstall', { id: '__proto__' });
  check('uninstalling "__proto__" is a clean refusal', r.status === 400, r.data);
  r = await s.post('/api/packs/export', { id: 'x1', name: 'x', version: '1.0', mods: ['../../../canary/secret'] });
  check('export of a mod list with a traversal name is refused', r.status === 400, r.data);
  r = await s.post('/api/workshop/import', { path: path.join(s.canary, 'secret.txt') });
  check('workshop import of a non-.forgemod path is refused', r.status === 400 && /forgemod/i.test(errOf(r)), r.data);
  fs.writeFileSync(path.join(s.canary, 'fake.forgemod'), 'not a zip');
  r = await s.post('/api/workshop/import', { path: path.join(s.canary, 'fake.forgemod') });
  check('workshop import of a .forgemod that is not a package is refused and the file is untouched', r.status === 400 && fs.readFileSync(path.join(s.canary, 'fake.forgemod'), 'utf8') === 'not a zip', r.data);
  for (const bad of ['\\\\evil\\share\\x.forgemod', 'C:\\Windows\\x.forgemod', '../../x.forgemod', 'x.forgemod\u0000.txt', 'con.forgemod', 'http://evil.example/x.forgemod']) {
    r = await s.post('/api/workshop/import', { path: bad });
    check('workshop import path refused or missing: ' + JSON.stringify(bad), r.status === 400, r.status);
  }

  // ================================================================ no shell, no stray processes, guard control
  begin('no shell execution: injection markers on every route');
  const marker = ['& echo pwned > "' + pwn + '" &', '; echo pwned > "' + pwn + '"', '| echo pwned > "' + pwn + '"', '$(echo pwned > "' + pwn + '")', '`echo pwned > ' + pwn + '`', '"; echo pwned > "' + pwn + '"; "', '\n echo pwned > "' + pwn + '"\n', "' & echo pwned > '" + pwn + "' & '"];
  const names = ['build', 'name', 'id', 'file', 'path', 'mod', 'key', 'value', 'code', 'url', 'host', 'text', 'source', 'cmd', 'level', 'map', 'pack', 'lang', 'profile', 'preset', 'lib', 'hero', 'q', 'filename', 'title', 'author', 'description', 'version', 'enemy', 'template'];
  for (const m of QUICK ? marker.slice(0, 3) : marker) {
    const body = {}; for (const k of names) body[k] = m;
    for (const route of routes) {
      if (route === '/api/live') continue;
      await s.post(route, body);
      await s.get(route + '?' + names.map(k => k + '=' + encodeURIComponent(m)).join('&'));
    }
  }
  await sleep(500);
  check('no injected command ran (marker file was never created)', !fs.existsSync(pwn));
  const ev = s.guardEvents();
  check('no child process other than node / tasklist was started', !ev.some(e => e.startsWith('spawn ')), ev.filter(e => e.startsWith('spawn ')).slice(0, 5));
  r = await s.post('/api/play/ping', { host: '192.0.2.55', port: 4444 });
  await sleep(300);
  check('guard positive control: a user-requested probe of an outside host was caught and blocked by the test guard', s.guardEvents().some(e => /^connect 192\.0\.2\.55/.test(e)), s.guardEvents().slice(-5));
  console.log('  outbound attempts caught during this section: ' + [...new Set(s.guardEvents().filter(e => /^(dns|connect|udp) /.test(e)))].join(' | '));
  check('server alive', (await s.get('/api/items')).status === 200);

  // ================================================================ game running
  begin('game running: writes to the game folder are refused (DD_FAKE_RUNNING)');
  r = await fr.get('/api/items');
  check('second server up and the game counts as running', r.status === 200);
  const refuse = [
    ['/api/install', {}], ['/api/restore', {}], ['/api/save', { version: 1 }], ['/api/save/undo', {}], ['/api/sync', {}], ['/api/sync/undo', {}], ['/api/savebackup/restore', { build: '32', id: 'x' }],
    ['/api/replay/delete', { build: '32', id: 'x' }], ['/api/devtools/crash/delete', { build: '32', name: 'x' }], ['/api/devtools/scaffold/create', { build: '32', template: 'command', options: {} }], ['/api/devtools/console/bridge', { build: '32', enabled: true }],
    ['/api/wavedit/save', { name: 'x', script: {} }], ['/api/wavedit/deploy', { name: 'x' }], ['/api/wavedit/undeploy', { name: 'x' }], ['/api/wavedit/langs/apply', {}], ['/api/wavedit/langs/restore', {}],
    ['/api/leveledit/install', { name: 'x' }], ['/api/leveledit/uninstall', { name: 'x' }], ['/api/leveledit/runtime/deploy', { name: 'x' }], ['/api/leveledit/runtime/undeploy', { name: 'x' }],
    ['/api/history/restore', { id: 'x' }], ['/api/history/presets/apply', { name: 'x' }], ['/api/history/setup/import', { data: {} }], ['/api/history/updates/install', { id: 'x' }], ['/api/history/wizard/defaults', {}], ['/api/history/wizard/loader', {}], ['/api/history/wizard/starter', {}],
    ['/api/workshop/safe/set', { build: '32', name: 'x', on: true }], ['/api/workshop/safe/disable-all', { build: '32' }], ['/api/workshop/safe/restore', { build: '32' }],
    ['/api/modindex/generate', {}], ['/api/modindex/update/download', {}], ['/api/assets/uninstall', { name: 'x' }], ['/api/buildlib/import', { build: {}, dryRun: false }], ['/api/buildlib/fix', { dryRun: false }],
  ];
  const noRefuse = [];
  for (const [route, body] of refuse) {
    const x = await fr.post(route, body);
    if (!(x.status === 400 && /close .*dungeon defenders|game is running|close the game|while the game/i.test(errOf(x)))) noRefuse.push(route + ' -> ' + x.status + ' ' + errOf(x).slice(0, 70));
  }
  check(`${refuse.length} game-folder write routes answer "close the game first" while it runs`, !noRefuse.length, noRefuse.slice(0, 8));
  // everything else: whatever the bodies are, nothing outside the ForgeMods folders may change
  const frTree0 = A.snapshot(fr.game, ['Binaries/Win32/ForgeMods', 'Binaries/Win64/ForgeMods']);
  const bodies = [{}, { build: '32', name: 'godmode', source: 'x=1', enabled: false, dryRun: false, overwrite: true, acceptRisk: true }, { build: '64', id: 'x', version: 1, data: b64(PKG()), changes: [], items: [], path: '..\\..\\x' }];
  for (const route of routes) { if (route === '/api/live') continue; for (const b of bodies) await fr.post(route, b); }
  const frDiff = A.diff(frTree0, A.snapshot(fr.game, ['Binaries/Win32/ForgeMods', 'Binaries/Win64/ForgeMods']));
  check('with the game running, nothing outside ForgeMods (executables, packages, config, saves) changed on any route', !frDiff.length, frDiff.slice(0, 8));
  const frCanary = A.snapshot(path.join(fr.work, 'canary'));
  check('canary untouched', Object.keys(frCanary).length === 1 && fs.readFileSync(path.join(fr.canary, 'secret.txt'), 'utf8') === 'do not touch');

  // ================================================================ static rules
  begin('source rules');
  const files = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); } else if (e.name.endsWith('.js')) files.push(f); } })(path.join(A.ROOT, 'server'));
  const src = Object.fromEntries(files.map(f => [path.relative(A.ROOT, f).replace(/\\/g, '/'), fs.readFileSync(f, 'utf8')]));
  const uses = Object.entries(src).filter(([, t]) => /require\(['"]child_process['"]\)/.test(t)).map(([f]) => f).sort();
  const allowedProc = ['server/ext/assets-import.js', 'server/ext/leveledit.js', 'server/gamerunning.js', 'server/live.js', 'server/server.js'];
  check('only the known files use child_process (' + allowedProc.join(', ') + ')', uses.every(f => allowedProc.includes(f)), uses.filter(f => !allowedProc.includes(f)));
  const shellCalls = [];
  for (const [f, t] of Object.entries(src)) for (const m of t.matchAll(/(?<![\w.])(exec|execSync)\(([^)]*)\)/g)) if (!/\.exec\(|regex/i.test(t.slice(Math.max(0, m.index - 1), m.index + 1))) shellCalls.push(f + ': ' + m[0].slice(0, 80));
  const dynamic = shellCalls.filter(c => !/execSync\('tasklist \/fo csv \/nh'|execSync\('ps -A -o comm=,args='|exec\(`start "" http:\/\/localhost:\$\{PORT\}`\)/.test(c) && !/\bre\w*\.exec|\/[^/]+\/\w*\.exec/.test(c));
  check('exec / execSync is only used with fixed commands (tasklist, ps, start of the tool page)', !dynamic.length, dynamic.slice(0, 5));
  const shellOpt = Object.entries(src).filter(([, t]) => /shell\s*:\s*true/.test(t)).map(([f]) => f);
  check('no child process is started through a shell (shell: true)', !shellOpt.length, shellOpt);
  const evals = Object.entries(src).filter(([, t]) => /(?<![\w.])eval\(|new Function\(|vm\.runIn|require\(['"]vm['"]\)/.test(t)).map(([f]) => f);
  check('no eval / new Function / vm in the server', !evals.length, evals);
  const corsSrc = Object.entries(src).filter(([, t]) => /Access-Control-Allow/i.test(t)).map(([f]) => f);
  check('the server never sets CORS headers', !corsSrc.length, corsSrc);
  const listen = Object.entries(src).filter(([, t]) => /\.listen\(/.test(t)).map(([f, t]) => f + ': ' + (t.match(/\.listen\([^)]*\)/) || [''])[0]);
  check('the only listening socket is the HTTP server on 127.0.0.1', listen.length === 1 && /127\.0\.0\.1/.test(listen[0]), listen);
  const bindAll = Object.entries(src).filter(([, t]) => /\.(listen|bind)\([^)]*['"](0\.0\.0\.0|::)['"]|\.listen\(\s*(PORT|\d+)\s*\)/.test(t)).map(([f]) => f);
  check('nothing binds to all interfaces', !bindAll.length, bindAll);
  const okReq = s => s.split('require(path.join(dir, f))').join('').replace(/require\(path\.join\(dir, '[\w.-]+\.js'\)\)/g, '');
  const dyn = Object.entries(src).filter(([, t]) => /require\([^'")\s][^)]*\)/.test(okReq(t))).map(([f, t]) => f + ': ' + (okReq(t).match(/require\([^'")\s][^)]*\)/) || [''])[0]);
  check('no require() of a computed path other than the extension loader', !dyn.length, dyn.slice(0, 5));
  const deps = JSON.parse(fs.existsSync(path.join(A.ROOT, 'package.json')) ? fs.readFileSync(path.join(A.ROOT, 'package.json'), 'utf8') : '{}');
  check('no runtime dependencies (supply chain)', !Object.keys(deps.dependencies || {}).length, deps.dependencies);

  for (const c of [s, fr]) await c.stop();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
