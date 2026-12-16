# Defender's Forge 0.7.1

A mod tool, a Lua loader and 47 in-game mods for Dungeon Defenders. **Unofficial fan project:** it ships no game files, needs your own copy of the game, and never touches the launcher or copy protection.

## Highlights

- **Much cheaper per frame.** All 47 mods together cost about 1.1 ms per frame in a busy wave (30 enemies), down from 5.2 to 5.7 ms, in both the 32 and 64-bit game. The loader got faster property and function calls.
- **Two game windows.** The "mod ran too long" limit now measures CPU time of the game thread, so a descheduled window no longer trips it.
- **`forgeleave`.** Leave a game to the menu reliably; it repeats the request until the menu level is loaded.
- **Frostdale test.** The smoke test dismisses its modal box with a real click and plays the level in both builds (147 checks).
- **Starter package 2.1** holds all 47 mods as they are in the game folders (2.0 held older copies).

## Install

1. **Windows, no Node.js:** download `defenders-forge-0.7.1-windows-x64.zip`, unpack it inside your Dungeon Defenders folder and run `defenders-forge.exe`.
2. **With Node.js 22+:** download the source zip (or clone the repository), put the folder in your game folder and double-click `Start Mod Tool.bat`.
3. Open <http://localhost:8777>. Full guide: `INSTALL.md`.

Everything the tool changes is backed up first, and writes are refused while the game runs.

## Honest status

Verified in the real game on one PC (32-bit mostly). **Not verified:** the Linux program (never run), a real network and more than two players, why a first `ClientTravel("MenuLevel")` was once ignored (not reproduced; `forgeleave` retries), a starved game thread. The 1.1 ms figure is one scenario on one PC. See `docs/feature-matrix.md` and `PROJECT_STATUS.md`.

<!-- downloads -->

## Full changelog

See [CHANGELOG.md](https://github.com/6unsatiable/Defenders-forge/blob/main/CHANGELOG.md).
