# Defender's Forge 0.8.0

A mod tool, a Lua loader and 61 in-game mods for Dungeon Defenders. **Unofficial fan project:** it ships no game files, needs your own copy of the game, and never touches the launcher or copy protection.

## What is new

- **More ways to play:** daily and weekly bounties, New Game+, a bestiary, an endless arena mode, loot rain, hero quests, a speedrun timer and a tower lab.
- **Accessibility:** controller support for the Forge menu, colour-blind palettes and high contrast, a mouse editor for the HUD, and subtitles for game events.
- **Content:** 30 items and 6 hero variants (`forgepack`), and ten maps you build and install with the Level editor (`contrib/levels`).
- **Main menu logo** (`forgelogo`; the sharp picture version is installed with `node tools/build-logo.js install`).
- **Seven languages** for the tool's pages: English, Spanish, German, French, Brazilian Portuguese, Russian, Simplified Chinese.
- **Starter package 2.3** holds all 61 mods. The review screen flags `maps`, `layout` and `shoppinglist` for `load(`: those are the mods' own functions with that name.
- Stricter request handling in the local server, and more documentation.

## Install

1. **Windows, no Node.js:** download `defenders-forge-0.8.0-windows-x64.zip`, unpack it inside your Dungeon Defenders folder and run `defenders-forge.exe`.
2. **With Node.js 22+:** download the source zip (or clone the repository), put the folder in your game folder and double-click `Start Mod Tool.bat`.
3. Open <http://localhost:8777>. Full guide: `INSTALL.md`.

Everything the tool changes is backed up first, and writes are refused while the game runs. Version 0.8.0 packages can hold more than 60 mods, so tools up to 0.7.1 cannot install the new starter package: update the tool first.

## What was and was not tested

All testing was on one PC. The offline tests (51 runs) pass; they do not replace the game.

- **Multiplayer is proven on one PC only:** two game windows over loopback (32-bit host, 64-bit client). Not tested: a real network, more than two players.
- **New mods:** seen in the real game, mostly 32-bit single player or host. `towerlab` works only partly. Bounties, hero quests, speedrun times and New Game+ rewards are **not counted on a multiplayer client**. Weekly bounty title and accepting a New Game+ offer by command were not seen.
- **Accessibility:** **no physical controller** was tested (button events were injected); the palettes were not judged by colour-blind players; the boss subtitle line was not seen.
- **Items, heroes, maps:** not every item was created or equipped; hero variant damage and defense numbers were not measured; each map was played for one wave.
- **Logo:** 32-bit game at 1760x990 only.
- **Translations:** machine-assisted drafts, not reviewed by native speakers.
- **Linux:** the program is built but has **never been run**.

Details: `docs/feature-matrix.md` and `PROJECT_STATUS.md`.

<!-- downloads -->

## Full changelog

See [CHANGELOG.md](https://github.com/6unsatiable/Defenders-forge/blob/main/CHANGELOG.md).
