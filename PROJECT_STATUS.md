# Defender's Forge: project status (version 0.3.0, 2026-12-15)

Honest summary: everything listed under "Built" exists and passes its offline tests. "Verified in the real game" lists only what was
actually run in Dungeon Defenders on this PC. Anything not in that list should be treated as untested in the game.

## Built
| Part | Where | Notes |
|---|---|---|
| Item / pet / armour / hero / game-rule editor | `server/`, `web/index.html` | edits templates, Apply / Restore with backups |
| Save editor ("My items") and 32/64-bit save sync | `web/save.html`, `server/save.js`, `server/savesync.js` | rules check, backups, undo |
| Mods page (32 / 64-bit) | `web/mods.html`, `server/mods.js`, `server/builds.js` | install, switch, copy / sync between builds |
| Missions editor | `web/missions.html`, `server/missions.js` | custom campaign entries written to the package |
| Loader (dinput8 proxy + Lua 5.4) | `loader/proxy.cpp` | one source for 32 and 64-bit; hooks, `forge.call`, structs, settings, safe mode, boot guard, key and mouse input, crash log |
| Lua mods (22) | `Binaries/Win32|Win64/ForgeMods/mods` | godmode, glowunlock, skipmovies, hud, cheats, customitems, heroprofiles, maps, forgenet, forgemult, forgemenu, chaos, loot, bossevents, dashboard, damagemeter, combathud, forgekeys, runmods, lootfilter, layout, hostpanel (both builds identical; all are in the starter package) |
| Run modifiers, loot filter, defense layout | `Binaries/Win32|Win64/ForgeMods/mods/runmods.lua`, `lootfilter.lua`, `layout.lua`, `forgemenu.lua` | draft / hardcore / endless / daily, filter + markers + goblin, item box search and compare, layout save / load; see MODDING.md |
| Save backups | `web/backups.html`, `server/ext/savebackup.js` | backup when the game starts, keep last N, checked restore (the sandbox has no file access, so not a mod) |
| Workshop page | `web/workshop.html`, `server/ext/workshop.js` | package cards, install / update / uninstall, offline index, static compatibility checker, safe-mode switch (the online index fetch is opt-in and off) |
| Builds page | `web/builds.html`, `server/ext/buildlib.js` | hero / item export, `DDF1:` share codes, import with dry run, library, compare, health check and repair |
| Build sync into the game | `server/ext/buildsync.js` | library builds become `ForgeMods/data/loot-builds.lua` for the in-game `build` command |
| Dashboard | `web/dashboard.html`, `server/ext/dashboard.js`, `dashboard.lua` | live numbers and whitelisted controls through the test bridge (Bridge=1) |
| Dev tools | `web/devtools.html`, `server/ext/devtools.js` | log and crash viewer, Lua console, mod scaffolds, bug-report bundle |
| History and setup | `web/history.html`, `server/ext/history.js` | save snapshots, diff, restore, stat tracker, rule presets, setup export / import, first-run wizard |
| Documentation | `docs/`, `web/docs.html`, `server/ext/docs.js`, `MODDING.md` | guides, cookbook (17 example mods), API reference, search |
| Packages | `packages/forge-starter-1.5.forgemod`, `packages/index.json` | all 22 mods; installs cleanly into an empty 32 and 64-bit tree |
| Executables | `build-exe/`, `dist/` | Windows `.exe` and Linux binary (Node single-executable apps) |

