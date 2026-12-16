# Defender's Forge 0.7.0

A mod tool, a Lua loader and 47 in-game mods for Dungeon Defenders. **Unofficial fan project:** it ships no game files, needs your own copy of the game, and never touches the launcher or copy protection.

## Highlights

- **Polished in-game menu.** Title bar with breadcrumb, switches, number bars, key caps, scroll bar, help footer, welcome card, fades and three themes.
- **HUD layout manager.** Mod panels line up in zones that respect the game's own HUD instead of overlapping.
- **Accessible tool pages.** Every input has a name, every page has a main area, a skip link and a heading; no layout overflow at 375, 768 and 1440 px.
- **Real screenshots** of the tool pages in the README (demo data, no game art).
- **Starter package 2.0** holds all 47 mods. The Profiler page now detects `perfprobe`.
- Extended smoke test: 32-bit, 64-bit and a host and client pair.

## Install

1. **Windows, no Node.js:** download `defenders-forge-0.7.0-windows-x64.zip`, unpack it inside your Dungeon Defenders folder and run `defenders-forge.exe`.
2. **With Node.js 22+:** download the source zip (or clone the repository), put the folder in your game folder and double-click `Start Mod Tool.bat`.
3. Open <http://localhost:8777>. Full guide: `INSTALL.md`.

Everything the tool changes is backed up first, and writes are refused while the game runs.

## Honest status

Verified in the real game on one PC (32-bit mostly). **Not verified:** the Linux program (never run), a real network and more than two players, 32-bit coverage of the newest asset tests, loose-package import, SkeletalMesh and sound. See `docs/feature-matrix.md` and `PROJECT_STATUS.md`.

<!-- downloads -->

## Full changelog

See [CHANGELOG.md](https://github.com/6unsatiable/Defenders-forge/blob/main/CHANGELOG.md).
