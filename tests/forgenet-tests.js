'use strict';
// Runs tests/lua/forgenet_test.lua (the multiplayer logic of the Lua mods, against a fake forge API) on the mods of
// both builds. Needs a plain Lua 5.4 interpreter: env LUA_EXE, loader/build/test/lua.exe (built with the loader tests),
// or `lua` on PATH. Without one the test is reported as SKIPPED (exit 0). Reads the game's mods folders, writes nothing.
//   node tests/forgenet-tests.js
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.resolve(__dirname, '..');
const game = path.resolve(root, '..');
const candidates = [process.env.LUA_EXE, path.join(root, 'loader', 'build', 'test', 'lua.exe'), 'lua5.4', 'lua'].filter(Boolean);
let lua = null;
for (const c of candidates) { try { const r = cp.spawnSync(c, ['-v'], { encoding: 'utf8' }); if (r.status === 0 && /Lua 5\.[34]/.test(r.stdout + r.stderr)) { lua = c; break; } } catch { /* next */ } }
if (!lua) { console.log('forgenet logic: SKIPPED (no Lua 5.4 interpreter: set LUA_EXE or build loader/build/test/lua.exe)'); process.exit(0); }
let bad = 0;
for (const side of ['Win32', 'Win64']) {
  const mods = path.join(game, 'Binaries', side, 'ForgeMods', 'mods');
  if (!fs.existsSync(mods)) { console.log(side + ': no mods folder, skipped'); continue; }
  for (const t of ['forgenet_test.lua', 'forgejoin_test.lua']) {
    const r = cp.spawnSync(lua, [path.join(__dirname, 'lua', t), mods], { encoding: 'utf8' });
    process.stdout.write(`[${side}] ` + (r.stdout || '') + (r.stderr || ''));
    if (r.status !== 0) bad++;
  }
}
process.exit(bad ? 1 : 0);