## Verified in the real game (this machine, earlier sessions)
Hooks and console commands (32 and 64-bit), god mode, bright hero colours, movie skip, give item, spawn enemy, mana, timers and stored
data, HUD drawing, struct and list access, live item box editing through the menu, crash report, save sync merge, custom mission
entry, real key presses into `Console.InputKey`, in-game menu driven by keys, custom items, hero profiles, `map` / `mission` commands,
Apply / Restore (byte-identical), tool save write, Windows executable starts and serves the editor.
Latest round (32 and 64-bit, live): safe mode, boot guard (a killed start leaves the marker and the next run enters safe mode),
`forge.settings`, the Mod settings menu page, key swallowing, mouse support. In 32-bit: loot, boss events, dashboard controls (see MODDING.md).
Damage meter / combat HUD / key bindings / themes round (32-bit live, 64-bit spot-checked): damage attributed to the hero (instigator), overkill trimmed, kills, rolling DPS, wave summary panel and log line,
session totals, dashboard `meter` field; enemy bars (Canvas.Project from the HUD pass), boss banner and timer, wave preview, mana bar and a counting-down cooldown, HUD hidden while the menu is open, 0.6 to 0.9 ms per frame;
menu key capture ("press a key"), rebound menu keys, a hotkey toggling god mode, conflict warnings read from the game's key table, themes and text size. Not verified: tower and pet damage attribution,
multiplayer names, bar alignment against enemy meshes in real combat, a real keyboard press into the capture (injected through `Console.InputKey`, the same path as real keys).

Run modifiers / loot filter / layout round (32-bit in full, 64-bit spot check): draft box and pick keys, all modifier effects with exact numbers (damage x3 from Glass Cannon x Heavy Hitter, speed x2, explosion 60, heal 4 %, gravity x0.4, health and damage factors composed with chaos and boss events and restored exactly), hardcore to the Game Over screen, endless past the final wave with scaling, daily set deterministic, loot filter on the real item box (locked items untouched), loot goblin spawn with its buffs, rarity beam and label on dropped items, item box search and compare, defense layout rebuilt at the saved position.

## Verified offline only
`node tests/all.js <empty dir outside the game>` runs 16 suites, about 2400 checks: packages, mods (32/64), save sync, end to end, workshop,
builds library, dashboard, dev tools, docs, history, missions, save load, ForgeNet logic (needs a Lua 5.4 interpreter, skipped without one).
Pages were smoke-tested in the Browser pane on throwaway servers. The Windows executable was started on a spare port and answered
`/`, `/workshop.html`, `/builds.html`, `/dashboard.html` and `/api/mods` (final build of this version).

## NOT verified
- Hero import from the Builds page was never run against a real game. The worn-gear layout in the save is assumed from the existing
  parser; adding or removing a hero record is not done (hero count layout unknown).
- The workshop compatibility checker is static (tokeniser based): it can miss dynamic code and can false-positive.
  The per-build API restriction table is empty by design (no known 32/64 Lua API difference).
- Workshop online index fetch (stubbed in tests only), drag and drop of packages in a real browser, the Safe mode and Index settings tabs.
- Loot, boss events and dashboard in 64-bit; the real mouse wheel; real keyboard presses after the last loader change.
- Multiplayer: a second game window cannot run beside the first (hangs at the splash screen; DRM layer, not touched), so real host + join
  was never tested. ForgeNet is tested offline against a fake API and with a forced NetMode in the real game.
- The Linux executable was built but never run (no Linux machine). Live editing is Windows only.
- Dashboard and Workshop install while the game runs are allowed on purpose (hot reload); safe-mode and save writes refuse while it runs.
- `/api/buildlib/import` and `/api/buildlib/fix` check "save unchanged since read" only when the caller sends `version`.

## Known gaps
- The game only services the test bridge while its window is in the foreground.
- Unlisted maps: CrystalArea1 gets a hero but has no waves; Frostdale has no game mode; EmeraldCity spawned a hero unaided.
- Brand-new map geometry is not possible (no editor or cooker for this build).
- Chaos loads before ForgeMenu (file-name order) and uses it at load time; the Workshop checker flags this (a latent issue, not fixed).

## Building
`Build Executables.bat` (needs `tools/node-dl/linux/node` = official Linux node v26.13.0 and `tools/postject`).
Loader: `loader/build.sh all` (llvm-mingw + Lua 5.4.9 sources). Tests: see CONTRIBUTING.md.

## Safety rules used throughout
Back up before writing the game or saves; never touch DRM / launcher files; mods run in a sandboxed Lua state; hooks switch off if the
engine layout check fails. Nothing here pushes to the network; the only optional network use is the Workshop index fetch, off by default.
