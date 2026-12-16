#!/usr/bin/env node
'use strict';
/*
 * Screenshot tool, no npm packages. Drives headless Microsoft Edge (or Chrome) through the DevTools protocol using Node's
 * built-in WebSocket (Node 22+).
 *
 *   node tools/screenshot.js <url> --out file.png [--width N --height N] [--mobile] [--full-page]
 *        [--wait <ms | css selector>] [--dark | --light] [--scale N] [--eval "<js run after load>"]
 *        [--local key=json ...] [--browser <path to msedge.exe/chrome.exe>]
 *   node tools/screenshot.js --pages [--out-dir docs/screenshots] [--only a,b] [--no-dark]
 *
 * --pages starts the tool server on a spare localhost port against a scratch copy of the game layout (an empty folder tree in the OS temp
 * folder, never the real game or real saves), with DD_IGNORE_RUNNING_GAME=1, opens pages that do not need game assets (demo data where a
 * page has it), and writes a gallery of PNGs (desktop and mobile, dark navy theme) into docs/screenshots/. Only the processes this tool
 * starts are stopped. The tool never touches the launcher or any game file.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- helpers
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

function findBrowser(explicit) {
  const cands = [];
  if (explicit) cands.push(explicit);
  if (process.env.DD_BROWSER) cands.push(process.env.DD_BROWSER);
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const base of pf) {
    cands.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    const core = path.join(base, 'Microsoft', 'EdgeCore');
    try {
      const vers = fs.readdirSync(core).filter(d => /^\d+\./.test(d))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of vers) cands.push(path.join(core, v, 'msedge.exe'));
    } catch { /* none */ }
    cands.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  cands.push('/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  for (const c of cands) { try { if (fs.statSync(c).isFile()) return c; } catch { /* next */ } }
  return null;
}

function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

// ---------------------------------------------------------------- DevTools connection
class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.addEventListener('message', ev => {
      let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString()); } catch { return; }
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) p.rej(new Error(m.error.message || 'DevTools error')); else p.res(m.result);
      } else if (m.method) for (const h of this.handlers) h(m);
    });
    ws.addEventListener('close', () => { for (const p of this.pending.values()) p.rej(new Error('browser connection closed')); this.pending.clear(); });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  on(fn) { this.handlers.push(fn); }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

class Browser {
  static async launch(exe) {
    const port = await freePort();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-shot-'));
    const args = ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
      '--disable-component-update', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', 'about:blank'];
    const proc = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
    const b = new Browser(proc, dir, port);
    proc.once('exit', () => { b.exited = true; });
    for (let i = 0; i < 120; i++) { // the first process may hand off to another one and exit, so keep polling the port
      try { b.version = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(150); }
    }
    if (!b.version) { await b.close(); throw new Error('The browser did not start (no DevTools endpoint). Browser: ' + exe); }
    return b;
  }
  constructor(proc, dir, port) { this.proc = proc; this.dir = dir; this.port = port; this.exited = false; }
  async newPage() {
    let t;
    try { t = await getJson(`http://127.0.0.1:${this.port}/json/new?about:blank`); } catch { /* older: use PUT */ }
    if (!t || !t.webSocketDebuggerUrl) {
      const list = await getJson(`http://127.0.0.1:${this.port}/json/list`);
      t = list.find(x => x.type === 'page');
    }
    if (!t) throw new Error('No browser page available');
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('Could not connect to the browser'))); });
    return new Cdp(ws);
  }
  async close() {
    // ask the browser to quit itself (it may not be the process we spawned), then fall back to killing ours
    try {
      if (this.version && this.version.webSocketDebuggerUrl) {
        const ws = new WebSocket(this.version.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); setTimeout(rej, 3000); });
        ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
        await sleep(800); try { ws.close(); } catch { /* gone */ }
      }
    } catch { /* fall back */ }
    if (this.proc && !this.exited) {
      try { this.proc.kill(); } catch { /* gone */ }
      for (let i = 0; i < 30 && !this.exited; i++) await sleep(100);
    }
    // the EdgeCore launcher can leave helper processes behind: end every process that still uses OUR temp profile (and only those)
    try {
      if (process.platform === 'win32') {
        const key = String(this.dir).replace(/'/g, "''");
        require('child_process').spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${key}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { windowsHide: true, timeout: 15000 });
      }
    } catch { /* best effort */ }
    for (let i = 0; i < 25; i++) { try { fs.rmSync(this.dir, { recursive: true, force: true }); break; } catch { await sleep(200); } }
  }
}

