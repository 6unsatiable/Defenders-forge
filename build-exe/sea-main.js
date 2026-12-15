'use strict';
// Entry point inside the single-file executable ("Defender's Forge").
// It unpacks the embedded editor files to a cache folder (once per build), works out where the game and the
// editor's data live, and starts the normal server from there. Same code as `node server/server.js`.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const sea = require('node:sea');
const { createRequire } = require('node:module');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--help') || args.includes('-h')) {
  console.log(`Defender's Forge - Dungeon Defenders mod tool

  forge [--game <folder>] [--data <folder>] [--port <n>] [--no-open] [--sync-saves ...]

  --game   the Dungeon Defenders folder (the one that contains UDKGame). Default: looked up from the
           folder this program is in, then the current folder and their parents. Or set DD_GAME.
  --data   where the tool keeps its backups and settings. Default: "forge-data" next to this program. Or DD_DATA.
  --port   web page port (default 8777).    --no-open   do not open the browser.`);
  process.exit(0);
}

const exeDir = path.dirname(process.execPath);
const isGame = (d) => { try { return fs.existsSync(path.join(d, 'UDKGame', 'CookedPCConsole')); } catch { return false; } };
function findGame() {
  const given = opt('--game') || process.env.DD_GAME;
  if (given) return isGame(given) ? path.resolve(given) : null;
  for (const start of [exeDir, process.cwd()]) {
    let d = path.resolve(start);
    for (let i = 0; i < 5; i++) { if (isGame(d)) return d; const up = path.dirname(d); if (up === d) break; d = up; }
  }
  return null;
}

const game = findGame();
if (!game) {
  console.error(`Could not find the Dungeon Defenders folder.
Put this program inside the game folder (or a folder in it), or run it as:
  forge --game "<path to the folder that contains UDKGame>"`);
  if (process.platform === 'win32') { console.error('\nPress Enter to close.'); process.stdin.once('data', () => process.exit(1)); } else process.exit(1);
  return;
}

// ---- unpack the embedded files (cached per build) ----
const manifest = JSON.parse(sea.getAsset('manifest.json', 'utf8'));
const cacheBase = process.env.DD_CACHE || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'DefendersForge')
  : path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'defenders-forge'));
const appDir = path.join(cacheBase, 'app-' + manifest.build);
if (!fs.existsSync(path.join(appDir, '.complete'))) {
  fs.rmSync(appDir, { recursive: true, force: true });
  for (const name of manifest.files) {
    const out = path.join(appDir, name);
    if (!path.resolve(out).startsWith(path.resolve(appDir) + path.sep)) continue; // never write outside
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(sea.getRawAsset(name)));
  }
  fs.writeFileSync(path.join(appDir, '.complete'), manifest.build);
  // keep only the three newest builds
  try {
    const old = fs.readdirSync(cacheBase).filter(n => n.startsWith('app-') && n !== 'app-' + manifest.build)
      .map(n => ({ n, t: fs.statSync(path.join(cacheBase, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(2);
    for (const o of old) fs.rmSync(path.join(cacheBase, o.n), { recursive: true, force: true });
  } catch { /* cache cleanup is best effort */ }
}

process.env.DD_GAME = game;
process.env.DD_DATA = path.resolve(opt('--data') || process.env.DD_DATA || path.join(exeDir, 'forge-data'));
if (opt('--port')) process.env.PORT = opt('--port');
fs.mkdirSync(process.env.DD_DATA, { recursive: true });
process.env.DD_APP_DIR = appDir;      // lets the server find bundled extras (loader, example mods, packages)
process.env.DD_EXE = process.execPath;

// the command line tools that ship with the editor
const cli = opt('--sync-saves') !== undefined || args.includes('--sync-saves');
const entry = cli ? path.join(appDir, 'server', 'sync-saves.js') : path.join(appDir, 'server', 'server.js');
if (cli) process.argv = [process.argv[0], entry, ...args.filter(a => a !== '--sync-saves')];

console.log(`Defender's Forge ${manifest.version}  (game: ${game})`);
createRequire(entry)(entry);

if (!cli && !args.includes('--no-open')) {
  const url = `http://localhost:${process.env.PORT || 8777}`;
  setTimeout(() => {
    try {
      if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
      else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    } catch { /* the address is printed anyway */ }
  }, 1500);
}
