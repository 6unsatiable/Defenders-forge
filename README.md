<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg">
  <img src="assets/banner-dark.svg" alt="Defender's Forge: golden shield emblem with a crystal above an anvil, castle towers behind" width="100%">
</picture>

### Forge your own Dungeon Defenders.

**A mod tool, a Lua loader and 61 in-game mods.**
Edit items and heroes, script the game in Lua, watch your run live, and share what you build.

[![CI](https://github.com/6unsatiable/Defenders-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/6unsatiable/Defenders-forge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-e8b455?labelColor=14161e)](LICENSE)
[![Version 0.8.0](https://img.shields.io/badge/version-0.8.0-e8b455?labelColor=14161e)](CHANGELOG.md)
[![Platforms](https://img.shields.io/badge/tool-Windows%20%28Linux%20untested%29-62b0ff?labelColor=14161e)](docs/linux-wine.md)
[![Game builds](https://img.shields.io/badge/game%20builds-32--bit%20%7C%2064--bit-6fd58a?labelColor=14161e)](MODDING.md)
[![Node 22+](https://img.shields.io/badge/node-22%2B-6fd58a?labelColor=14161e)](CONTRIBUTING.md)
[![No npm dependencies](https://img.shields.io/badge/npm%20dependencies-0-6fd58a?labelColor=14161e)](CONTRIBUTING.md)

[Quick start](#quick-start) &nbsp;|&nbsp; [Features](#features) &nbsp;|&nbsp; [Gallery](#gallery) &nbsp;|&nbsp; [How it works](#how-it-works) &nbsp;|&nbsp; [Status](#status-and-honesty) &nbsp;|&nbsp; [Roadmap](#roadmap) &nbsp;|&nbsp; [FAQ](#faq) &nbsp;|&nbsp; [Docs](#documentation)

</div>

<img src="assets/divider.svg" alt="" width="100%">

> **Unofficial fan project.** Defender's Forge is not affiliated with, authorised by or endorsed by Trendy Entertainment.
> It needs **your own legitimate copy** of Dungeon Defenders. It **ships no game files** and makes **no crack or DRM changes**:
> it never touches the launcher or copy-protection files. All artwork in this repository is original and contains no game art.
> "Dungeon Defenders" belongs to its owners and is named only to say what the tool works with.

## Why Defender's Forge

- **Safe by design.** Every file the tool changes is backed up first. Writes are refused while the game runs. **Restore original game** is one button.
- **Everything in one place.** A web editor for data, a Lua loader for behaviour, a workshop for sharing: no extra programs to hunt down.
- **Yours to extend.** The loader exposes a documented Lua 5.4 API, a cookbook of 17 example mods and a generated API reference.
- **Private and offline.** The tool listens on `127.0.0.1` only. Nothing is uploaded; online features are opt-in and say what they send.

<div align="center">

| 61 | 20 | 51 | 0 |
|:---:|:---:|:---:|:---:|
| in-game Lua mods | editor and tool pages | offline test and check runs | npm dependencies |

</div>

## Quick start

1. **Get Node.js 22 or newer** from [nodejs.org](https://nodejs.org), or use the prebuilt executable from a [release](https://github.com/6unsatiable/Defenders-forge/releases) (it needs no Node).
2. **Put the tool folder inside your Dungeon Defenders folder** (it expects the game one level up) and double-click `Start Mod Tool.bat`.
3. **Open <http://localhost:8777>.** Edit something, press **Apply to game** (with the game closed), then play. Press **Restore original game** any time to undo.

Everything the tool changes is backed up first, and writes are refused while the game is running.
**Full step-by-step guide: [INSTALL.md](INSTALL.md).** More: [Getting started](docs/getting-started.md) and [README.txt](README.txt).

## Features

### Editor and tool pages

Twenty pages in one dark, gold-trimmed web app that runs only on your own PC (`localhost`). The interface comes in seven languages: English, Spanish, German, French, Brazilian Portuguese, Russian and Simplified Chinese (the translations are machine-assisted drafts; [corrections are welcome](docs/localization.md)).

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
<td><img src="assets/icons/host.svg" alt="" width="40"></td><td><b>Play</b><br>Host or join with friends, with an opt-in Easy connect tunnel.</td>
<td><img src="assets/icons/package.svg" alt="" width="40"></td><td><b>Assets and level editor</b><br>Import custom meshes, textures and materials; build and test your own levels.</td>
</tr>
<tr>
<td><img src="assets/icons/settings.svg" alt="" width="40"></td><td><b>Settings</b><br>Tool and mod settings in one place.</td>
<td></td><td></td>
</tr>
</table>

### In-game mods

Sixty-one Lua mods ship in the starter package (both builds identical). A few highlights:

<table>
<tr>
<td width="64"><img src="assets/icons/meter.svg" alt="" width="40"></td><td><b>Damage meter</b><br>Per-player damage, rolling DPS, kills, pets, wave summaries.</td>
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
<td><img src="assets/icons/bridge.svg" alt="" width="40"></td><td><b>Dashboard feed</b><br>Sends live numbers to the tool page (opt-in bridge).</td>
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

**New in 0.8.0** (tested in the game on one PC, with the limits listed in [docs/feature-matrix.md](docs/feature-matrix.md)):

| What | Mods | Tested |
|---|---|---|
| More ways to play | `bounties`, `newgameplus`, `bestiary`, `arenawaves`, `lootrain`, `heroquests`, `speedrun`, `towerlab` | single player and host; progress is **not counted on a multiplayer client**; `towerlab` only partly works |
| Accessibility | `forgepad` (controller), `colorblind` (palettes, high contrast), `hudlayout2` (drag the HUD with the mouse), `subtitles` (text log of events) | `forgepad` with injected key events only, **no physical controller**; palettes not judged by colour-blind players |
| Content | `forgepack` (30 items, 6 hero variants) and [ten generated maps](docs/content-packs.md) that you build and install with the Level editor | items partly, each map for one wave |
| Looks | `forgelogo`, the main menu logo | 32-bit at 1760x990 |

Also in the set: perks, achievements, a roguelike run map and daily challenges, custom enemies and bosses, custom hero tweaks, a wave script runner, an item box sorter, a mission shopping list, defense blueprints, a minimap, hero swap and resume, a profiler feed, a replay recorder, a crash guard that switches off the mod behind a crash loop, an in-game self-test, spectate, recent players, co-op ranking, god mode, glow unlock, movie skip, cheats, custom items, hero profiles, maps, runtime level scripts, ForgeNet / ForgeMult helpers. See [MODDING.md](MODDING.md).

**Main menu logo.** The `forgelogo` mod draws the Defender's Forge logo (shield, crystal and anvil) at the top right of the title screen and the main menu. Install the texture with `node tools/build-logo.js install` (with the game closed; `uninstall` removes it again); without it the mod draws a vector version. Settings: style, position, scale, opacity, animation.

<img src="docs/screenshots/ingame-main-menu-logo.jpg" alt="Screenshot: the Defender's Forge logo on the Dungeon Defenders title screen" width="640"><br><sub>The logo on the title screen (a real game screenshot; it contains game art).</sub>

### Loader

<table>
<tr>
<td width="64"><img src="assets/icons/loader.svg" alt="" width="40"></td><td><b>One <code>dinput8.dll</code> proxy</b><br>The same source builds the 32-bit and 64-bit loader. If the engine layout does not match, hooks switch themselves off. Ready-made builds are in <code>loader/prebuilt</code>.</td>
<td width="64"><img src="assets/icons/lua.svg" alt="" width="40"></td><td><b>Lua 5.4 API</b><br>Hooks, <code>forge.call</code>, commands, per-frame code, timers, saved data, key and mouse input.</td>
</tr>
<tr>
<td><img src="assets/icons/test.svg" alt="" width="40"></td><td><b>Struct and array access</b><br>Read and write engine structs and lists, <code>forge.describe</code> to inspect the engine.</td>
<td><img src="assets/icons/settings.svg" alt="" width="40"></td><td><b>Settings and safe mode</b><br><code>forge.settings</code>, a Mod settings menu page, boot guard, sandbox with a 0.1 s hook budget.</td>
</tr>
</table>

### Docs and packages

<table>
<tr>
<td width="64"><img src="assets/icons/docs.svg" alt="" width="40"></td><td>User guides, a cookbook of 17 example mods and a generated API reference, in the tool and as a static site (<code>node docs/build-docs.js</code>).</td>
<td width="64"><img src="assets/icons/package.svg" alt="" width="40"></td><td><code>.forgemod</code> packages: share mods as one file. The starter package holds all 61 mods; <code>packages/index.json</code> feeds the Workshop offline.</td>
</tr>
</table>

## Gallery

<!-- gallery:start (generated by node assets/readme-gallery.js; do not edit by hand) -->
> Screenshots of the tool with demo data (no game art and no personal data).

<table>
<tr>
<td width="50%"><img src="docs/screenshots/assets-desktop.png" alt="Screenshot: Assets desktop"><br><sub>Assets desktop</sub></td>
<td width="50%"><img src="docs/screenshots/assets-mobile.png" alt="Screenshot: Assets mobile"><br><sub>Assets mobile</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/backups-desktop.png" alt="Screenshot: Backups desktop"><br><sub>Backups desktop</sub></td>
<td width="50%"><img src="docs/screenshots/backups-mobile.png" alt="Screenshot: Backups mobile"><br><sub>Backups mobile</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/dashboard-desktop.png" alt="Screenshot: Dashboard desktop"><br><sub>Dashboard desktop</sub></td>
<td width="50%"><img src="docs/screenshots/dashboard-mobile.png" alt="Screenshot: Dashboard mobile"><br><sub>Dashboard mobile</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/dev-tools-desktop.png" alt="Screenshot: Dev tools desktop"><br><sub>Dev tools desktop</sub></td>
<td width="50%"><img src="docs/screenshots/dev-tools-mobile.png" alt="Screenshot: Dev tools mobile"><br><sub>Dev tools mobile</sub></td>
</tr>
</table>
<!-- gallery:end -->

## How it works

<img src="assets/architecture.svg" alt="Architecture diagram: browser editor talks over HTTP to a local Node server, which reads and writes game files and saves and writes Lua mods; inside the game the dinput8 loader runs a Lua sandbox and an opt-in test bridge sends live numbers back to the server" width="100%">

The editor is a plain Node.js server with no npm dependencies, bound to `127.0.0.1`. The loader lives inside the game process and runs Lua mods that reload while the game is running.

## Status and honesty

Version 0.8.0. The full, detailed list is in [PROJECT_STATUS.md](PROJECT_STATUS.md) and [docs/feature-matrix.md](docs/feature-matrix.md); this is the short form.

| Area | State | What that means |
|---|---|---|
| Editor, tool pages, loader, 61 mods, packages | **Built and tested offline** | `node tests/all.js <empty dir outside the game>` runs 51 test and check runs (about 70,000 checks) with no game; some parts need the game files and Lua 5.4 |
| Real game, one PC (32-bit mostly) | **Verified** | hooks and console commands, god mode, item and enemy spawning, HUD drawing, struct access, Apply / Restore byte-identical, save sync, custom missions, safe mode, settings, damage meter, combat HUD, key bindings, run modifiers, loot filter, layout, crash report |
| Multiplayer | **Proven on loopback only** | a 32-bit host and a 64-bit client played on `127.0.0.1:7777`; the earlier failure was the engine's Steam net driver, fixed by `forge.netdriver("ip")` ([details](docs/multiplayer.md)) |
| Windows executable | **Built and smoke tested** | no Node needed |
| Linux executable | **Built, never run** | see [docs/linux-wine.md](docs/linux-wine.md) |
| Real network, 3+ players, whole missions with two players | **Not verified** | most mods other than those named in `docs/multiplayer.md` |
| Newest mods in 64-bit | **Partly verified** | named checks only; see PROJECT_STATUS.md |
| Menu-page registration across six mods, hero import from the Builds page, Workshop online fetch and drag-and-drop | **Not verified** | |

**Known limits:** live editing is Windows only; brand-new map geometry comes only from the offline generators (`server/mapgen`, `server/assetgen`: no real editor or cooker, lighting is the level's own, translucent materials are not possible, the `.upk` must be installed before the game starts); the patched Frostdale copy shows a modal "official map" box on every load; a second game window needs `Background=1` in `forge.ini` so its START cannot wait at the splash; pet damage in the damage meter is verified in 64-bit only; the cause of a first `ClientTravel("MenuLevel")` being ignored is unproven (`forgeleave` repeats it until the menu is there); the performance numbers (about 1.5 to 1.9 ms per frame for all 61 mods) are from one PC; the new mods count no progress on a multiplayer client.

Playing online with modded files can desync or get you removed by other players. Use at your own risk, and keep the backups.

## Roadmap

No dates, no promises. This is what would move the project forward, in rough order:

- [x] Real screenshots of every tool page in the gallery above
- [ ] Verify the "not verified" rows above, starting with Linux and a real-network multiplayer test
- [ ] Bring the newest mods to full 64-bit coverage
- [ ] More cookbook examples and a "first map" tutorial
- [ ] Community packages in the Workshop index (see [CONTRIBUTING.md](CONTRIBUTING.md))

Have an idea? [Open a feature request](https://github.com/6unsatiable/Defenders-forge/issues/new/choose).

## FAQ

<details>
<summary><b>Is this safe for my game and my saves?</b></summary>

Everything the tool changes is backed up first, writes are refused while the game runs, and **Restore original game** puts the shipped files back byte for byte. Your save is backed up before any edit and can be restored from the History and Save backups pages.
</details>

<details>
<summary><b>Is this a crack or a cheat for the launcher?</b></summary>

No. It needs your own legitimate copy, ships no game files, and never touches the launcher or copy-protection files. Issues that ask for that are closed.
</details>

<details>
<summary><b>Will I get banned?</b></summary>

The tool edits local files and loads a local DLL. Playing online with modded files can desync or get you removed by other players or hosts. Use mods in games where everyone agrees.
</details>

<details>
<summary><b>Does it need the internet?</b></summary>

No. The tool, docs and starter packages work offline. Online parts (Workshop fetch, the Easy connect tunnel) are opt-in and say what they send.
</details>

<details>
<summary><b>32-bit or 64-bit?</b></summary>

Both are supported by one loader source. Most in-game testing was done in 32-bit; the status table above says what was checked in 64-bit.
</details>

<details>
<summary><b>Does it run on Linux or Mac?</b></summary>

The editor is plain Node.js and should run anywhere Node 22 does; live editing and the loader are Windows only. A Linux executable is built but has never been run. See [docs/linux-wine.md](docs/linux-wine.md).
</details>

<details>
<summary><b>Something broke. What now?</b></summary>

Start with [docs/troubleshooting.md](docs/troubleshooting.md), then the **Dev tools** page (it can make a bug-report bundle). If it is still broken, [open an issue](https://github.com/6unsatiable/Defenders-forge/issues/new/choose). Never attach game files.
</details>

<details>
<summary><b>How do I write my own mod?</b></summary>

Read [docs/lua-api.md](docs/lua-api.md) and the [cookbook](docs/cookbook.md). The Dev tools page scaffolds a mod for you.
</details>

## Documentation

| Read | For |
|---|---|
| [INSTALL.md](INSTALL.md) | step-by-step install |
| [docs/index.md](docs/index.md) | start here, guide index |
| [docs/getting-started.md](docs/getting-started.md) | first run |
| [docs/lua-api.md](docs/lua-api.md), [docs/cookbook.md](docs/cookbook.md), [docs/api-reference.md](docs/api-reference.md) | write your own mods |
| [MODDING.md](MODDING.md) | full Lua API, loader behaviour, mod details, test bridge |
| [docs/feature-matrix.md](docs/feature-matrix.md) | every feature, build, status and evidence from the in-game QA rounds |
| [docs/multiplayer.md](docs/multiplayer.md) | hosting and joining with mods, what was proven |
| [docs/troubleshooting.md](docs/troubleshooting.md), [docs/linux-wine.md](docs/linux-wine.md) | problems, Linux / Wine |
| [CONTRIBUTING.md](CONTRIBUTING.md) | layout, extension API, tests, rules for contributions |
| [CHANGELOG.md](CHANGELOG.md) | what changed per version |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | what is built and what is verified |

## Community

[SUPPORT.md](SUPPORT.md) says where to ask what. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) and the [Security policy](SECURITY.md) (report vulnerabilities privately, not in a public issue).

## License and credits

Code: [MIT](LICENSE). Built with [Lua 5.4](https://www.lua.org) (MIT, embedded in the loader) and [Node.js](https://nodejs.org) (MIT, embedded in the executables). Artwork in `assets/` is original, generated by `assets/gen.js`, and covered by the same license.

Dungeon Defenders is a game by Trendy Entertainment. This project is a fan-made tool and is not connected to them.
