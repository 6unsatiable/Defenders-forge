'use strict';
// Tests of tools/build-logo.js (the Defender's Forge logo texture package) and of the forgelogo mod files.
//   node tests/logo-tests.js <work dir outside the game>
// Writes only under the work dir (a scratch game tree with DD_GAME_DIR); the real game folder is never touched. The Lua part (tests/lua/forgelogo_test.lua)
// needs a Lua 5.4 interpreter (env LUA_EXE, loader/build/test/lua.exe or `lua` on PATH) and is reported as skipped without one.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');

const work = process.argv[2];
if (!work) { console.error('usage: node tests/logo-tests.js <work dir outside the game>'); process.exit(2); }
const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const rel = path.relative(game, path.resolve(work));
if (!rel.startsWith('..') && !path.isAbsolute(rel)) { console.error('refusing a work dir inside the game folder'); process.exit(2); }
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

let passed = 0, failed = 0;
const check = (name, cond, detail) => { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ': ' + detail : '')); } };
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const png = require('../server/assetgen/png');
const T = require('../server/assetgen/texture2d');
const { Pkg } = require('../server/mapgen/pkgmodel');
const L = require('../tools/build-logo');

// ---------------------------------------------------------------- the artwork
const svg = L.logoSvg();
check('svg is 1024x512', /width="1024" height="512"/.test(svg));
check('svg has the name', svg.includes("DEFENDER'S FORGE") && svg.includes('MOD LOADER'));
check('svg embeds the original emblem (shield, crystal, anvil)', svg.includes('linearGradient') && svg.includes('id="gem"') && svg.includes('id="steel"'));
check('svg has no external reference', !/href=|url\(http|<image/i.test(svg));
const html = L.pageHtml('#000000');
check('page html has the background', html.includes('background:#000000') && html.includes('<svg'));

// ---------------------------------------------------------------- alpha from two renders
{
  // a 4 pixel image: opaque red, half transparent blue, fully transparent, quarter white
  const px = [{ c: [255, 0, 0], a: 1 }, { c: [0, 0, 200], a: 0.5 }, { c: [0, 0, 0], a: 0 }, { c: [255, 255, 255], a: 0.25 }];
  const mk = bg => { const rgba = Buffer.alloc(16); px.forEach((p, i) => { for (let k = 0; k < 3; k++) rgba[i * 4 + k] = Math.round(p.c[k] * p.a + bg * (1 - p.a)); rgba[i * 4 + 3] = 255; }); return { width: 4, height: 1, rgba }; };
  const out = L.alphaFromTwo(mk(0), mk(255));
  const a = i => out.rgba[i * 4 + 3];
  check('alpha: opaque', a(0) === 255, a(0));
  check('alpha: half', Math.abs(a(1) - 128) <= 2, a(1));
  check('alpha: none', a(2) === 0, a(2));
  check('alpha: quarter', Math.abs(a(3) - 64) <= 2, a(3));
  check('colour is recovered from the black render', out.rgba[0] === 255 && Math.abs(out.rgba[8 + 0] - 0) <= 1 && Math.abs(out.rgba[4 + 2] - 200) <= 3, [out.rgba[0], out.rgba[4 + 2]].join(','));
  check('colour of a quarter white pixel', Math.abs(out.rgba[12] - 255) <= 4, out.rgba[12]);
  let threw = false; try { L.alphaFromTwo({ width: 1, height: 1, rgba: Buffer.alloc(4) }, { width: 2, height: 1, rgba: Buffer.alloc(8) }); } catch { threw = true; }
  check('alpha: different sizes are refused', threw);
}

// ---------------------------------------------------------------- the committed picture and package
const pngFile = fs.readFileSync(L.DEFAULT_PNG);
const img = png.decode(pngFile);
check('assets/forge-logo.png is 1024x512', img.width === 1024 && img.height === 512, img.width + 'x' + img.height);
let transparent = 0, opaque = 0, gold = 0;
for (let i = 0; i < img.width * img.height; i++) { const a = img.rgba[i * 4 + 3]; if (a === 0) transparent++; else if (a === 255) opaque++; if (a > 200 && img.rgba[i * 4] > 180 && img.rgba[i * 4 + 1] > 120 && img.rgba[i * 4 + 2] < 120) gold++; }
check('the picture has real alpha (transparent corners, opaque art, gold)', transparent > 20000 && opaque > 20000 && gold > 2000, [transparent, opaque, gold].join('/'));
check('the corners are transparent', img.rgba[3] === 0 && img.rgba[(img.width - 1) * 4 + 3] === 0);

const upk = L.buildPackageBytes(pngFile);
const upk2 = L.buildPackageBytes(pngFile);
check('the build is repeatable (same bytes twice)', upk.equals(upk2));
check('the committed assets/logo/FG_ForgeLogo.upk is what the build makes', fs.existsSync(L.DEFAULT_UPK) && md5(fs.readFileSync(L.DEFAULT_UPK)) === md5(upk), fs.existsSync(L.DEFAULT_UPK) ? md5(fs.readFileSync(L.DEFAULT_UPK)) + ' vs ' + md5(upk) : 'missing');
const pkg = Pkg.fromRaw(upk);
const names = []; for (let r = 1; r <= pkg.exports.length; r++) names.push(pkg.className(r) + ' ' + pkg.path(r));
check('the package holds the package object and one texture', names.length === 2 && names[0] === 'Package FG_ForgeLogo' && names[1] === 'Texture2D FG_ForgeLogo.ForgeLogo', names.join(' | '));
check('no export is a ForcedExport (those are only created for the package that embeds them; the game finds nothing in a standalone package otherwise)', pkg.exports.every(e => e.eflags === 0), pkg.exports.map(e => e.eflags).join(','));
let tr = 0; for (let r = 1; r <= pkg.exports.length; r++) if (pkg.className(r) === 'Texture2D') tr = r;
const m = T.parse(pkg, tr);
check('texture is DXT5 1024x512 with a full mip chain', m.format === 'PF_DXT5' && m.width === 1024 && m.height === 512 && m.mips.length === 11, `${m.format} ${m.width}x${m.height} ${m.mips.length}`);
check('texture round trips byte for byte', T.serialize(pkg, m).equals(pkg.data(tr)));
const top = T.mipPixels(m, 0);
check('the top mip keeps the transparent corner and an opaque middle', top[3] === 0 && top[(256 * 1024 + 512) * 4 + 3] > 0, top[3] + ' / ' + top[(256 * 1024 + 512) * 4 + 3]);
check('the package is small (under 1 MB)', upk.length < 1000000, upk.length);
let threw = false; try { L.buildPackageBytes(png.encode(64, 64, Buffer.alloc(64 * 64 * 4))); } catch (e) { threw = /1024x512/.test(e.message); }
check('a wrong size image is refused', threw);

// ---------------------------------------------------------------- guarded install / uninstall on a scratch tree
const tree = path.join(work, 'game');
const cooked = path.join(tree, 'UDKGame', 'CookedPCConsole');
fs.mkdirSync(cooked, { recursive: true });
process.env.DD_GAME_DIR = tree;
process.env.DD_GAME = tree;
process.env.DD_IGNORE_RUNNING_GAME = '1';
process.env.DD_TOOL_DATA = path.join(work, 'tooldata');
delete process.env.DD_FAKE_RUNNING;
const dst = path.join(cooked, 'FG_ForgeLogo.upk');
check('status before: not installed', L.status().present === false && L.status().installedByTool === false);
const r1 = L.install(upk);
check('install copies the package', fs.existsSync(dst) && md5(fs.readFileSync(dst)) === md5(upk) && r1.installed === 'FG_ForgeLogo.upk');
check('install records a manifest', JSON.parse(fs.readFileSync(path.join(work, 'tooldata', 'logo-installed.json'), 'utf8')).files['FG_ForgeLogo.upk'].md5 === md5(upk));
check('status after: installed by the tool', L.status().present === true && L.status().installedByTool === true && L.status().md5 === md5(upk));
check('a second install changes nothing', L.install(upk).unchanged === true);
check('install without bytes uses the committed package', (() => { const r = L.install(); return !!r.unchanged; })());
// a changed file is not removed
fs.appendFileSync(dst, 'x');
threw = false; try { L.uninstall(); } catch (e) { threw = /changed/.test(e.message); }
check('uninstall refuses a file that was changed after install', threw && fs.existsSync(dst));
fs.writeFileSync(dst, upk);
process.env.DD_FAKE_RUNNING = '1';
threw = false; try { L.uninstall(); } catch (e) { threw = /running/.test(e.message); }
check('uninstall refuses while the game runs', threw && fs.existsSync(dst));
threw = false; try { L.install(upk); } catch (e) { threw = /running/.test(e.message); }
check('install refuses while the game runs', threw);
delete process.env.DD_FAKE_RUNNING;
check('uninstall removes it', L.uninstall().removed === true && !fs.existsSync(dst) && L.status().installedByTool === false);
check('uninstall again is harmless', L.uninstall().removed === false);
// a foreign file with the same name is never replaced or removed
fs.writeFileSync(dst, 'not ours');
threw = false; try { L.install(upk); } catch (e) { threw = /not installed by this tool/.test(e.message); }
check('install never replaces a file it did not install', threw && fs.readFileSync(dst, 'utf8') === 'not ours');
threw = false; try { L.uninstall(); } catch (e) { threw = /not installed by this tool/.test(e.message); }
check('uninstall never removes a file it did not install', threw && fs.existsSync(dst));
fs.unlinkSync(dst);
fs.rmSync(cooked, { recursive: true, force: true });
threw = false; try { L.install(upk); } catch (e) { threw = /CookedPCConsole/.test(e.message); }
check('install without a game tree is refused', threw);

// ---------------------------------------------------------------- the command line
const run = (args, env) => cp.spawnSync(process.execPath, [path.join(root, 'tools', 'build-logo.js'), ...args], { encoding: 'utf8', env: Object.assign({}, process.env, env || {}) });
const out = path.join(work, 'cli-out');
const b = run(['build', '--out', out]);
check('cli build writes the package', b.status === 0 && fs.existsSync(path.join(out, 'FG_ForgeLogo.upk')) && md5(fs.readFileSync(path.join(out, 'FG_ForgeLogo.upk'))) === md5(upk), b.stderr);
const bad = run(['build', '--out', path.join(game, 'UDKGame', 'CookedPCConsole')], { DD_GAME_DIR: game });
check('cli build refuses a folder inside the game folder', bad.status !== 0 && /refusing/.test(bad.stderr), bad.stderr);
check('cli with no command prints usage', run([]).status === 2);
const st = run(['status'], { DD_GAME_DIR: tree, DD_GAME: tree, DD_IGNORE_RUNNING_GAME: '1', DD_TOOL_DATA: path.join(work, 'tooldata') });
check('cli status prints json', st.status === 0 && JSON.parse(st.stdout).present === false, st.stdout + st.stderr);

// ---------------------------------------------------------------- the mod files
const m32 = path.join(game, 'Binaries', 'Win32', 'ForgeMods', 'mods', 'forgelogo.lua'), m64 = path.join(game, 'Binaries', 'Win64', 'ForgeMods', 'mods', 'forgelogo.lua');
check('forgelogo.lua exists in both builds', fs.existsSync(m32) && fs.existsSync(m64));
if (fs.existsSync(m32) && fs.existsSync(m64)) check('forgelogo.lua is identical in both builds', fs.readFileSync(m32).equals(fs.readFileSync(m64)));
const src = fs.existsSync(m32) ? fs.readFileSync(m32, 'utf8') : '';
check('the mod uses the path of the texture the package holds', src.includes('"FG_ForgeLogo.FG_ForgeLogo.ForgeLogo"'));
check('the mod never passes the optional colour / blend arguments to DrawTile (they crashed the game)', !/DrawTile[^\n]*\{\s*r\s*=/.test(src));
check('the mod does not load the texture inside the render hook', !/PostRender"[\s\S]{0,400}loadTexture\(\)/.test(src));
// the tool's Settings page reads the declarations straight from the Lua source (server/ext/settings.js): all ten options must come out
{
  const { extractDeclares } = require('../server/ext/settings').internals;
  const r = extractDeclares(src);
  const call = r.calls[0];
  check('the Settings page parser finds one declaration for forgelogo and no warning', r.calls.length === 1 && call.mod === 'forgelogo' && r.warnings.length === 0, JSON.stringify(r.warnings));
  const keys = call ? [...call.defs.map.keys()] : [];
  check('the parser reads all ten options', keys.length === 10 && ['enabled', 'style', 'position', 'scale', 'opacity', 'show_version', 'animation', 'watermark_in_game', 'watermark_position', 'watermark_opacity'].every(k => keys.includes(k)), keys.join(','));
  const pos = call && call.defs.map.get('position');
  check('the position choice has its options and a default', pos && pos.map.get('default') === 'top_right' && pos.map.get('options').arr.length === 7 && pos.map.get('type') === 'choice');
  const sc = call && call.defs.map.get('scale');
  check('the size option has a range', sc && sc.map.get('min') < 1 && sc.map.get('max') > 1 && sc.map.get('type') === 'number');
  check('the mod has a page label', call && call.opts.map.get('label') === "Defender's Forge logo");
}

// ---------------------------------------------------------------- the Lua part
const candidates = [process.env.LUA_EXE, path.join(root, 'loader', 'build', 'test', 'lua.exe'), 'lua5.4', 'lua'].filter(Boolean);
let lua = null;
for (const c of candidates) { try { const r = cp.spawnSync(c, ['-v'], { encoding: 'utf8' }); if (r.status === 0 && /Lua 5\.[34]/.test(r.stdout + r.stderr)) { lua = c; break; } } catch { /* next */ } }
if (!lua) console.log('forgelogo Lua logic: SKIPPED (no Lua 5.4 interpreter: set LUA_EXE or build loader/build/test/lua.exe)');
else {
  for (const side of ['Win32', 'Win64']) {
    const mods = path.join(game, 'Binaries', side, 'ForgeMods', 'mods');
    if (!fs.existsSync(path.join(mods, 'forgelogo.lua'))) { check(side + ': forgelogo.lua present for the Lua test', false); continue; }
    const r = cp.spawnSync(lua, [path.join(__dirname, 'lua', 'forgelogo_test.lua'), mods], { encoding: 'utf8' });
    process.stdout.write(`[${side}] ` + (r.stdout || '') + (r.stderr || ''));
    check(side + ': Lua logic test passes', r.status === 0);
  }
}

console.log(`logo tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
