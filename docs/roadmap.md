# Roadmap

An honest list of where the project stands: what is done, what comes next, what is only an idea, what is not planned, and the limits that will stay for now. It is a plan, not a promise; this is a volunteer fan project with no schedule. Dates and counts are as of version 0.8.0.

"Done" below means built and passing its offline tests. Whether it was also **seen working in the real game**, and on which build, is tracked per feature in the [feature matrix](feature-matrix.md) and in `PROJECT_STATUS.md`. Nothing here claims more than those two files do.

## Done

| Area | What exists |
|---|---|
| Item, pet, armour, hero and game-rule editor | edits templates, **Apply** and **Restore** with backups; the shipped data file comes back byte for byte |
| Save editor and builds | **My items**, rules check, backups with undo, hero build library with `DDF1:` share codes, hero import and export, 32/64-bit save sync (merge or newest) |
| Mod loader | `dinput8.dll` proxy with Lua 5.4 for the 32-bit and the 64-bit game; hooks, game function calls, struct and list access, timers, stored data, settings, safe mode, boot guard, crash guard, crash reports, per-mod cost |
| Mods | 61 mods with offline tests; most of them seen in the 32-bit game, many also in the 64-bit game (see the matrix for each) |
| Mod tools | Mods page for both builds, Workshop with package index and compatibility check, `.forgemod` packages, Settings page, Dev tools (log and crash viewer, Lua console, scaffolds, bug-report bundle) |
| Content tools | mission editor, wave editor, level editor and an offline map generator that builds a loadable map package, balance tool, importer for your own meshes and textures |
| Live pages | dashboard, profiler, replays, all through the test bridge |
| Multiplayer | hosting and joining by address on UDP 7777 (the net driver switch), invite codes, mod-set compatibility check, lobby server you can run yourself, Easy connect tunnel; tested with two real windows over loopback |
| Background option | `Background=1` keeps the game ticking behind other windows and lets a second window start |
| Documentation | this site, tutorials, cookbook of small example mods, generated API reference, search |
| Packaging and CI | Windows and Linux single-file executables, release script with verification, CI on Windows and Linux |

## Next

What the maintainers would do next. Anything here can change.

- **Test on a real network.** Hosting and joining between two computers: routers, NAT, firewall prompts, latency. This is the biggest open question in the project; reports from people who try it are the most useful contribution right now.
- **Three or more players.** Only a pair of windows (one 32-bit, one 64-bit) was ever tested. Content and progression mods (bosses, perks, achievements, roguelike, challenges, PvP scoring, spectating) were unit-tested for multiplayer but never run with two real players.
- **Close the "not verified" lists.** Each mod group has items that were never seen in the real game (for example real key presses for the newest menu pages, a real tower killing a real enemy for some overlays, `glowunlock` and `skipmovies` switched off). `PROJECT_STATUS.md` has the list.
- **Check the 64-bit game for the newest mods.** Several features were verified in 32-bit in full and spot-checked in 64-bit.
- **A button for the logo texture.** `forgelogo` installs its texture package with a command (`tools/build-logo.js`); the Workshop cannot install it yet because a `.forgemod` holds Lua files only.
- **A Linux run.** The Linux executable has been built but never started on a Linux machine.

## Ideas

Not started, no commitment; they might turn out to be impossible.

- A code-signed Windows build, so SmartScreen and antivirus warnings go away.
- Native-speaker review of the six interface translations (today they are machine-assisted drafts, [localization](localization.md)).
- Real map geometry beyond the generator: an editor or cooker. Today the generator composes rooms, corridors and lanes from existing parts and the lighting is the level's own.
- New sounds and own character or weapon models. This needs the game's skeletal mesh and sound formats, which are not implemented.
- A published package index hosted online (the Workshop can read one; the tool never fetches anything unless you switch it on).
- More cookbook examples and short video walk-throughs.
- A neutral place to host community packs and maps (see the [community guide](community.md) for what exists today).

## Not planned

- **Anything that touches copy protection, the launcher, licensing or anti-cheat.** Not now, not later, and not for a convincing reason. Pull requests that do this are closed. See [contributing](contributing-guide.md).
- **Shipping game files or game art.** The project never contains them. Mods and data describe changes.
- **Tools for disrupting other people's games.** The multiplayer features are for friends who agree to play with mods.
- **Online services run by the project.** The lobby server is something you run yourself; the project does not operate one.
- **Support for other games.** The loader is built around this engine build and this game.

## Limits that will stay for now

- **Live editing and the loader are Windows only.** The editor itself runs wherever Node.js runs, but without the loader and live editing.
- **One engine build.** The loader recognises the game by its layout (32-bit by fixed addresses, 64-bit by signatures with checks). A game update that moves things turns the hooks off and leaves the game as it was; the loader then needs a new measurement.
- **Hooks see script functions only.** Native engine functions never pass through the routine the loader hooks.
- **Mods are sandboxed.** No general file access, no network, no programs. A mod can only reach the named data folders. That limits some mods and is deliberate.
- **0.1 seconds of CPU time per callback and a 96 MB Lua heap.** Heavy work must be spread over frames.
- **Struct and list access needs `Structs=1`** (installing a package sets it).
- **New maps need a restart.** A generated `.upk` must be in `CookedPCConsole` before the game starts. The stock Frostdale map needs a patched copy, and the game shows a modal "official map" box on every load of it.
- **Items you own keep their saved stats.** Template edits affect new items; owned items are changed on **My items**.
- **Multiplayer is host-authoritative.** Mod effects act on the host; a client's own perks and achievements are not applied or counted, and commands that change the whole game work only for the host.
- **Mod edits are allowed while the game runs; game data and save writes are refused.** This is a safety rule, not a bug.

## How things get on this page

Something moves from Ideas to Next when someone commits to it and there is a way to test it. It moves to Done when its tests pass and the [feature matrix](feature-matrix.md) says what was verified. If you want something here sooner, the best help is a tested pull request or a verification report. See the [contributing guide](contributing-guide.md).