// ---------------------------------------------------------------- one capture
// opts: url, out, width, height, mobile, fullPage, wait (ms number or selector), dark, light, scale, evalJs, locals{}, timeout
async function capture(browser, o) {
  const cdp = await browser.newPage();
  const mobile = !!o.mobile;
  const width = o.width || (mobile ? 390 : 1440), height = o.height || (mobile ? 844 : 900);
  const scale = o.scale || (mobile ? 2 : 1);
  const timeout = o.timeout || 30000;
  try {
    let loaded = false; const inflight = new Set(); let lastNet = Date.now();
    cdp.on(m => {
      if (m.method === 'Page.loadEventFired') loaded = true;
      else if (m.method === 'Network.requestWillBeSent') { inflight.add(m.params.requestId); lastNet = Date.now(); }
      else if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') { inflight.delete(m.params.requestId); lastNet = Date.now(); }
    });
    await cdp.send('Page.enable'); await cdp.send('Network.enable'); await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
    if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {});
    if (o.dark || o.light) await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: o.dark ? 'dark' : 'light' }] });
    const locals = o.locals || {};
    if (Object.keys(locals).length) {
      const src = `try{${Object.entries(locals).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(typeof v === 'string' ? v : JSON.stringify(v))});`).join('')}}catch(e){}`;
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: src });
    }
    const errors = [];
    cdp.on(m => {
      if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text || 'script error').split('\n')[0]);
    });
    const nav = await cdp.send('Page.navigate', { url: o.url });
    if (nav.errorText) throw new Error(`Could not open ${o.url}: ${nav.errorText}`);
    const t0 = Date.now();
    while (!loaded && Date.now() - t0 < timeout) await sleep(50);
    if (!loaded) throw new Error(`Page did not finish loading within ${timeout} ms: ${o.url}`);
    // network idle: nothing in flight for 400 ms (pages that poll never fully idle, so cap this)
    const idleStart = Date.now();
    while (Date.now() - idleStart < 4000 && (inflight.size || Date.now() - lastNet < 400)) await sleep(50);
    await cdp.send('Runtime.evaluate', { expression: 'document.fonts && document.fonts.ready ? document.fonts.ready.then(() => 1) : 1', awaitPromise: true }).catch(() => {});
    if (o.evalJs) {
      const r = await cdp.send('Runtime.evaluate', { expression: o.evalJs, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('--eval failed: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
      await sleep(250);
    }
    if (o.wait !== undefined && o.wait !== null && o.wait !== '') {
      if (/^\d+$/.test(String(o.wait))) await sleep(+o.wait);
      else {
        const sel = JSON.stringify(String(o.wait)); const w0 = Date.now(); let found = false;
        while (Date.now() - w0 < timeout) {
          const r = await cdp.send('Runtime.evaluate', { expression: `!!document.querySelector(${sel})`, returnByValue: true });
          if (r.result && r.result.value) { found = true; break; }
          await sleep(100);
        }
        if (!found) throw new Error(`Selector not found within ${timeout} ms: ${o.wait}`);
      }
    }
    await sleep(150);
    const params = { format: 'png', captureBeyondViewport: !!o.fullPage };
    if (o.fullPage) {
      const lm = await cdp.send('Page.getLayoutMetrics');
      const cs = lm.cssContentSize || lm.contentSize;
      const h = Math.min(Math.ceil(cs.height), 16000);
      params.clip = { x: 0, y: 0, width: Math.ceil(Math.max(cs.width, width)), height: Math.max(h, 1), scale: 1 };
    }
    const shot = await cdp.send('Page.captureScreenshot', params);
    const buf = Buffer.from(shot.data, 'base64');
    fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
    fs.writeFileSync(o.out, buf);
    return { out: o.out, bytes: buf.length, errors };
  } finally { cdp.close(); }
}

// ---------------------------------------------------------------- gallery (--pages)
// Pages that show no game art in a scratch game layout. Each: file name, path, extra locals (demo data), optional eval.
const GALLERY = [
  { name: 'dashboard', url: '/dashboard.html' },
  { name: 'profiler-demo', url: '/perf.html', locals: { 'forge.perf.demo': true }, wait: '#demoBanner:not([hidden])' },
  { name: 'replays-demo', url: '/replay.html', locals: { 'forge.replay.demo': true }, wait: '.rc' },
  { name: 'settings', url: '/settings.html' },
  { name: 'workshop', url: '/workshop.html' },
  { name: 'mod-index', url: '/modindex.html' },
  { name: 'wave-editor', url: '/wavedit.html' },
  { name: 'level-editor', url: '/leveledit.html' },
  { name: 'assets', url: '/assets.html' },
  { name: 'mods', url: '/mods.html' },
  { name: 'play', url: '/play.html' },
  { name: 'backups', url: '/backups.html' },
  { name: 'history', url: '/history.html' },
  { name: 'dev-tools', url: '/devtools.html' },
  { name: 'docs', url: '/docs.html' },
];

function makeScratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-scratch-'));
  const game = path.join(dir, 'game');
  for (const d of ['Binaries/Win32', 'Binaries/Win64', 'UDKGame/CookedPCConsole', 'UDKGame/Localization/INT', 'UDKGame/Config']) fs.mkdirSync(path.join(game, d), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  // the server needs the startup package to start; it is copied read-only from the real game (never written back); no gallery page shows it
  const real = path.resolve(ROOT, '..');
  for (const rel of ['UDKGame/CookedPCConsole/Startup_INT.upk', 'UDKGame/Config/UDKDundef.ini']) {
    const src = path.join(real, rel);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(game, rel));
    else if (rel.endsWith('.upk')) throw new Error('The tool server needs the game startup package (' + rel + ') next to the ModTool folder to start.');
  }
  return { dir, game, data: path.join(dir, 'data') };
}

async function startServer(scratch) {
  const port = await freePort();
  const env = Object.assign({}, process.env, { DD_GAME: scratch.game, DD_DATA: scratch.data, DD_IGNORE_RUNNING_GAME: '1', PORT: String(port) });
  delete env.DD_BROWSER;
  const proc = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, cwd: scratch.dir });
  let log = '', exited = false; proc.once('exit', () => { exited = true; });
  proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 200 && !exited; i++) {
    try { await new Promise((res, rej) => http.get(`http://127.0.0.1:${port}/`, r => { r.resume(); res(); }).on('error', rej)); return { proc, port, stop: () => { try { proc.kill(); } catch { /* gone */ } } }; }
    catch { await sleep(150); }
  }
  try { proc.kill(); } catch { /* gone */ }
  throw new Error('The tool server did not start: ' + log.slice(-400));
}

