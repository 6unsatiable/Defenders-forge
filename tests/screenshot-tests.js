'use strict';
// Tests for tools/screenshot.js: argument parsing, browser discovery, and (when Edge or Chrome is installed) real captures of a tiny
// local page: desktop, mobile, full page, wait selector, colour scheme, --eval, failure messages. No game files, no network.
//   node tests/screenshot-tests.js <work dir outside the game folder>
const fs = require('fs'), path = require('path'), http = require('http');
const ROOT = path.resolve(__dirname, '..');
const work = process.argv[2] && path.resolve(process.argv[2]);
if (!work) { console.error('usage: node tests/screenshot-tests.js <work dir outside the game>'); process.exit(2); }
if (work.toLowerCase().startsWith(path.resolve(ROOT, '..').toLowerCase() + path.sep)) { console.error('The work dir must be outside the game folder.'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
const S = require('../tools/screenshot.js');
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) pass++; else { fail++; console.log('FAIL: ' + n + (d ? ' ' + d : '')); } };
const throws = fn => { try { fn(); return false; } catch { return true; } };
const png = f => { const b = fs.readFileSync(f); return b.length > 8 && b.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null; };

(async () => {
  // parsing
  const a = S.parseArgs(['http://x/', '--out', 'a.png', '--width', '800', '--height', '600', '--mobile', '--full-page', '--wait', '#id', '--dark', '--local', 'k={"a":1}']);
  ok(a.url === 'http://x/' && a.out === 'a.png' && a.width === 800 && a.height === 600 && a.mobile && a.fullPage && a.wait === '#id' && a.dark, 'parseArgs basic');
  ok(a.locals.k && a.locals.k.a === 1, 'parseArgs --local json');
  ok(throws(() => S.parseArgs(['--bogus'])), 'unknown option rejected');
  ok(throws(() => S.parseArgs(['--out'])), 'missing value rejected');
  ok(throws(() => S.parseArgs(['u', '--width', 'abc'])), 'bad width rejected');
  ok(S.parseArgs(['--pages']).pages === true, '--pages flag');
  ok(S.findBrowser('Z:\\nope\\msedge.exe') !== 'Z:\\nope\\msedge.exe', 'missing explicit browser path is not returned');
  const p = await S.freePort(); ok(p > 1023 && p < 65536, 'free port');

  // gallery list safety: no page that shows game items or meshes
  const names = S.GALLERY.map(g => g.url);
  for (const bad of ['/', '/index.html', '/save.html', '/builds.html', '/missions.html', '/balance.html']) ok(!names.includes(bad), 'gallery skips game-art page ' + bad);
  for (const g of S.GALLERY) ok(fs.existsSync(path.join(ROOT, 'web', g.url.slice(1))), 'gallery page exists ' + g.url);

  const exe = S.findBrowser();
  if (!exe) { console.log('SKIP: no Edge/Chrome found, capture tests not run'); console.log(`screenshot tests: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }

  const srv = http.createServer((q, r) => {
    r.setHeader('content-type', 'text/html');
    r.end(`<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;background:#fff;color:#000}@media (prefers-color-scheme:dark){body{background:#000;color:#fff}}#tall{height:2500px}</style><body>
<h1 id=h>hello</h1><div id=tall></div><p id=w w=${q.url}></p><script>setTimeout(()=>{const e=document.createElement('i');e.id='late';document.body.appendChild(e)},600)</script>`);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await S.Browser.launch(exe);
  const pxFirst = f => { /* brightness of first IDAT is not decoded; compare file bytes instead */ return fs.readFileSync(f); };
  try {
    const f1 = path.join(work, 'desk.png'); const r1 = await S.capture(browser, { url, out: f1 });
    const d1 = png(f1); ok(d1 && d1.w === 1440 && d1.h === 900, 'desktop is 1440x900', JSON.stringify(d1));
    const f2 = path.join(work, 'mob.png'); await S.capture(browser, { url, out: f2, mobile: true });
    const d2 = png(f2); ok(d2 && d2.w === 780 && d2.h === 1688, 'mobile is 390x844 at scale 2', JSON.stringify(d2));
    const f3 = path.join(work, 'full.png'); await S.capture(browser, { url, out: f3, fullPage: true, width: 600, height: 400, scale: 1 });
    const d3 = png(f3); ok(d3 && d3.w === 600 && d3.h > 2400, 'full page taller than the viewport', JSON.stringify(d3));
    const fd = path.join(work, 'dark.png'), fl = path.join(work, 'light.png');
    await S.capture(browser, { url, out: fd, dark: true, width: 300, height: 200 }); await S.capture(browser, { url, out: fl, light: true, width: 300, height: 200 });
    ok(!pxFirst(fd).equals(pxFirst(fl)), 'dark and light colour schemes differ');
    const fw = path.join(work, 'wait.png'); await S.capture(browser, { url, out: fw, wait: '#late', width: 300, height: 200 });
    ok(!!png(fw), 'wait for selector works');
    let err = null; try { await S.capture(browser, { url, out: path.join(work, 'x.png'), wait: '#never', timeout: 1500 }); } catch (e) { err = e; }
    ok(err && /Selector not found/.test(err.message), 'missing selector gives a clear error', err && err.message);
    err = null; try { await S.capture(browser, { url: 'http://127.0.0.1:1/', out: path.join(work, 'y.png') }); } catch (e) { err = e; }
    ok(err && /Could not open/.test(err.message), 'unreachable url gives a clear error', err && err.message);
    const fe = path.join(work, 'eval.png'); await S.capture(browser, { url, out: fe, evalJs: "document.getElementById('h').textContent='changed'", width: 300, height: 200 });
    ok(!!png(fe), '--eval capture works');
    err = null; try { await S.capture(browser, { url, out: path.join(work, 'z.png'), evalJs: 'throw new Error("boom")' }); } catch (e) { err = e; }
    ok(err && /--eval failed/.test(err.message), '--eval error reported');
    const fs2 = path.join(work, 'ls.png'); await S.capture(browser, { url, out: fs2, locals: { 'a.b': { c: 1 } }, width: 300, height: 200 });
    ok(!!png(fs2), 'localStorage preset capture works');
  } finally { await browser.close(); srv.close(); }
  // the browser must be gone and its profile folder removed
  ok(!fs.existsSync(browser.dir), 'temporary browser profile removed');

  // CLI
  const { spawnSync } = require('child_process');
  const out = path.join(work, 'cli.png');
  let r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'screenshot.js')], { encoding: 'utf8' });
  ok(r.status === 2 && /usage/.test(r.stdout + r.stderr), 'no arguments prints usage');
  r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'screenshot.js'), 'http://x/'], { encoding: 'utf8' });
  ok(r.status === 2 && /--out/.test(r.stderr), 'missing --out explained');
  const srv2 = http.createServer((q, s) => s.end('<h1>cli</h1>')); await new Promise(rr => srv2.listen(0, '127.0.0.1', rr));
  r = await new Promise(res => { const c = require('child_process').spawn(process.execPath, [path.join(ROOT, 'tools', 'screenshot.js'), `http://127.0.0.1:${srv2.address().port}/`, '--out', out, '--width', '500', '--height', '300'], { stdio: ['ignore', 'pipe', 'pipe'] }); let o = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => o += d); c.on('close', code => res({ status: code, o })); });
  srv2.close();
  ok(r.status === 0 && png(out) && png(out).w === 500, 'CLI writes the PNG', r.o);
  console.log(`screenshot tests: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
