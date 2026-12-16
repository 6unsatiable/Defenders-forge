'use strict';
/*
 * Tests for the HTTP layer of server/server.js (server/httpkit.js): security headers, Host / Origin / content-type checks, status
 * codes, static files (ETag, 304, gzip, HEAD, 404 page), request logging, lazy loading of the game package. The server runs
 * against a fake game tree under the work dir whose Startup package is a dummy file, so no game data is needed and the
 * game package is never unpacked (which is itself checked).
 *
 *   node tests/server-tests.js <work dir outside the game> [--port 8811]
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port') || '');
const PORT = +(opt('--port') || 8811);
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/server-tests.js <work dir outside the game> [--port n]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`); }
  return !!ok;
}

const { SECURITY_HEADERS, CSP, HttpError, staticFiles, readJson } = require('../server/httpkit');

// raw request (fetch cannot set Host or send odd methods freely)
function req(method, p, { headers = {}, body, host = `localhost:${PORT}` } = {}) {
  return new Promise((resolve, reject) => {
    let got = false;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { host, ...headers } }, res => {
      got = true;
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', e => { if (!got) reject(e); }); // the server may close the socket while a too-large body is still being sent
    if (body !== undefined) r.write(body);
    r.end();
  });
}
const json = r => { try { return JSON.parse(r.body.toString('utf8')); } catch { return null; } };

(async () => {
  // ------------------------------------------------------------ unit: httpkit
  begin('httpkit units');
  check('CSP has default-src self, no remote, frame-ancestors none', /default-src 'self'/.test(CSP) && /frame-ancestors 'none'/.test(CSP) && !/https?:/.test(CSP) && !/script-src[^;]*unsafe/.test(CSP));
  check('security headers frozen and complete', Object.isFrozen(SECURITY_HEADERS) && ['Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy'].every(h => SECURITY_HEADERS[h]));
  check('HttpError carries status', new HttpError(413, 'x').status === 413 && new HttpError(400, 'x') instanceof Error);
  const dir = path.join(WORK, 'static'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.js'), 'x'.repeat(5000));
  const sf = staticFiles(dir);
  check('staticFiles finds a file and refuses separators / missing', sf.find('a.js') && !sf.find('../a.js') && !sf.find('a\\b') && !sf.find('nope.js') && !sf.find(''));
  const e1 = sf.find('a.js');
  fs.writeFileSync(path.join(dir, 'a.js'), 'y'.repeat(6000));
  check('staticFiles notices an edit (mtime / size)', sf.find('a.js').etag !== e1.etag);
  const feed = (s, limit) => { const { Readable } = require('stream'); const r = Readable.from([Buffer.from(s)]); r.setEncoding = () => r; return readJson(r, limit); };
  check('readJson parses', (await feed('{"a":1}')).a === 1);
  check('readJson empty body is {}', Object.keys(await feed('')).length === 0);
  check('readJson 400 on junk', await feed('{nope').then(() => false, e => e.status === 400));
  check('readJson 413 over the limit', await feed('x'.repeat(100), 10).then(() => false, e => e.status === 413));

  // ------------------------------------------------------------ the real server
  begin('server start (lazy game data)');
  fs.rmSync(path.join(WORK, 'game'), { recursive: true, force: true });
  const GAME = path.join(WORK, 'game'), DATA = path.join(WORK, 'data');
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(path.join(GAME, 'UDKGame', 'CookedPCConsole'), { recursive: true });
  fs.mkdirSync(path.join(GAME, 'UDKGame', 'Config'), { recursive: true });
  fs.mkdirSync(path.join(GAME, 'Binaries', 'Win32', 'ForgeMods', 'mods'), { recursive: true });
  fs.writeFileSync(path.join(GAME, 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk'), Buffer.alloc(64)); // not a package: must never be opened here
  fs.writeFileSync(path.join(GAME, 'UDKGame', 'Config', 'UDKDundef.ini'), '[UDKGame.main]\r\n');
  const env = { ...process.env, DD_GAME: GAME, DD_DATA: DATA, PORT: String(PORT), DD_IGNORE_RUNNING_GAME: '1' };
  const t0 = Date.now();
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), '--log-requests'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const started = await new Promise((resolve, reject) => {
    const on = d => { out += d; if (/Mod tool ready/.test(out)) resolve(true); };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', c => reject(new Error('server exited ' + c + '\n' + out)));
    setTimeout(() => resolve(false), 20000);
  });
  check('server starts', started);
  check('start-up is fast without unpacking the package (< 5 s)', Date.now() - t0 < 5000, Date.now() - t0);
  check('game data not loaded at start', !/Unpacking/.test(out));
  try {
    begin('security headers and checks');
    const home = await req('GET', '/', { headers: { accept: 'text/html' } });
    check('/ is 200 html', home.status === 200 && /text\/html/.test(home.headers['content-type']) && /<html/i.test(home.body.toString()));
    for (const [label, r] of [['page', home], ['api', await req('GET', '/api/mods')], ['404', await req('GET', '/api/nope')], ['js', await req('GET', '/app.js')]])
      check(`${label}: CSP / nosniff / referrer / frame headers`, r.headers['content-security-policy'] === CSP && r.headers['x-content-type-options'] === 'nosniff' && r.headers['referrer-policy'] === 'no-referrer' && r.headers['x-frame-options'] === 'DENY', r.headers);
    check('api answers without unpacking the package', json(await req('GET', '/api/mods')) !== null && !/Unpacking/.test(out));
    check('wrong Host is 403', (await req('GET', '/api/mods', { host: 'evil.example:' + PORT })).status === 403);
    check('Host without port is 403', (await req('GET', '/', { host: 'localhost' })).status === 403);
    check('POST without json content type is 403', (await req('POST', '/api/rules', { body: '{}' })).status === 403);
    check('POST from another origin is 403', (await req('POST', '/api/rules', { headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' })).status === 403);
    const del = await req('DELETE', '/api/mods');
    check('DELETE is 405 with Allow', del.status === 405 && /GET/.test(del.headers.allow || ''));
    check('PUT is 405', (await req('PUT', '/api/rules', { headers: { 'content-type': 'application/json' }, body: '{}' })).status === 405);

    begin('status codes');
    const bad = await req('POST', '/api/rules', { headers: { 'content-type': 'application/json' }, body: '{nope' });
    check('malformed JSON is 400 with an error', bad.status === 400 && json(bad)?.error);
    const huge = await req('POST', '/api/rules', { headers: { 'content-type': 'application/json' }, body: '{"a":"' + 'x'.repeat(5.2e6) + '"}' }).catch(e => ({ status: 'socket: ' + e.code }));
    check('body over 5 MB is 413', huge.status === 413, huge.status);
    const un = await req('POST', '/api/does-not-exist', { headers: { 'content-type': 'application/json' }, body: '{}' });
    check('unknown POST route is 404 json', un.status === 404 && json(un)?.error === 'not found');
    check('unknown GET api route is 404 json', (await req('GET', '/api/nothing-here')).status === 404);
    const nf = await req('GET', '/no-such-page.html', { headers: { accept: 'text/html' } });
    check('unknown page asked by a browser is the 404 page (404, html)', nf.status === 404 && /text\/html/.test(nf.headers['content-type']) && nf.body.length > 100);
    check('unknown file asked without html is 404 json', (await req('GET', '/no-such.png')).status === 404);
    check('path traversal is 404', (await req('GET', '/..%2fserver%2fserver.js')).status === 404 && (await req('GET', '/..%5cserver%5cserver.js')).status === 404);
    check('bad percent escape is 400', (await req('GET', '/%E0%A4%A')).status === 400);
    check('a rule write that is invalid is a 400, not a crash', (await req('POST', '/api/rules', { headers: { 'content-type': 'application/json' }, body: '{"id":"nope","value":1}' })).status === 400);

    begin('static files');
    const js = await req('GET', '/app.js', { headers: { 'accept-encoding': 'gzip' } });
    check('large script is gzip', js.status === 200 && js.headers['content-encoding'] === 'gzip' && /javascript/.test(js.headers['content-type']));
    check('gzip body inflates to the file', zlib.gunzipSync(js.body).equals(fs.readFileSync(path.join(ROOT, 'web', 'app.js'))));
    check('Vary: Accept-Encoding', /Accept-Encoding/i.test(js.headers.vary || ''));
    check('Content-Length matches the compressed body', +js.headers['content-length'] === js.body.length);
    const plain = await req('GET', '/app.js');
    check('no gzip without Accept-Encoding', !plain.headers['content-encoding'] && plain.body.equals(fs.readFileSync(path.join(ROOT, 'web', 'app.js'))));
    check('ETag, no-cache for web assets', !!js.headers.etag && js.headers['cache-control'] === 'no-cache');
    const again = await req('GET', '/app.js', { headers: { 'if-none-match': js.headers.etag, 'accept-encoding': 'gzip' } });
    check('If-None-Match gives 304 with no body', again.status === 304 && again.body.length === 0);
    check('a different ETag gives the file', (await req('GET', '/app.js', { headers: { 'if-none-match': '"nope"' } })).status === 200);
    const head = await req('HEAD', '/app.js');
    check('HEAD has headers and no body', head.status === 200 && head.body.length === 0 && head.headers.etag === js.headers.etag);
    const svg = await req('GET', '/favicon.svg');
    check('svg served with its type', svg.status === 200 && /image\/svg\+xml/.test(svg.headers['content-type']));
    check('json answers are not cached', (await req('GET', '/api/mods')).headers['cache-control'] === 'no-store');

    begin('every page is served and uses no inline script');
    const pages = fs.readdirSync(path.join(ROOT, 'web')).filter(f => f.endsWith('.html'));
    for (const f of pages) {
      const r = await req('GET', '/' + f);
      const text = r.body.toString('utf8');
      const inline = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m => !/\bsrc=/.test(m[1]) && m[2].trim());
      const handlers = /\s(on(click|change|input|submit|load|error|keydown|keyup|mouse\w+))=/i.test(text);
      const remote = /<(script|link|img)\b[^>]*(src|href)=["']https?:\/\//i.test(text);
      check(f, r.status === 200 && inline.length === 0 && !handlers && !remote, { status: r.status, inline: inline.length, handlers, remote });
    }
    const scripts = fs.readdirSync(path.join(ROOT, 'web')).filter(f => f.endsWith('.js'));
    for (const f of scripts) if (!check('served: ' + f, (await req('GET', '/' + f)).status === 200)) break;

    begin('request log');
    await req('GET', '/api/mods');
    await new Promise(r => setTimeout(r, 200));
    check('--log-requests prints method, path, status, time', /GET \/api\/mods 200 \d+ms/.test(out), out.slice(-300));
  } finally {
    child.removeAllListeners('exit');
    child.kill();
  }
  console.log(`\n${passed}/${passed + failed} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
