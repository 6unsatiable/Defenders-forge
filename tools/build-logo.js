#!/usr/bin/env node
'use strict';
/*
 * Defender's Forge logo texture: builds the asset package FG_ForgeLogo.upk that forgelogo.lua draws on the main menu.
 * Original art only (assets/logo.svg: shield, crystal, anvil, plus the title text drawn here). No game art is used.
 *
 *   node tools/build-logo.js render  [--png out.png] [--browser <exe>]   draw the logo with headless Edge/Chrome on black and on white, derive
 *                                                                          the alpha from the two shots, write a 1024x512 PNG with alpha
 *                                                                          (default assets/forge-logo.png; that file is committed, so this step is optional)
 *   node tools/build-logo.js build   [--png in.png] --out <dir>          texture import (DXT5, mips, sRGB, clamp, UI group) into <dir>/FG_ForgeLogo.upk
 *                                                                          (default input assets/forge-logo.png; refuses a folder inside the game folder)
 *   node tools/build-logo.js install                                     copy assets/logo/FG_ForgeLogo.upk (or a fresh build) into UDKGame\CookedPCConsole
 *   node tools/build-logo.js uninstall                                   remove it again (only if it is the file this tool installed)
 *   node tools/build-logo.js status                                      installed? md5? game running?
 *
 * install / uninstall are guarded: they refuse while the game runs, never replace a FG_ForgeLogo.upk that this tool did not install, back up
 * nothing else because nothing else is touched, and record what they did in ModTool\data\logo-installed.json. The package is optional:
 * without it forgelogo.lua draws the vector logo (Canvas rectangles and text) instead.
 * DD_GAME_DIR overrides the game folder (tests use a scratch tree).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const PKG_NAME = 'FG_ForgeLogo', TEX_NAME = 'ForgeLogo', W = 1024, H = 512;
const gameDir = () => process.env.DD_GAME_DIR || path.resolve(ROOT, '..');
const cookedDir = () => path.join(gameDir(), 'UDKGame', 'CookedPCConsole');
const manifestFile = () => path.join(process.env.DD_TOOL_DATA || path.join(ROOT, 'data'), 'logo-installed.json');
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const DEFAULT_PNG = path.join(ROOT, 'assets', 'forge-logo.png');
const DEFAULT_UPK = path.join(ROOT, 'assets', 'logo', PKG_NAME + '.upk');

// ------------------------------------------------------------------ the artwork
// Returns the SVG text of the 1024x512 logo (transparent background). The emblem is assets/logo.svg.
function logoSvg() {
  const src = fs.readFileSync(path.join(ROOT, 'assets', 'logo.svg'), 'utf8');
  const inner = src.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const SERIF = "Georgia,'Times New Roman',serif", SANS = "'Segoe UI',Helvetica,Arial,sans-serif";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><radialGradient id="plate" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#0b1430" stop-opacity=".86"/><stop offset=".72" stop-color="#0b1430" stop-opacity=".62"/><stop offset="1" stop-color="#0b1430" stop-opacity="0"/></radialGradient></defs>
<ellipse cx="${W / 2}" cy="${H / 2}" rx="${W / 2 - 4}" ry="${H / 2 - 4}" fill="url(#plate)"/>
<svg x="${W / 2 - 133}" y="14" width="266" height="292" viewBox="0 0 200 220">${inner}</svg>
<text x="${W / 2}" y="404" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="94" textLength="880" lengthAdjust="spacingAndGlyphs" fill="url(#gold)" stroke="#120a02" stroke-width="7" paint-order="stroke" stroke-linejoin="round">DEFENDER'S FORGE</text>
<path d="M118 452 H336 M688 452 H906" stroke="#c8862f" stroke-width="3" stroke-linecap="round" opacity=".9"/>
<path d="M336 452 l8 -6 l8 6 l-8 6z M672 452 l8 -6 l8 6 l-8 6z" fill="#e8b455"/>
<text x="${W / 2}" y="464" text-anchor="middle" font-family="${SANS}" font-weight="600" font-size="31" letter-spacing="13" fill="#a9cfff" stroke="#0a1226" stroke-width="5" paint-order="stroke">MOD LOADER</text>
</svg>`;
}

const pageHtml = bg => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:${bg};overflow:hidden}svg{display:block}</style>${logoSvg()}`;

// alpha from one render on black (B) and one on white (Wh): pixel = c*a + bg*(1-a), so Wh - B = 255*(1-a) and c*a = B.
function alphaFromTwo(black, white) {
  if (black.width !== white.width || black.height !== white.height) throw new Error('the two renders differ in size');
  const n = black.width * black.height, out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    let d = 0;
    for (let c = 0; c < 3; c++) d += white.rgba[o + c] - black.rgba[o + c];
    d /= 3;                                   // 0 .. 255 = fully transparent .. fully opaque (inverted)
    const a = Math.max(0, Math.min(1, 1 - d / 255));
    out[o + 3] = Math.round(a * 255);
    for (let c = 0; c < 3; c++) out[o + c] = a > 0.004 ? Math.max(0, Math.min(255, Math.round(black.rgba[o + c] / a))) : 0;
  }
  return { width: black.width, height: black.height, rgba: out };
}

async function render(outPng, browserExe) {
  const shot = require('./screenshot');
  const png = require('../server/assetgen/png');
  const exe = browserExe || shot.findBrowser();
  if (!exe) throw new Error('No Edge or Chrome found (use --browser <exe>); the committed assets/forge-logo.png can be used instead');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-logo-'));
  const browser = await shot.Browser.launch(exe);
  try {
    const shots = {};
    for (const [name, bg] of [['black', '#000000'], ['white', '#ffffff']]) {
      const html = path.join(dir, name + '.html'), out = path.join(dir, name + '.png');
      fs.writeFileSync(html, pageHtml(bg));
      await shot.capture(browser, { url: 'file:///' + html.replace(/\\/g, '/'), out, width: W, height: H, scale: 1, wait: 300 });
      shots[name] = png.decode(fs.readFileSync(out));
    }
    const img = alphaFromTwo(shots.black, shots.white);
    fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
    fs.writeFileSync(outPng, png.encode(img.width, img.height, img.rgba));
    return img;
  } finally { await browser.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

// ------------------------------------------------------------------ the package
// Returns the bytes of FG_ForgeLogo.upk (one Texture2D FG_ForgeLogo.ForgeLogo, DXT5, mips, sRGB, clamp, UI texture group). Repeatable (seeded).
function buildPackageBytes(pngBuf, o = {}) {
  const png = require('../server/assetgen/png');
  const T = require('../server/assetgen/texture2d');
  const { newPackage } = require('../server/assetgen/pkgnew');
  const { Pkg } = require('../server/mapgen/pkgmodel');
  const img = png.decode(pngBuf);
  if (img.width !== W || img.height !== H) throw new Error(`the logo image must be ${W}x${H} (is ${img.width}x${img.height})`);
  const seed = 'forge-logo-1';
  const pkgName = o.name || PKG_NAME;
  const { pkg, root } = newPackage(pkgName, { seed });
  T.addToPackage(pkg, img, Object.assign({ outer: root, name: TEX_NAME, seed, format: 'PF_DXT5', srgb: true, mipFilter: 'box',
    lodGroup: 'TEXTUREGROUP_UI', addressX: 'TA_Clamp', addressY: 'TA_Clamp' }, o.tex || {}));
  for (const e of pkg.exports) e.eflags = o.eflags !== undefined ? o.eflags : 0;   // a standalone package: no ForcedExport (those objects are only created for the package that embeds them)
  const buf = pkg.serialize();
  T.fixOffsets(buf, Pkg);
  if (o.flags !== undefined) buf.writeUInt32LE(o.flags >>> 0, 21);
  return buf;
}

// ------------------------------------------------------------------ guarded install
const readManifest = () => { try { return JSON.parse(fs.readFileSync(manifestFile(), 'utf8')); } catch { return { files: {} }; } };
const writeManifest = m => { fs.mkdirSync(path.dirname(manifestFile()), { recursive: true }); fs.writeFileSync(manifestFile(), JSON.stringify(m, null, 1)); };
const running = () => require('../server/gamerunning')();

function status() {
  const dst = path.join(cookedDir(), PKG_NAME + '.upk'), m = readManifest();
  const present = fs.existsSync(dst);
  return { file: dst, present, installedByTool: !!m.files[PKG_NAME + '.upk'], md5: present ? md5(fs.readFileSync(dst)) : null, gameRunning: running() };
}

function install(upkBytes) {
  if (running()) throw new Error('The game is running: close it first (a package in CookedPCConsole is only read when the game starts).');
  if (!fs.existsSync(cookedDir())) throw new Error('No UDKGame\\CookedPCConsole folder in ' + gameDir());
  const dst = path.join(cookedDir(), PKG_NAME + '.upk'), m = readManifest(), key = PKG_NAME + '.upk';
  const bytes = upkBytes || (fs.existsSync(DEFAULT_UPK) ? fs.readFileSync(DEFAULT_UPK) : buildPackageBytes(fs.readFileSync(DEFAULT_PNG)));
  if (fs.existsSync(dst)) {
    if (!m.files[key]) throw new Error(key + ' already exists in the game folder and was not installed by this tool; it is never replaced.');
    if (md5(fs.readFileSync(dst)) === md5(bytes)) return { installed: key, to: dst, unchanged: true };
  }
  fs.writeFileSync(dst, bytes);
  m.files[key] = { installedAt: new Date().toISOString(), md5: md5(bytes), bytes: bytes.length };
  writeManifest(m);
  return { installed: key, to: dst, md5: m.files[key].md5 };
}

function uninstall() {
  if (running()) throw new Error('The game is running: close it first.');
  const dst = path.join(cookedDir(), PKG_NAME + '.upk'), m = readManifest(), key = PKG_NAME + '.upk';
  if (!fs.existsSync(dst)) { delete m.files[key]; writeManifest(m); return { removed: false, reason: 'not installed' }; }
  if (!m.files[key]) throw new Error(key + ' was not installed by this tool; it is not touched (delete it by hand if you are sure).');
  if (md5(fs.readFileSync(dst)) !== m.files[key].md5) throw new Error(key + ' was changed after it was installed; delete it by hand if you are sure.');
  fs.unlinkSync(dst); delete m.files[key]; writeManifest(m);
  return { removed: true, from: dst };
}

// ------------------------------------------------------------------ command line
async function main(argv) {
  const opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const cmd = argv[0];
  if (cmd === 'render') {
    const out = opt('--png') || DEFAULT_PNG;
    await render(out, opt('--browser'));
    console.log('wrote ' + out + ` (${W}x${H}, alpha)`);
  } else if (cmd === 'build') {
    const out = opt('--out'); if (!out) throw new Error('usage: build [--png in.png] --out <dir>');
    const real = p => path.resolve(p).toLowerCase();
    if (real(out) === real(gameDir()) || real(out).startsWith(real(gameDir()) + path.sep) && !real(out).startsWith(real(ROOT) + path.sep)) throw new Error('refusing to write inside the game folder; choose another --out (use "install" for the guarded copy)');
    const bytes = buildPackageBytes(fs.readFileSync(opt('--png') || DEFAULT_PNG));
    fs.mkdirSync(out, { recursive: true });
    const f = path.join(out, PKG_NAME + '.upk'); fs.writeFileSync(f, bytes);
    console.log(`wrote ${f} (${bytes.length} bytes, md5 ${md5(bytes)}): ${PKG_NAME}.${TEX_NAME}`);
  } else if (cmd === 'install') console.log(JSON.stringify(install()));
  else if (cmd === 'uninstall') console.log(JSON.stringify(uninstall()));
  else if (cmd === 'status') console.log(JSON.stringify(status()));
  else { console.error('usage: node tools/build-logo.js render|build|install|uninstall|status (see the top of this file)'); return 2; }
  return 0;
}

module.exports = { W, H, PKG_NAME, TEX_NAME, logoSvg, pageHtml, alphaFromTwo, render, buildPackageBytes, install, uninstall, status, DEFAULT_PNG, DEFAULT_UPK };
if (require.main === module) main(process.argv.slice(2)).then(c => process.exit(c), e => { console.error('error: ' + e.message); process.exit(1); });
