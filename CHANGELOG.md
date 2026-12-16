# Changelog

## 0.8.0 release (2026-12-16)
- **61 mods** in both builds (47 in 0.7.1), all in `packages/forge-starter-2.3.forgemod` (2.1 removed). Thirteen came in from `contrib` (quests and modes, accessibility, item and hero pack) and `forgelogo` draws the main menu logo (`tools/build-logo.js`).
- **Tool interface in seven languages** (English, es, de, fr, pt-BR, ru, zh-CN; machine-assisted drafts).
- **Ten generated maps** as JSON in `contrib/levels`, built and installed with the Level editor.
- Server split into modules with hardened requests (security and fuzz tests), lint, CI, release and pages workflows, more documentation.
- A mod package may now hold 200 mods (the old limit of 60 was below the starter package). Tools up to 0.7.1 cannot install it.
- `node tests/all.js` runs 51 test and check runs, all ok (luasim, contrib, translation, documentation example, security, fuzz, server, lint and workflow checks are part of it now).
- Not verified: multiplayer beyond two windows on one PC, the Linux executable (never run), a physical controller, progress counting on a multiplayer client (does not work), and more; see `RELEASE-NOTES-0.8.0.md`. The sections below describe the rounds that went into this version.


## Review of the promoted mods (2026-12-16)
- Fixed: `replay` recorded every Forge notice twice once `subtitles` had been switched on; `subtitles` would announce only the first boss of each class (objects were told apart by path) and `subtitles history` printed every tag twice; the `speedrun` export wrote `"victory": null` for a lost run, its clock showed wave 0 after a game over in wave 1, and its status line called the cleared waves "wave"; `hudedit reset all` left the subtitle panel where it was.
- Checked in the game after the fixes: the replay notice, the export and the panel reset (32-bit); a sanity run with all 61 mods on both builds. The boss line was not seen in the game.

## Accessibility mods, content pack, map pack (2026-12-16)
- Promoted to both builds (61 mods): `forgepad` (controller drives the Forge menu and drafts), `colorblind` (palettes and high contrast), `hudlayout2` (mouse HUD editor), `subtitles` (event text panel), `forgepack` (30 items, 6 hero variants).
- Ten generated levels tested in the game; shipped as JSON in `contrib/levels` (build and install with the Level editor).
- Fixed: menu pages with a named switch row and no value stayed empty (`forgemenu.lua`); gamepad hint line wider than the menu; colour preview card under the menu and stale switch; subtitle panel over the mana panel; pack items counted as real drops.
- Not verified: a physical controller, equipping pack items, the boss subtitle line. Details at the top of `docs/feature-matrix.md`.

## Gameplay mods promoted (2026-12-16)
- Eight mods moved from `contrib` into the live set of both builds (56 mods): `bounties`, `newgameplus`, `bestiary`, `arenawaves`, `towerlab`, `lootrain`, `heroquests`, `speedrun`. Verified statuses are in `docs/feature-matrix.md`.
- Fixed while testing in the game: HUD positions, missing menu entries, Guardian and Barbarian quest sagas, the bestiary hover card (uses the crosshair), tower lab dummies, arena mode restore, New Game+ double offer, speedrun level names and wave number, bounty progress after a settings change.
- Known limit: progress is not counted on a multiplayer client.

