'use strict';
// Runs tests/lua/menu_test.lua (the Forge menu and the HUD layout manager of forgemenu.lua against a fake forge API and a fake canvas: every page at four
// screen sizes, keys, welcome card, fade, themes, panel stacking) on the mods of both builds. Needs a plain Lua 5.4 interpreter: env LUA_EXE,
// loader/build/test/lua.exe (built with the loader tests), or `lua` on PATH. Without one the test is reported as SKIPPED (exit 0). Reads the game's mods folders, writes nothing.
//   node tests/menu-tests.js
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const candidates = [process.env.LUA_EXE, path.join(root, 'loader', 'build', 'test', 'lua.exe'), 'lua5.4', 'lua'].filter(Boolean);
let lua = null;
for (const c of candidates) { try { const r = cp.spawnSync(c, ['-v'], { encoding: 'utf8' }); if (r.status === 0 && /Lua 5\.[34]/.test(r.stdout + r.stderr)) { lua = c; break; } } catch { /* next */ } }
if (!lua) { console.log('menu logic: SKIPPED (no Lua 5.4 interpreter: set LUA_EXE or build loader/build/test/lua.exe)'); process.exit(0); }
let bad = 0;
for (const side of ['Win32', 'Win64']) {
  const mods = path.join(game, 'Binaries', side, 'ForgeMods', 'mods');
  if (!fs.existsSync(mods)) { console.log(side + ': no mods folder, skipped'); continue; }
  const r = cp.spawnSync(lua, [path.join(__dirname, 'lua', 'menu_test.lua'), mods], { encoding: 'utf8' });
  process.stdout.write(`[${side}] ` + (r.stdout || '') + (r.stderr || ''));
  if (r.status !== 0) bad++;
}
process.exit(bad ? 1 : 0);
