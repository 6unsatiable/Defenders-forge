# FAQ

Short answers. Each one points to the page with the full story. Something not solved here? Try [Troubleshooting](troubleshooting.md).

## About the project

### Does this crack or unlock the game?

No. You need your own legitimate copy. The tool changes game data files (with backups), and the loader adds a proxy DLL. It does not touch the launcher or copy-protection files and does not bypass any check. The optional "skip launcher" setting only presses the launcher's Play button for you.

### Is it official?

No. Defender's Forge is an unofficial fan project, not made, endorsed or supported by Trendy Entertainment or the publishers of Dungeon Defenders. It ships no game files and no game art. MIT license.

### Is Linux supported?

Only as an experiment: the editor runs on Node.js there, the loader and live editing are Windows only. See [Linux and Wine](linux-wine.md).

## Safety

### Is it safe for my saves?

Every write backs up first and every backup has an undo. Still, keep your own copy of `DunDefHeroes.dun` before you start experimenting. See [My items](guide-save.md).

### Can I always get back to the original game?

Yes, as long as you keep `ModTool\data\backup`: **Restore original game** puts the shipped files back, byte for byte. Deleting `Binaries\Win32\dinput8.dll` (and the 64-bit one) removes the loader. See [Install](install.md#14-uninstalling).

### Can a mod damage my computer?

Mods run in a sandbox: no file access, no programs, no `load`, `dofile` or `require`, 0.1 seconds per hook and a memory cap. A mod can still crash or confuse the game, so install mods from people you trust and read them: they are plain text.

### Can I use it online?

Mods change your local game. Playing online with modded files can desync or get you removed by other players. Hosting and joining by address was tested with two real game windows on one PC (loopback); a real network, more than two players and the real Steam client were not. See [Host a game with a friend](tutorial-host-with-friend.md).

## Using the tool

### Do I need to keep the black window open?

Yes, while you use the editor. Closing it stops the editor; the loader and the mods in the game keep working.

### Do I need the editor to run mods?

No. Once the loader and the mods are in place, start the game and the mods run. The editor is for managing them.

### Which build should I use, 32-bit or 64-bit?

Either. They are separate installs of the loader, mods, `forge.ini` and saves, and the **Mods** page has a switch and **Sync all mods to the other build**. The 32-bit build had the most testing.

### Why did my edit not change the items I already own?

The editor changes item templates. Items you own keep the stats stored in your save. Test with a newly dropped or bought item, or change owned items on the [My items](guide-save.md) page.

### Will it work after a game update?

The loader checks the engine layout and turns its hooks off if it does not recognise the build, leaving the game as it was. Item edits need to be applied again if the game replaces its data files.

### Why does the tool refuse to write?

The game is running. Close `DunDefGame.exe` (either build) first. Mod edits and package installs are allowed while the game runs because the loader reloads them.

## Mods

### Where do I learn to write a mod?

[Your first mod in 10 minutes](tutorial-first-mod.md), then [Writing Lua mods](lua-api.md) and the [Cookbook](cookbook.md). Press **F1** in game for the console.

### What do I do when the log says a mod ran too long?

Each hook, command or timer has 0.1 seconds of CPU time (a busy second game window on the same PC no longer causes it). Do less in one call, or spread work over time with `forge.every`. See [Troubleshooting](troubleshooting.md).

### How do I share a mod?

Export it as a `.forgemod` package on the [Mods page](guide-mods.md). Your friend installs it from the **Mods** or **Workshop** page.

### Can I add my own enemies, items or maps?

Items and enemies: yes, through Lua mods ([Add your own items and art](tutorial-items-art.md)). Maps: generated maps, yes ([Your first map](tutorial-first-map.md)). Own weapon or character models and new sounds: not available.

## Reporting a problem

Open an issue on GitHub with the contents of `ForgeMods\forge.log` (the **Dev tools** page can bundle it). Say which build you play (32 or 64-bit), which mods are on and what you expected. See `CONTRIBUTING.md` in the tool folder.