## Main menu logo round (2026-12-16)
- New mod `forgelogo.lua` (mod 48, both builds, byte-identical): an original Defender's Forge logo (shield, crystal, anvil, gold on navy, name, "MOD LOADER" line, version) on the title screen and the main menu. Ten settings (`enabled`, `style` texture / vector, `position`, `scale`, `opacity`, `show_version`, `animation`, `watermark_in_game`, `watermark_position`, `watermark_opacity`), console `forgelogo`, shown in Mod settings and on the tool's Settings page. It listens to the Scaleform scenes, so it shows on `UI_TitleScreen` / `UI_MainMenu` only and fades out for hero selection, options and pop-ups. Fade in, pulse and light sweep; 0.07 ms per frame.
- New tool `tools/build-logo.js` (`render`, `build`, `install`, `uninstall`, `status`): draws `assets/forge-logo.png` (1024x512, alpha from a black and a white render), imports it as a DXT5 texture package `assets/logo/FG_ForgeLogo.upk` (about 700 KB, repeatable), guarded install into `UDKGame\CookedPCConsole` (refuses while the game runs, never replaces or removes a file it did not install). Without the package the mod draws the vector look from Canvas boxes by itself.
- Found in the game and documented in MODDING.md "Main menu logo": a loose package texture can be loaded at run time with `Object.DynamicLoadObject` (path `FG_ForgeLogo.FG_ForgeLogo.ForgeLogo`); a standalone package must not have ForcedExport exports; the engine's garbage collector (every 30 s) crashed the game while an unreferenced texture was drawn (kept alive now by a reference from the engine); optional `DrawTile` arguments crash; load from a timer, not from the render hook.
- Tests: `tests/logo-tests.js` (54 checks: artwork, alpha maths, package round trip and repeatability, guarded install and uninstall on a scratch tree, command line, mod files, Settings page parser) and `tests/lua/forgelogo_test.lua` (66 checks on both builds' mods against a fake forge API); `node tests/all.js` runs 38 suites.
- Not done: the starter package (`.forgemod` holds Lua files only; `forgelogo.lua` is not in `forge-starter-2.1` yet and the texture package is installed with the command, there is no button), other aspect ratios, 1920x1080 on a real screen of that size (the test PC's screen is 1760x990).

## 0.7.1 release (2026-12-16)
- Version 0.7.1, a performance and polish release. Package `packages/forge-starter-2.1.forgemod` holds all 47 mods exactly as they are in both builds (2.0 removed; it held the mod versions from before the performance round); `packages/index.json`, `docs/site-index`, the docs site, the assets and the executables were regenerated. `node tests/all.js` runs 37 suites, all ok.
- Since 0.7.0 (details in the follow-up round below): all 47 mods together cost about 1.1 ms per frame in a busy wave (was 5.2 to 5.7 ms); faster `obj:get`, `obj:set` and `forge.call` in the loader; the "mod ran too long" limit counts CPU time of the game thread; new command `forgeleave`; Frostdale box dismissed by a real click in the smoke test (147 checks, both builds).
- Not verified: the cause of a first `ClientTravel("MenuLevel")` being ignored (not reproduced; `forgeleave` retries), a starved game thread, a real network, more than two players, the Linux executable (never run).

## Follow-up round (2026-12-16): performance, two windows, leaving, Frostdale
- Performance: the whole 47-mod set in a busy wave (30 enemies) went from 5.7 / 5.2 ms per frame (32 / 64-bit) to 1.09 / 1.10 ms; the self-test cost check passes (it failed with 4.1 to 16 ms). Loader (`proxy.cpp`, both builds): `obj:get`, `obj:set` and `forge.call` are 16 times faster (a direct read of the object table instead of six `ReadProcessMemory` calls per handle check, function and property lookups remembered per class and name, no string copies for numbers); `forge.perf.snapshot()` has `allCalls` / `allMs` per mod. Lua: `forgenet.lua` remembers `WorldInfo`, the local controller and the controller list (`ForgeNet.first`, `controllers`, `forget`) instead of scanning all objects (7 to 10 ms) in `mode()`, `localPC()`, `players()`; `hud`, `maps`, `levels`, `heroprofiles`, `hostpanel`, `customheroes`, `lootfilter` use it; `perfprobe` has `perf scans`. No behaviour or setting changed; the self-test limit stays 4.0 ms.
- "The mod ran too long" with two game windows on one PC: the 0.1 s limit is now CPU time of the game thread, not wall-clock time (the thread is descheduled for 100 ms and more while the other window runs). No occurrence in two pair runs; the smoke test no longer tolerates it.
- New command `forgeleave [force]` (`ForgeJoin.leave`): leave to the menu and repeat `ClientTravel("MenuLevel")` until the menu level is there. The "ignored the first time" was not reproduced (cause unproven: probably a request during the join; the old pair check also matched "nopawn"). The smoke test uses it and now checks that both players really have a hero.
- Frostdale: the modal box is a Windows message box (`#32770`, "Attempted to load official map in a non-official manner"); `tests/smoke/dialog.ps1` presses OK with a real mouse click and `node tests/smoke/smoke.js --frostdale` runs the level in the 32 and 64-bit game: game type, hero, scripted events and enemies, forced victory, `forgeleave`. The level has no boss. `research/limits/frostdale.md` section 8.
- Tests: smoke test 147 checks (both builds, with Frostdale), pair 35, boots 10; Lua logic tests call `ForgeNet.forget()` when they build a new fake world. The prebuilt loaders in `loader/prebuilt` are the new ones.
- Not verified: a run with a deliberately starved game thread, a real network, the boss of Frostdale (none exists).

## 0.7.0 release (2026-12-16)
- Version 0.7.0, a polish release. Package `packages/forge-starter-2.0.forgemod` holds all 47 mods as they are in both builds (1.9 removed); `packages/index.json`, `docs/site-index`, the docs site, the assets, real screenshots and the executables were regenerated. `node tests/all.js` runs 37 suites (adds `menu-tests` and `screenshot-tests`).
- In-game: `forgemenu.lua` redrawn (title bar and breadcrumb, switch pills, number bars, key caps, scroll bar, help footer, welcome card, fades, themes with extra colours) and a HUD layout manager that stacks panels in zones that respect the game's own HUD.
- Tool pages: accessible names for about 150 inputs, main landmarks and skip links on every page, an h1 in the header, consistent page titles; Profiler page now finds `perfprobe.lua`.
- Tests: the extended smoke test (136 checks) covers both builds, a 32-bit host with a 64-bit client, and all 20 tool pages. Docs: `ui-polish-report` is in the sidebar. README gallery uses real screenshots.
- Not verified: the Linux executable (never run), a real network, more than two players. See `docs/feature-matrix.md`.

## 0.6.0 release (2026-12-16)
- Version 0.6.0. Package `packages/forge-starter-1.9.forgemod` holds all 47 mods (adds `levels`; 1.8 removed); `packages/index.json`, `docs/site-index`, the docs site, the assets and the executables were regenerated. `node tests/all.js` runs 35 suites, all ok.
- New since 0.5.0 (details in the rounds below): `levels.lua` runtime level scripts and the loader file area `levels`; `forge.ini Background=1` (borderless window so a second game window cannot wait at the splash); pet damage and pet kills in `damagemeter.lua` (settings `pets`, `col_pet`); scripted levels finished when their boss dies (`maps.lua`); the patched Frostdale copy (`patchmap.js`); custom asset writers (mesh, texture, material) and the level editor; multiplayer on loopback.
- Review fixes: `map Frostdale` redirects to `FG_Frostdale` only when the setting "map Frostdale uses FG_Frostdale" is on (a missing file sent the game back to the menu); `levels.lua` no longer keeps a script that names no map active after a level change.
- Not verified: 32-bit for the custom asset tests and for pet attribution, loose-package import, SkeletalMesh and sound, multiplayer pets, a real network, more than two players, the Linux executable (never run). See `docs/feature-matrix.md` (third part) and `PROJECT_STATUS.md`.

## Worker B round, 64-bit (2026-12-15, night): pets, custom assets, heroes, menu
- `damagemeter.lua` (both builds): the pets patch from `research/limits/proposed` is applied and verified in the game: settings `pets` (fold / split / off) and `col_pet`, pet damage and pet kills per player, summoned-ally credit (untested). Real values: pet hits arrive with `instigator` = hero controller, `causer` = hero pawn, `WhatHitMe` = the pet equipment object.
- Assets: **raw `KBoxElem` collision made generated meshes invisible and non-colliding in the real game** (component bounds garbage); `server/assetgen/meshpkg.js` now writes collision `box` as a convex hull of the 8 bounding-box corners (the raw layout stays as the internal shape `boxelem`); `server/mapgen/layout.js` keeps the prop field `importResident`; the pack checker warns that the unlit parent ignores texture alpha and the lit-parent warning says what was seen. Notebook: `research/assets/05-ingame-results.md`, status table in `docs/custom-assets.md`.
- Heroes: three imported heroes with worn weapon, armour and pet loaded and played in the 64-bit game; pets need the hero to reach their level requirement.
- Not verified: 32-bit for all of this, loose-package import, SkeletalMesh / sound, multiplayer pets.


## Maps worker round (2026-12-15, night, 32-bit)
- `maps.lua`: scripted levels (CrystalArea1, patched Frostdale) are finished when their boss dies (`FinishArea<N>` then `DoLevelVictory`, setting "Win scripted levels"); the three start events are fired one per tick (a mod tick may only use 0.1 s: one slow tick stopped the mod once); `map Frostdale` uses the patched copy `FG_Frostdale` only when the setting "map Frostdale uses FG_Frostdale" is on (default off: a missing file sends the game back to the menu, found in the live review); a stale `seenWorld` reset was fixed.
- New mod `levels.lua`: runtime level scripts (`Levels.define`, `levels list|load|stop|reload|status`). Needs the loader area `levels` to read files (`research/limits/proposed/levels-fs.patch.md`).
- Research: `research/limits/frostdale.md` section 7 (game test), corrected Frostdale / `SPECSV` text in MODDING.md.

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
