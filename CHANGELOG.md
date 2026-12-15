# Changelog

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
