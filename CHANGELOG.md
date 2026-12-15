# Changelog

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
