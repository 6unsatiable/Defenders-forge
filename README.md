<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg">
  <img src="assets/banner-dark.svg" alt="Defender's Forge: golden shield emblem with a crystal above an anvil, castle towers behind" width="100%">
</picture>

**A mod tool, a Lua loader and 47 in-game mods for Dungeon Defenders.**
Edit items and heroes, script the game in Lua, watch your run live, and share what you build.

[![CI](https://github.com/6unsatiable/Defenders-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/6unsatiable/Defenders-forge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-e8b455?labelColor=14161e)](LICENSE)
[![Version 0.6.0](https://img.shields.io/badge/version-0.6.0-e8b455?labelColor=14161e)](CHANGELOG.md)
[![Platforms](https://img.shields.io/badge/tool-Windows%20%28Linux%20untested%29-62b0ff?labelColor=14161e)](docs/linux-wine.md)
[![Game builds](https://img.shields.io/badge/game%20builds-32--bit%20%7C%2064--bit-6fd58a?labelColor=14161e)](MODDING.md)
[![Node 22+](https://img.shields.io/badge/node-22%2B-6fd58a?labelColor=14161e)](CONTRIBUTING.md)

[Quick start](#quick-start) | [Install guide](INSTALL.md) | [Features](#features) | [Gallery](#gallery-illustrations) | [How it works](#how-it-works) | [Docs](#documentation) | [Status](#status-and-honesty)

</div>

<img src="assets/divider.svg" alt="" width="100%">

> **Unofficial fan project.** Defender's Forge is not affiliated with, authorised by or endorsed by Trendy Entertainment.
> It needs **your own legitimate copy** of Dungeon Defenders. It **ships no game files** and makes **no crack or DRM changes**:
> it never touches the launcher or copy-protection files. All artwork in this repository is original and contains no game art.
> "Dungeon Defenders" belongs to its owners and is named only to say what the tool works with.

## Quick start

1. **Get Node.js 22 or newer** from [nodejs.org](https://nodejs.org) (or use the prebuilt executable from a release, which needs no Node).
2. **Put the tool folder inside your Dungeon Defenders folder** (it expects the game one level up) and double-click `Start Mod Tool.bat`.
3. **Open <http://localhost:8777>.** Edit something, press **Apply to game** (with the game closed), then play. Press **Restore original game** any time to undo.

Everything the tool changes is backed up first, and writes are refused while the game is running. **Full step-by-step guide: [INSTALL.md](INSTALL.md).** More detail: [Getting started](docs/getting-started.md) and [README.txt](README.txt).

## Features

### Editor tool pages

Seventeen pages in one dark, gold-trimmed web app that runs only on your own PC (`localhost`).

<table>
<tr>
<td width="64"><img src="assets/icons/editor.svg" alt="" width="40"></td><td><b>Editor</b><br>Items, pets, armour, heroes and game rules with a live preview. Apply and Restore with backups.</td>
<td width="64"><img src="assets/icons/save.svg" alt="" width="40"></td><td><b>My items</b><br>Edit your own save: heroes, owned items, item box. Rules check, backup and undo.</td>
</tr>
<tr>
<td><img src="assets/icons/mods.svg" alt="" width="40"></td><td><b>Mods</b><br>Install, switch and copy mods between the 32 and 64-bit builds.</td>
<td><img src="assets/icons/missions.svg" alt="" width="40"></td><td><b>Missions</b><br>Add your own campaign entries and maps to the package.</td>
</tr>
<tr>
<td><img src="assets/icons/workshop.svg" alt="" width="40"></td><td><b>Workshop</b><br>Package cards, install / update / uninstall, compatibility checker, safe-mode switch.</td>
<td><img src="assets/icons/builds.svg" alt="" width="40"></td><td><b>Builds</b><br>Export hero builds, <code>DDF1:</code> share codes, import with dry run, library and compare.</td>
</tr>
<tr>
<td><img src="assets/icons/dashboard.svg" alt="" width="40"></td><td><b>Dashboard</b><br>Live numbers and whitelisted controls from the running game.</td>
<td><img src="assets/icons/devtools.svg" alt="" width="40"></td><td><b>Dev tools</b><br>Log and crash viewer, Lua console, mod scaffolds, bug-report bundle.</td>
</tr>
<tr>
<td><img src="assets/icons/history.svg" alt="" width="40"></td><td><b>History</b><br>Save snapshots, diff, restore, stat tracker, rule presets, setup export, first-run wizard.</td>
<td><img src="assets/icons/docs.svg" alt="" width="40"></td><td><b>Docs</b><br>Guides, cookbook, API reference and search, built into the tool.</td>
</tr>
<tr>
<td><img src="assets/icons/wave.svg" alt="" width="40"></td><td><b>Wave editor</b><br>Shape enemy waves on a timeline.</td>
<td><img src="assets/icons/balance.svg" alt="" width="40"></td><td><b>Balance</b><br>Tune balance values; applies like the main editor.</td>
</tr>
<tr>
<td><img src="assets/icons/perf.svg" alt="" width="40"></td><td><b>Profiler</b><br>Per-mod frame cost from the running game.</td>
<td><img src="assets/icons/replay.svg" alt="" width="40"></td><td><b>Replays</b><br>Review recorded run timelines (demo data switch included).</td>
</tr>
<tr>
<td><img src="assets/icons/backups.svg" alt="" width="40"></td><td><b>Save backups</b><br>Backup when the game starts, keep the last N, checked restore.</td>
<td><img src="assets/icons/modindex.svg" alt="" width="40"></td><td><b>Mod index</b><br>Builds a static package site you can publish with GitHub Pages.</td>
</tr>
<tr>
<td><img src="assets/icons/settings.svg" alt="" width="40"></td><td><b>Settings</b><br>Tool and mod settings in one place.</td>
<td></td><td></td>
</tr>
</table>

### In-game mods

Forty-five Lua mods ship in the starter package (both builds identical). A few highlights:

<table>
<tr>
<td width="64"><img src="assets/icons/meter.svg" alt="" width="40"></td><td><b>Damage meter</b><br>Per-player damage, rolling DPS, kills, wave summaries.</td>
<td width="64"><img src="assets/icons/hud.svg" alt="" width="40"></td><td><b>Combat HUD</b><br>Enemy bars, boss banner and timer, wave preview, mana bar, cooldowns.</td>
</tr>
<tr>
<td><img src="assets/icons/runmods.svg" alt="" width="40"></td><td><b>Run modifiers</b><br>Draft, hardcore, endless and daily modes.</td>
<td><img src="assets/icons/loot.svg" alt="" width="40"></td><td><b>Loot filter</b><br>Filter, drop markers, item box search and compare, loot goblin.</td>
</tr>
<tr>
<td><img src="assets/icons/boss.svg" alt="" width="40"></td><td><b>Boss events</b><br>Special encounters layered onto waves.</td>
<td><img src="assets/icons/chaos.svg" alt="" width="40"></td><td><b>Chaos waves</b><br>Random wave twists with exact, restorable numbers.</td>
</tr>
<tr>
<td><img src="assets/icons/menu.svg" alt="" width="40"></td><td><b>Menus, themes, hotkeys</b><br>In-game Forge menu, three colour themes, rebindable keys (<code>forgekeys</code>).</td>
<td><img src="assets/icons/dashboard.svg" alt="" width="40"></td><td><b>Dashboard feed</b><br>Sends live numbers to the tool page (opt-in bridge).</td>
</tr>
<tr>
<td><img src="assets/icons/host.svg" alt="" width="40"></td><td><b>Host panel</b><br>Kick, difficulty, vote, ready check, MVP scoreboard (host only).</td>
<td><img src="assets/icons/safe.svg" alt="" width="40"></td><td><b>Safe mode</b><br>Boot guard: a killed start makes the next run load no mods.</td>
</tr>
<tr>
<td><img src="assets/icons/crash.svg" alt="" width="40"></td><td><b>Crash reports</b><br>Plain-language report naming the likely mod and last game calls.</td>
<td><img src="assets/icons/tower.svg" alt="" width="40"></td><td><b>Defense layout</b><br>Save and rebuild a tower layout.</td>
</tr>
</table>

Also in the set: perks, achievements, a roguelike run map and daily challenges, custom enemies and bosses, custom hero tweaks, a wave script runner for the Wave editor, an item box sorter, a mission shopping list, defense blueprints, a minimap, hero swap and resume, a profiler feed, a replay recorder, a crash guard that switches off the mod behind a crash loop, an in-game self-test, spectate, recent players, co-op ranking, god mode, glow unlock, movie skip, cheats, custom items, hero profiles, maps, ForgeNet / ForgeMult helpers. See [MODDING.md](MODDING.md).

### Loader

<table>
<tr>
<td width="64"><img src="assets/icons/loader.svg" alt="" width="40"></td><td><b>One <code>dinput8.dll</code> proxy</b><br>The same source builds the 32-bit and 64-bit loader. If the engine layout does not match, hooks switch themselves off. Ready-made builds are in <code>loader/prebuilt</code>.</td>
<td width="64"><img src="assets/icons/lua.svg" alt="" width="40"></td><td><b>Lua 5.4 API</b><br>Hooks, <code>forge.call</code>, commands, per-frame code, timers, saved data, key and mouse input.</td>
</tr>
<tr>
<td><img src="assets/icons/package.svg" alt="" width="40"></td><td><b>Struct and array access</b><br>Read and write engine structs and lists, <code>forge.describe</code> to inspect the engine.</td>
<td><img src="assets/icons/settings.svg" alt="" width="40"></td><td><b>Settings and safe mode</b><br><code>forge.settings</code>, a Mod settings menu page, boot guard, sandbox with a 0.1 s hook budget.</td>
</tr>
</table>

### Docs and packages

<table>
<tr>
<td width="64"><img src="assets/icons/docs.svg" alt="" width="40"></td><td>User guides, a cookbook of 17 example mods and a generated API reference, in the tool and as a static site (<code>node docs/build-docs.js</code>).</td>
<td width="64"><img src="assets/icons/package.svg" alt="" width="40"></td><td><code>.forgemod</code> packages: share mods as one file. The starter package holds all 47 mods; <code>packages/index.json</code> feeds the Workshop offline.</td>
</tr>
</table>

## Gallery (illustrations)

> These four images are **hand-drawn illustrations with invented data**, not screenshots. Real screenshots of the tool pages were not committed so that no game item art or personal data can slip in.

<table>
<tr>
<td width="50%"><img src="assets/mock-dashboard.svg" alt="Illustration of the Dashboard page: four gauges, a damage chart and control buttons (demo data)"><br><sub>Dashboard</sub></td>
<td width="50%"><img src="assets/mock-workshop.svg" alt="Illustration of the Workshop page: six package cards with install buttons (mock data)"><br><sub>Workshop</sub></td>
</tr>
<tr>
<td><img src="assets/mock-wave-editor.svg" alt="Illustration of the Wave editor: wave rows with coloured enemy blocks (mock data)"><br><sub>Wave editor</sub></td>
<td><img src="assets/mock-ingame-hud.svg" alt="Illustration of the in-game overlay: damage meter, wave counter, enemy bar and mana bar over an abstract castle skyline"><br><sub>In-game overlay (abstract, no game art)</sub></td>
</tr>
</table>

## How it works

<img src="assets/architecture.svg" alt="Architecture diagram: browser editor talks over HTTP to a local Node server, which reads and writes game files and saves and writes Lua mods; inside the game the dinput8 loader runs a Lua sandbox and an opt-in test bridge sends live numbers back to the server" width="100%">

The editor is a plain Node.js server with no npm dependencies. The loader lives inside the game process and runs Lua mods that reload while the game is running.

## Documentation

| Read | For |
|---|---|
| [docs/index.md](docs/index.md) | start here, guide index |
| [docs/getting-started.md](docs/getting-started.md) | install and first run |
| [docs/lua-api.md](docs/lua-api.md), [docs/cookbook.md](docs/cookbook.md), [docs/api-reference.md](docs/api-reference.md) | write your own mods |
| [MODDING.md](MODDING.md) | full Lua API, loader behaviour, mod details, test bridge |
| [docs/feature-matrix.md](docs/feature-matrix.md) | every feature, build, status and evidence from the in-game QA rounds |
| [docs/multiplayer.md](docs/multiplayer.md) | hosting and joining with mods, what was proven |
| [docs/troubleshooting.md](docs/troubleshooting.md), [docs/linux-wine.md](docs/linux-wine.md) | problems, Linux / Wine |
| [CONTRIBUTING.md](CONTRIBUTING.md) | layout, extension API, tests, rules for contributions |
| [CHANGELOG.md](CHANGELOG.md) | what changed per version |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | what is built and what is verified |

## Status and honesty

Version 0.5.0. The full, detailed list is in [PROJECT_STATUS.md](PROJECT_STATUS.md); this is the short form.

- [x] **Built, offline tested:** editor and all tool pages, loader, 47 mods, packages, Windows executable and a Linux executable (built, never run). `node tests/all.js <empty dir outside the game>` runs 35 suites (about 4500 checks) with no game (last run: all ok).
- [x] **Multiplayer (proven on this PC only):** a 32-bit game hosted and a 64-bit game joined `127.0.0.1:7777` and played (two real game windows, loopback); the cause of the earlier failure was the engine's Steam net driver, fixed by `forge.netdriver("ip")`. See [docs/multiplayer.md](docs/multiplayer.md).
- [x] **Verified in the real game (one PC, 32-bit mostly; the newest mods in 32-bit in full and 64-bit for named checks, see PROJECT_STATUS.md):** hooks and console commands, god mode, item and enemy spawning, HUD drawing, struct access, Apply / Restore byte-identical, save sync, custom missions, safe mode and boot guard, settings, damage meter, combat HUD, key bindings, run modifiers, loot filter, layout, crash report.
- [ ] **Not verified:** the queued menu-page registration across six mods; hero import from the Builds page; the Workshop online fetch and drag-and-drop in a browser; loot, boss events and dashboard in 64-bit; tower and pet damage attribution; the Linux executable (never run); **multiplayer beyond one host and one client on loopback** (a real network, more than two players, whole missions with two players, most mods other than those named in `docs/multiplayer.md`).
- Known limits: live editing is Windows only; brand-new map geometry comes only from the offline generators (`server/mapgen`, `server/assetgen`: no real editor or cooker, lighting is the level's own, translucent materials are not possible, the `.upk` must be installed before the game starts); the patched Frostdale copy shows a modal "official map" box on every load; a second game window needs `Background=1` in forge.ini (borderless window) only so its START cannot wait at the splash; pet damage in the damage meter is verified in 64-bit only; the Linux executable has never been run. See [PROJECT_STATUS.md](PROJECT_STATUS.md) and [docs/feature-matrix.md](docs/feature-matrix.md).

Playing online with modded files can desync or get you removed by other players. Use at your own risk, and keep the backups.

## License and credits

Code: [MIT](LICENSE). Built with [Lua 5.4](https://www.lua.org) (MIT, embedded in the loader) and [Node.js](https://nodejs.org) (MIT, embedded in the executables). Artwork in `assets/` is original, generated by `assets/gen.js`, and covered by the same license.

Dungeon Defenders is a game by Trendy Entertainment. This project is a fan-made tool and is not connected to them.