async function gallery(opts) {
  const exe = findBrowser(opts.browser);
  if (!exe) throw new Error('No Microsoft Edge or Chrome found. Pass --browser <path> or set DD_BROWSER.');
  const outDir = path.resolve(opts.outDir || path.join(ROOT, 'docs', 'screenshots'));
  fs.mkdirSync(outDir, { recursive: true });
  const only = opts.only ? new Set(opts.only.split(',')) : null;
  const scratch = makeScratch();
  let server = null, browser = null; const made = [], problems = [];
  try {
    server = await startServer(scratch);
    browser = await Browser.launch(exe);
    for (const g of GALLERY) {
      if (only && !only.has(g.name)) continue;
      const variants = [['desktop', {}], ['mobile', { mobile: true }]];
      for (const [vn, vo] of variants) {
        const out = path.join(outDir, `${g.name}-${vn}.png`);
        try {
          const r = await capture(browser, Object.assign({ url: `http://127.0.0.1:${server.port}${g.url}`, out, locals: g.locals, wait: g.wait || 400, dark: opts.noDark ? false : true, fullPage: vn === 'mobile' }, vo));
          made.push(out);
          if (r.errors.length) problems.push(`${g.name}-${vn}: ${r.errors.join('; ')}`);
          if (!opts.quiet) console.log(`  ${path.basename(out)}  ${(r.bytes / 1024).toFixed(0)} KB` + (r.errors.length ? `  (${r.errors.length} script error(s))` : ''));
        } catch (e) { problems.push(`${g.name}-${vn}: ${e.message}`); if (!opts.quiet) console.log(`  FAILED ${g.name}-${vn}: ${e.message}`); }
      }
    }
  } finally {
    if (browser) await browser.close();
    if (server) server.stop();
    await sleep(200);
    try { fs.rmSync(scratch.dir, { recursive: true, force: true }); } catch { /* temp */ }
  }
  return { made, problems, outDir };
}

