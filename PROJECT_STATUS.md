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
menu key capture ("press a key"), rebound menu keys, a hotkey toggling god mode, conflict warnings read from the game's key table, themes and text size. Not verified: multiplayer names, bar alignment against enemy meshes in real combat, a real keyboard press into the capture (injected through `Console.InputKey`, the same path as real keys).

Run modifiers / loot filter / layout round (32-bit in full, 64-bit spot check): draft box and pick keys, all modifier effects with exact numbers (damage x3 from Glass Cannon x Heavy Hitter, speed x2, explosion 60, heal 4 %, gravity x0.4, health and damage factors composed with chaos and boss events and restored exactly), hardcore to the Game Over screen, endless past the final wave with scaling, daily set deterministic, loot filter on the real item box (locked items untouched), loot goblin spawn with its buffs, rarity beam and label on dropped items, item box search and compare, defense layout rebuilt at the saved position.

Round of 2026-12-15 (64-bit game, live): loot (drop, junk, build list), boss events (mini boss spawned as an Ogre), dashboard (arm, live file with the `meter` block, 17 controls through `Dashboard.command`),
runmods (on, draft, summary), damage meter, combat HUD (0.8 ms per frame), hostpanel (host list, run summary): no Lua error in the log, every command answered.
Tower attribution: a Fireball Tower built through the hero's build ability killed goblins; the meter logged causer DunDefTower_Fireball with instigator = the owner's controller and credited the hero (damage and kills); the 'Defenses' row is
only used when no owner can be traced. Hero import: a hero exported by `buildlib` from a save copy was imported as a NEW hero (slot `new`) into a copy of the real save and as a replacement of a hero slot; the game loaded both saves
(no corrupt flag) with the right names, levels, class and the worn item (a pet). This found a save layout bug in the parser and the importer, fixed (below).
Save layout found and fixed: a hero is its record, then its OWN int32 count of worn items, then the items (the record's EquipmentCount field stays 0). The old parser expected the items right after the record, so a hero wearing anything was invisible
to `parse()` (its gear was read as the item box or a shop shelf), hero export lost the gear, and hero import wrote a wrong layout. A guessed 2-hero layout (count 2 plus a copied record, no per-hero count) crashed the game at load (access violation), which is how the real layout was found:
the game itself writes it when a hero is added with `DunDefHeroManager.CreateNewHero` (UserID set to 1) and `SaveHeroes(1, true)`. save.js, savesync.js, buildlib.js and their tests were changed to this layout; the Builds page can add a hero.

## Verified offline only
`node tests/all.js <empty dir outside the game>` runs 16 suites, about 2400 checks: packages, mods (32/64), save sync, end to end, workshop,
builds library, dashboard, dev tools, docs, history, missions, save load, ForgeNet logic (needs a Lua 5.4 interpreter, skipped without one).
Pages were smoke-tested in the Browser pane on throwaway servers. The Windows executable was started on a spare port and answered
`/`, `/workshop.html`, `/builds.html`, `/dashboard.html` and `/api/mods` (final build of this version).

## NOT verified
- The queued menu-page registration (`onForgeMenu` in six mods, drain in forgemenu.lua) was not run in the game; only Lua syntax (loader/build/test/lua.exe), the static checker and the forgenet tests ran.
- Hero import: verified in the 64-bit game (see Verified). Not verified: 32-bit game (same save layout assumed, only a one-hero 32-bit save was available), more than two heroes,
  a worn weapon or armour (the only worn items tested were pets), importing into a hero that wears several items, and removing a hero (not implemented).
- The workshop compatibility checker is static (tokeniser based): it can miss dynamic code and can false-positive.
  The per-build API restriction table is empty by design (no known 32/64 Lua API difference).
- Workshop online index fetch (stubbed in tests only), drag and drop of packages in a real browser, the Safe mode and Index settings tabs.
- Pet damage attribution is only circumstantial: with a projectile pet worn, no tower and a hero that issued no attacks, 2447 damage was credited to the hero (instigator = the hero controller, causer = the hero pawn); no pet actor was found to inspect directly.
- The real mouse wheel; real keyboard presses after the last loader change.
- Multiplayer: a second game window cannot run beside the first (hangs at the splash screen; DRM layer, not touched), so real host + join
  was never tested. ForgeNet is tested offline against a fake API and with a forced NetMode in the real game.
- The Linux executable was built but never run (no Linux machine). Live editing is Windows only.
- Dashboard and Workshop install while the game runs are allowed on purpose (hot reload); safe-mode and save writes refuse while it runs.

## Known gaps
- The game only services the test bridge while its window is in the foreground.
- Unlisted maps (32-bit, tested 2026-12-15): CrystalArea1 is a scripted boss level with no wave cycle; `maps.lua` now fires its own Start/Setup/Spawn events and its boss fight runs (no wave counter exists there). EmeraldCity is an ordinary wave level and works. Frostdale has no game mode and forcing one crashes the game, so it cannot be played (cause in MODDING.md). CrystalArea1 boss-fight completion (BossDied, FinishArea1) and the 64-bit build with the new event code were not tested.
- Brand-new map geometry is not possible (no editor or cooker for this build).
- The checker reports one error on the shipped mod set: forgekeys and forgemenu both hook Console.InputKey. It is deliberate (forgemenu defers to ForgeKeys while a key is being captured), not a bug.

## Building
`Build Executables.bat` (needs `tools/node-dl/linux/node` = official Linux node v26.13.0 and `tools/postject`).
Loader: `loader/build.sh all` (llvm-mingw + Lua 5.4.9 sources). Tests: see CONTRIBUTING.md.

## Safety rules used throughout
Back up before writing the game or saves; never touch DRM / launcher files; mods run in a sandboxed Lua state; hooks switch off if the
engine layout check fails. Nothing here pushes to the network; the only optional network use is the Workshop index fetch, off by default.
