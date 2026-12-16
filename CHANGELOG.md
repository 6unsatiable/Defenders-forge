# Changelog

## 0.5.0 release (2026-12-15)
- Version 0.5.0. Package `packages/forge-starter-1.8.forgemod` holds all 46 mods as they are now in both builds (1.7 removed); `packages/index.json`, `docs/site-index`, the assets and the executables were regenerated.
- Multiplayer works on loopback (two real game windows, 32-bit host and 64-bit client): see the "Multiplayer works" entry below and `docs/multiplayer.md`. Not proven: a real network, more than two players, whole missions with two players.
- QA rounds: `docs/feature-matrix.md` (linked from the README and the docs index, part of the static docs site) lists every feature with build, status and evidence; 18 real bugs fixed across the two QA groups, 5 in the web editor (shared `web/nav.js` navigation, replay page null errors, 375 px layout, docs bundled into the executables, four unnamed controls).
- Final independent review: `node tests/all.js` and the loader tests re-run; mods mirrored byte-identically; loader in `prebuilt`, `build` and both game builds identical.

## QA round, group 2 progression, content and infrastructure mods (2026-12-15, late evening)
Full results: `docs/feature-matrix.md` (second part). Real game, 32-bit (commands, hooks, numbers) and 64-bit (the same fixes and a command sweep), all 46 mods loaded together. 492 settings of 20 mods set, read back, clamped and reset on both builds with 0 failures; 17 mods switched off and on again with no Lua error; self-test on 64-bit 14 PASS 0 FAIL 1 WARN.
Fixed (found in the running game)
- `perks`: defense health perk flickered with two or more defenses (bases kept by `path()`, shared by all defenses of a kind; the game also rewrites a defense's maximum health every few seconds, now put back by a hook after `DunDefTower.UpdateCachedHeroModifieres`); local hero / damage checks by object id instead of path.
- `customheroes`: a hero variant was lost after a respawn (size stayed 1.25 instead of 1.375).
- `dashboard` speed control, `forgemenu` Run speed and `chaos` Sprint: `GroundSpeed` is reset by the game within 0.28 s; they now use `AdditionalSpeedMultiplier` (Sprint 1214 held for 4 s, dashboard speed x3 2429 held for 8 s, both restore).
- `loot` / `forgeprogress`: items made by `drop` no longer unlock achievements ("the Lucky") or reset the pity timer.
- `crashguard disable` refuses a name that is no loaded mod.
- `spectate`, `friends`, `replay`, `effoverlay`: players are compared by object id, not path (found by reading; matters only in multiplayer, not reproduced).
Not verified: multiplayer for all of these, real key presses / screenshots of the group's menu pages, the visible effect of most settings, a full roguelike run and a completed challenge (earlier rounds), the 10 to 15 ms maxima in `perf` of several mods.

## QA round, group 1 core gameplay mods (2026-12-15, night)
Full results: `docs/feature-matrix.md` (every feature, build, status, evidence). Real game, 32-bit in full and 64-bit for the same checks, real key presses and mouse for the menu.
Fixed (all found in the running game)
- `damagemeter`: only the first kill of each enemy class counted per wave, and in multiplayer every player shared one row (identity by object path; all enemies of a class, and all players, share one path). Now `obj:id()`, players by name.
- `combathud`: one health bar per enemy type (same cause); the mana / cooldown panel stayed away after a level change (a cached controller of the old level). New accessor `CombatHud.tracked()`.
- `lootfilter`: every drop marker showed the first drop's rarity and name; killing any ordinary goblin paid out the loot goblin's loot. New accessor `LootFilter.drops()`.
- `heroprofiles`: the profile was not applied again after a respawn or in the next level; switching it off now puts the original size and colours back.
- `cheats`: `mana <n>` lasted two seconds (the game rewrites the maximum every 3 s); it is kept until the new `mana off`.
- `chaos off` / `boss off` also clear a modifier or event that was started by hand while the mod was off.
- `maps`: `waves=N` and the custom `mission` settings no longer apply to levels the game loads itself afterwards; the scripted-level check restarts for every level.
- Loader: a hook running inside a test-bridge script no longer clears the script's deadline (a runaway loop around a game call froze the game); FNames created after the loader's snapshot are read from the live name table and the snapshot is rebuilt when the name table grows (an empty `SeqEvent_RemoteEvent.EventName` made the scripted level `CrystalArea1` fall back to the no-enemies path). `loader/prebuilt` and both game builds updated; loader tests pass (infra 78, settings 84, marshal 3307 / 43, detour); backup of the old source `loader/proxy.pre-qa1.cpp.bak`.
Verified: see the matrix (307 settings round-tripped on both builds, menu: 8 main pages and 29 More pages with real key presses, hotkeys, key capture, mouse, chaos / boss events / run modifiers / wave script numbers, loot and loot filter on the real item box, layout and blueprint positions, host panel difficulty scaling, self-test 14 PASS 0 FAIL).
Not verified: multiplayer for these mods, `glowunlock` / `skipmovies` switched off, `EmeraldCity` / `Frostdale`, a few run modifiers and boss events from earlier rounds that were not repeated (matrix, last section).

## Multiplayer works (2026-12-15, evening)
Found: the engine always uses the Steamworks net driver (one global flag); a copy without Steam has no Steam sockets, so hosting bound no port and joining said "Error initializing network layer." The second game window that "hung at the splash" was a Direct3D device-lost loop (needs the foreground), not DRM.
Added
- Loader: `forge.netdriver()` / `forge.netdriver("ip"|"steam")` (switches the engine to its UDP driver, port 7777; 32 and 64-bit), `obj:id()` (object address). `loader/prebuilt` and both game builds updated; `loader/proxy.pre-netdriver.cpp.bak` is the code before.
- `forgejoin.lua`: setting `netdriver` (default `ip`), `forgehost start [Map] [force]` / `ForgeJoin.host` (host without the menu), `netDriver` in `mp.json`, the status and menu page report the driver.
- `research/multiplayer/NOTES.md` (lab notebook, disassembly, measurements) and `research/multiplayer/scripts`.
Fixed
- `ForgeNet.isLocalPawn` and the `hostpanel` roster used object paths, which are the same for every player in a real game (every pawn counted as yours; votes and ready marks shared one key). Now object identity and `obj:id()`.
Changed
- Play page / tunnel / lobby texts: the game port is **UDP 7777** (verified), forward UDP only; the Host tab's command is `forgehost start <map>`; no more "nothing can connect" warnings. Docs: `docs/multiplayer.md` (status, 8b, 8), `MODDING.md`, `docs/api-reference.md`.
Verified in the real game (two windows, loopback): host from the menu and with `forgehost start`, join, mission, host-only refusals, leave / re-join, Easy connect tunnel. Not verified: a real network, more than two players, real Steam client.
Tests: `forgejoin_test.lua` 93 checks, `forgenet_test.lua` 95, `lobby-tests.js` 223.

## UI QA round (2026-12-15)
Fixed
- One shared navigation (`web/nav.js`) on all 18 editor pages: the same 18 links in the same order, current page marked, scrolls sideways on a phone. Before, 12 pages had partial or different link lists and some had no link to pages such as Balance or Workshop.
- Replay page: "Reset filters" (and the search box, scrubber and timeline drag) threw a TypeError when there was no replay yet; the handlers now do nothing without a replay.
- 375 px layout: the headers wrap and the three-column editors (Items, My items, Missions, Mods) stack and scroll instead of being cut off.
- The single-file executables now contain the documentation (`docs`), so the Docs page works in the .exe / Linux binary (it showed "documentation folder not found"); both rebuilt.
- Accessible names for four unlabeled fields (name field in the item editor, share code box, balance field and slot pickers, tunnel reply box).
Tests: `tests/web-nav-tests.js` (135 checks, in all.js); the per-page nav checks in the perf, replay, settings, mods and workshop tests now read `nav.js`.
Docs: `docs/ui-qa.md` (per-page results).

## 0.4.1 (2026-12-15)
Release: version 0.4.1. The package `packages/forge-starter-1.7.forgemod` holds all 46 mods (adds `forgejoin.lua`; replaces 1.6, which held 45); the banner, social image and architecture picture say 46 mods.

Added
- Mod `forgejoin.lua` (multiplayer join helper): `forgejoin <ip:port> [force]`, `forgehost`, `ForgeJoin.join`, `bridge\mp.json` for the Play page, a "Multiplayer" menu page, 6 settings. Joins with `PlayerController.ClientTravel` (the console `open` does nothing in this game).
- Loader: `forge.fs` bridge area can write `mp` and read `modset` (while `Bridge=1`); `loader/prebuilt` updated; `loader/proxy.pre-forgejoin.cpp.bak` is the code before.
- Tests: `tests/lua/forgejoin_test.lua` (69 checks, in `tests/forgenet-tests.js`), 5 more `infra_test.cpp` checks.
Changed
- The Play page's manual join command is `forgejoin <address>` (was `open <address>`); the fixed join script falls back to `ClientTravel`.
- Findings (docs/multiplayer.md 8b): the game binds no port while hosting (no net driver) and a join answers "Error initializing network layer."; tunnel and Play page text say so.

## 0.4.0 (2026-12-15)
Release: version 0.4.0. The package `packages/forge-starter-1.6.forgemod` holds all 45 mods (replaces 1.5, which held 22); the prebuilt loaders in `loader/prebuilt` are the current build; the mod limit of a package manifest is now 60 (was 40); the checker knows `forge.describe` and `forge.cursor`; the banner, social image and architecture picture say 45 mods.

Fixed (review)
- Workshop checker: `forge.fs`, `forge.perf`, `forge.guard` and `forge.mods` were reported as "does not have" (26 false errors on the shipped mod set); they are known API now.
- `replay.lua` recorded "Dungeon Defenders - The Summit" as the map on every level (the game's `GetMapName` returns that text everywhere); it now uses the mission's name (or the level file). `blueprint.lua` compares the level file name for "only place on the same map". Replay recording can no longer break the flash line, and long recordings are saved less often so one save stays short.
- `itemsorter.lua` re-checks every item (same object, same id) right before writing the box back and refuses when anything was sold, picked up or moved while it was reading; `blueprint.lua` and `heroswap.lua` menu pages remember their costly lookups for 1 to 1.5 s (the menu asks for rows several times per frame).

Added
- Loader: `forge.fs` gained the areas `bosses` and `heroes` (data files `<name>.lua`: read, write, list, delete; up to 256 KB; never run, parsed as data); `proxy.pre-wave5.cpp.bak` is the code before; `loader/tests/infra_test.cpp` has 13 more checks (71).
- Mods: `commondefs.lua` (`ForgeDefs`: a parser for Lua table-literal data files, no code runs), `customenemies.lua` (custom enemy types and bosses with phase scripts: enrage, summoned adds, shield, heal, HUD telegraph and boss bar; built-in variants, `ForgeMods\bosses\<name>.lua` files, wave scripts through `custom:<name>`, boss events through `boss_custom`, random variants; 73 settings), `customheroes.lua` (in-level hero stat / ability tweak profiles that never touch the save; 70 settings), `pvpscore.lua` (co-op ranking by damage / kills / builder / mvp, solo score against targets with grades, end-of-run stat cards; 31 settings), `spectate.lua` (the game's own spectator functions for a downed hero: follow, cycle, free camera, HUD line; 12 settings), `friends.lua` (recent players with favourites and notes; 12 settings). Every option is a `forge.settings` setting, a menu page and a console command (`ce`, `ch`, `pvp`, `spec`, `friends`).
- Wave editor: enemy names of the form `custom:<name>` are accepted and a **+ Custom enemy** chip adds one; `waves.lua` plays them; `bossevents.lua` has the setting `boss_custom`.
- Tests: `tests/content-tests.js` (122 logic checks per build against a fake game with forced players), 4 new wave editor checks, `selftest.lua` checks the new helper tables.
- Loader: per-mod frame cost (`forge.perf.snapshot`, `forge.perf.errors`), `forge.mods()`, restricted file access `forge.fs` (replays, waves, two bridge status files), the crash guard (`forge.guard`, `crashguard.json`, `[Forge] BootCheckSeconds`); `proxy.pre-wave4.cpp.bak` is the version before; tests in `loader/tests/infra_test.cpp`.
- Mods: `perfprobe.lua` (writes `bridge\perf.json`), `replay.lua` (writes `replays\<id>.json`), `waves.lua` (plays Wave editor scripts through the game's wave tables), `crashguard.lua` (breaks crash loops), `selftest.lua` (in-game PASS / FAIL list). Each has settings, console commands and a Forge menu page.
- Mods: `itemsorter.lua` (item box sort presets through a verified array rewrite, locked items never moved, undo, favourites and tags), `shoppinglist.lua` (which missions suit the items you want, from the game's drop table), `blueprint.lua` (named, relocatable, rotatable defense layouts with a cost estimate), `effoverlay.lua` (mana spent against damage dealt per defense, on screen), `minimap.lua` (HUD radar), `heroswap.lua` (choose the hero for the next level, restart with it), `resume.lua` (start the last mission again). `maps.lua` exports `Maps.run(text)` and uses the chosen hero; `layout.lua` exports `Layout.place`.
- Mods: `forgeprogress.lua` (shared run events: level, runstart, wave, kill, death, drop, tower, victory, gameover, runend; forces the game's victory on levels shortened with `waves=N`), `perks.lua` (a perk tree with permanent bonuses to damage, health, mana, speed, regeneration, item quality, defense damage and health and damage taken, earned by playing, with caps and respec; effects re-applied after the game's 3-second stat refresh), `achievements.lua` (43 achievements, toasts, titles, perk-point rewards), `roguelike.lua` (seeded branching run map with combat / elite / shop / rest / boss nodes, lives, gold, boon drafts, resumable), `challenges.lua` (daily and weekly seeded challenges with rotating rewards, a pity timer for rare drops). 174 settings, consoles `progress`, `perks`, `ach`, `rogue`, `challenge`, `pity`, menu pages Perks, Achievements, Roguelike, Challenges. `selftest.lua` checks their helper tables.

## 0.3.0 (2026-12-15)
Fixed
- Save layout: a hero is its record, its own int32 count of worn items, then the items (found by letting the game write a save with two heroes). The parser, save sync, hero export and hero import now agree with it; before, worn gear was read as the item box or a shop shelf and hero import wrote a layout the game could crash on.
- Loot filter and `junk sell` never treat an unreadable grade / rating / stat as zero (that made the item look worthless and sellable); such items are left alone.
- Run-mod draft keys (Num 1 to 3) are no longer swallowed while no draft is open (`ForgeKeys` actions may return `false` for "key not used").

Added
- `maps.lua`: scripted levels without a wave cycle (CrystalArea1) now get their own Start/Setup/Spawn remote events fired, so the hero spawns through the level's own flow and its boss fight runs (setting "Run scripted levels").
- Builds page: "Add as a new hero" (adds a hero slot with its gear to the save; verified by loading the result in the 64-bit game).
- `damagemeter.lua`: per-player damage, rolling DPS, kills, biggest hit, wave / level / session totals, wave summary panel and log line, configurable overlay, `meter` command; feeds the dashboard (`meter`).
- `combathud.lua`: enemy health bars (nearest N, range, bosses only), boss banner with fight timer, wave preview, mana bar and ability cooldowns; every element has its own switch, position and size, a draw budget and `combathud perf`.
- `forgekeys.lua`: rebind the menu keys and bind optional hotkeys (god mode, meter, combat HUD, status panel) by pressing a key in the menu; live conflict warnings from the game's own key table.
- Forge menu: three colour themes (gold, ocean, crimson) and a text size setting; other overlays can follow the theme (`ForgeMenu.theme()`).

- `hostpanel.lua`: host-only menu page and `host` command: kick, difficulty change and vote, shared settings push to clients, chat `!commands` (ping, ready, vote, score, mvp), ready check, end-of-run scoreboard and MVP from the damage meter. Everything is gated by `ForgeNet.isHost()`.
- `DamageMeter.snapshot([scope])` takes an optional scope.
- Starter package 1.5 holds all 22 mods (1.4 removed); `packages/index.json` regenerated.
- Smoke test: checks the damage meter, key bindings, run mods, loot filter, layout and host panel too.

## 0.2.0 (2026-12-15)
Added
- Workshop page: package cards with install / update / uninstall, offline index (`packages/index.json`), static compatibility checker for
  installed mods in both builds, safe-mode switch (`[Forge] SafeMode`), opt-in online index.
- Builds page: hero and item export, `DDF1:` share codes, import with preview, build library, compare, health check and repair.
- Dashboard page and `dashboard.lua`: live numbers and whitelisted controls through the test bridge.
- Dev tools page: logs and crash reports, Lua console, mod scaffolds, bug-report bundle.
- History page: save snapshots, diff and restore, stat tracker, rule presets, setup export / import, first-run wizard.
- Docs page and `docs/` guides, cookbook of 17 example mods, API reference.
- Loader: safe mode, boot guard (`AutoSafeMode`), `forge.settings`, Mod settings menu, key swallowing, mouse support, `forge.describe`, `forge.cursor`.
- Mods: `loot`, `bossevents`, `forgemult`, `dashboard`, `chaos`, `forgemenu` item box editor.
- Starter package 1.4 with all 15 mods.
- Tests for all of the above; `tests/all.js` now runs 16 suites (settings and save backup suites added).

Fixed
- Loot re-roll and the item box editor handled stat slots 1..10 instead of 0..10.
- Junk selling treated an unreadable lock flag as unlocked (now treated as locked).
- Dashboard: speed base reset per level, capped logs, array `cmd` refused.
- Settings parser skips a UTF-8 BOM; Workshop safe-mode routes refuse while the game runs.
- Builds library: `lib:` entries are validated, Bool and Float range limits.
- missions-tests retries one stale keep-alive socket reset (test-only fix).

## 0.1.0
Editor, save editor, Mods page (32/64-bit), missions editor, loader with Lua mods, packages, executables.