// ---------------------------------------------------------------- CLI
function parseArgs(argv) {
  const o = { locals: {} }; const rest = [];
  const need = (i, n) => { if (i + 1 >= argv.length) throw new Error(`${n} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--out': o.out = need(i, a); i++; break;
      case '--out-dir': o.outDir = need(i, a); i++; break;
      case '--width': o.width = +need(i, a); i++; break;
      case '--height': o.height = +need(i, a); i++; break;
      case '--scale': o.scale = +need(i, a); i++; break;
      case '--wait': o.wait = need(i, a); i++; break;
      case '--eval': o.evalJs = need(i, a); i++; break;
      case '--browser': o.browser = need(i, a); i++; break;
      case '--only': o.only = need(i, a); i++; break;
      case '--timeout': o.timeout = +need(i, a); i++; break;
      case '--local': { const kv = need(i, a); i++; const j = kv.indexOf('='); if (j < 1) throw new Error('--local needs key=json'); let v = kv.slice(j + 1); try { v = JSON.parse(v); } catch { /* keep text */ } o.locals[kv.slice(0, j)] = v; break; }
      case '--mobile': o.mobile = true; break;
      case '--full-page': o.fullPage = true; break;
      case '--dark': o.dark = true; break;
      case '--light': o.light = true; break;
      case '--no-dark': o.noDark = true; break;
      case '--pages': o.pages = true; break;
      case '--quiet': o.quiet = true; break;
      case '-h': case '--help': o.help = true; break;
      default: if (a.startsWith('--')) throw new Error('Unknown option ' + a); rest.push(a);
    }
  }
  o.url = rest[0];
  for (const k of ['width', 'height', 'scale', 'timeout']) if (o[k] !== undefined && !(o[k] > 0)) throw new Error(`--${k} must be a positive number`);
  return o;
}

const USAGE = 'usage: node tools/screenshot.js <url> --out file.png [--width N --height N] [--mobile] [--full-page] [--wait <ms|selector>] [--dark|--light] [--eval js] [--local key=json]\n       node tools/screenshot.js --pages [--out-dir dir] [--only a,b] [--no-dark]';

async function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message + '\n' + USAGE); return 2; }
  if (o.help || (!o.pages && !o.url)) { console.log(USAGE); return o.help ? 0 : 2; }
  try {
    if (o.pages) {
      console.log('Capturing the page gallery against a scratch game layout with demo data ...');
      const r = await gallery(o);
      console.log(`${r.made.length} screenshot(s) in ${r.outDir}`);
      for (const p of r.problems) console.log('  note: ' + p);
      return r.made.length ? 0 : 1;
    }
    if (!o.out) { console.error('--out <file.png> is required\n' + USAGE); return 2; }
    const exe = findBrowser(o.browser);
    if (!exe) { console.error('No Microsoft Edge or Chrome found. Pass --browser <path> or set DD_BROWSER.'); return 1; }
    const browser = await Browser.launch(exe);
    try {
      const r = await capture(browser, o);
      console.log(`Saved ${r.out} (${(r.bytes / 1024).toFixed(0)} KB)`);
      for (const e of r.errors) console.log('  page script error: ' + e);
    } finally { await browser.close(); }
    return 0;
  } catch (e) { console.error('Screenshot failed: ' + e.message); return 1; }
}

module.exports = { findBrowser, freePort, Browser, capture, gallery, GALLERY, parseArgs, startServer, makeScratch };
if (require.main === module) main().then(c => process.exit(c));
