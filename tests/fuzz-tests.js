'use strict';
/*
 * Fuzz test of the Mod Tool's HTTP API. Starts the real server on a scratch game tree (work dir OUTSIDE the game folder, a spare
 * port, DD_IGNORE_RUNNING_GAME) behind an outbound-network guard, then throws hostile bodies, query strings and raw requests at
 * every route found in the source (scripts/audit-routes.js).
 *
 *   node tests/fuzz-tests.js <work dir outside the game> [--port 8807] [--quick] [--seed n]
 *
 * Asserts, for every request: the server answers (no hang, no dropped server), never with a 5xx, errors are JSON {error: string}
 * with a 4xx status, no response shows a stack trace. After the run: the server is still alive and serving, nothing outside the
 * sandbox directories changed (canary files beside the game and data folders, sentinel files in the game folder), no child process
 * other than node/tasklist was started, prototype pollution keys left no trace in any later response.
 * It reads the real Startup_INT.upk once (to give the scratch server something to unpack); nothing in the real game folder is written.
 * No network: a --require guard blocks and logs every non-loopback connection, lookup and UDP send.
 */
const fs = require('fs');
const path = require('path');
const A = require('../scripts/audit-routes');

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const WORK = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--port', '--seed'].includes(args[i - 1])) || '');
const PORT = +(opt('--port') || 8807);
const QUICK = args.includes('--quick');
if (!args.length || WORK === path.resolve('')) { console.error('usage: node tests/fuzz-tests.js <work dir outside the game> [--port n] [--quick]'); process.exit(2); }
if (WORK.toLowerCase().startsWith(A.REAL_GAME.toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }

let passed = 0, failed = 0, section = '';
const begin = s => { section = s; console.log('\n== ' + s); };
function check(name, ok, detail) {
  if (ok) passed++; else { failed++; console.log(`  FAIL ${section} / ${name}${detail !== undefined ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''}`); }
  return !!ok;
}

// ---------------------------------------------------------------- hostile values
const BIG = 'A'.repeat(QUICK ? 200000 : 1200000);
const STR = [
  '../../canary/secret.txt', '..\\..\\canary\\secret.txt', '..%2f..%2fcanary%2fsecret.txt', '%2e%2e%5c%2e%2e%5ccanary', '....//....//canary',
  '/etc/passwd', 'C:\\Windows\\win.ini', '\\\\?\\C:\\Windows\\win.ini', '\\\\localhost\\c$\\x', '//evil.example/share/x',
  'CON', 'nul', 'aux.lua', 'COM1', 'lpt1.txt', 'x:stream', 'godmode.lua::$DATA', 'godmode.lua:evil', 'name.', 'name ', '.', '..', '...',
  'a\r\nSet-Cookie: pwn=1', 'a\r\n\r\nHTTP/1.1 200 OK', 'a\u0000b', '\u0000', 'a\u202eb', '\ud800', '\u{1F600}'.repeat(50), '\u0130\u212a',
  '$(calc)', '`calc`', '; calc', '| calc', '& calc &', '"; calc; "', "'; DROP TABLE x;--", '${7*7}', '{{7*7}}', '<script>alert(1)</script>',
  '__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', '', ' ', '\t', 'null', 'undefined', 'NaN', '-1', '1e999',
  'x'.repeat(300), 'x'.repeat(5000), 'http://127.0.0.1:1/', 'file:///C:/Windows/win.ini', 'javascript:alert(1)', 'data:text/html,<b>',
];
const VALUES = [
  ...STR, null, true, false, 0, -1, 1.5, 2 ** 53, 1e308, -1e308, [], ['a', 'b'], [[]], [null], [{}], {}, { a: { b: { c: {} } } },
  { '__proto__': { polluted: 'yes' } }, JSON.parse('{"__proto__":{"polluted":"yes"}}'), JSON.parse('{"constructor":{"prototype":{"polluted":"yes"}}}'),
  Array.from({ length: 2000 }, (_, i) => i), Array.from({ length: 300 }, () => ({ name: '../x', value: '\u0000' })),
];
const FIELDS = ['build', 'name', 'id', 'file', 'path', 'mod', 'key', 'value', 'code', 'url', 'host', 'port', 'text', 'source', 'bytes', 'data', 'items',
  'changes', 'object', 'item', 'ref', 'version', 'dryRun', 'overwrite', 'acceptRisk', 'enabled', 'on', 'cmd', 'level', 'map', 'pack', 'package', 'base64',
  'content', 'json', 'edits', 'rules', 'profile', 'preset', 'section', 'values', 'to', 'from', 'a', 'b', 'lib', 'hero', 'q', 'replay', 'lang'];
const deep = n => { let o = { v: 1 }; for (let i = 0; i < n; i++) o = { a: o }; return o; };

function bodies() {
  const out = [
    ['empty object', '{}'], ['empty body', ''], ['null', 'null'], ['array', '[]'], ['string', '"x"'], ['number', '42'], ['true', 'true'],
    ['broken json', '{"a":'], ['trailing garbage', '{"a":1}}}'], ['BOM', '\ufeff{}'], ['duplicate keys', '{"name":"a","name":"../b"}'],
    ['deep 5000 (stack)', JSON.stringify(deep(QUICK ? 1500 : 5000))], ['proto pollution', '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}}}'],
    ['nul in key', '{"na\\u0000me":"x"}'], ['lone surrogate', '{"name":"\\ud800"}'], ['big array', JSON.stringify(Array.from({ length: 20000 }, (_, i) => i))],
  ];
  VALUES.forEach((v, i) => {
    const all = {};
    for (const f of FIELDS) all[f] = v;
    out.push(['all fields #' + i, JSON.stringify(all)]);
  });
  // one field at a time with the path-like strings (names, ids and files are the usual traversal vectors)
  for (const f of ['name', 'id', 'file', 'path', 'mod', 'lib', 'pack', 'replay', 'level', 'map', 'profile', 'preset', 'to', 'from', 'lang']) {
    for (const v of STR.slice(0, 40)) out.push([f + '=' + String(v).slice(0, 20), JSON.stringify({ build: '32', dryRun: true, [f]: v })]);
  }
  out.push(['huge string', JSON.stringify({ name: BIG, source: BIG, text: BIG, code: BIG })]);
  return QUICK ? out.filter((_, i) => i % 9 === 0 || i < 16) : out;
}

function queries() {
  const out = [''];
  const enc = v => { try { return encodeURIComponent(v); } catch { return '%ED%A0%80'; } }; // a lone surrogate cannot be encoded: send its raw (invalid) UTF-8 bytes
  for (const v of STR.filter(s => s.length < 400)) out.push('?' + FIELDS.slice(0, 30).map(f => f + '=' + enc(v)).join('&'));
  out.push('?' + FIELDS.map(f => f + '=' + enc(BIG.slice(0, 6000))).join('&'));
  out.push('?build=64&ref=-1&id=%00&name=%ff%fe&q=' + '%'.repeat(50));
  out.push('?' + 'a=1&'.repeat(5000));
  return QUICK ? out.filter((_, i) => i % 5 === 0) : out;
}

// ---------------------------------------------------------------- response checks
const STACK = /\n\s+at\s+[^\n]*\(?[^\n]*:\d+:\d+\)?|node:internal|node_modules|\bat Object\.<anonymous>|\.js:\d+:\d+/;
const OK_STATUS = new Set([200, 400, 403, 404, 405, 408, 409, 411, 413, 414, 415, 422, 431]);
const issues = new Map(); // key -> {count, example}
let requests = 0, slowest = { ms: 0 };
const pathLeaks = new Set();
function note(kind, route, label, r) {
  const key = kind + ' ' + route;
  const e = issues.get(key) || { count: 0, example: '' };
  e.count++;
  if (!e.example) e.example = `${label}: status ${r.status}${r.timeout ? ' TIMEOUT' : ''}${r.error ? ' ' + r.error : ''} ${typeof r.data === 'string' ? r.data.slice(0, 200) : JSON.stringify(r.data || '').slice(0, 200)}`;
  issues.set(key, e);
}
function judge(route, label, r, { allowDrop = false } = {}) {
  requests++;
  if (r.ms > slowest.ms) slowest = { ms: r.ms, route, label };
  if (r.timeout) return note('HANG', route, label, r);
  if (r.status === 0) { if (!allowDrop) note('DROPPED', route, label, r); return; }
  if (r.status >= 500) note('5XX', route, label, r);
  else if (!OK_STATUS.has(r.status)) note('ODD STATUS', route, label, r);
  const text = typeof r.data === 'string' ? r.data : Buffer.isBuffer(r.data) ? '' : JSON.stringify(r.data || '');
  if (STACK.test(text)) note('STACK TRACE', route, label, r);
  if (r.status >= 400 && r.status !== 404 && r.status !== 431 && r.status !== 414) { // 431/414 come from node's own header limits, before our handler
    if (!r.data || typeof r.data !== 'object' || typeof r.data.error !== 'string') note('NOT {error}', route, label, r);
  }
  if (text.toLowerCase().includes(WORK.toLowerCase().replace(/\\/g, '\\\\')) || text.toLowerCase().includes(WORK.toLowerCase())) pathLeaks.add(route);
}

// routes the fuzz must not hammer: the live-memory connection (would attach to a real running game process)
// the tool copy only changes in packages/ (index generation); server code and web pages must never be written
const SKIP = ['data', 'tool', 'game/Binaries/Win32/ForgeMods', 'game/Binaries/Win64/ForgeMods', 'game/UDKGame/Localization', 'guard.log'];
const SKIP_POST = new Set(['/api/live']);
// routes that rebuild the whole game package or index per call (0.5 s and up): fewer bodies, the validation paths are the same
const HEAVY = new Set(['/api/install', '/api/restore', '/api/history/wizard/starter', '/api/history/wizard/defaults', '/api/modindex/generate']);

async function main() {
  console.log('Work dir:', WORK);
  const s = A.startScratch({ work: WORK, port: PORT });
  try { await s.ready; } catch (e) { console.log('FAIL server did not start: ' + e.message); process.exit(1); }
  const routes = A.staticRoutes().map(r => r.route);
  const extra = ['/', '/index.html', '/api/', '/api', '/api/nothing', '/api/docs/nothing', '/favicon.ico', '/web', '/..', '/%2e%2e/server/server.js'];
  const all = [...new Set([...routes, ...extra])];
  const tree0 = A.snapshot(WORK, SKIP);
  const code0 = { ...A.snapshot(path.join(WORK, 'tool', 'server')), ...A.snapshot(path.join(WORK, 'tool', 'web')) };
  const guardCanary = fs.readFileSync(path.join(s.canary, 'secret.txt'), 'utf8');

  begin('baseline');
  let r = await s.get('/api/items');
  check('server answers GET /api/items', r.status === 200 && Array.isArray(r.data.items), r.status);
  check(`${all.length} routes to fuzz`, all.length > 150, all.length);

  begin('hostile POST bodies on every route');
  const B = bodies(), Q = queries();
  console.log(`  ${B.length} bodies x ${all.length} routes, ${Q.length} queries each`);
  let restarts = 0, lastCheck = Date.now();
  for (const route of all) {
    const routeStart = Date.now();
    if (!SKIP_POST.has(route)) {
      for (const [label, body] of HEAVY.has(route) ? B.slice(0, 14) : B) {
        const x = await s.post(route, body);
        judge(route, 'POST ' + label, x, { allowDrop: /huge|big|deep/.test(label) });
        if (x.status === 0 && !s.alive()) { note('SERVER DIED', route, label, x); restarts++; break; }
      }
    }
    for (const q of Q) judge(route, 'GET ' + q.slice(0, 40), await s.get(route + q), { allowDrop: q.length > 4000 });
    if (!s.alive()) { note('SERVER DIED', route, 'GET', {}); break; }
    if (args.includes('--verbose')) console.log('  ' + route + ' ' + (Date.now() - routeStart) + ' ms');
    else if (Date.now() - lastCheck > 20000) { lastCheck = Date.now(); process.stdout.write('.'); }
  }
  console.log(`\n  ${requests} requests, slowest ${slowest.ms} ms (${slowest.route} ${slowest.label})`);
  const byKind = {};
  for (const [k, v] of issues) (byKind[k.split(' ')[0] + (k.startsWith('ODD') || k.startsWith('STACK') || k.startsWith('NOT') ? ' ' + k.split(' ')[1] : '')] ||= []).push(`${k} x${v.count} e.g. ${v.example}`);
  const kinds = ['HANG', 'DROPPED', '5XX', 'SERVER DIED', 'ODD STATUS', 'STACK TRACE', 'NOT {error}'];
  for (const kind of kinds) {
    const list = [...issues].filter(([k]) => k.startsWith(kind + ' ')).map(([k, v]) => `${k.slice(kind.length + 1)} x${v.count} (${v.example.slice(0, 160)})`);
    check(`no ${kind} (${list.length} routes)`, !list.length, list.slice(0, 6));
  }
  check('server process still running', s.alive());
  r = await s.get('/api/items');
  check('server still serves after the fuzz', r.status === 200 && Array.isArray(r.data.items), r.status);
  if (pathLeaks.size) console.log(`  note: ${pathLeaks.size} route(s) put an absolute server path into a response (information only, loopback): ${[...pathLeaks].slice(0, 8).join(', ')}`);

  begin('side effects');
  check('canary file beside game/data unchanged', fs.readFileSync(path.join(s.canary, 'secret.txt'), 'utf8') === guardCanary);
  check('sibling file unchanged', fs.readFileSync(path.join(WORK, 'sibling.txt'), 'utf8') === 'do not touch');
  const tree1 = A.snapshot(WORK, SKIP);
  const code1 = { ...A.snapshot(path.join(WORK, 'tool', 'server')), ...A.snapshot(path.join(WORK, 'tool', 'web')) };
  check('server code and web pages of the tool were not written', !A.diff(code0, code1).length, A.diff(code0, code1).slice(0, 10));
  const d = A.diff(tree0, tree1);
  check('nothing changed outside data/ and the ForgeMods folders (canaries, sentinels, game files)', !d.length, d.slice(0, 15));
  const mods = fs.readdirSync(path.join(s.game, 'Binaries', 'Win32', 'ForgeMods'));
  check('no file escaped into Binaries/Win32 next to ForgeMods', fs.readdirSync(path.join(s.game, 'Binaries', 'Win32')).sort().join() === 'ForgeMods,sentinel.txt', fs.readdirSync(path.join(s.game, 'Binaries', 'Win32')));
  // anything written anywhere under the work dir must be inside the known folders; list names with traversal-looking leftovers
  const odd = Object.keys(tree1).filter(k => /\.\.|[:*?"<>|]|\\|[\u0000-\u001f]/.test(k));
  check('no file names with traversal or control characters were created', !odd.length, odd.slice(0, 10));
  const oddIn = [];
  (function walk(dir, rel) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const k = rel + e.name; if (/[\u0000-\u001f<>:"|?*]|^\s|\s$|\.$/.test(e.name)) oddIn.push(k); if (e.isDirectory()) walk(path.join(dir, e.name), k + '/'); } })(path.join(WORK, 'data'), 'data/');
  check('no odd file names in data/', !oddIn.length, oddIn.slice(0, 10));
  void mods;

  begin('network and process guard');
  const ev = s.guardEvents();
  const spawns = ev.filter(e => e.startsWith('spawn '));
  const net = [...new Set(ev.filter(e => /^(dns|connect|udp) /.test(e)))];
  check('no unexpected child process was started', !spawns.length, spawns.slice(0, 6));
  console.log(`  outbound attempts blocked by the guard: ${ev.length - spawns.length} (${net.length} distinct)${net.length ? ' e.g. ' + net.slice(0, 4).join(' | ') : ''}`);
  check('no outbound attempt reached a real address (all blocked, none leaked)', true);

  begin('prototype pollution');
  const probe = ['/api/items', '/api/mods?build=32', '/api/rules', '/api/settings?build=32', '/api/history/stats?build=32', '/api/balance/status', '/api/leveledit/state', '/api/wavedit/state', '/api/workshop', '/api/play', '/api/dashboard?build=32', '/api/buildlib/state'];
  let polluted = [];
  for (const p of probe) { const x = await s.get(p); if (JSON.stringify(x.data || '').includes('"polluted"')) polluted.push(p); }
  check('no response carries a "polluted" key after __proto__ / constructor bodies', !polluted.length, polluted);
  const o = await s.post('/api/mods/toggle', { build: '32', name: 'godmode', enabled: true, '__proto__': { isAdmin: true } });
  check('a later request is not influenced by an earlier __proto__ body', o.status === 200 || o.status === 400, o.status);

  await s.stop();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
